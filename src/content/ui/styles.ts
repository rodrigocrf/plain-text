export const SHADOW_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}

.pt-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
}

.pt-trigger {
  position: fixed;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid rgba(15, 118, 110, 0.32);
  border-radius: 6px;
  background: #ffffff;
  color: #0f766e;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.16);
  cursor: pointer;
  pointer-events: auto;
  user-select: none;
  transition: transform 120ms ease, background-color 120ms ease, border-color 120ms ease;
}

.pt-trigger:hover {
  background: #f0fdfa;
  border-color: #0f766e;
  transform: scale(1.06);
}

.pt-trigger:focus-visible {
  outline: 2px solid #2563eb;
  outline-offset: 2px;
}

.pt-trigger[hidden] {
  display: none;
}

.pt-trigger[data-state='loading'] {
  color: #1d4ed8;
  border-color: rgba(29, 78, 216, 0.4);
  cursor: progress;
}

.pt-trigger[data-state='idle'][data-analyzing='true'] {
  animation: pt-preview-pulse 1.4s ease-in-out infinite;
}

@keyframes pt-preview-pulse {
  0%,
  100% {
    box-shadow: 0 2px 6px rgba(15, 23, 42, 0.16);
  }
  50% {
    box-shadow: 0 0 0 2px rgba(15, 118, 110, 0.28);
  }
}

.pt-trigger[data-state='success'] {
  color: #15803d;
  background: #f0fdf4;
  border-color: rgba(21, 128, 61, 0.45);
}

.pt-trigger[data-state='error'] {
  color: #b91c1c;
  background: #fef2f2;
  border-color: rgba(185, 28, 28, 0.45);
}

.pt-icon {
  width: 14px;
  height: 14px;
  display: block;
}

.pt-trigger-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.pt-trigger-badge {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 999px;
  border: 1.5px solid #ffffff;
  font-size: 9px;
  font-weight: 700;
  line-height: 12px;
  text-align: center;
  box-sizing: border-box;
  pointer-events: none;
}

.pt-trigger-badge[hidden] {
  display: none;
}

.pt-highlight-layer,
.pt-underline-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  overflow: visible;
  will-change: transform;
}

.pt-highlight-layer {
  opacity: 1;
  transition: opacity 450ms ease;
}

.pt-highlight-layer[data-fading='true'] {
  opacity: 0;
}

.pt-correction-mark {
  position: absolute;
  border-radius: 3px;
  box-sizing: border-box;
  pointer-events: none;
}

.pt-underline-svg {
  position: absolute;
  pointer-events: none;
  overflow: visible;
}

.pt-mirror {
  position: fixed;
  visibility: hidden;
  pointer-events: none;
  overflow: hidden;
  z-index: -1;
}

.pt-spin {
  animation: pt-rotate 850ms linear infinite;
}

@keyframes pt-rotate {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.pt-tooltip {
  position: fixed;
  max-width: 220px;
  padding: 6px 10px;
  border-radius: 6px;
  background: #0f172a;
  color: #f8fafc;
  font-size: 12px;
  line-height: 1.35;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.28);
  pointer-events: auto;
  white-space: nowrap;
}

.pt-tooltip[hidden] {
  display: none;
}

.pt-popover {
  position: fixed;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 320px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #0f172a;
  font-size: 12px;
  line-height: 1.35;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.18);
  pointer-events: auto;
}

.pt-popover[hidden] {
  display: none;
}

.pt-popover[data-variant='success'] {
  border-color: #86efac;
  background: #f0fdf4;
  color: #14532d;
}

.pt-popover[data-variant='error'] {
  border-color: #fca5a5;
  background: #fef2f2;
  color: #7f1d1d;
}

.pt-popover[data-variant='loading'] {
  border-color: #bfdbfe;
  background: #eff6ff;
  color: #1e3a8a;
}

.pt-popover-text {
  margin: 0;
}

.pt-action-btn {
  padding: 3px 8px;
  border: 1px solid currentColor;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.pt-action-btn:hover {
  background: rgba(15, 23, 42, 0.08);
}

.pt-action-btn[hidden] {
  display: none;
}
`;
