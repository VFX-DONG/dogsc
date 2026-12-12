use crate::*;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum EditAction {
    Restore,
    RemoveSource {
        source_id: String,
    },
    DuplicateEffect {
        kind: String,
        id: String,
        time: f64,
    },
    Split {
        time: f64,
    },
    FreezeFrame {
        time: f64,
        duration: f64,
    },
    FreezeDuration {
        segment_id: String,
        duration: f64,
    },
    Delete {
        segment_id: String,
    },
    Trim {
        segment_id: String,
        source_start: f64,
        source_end: f64,
        #[serde(default)]
        anchor_end: bool,
    },
    Reorder {
        segment_id: String,
        to_index: usize,
    },
    Rate {
        segment_id: String,
        rate: f64,
    },
    Rates {
        segment_ids: Vec<String>,
        rate: f64,
    },
    AutoZoom {
        scale: f64,
        segment_ids: Vec<String>,
        #[serde(default)]
        existing: AutoZoomExisting,
    },
}

pub fn apply_edit(project: &Project, action: EditAction) -> CoreResult<Project> {
    let mut next = project.clone();
    match action {
        EditAction::Restore => next.restore_recording()?,
        EditAction::RemoveSource { source_id } => next.remove_source(&source_id)?,
        EditAction::DuplicateEffect { kind, id, time } => {
            next.duplicate_effect(&kind, &id, time)?
        }
        EditAction::Split { time } => next.split_at(time)?,
        EditAction::FreezeFrame { time, duration } => next.insert_freeze_frame(time, duration)?,
        EditAction::FreezeDuration { segment_id, duration } => next.set_freeze_duration(&segment_id, duration)?,
        EditAction::Delete { segment_id } => next.delete_segment(&segment_id)?,
        EditAction::Trim {
            segment_id,
            source_start,
            source_end,
            anchor_end,
        } => {
            if anchor_end {
                next.trim_segment_anchored(&segment_id, source_start, source_end)?
            } else {
                next.trim_segment(&segment_id, source_start, source_end)?
            }
        }
        EditAction::Reorder {
            segment_id,
            to_index,
        } => next.reorder_segment(&segment_id, to_index)?,
        EditAction::Rate { segment_id, rate } => next.set_playback_rate(&segment_id, rate)?,
        EditAction::Rates { segment_ids, rate } => next.set_playback_rates(&segment_ids, rate)?,
        EditAction::AutoZoom {
            scale,
            segment_ids,
            existing,
        } => next.generate_auto_zooms_for_segments_with_policy(scale, &segment_ids, existing)?,
    }
    next.validate()?;
    Ok(next)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PointerSample {
    pub x: f64,
    pub y: f64,
    pub clicking: bool,
    pub click_progress: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FrameScene {
    pub output_time: f64,
    pub source_time: f64,
    pub source_id: Option<String>,
    pub source_path: String,
    pub source_width: u32,
    pub source_height: u32,
    pub segment_id: String,
    pub scale: f64,
    pub focus_x: f64,
    pub focus_y: f64,
    pub pointer: Option<PointerSample>,
    pub effects: EffectsScene,
}

impl Project {
    /// Restore the full recording at 1x. Retained effects return to the source
    /// locations they currently annotate; effects already deleted stay deleted.
    pub fn restore_recording(&mut self) -> CoreResult<()> {
        self.validate()?;
        let mut next = self.clone();
        next.zooms.clear();
        next.screen_motions.clear();
        next.camera_motions.clear();
        next.redactions.clear();
        let mut offset = 0.0;
        let mut used = std::collections::HashSet::new();
        let mut original_offsets = std::collections::HashMap::new();
        let mut original_total = 0.0;
        for source in &self.sources {
            original_offsets.insert(source.id.as_str(), original_total);
            original_total += source.duration;
        }
        for segment in &self.segments {
            offset = segment.timeline_start(offset);
            let end = offset + segment.output_duration();
            macro_rules! restore {
                ($field:ident) => {
                    for original in &self.$field {
                        if let Some((start, duration)) = retained_range(
                            original.start,
                            original.duration,
                            offset,
                            end,
                            segment.source_start
                                + segment
                                    .source_id
                                    .as_deref()
                                    .and_then(|id| original_offsets.get(id))
                                    .copied()
                                    .unwrap_or(0.0),
                            segment.playback_rate,
                        ) {
                            let mut clip = original.clone();
                            clip.start = start;
                            clip.duration = duration;
                            clip.scale_transitions(segment.playback_rate);
                            if !used.insert(clip.id.clone()) {
                                clip.id = new_id();
                            }
                            next.$field.push(clip);
                        }
                    }
                };
            }
            restore!(zooms);
            restore!(screen_motions);
            restore!(camera_motions);
            restore!(redactions);
            offset = end;
        }
        next.segments = if !self.sources.is_empty() {
            self.sources
                .iter()
                .filter(|s| s.duration > 0.0)
                .map(|source| {
                    let mut segment = Segment::new(0.0, source.duration);
                    segment.source_id = Some(source.id.clone());
                    segment
                })
                .collect()
        } else if self.duration > 0.0 && !self.library_empty() {
            vec![Segment::new(0.0, self.duration)]
        } else {
            vec![]
        };
        next.validate()?;
        *self = next;
        Ok(())
    }
    pub fn duplicate_effect(&mut self, kind: &str, id: &str, time: f64) -> CoreResult<()> {
        self.validate()?;
        let remaining = if kind == "sticker" {
            f64::INFINITY
        } else {
            self.video_duration() - time
        };
        if !time.is_finite() || time < 0.0 || remaining <= 1e-6 {
            return Err("Effect paste position must be inside the output timeline".into());
        }
        macro_rules! duplicate {
            ($field:ident) => {{
                let mut effect = self
                    .$field
                    .iter()
                    .find(|e| e.id == id)
                    .cloned()
                    .ok_or("Effect was not found")?;
                effect.id = new_id();
                effect.start = time;
                effect.duration = effect.duration.min(remaining);
                effect.fit_transitions();
                self.$field.push(effect);
            }};
        }
        match kind {
            "zoom" => duplicate!(zooms),
            "screenMotion" => duplicate!(screen_motions),
            "cameraMotion" => duplicate!(camera_motions),
            "sticker" => duplicate!(stickers),
            "redaction" => duplicate!(redactions),
            _ => return Err("Unknown effect track".into()),
        };
        Ok(())
    }
    /// Half-open clips: an exact cut selects the following clip. The final
    /// endpoint resolves to the end of the final clip for a stopped playhead.
    pub fn source_time(&self, output_time: f64) -> Option<f64> {
        self.segment_at(output_time)
            .map(|(s, offset)| if s.is_freeze() { s.source_start } else { s.source_start + offset * s.playback_rate })
    }
    pub fn segment_at(&self, time: f64) -> Option<(&Segment, f64)> {
        if !time.is_finite() || time < 0.0 {
            return None;
        }
        let mut start = 0.0;
        for (i, s) in self.segments.iter().enumerate() {
            start = s.timeline_start(start);
            if time < start { return None; }
            let end = start + s.output_duration();
            if time < end || (i + 1 == self.segments.len() && (time - end).abs() < 1e-9) {
                return Some((s, time - start));
            }
            start = end;
        }
        None
    }
    /// A repeated source segment can yield multiple positions.
    pub fn output_times(&self, source_time: f64) -> Vec<f64> {
        self.output_times_for_source(None, source_time)
    }
    pub fn output_times_for_source(&self, source_id: Option<&str>, source_time: f64) -> Vec<f64> {
        let mut at = 0.0;
        let mut result = vec![];
        for s in &self.segments {
            at = s.timeline_start(at);
            if s.source_id.as_deref() == source_id
                && source_time >= s.source_start
                && source_time < s.source_start + s.source_duration
            {
                result.push(at + (source_time - s.source_start) / s.playback_rate);
            }
            at += s.output_duration();
        }
        result
    }
    pub fn split_at(&mut self, output_time: f64) -> CoreResult<()> {
        self.validate()?;
        if !output_time.is_finite() {
            return Err("Split position is not finite".into());
        }
        let mut at = 0.0;
        for index in 0..self.segments.len() {
            let old = &self.segments[index];
            at = old.timeline_start(at);
            let end = at + old.output_duration();
            if output_time > at + 1e-6 && output_time < end - 1e-6 {
                if (output_time - at).min(end - output_time) + 1e-9 < 1.0 / self.fps.max(1.0) {
                    return Err("Each side of a split must be at least one frame".into());
                }
                let left_length = (output_time - at) * old.playback_rate;
                let mut right = old.clone();
                right.extra.remove("start");
                right.id = new_id();
                if !old.is_freeze() {
                    right.source_start += left_length;
                }
                right.source_duration -= left_length;
                self.segments[index].source_duration = left_length;
                self.segments.insert(index + 1, right);
                return Ok(());
            }
            at = end;
        }
        Err("Split must be inside a clip".into())
    }
    pub fn delete_segment(&mut self, id: &str) -> CoreResult<()> {
        let index = self.index(id)?;
        let entries = self
            .segments
            .iter()
            .enumerate()
            .filter(|(i, _)| *i != index)
            .map(|(i, s)| (i, s.clone()))
            .collect();
        self.apply_sequence(entries)
    }
    pub fn remove_source(&mut self, source_id: &str) -> CoreResult<()> {
        self.validate()?;
        let mut next = self.clone();
        next.promote_sources();
        if next.stickers.iter().any(|s|s.media_source_id()==Some(source_id)) {
            return Err("Source is still used by an overlay".into());
        }
        if !next.sources.iter().any(|source| source.id == source_id) {
            return Err(format!("Unknown recording source {source_id}"));
        }
        let entries = next
            .segments
            .iter()
            .cloned()
            .enumerate()
            .filter(|(_, segment)| segment.source_id.as_deref() != Some(source_id))
            .collect();
        next.apply_sequence(entries)?;
        next.markers
            .retain(|marker| marker.extra.contains_key("outputTime") || marker.source_id.as_deref() != Some(source_id));
        next.sources.retain(|source| source.id != source_id);
        if next.sources.is_empty() {
            next.extra.insert("libraryEmpty".into(), Value::Bool(true));
        }
        next.validate()?;
        *self = next;
        Ok(())
    }
    /// Trim endpoints are source-clock absolute positions inside the original
    /// media, so previously trimmed material can be restored on either edge.
    pub fn trim_segment(&mut self, id: &str, source_start: f64, source_end: f64) -> CoreResult<()> {
        let index = self.index(id)?;
        let s = &self.segments[index];
        let source_duration = self.resolve_source(s.source_id.as_deref())?.duration;
        let max_end = if s.is_freeze() { s.source_start + 3600.0 } else { source_duration };
        if !source_start.is_finite()
            || !source_end.is_finite()
            || source_start < 0.0
            || source_end > max_end + 1e-9
            || source_end <= source_start
            || source_end - source_start + 1e-9 < s.source_duration.min(s.playback_rate / self.fps.max(1.0))
        {
            return Err("Trim must retain a non-empty range inside the original media".into());
        }
        let mut entries: Vec<_> = self.segments.iter().cloned().enumerate().collect();
        if !s.is_freeze() { entries[index].1.source_start = source_start; }
        entries[index].1.source_duration = source_end - source_start;
        self.apply_linked_sequence(entries)
    }
    /// Insert a still freeze-frame segment at `output_time`, holding the frame at
    /// that exact moment for `freeze_duration` seconds and rippling following clips & effects.
    pub fn insert_freeze_frame(&mut self, output_time: f64, freeze_duration: f64) -> CoreResult<()> {
        if !output_time.is_finite() || !freeze_duration.is_finite() || freeze_duration < 0.1 || freeze_duration > 120.0 {
            return Err("Freeze frame duration must be between 0.1 and 120 seconds".into());
        }
        let mut clock = 0.0;
        let mut target: Option<(usize, f64, f64)> = None;
        for (i, s) in self.segments.iter().enumerate() {
            let start = s.timeline_start(clock);
            let end = start + s.output_duration();
            // Match segment_at: a cut belongs to the next clip, gaps to neither.
            if output_time >= start && (output_time < end
                || (i + 1 == self.segments.len() && (output_time - end).abs() < 1e-9)) {
                target = Some((i, start, end));
                break;
            }
            clock = end;
        }
        let Some((idx, seg_start, seg_end)) = target else {
            return Err("Playhead must be on a video clip to insert a freeze frame".into());
        };
        let orig = self.segments[idx].clone();
        let local = (output_time - seg_start).clamp(0.0, orig.output_duration());
        let source_duration = self.resolve_source(orig.source_id.as_deref())?.duration;
        let freeze_at = if orig.is_freeze() {
            orig.source_start
        } else {
            (orig.source_start + local * orig.playback_rate).clamp(0.0, (source_duration - 1e-4).max(0.0))
        };

        let mut freeze = orig.clone();
        freeze.id = new_id();
        freeze.source_start = freeze_at;
        freeze.source_duration = freeze_duration;
        freeze.playback_rate = 1.0;
        freeze.extra.insert("freeze".into(), serde_json::json!(true));
        freeze.extra.remove("start");

        let min_piece = 1.0 / self.fps.max(1.0);
        let mut replacement: Vec<Segment> = Vec::new();
        let has_left = local + 1e-9 >= min_piece;
        let has_right = seg_end - (seg_start + local) + 1e-9 >= min_piece;
        let mut right_seg_id: Option<String> = None;
        if has_left {
            let mut left = orig.clone();
            left.source_duration = if orig.is_freeze() { local } else { local * orig.playback_rate };
            replacement.push(left);
        } else {
            if let Some(st) = orig.extra.get("start").cloned() {
                freeze.extra.insert("start".into(), st);
            }
        }
        replacement.push(freeze);
        if has_right {
            let mut right = orig.clone();
            right.id = new_id();
            right.extra.remove("start");
            if orig.is_freeze() {
                right.source_duration = seg_end - (seg_start + local);
            } else {
                let consumed = local * orig.playback_rate;
                right.source_start = orig.source_start + consumed;
                right.source_duration = (orig.source_duration - consumed).max(min_piece * orig.playback_rate);
            }
            right_seg_id = Some(right.id.clone());
            replacement.push(right);
        }

        let mut next = self.clone();
        // Shift explicit start times on following segments so gaps stay preserved.
        for s in next.segments.iter_mut().skip(idx + 1) {
            if let Some(st) = s.extra.get("start").and_then(Value::as_f64) {
                s.extra.insert("start".into(), serde_json::json!(st + freeze_duration));
            }
        }
        let split_at_time = seg_start + local;
        next.segments.splice(idx..=idx, replacement);

        // Read existing clipLinks for orig.id so linked effects crossing the freeze point split cleanly
        // and right-side linked effects re-bind to the new right segment.
        let mut links: Vec<(String, String, String)> = next
            .extra
            .get("clipLinks")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| {
                        Some((
                            v.get("kind")?.as_str()?.to_string(),
                            v.get("id")?.as_str()?.to_string(),
                            v.get("clip")?.as_str()?.to_string(),
                        ))
                    })
                    .collect()
            })
            .unwrap_or_default();
        let is_linked_to_orig = |links: &[(String, String, String)], kind: &str, id: &str| {
            links.iter().any(|(k, i, c)| k == kind && i == id && c == &orig.id)
        };
        let mut rebind_links = Vec::<(String, String, String)>::new();
        let mut add_links = Vec::<(String, String, String)>::new();

        macro_rules! process_effects {
            ($vec:expr, $kind:expr $(, $resume:expr)?) => {{
                let mut extra_items = Vec::new();
                for item in $vec.iter_mut() {
                    let linked = is_linked_to_orig(&links, $kind, &item.id);
                    // Keep a single mask so its transitions never restart on the held frame.
                    if $kind == "redactions" && item.start <= split_at_time && item.start + item.duration > split_at_time {
                        item.duration += freeze_duration;
                        if linked && local <= min_piece {
                            if let Some(ref rid) = right_seg_id {
                                rebind_links.push(($kind.to_string(), item.id.clone(), rid.clone()));
                            }
                        }
                    } else if item.start >= split_at_time - 1e-6 {
                        item.start += freeze_duration;
                        if linked {
                            if let Some(ref rid) = right_seg_id {
                                rebind_links.push(($kind.to_string(), item.id.clone(), rid.clone()));
                            }
                        }
                    } else if linked && item.start + item.duration > split_at_time + 1e-4 {
                        let orig_end = item.start + item.duration;
                        item.duration = (split_at_time - item.start).max(0.05);
                        let mut clone = item.clone();
                        clone.id = new_id();
                        clone.start = split_at_time + freeze_duration;
                        clone.duration = (orig_end - split_at_time).max(0.05);
                        $(($resume)(&mut clone, split_at_time - item.start);)?
                        if let Some(ref rid) = right_seg_id {
                            add_links.push(($kind.to_string(), clone.id.clone(), rid.clone()));
                        }
                        extra_items.push(clone);
                    }
                }
                $vec.extend(extra_items);
            }};
        }

        process_effects!(next.zooms, "zooms");
        process_effects!(next.screen_motions, "screenMotions");
        process_effects!(next.camera_motions, "cameraMotions");
        process_effects!(next.redactions, "redactions");
        process_effects!(next.stickers, "stickers", |s: &mut Sticker, elapsed: f64| {
            if s.media_source_id().is_some() && s.media_rate() > 0.0 {
                let resume = s.media_time(s.start + elapsed);
                s.extra.insert("mediaSourceStart".into(), resume.into());
            }
        });

        for key in ["subtitles", "music", "overlays"] {
            if let Some(arr) = next.extra.get_mut(key).and_then(Value::as_array_mut) {
                let mut additions = Vec::new();
                for item in arr.iter_mut() {
                    let Some(st) = item.get("start").and_then(Value::as_f64) else { continue };
                    let dur = item.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
                    let id = item.get("id").and_then(Value::as_str).unwrap_or("").to_string();
                    let linked = !id.is_empty() && is_linked_to_orig(&links, key, &id);
                    if st >= split_at_time - 1e-6 {
                        item["start"] = serde_json::json!(st + freeze_duration);
                        if linked {
                            if let Some(ref rid) = right_seg_id {
                                rebind_links.push((key.to_string(), id, rid.clone()));
                            }
                        }
                    } else if linked && st + dur > split_at_time + 1e-4 {
                        let orig_end = st + dur;
                        item["duration"] = serde_json::json!((split_at_time - st).max(0.05));
                        let mut clone = item.clone();
                        let cid = new_id();
                        clone["id"] = serde_json::json!(cid);
                        clone["start"] = serde_json::json!(split_at_time + freeze_duration);
                        clone["duration"] = serde_json::json!((orig_end - split_at_time).max(0.05));
                        if key == "music" {
                            let source_start = item["sourceStart"].as_f64().unwrap_or(0.0);
                            clone["sourceStart"] = (source_start + (split_at_time - st)).into();
                        }
                        if let Some(ref rid) = right_seg_id {
                            add_links.push((key.to_string(), cid, rid.clone()));
                        }
                        additions.push(clone);
                    }
                }
                arr.extend(additions);
            }
        }

        if !rebind_links.is_empty() || !add_links.is_empty() {
            for (rk, ri, rclip) in rebind_links {
                for (lk, li, lclip) in &mut links {
                    if *lk == rk && *li == ri {
                        *lclip = rclip.clone();
                    }
                }
            }
            links.extend(add_links);
            next.extra.insert(
                "clipLinks".into(),
                serde_json::json!(
                    links
                        .into_iter()
                        .map(|(kind, id, clip)| serde_json::json!({ "kind": kind, "id": id, "clip": clip }))
                        .collect::<Vec<_>>()
                ),
            );
        }

        next.validate()?;
        *self = next;
        Ok(())
    }
    /// Adjust an existing freeze-frame segment's duration, rippling subsequent clips and effects.
    pub fn set_freeze_duration(&mut self, id: &str, new_duration: f64) -> CoreResult<()> {
        if !new_duration.is_finite() || new_duration < 0.1 || new_duration > 120.0 {
            return Err("Freeze frame duration must be between 0.1 and 120 seconds".into());
        }
        let idx = self.index(id)?;
        if !self.segments[idx].is_freeze() {
            return Err("Segment is not a freeze frame".into());
        }
        let mut clock = 0.0;
        for s in self.segments.iter().take(idx) {
            clock = s.timeline_start(clock) + s.output_duration();
        }
        let seg_start = self.segments[idx].timeline_start(clock);
        let old_duration = self.segments[idx].output_duration();
        let old_end = seg_start + old_duration;
        let delta = new_duration - old_duration;
        if delta.abs() < 1e-6 {
            return Ok(());
        }
        let mut next = self.clone();
        next.segments[idx].source_duration = new_duration * next.segments[idx].playback_rate;
        for s in next.segments.iter_mut().skip(idx + 1) {
            if let Some(st) = s.extra.get("start").and_then(Value::as_f64) {
                s.extra.insert("start".into(), serde_json::json!((st + delta).max(0.0)));
            }
        }
        for z in &mut next.zooms {
            if z.start >= old_end - 1e-6 { z.start = (z.start + delta).max(0.0); }
        }
        for m in &mut next.screen_motions {
            if m.start >= old_end - 1e-6 { m.start = (m.start + delta).max(0.0); }
        }
        for m in &mut next.camera_motions {
            if m.start >= old_end - 1e-6 { m.start = (m.start + delta).max(0.0); }
        }
        for r in &mut next.redactions {
            if r.start <= seg_start && r.start + r.duration >= old_end - 1e-6 {
                r.duration += delta;
            } else if r.start >= old_end - 1e-6 {
                r.start = (r.start + delta).max(0.0);
            }
        }
        for s in &mut next.stickers {
            if s.start >= old_end - 1e-6 { s.start = (s.start + delta).max(0.0); }
        }
        for key in ["subtitles", "music", "overlays"] {
            if let Some(arr) = next.extra.get_mut(key).and_then(Value::as_array_mut) {
                for item in arr {
                    if let Some(st) = item.get("start").and_then(Value::as_f64) {
                        if st >= old_end - 1e-6 {
                            item["start"] = serde_json::json!((st + delta).max(0.0));
                        }
                    }
                }
            }
        }
        next.validate()?;
        *self = next;
        Ok(())
    }
    /// Trim the left (in) edge while keeping the clip's timeline right (out) edge
    /// anchored in place, opening or closing the gap on the left.
    pub fn trim_segment_anchored(&mut self, id: &str, source_start: f64, source_end: f64) -> CoreResult<()> {
        let index = self.index(id)?;
        let s = &self.segments[index];
        let source_duration = self.resolve_source(s.source_id.as_deref())?.duration;
        let max_end = if s.is_freeze() { s.source_start + 3600.0 } else { source_duration };
        if !source_start.is_finite()
            || !source_end.is_finite()
            || source_start < (if s.is_freeze() { source_end - 3600.0 } else { 0.0 })
            || source_end > max_end + 1e-9
            || source_end <= source_start
            || source_end - source_start + 1e-9 < s.source_duration.min(s.playback_rate / self.fps.max(1.0))
        {
            return Err("Trim must retain a non-empty range inside the original media".into());
        }
        let mut cursor = 0.0;
        let mut min_start = 0.0;
        let mut old_start = 0.0;
        for (i, seg) in self.segments.iter().enumerate() {
            let st = seg.timeline_start(cursor);
            if i == index {
                min_start = cursor;
                old_start = st;
                break;
            }
            cursor = st + seg.output_duration();
        }
        let delta = (source_start - s.source_start) / s.playback_rate;
        let new_start = (old_start + delta).max(min_start);
        let clamped_source_start = s.source_start + (new_start - old_start) * s.playback_rate;
        let mut entries: Vec<_> = self.segments.iter().cloned().enumerate().collect();
        if new_start <= min_start + 1e-9 && index == 0 {
            entries[index].1.extra.remove("start");
        } else {
            entries[index].1.extra.insert("start".into(), serde_json::json!(new_start));
        }
        let start = clamped_source_start.min(source_end - 1e-6);
        if !s.is_freeze() { entries[index].1.source_start = start.max(0.0); }
        entries[index].1.source_duration = source_end - start;
        self.apply_linked_sequence(entries)
    }
    pub fn set_playback_rate(&mut self, id: &str, rate: f64) -> CoreResult<()> {
        self.set_playback_rates(&[id.to_owned()], rate)
    }
    pub fn set_playback_rates(&mut self, ids: &[String], rate: f64) -> CoreResult<()> {
        if !rate.is_finite() || !(0.1..=100.0).contains(&rate) {
            return Err("Playback rate must be between 0.1 and 100".into());
        }
        for id in ids {
            self.index(id)?;
        }
        let mut entries: Vec<_> = self.segments.iter().cloned().enumerate().collect();
        for (_, segment) in &mut entries {
            if ids.contains(&segment.id) {
                if segment.source_duration / rate + 1e-9 < segment.output_duration().min(1.0 / self.fps.max(1.0)) {
                    return Err("Playback rate would shorten a clip below one frame".into());
                }
                segment.playback_rate = rate;
            }
        }
        self.apply_linked_sequence(entries)
    }
    pub fn reorder_segment(&mut self, id: &str, to_index: usize) -> CoreResult<()> {
        let from = self.index(id)?;
        if to_index >= self.segments.len() {
            return Err("Destination clip index is outside timeline".into());
        }
        let mut entries: Vec<_> = self.segments.iter().cloned().enumerate().collect();
        let item = entries.remove(from);
        entries.insert(to_index, item);
        self.apply_sequence(entries)
    }
    fn index(&self, id: &str) -> CoreResult<usize> {
        self.validate()?;
        self.segments
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| format!("Clip {id} was not found"))
    }
    /// Trim and speed preserve content aligned to both boundaries of a video span.
    /// Other edits keep independent content on its authored project clock.
    fn apply_linked_sequence(&mut self, entries: Vec<(usize, Segment)>) -> CoreResult<()> {
        let mut next = self.clone();
        next.apply_sequence(entries)?;
        let bounds = |segments: &[Segment]| {
            let mut clock = 0.0;
            segments
                .iter()
                .map(|s| {
                    let start = s.timeline_start(clock);
                    clock = start + s.output_duration();
                    [start, clock]
                })
                .collect::<Vec<_>>()
        };
        let old = bounds(&self.segments);
        let new = bounds(&next.segments);
        let tolerance = 0.5 / self.fps.max(1.0) + 1e-9;
        let aligned = |start: f64, duration: f64| -> Option<(f64, f64)> {
            let nearest = |time: f64, edge: usize| {
                old.iter()
                    .enumerate()
                    .map(|(i, range)| (i, (range[edge] - time).abs()))
                    .filter(|(_, distance)| *distance <= tolerance)
                    .min_by(|a, b| a.1.total_cmp(&b.1))
                    .map(|(i, _)| i)
            };
            let (first, last) = (nearest(start, 0)?, nearest(start + duration, 1)?);
            (first <= last).then(|| (new[first][0], new[last][1] - new[first][0]))
        };
        for sticker in &mut next.stickers {
            if let Some((start, duration)) = aligned(sticker.start, sticker.duration) {
                sticker.start = start;
                sticker.duration = duration;
            }
        }
        if let Some(items) = next
            .extra
            .get_mut("subtitles")
            .and_then(Value::as_array_mut)
        {
            for item in items {
                if let (Some(start), Some(duration)) = (
                    item.get("start").and_then(Value::as_f64),
                    item.get("duration").and_then(Value::as_f64),
                ) {
                    if let Some((start, duration)) = aligned(start, duration) {
                        item["start"] = start.into();
                        item["duration"] = duration.into();
                    }
                }
            }
        }
        next.validate()?;
        *self = next;
        Ok(())
    }
    /// Transform animation ranges along with retained source material. Fragment
    /// IDs are unique when an animation crosses a cut or reordered boundary.
    fn apply_sequence(&mut self, entries: Vec<(usize, Segment)>) -> CoreResult<()> {
        let mut old_starts = vec![];
        let mut t = 0.0;
        for s in &self.segments {
            t = s.timeline_start(t);
            old_starts.push(t);
            t += s.output_duration();
        }
        let mut next = self.clone();
        next.segments.clear();
        next.zooms.clear();
        next.screen_motions.clear();
        next.camera_motions.clear();
        next.redactions.clear();
        let mut new_start = 0.0;
        let mut used_ids = std::collections::HashSet::new();
        for (old_index, s) in entries {
            new_start = s.timeline_start(new_start);
            let old = &self.segments[old_index];
            let begin =
                old_starts[old_index] + (s.source_start - old.source_start) / old.playback_rate;
            let end = begin + s.source_duration / old.playback_rate;
            let factor = old.playback_rate / s.playback_rate;
            // Extension exposes source material without borrowing animations
            // from neighboring clips. Keep the new source origin for mapping:
            // extending the left edge shifts retained effects to the right.
            let retained_begin = begin.max(old_starts[old_index]);
            let retained_end = end.min(old_starts[old_index] + old.output_duration());
            let retained_start = new_start + (retained_begin - begin) * factor;
            for zoom in &self.zooms {
                // The hold interval is retained; the return follows it.
                let a = zoom.start.max(retained_begin);
                let b = zoom.end().min(retained_end);
                if b > a + 1e-9 {
                    let mut z = zoom.clone();
                    z.preserve_transition_intent(self.motion.default_zoom_transition_duration);
                    if !used_ids.insert(z.id.clone()) {
                        z.id = new_id();
                    }
                    z.start = retained_start + (a - retained_begin) * factor;
                    z.duration = (b - a) * factor;
                    let (enter, exit) = (
                        z.requested_enter() * factor,
                        z.requested_exit(self.motion.default_zoom_transition_duration) * factor,
                    );
                    z.preferred_enter_duration = Some(enter);
                    z.preferred_exit_duration = Some(exit);
                    // A cut-away start enters afresh; a kept start keeps its phase.
                    if a > zoom.start + 1e-9 {
                        z.enter_progress_offset = 0.0;
                    }
                    z.transition = enter.min(z.duration);
                    // A cut-away end returns afresh from the junction.
                    if b < zoom.end() - 1e-9 {
                        z.exit_progress_offset = 0.0;
                    }
                    z.exit_duration = exit;
                    next.zooms.push(z);
                }
            }
            for original in &self.screen_motions {
                if let Some((start, duration)) = retained_range(
                    original.start,
                    original.duration,
                    retained_begin,
                    retained_end,
                    retained_start,
                    factor,
                ) {
                    let mut clip = original.clone();
                    let lead_in =
                        clip.preferred_lead_in_duration.unwrap_or(clip.transition) * factor;
                    let ret = clip
                        .preferred_return_duration
                        .unwrap_or(clip.return_duration)
                        * factor;
                    clip.preferred_lead_in_duration = Some(lead_in);
                    clip.preferred_return_duration = Some(ret);
                    // A cut-away start enters afresh from the junction; a cut-away
                    // end returns afresh; kept edges keep their phase.
                    if retained_begin > original.start + 1e-9 {
                        clip.lead_in_progress_offset = 0.0;
                    }
                    if retained_end < original.start + original.duration - 1e-9 {
                        clip.return_progress_offset = 0.0;
                    }
                    clip.start = start;
                    clip.duration = duration;
                    clip.transition = lead_in.min(duration);
                    clip.return_duration = ret;
                    if !used_ids.insert(clip.id.clone()) {
                        clip.id = new_id();
                    }
                    next.screen_motions.push(clip);
                }
            }
            for original in &self.camera_motions {
                if let Some((start, duration)) = retained_range(
                    original.start,
                    original.duration,
                    retained_begin,
                    retained_end,
                    retained_start,
                    factor,
                ) {
                    let mut clip = original.clone();
                    let lead_in =
                        clip.preferred_lead_in_duration.unwrap_or(clip.transition) * factor;
                    let ret = clip
                        .preferred_return_duration
                        .unwrap_or(clip.return_duration)
                        * factor;
                    clip.preferred_lead_in_duration = Some(lead_in);
                    clip.preferred_return_duration = Some(ret);
                    // A cut-away start enters afresh from the junction; a cut-away
                    // end returns afresh; kept edges keep their phase.
                    if retained_begin > original.start + 1e-9 {
                        clip.lead_in_progress_offset = 0.0;
                    }
                    if retained_end < original.start + original.duration - 1e-9 {
                        clip.return_progress_offset = 0.0;
                    }
                    clip.start = start;
                    clip.duration = duration;
                    clip.transition = lead_in.min(duration);
                    clip.return_duration = ret;
                    if !used_ids.insert(clip.id.clone()) {
                        clip.id = new_id();
                    }
                    next.camera_motions.push(clip);
                }
            }
            for original in &self.redactions {
                if let Some((start, duration)) = retained_range(
                    original.start,
                    original.duration,
                    retained_begin,
                    retained_end,
                    retained_start,
                    factor,
                ) {
                    let mut clip = original.clone();
                    clip.start = start;
                    clip.duration = duration;
                    clip.scale_transitions(factor);
                    if !used_ids.insert(clip.id.clone()) {
                        clip.id = new_id();
                    }
                    next.redactions.push(clip);
                }
            }
            new_start += s.output_duration();
            next.segments.push(s);
        }
        next.zooms.sort_by(|a, b| a.start.total_cmp(&b.start));
        next.validate()?;
        *self = next;
        Ok(())
    }
    pub fn scene_at(&self, output_time: f64) -> Option<FrameScene> {
        self.scene_with(output_time, &ZoomTrack::new(self))
    }
    /// `scene_at` with the project's prepared zooms.
    pub fn scene_with(&self, output_time: f64, zooms: &ZoomTrack) -> Option<FrameScene> {
        let (segment, offset) = self.segment_at(output_time)?;
        let source = self.resolve_source(segment.source_id.as_deref()).ok()?;
        let source_time = segment.source_start + offset * segment.playback_rate;
        let mut scene = FrameScene {
            output_time,
            source_time,
            source_id: segment.source_id.clone(),
            source_path: source.source_path.into(),
            source_width: source.width,
            source_height: source.height,
            segment_id: segment.id.clone(),
            scale: 1.0,
            focus_x: 0.5,
            focus_y: 0.5,
            pointer: None,
            effects: EffectsScene::default(),
        };
        // The zoom's viewport, as the centre and scale of the part of the
        // cropped screen shown.
        let (_, viewport) = zooms.viewport(output_time);
        let [wx, wy, ww, wh] = viewport.window();
        scene.scale = viewport.scale;
        scene.focus_x = wx + ww / 2.0;
        scene.focus_y = wy + wh / 2.0;
        scene.effects = self.effects_with(output_time, source_time, scene.scale, zooms);
        let pointer = zooms.cursor(self).evaluate(output_time, zooms);
        scene.pointer = pointer.position.map(|(x, y)| {
            let click = pointer.cursor.as_ref().and_then(|c| c.click);
            PointerSample {
                x,
                y,
                clicking: click.is_some(),
                click_progress: click.unwrap_or(0.0),
            }
        });
        Some(scene)
    }
}

/// Transition lengths of a timed effect, kept with its retimed clip.
pub(crate) trait TimedEffect {
    /// A speed change by `factor` (output time per source time).
    fn scale_transitions(&mut self, factor: f64);
    /// Keep the transitions within a shortened clip.
    fn fit_transitions(&mut self);
}
impl TimedEffect for Zoom {
    fn scale_transitions(&mut self, factor: f64) {
        self.transition *= factor;
        self.exit_duration *= factor;
    }
    fn fit_transitions(&mut self) {
        self.transition = self.transition.min(self.duration);
    }
}
impl TimedEffect for ScreenMotion {
    fn scale_transitions(&mut self, factor: f64) {
        self.transition *= factor;
        self.return_duration *= factor;
    }
    fn fit_transitions(&mut self) {
        self.transition = self.transition.min(self.duration);
    }
}
impl TimedEffect for CameraMotion {
    fn scale_transitions(&mut self, factor: f64) {
        self.transition *= factor;
        self.return_duration *= factor;
    }
    fn fit_transitions(&mut self) {
        self.transition = self.transition.min(self.duration);
    }
}
impl TimedEffect for Sticker {
    fn scale_transitions(&mut self, factor: f64) {
        self.enter_duration *= factor;
        self.exit_duration *= factor;
    }
    // Evaluation shares a short sticker's duration between its transitions.
    fn fit_transitions(&mut self) {}
}
impl TimedEffect for Redaction {
    fn scale_transitions(&mut self, factor: f64) {
        self.transition_in *= factor;
        self.transition_out *= factor;
    }
    fn fit_transitions(&mut self) {
        self.transition_in = self.transition_in.min(self.duration);
        self.transition_out = self.transition_out.min(self.duration);
    }
}

fn retained_range(
    start: f64,
    duration: f64,
    begin: f64,
    end: f64,
    new_start: f64,
    factor: f64,
) -> Option<(f64, f64)> {
    let a = start.max(begin);
    let b = (start + duration).min(end);
    if b > a + 1e-9 {
        Some((new_start + (a - begin) * factor, (b - a) * factor))
    } else {
        None
    }
}

/// Snapshot transactions bound history memory and never commit invalid changes.
pub struct History {
    current: Project,
    undo: Vec<Project>,
    redo: Vec<Project>,
    limit: usize,
}
impl History {
    pub fn new(project: Project, limit: usize) -> CoreResult<Self> {
        project.validate()?;
        Ok(Self {
            current: project,
            undo: vec![],
            redo: vec![],
            limit,
        })
    }
    pub fn project(&self) -> &Project {
        &self.current
    }
    pub fn commit(
        &mut self,
        edit: impl FnOnce(&mut Project) -> CoreResult<()>,
    ) -> CoreResult<bool> {
        let mut next = self.current.clone();
        edit(&mut next)?;
        next.validate()?;
        if next == self.current {
            return Ok(false);
        }
        self.undo.push(self.current.clone());
        if self.undo.len() > self.limit {
            self.undo.remove(0);
        }
        self.redo.clear();
        self.current = next;
        Ok(true)
    }
    pub fn undo(&mut self) -> bool {
        if let Some(p) = self.undo.pop() {
            self.redo.push(std::mem::replace(&mut self.current, p));
            true
        } else {
            false
        }
    }
    pub fn redo(&mut self) -> bool {
        if let Some(p) = self.redo.pop() {
            self.undo.push(std::mem::replace(&mut self.current, p));
            true
        } else {
            false
        }
    }
}
