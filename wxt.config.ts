import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { defineConfig } from 'wxt';

const PROD_HOST_PERMISSIONS = ['https://generativelanguage.googleapis.com/*'];

const E2E_CONTENT_MATCHES = ['http://127.0.0.1/*', 'http://localhost/*'];

function emitCompressedPtBrDictionary(outDir: string): void {
  const dictDir = path.resolve(process.cwd(), 'node_modules/dictionary-pt');
  const rawAff = fs.readFileSync(path.join(dictDir, 'index.aff'), 'utf8');
  const rawDic = fs.readFileSync(path.join(dictDir, 'index.dic'), 'utf8');

  // Remove comentários e tabelas de sugestão/teclado não usadas na verificação ortográfica
  const minimalAff = rawAff
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        !line.startsWith('#') &&
        !line.startsWith('REP ') &&
        !line.startsWith('MAP ') &&
        !line.startsWith('TRY ')
    )
    .join('\n');

  const targetDir = path.join(outDir, 'dictionaries');
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, 'pt-BR.aff.gz'), gzipSync(minimalAff, { level: 9 }));
  fs.writeFileSync(path.join(targetDir, 'pt-BR.dic.gz'), gzipSync(rawDic, { level: 9 }));
}

export default defineConfig({
  srcDir: 'src',
  publicDir: 'public',
  outDir: 'dist',
  imports: false,
  manifest: {
    name: 'Plain Text — Revisor PT-BR',
    short_name: 'Plain Text',
    description:
      'Revisa ortografia, pontuação e concordância em português do Brasil diretamente em campos de texto, com privacidade.',
    permissions: ['storage'],
    host_permissions: PROD_HOST_PERMISSIONS,
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'none';",
    },
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    action: {
      default_title: 'Plain Text — Editor e Configurações',
      default_icon: {
        16: 'icons/icon-16.png',
        32: 'icons/icon-32.png',
        48: 'icons/icon-48.png',
        128: 'icons/icon-128.png',
      },
    },
  },
  vite: () => ({
    build: {
      sourcemap: false,
    },
  }),
  hooks: {
    'build:manifestGenerated': (wxt, manifest) => {
      if (wxt.config.mode !== 'e2e') {
        return;
      }

      for (const contentScript of manifest.content_scripts ?? []) {
        const existingMatches = contentScript.matches ?? [];
        contentScript.matches = Array.from(new Set([...existingMatches, ...E2E_CONTENT_MATCHES]));
      }
    },
    'build:done': (wxt) => {
      emitCompressedPtBrDictionary(wxt.config.outDir);
    },
  },
});
