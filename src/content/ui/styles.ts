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
  font-family:
    'Segoe UI Variable Text',
    'Segoe UI Variable',
    'Inter',
    -apple-system,
    BlinkMacSystemFont,
    'Segoe UI',
    sans-serif !important;
  -webkit-font-smoothing: antialiased !important;
}

.pt-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  --pt-surface: rgba(252, 253, 255, 0.98);
  --pt-surface-soft: #f1f3fb;
  --pt-surface-hover: #e8ecf9;
  --pt-border: #e3e6f2;
  --pt-divider: #eceff8;
  --pt-text: #2c3245;
  --pt-muted: #68718a;
  --pt-accent: #5e78d8;
  --pt-accent-soft: #e6ecff;
  --pt-accent-soft-hover: #d8e2ff;
  --pt-accent-ink: #273c7a;
  --pt-ring-cutout: #ffffff;
  --pt-tooltip-bg: rgba(44, 50, 69, 0.92);
  --pt-tooltip-text: #f7f8fc;
  --pt-tooltip-border: rgba(255, 255, 255, 0.14);
  --pt-shadow-sm: 0 1px 2px rgba(44, 50, 69, 0.06), 0 4px 12px rgba(44, 50, 69, 0.08);
  --pt-shadow-lg: 0 2px 6px rgba(44, 50, 69, 0.06), 0 14px 34px rgba(44, 50, 69, 0.13);
  --pt-error-bg: #fdeef0;
  --pt-error-border: #f3c3c9;
  --pt-error-text: #9a3741;
  --pt-success-bg: #e9f8ef;
  --pt-success-border: #bce6cd;
  --pt-success-text: #236142;
  --pt-loading-bg: #eef2ff;
  --pt-loading-border: #cad8fa;
  --pt-loading-text: #344e99;
  --pt-notice-info-bg: #eef2ff;
  --pt-notice-info-border: #d2ddfb;
  --pt-notice-info-text: #344e99;
  --pt-notice-warn-bg: #fdf6e5;
  --pt-notice-warn-border: #eed49b;
  --pt-notice-warn-text: #7a561e;
}

.pt-root[data-theme='dark'] {
  --pt-surface: rgba(29, 32, 45, 0.97);
  --pt-surface-soft: #252a3b;
  --pt-surface-hover: #2e3449;
  --pt-border: #323952;
  --pt-divider: #2a3045;
  --pt-text: #eceef8;
  --pt-muted: #9ea6be;
  --pt-accent: #a7befa;
  --pt-accent-soft: rgba(167, 190, 250, 0.16);
  --pt-accent-soft-hover: rgba(167, 190, 250, 0.25);
  --pt-accent-ink: #c7d7fd;
  --pt-ring-cutout: #1d202d;
  --pt-tooltip-bg: rgba(36, 41, 58, 0.96);
  --pt-tooltip-text: #eceef8;
  --pt-tooltip-border: rgba(167, 190, 250, 0.24);
  --pt-shadow-sm: 0 2px 5px rgba(0, 0, 0, 0.26), 0 6px 14px rgba(0, 0, 0, 0.3);
  --pt-shadow-lg: 0 4px 12px rgba(0, 0, 0, 0.32), 0 16px 38px rgba(0, 0, 0, 0.45);
  --pt-error-bg: #322128;
  --pt-error-border: rgba(242, 162, 170, 0.36);
  --pt-error-text: #f6bcc2;
  --pt-success-bg: #1e2e29;
  --pt-success-border: rgba(134, 217, 168, 0.34);
  --pt-success-text: #ace7c4;
  --pt-loading-bg: #222940;
  --pt-loading-border: rgba(167, 190, 250, 0.36);
  --pt-loading-text: #c7d7fd;
  --pt-notice-info-bg: rgba(167, 190, 250, 0.14);
  --pt-notice-info-border: rgba(167, 190, 250, 0.3);
  --pt-notice-info-text: #c7d7fd;
  --pt-notice-warn-bg: rgba(243, 206, 134, 0.13);
  --pt-notice-warn-border: rgba(243, 206, 134, 0.3);
  --pt-notice-warn-text: #f6dca2;
}

.pt-trigger {
  position: fixed;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid rgba(105, 130, 223, 0.34);
  border-radius: 999px;
  background: var(--pt-surface);
  backdrop-filter: blur(8px);
  color: var(--pt-accent);
  box-shadow: var(--pt-shadow-sm);
  cursor: pointer;
  pointer-events: auto;
  user-select: none;
  transition:
    transform 150ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 150ms ease,
    border-color 150ms ease,
    box-shadow 150ms ease;
}

.pt-trigger:hover {
  background: var(--pt-surface-soft);
  border-color: rgba(105, 130, 223, 0.62);
  box-shadow:
    0 2px 5px rgba(44, 50, 69, 0.08),
    0 6px 16px rgba(105, 130, 223, 0.18);
  transform: translateY(-0.5px) scale(1.06);
}

.pt-trigger:active {
  transform: scale(0.97);
}

.pt-trigger:focus-visible {
  outline: 2px solid var(--pt-accent);
  outline-offset: 2px;
}

.pt-trigger[hidden] {
  display: none;
}

.pt-trigger[data-state='loading'] {
  color: var(--pt-accent);
  background: var(--pt-loading-bg);
  border-color: var(--pt-loading-border);
  cursor: progress;
}

.pt-trigger[data-state='idle'][data-analyzing='true'] {
  color: var(--pt-checking-color, #0369a1);
  background: var(--pt-checking-surface-bg, #f0f9ff);
  border: 1.5px solid var(--pt-checking-border, #0284c7);
  box-shadow:
    0 2px 6px rgba(44, 50, 69, 0.08),
    0 0 0 2px var(--pt-checking-ring, rgba(2, 132, 199, 0.24));
  animation: pt-preview-pulse 1.35s ease-in-out infinite;
}

.pt-trigger[data-state='idle'][data-analyzing='true']:hover {
  background: var(--pt-checking-surface-bg, #f0f9ff);
  border-color: var(--pt-checking-border, #0284c7);
  transform: translateY(-0.5px) scale(1.06);
}

@keyframes pt-preview-pulse {
  0%,
  100% {
    box-shadow:
      0 2px 6px rgba(44, 50, 69, 0.08),
      0 0 0 1.5px var(--pt-checking-ring, rgba(2, 132, 199, 0.2));
  }
  50% {
    box-shadow:
      0 2px 8px rgba(44, 50, 69, 0.1),
      0 0 0 3.5px var(--pt-checking-ring, rgba(2, 132, 199, 0.36));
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
    0 1px 3px rgba(44, 50, 69, 0.06),
    0 0 0 2px var(--pt-clean-ring, rgba(22, 163, 74, 0.18));
}

.pt-trigger[data-clean='true']:hover {
  background: var(--pt-clean-surface-bg, #ecfdf5);
  border-color: var(--pt-clean-border, #16a34a);
  transform: translateY(-0.5px) scale(1.06);
}

.pt-trigger[data-state='error'] {
  color: var(--pt-error-text);
  background: var(--pt-error-bg);
  border-color: var(--pt-error-border);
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
  top: -5px;
  right: -5px;
  min-width: 15px;
  height: 15px;
  padding: 0 3.5px;
  border-radius: 999px;
  border: 1.5px solid var(--pt-ring-cutout);
  background-color: var(--pt-badge-bg, #dc2626);
  color: var(--pt-badge-text, #ffffff);
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  line-height: 12px;
  text-align: center;
  box-sizing: border-box;
  box-shadow: 0 1px 3px rgba(44, 50, 69, 0.18);
  pointer-events: none;
}

.pt-trigger-badge[data-badge-mode='analyzing'] {
  background-color: var(--pt-checking-badge-bg, #0369a1);
  color: var(--pt-checking-badge-text, #ffffff);
  letter-spacing: -0.5px;
  animation: pt-badge-breathe 1.2s ease-in-out infinite;
}

.pt-trigger-badge[data-badge-mode='partial'] {
  box-shadow:
    0 1px 3px rgba(44, 50, 69, 0.18),
    0 0 0 1px var(--pt-ring-cutout);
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
  top: -5px;
  right: -5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  padding: 0;
  border-radius: 999px;
  border: 1.5px solid var(--pt-ring-cutout);
  background: var(--pt-clean-badge-bg, #15803d);
  color: var(--pt-clean-badge-text, #ffffff);
  box-sizing: border-box;
  box-shadow: 0 1px 3px rgba(44, 50, 69, 0.16);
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
  animation: pt-rotate 900ms linear infinite;
}

.pt-checking-track {
  opacity: 0.22;
}

.pt-checking-core {
  animation: pt-checking-core-pulse 1.3s ease-in-out infinite;
}

@keyframes pt-checking-core-pulse {
  0%,
  100% {
    opacity: 0.42;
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
  .pt-trigger,
  .pt-trigger[data-state='idle'][data-analyzing='true'],
  .pt-trigger-badge[data-badge-mode='analyzing'],
  .pt-trigger-clean-badge,
  .pt-checking-core,
  .pt-shortcut-hint {
    animation: none;
    transition: none;
  }

  .pt-checking-icon.pt-spin {
    animation-duration: 2.4s;
  }
}

.pt-tooltip {
  position: fixed;
  max-width: 240px;
  padding: 6px 11px;
  border-radius: 9px;
  border: 1px solid var(--pt-tooltip-border);
  background: var(--pt-tooltip-bg);
  backdrop-filter: blur(10px);
  color: var(--pt-tooltip-text);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.35;
  letter-spacing: -0.005em;
  box-shadow: var(--pt-shadow-sm);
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
  gap: 5px;
  max-width: 250px;
  padding: 4px 9px;
  border-radius: 999px;
  border: 1px solid var(--pt-tooltip-border);
  background: var(--pt-tooltip-bg);
  backdrop-filter: blur(10px);
  color: var(--pt-tooltip-text);
  font-size: 11px;
  font-weight: 450;
  line-height: 1.3;
  box-shadow: var(--pt-shadow-sm);
  pointer-events: none;
  user-select: none;
  white-space: nowrap;
  opacity: 1;
  transform: translateY(0);
  transition:
    opacity 200ms ease,
    transform 200ms ease;
  animation: pt-hint-enter 160ms cubic-bezier(0.22, 1, 0.36, 1);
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
  padding: 0 5px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.24);
  background: rgba(255, 255, 255, 0.14);
  color: #ffffff;
  font-family: inherit;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.45;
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
  gap: 9px;
  max-width: 336px;
  padding: 7px 12px;
  border-radius: 11px;
  border: 1px solid var(--pt-border);
  background: var(--pt-surface);
  backdrop-filter: blur(12px);
  color: var(--pt-text);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.38;
  box-shadow: var(--pt-shadow-lg);
  pointer-events: auto;
}

.pt-popover[hidden] {
  display: none;
}

.pt-popover[data-variant='success'] {
  border-color: var(--pt-success-border);
  background: var(--pt-success-bg);
  color: var(--pt-success-text);
}

.pt-popover[data-variant='error'] {
  border-color: var(--pt-error-border);
  background: var(--pt-error-bg);
  color: var(--pt-error-text);
}

.pt-popover[data-variant='loading'] {
  border-color: var(--pt-loading-border);
  background: var(--pt-loading-bg);
  color: var(--pt-loading-text);
}

.pt-popover-text {
  margin: 0;
}

.pt-action-btn {
  padding: 4px 10px;
  border: 1px solid currentColor;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.2);
  color: inherit;
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms ease;
}

.pt-action-btn:hover {
  background: rgba(255, 255, 255, 0.42);
}

.pt-action-btn:focus-visible {
  outline: 2px solid var(--pt-accent);
  outline-offset: 1px;
}

.pt-action-btn[hidden] {
  display: none;
}

.pt-issue-card {
  position: fixed;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 220px;
  max-width: 336px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--pt-border);
  border-left: 2.5px solid #ef4444;
  background: var(--pt-surface);
  backdrop-filter: blur(12px);
  color: var(--pt-text);
  font-size: 12px;
  line-height: 1.42;
  box-shadow: var(--pt-shadow-lg);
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
  padding-bottom: 7px;
  border-bottom: 1px solid var(--pt-divider);
}

.pt-issue-title {
  font-weight: 600;
  font-size: 12.5px;
  letter-spacing: -0.01em;
  color: var(--pt-text);
}

.pt-issue-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--pt-muted);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.pt-issue-close:hover {
  background: var(--pt-surface-soft);
  color: var(--pt-text);
}

.pt-issue-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
  max-height: 204px;
  overflow-y: auto;
}

.pt-issue-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pt-issue-list .pt-issue-item + .pt-issue-item {
  padding-top: 8px;
  border-top: 1px solid var(--pt-divider);
}

.pt-issue-diff {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.pt-issue-original,
.pt-issue-suggestion {
  display: inline-block;
  max-width: 100%;
  padding: 1.5px 6px;
  border-radius: 5px;
  font-weight: 550;
  font-size: 11.5px;
  word-break: break-word;
}

.pt-issue-original {
  background: var(--pt-surface-soft);
  color: var(--pt-muted);
  border-bottom: 1.5px solid #ef4444;
  text-decoration: line-through;
  text-decoration-thickness: 1px;
}

.pt-issue-arrow {
  color: var(--pt-muted);
  font-weight: 500;
  font-size: 11px;
}

.pt-issue-suggestion {
  background: rgba(34, 197, 94, 0.16);
  color: var(--pt-text);
  border-bottom: 1.5px solid #16a34a;
}

.pt-issue-desc {
  margin: 0;
  color: var(--pt-muted);
  font-size: 12px;
  line-height: 1.42;
}

.pt-issue-notice {
  margin: 0;
  padding: 6px 9px;
  border-radius: 8px;
  border: 1px solid var(--pt-notice-info-border);
  background: var(--pt-notice-info-bg);
  color: var(--pt-notice-info-text);
  font-size: 11.5px;
  line-height: 1.4;
}

.pt-issue-notice[data-variant='warning'] {
  border-color: var(--pt-notice-warn-border);
  background: var(--pt-notice-warn-bg);
  color: var(--pt-notice-warn-text);
}

.pt-issue-empty {
  margin: 0;
  color: var(--pt-muted);
  font-size: 12px;
}

.pt-issue-more {
  color: var(--pt-muted);
  font-size: 11px;
  font-weight: 600;
  padding-top: 4px;
}

.pt-issue-footer {
  margin: 0;
  padding-top: 6px;
  border-top: 1px solid var(--pt-divider);
  color: var(--pt-muted);
  font-size: 11px;
}

.pt-issue-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding-top: 6px;
  border-top: 1px solid var(--pt-divider);
}

.pt-issue-editor-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 7px;
  border: 1px solid rgba(105, 130, 223, 0.28);
  background: var(--pt-accent-soft);
  color: var(--pt-accent-ink);
  font: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    border-color 120ms ease;
}

.pt-issue-editor-btn:hover {
  background: var(--pt-accent-soft-hover);
  border-color: rgba(105, 130, 223, 0.5);
}

.pt-issue-editor-btn:focus-visible {
  outline: 2px solid var(--pt-accent);
  outline-offset: 2px;
}
`;
