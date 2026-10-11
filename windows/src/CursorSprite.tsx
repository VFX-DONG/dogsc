import { CURSOR_VIEWBOX, clickPrimitives, cssColor, cursorStyleDefinition, type ClickStyle, type CursorStyleDefinition } from "./cursorStyles";

/** Vector cursor drawn from the shared sprite definition. `size` is the box side in CSS pixels. */
export function CursorGlyph({ style, size, className, rotation = 0, anchored = false }: {
  style: CursorStyleDefinition | string | undefined; size: number | string; className?: string; rotation?: number; anchored?: boolean;
}) {
  const definition = typeof style === "object" ? style : cursorStyleDefinition(style);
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
      {definition.shapes.map((shape, index) => shape.type === "polygon"
        ? <polygon key={index} points={shape.points.map(([x, y]) => `${x},${y}`).join(" ")} fill={cssColor(shape.fill)}
            stroke={cssColor(shape.stroke)} strokeWidth={shape.strokeWidth} strokeLinejoin="round" paintOrder="normal" />
        : <ellipse key={index} cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} fill={cssColor(shape.fill)}
            stroke={cssColor(shape.stroke)} strokeWidth={shape.strokeWidth} />)}
    </svg>
  );
}

/** Non-ripple click feedback centred on the hotspot. Sizes are CSS pixels. */
export function ClickFeedback({ style, progress, base, envelope, color }: { style: ClickStyle; progress: number; base: number; envelope: number; color: string }) {
  // Only one cursor is drawn at a time; the colour keeps differently tinted glows apart.
  const gradient = `click-glow-${color.replace(/[^a-zA-Z0-9]/g, "")}`;
  const parts = clickPrimitives(style, progress, base, envelope);
  if (!parts.length) return null;
  const extent = Math.max(...parts.map(part => (part.kind === "dot" ? Math.hypot(part.x, part.y) + part.radius : part.radius + (part.kind === "ring" ? part.width : 0)))) + 2;
  return (
    <svg className="click-feedback" aria-hidden="true" width={extent * 2} height={extent * 2} viewBox={`${-extent} ${-extent} ${extent * 2} ${extent * 2}`}
      style={{ position: "absolute", left: -extent, top: -extent, width: extent * 2, height: extent * 2, overflow: "visible", pointerEvents: "none", zIndex: 0 }}>
      <defs>
        <radialGradient id={gradient}>
          <stop offset="0%" stopColor={color} stopOpacity={1} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </radialGradient>
      </defs>
      {parts.map((part, index) => {
        if (part.kind === "ring") return <circle key={index} r={part.radius} fill="none" stroke={color} strokeWidth={part.width} opacity={part.alpha} />;
        if (part.kind === "glow") return <circle key={index} r={part.radius} fill={`url(#${gradient})`} opacity={part.alpha} />;
        if (part.kind === "dot") return <circle key={index} cx={part.x} cy={part.y} r={part.radius} fill={color} opacity={part.alpha} />;
        return <circle key={index} r={part.radius} fill={color} opacity={part.alpha} />;
      })}
    </svg>
  );
}
