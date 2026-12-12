import { byLayerThenId } from "../../stickers";
import { graphicAnchor, moveGraphic, calloutFollowPatch } from "../../visualOverlays";
import { GraphicEditor } from "./GraphicEditor";
import { PURPOSES } from "../../graphicStyle";
import { Link2, Link2Off, MessageSquare, Sparkles, Trash2, Type } from "lucide-react";
import { t } from "../../i18n";
import { totalDuration, type Project } from "../../model";
import {
  DOODLE_STICKERS,
  getStylePack,
  listStylePacks,
  resolveTitleCardContent,
  type CalloutMode,
  type DoodleMood,
  type DoodleStickerId,
  type TitleVariant,
} from "../../packaging";
import { PLAYHEAD_STICKERS, type BuiltinPlayheadStickerId } from "../../playheadStickers";
import { recordingMarkerRows } from "../../timelineAssistModel";
import {
  TITLE_CARD_PRESETS,
  type CalloutOverlay,
  type CalloutVariant,
  type OverlayTheme,
  type TitleCardOverlay,
  type VisualOverlay,
  type VisualOverlayBase,
} from "../../visualOverlays";
import {
  ColorField,
  CurveField,
  ELEMENT_CURVE_PRESETS,
  EmptyState,
  HintText,
  InspectorButton,
  InspectorHeader,
  InspectorSection,
  PresetGrid,
  SegmentedField,
  SelectField,
  SliderField,
  TextField,
  ToggleField,
  useInspectorScroll,
  Vec2Field,
} from "../../ui/inspector";

const CALLOUT_VARIANT_PRESETS: readonly {
  id: CalloutVariant;
  label: string;
  description: string;
}[] = [
  { id: "arrow", label: "指向箭头", description: "带拖拽箭头的气泡框" },
  { id: "pill", label: "毛玻璃胶囊", description: "轻盈悬浮说明标签" },
  { id: "badge", label: "序号徽章", description: "高亮步骤序号 ①②③" },
];

export interface OverlayPanelProps {
  project: Project | null;
  selectedOverlayId: string;
  getTime: () => number;
  edit: (fn: (p: Project) => void) => void;
  editLive: (fn: (p: Project) => void, commit: boolean) => void;
  onSelectOverlay?: (id: string, seekTime?: number) => void;
}

export function OverlayPanel({ project, selectedOverlayId, getTime, edit, editLive }: OverlayPanelProps) {
  const scroll = useInspectorScroll("overlay-panel");
  const list = project?.overlays || [];
  const active = list.find((o) => o.id === selectedOverlayId);
  const total = project ? totalDuration(project) : 0;

  const updateActive = (patch: Partial<VisualOverlay>, commit = true) => {
    if (!active) return;
    const id = active.id;
    editLive((p) => {
      const target = (p.overlays || []).find((o) => o.id === id);
      if (target) Object.assign(target, patch);
    }, commit);
  };

  const removeActive = () => {
    if (!active) return;
    const id = active.id;
    edit((p) => {
      p.overlays = (p.overlays || []).filter((o) => o.id !== id);
    });
  };

  return (
    <div className="insp-root insp-panel-shell">
      <InspectorHeader
        title={
          active?.kind === "titleCard"
            ? t("章节标题卡")
            : active?.kind === "callout"
              ? active.graphic
                ? t(PURPOSES[active.graphic.purpose])
                : t("画面标注气泡")
              : t("标注与标题")
        }
        scope="layer"
        scopeLabel={active ? t("已选中") : t("未选择片段")}
      />

      <div className="insp-panel-body insp-scroll" {...scroll}>
        {active && project && <GraphicOrder project={project} item={active} edit={edit} />}
        {!active ? (
          <EmptyState
            icon={Sparkles}
            title={t("在时间轴点选一条标注或标题卡")}
            description={t(
              "在时间轴「标注与标题」轨上可直接拖动位置与时长；点击任意块即可在此修改预设、文案与动画曲线。",
            )}
          />
        ) : active.kind === "titleCard" ? (
          <TitleCardEditor
            project={project!}
            item={active}
            total={total}
            onUpdate={(patch, commit) => updateActive(patch, commit)}
            onRemove={removeActive}
          />
        ) : active.graphic && project ? (
          <>
            <GraphicEditor
              key={active.id}
              item={active}
              project={project}
              getTime={getTime}
              onUpdate={updateActive}
            />
            <OverlayTimingSection
              item={active}
              total={total}
              onUpdate={updateActive}
              onRemove={removeActive}
            />
          </>
        ) : (
          <CalloutEditor
            project={project!}
            getTime={getTime}
            item={active}
            total={total}
            onUpdate={(patch, commit) => updateActive(patch, commit)}
            onRemove={removeActive}
          />
        )}
      </div>
    </div>
  );
}

function GraphicOrder({
  project,
  item,
  edit,
}: {
  project: Project;
  item: VisualOverlay;
  edit: OverlayPanelProps["edit"];
}) {
  const media = [...(project.stickers ?? [])].sort(byLayerThenId).reverse();
  const anchor = graphicAnchor(project, item);
  const peers = (project.overlays ?? []).filter((o) => graphicAnchor(project, o) === anchor);
  const index = peers.indexOf(item);
  if (!media.length && peers.length < 2 && !item.beforeStickerId) return null;
  return (
    <InspectorSection title={t("画面顺序")} defaultOpen>
      <SelectField
        label={t("显示位置")}
        value={anchor ?? "__front"}
        options={[
          { value: "__front", label: t("所有叠加媒体上方") },
          ...media.map((s, i) => ({
            value: s.id,
            label: t("在 {name} 下方", {
              name: `${i + 1} · ${s.sourcePath?.split(/[\\/]/).pop() || t("媒体")} · ${s.start.toFixed(2)}s`,
            }),
          })),
        ]}
        onChange={(value) =>
          edit((p) => {
            const target = p.overlays?.find((o) => o.id === item.id);
            if (target) {
              if (value === "__front") delete target.beforeStickerId;
              else target.beforeStickerId = value;
            }
          })
        }
      />
      {item.beforeStickerId && !anchor && (
        <>
          <HintText tone="muted">{t("目标媒体不可用，暂时显示在所有叠加媒体上方。")}</HintText>
          <InspectorButton
            size="sm"
            onClick={() =>
              edit((p) => {
                const target = p.overlays?.find((o) => o.id === item.id);
                if (target) delete target.beforeStickerId;
              })
            }
          >
            {t("移除失效关联")}
          </InspectorButton>
        </>
      )}
      {peers.length > 1 && (
        <div style={{ display: "flex", gap: 6 }}>
          <InspectorButton
            size="sm"
            disabled={index <= 0}
            onClick={() => edit((p) => moveGraphic(p, item.id, -1))}
          >
            {t("后移一位")}
          </InspectorButton>
          <InspectorButton
            size="sm"
            disabled={index >= peers.length - 1}
            onClick={() => edit((p) => moveGraphic(p, item.id, 1))}
          >
            {t("前移一位")}
          </InspectorButton>
        </div>
      )}
    </InspectorSection>
  );
}

const DOODLE_MOODS: readonly { id: DoodleMood; label: string }[] = [
  { id: "happy", label: "开心" },
  { id: "shocked", label: "震惊" },
  { id: "curious", label: "好奇" },
  { id: "warning", label: "警告" },
  { id: "sweat", label: "流汗" },
  { id: "smug", label: "得意" },
];

export function TitleAppearance({
  items,
  update,
}: {
  items: TitleCardOverlay[];
  update: (patch: (item: TitleCardOverlay) => Partial<TitleCardOverlay>) => void;
}) {
  const common = <T,>(read: (item: TitleCardOverlay) => T) => {
    const value = read(items[0]);
    return items.every((item) => read(item) === value) ? value : undefined;
  };
  const packs = listStylePacks();
  const classic = items.every((item) => !item.packId);
  const packId = common((item) => item.packId);
  const activePack = packId ? getStylePack(packId) : undefined;
  const onUpdate = (patch: Partial<TitleCardOverlay>) => update(() => patch);
  return (
    <>
      <InspectorSection title={t("风格包装")} icon={Sparkles} defaultOpen>
        <div className="pack-strip-bar is-wrap">
          <button
            type="button"
            className={`pack-pill ${classic ? "is-active" : ""}`}
            aria-pressed={classic}
            onClick={() => update(() => ({ packId: undefined }))}
          >
            {t("经典版式预设")}
          </button>
          {packs.map((pack) => (
            <button
              key={pack.id}
              aria-pressed={packId === pack.id}
              type="button"
              className={`pack-pill ${packId === pack.id ? "is-active" : ""}`}
              onClick={() =>
                update((item) => ({
                  packId: pack.id,
                  accentColor: pack.palette.accent,
                  packVariant: item.packVariant ?? (item.isChapter || item.markerId ? "corner" : "hero"),
                }))
              }
            >
              <i style={{ background: pack.palette.accent }} aria-hidden />
              {t(pack.shortName)}
            </button>
          ))}
        </div>
        {activePack && (
          <>
            <div className="pack-swatch-row" role="group" aria-label={t("推荐强调色")}>
              {activePack.swatches.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  title={t(sw.label)}
                  className={`pack-swatch-dot ${common((item) => (item.accentColor || activePack.palette.accent).toLowerCase()) === sw.color.toLowerCase() ? "is-active" : ""}`}
                  style={{ background: sw.color }}
                  onClick={() => onUpdate({ accentColor: sw.color })}
                />
              ))}
            </div>
            <SegmentedField
              label={t("版式")}
              value={
                common(
                  (item) =>
                    item.packVariant ??
                    (item.layout === "center" || item.layout === "card" ? "hero" : "corner"),
                ) ?? ""
              }
              onChange={(v) => onUpdate({ packVariant: v as TitleVariant })}
              options={[
                { value: "corner", label: t("角落轻卡") },
                { value: "hero", label: t("居中大片") },
              ]}
            />
          </>
        )}
      </InspectorSection>

      {classic && (
        <InspectorSection title={t("经典版式预设")} icon={Sparkles} defaultOpen={items.length > 1}>
          <PresetGrid
            columns={2}
            compact
            ariaLabel={t("章节卡片版式")}
            activeId={common((item) => item.layout)}
            onSelect={(layout) => onUpdate({ layout })}
            items={TITLE_CARD_PRESETS.map((p) => ({
              id: p.id,
              label: t(p.label),
              description: t(p.description),
              swatch: p.swatch,
            }))}
          />
          {items.every((item) => item.layout === "peekSticker" || item.layout === "retroPop") && (
            <SelectField
              label={t("搭配贴纸")}
              value={
                common((item) => item.sticker || (item.layout === "retroPop" ? "smiley" : "shiba")) ?? ""
              }
              placeholder="—"
              defaultValue="shiba"
              onChange={(sticker) => onUpdate({ sticker: sticker as BuiltinPlayheadStickerId })}
              options={PLAYHEAD_STICKERS.filter((s) => s.id !== "none").map((s) => ({
                value: s.id,
                label: t(s.label),
              }))}
            />
          )}
          <SegmentedField
            label={t("配色主题")}
            value={common((item) => item.theme) ?? ""}
            onChange={(theme) => onUpdate({ theme: theme as OverlayTheme })}
            options={[
              { value: "auto", label: t("跟随舞台") },
              { value: "dark", label: t("深色") },
              { value: "light", label: t("浅色") },
              { value: "accent", label: t("强调") },
            ]}
          />
        </InspectorSection>
      )}
    </>
  );
}

function TitleCardEditor({
  project,
  item,
  total,
  onUpdate,
  onRemove,
}: {
  project: Project;
  item: TitleCardOverlay;
  total: number;
  onUpdate: (patch: Partial<TitleCardOverlay>, commit?: boolean) => void;
  onRemove: () => void;
}) {
  const activePack = item.packId ? getStylePack(item.packId) : undefined;
  const resolved = resolveTitleCardContent(project, item);
  const markerRows = recordingMarkerRows(project);

  const unbindMarker = () => {
    onUpdate(
      {
        markerId: undefined,
        badge: resolved.badge,
        title: resolved.title,
      },
      true,
    );
  };

  return (
    <>
      <TitleAppearance items={[item]} update={(patch) => onUpdate(patch(item), true)} />
      <InspectorSection title={t("卡片内容")} icon={Type} defaultOpen>
        {item.markerId ? (
          <div className="pack-bind-row">
            <span className="pack-bind-label">
              <Link2 size={12} aria-hidden />
              <span>{t("已绑定书签：{name}", { name: resolved.boundMarkerLabel || resolved.title })}</span>
            </span>
            <InspectorButton size="sm" variant="secondary" icon={Link2Off} onClick={unbindMarker}>
              {t("解绑")}
            </InspectorButton>
          </div>
        ) : markerRows.length > 0 ? (
          <SelectField
            label={t("绑定书签")}
            value=""
            onChange={(markerId) => {
              if (!markerId) return;
              onUpdate({ markerId, isChapter: true }, true);
            }}
            options={[
              { value: "", label: t("独立文本（未绑定）") },
              ...markerRows.map((row) => {
                const m = project.markers.find((x) => x.id === row.markerId);
                return {
                  value: row.markerId,
                  label: `${String(row.number).padStart(2, "0")} · ${m?.name || row.label}`,
                };
              }),
            ]}
          />
        ) : null}

        {!item.markerId && (
          <>
            <TextField
              label={t("章节号")}
              value={item.badge ?? ""}
              placeholder="01"
              onChange={(badge) => onUpdate({ badge }, false)}
              onCommit={(badge) => onUpdate({ badge }, true)}
            />
            <TextField
              label={t("主标题")}
              value={item.title}
              placeholder={t("输入主标题")}
              onChange={(title) => onUpdate({ title }, false)}
              onCommit={(title) => onUpdate({ title }, true)}
            />
          </>
        )}
        <TextField
          label={t("副标题")}
          value={item.subtitle ?? ""}
          placeholder={t("可选副标题说明")}
          onChange={(subtitle) => onUpdate({ subtitle }, false)}
          onCommit={(subtitle) => onUpdate({ subtitle }, true)}
        />
        <ColorField
          label={t("强调色")}
          value={item.accentColor || activePack?.palette.accent || "#D8FF1F"}
          defaultValue={activePack?.palette.accent || "#D8FF1F"}
          onChange={(accentColor) => onUpdate({ accentColor }, false)}
          onCommit={(accentColor) => onUpdate({ accentColor }, true)}
        />
      </InspectorSection>

      <OverlayTimingSection item={item} total={total} onUpdate={onUpdate} onRemove={onRemove} />
    </>
  );
}

function CalloutEditor({
  project,
  getTime,
  item,
  total,
  onUpdate,
  onRemove,
}: {
  project: Project;
  getTime: () => number;
  item: CalloutOverlay;
  total: number;
  onUpdate: (patch: Partial<CalloutOverlay>, commit?: boolean) => void;
  onRemove: () => void;
}) {
  const packs = listStylePacks();
  const activePack = item.packId ? getStylePack(item.packId) : undefined;
  const activeMode: CalloutMode =
    item.packMode ?? (item.variant === "badge" ? "step" : item.variant === "pill" ? "bubble" : "pointer");
  const isDoodle =
    activePack?.id === "doodle" ||
    activePack?.basePackId === "doodle" ||
    activePack?.id === "galleryPop" ||
    activePack?.basePackId === "galleryPop";

  if (activeMode === "sticker" && item.doodleStickerId) {
    return (
      <>
        <InspectorSection title={t("手绘贴纸")} icon={Sparkles} defaultOpen>
          <div className="pack-strip-bar is-wrap" role="group" aria-label={t("切换手绘贴纸")}>
            {DOODLE_STICKERS.map((st) => (
              <button
                key={st.id}
                type="button"
                className={`pack-pill ${item.doodleStickerId === st.id ? "is-active" : ""}`}
                onClick={() =>
                  onUpdate(
                    {
                      doodleStickerId: st.id as DoodleStickerId,
                      accentColor: st.defaultColor,
                      text: t(st.label),
                    },
                    true,
                  )
                }
              >
                <i style={{ background: st.defaultColor }} aria-hidden />
                {t(st.label)}
              </button>
            ))}
          </div>
          <SliderField
            label={t("贴纸大小")}
            min={0.4}
            max={3}
            step={0.05}
            format="float"
            unit="×"
            value={item.doodleStickerScale ?? 1}
            defaultValue={1}
            onChange={(doodleStickerScale) => onUpdate({ doodleStickerScale }, false)}
            onCommit={(doodleStickerScale) => onUpdate({ doodleStickerScale }, true)}
          />
          <SliderField
            label={t("旋转角度")}
            min={-180}
            max={180}
            step={1}
            format="deg"
            value={item.doodleStickerRotation ?? 0}
            defaultValue={0}
            onChange={(doodleStickerRotation) => onUpdate({ doodleStickerRotation }, false)}
            onCommit={(doodleStickerRotation) => onUpdate({ doodleStickerRotation }, true)}
          />
          <ColorField
            label={t("主色调")}
            value={item.accentColor || "#FF7D43"}
            defaultValue="#FF7D43"
            onChange={(accentColor) => onUpdate({ accentColor }, false)}
            onCommit={(accentColor) => onUpdate({ accentColor }, true)}
          />
          <ToggleField
            label={t("跟随屏幕缩放与 3D 运镜")}
            checked={item.attachToScreen}
            onChange={(follow) => onUpdate(calloutFollowPatch(project, item, getTime(), follow), true)}
          />
          <Vec2Field
            label={t("位置")}
            prefixX="X"
            prefixY="Y"
            format="percent"
            displayScale={100}
            min={0}
            max={1}
            step={0.01}
            decimals={1}
            value={{ x: item.x, y: item.y }}
            defaultValue={{ x: 0.5, y: 0.48 }}
            onChange={(pt) => onUpdate({ x: pt.x, y: pt.y }, false)}
            onCommit={(pt) => onUpdate({ x: pt.x, y: pt.y }, true)}
          />
        </InspectorSection>
        <OverlayTimingSection item={item} total={total} onUpdate={onUpdate} onRemove={onRemove} />
      </>
    );
  }

  return (
    <>
      <InspectorSection title={t("风格包装")} icon={Sparkles} defaultOpen>
        <div className="pack-strip-bar is-wrap">
          {packs.map((pack) => (
            <button
              key={pack.id}
              type="button"
              className={`pack-pill ${item.packId === pack.id ? "is-active" : ""}`}
              onClick={() =>
                onUpdate(
                  {
                    packId: pack.id,
                    packMode: activeMode,
                    accentColor: pack.palette.accent,
                  },
                  true,
                )
              }
            >
              <i style={{ background: pack.palette.accent }} aria-hidden />
              {t(pack.shortName)}
            </button>
          ))}
        </div>
        {activePack && (
          <>
            <div className="pack-swatch-row" role="group" aria-label={t("推荐强调色")}>
              {activePack.swatches.map((sw) => (
                <button
                  key={sw.id}
                  type="button"
                  title={t(sw.label)}
                  className={`pack-swatch-dot ${(item.accentColor || activePack.palette.accent).toLowerCase() === sw.color.toLowerCase() ? "is-active" : ""}`}
                  style={{ background: sw.color }}
                  onClick={() => onUpdate({ accentColor: sw.color }, true)}
                />
              ))}
            </div>
            <SegmentedField
              label={t("标注形态")}
              value={activeMode}
              onChange={(m) => {
                const mode = m as CalloutMode;
                onUpdate(
                  {
                    packMode: mode,
                    variant: mode === "pointer" ? "arrow" : mode === "step" ? "badge" : "pill",
                  },
                  true,
                );
              }}
              options={[
                { value: "pointer", label: t("圈点指向") },
                { value: "step", label: t("步骤编号") },
                { value: "bubble", label: t("气泡提示") },
              ]}
            />
            {isDoodle && activeMode !== "step" && (
              <div className="pack-mood-row" role="group" aria-label={t("涂鸦表情")}>
                {DOODLE_MOODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`pack-pill ${(item.doodleMood ?? "shocked") === m.id ? "is-active" : ""}`}
                    onClick={() => onUpdate({ doodleMood: m.id }, true)}
                  >
                    {t(m.label)}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {!item.packId && (
          <PresetGrid
            columns={3}
            compact
            ariaLabel={t("画面标注样式")}
            activeId={item.variant}
            onSelect={(variant) => onUpdate({ variant }, true)}
            items={CALLOUT_VARIANT_PRESETS.map((p) => ({
              id: p.id,
              label: t(p.label),
              description: t(p.description),
            }))}
          />
        )}
      </InspectorSection>

      <InspectorSection title={t("内容与位置")} icon={MessageSquare} defaultOpen>
        <TextField
          label={t("标注文案")}
          value={item.text}
          placeholder={t("输入说明文字")}
          onChange={(text) => onUpdate({ text }, false)}
          onCommit={(text) => onUpdate({ text }, true)}
        />
        {(item.variant === "badge" || activeMode === "step") && (
          <SliderField
            label={t("序号")}
            min={1}
            max={20}
            step={1}
            format="int"
            value={item.badgeNumber ?? 1}
            defaultValue={1}
            onChange={(badgeNumber) => onUpdate({ badgeNumber }, false)}
            onCommit={(badgeNumber) => onUpdate({ badgeNumber }, true)}
          />
        )}
        <ToggleField
          label={t("跟随屏幕缩放与 3D 运镜")}
          checked={item.attachToScreen}
          onChange={(follow) => onUpdate(calloutFollowPatch(project, item, getTime(), follow), true)}
        />
        <Vec2Field
          label={t("气泡位置")}
          prefixX="X"
          prefixY="Y"
          format="percent"
          displayScale={100}
          min={0}
          max={1}
          step={0.01}
          decimals={1}
          value={{ x: item.x, y: item.y }}
          defaultValue={{ x: 0.62, y: 0.34 }}
          onChange={(pt) => onUpdate({ x: pt.x, y: pt.y }, false)}
          onCommit={(pt) => onUpdate({ x: pt.x, y: pt.y }, true)}
        />
        {(item.variant === "arrow" || activeMode === "pointer") && (
          <Vec2Field
            label={t("箭头指向")}
            prefixX="X"
            prefixY="Y"
            format="percent"
            displayScale={100}
            min={0}
            max={1}
            step={0.01}
            decimals={1}
            value={{ x: item.targetX, y: item.targetY }}
            defaultValue={{ x: 0.44, y: 0.48 }}
            onChange={(pt) => onUpdate({ targetX: pt.x, targetY: pt.y }, false)}
            onCommit={(pt) => onUpdate({ targetX: pt.x, targetY: pt.y }, true)}
          />
        )}
        <ColorField
          label={t("强调色")}
          value={item.accentColor || activePack?.palette.accent || "#D8FF1F"}
          defaultValue={activePack?.palette.accent || "#D8FF1F"}
          onChange={(accentColor) => onUpdate({ accentColor }, false)}
          onCommit={(accentColor) => onUpdate({ accentColor }, true)}
        />
        <HintText tone="muted">
          {t("提示：直接在预览画布上拖动气泡主体或蓝色箭头端点即可精准指向目标按钮。")}
        </HintText>
      </InspectorSection>

      <OverlayTimingSection item={item} total={total} onUpdate={onUpdate} onRemove={onRemove} />
    </>
  );
}

function OverlayTimingSection({
  item,
  total,
  onUpdate,
  onRemove,
}: {
  item: VisualOverlay;
  total: number;
  onUpdate: (patch: Partial<VisualOverlayBase>, commit?: boolean) => void;
  onRemove: () => void;
}) {
  return (
    <>
      <InspectorSection
        title={t("时间与入出场动画")}
        icon={Sparkles}
        defaultOpen={!(item.kind === "callout" && item.graphic)}
      >
        <SliderField
          label={t("开始时间")}
          min={0}
          max={Math.max(total + 10, item.start + 10)}
          step={0.05}
          format="seconds"
          value={item.start}
          onChange={(start) => onUpdate({ start }, false)}
          onCommit={(start) => onUpdate({ start }, true)}
        />
        <SliderField
          label={t("持续时长")}
          min={0.3}
          max={30}
          step={0.05}
          format="seconds"
          value={item.duration}
          defaultValue={3}
          onChange={(duration) => onUpdate({ duration }, false)}
          onCommit={(duration) => onUpdate({ duration }, true)}
        />
        {!(item.kind === "callout" && item.graphic?.motion === "still") && (
          <>
            <SliderField
              label={t("进入时长")}
              min={0}
              max={2}
              step={0.05}
              format="seconds"
              value={item.enterDuration}
              defaultValue={0.35}
              onChange={(enterDuration) => onUpdate({ enterDuration }, false)}
              onCommit={(enterDuration) => onUpdate({ enterDuration }, true)}
            />
            <SliderField
              label={t("退出时长")}
              min={0}
              max={2}
              step={0.05}
              format="seconds"
              value={item.exitDuration}
              defaultValue={0.25}
              onChange={(exitDuration) => onUpdate({ exitDuration }, false)}
              onCommit={(exitDuration) => onUpdate({ exitDuration }, true)}
            />
            <CurveField
              label={t("动画曲线")}
              presets={ELEMENT_CURVE_PRESETS}
              defaultEasing="swift"
              easing={item.curve}
              curve={item.customCurve}
              onChange={(curve, customCurve) => onUpdate({ curve, customCurve }, false)}
              onCommit={(curve, customCurve) => onUpdate({ curve, customCurve }, true)}
            />
          </>
        )}
      </InspectorSection>

      <div className="insp-panel-footer-action">
        <InspectorButton fullWidth size="sm" variant="danger" icon={Trash2} onClick={onRemove}>
          {t("删除此项")}
        </InspectorButton>
      </div>
    </>
  );
}
