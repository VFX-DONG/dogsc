use dogsc_core::{
    load_project_package, new_id, save_project_package, PointerEvent, Project, Sticker,
};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("dogsc-workspace-save-{}", new_id()));
        fs::create_dir_all(&root).unwrap();
        Self(root)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn files(root: &Path) -> Vec<PathBuf> {
    fn collect(root: &Path, base: &Path, out: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(root).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                collect(&path, base, out)
            } else {
                out.push(path.strip_prefix(base).unwrap().to_owned());
            }
        }
    }
    let mut out = vec![];
    collect(root, root, &mut out);
    out.sort();
    out
}
fn raw_project(source: &Path) -> Project {
    Project::new("Capture", source.to_string_lossy(), 2.0, 1920, 1080, 30.0)
}

#[test]
fn repeated_in_place_save_preserves_track_paths_bytes_and_portability() {
    let fixture = Fixture::new();
    let package = fixture.0.join("Capture.dogscproject");
    fs::create_dir_all(package.join("media")).unwrap();
    fs::create_dir_all(package.join("assets")).unwrap();
    let assets = [
        ("media/recording.mp4", b"screen".as_slice()),
        ("media/recording.mp4.camera.mp4", b"camera"),
        ("media/recording.mp4.microphone.m4a", b"microphone"),
        (
            "media/recording.mp4.pointer.json",
            b"original pointer sidecar",
        ),
        ("assets/sticker.png", b"sticker"),
        ("assets/background.png", b"background"),
    ];
    for (path, bytes) in &assets {
        fs::write(package.join(path), bytes).unwrap();
    }
    let mut project = raw_project(&package.join("media/recording.mp4"));
    project.camera.enabled = true;
    project.camera.source_path = package
        .join("media/recording.mp4.camera.mp4")
        .to_string_lossy()
        .into_owned();
    project.audio.microphone_path = package
        .join("media/recording.mp4.microphone.m4a")
        .to_string_lossy()
        .into_owned();
    project.stickers.push(Sticker {
        source_path: package
            .join("assets/sticker.png")
            .to_string_lossy()
            .into_owned(),
        ..Default::default()
    });
    project.canvas.background =
        format!("image:{}", package.join("assets/background.png").display());
    project.pointer_events.push(PointerEvent {
        time: 0.5,
        x: 0.2,
        y: 0.4,
        kind: "leftClick".into(),
        extra: Default::default(),
    });
    let snapshots = assets
        .iter()
        .map(|(path, _)| {
            let metadata = fs::metadata(package.join(path)).unwrap();
            (
                (*path).to_owned(),
                metadata.modified().unwrap(),
                metadata.len(),
            )
        })
        .collect::<Vec<_>>();
    let mut saved = save_project_package(&project, &package).unwrap();
    for revision in 0..3 {
        saved.name = format!("Revision {revision}");
        saved = save_project_package(&saved, &package).unwrap();
    }
    assert_eq!(
        files(&package).len(),
        assets.len() + 1,
        "in-place autosave must not duplicate media"
    );
    for (path, modified, len) in snapshots {
        let metadata = fs::metadata(package.join(&path)).unwrap();
        assert_eq!(metadata.modified().unwrap(), modified);
        assert_eq!(metadata.len(), len);
    }
    for (path, bytes) in &assets {
        assert_eq!(fs::read(package.join(path)).unwrap(), *bytes);
    }
    let manifest: Value =
        serde_json::from_slice(&fs::read(package.join("project.json")).unwrap()).unwrap();
    assert_eq!(manifest["sourcePath"], "media/recording.mp4");
    assert_eq!(
        manifest["camera"]["sourcePath"],
        "media/recording.mp4.camera.mp4"
    );
    assert_eq!(
        manifest["audio"]["microphonePath"],
        "media/recording.mp4.microphone.m4a"
    );
    assert_eq!(
        manifest["canvas"]["background"],
        "image:assets/background.png"
    );
    assert_eq!(manifest["pointerEvents"].as_array().unwrap().len(), 1);
    let moved = fixture.0.join("Moved.dogscproject");
    fs::rename(&package, &moved).unwrap();
    let loaded = load_project_package(&moved, |_| {
        panic!("native project should not need media probing")
    })
    .unwrap();
    assert!(loaded.warnings.is_empty());
    assert_eq!(loaded.project.name, "Revision 2");
    assert!(Path::new(&loaded.project.source_path)
        .canonicalize()
        .unwrap()
        .starts_with(moved.canonicalize().unwrap()));
    assert!(Path::new(&loaded.project.camera.source_path).is_file());
    assert!(Path::new(&loaded.project.audio.microphone_path).is_file());
    assert_eq!(loaded.project.pointer_events.len(), 1);
}

fn directory_link(link: &Path, target: &Path) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let result=std::process::Command::new("powershell.exe").args(["-NoProfile","-NonInteractive","-Command","New-Item -ItemType Junction -Path $env:DOGSC_TEST_LINK -Target $env:DOGSC_TEST_OUTSIDE -ErrorAction Stop | Out-Null"]).env("DOGSC_TEST_LINK",link).env("DOGSC_TEST_OUTSIDE",target).creation_flags(0x08000000).output().unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link).unwrap();
    }
}

#[test]
fn first_media_save_cannot_follow_a_destination_directory_junction() {
    let fixture = Fixture::new();
    let package = fixture.0.join("Capture.dogscproject");
    let outside = fixture.0.join("Outside");
    fs::create_dir_all(&package).unwrap();
    fs::create_dir_all(&outside).unwrap();
    directory_link(&package.join("media"), &outside);
    let source = fixture.0.join("screen.mp4");
    fs::write(&source, b"screen recording").unwrap();
    let result = save_project_package(&raw_project(&source), &package);
    assert!(result.is_err());
    assert_eq!(
        fs::read_dir(&outside).unwrap().count(),
        0,
        "save escaped through destination media junction"
    );
    assert!(!package.join("project.json").exists());
}

#[test]
fn save_as_cannot_copy_assets_through_a_destination_directory_junction() {
    let fixture = Fixture::new();
    let source = fixture.0.join("screen.mp4");
    fs::write(&source, b"screen recording").unwrap();
    let original = fixture.0.join("Original.dogscproject");
    let saved = save_project_package(&raw_project(&source), &original).unwrap();
    let copied = fixture.0.join("Copied.dogscproject");
    let outside = fixture.0.join("Outside");
    fs::create_dir_all(&copied).unwrap();
    fs::create_dir_all(&outside).unwrap();
    directory_link(&copied.join("media"), &outside);
    assert!(save_project_package(&saved, &copied).is_err());
    assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    assert_eq!(fs::read(&saved.source_path).unwrap(), b"screen recording");
}
