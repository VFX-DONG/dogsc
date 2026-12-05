import { useCallback, useEffect, useState } from "react";
import { t, translateMessage } from "../i18n";
import type { UpdateState } from "../settings/SettingsDialog";
import {
  automaticCheckDue,
  checkForUpdates,
  loadUpdatePreferences,
  saveUpdatePreferences,
} from "../settings/updates";

export function useUpdateChecker({
  native,
  standalone,
  onNotify,
}: {
  native: boolean;
  standalone: string | null;
  onNotify: (message: string) => void;
}) {
  const [updateState, setUpdateState] = useState<UpdateState>(() => ({
    checking: false,
    automatic: loadUpdatePreferences().automatic,
  }));

  const runUpdateCheck = useCallback(
    async (manual: boolean) => {
      setUpdateState((state) => ({ ...state, checking: true, error: undefined }));
      try {
        const result = await checkForUpdates();
        saveUpdatePreferences({
          ...loadUpdatePreferences(),
          lastCheck: result.checkedAt,
        });
        setUpdateState((state) => ({ ...state, checking: false, result }));
        if (!manual && result.status === "available") {
          onNotify(
            t("发现 DogSC 新版本 {version}，可在「设置 › 关于」中下载。", {
              version: result.release.version,
            }),
          );
        }
      } catch (error) {
        const message = translateMessage(
          error instanceof Error ? error.message : String(error),
        );
        setUpdateState((state) => ({
          ...state,
          checking: false,
          error: manual
            ? /fetch|network/i.test(message)
              ? t("无法连接 GitHub，请检查网络后重试。")
              : message
            : undefined,
        }));
      }
    },
    [onNotify],
  );

  useEffect(() => {
    if (!native || standalone || !automaticCheckDue(loadUpdatePreferences())) return;
    const timer = setTimeout(() => void runUpdateCheck(false), 8000);
    return () => clearTimeout(timer);
  }, [native, standalone, runUpdateCheck]);

  const setAutomaticUpdate = useCallback((automatic: boolean) => {
    saveUpdatePreferences({ ...loadUpdatePreferences(), automatic });
    setUpdateState((state) => ({ ...state, automatic }));
  }, []);

  return { updateState, runUpdateCheck, setAutomaticUpdate };
}
