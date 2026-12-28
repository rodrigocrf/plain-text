import type { ExportArtifact } from '@/core/export/index';

export interface FileExportAdapter {
  download(artifact: ExportArtifact): void;
  copyText(text: string): Promise<boolean>;
  print(): void;
}

export function createBrowserFileExportAdapter(
  doc: Document = document,
  win: Window = window
): FileExportAdapter {
  return {
    download(artifact: ExportArtifact): void {
      const arrayBuffer = new ArrayBuffer(artifact.bytes.byteLength);
      new Uint8Array(arrayBuffer).set(artifact.bytes);
      const blob = new Blob([arrayBuffer], { type: artifact.mimeType });
      const url = URL.createObjectURL(blob);
      const anchor = doc.createElement('a');
      anchor.href = url;
      anchor.download = artifact.filename;
      anchor.rel = 'noopener';
      anchor.hidden = true;
      doc.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1_000);
    },
    async copyText(text: string): Promise<boolean> {
      try {
        await win.navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    print(): void {
      win.print();
    },
  };
}
