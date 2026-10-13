//! The preview's sound clock follows real time and stops at the end of the
//! stream. Plays at zero volume on the default output; skipped without one.
use dogsc_core::Project;
use dogsc_media::{audio_out::Player, audio_stream::AudioMix, MediaEngine};
use std::{
    process::Command,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

#[test]
fn sound_clock_follows_real_time_and_ends() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg {
        eprintln!("No FFmpeg; skipping");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-audio-out-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let video = dir.join("tone.mp4");
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=gray:s=160x90:r=30:d=8", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=8", "-c:v", "libx264", "-c:a", "aac", "-shortest"])
        .arg(&video)
        .status()
        .unwrap();
    assert!(status.success());
    let p = Project::new("tone", video.to_string_lossy(), 8.0, 160, 90, 30.0);
    let child = AudioMix::default().spawn(&engine, &p, 1.0, &dir).unwrap().expect("sound");
    let begun = Instant::now();
    let player = match Player::start(child, 0.0) {
        Ok(player) => player,
        Err(e) => {
            eprintln!("No sound output ({e}); skipping");
            return;
        }
    };
    // Sound starts soon; from then on the clock keeps pace with real time.
    while player.played().is_none() {
        assert!(begun.elapsed() < Duration::from_secs(3), "sound never started: {:?}", player.error());
        std::thread::sleep(Duration::from_millis(5));
    }
    let latency = begun.elapsed();
    let (t0, w0) = (player.played().unwrap(), Instant::now());
    std::thread::sleep(Duration::from_millis(5000));
    let (t1, w1) = (player.played().unwrap(), Instant::now());
    let drift = (t1 - t0) - (w1 - w0).as_secs_f64();
    println!("started after {latency:?}; clock moved {:.3} s in {:.3} s", t1 - t0, (w1 - w0).as_secs_f64());
    assert!(drift.abs() < 0.04, "clock drift {drift:.3} s");
    // Seven seconds of sound from 1.0 s: it ends, having played about that.
    while !player.ended() {
        assert!(begun.elapsed() < Duration::from_secs(11), "never ended");
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(player.error().is_none(), "{:?}", player.error());
    let heard = player.played().unwrap();
    assert!((heard - 7.0).abs() < 0.1, "heard {heard:.3} s of 7 s");
    drop(player);
    let _ = std::fs::remove_dir_all(&dir);
}

/// Started late, the sound skips what the wait cost: its clock agrees with
/// the wall clock since starting, the moment it is heard.
#[test]
fn late_sound_joins_where_the_time_is() {
    let engine = MediaEngine::default();
    if !engine.capabilities().ffmpeg {
        eprintln!("No FFmpeg; skipping");
        return;
    }
    let dir = std::env::temp_dir().join(format!("dogsc-audio-late-{}", SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
    std::fs::create_dir_all(&dir).unwrap();
    let video = dir.join("tone.mp4");
    let status = Command::new(&engine.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=gray:s=160x90:r=30:d=6", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=6", "-c:v", "libx264", "-c:a", "aac", "-shortest"])
        .arg(&video)
        .status()
        .unwrap();
    assert!(status.success());
    let p = Project::new("tone", video.to_string_lossy(), 6.0, 160, 90, 30.0);
    // A first sound teaches the player how long this device takes to start.
    let first = AudioMix::default().spawn(&engine, &p, 0.0, &dir).unwrap().expect("sound");
    let Ok(warm) = Player::start(first, 0.0) else {
        eprintln!("No sound output; skipping");
        return;
    };
    while warm.played().is_none() {
        std::thread::sleep(Duration::from_millis(5));
    }
    drop(warm);
    let pressed = Instant::now();
    let child = AudioMix::default().spawn(&engine, &p, 1.0, &dir).unwrap().expect("sound");
    // The mix is slow to come: what it would have played meanwhile is skipped.
    std::thread::sleep(Duration::from_millis(300));
    let late = Instant::now();
    let player = match Player::start_late(child, 0.0) {
        Ok(player) => player,
        Err(e) => {
            eprintln!("No sound output ({e}); skipping");
            return;
        }
    };
    while player.played().is_none() {
        assert!(pressed.elapsed() < Duration::from_secs(3), "sound never started: {:?}", player.error());
        std::thread::sleep(Duration::from_millis(5));
    }
    std::thread::sleep(Duration::from_millis(500));
    // Late start counts from `start_late`.
    let behind = late.elapsed().as_secs_f64() - player.played().unwrap();
    println!("sound clock {:.3} s behind the wall clock", behind);
    assert!(behind.abs() < 0.06, "sound clock {behind:.3} s off the wall clock");
    drop(player);
    let _ = std::fs::remove_dir_all(&dir);
}
