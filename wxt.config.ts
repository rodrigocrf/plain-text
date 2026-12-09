import { defineConfig } from 'wxt';

const PROD_HOST_PERMISSIONS = [
  'https://generativelanguage.googleapis.com/*',
  'https://api.languagetool.org/*',
];

const E2E_CONTENT_MATCHES = ['http://127.0.0.1/*', 'http://localhost/*'];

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
      default_title: 'Plain Text — Configurações',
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
  },
});
