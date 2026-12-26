import { MOUSE_SUPPRESSION_WINDOW_MS, type CustomShortcutBinding } from '@/shared/constants';
import { captureCustomKeyboardShortcut, captureCustomMouseShortcut } from '@/shared/shortcut';

export interface ShortcutRecorderCallbacks {
  readonly onCaptured: (binding: CustomShortcutBinding) => void;
  readonly onFeedback: (message: string, variant: 'info' | 'error') => void;
  readonly onRecordingChange: (recording: boolean) => void;
}

export interface ShortcutRecorderElements {
  readonly captureBox: HTMLElement;
  readonly recordButton: HTMLButtonElement;
  readonly cancelButton: HTMLButtonElement;
}

const RESERVED_KEY_FEEDBACK =
  'Para letras, números ou teclas de edição, combine com Ctrl, Alt ou Meta (ou escolha teclas como Tab, F1–F24, Insert, Pause ou botões do mouse).';
const RESERVED_MOUSE_FEEDBACK =
  'Clique esquerdo simples é reservado para posicionar o cursor; use botão do meio, botão lateral (Mouse 4/5) ou combine com Ctrl/Alt.';

export class CustomShortcutRecorder {
  private readonly win: Window;
  private readonly els: ShortcutRecorderElements;
  private readonly callbacks: ShortcutRecorderCallbacks;
  private recording = false;
  private suppressedButton: number | null = null;
  private suppressUntilMs = 0;

  constructor(win: Window, els: ShortcutRecorderElements, callbacks: ShortcutRecorderCallbacks) {
    this.win = win;
    this.els = els;
    this.callbacks = callbacks;
  }

  public isRecording(): boolean {
    return this.recording;
  }

  public start(): void {
    if (this.recording) {
      return;
    }
    this.recording = true;
    this.bindCaptureListeners();
    this.callbacks.onRecordingChange(true);
    this.callbacks.onFeedback(
      'Pressione qualquer tecla, combinação ou botão do mouse agora... (Esc cancela)',
      'info'
    );
  }

  public stop(feedback?: string): void {
    if (!this.recording) {
      return;
    }
    this.recording = false;
    this.unbindCaptureListeners();
    this.callbacks.onRecordingChange(false);
    if (feedback) {
      this.callbacks.onFeedback(feedback, 'info');
    }
  }

  private bindCaptureListeners(): void {
    this.win.addEventListener('keydown', this.handleKeyDown, true);
    this.win.addEventListener('mousedown', this.handleMouseDown, true);
    this.win.addEventListener('mouseup', this.handleSuppressedMouseFollowup, true);
    this.win.addEventListener('auxclick', this.handleSuppressedMouseFollowup, true);
    this.win.addEventListener('contextmenu', this.handleSuppressedMouseFollowup, true);
  }

  private unbindCaptureListeners(): void {
    this.win.removeEventListener('keydown', this.handleKeyDown, true);
    this.win.removeEventListener('mousedown', this.handleMouseDown, true);
  }

  private armFollowupSuppression(button: number): void {
    this.suppressedButton = button;
    this.suppressUntilMs = Date.now() + MOUSE_SUPPRESSION_WINDOW_MS;
    setTimeout(() => {
      if (Date.now() >= this.suppressUntilMs && !this.recording) {
        this.suppressedButton = null;
        this.win.removeEventListener('mouseup', this.handleSuppressedMouseFollowup, true);
        this.win.removeEventListener('auxclick', this.handleSuppressedMouseFollowup, true);
        this.win.removeEventListener('contextmenu', this.handleSuppressedMouseFollowup, true);
      }
    }, MOUSE_SUPPRESSION_WINDOW_MS + 30);
  }

  private readonly handleSuppressedMouseFollowup = (event: MouseEvent): void => {
    const activeSuppression =
      this.suppressedButton !== null &&
      Date.now() <= this.suppressUntilMs &&
      (event.type === 'contextmenu' || event.button === this.suppressedButton);
    if (this.recording || activeSuppression) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.recording) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) {
      return;
    }
    const captured = captureCustomKeyboardShortcut(event);
    if (!captured.ok) {
      this.handleKeyboardCaptureRejection(captured.reason);
      return;
    }
    this.stop();
    this.callbacks.onCaptured(captured.binding);
  };

  private handleKeyboardCaptureRejection(
    reason: 'modifier_only' | 'cancel' | 'reserved_typing_key'
  ): void {
    if (reason === 'cancel') {
      this.stop('Gravação cancelada.');
      return;
    }
    if (reason === 'modifier_only') {
      this.callbacks.onFeedback(
        'Continue segurando e pressione a tecla ou o botão do mouse desejado...',
        'info'
      );
      return;
    }
    this.callbacks.onFeedback(RESERVED_KEY_FEEDBACK, 'error');
  }

  private isControlButtonClick(target: EventTarget | null): boolean {
    return (
      target instanceof Node &&
      (this.els.cancelButton.contains(target) || this.els.recordButton.contains(target))
    );
  }

  private isPlainPrimaryControlClick(event: MouseEvent): boolean {
    if (event.button !== 0 || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) {
      return false;
    }
    return this.isControlButtonClick(event.target);
  }

  private readonly handleMouseDown = (event: MouseEvent): void => {
    if (!this.recording || this.isPlainPrimaryControlClick(event)) {
      return;
    }

    const captured = captureCustomMouseShortcut(event);
    if (!captured.ok) {
      const insideBox = event.target instanceof Node && this.els.captureBox.contains(event.target);
      if (!insideBox) {
        this.stop('Gravação cancelada.');
        return;
      }
      event.preventDefault();
      this.callbacks.onFeedback(RESERVED_MOUSE_FEEDBACK, 'error');
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.armFollowupSuppression(event.button);
    this.stop();
    this.callbacks.onCaptured(captured.binding);
  };
}
