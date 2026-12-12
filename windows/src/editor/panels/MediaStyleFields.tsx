import { t } from "../../i18n";
import type { Sticker } from "../../model";
import {
  InspectorSection,
  SelectField,
  SliderField,
  ToggleField,
  ColorField,
  CurveField,
  ELEMENT_CURVE_PRESETS,
} from "../../ui/inspector";
const STICKER_ANIMATIONS = [
  { id: "none", name: "无" },
  { id: "fade", name: "淡入淡出" },
  { id: "pop", name: "弹出" },
  { id: "slideLeft", name: "从左侧滑入" },
  { id: "slideRight", name: "从右侧滑入" },
  { id: "slideUp", name: "从上方滑入" },
  { id: "slideDown", name: "从下方滑入" },
  { id: "slideTopLeft", name: "从左上滑入" },
  { id: "slideTopRight", name: "从右上滑入" },
  { id: "slideBottomLeft", name: "从左下滑入" },
  { id: "slideBottomRight", name: "从右下滑入" },
];

type NumericKey = {
  [K in keyof Sticker]-?: NonNullable<Sticker[K]> extends number ? K : never;
}[keyof Sticker];
export function MediaStyleFields({
  value: s,
  update,
  main = false,
}: {
  value: Partial<Sticker>;
  update: (patch: Partial<Sticker>, commit?: boolean) => void;
  main?: boolean;
}) {
  const anim = STICKER_ANIMATIONS.map((a) => ({ value: a.id, label: t(a.name) }));
  const number = (
    key: NumericKey,
    label: string,
    defaultValue: number,
    max = 1,
    min = 0,
    step = 0.01,
    unit?: string,
  ) => (
    <SliderField
      label={label}
      min={min}
      max={max}
      step={step}
      unit={unit}
      defaultValue={defaultValue}
      value={s[key] ?? defaultValue}
      onChange={(n) => update({ [key]: n }, false)}
      onCommit={(n) => update({ [key]: n }, true)}
    />
  );
  return (
    <>
      <InspectorSection title={t("外观")} defaultOpen>
        <ToggleField label={t("水平翻转")} checked={!!s.flipX} onChange={(flipX) => update({ flipX })} />
        <ToggleField label={t("垂直翻转")} checked={!!s.flipY} onChange={(flipY) => update({ flipY })} />
        {number("opacity", t("不透明度"), 1)}
        {number("cornerRadius", t("圆角"), main ? 0 : 18, 160, 0, 1)}
        {number("borderWidth", t("描边宽度"), 0, 40, 0, 1)}
        {!!s.borderWidth && (
          <ColorField
            label={t("描边颜色")}
            value={s.borderColor ?? "#ffffff"}
            defaultValue="#ffffff"
            onChange={(borderColor) => update({ borderColor }, false)}
            onCommit={(borderColor) => update({ borderColor }, true)}
          />
        )}
        {number("shadowOpacity", t("阴影"), main ? 0 : 0.28)}
        {(s.shadowOpacity ?? (main ? 0 : 0.28)) > 0 && (
          <>
            {number("shadowRadius", t("阴影柔和"), 24, 120, 0, 1)}
            {number("shadowOffsetX", t("阴影水平偏移"), 0, 80, -80, 1)}
            {number("shadowOffsetY", t("阴影垂直偏移"), 10, 80, -80, 1)}
          </>
        )}
      </InspectorSection>
      <InspectorSection title={t("动画")} defaultOpen>
        <SelectField
          label={t("进入")}
          value={s.animation ?? "none"}
          options={anim}
          onChange={(animation) => update({ animation })}
        />
        {s.animation &&
          s.animation !== "none" &&
          number("enterDuration", t("进入时长"), 0.7, 3, 0, 0.05, "s")}
        <SelectField
          label={t("持续动作")}
          value={s.holdMotion ?? "none"}
          options={[
            { value: "none", label: t("无") },
            { value: "push", label: t("缓慢推进") },
            { value: "pull", label: t("缓慢拉远") },
            { value: "breathe", label: t("呼吸缩放") },
          ]}
          onChange={(v) => update({ holdMotion: v as Sticker["holdMotion"] })}
        />
        {s.holdMotion && s.holdMotion !== "none" && (
          <>
            {number("motionAmount", t("动作幅度"), 0.08, 0.5)}
            {number("motionSpeed", t("动作速度"), 1, 4, 0.1, 0.05)}
          </>
        )}
        <SelectField
          label={t("退出")}
          value={s.exitAnimation ?? "__auto__"}
          defaultValue="__auto__"
          options={[{ value: "__auto__", label: t("自动（反向）") }, ...anim]}
          onChange={(v) => update({ exitAnimation: v === "__auto__" ? undefined : v })}
        />
        {(s.exitAnimation ?? s.animation ?? "none") !== "none" &&
          number("exitDuration", t("退出时长"), 0.22, 3, 0, 0.05, "s")}
        <CurveField
          label={t("动画曲线")}
          presets={ELEMENT_CURVE_PRESETS}
          defaultEasing="swift"
          easing={s.animationCurve ?? "swift"}
          curve={s.customCurve}
          onChange={(animationCurve, customCurve) => update({ animationCurve, customCurve })}
        />
      </InspectorSection>
    </>
  );
}
