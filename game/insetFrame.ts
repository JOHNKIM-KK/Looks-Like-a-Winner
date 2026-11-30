import { overlayLayout } from "./overlayLayout";

const BORDER_PX = 3;
const RADIUS_PX = 12;

export type InsetFrameRect = { left: number; top: number; width: number; height: number };

/**
 * The inset's rounded border and label, as DOM over the canvas. The camera viewport is square, so
 * the border's content box sits exactly on it: CSS paints the area between the square corner and
 * the inner curve as border, which hides the viewport's corners.
 */
export function createInsetFrame(parent: HTMLElement) {
  const { style } = overlayLayout;
  const frame = document.createElement("div");
  frame.dataset.testid = "event-inset";
  frame.style.cssText = [
    "position:absolute",
    "box-sizing:content-box",
    "pointer-events:none",
    "display:none",
    "z-index:5",
    `border:${BORDER_PX}px solid ${style.border}`,
    `border-radius:${RADIUS_PX}px`,
    "box-shadow:0 6px 18px rgba(0,0,0,0.35)",
  ].join(";");
  const label = document.createElement("div");
  label.style.cssText = [
    "position:absolute",
    "left:8px",
    "top:8px",
    "padding:2px 9px 3px",
    "border-radius:6px",
    `background:${style.panel}`,
    `color:${style.text}`,
    `font-family:${style.fontFamily}`,
    "font-weight:700",
    "letter-spacing:0.02em",
    "white-space:nowrap",
  ].join(";");
  frame.appendChild(label);
  parent.appendChild(frame);
  let shown = "";

  return {
    /** `rect` is the camera viewport in CSS px. Null hides the frame. */
    show(rect: InsetFrameRect | null, alpha: number, text: string) {
      const opacity = alpha.toFixed(3);
      const key = rect ? `${rect.left}|${rect.top}|${rect.width}|${rect.height}|${opacity}|${text}` : "";
      if (key === shown) return;
      shown = key;
      if (!rect) {
        frame.style.display = "none";
        return;
      }
      frame.style.display = "block";
      frame.style.left = `${rect.left - BORDER_PX}px`;
      frame.style.top = `${rect.top - BORDER_PX}px`;
      frame.style.width = `${rect.width}px`;
      frame.style.height = `${rect.height}px`;
      frame.style.opacity = opacity;
      label.style.fontSize = `${Math.max(11, Math.round(rect.height * 0.075))}px`;
      label.textContent = text;
    },
    destroy() {
      frame.remove();
    },
  };
}
