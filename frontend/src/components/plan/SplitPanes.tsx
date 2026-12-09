import { GripVertical } from "lucide-react";
import { useRef, useState, type CSSProperties, type ReactNode } from "react";

const defaultWidths = [26, 32, 42];
const minimum = [205, 250, 330];

export function SplitPanes({
  documentPane,
  constraintPane,
  resultPane,
}: {
  documentPane: ReactNode;
  constraintPane: ReactNode;
  resultPane: ReactNode;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [widths, setWidths] = useState(defaultWidths);
  const drag = useRef<{ x: number; widths: number[] } | null>(null);

  function resize(index: number, delta: number, start: number[]) {
    const available = (grid.current?.clientWidth ?? 0) - 20;
    if (available < minimum.reduce((total, size) => total + size, 0)) return;
    const current = (start[index] * available) / 100;
    const next = (start[index + 1] * available) / 100;
    const moved = Math.max(minimum[index] - current, Math.min(delta, next - minimum[index + 1]));
    const change = (moved / available) * 100;
    setWidths(
      start.map((size, i) =>
        i === index ? size + change : i === index + 1 ? size - change : size,
      ),
    );
  }

  const divider = (index: number, label: string) => (
    <div
      className="pw-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(widths[index])}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, widths };
      }}
      onPointerMove={(event) => {
        if (drag.current) resize(index, event.clientX - drag.current.x, drag.current.widths);
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onDoubleClick={() => setWidths(defaultWidths)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        resize(index, event.key === "ArrowLeft" ? -16 : 16, widths);
      }}
    >
      <GripVertical size={12} />
    </div>
  );

  return (
    <div
      className="pw-panes"
      ref={grid}
      style={
        {
          "--pw-left": `${widths[0]}fr`,
          "--pw-mid": `${widths[1]}fr`,
          "--pw-right": `${widths[2]}fr`,
        } as CSSProperties
      }
    >
      {documentPane}
      {divider(0, "Resize document and constraints panes")}
      {constraintPane}
      {divider(1, "Resize constraints and results panes")}
      {resultPane}
    </div>
  );
}
