import { Expand, Trash2, ZoomIn } from "lucide-react";
import { EasingControls, FocusControls } from "../EffectInspector";
import FocusPicker from "../FocusPicker";
import { t } from "../i18n";
import { videoDuration, type Project, type Zoom } from "../model";
import { resolveZooms } from "../motion";
import { AutoZoomButton } from "../ui/AutoZoomControls";
import { changeZoomPhase, zoomPhaseValues, ZoomPhases } from "../ui/ZoomPhases";
import { RangeControl } from "./RangeControl";

export interface ZoomScreenTarget {
  tile: { name?: string };
  index: number;
  target: { x: number; y: number; scale: number };
}

export interface MotionInspectorProps {
  project: Project | null;
  zoom: Zoom | undefined;
  selectedZoomCount: number;
  zoomScreens: ZoomScreenTarget[];
  autoZoomBusy: boolean;
  onSwitchScreen3d: () => void;
  onRequestAutoZoom: () => void;
  onEditSelectedZooms: (change: (zoom: Zoom) => void) => void;
  onZoomEdit: (key: string, value: number | string) => void;
  onPreviewZoomTarget: () => void;
  onEditProject: (change: (project: Project) => void) => void;
  onSelectedZoomIds: () => string[];
  onDeleteSelectedZooms: () => void;
}

export function MotionInspector({
  project,
  zoom,
  selectedZoomCount,
  zoomScreens,
  autoZoomBusy,
  onSwitchScreen3d,
  onRequestAutoZoom,
  onEditSelectedZooms,
  onZoomEdit,
  onPreviewZoomTarget,
  onEditProject,
  onSelectedZoomIds,
  onDeleteSelectedZooms,
}: MotionInspectorProps) {
  const actualExit =
    zoom && project
      ? resolveZooms(project.zooms, videoDuration(project)).find(
          (item) => item.index === project.zooms.indexOf(zoom),
        )
      : undefined;

  return (
    <div className="inspector-body">
      <h3>{t("运镜类型")}</h3>
      <div className="segmented">
        <button className="selected">
          <ZoomIn size={14} />
          {t("缩放")}
        </button>
        <button onClick={onSwitchScreen3d}>
          <Expand size={14} />
          {t("屏幕 3D")}
        </button>
      </div>
      <AutoZoomButton busy={autoZoomBusy} onClick={onRequestAutoZoom} />
      {zoom && project ? (
        <>
          <h3>{t("构图")}</h3>
          <div className="property-label">
            {t("缩放焦点")}
            <span>{t("拖动以定位")}</span>
          </div>
          {selectedZoomCount > 1 && (
            <p className="fine-print">
              {t("显示当前片段参数；调整将应用于所选缩放片段。")}
            </p>
          )}
          <FocusPicker
            label={t("缩放焦点")}
            value={{ x: zoom.x, y: zoom.y }}
            onChange={(point) => {
              onEditSelectedZooms((z) => Object.assign(z, point));
              onPreviewZoomTarget();
            }}
          >
            {zoomScreens.length > 1 && (
              <div
                className="focus-screen-targets"
                role="group"
                aria-label={t("对准屏幕")}
              >
                {zoomScreens.map(({ tile, index, target }, position) => {
                  const active =
                    Math.abs(zoom.x - target.x) < 1e-3 &&
                    Math.abs(zoom.y - target.y) < 1e-3 &&
                    Math.abs(zoom.scale - target.scale) < 1e-3;
                  const name =
                    zoomScreens.length === 2
                      ? t(position === 0 ? "左屏" : "右屏")
                      : tile.name || t("屏幕 {n}", { n: index + 1 });
                  return (
                    <button
                      key={index}
                      type="button"
                      className={`button ${active ? "selected" : ""}`}
                      aria-pressed={active}
                      title={t("把焦点放到 {name} 中心，放大到刚好铺满", { name })}
                      onClick={() => {
                        onEditSelectedZooms((z) => Object.assign(z, target));
                        onPreviewZoomTarget();
                      }}
                    >
                      {t("对准{name}", { name })}
                    </button>
                  );
                })}
              </div>
            )}
          </FocusPicker>
          <RangeControl
            label={t("目标放大倍数")}
            min={1}
            max={3}
            step={0.05}
            unit="×"
            value={zoom.scale}
            onChange={(v) => onZoomEdit("scale", v)}
          />
          <ZoomPhases
            zoom={zoom}
            values={zoomPhaseValues(project, zoom.id, videoDuration(project))}
            onChange={(phase, value) => {
              onEditProject((p) =>
                onSelectedZoomIds().forEach((id) =>
                  changeZoomPhase(p, id, phase, value, videoDuration(p)),
                ),
              );
              onPreviewZoomTarget();
            }}
          />
          {actualExit && Math.abs(actualExit.exit - zoom.exitDuration) > 0.001 && (
            <p className="fine-print">
              {actualExit.exit === 0
                ? t("衔接下一段，不缩回")
                : t("可用缩回时长：{seconds} 秒", {
                    seconds: actualExit.exit.toFixed(2),
                  })}
            </p>
          )}
          <EasingControls
            easing={zoom.easing}
            curve={zoom.customCurve}
            onChange={(easing, customCurve) =>
              onEditSelectedZooms((z) => Object.assign(z, { easing, customCurve }))
            }
          />
          <FocusControls
            title="片段聚焦柔化"
            toggleLabel="跟随当前缩放片段启用"
            value={zoom.focusEffect}
            onChange={(value) =>
              onEditSelectedZooms((z) => {
                z.focusEffect = value ? structuredClone(value) : undefined;
              })
            }
          />
          <button
            className="text-button danger"
            onClick={onDeleteSelectedZooms}
          >
            <Trash2 size={14} />
            {t("删除缩放片段")}
          </button>
        </>
      ) : (
        <div className="motion-empty">
          <ZoomIn size={28} />
          <strong>{t("选择一个缩放片段")}</strong>
          <p>
            {t(
              "选择视频后点击上方按钮生成自动运镜，或在时间轴中选择缩放片段调整参数。",
            )}
          </p>
        </div>
      )}
    </div>
  );
}
