import {componentWarning,validComponent,type GraphicComponent} from "../../graphicComponent";
import { t } from "../../i18n";
import { useRef, useState } from "react";
import { Type, Sparkles, Move } from "lucide-react";
import type { Project } from "../../model";
import { betweenPlanes, planeAt } from "../../followGeometry";
import {
  FAMILIES,
  latestClick,
  screenPointOnCanvas,
  type Family,
  type GraphicStyle,
} from "../../effectPresets";
import { graphicContent } from "../../graphicBindings";
import { calloutFollowPatch, type CalloutOverlay } from "../../visualOverlays";
import {
  ColorField,
  HintText,
  InspectorButton,
  InspectorSection,
  SelectField,
  SegmentedField,
  SliderField,
  ToggleField,
  Vec2Field,
} from "../../ui/inspector";

export function GraphicEditor({
  item,
  project,
  getTime,
  onUpdate,
}: {
  item: CalloutOverlay;
  project: Project;
  getTime: () => number;
  onUpdate: (patch: Partial<CalloutOverlay>, commit?: boolean) => void;
}) {
  const style = item.graphic!;
  const patch = (delta: Partial<GraphicStyle>, commit = true) =>
    onUpdate({ graphic: { ...style, ...delta } }, commit);
  const layout=style.component && validComponent(style.component)?style.component:null;
  const warning=componentWarning(style.component);
  const setLayout=(value:Partial<GraphicComponent>,commit=true)=>{if(layout)patch({component:{...layout,...value}},commit);};
  const guide = style.purpose === "guide";
  const dirty = useRef(false);
  const initial = useRef(item.text);
  const [missingClick, setMissingClick] = useState(false);
  function attach(next: boolean) {
    onUpdate(calloutFollowPatch(project,item,getTime(),next),true);
  }
  return (
    <>
      <InspectorSection title={t("内容")} icon={Type} defaultOpen>
        <SelectField
          label={t("文字来源")}
          value={style.binding}
          options={[
            { value: "manual", label: t("手动输入") },
            { value: "chapter", label: t("当前章节") },
            { value: "shortcut", label: t("最近快捷键") },
            { value: "click", label: t("最近点击") },
            { value: "cursor", label: t("录制光标坐标") },
            { value: "progress", label: t("项目进度") },
            { value: "project", label: t("项目名称") },
          ]}
          onChange={(binding) => {
            const content = graphicContent(project, item, getTime());
            onUpdate({
              graphic: { ...style, binding },
              ...(binding === "manual"
                ? { text: content.text.slice(0, 240), badgeNumber: content.index }
                : {}),
            });
          }}
        />
        {style.binding !== "manual" && (
          <HintText tone="muted">
            {style.binding==="chapter"?t("跟随书签名称与编号。没有章节时显示备用文字。"):
              style.binding==="shortcut"?t("只使用快捷键，1.6 秒后恢复备用文字。"):
              style.binding==="click"?t("点击名称显示 1.6 秒，随后恢复备用文字。"):""}
            {graphicContent(project,item,getTime()).missing?t("当前没有对应数据，使用备用文字。"):""}
            {t("切回手动输入可保留当前内容。")}
          </HintText>
        )}
        <textarea
          className="graphic-copy"
          aria-label={style.binding === "manual" ? t("图文内容") : t("备用文字")}
          rows={3}
          maxLength={240}
          placeholder={style.binding === "manual" ? t("输入文字，可换行") : t("备用文字，留空则隐藏")}
          value={item.text}
          onFocus={() => {
            initial.current = item.text;
          }}
          onChange={(e) => {
            dirty.current = true;
            onUpdate({ text: e.target.value }, false);
          }}
          onBlur={(e) => {
            if (dirty.current) {
              dirty.current = false;
              onUpdate({ text: e.target.value }, true);
            }
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              dirty.current = false;
              onUpdate({ text: initial.current });
              e.currentTarget.blur();
            }
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur();
          }}
        />
        {["step", "chapter"].includes(style.purpose) && style.binding !== "chapter" && (
          <SliderField
            label={t("序号")}
            value={item.badgeNumber ?? 1}
            min={1}
            max={999}
            format="int"
            defaultValue={1}
            onChange={(badgeNumber) => onUpdate({ badgeNumber }, false)}
            onCommit={(badgeNumber) => onUpdate({ badgeNumber })}
          />
        )}
      </InspectorSection>
      {warning && <HintText tone="muted">{warning}</HintText>}
      {layout && <InspectorSection title={t("组件布局")} icon={Move} defaultOpen>
        <HintText tone="muted">{layout.id} · v{layout.format} · r{layout.revision}</HintText>
        <SegmentedField label={t("排列")} value={layout.layout} options={[{value:"row",label:t("横向")},{value:"column",label:t("纵向")}]}
          onChange={value=>setLayout({layout:value as GraphicComponent["layout"]})}/>
        <SegmentedField label={t("对齐")} value={layout.align} options={[{value:"start",label:t("起点")},{value:"center",label:t("居中")},{value:"end",label:t("终点")}]}
          onChange={value=>setLayout({align:value as GraphicComponent["align"]})}/>
        {(["padding","gap","radius"] as const).map(k=><SliderField key={k} label={k==="padding"?t("内边距"):k==="gap"?t("间距"):t("圆角")}
          min={k==="padding"?12:0} max={k==="padding"?60:48} step={1} value={layout[k]}
          onChange={v=>setLayout({[k]:v},false)} onCommit={v=>setLayout({[k]:v})}/>)}
        {layout.elements.map((part,i)=>{
          if(!("label" in part))return null;
          const update=(delta:Partial<typeof part>,commit:boolean)=>setLayout({elements:layout.elements.map((p,j)=>i===j?{...part,...delta}:p)},commit);
          return <div key={i}>
            {part.kind==="label" && <input className="graphic-copy" aria-label={t("辅助文字")} maxLength={48} value={part.label} onChange={e=>update({label:e.target.value},false)} onBlur={e=>update({label:e.target.value},true)}/>}
            <SliderField label={part.kind==="content"?t("字号"):t("辅助字号")} min={22} max={88} step={1} value={part.size}
              onChange={size=>update({size},false)} onCommit={size=>update({size},true)}/>
            <ToggleField label={t("强调底色")} checked={part.emphasis} onChange={emphasis=>update({emphasis},true)}/>
          </div>;
        })}
      </InspectorSection>}
      <InspectorSection title={t("外观与动画")} icon={Sparkles} defaultOpen>
        {style.purpose !== "text" && (
          <SelectField
            label={t("系列")}
            value={style.family}
            options={Object.entries(FAMILIES).map(([value, f]) => ({
              value: value as Family,
              label: t(f.label),
            }))}
            onChange={(family) =>
              onUpdate({
                graphic: { ...style, family },
                accentColor:
                  item.accentColor === FAMILIES[style.family].color
                    ? FAMILIES[family].color
                    : item.accentColor,
              })
            }
          />
        )}
        <ColorField
          label={style.purpose === "text" ? t("文字颜色") : t("强调色")}
          value={item.accentColor || "#FFFFFF"}
          defaultValue={style.purpose === "text" ? "#FFFFFF" : FAMILIES[style.family].color}
          onChange={(accentColor) => onUpdate({ accentColor }, false)}
          onCommit={(accentColor) => onUpdate({ accentColor })}
        />
        <SegmentedField
          label={t("底色")}
          value={style.surface}
          options={[
            { value: "contrast", label: t("默认") },
            { value: "dark", label: t("深色") },
            { value: "light", label: t("浅色") },
          ]}
          onChange={(surface) => patch({ surface: surface as GraphicStyle["surface"] })}
        />
        <SegmentedField
          label={t("动画")}
          value={style.motion}
          options={[
            { value: "still", label: t("静止") },
            { value: "gentle", label: t("轻柔") },
            { value: "lively", label: t("活泼") },
          ]}
          onChange={(motion) => patch({ motion: motion as GraphicStyle["motion"] })}
        />
        <SliderField
          label={t("不透明度")}
          min={0}
          max={1}
          step={0.01}
          format="percent"
          displayScale={100}
          value={style.opacity}
          defaultValue={1}
          onChange={(opacity) => patch({ opacity }, false)}
          onCommit={(opacity) => patch({ opacity })}
        />
      </InspectorSection>
      <InspectorSection title={t("位置与大小")} icon={Move} defaultOpen>
        <SliderField
          label={t("缩放")}
          min={0.25}
          max={3}
          step={0.01}
          format="percent"
          displayScale={100}
          value={style.scale}
          defaultValue={1}
          onChange={(scale) => patch({ scale }, false)}
          onCommit={(scale) => patch({ scale })}
        />
        <SliderField
          label={t("旋转")}
          min={-180}
          max={180}
          step={1}
          format="deg"
          value={style.rotation}
          defaultValue={0}
          onChange={(rotation) => patch({ rotation }, false)}
          onCommit={(rotation) => patch({ rotation })}
        />
        <ToggleField label={t("位置跟随录屏运镜")} checked={item.attachToScreen} onChange={attach} />
        <Vec2Field
          label={t("位置")}
          prefixX="X"
          prefixY="Y"
          format="percent"
          displayScale={100}
          min={0}
          max={1}
          step={0.001}
          decimals={1}
          value={{ x: item.x, y: item.y }}
          defaultValue={{ x: 0.5, y: 0.5 }}
          onChange={(pt) => onUpdate(pt, false)}
          onCommit={(pt) => onUpdate(pt)}
        />
        {guide && (
          <>
            <Vec2Field
              label={t("指向")}
              prefixX="X"
              prefixY="Y"
              format="percent"
              displayScale={100}
              min={0}
              max={1}
              step={0.001}
              decimals={1}
              value={{ x: item.targetX, y: item.targetY }}
              defaultValue={{ x: 0.4, y: 0.6 }}
              onChange={(pt) => onUpdate({ targetX: pt.x, targetY: pt.y }, false)}
              onCommit={(pt) => onUpdate({ targetX: pt.x, targetY: pt.y })}
            />
            <InspectorButton
              size="sm"
              onClick={() => {
                const time = getTime(),
                  event = latestClick(project, time);
                setMissingClick(!event);
                if (!event) return;
                const at = item.attachToScreen ? event : screenPointOnCanvas(project, time, event);
                const [targetX,targetY]=betweenPlanes(planeAt(project,time),item.followPlane,at.x,at.y);
                onUpdate({targetX,targetY});
              }}
            >
              {t("指向最近点击")}
            </InspectorButton>
            {missingClick && (
              <HintText tone="muted">{t("当前片段前 5 秒内没有点击记录，可直接拖动画布上的端点。")}</HintText>
            )}
          </>
        )}
      </InspectorSection>
    </>
  );
}
