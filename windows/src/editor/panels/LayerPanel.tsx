import { InspectorViewportTools } from "../../ui/ViewportTools";
import EffectInspector from "../../EffectInspector";
import { t } from "../../i18n";
import type { Project } from "../../model";
import { InspectorHeader, useInspectorScroll } from "../../ui/inspector";

export interface LayerPanelProps {
  mode: "sticker" | "redaction";
  onModeChange?: (mode: "sticker" | "redaction") => void;
  project: Project | null;
  edit: (fn: (p: Project) => void) => void;
  editLive: (fn: (p: Project) => void, commit: boolean) => void;
  sourceId: string | null;
  onPick?: (kind: import("../../TimelineEffectTracks").EffectKind,id:string)=>void;
  cancelLive?:()=>void;
  selectedEffectId: string;
  getTime: () => number;
  onError: (error: unknown) => void;
  onOpenRecorder: () => void;
}

export function LayerPanel({
  mode,
  project,
  edit,
  editLive,
  sourceId,
  cancelLive,selectedEffectId, onPick,
  getTime,
  onError,
  onOpenRecorder,
}: LayerPanelProps) {
  const scroll = useInspectorScroll(`layer-${mode}`);
  const stickerCount = project?.stickers?.length || 0;
  const redactionCount = project?.redactions?.length || 0;

  return (
    <div className="insp-root insp-panel-shell">
      <InspectorHeader
        actions={<InspectorViewportTools crop={mode === "sticker"} />}
        title={mode === "sticker" ? t("贴图") : t("遮罩与强调")}
        scope="layer"
        scopeLabel={
          mode === "sticker"
            ? t("共 {count} 张贴图", { count: stickerCount })
            : t("共 {count} 个区域", { count: redactionCount })
        }
      />

      <div className="insp-panel-body insp-scroll" {...scroll}>
        <div className="insp-legacy-embed">
          <EffectInspector cancelLive={cancelLive}
            editLive={editLive}
            panel={mode}
            project={project}
            edit={edit}
            sourceId={sourceId}
            getTime={getTime}
            onError={onError}
            onOpenRecorder={onOpenRecorder}
            selection={selectedEffectId} onPick={onPick}
          />
        </div>
      </div>
    </div>
  );
}
