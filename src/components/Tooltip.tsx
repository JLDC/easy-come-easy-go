import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** A tooltip that follows the pointer and stays inside the window. */
export function Tooltip({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x + 14, top: y + 14 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left = x + 14;
    let top = y + 14;
    if (left + w > window.innerWidth - 8) left = x - w - 14;
    if (top + h > window.innerHeight - 8) top = y - h - 14;
    setPos({ left: Math.max(8, left), top: Math.max(8, top) });
  }, [x, y, children]);
  return (
    <div className="tooltip" ref={ref} style={pos} role="tooltip">
      {children}
    </div>
  );
}

export const roleVar = (role: string) => `var(--${role})`;
