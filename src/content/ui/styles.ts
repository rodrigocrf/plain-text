export const SHADOW_STYLES = `
:host {
  all: initial !important;
  display: block !important;
  position: fixed !important;
  inset: 0 !important;
  z-index: 2147483647 !important;
  pointer-events: none !important;
  visibility: visible !important;
  opacity: 1 !important;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif !important;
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
  color: var(--pt-checking-color, #0369a1);
  background: var(--pt-checking-surface-bg, #f0f9ff);
  border: 1.5px solid var(--pt-checking-border, #0284c7);
  box-shadow:
    0 2px 6px rgba(15, 23, 42, 0.14),
    0 0 0 2px var(--pt-checking-ring, rgba(2, 132, 199, 0.3));
  animation: pt-preview-pulse 1.15s ease-in-out infinite;
}

.pt-trigger[data-state='idle'][data-analyzing='true']:hover {
  background: var(--pt-checking-surface-bg, #f0f9ff);
  border-color: var(--pt-checking-border, #0284c7);
  transform: scale(1.06);
}

@keyframes pt-preview-pulse {
  0%,
  100% {
    box-shadow:
      0 2px 6px rgba(15, 23, 42, 0.14),
      0 0 0 1.5px var(--pt-checking-ring, rgba(2, 132, 199, 0.24));
  }
  50% {
    box-shadow:
      0 2px 6px rgba(15, 23, 42, 0.14),
      0 0 0 3.5px var(--pt-checking-ring, rgba(2, 132, 199, 0.42));
  }
}

.pt-trigger[data-state='success'] {
  color: var(--pt-clean-icon-color, #15803d);
  background: var(--pt-clean-surface-bg, #ecfdf5);
  border-color: var(--pt-clean-border, #16a34a);
}

.pt-trigger[data-clean='true'] {
  color: var(--pt-clean-icon-color, #15803d);
  background: var(--pt-clean-surface-bg, #ecfdf5);
  border: 1.5px solid var(--pt-clean-border, #16a34a);
  box-shadow:
    0 2px 6px rgba(15, 23, 42, 0.14),
    0 0 0 2px var(--pt-clean-ring, rgba(22, 163, 74, 0.22));
}

.pt-trigger[data-clean='true']:hover {
  background: var(--pt-clean-surface-bg, #ecfdf5);
  border-color: var(--pt-clean-border, #16a34a);
  transform: scale(1.06);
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
  background-color: var(--pt-badge-bg, #dc2626);
  color: var(--pt-badge-text, #ffffff);
  font-size: 9px;
  font-weight: 700;
  line-height: 11px;
  text-align: center;
  box-sizing: border-box;
  pointer-events: none;
}

.pt-trigger-badge[data-badge-mode='analyzing'] {
  background-color: var(--pt-checking-badge-bg, #0369a1);
  color: var(--pt-checking-badge-text, #ffffff);
  letter-spacing: -0.5px;
  animation: pt-badge-breathe 1.1s ease-in-out infinite;
}

.pt-trigger-badge[data-badge-mode='partial'] {
  border-style: dashed;
}

.pt-trigger-badge[data-badge-mode='partial'][data-ai-degraded='true'] {
  opacity: 0.92;
}

@keyframes pt-badge-breathe {
  0%,
  100% {
    opacity: 0.72;
  }
  50% {
    opacity: 1;
  }
}

.pt-trigger-badge[hidden] {
  display: none;
}

.pt-trigger-clean-badge {
  position: absolute;
  top: -6px;
  right: -6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  padding: 0;
  border-radius: 999px;
  border: 1.5px solid #ffffff;
  background: var(--pt-clean-badge-bg, #15803d);
  color: var(--pt-clean-badge-text, #ffffff);
  box-sizing: border-box;
  pointer-events: none;
  animation: pt-clean-pop 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

.pt-trigger-clean-badge[hidden] {
  display: none;
}

.pt-clean-badge-icon {
  width: 9px;
  height: 9px;
  display: block;
}

@keyframes pt-clean-pop {
  from {
    transform: scale(0.5);
    opacity: 0;
  }
  to {
    transform: scale(1);
    opacity: 1;
  }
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

.pt-checking-track {
  opacity: 0.24;
}

.pt-checking-core {
  animation: pt-checking-core-pulse 1.15s ease-in-out infinite;
}

@keyframes pt-checking-core-pulse {
  0%,
  100% {
    opacity: 0.45;
  }
  50% {
    opacity: 1;
  }
}

@keyframes pt-rotate {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .pt-trigger[data-state='idle'][data-analyzing='true'],
  .pt-trigger-badge[data-badge-mode='analyzing'],
  .pt-checking-core,
  .pt-shortcut-hint {
    animation: none;
  }

  .pt-checking-icon.pt-spin {
    animation-duration: 2.4s;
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

.pt-shortcut-hint {
  position: fixed;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 240px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: rgba(15, 23, 42, 0.84);
  color: #f1f5f9;
  font-size: 10.5px;
  line-height: 1.3;
  letter-spacing: 0.01em;
  box-shadow: 0 3px 10px rgba(15, 23, 42, 0.16);
  pointer-events: none;
  user-select: none;
  white-space: nowrap;
  opacity: 1;
  transform: translateY(0);
  transition:
    opacity 200ms ease,
    transform 200ms ease;
  animation: pt-hint-enter 160ms ease-out;
}

.pt-shortcut-hint[data-fading='true'] {
  opacity: 0;
  transform: translateY(-2px);
}

.pt-shortcut-hint[hidden] {
  display: none;
}

.pt-shortcut-kbd {
  display: inline-block;
  padding: 0 4px;
  border-radius: 4px;
  border: 1px solid rgba(226, 232, 240, 0.32);
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
  font-family: inherit;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.4;
}

@keyframes pt-hint-enter {
  from {
    opacity: 0;
    transform: translateY(3px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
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

.pt-issue-card {
  position: fixed;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 210px;
  max-width: 340px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid #cbd5e1;
  border-left: 3px solid #ef4444;
  background: #ffffff;
  color: #0f172a;
  font-size: 12px;
  line-height: 1.4;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.2);
  pointer-events: auto;
  box-sizing: border-box;
}

.pt-issue-card[hidden] {
  display: none;
}

.pt-issue-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 5px;
  border-bottom: 1px solid #e2e8f0;
}

.pt-issue-title {
  font-weight: 700;
  font-size: 12px;
  color: #0f172a;
}

.pt-issue-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: #64748b;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}

.pt-issue-close:hover {
  background: #f1f5f9;
  color: #0f172a;
}

.pt-issue-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 230px;
  overflow-y: auto;
}

.pt-issue-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.pt-issue-list .pt-issue-item + .pt-issue-item {
  padding-top: 6px;
  border-top: 1px solid #f1f5f9;
}

.pt-issue-diff {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.pt-issue-original,
.pt-issue-suggestion {
  display: inline-block;
  max-width: 100%;
  padding: 1px 5px;
  border-radius: 4px;
  font-weight: 600;
  font-size: 11.5px;
  word-break: break-word;
}

.pt-issue-original {
  background: #f1f5f9;
  color: #0f172a;
  border-bottom: 2px solid #ef4444;
  text-decoration: line-through;
  text-decoration-thickness: 1px;
}

.pt-issue-arrow {
  color: #64748b;
  font-weight: 600;
  font-size: 11px;
}

.pt-issue-suggestion {
  background: rgba(34, 197, 94, 0.22);
  color: #0f172a;
  border-bottom: 1.5px solid #16a34a;
}

.pt-issue-desc {
  margin: 0;
  color: #334155;
  font-size: 12px;
  line-height: 1.35;
}

.pt-issue-notice {
  margin: 0;
  padding: 5px 7px;
  border-radius: 6px;
  border: 1px solid #99f6e4;
  background: #f0fdfa;
  color: #115e59;
  font-size: 11px;
  line-height: 1.35;
}

.pt-issue-notice[data-variant='warning'] {
  border-color: #fde68a;
  background: #fffbeb;
  color: #92400e;
}

.pt-issue-empty {
  margin: 0;
  color: #475569;
  font-size: 12px;
}

.pt-issue-more {
  color: #64748b;
  font-size: 11px;
  font-weight: 600;
  padding-top: 4px;
}

.pt-issue-footer {
  margin: 0;
  padding-top: 4px;
  border-top: 1px solid #f1f5f9;
  color: #64748b;
  font-size: 11px;
}

.pt-issue-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-top: 5px;
  border-top: 1px solid #f1f5f9;
}

.pt-issue-editor-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border-radius: 6px;
  border: 1px solid rgba(15, 118, 110, 0.35);
  background: #f0fdfa;
  color: #0f766e;
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    border-color 120ms ease;
}

.pt-issue-editor-btn:hover {
  background: #ccfbf1;
  border-color: #0f766e;
}

.pt-issue-editor-btn:focus-visible {
  outline: 2px solid #2563eb;
  outline-offset: 2px;
}
`;
