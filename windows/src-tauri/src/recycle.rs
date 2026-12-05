//! Shell operations run in their own STA, independent of Tauri's worker pool.
use std::path::Path;

pub fn directory(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        let path = path.to_path_buf();
        std::thread::Builder::new().name("project-recycle".into()).spawn(move || {
            native::recycle(&path).map_err(|e| format!("无法移到回收站：{e}。请检查文件占用和磁盘回收站设置。"))
        }).map_err(|e| e.to_string())?.join().map_err(|_| "回收站操作异常中断。".to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("回收站仅在 Windows 上可用。".into())
    }
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    #[ignore = "Explicit Windows Shell smoke check; recycles only a newly generated fixture"]
    fn recycles_generated_fixture() {
        let parent = std::env::temp_dir().canonicalize().unwrap();
        let fixture = parent.join(format!("dogsc-recycle-check-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&fixture).unwrap();
        std::fs::write(fixture.join("fixture.txt"), b"Disposable DogSC recycle check").unwrap();
        let resolved = fixture.canonicalize().unwrap();
        assert_eq!(resolved.parent(), Some(parent.as_path()));
        assert!(resolved.file_name().unwrap().to_string_lossy().starts_with("dogsc-recycle-check-"));
        super::directory(&resolved).unwrap();
        assert!(!resolved.exists());
    }
}

#[cfg(windows)]
mod native {
    use std::{path::Path, sync::{Arc, Mutex}};
    use windows::{core::{implement, Error, HRESULT, HSTRING, PCWSTR, Ref, Result}, Win32::{
        Foundation::{E_ABORT, E_FAIL},
        System::Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE},
        UI::Shell::{FileOperation, IFileOperation, IFileOperationProgressSink, IFileOperationProgressSink_Impl, IShellItem, SHCreateItemFromParsingName,
            FOF_NO_UI, FOFX_ADDUNDORECORD, FOFX_EARLYFAILURE, FOFX_RECYCLEONDELETE, TSF_DELETE_RECYCLE_IF_POSSIBLE},
    }};

    struct Apartment;
    impl Drop for Apartment { fn drop(&mut self) { unsafe { CoUninitialize(); } } }

    pub(super) fn recycle(path: &Path) -> Result<()> {
        unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).ok()?;
            let _apartment = Apartment;
            let operation: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER)?;
            operation.SetOperationFlags(FOF_NO_UI | FOFX_ADDUNDORECORD | FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE)?;
            // Shell parsing expects a normal DOS/UNC path, not the canonical verbatim prefix.
            let raw = path.to_string_lossy();
            let shell_path = if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
                format!(r"\\{unc}")
            } else { raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_owned() };
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(shell_path), None)?;
            let outcome = Arc::new(Mutex::new(None));
            let sink: IFileOperationProgressSink = RecycleOnly { outcome: outcome.clone() }.into();
            operation.DeleteItem(&item, &sink)?;
            operation.PerformOperations()?;
            if operation.GetAnyOperationsAborted()?.as_bool() {
                return Err(Error::new(E_ABORT, "操作取消或此位置不支持回收站；未执行永久删除"));
            }
            let status = outcome.lock().unwrap().take().ok_or_else(|| Error::new(E_FAIL, "未收到回收站完成状态"))?;
            status.ok()?;
            if path.exists() { return Err(Error::new(E_FAIL, "项目文件夹仍存在，未完成回收")); }
            Ok(())
        }
    }

    #[implement(IFileOperationProgressSink)]
    struct RecycleOnly { outcome: Arc<Mutex<Option<HRESULT>>> }

    #[allow(non_snake_case)]
    impl IFileOperationProgressSink_Impl for RecycleOnly_Impl {
        fn StartOperations(&self) -> Result<()> { Ok(()) }
        fn FinishOperations(&self, _: HRESULT) -> Result<()> { Ok(()) }
        fn PreDeleteItem(&self, flags: u32, _: Ref<'_, IShellItem>) -> Result<()> {
            // Fail closed if Shell falls back to permanent deletion (e.g. network shares).
            if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 == 0 {
                Err(Error::new(E_ABORT, "该位置不支持移到回收站"))
            } else { Ok(()) }
        }
        fn PostDeleteItem(&self, _: u32, _: Ref<'_, IShellItem>, status: HRESULT, _: Ref<'_, IShellItem>) -> Result<()> {
            *self.outcome.lock().unwrap() = Some(status);
            Ok(())
        }
        fn PreRenameItem(&self, _: u32, _: Ref<'_, IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
        fn PostRenameItem(&self, _: u32, _: Ref<'_, IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<'_, IShellItem>) -> Result<()> { Ok(()) }
        fn PreMoveItem(&self, _: u32, _: Ref<'_, IShellItem>, _: Ref<'_, IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
        fn PostMoveItem(&self, _: u32, _: Ref<'_, IShellItem>, _: Ref<'_, IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<'_, IShellItem>) -> Result<()> { Ok(()) }
        fn PreCopyItem(&self, _: u32, _: Ref<'_, IShellItem>, _: Ref<'_, IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
        fn PostCopyItem(&self, _: u32, _: Ref<'_, IShellItem>, _: Ref<'_, IShellItem>, _: &PCWSTR, _: HRESULT, _: Ref<'_, IShellItem>) -> Result<()> { Ok(()) }
        fn PreNewItem(&self, _: u32, _: Ref<'_, IShellItem>, _: &PCWSTR) -> Result<()> { Ok(()) }
        fn PostNewItem(&self, _: u32, _: Ref<'_, IShellItem>, _: &PCWSTR, _: &PCWSTR, _: u32, _: HRESULT, _: Ref<'_, IShellItem>) -> Result<()> { Ok(()) }
        fn UpdateProgress(&self, _: u32, _: u32) -> Result<()> { Ok(()) }
        fn ResetTimer(&self) -> Result<()> { Ok(()) }
        fn PauseTimer(&self) -> Result<()> { Ok(()) }
        fn ResumeTimer(&self) -> Result<()> { Ok(()) }
    }
}
