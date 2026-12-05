import { useId } from "react";
import { CURSOR_VIEWBOX, cssColor, cursorStyleDefinition, type CursorStyleDefinition } from "./cursorStyles";

/** Vector cursor drawn from the shared sprite definition. `size` is the box side in CSS pixels. */
export function CursorGlyph({ style, size, className, rotation = 0, anchored = false }: {
  style: CursorStyleDefinition | string | undefined; size: number | string; className?: string; rotation?: number; anchored?: boolean;
}) {
  const definition = typeof style === "object" ? style : cursorStyleDefinition(style);
  const gradientId = useId().replace(/:/g, "");
  const fill = (index: number) => definition.shapes[index].fillGradient ? `url(#${gradientId}-${index})` : cssColor(definition.shapes[index].fill);
  const [hx, hy] = definition.hotspot;
  const unit = typeof size === "number" ? size / CURSOR_VIEWBOX : 0;
  const shadow = definition.shadow && unit > 0
    ? `drop-shadow(${(definition.shadow.dx * unit).toFixed(2)}px ${(definition.shadow.dy * unit).toFixed(2)}px ${(definition.shadow.blur * unit).toFixed(2)}px ${cssColor(definition.shadow.color)})`
    : undefined;
  return (
    <svg viewBox={`0 0 ${CURSOR_VIEWBOX} ${CURSOR_VIEWBOX}`} className={className} aria-hidden="true" overflow="visible"
      style={{
        width: size, height: size, filter: shadow, overflow: "visible",
        // Anchored glyphs put the hotspot on their parent's origin (the pointer).
        ...(anchored && unit > 0 ? {
          position: "absolute", left: -hx * unit, top: -hy * unit,
          transformOrigin: `${(hx / CURSOR_VIEWBOX) * 100}% ${(hy / CURSOR_VIEWBOX) * 100}%`,
          transform: rotation ? `rotate(${rotation.toFixed(3)}deg)` : undefined,
        } : null),
      }}>
      <defs>{definition.shapes.map((shape, index) => shape.fillGradient && <radialGradient key={index} id={`${gradientId}-${index}`} gradientUnits="userSpaceOnUse"
        cx={shape.fillGradient.cx} cy={shape.fillGradient.cy} r={shape.fillGradient.radius} colorInterpolation="sRGB">
        {shape.fillGradient.stops.map(stop => <stop key={stop.offset} offset={stop.offset} stopColor={cssColor(stop.color)} />)}
      </radialGradient>)}</defs>
      {definition.shapes.map((shape, index) => shape.type === "polygon"
        ? <polygon key={index} points={shape.points.map(([x, y]) => `${x},${y}`).join(" ")} fill={fill(index)}
            stroke={cssColor(shape.stroke)} strokeWidth={shape.strokeWidth} strokeLinejoin="round" paintOrder="normal" />
        : <ellipse key={index} cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} fill={fill(index)}
            stroke={cssColor(shape.stroke)} strokeWidth={shape.strokeWidth} />)}
    </svg>
  );
}
