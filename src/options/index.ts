export function initializeOptionsPage(): void {
  const statusEl = document.getElementById('options-status');
  if (statusEl) {
    statusEl.textContent =
      'Plain Text carregado. Configurações completas serão adicionadas na Fase 5.';
  }
}
