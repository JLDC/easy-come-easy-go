import { useLayoutEffect, useRef, useState } from 'react';

/** Width of an element, kept current with a ResizeObserver. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

let canvas: HTMLCanvasElement | null = null;

/** The chart label font, as a canvas font string. */
export const FONT = '12.5px system-ui, -apple-system, "Segoe UI", sans-serif';

/** Rendered width of a string in the page font. */
export function textWidth(s: string, font = FONT): number {
  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  // Some mobile browsers restrict canvas. Estimate label widths for the SVG instead.
  if (!ctx) return s.length * 7.5;
  ctx.font = font;
  return ctx.measureText(s).width;
}
