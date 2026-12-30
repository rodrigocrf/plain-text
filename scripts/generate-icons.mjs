#!/usr/bin/env node
/**
 * Gera os ícones PNG (16, 32, 48 e 128 px) da extensão Plain Text em paleta pastel
 * com optical sizing a partir de SVGs vetoriais renderizados via Chromium.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const OUTPUT_DIR = path.resolve(process.cwd(), 'public/icons');

function buildLargeIconSvg() {
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128" fill="none">
  <defs>
    <linearGradient id="pt-sheet-bg" x1="18" y1="8" x2="110" y2="120" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="100%" stop-color="#F2F4FC" />
    </linearGradient>
    <linearGradient id="pt-pastel-ink" x1="52" y1="96" x2="100" y2="46" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#6982DF" />
      <stop offset="100%" stop-color="#8FA8F8" />
    </linearGradient>
    <filter id="pt-air-shadow" x="0" y="0" width="128" height="128" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
      <feDropShadow dx="0" dy="3" stdDeviation="3.5" flood-color="#2C3245" flood-opacity="0.08" />
    </filter>
  </defs>

  <!-- Folha-squircle pastel com hairline delicada -->
  <g filter="url(#pt-air-shadow)">
    <rect x="8" y="8" width="112" height="112" rx="30" fill="url(#pt-sheet-bg)" />
    <rect x="8.75" y="8.75" width="110.5" height="110.5" rx="29.25" stroke="#D9DFF2" stroke-width="1.5" />
  </g>

  <!-- Linhas editoriais suaves em ardósia-lavanda -->
  <path d="M31 41H85" stroke="#A6B0C6" stroke-width="5.5" stroke-linecap="round" />
  <path d="M31 58H67" stroke="#C5CDE0" stroke-width="5.5" stroke-linecap="round" />
  <path d="M31 75H47" stroke="#DBE0EE" stroke-width="5.5" stroke-linecap="round" />

  <!-- Gesto orgânico de revisão em periwinkle pastel -->
  <path
    d="M57 77.5C62.5 82.5 67 88.5 71 92.5C79.5 79 88.5 66 99 54"
    stroke="url(#pt-pastel-ink)"
    stroke-width="8.5"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <!-- Ponto de luz pastel -->
  <circle cx="96" cy="41" r="4.2" fill="#B8CBFE" />
</svg>`.trim();
}

function buildCompact32Svg() {
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none">
  <defs>
    <linearGradient id="pt-sheet-32" x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF" />
      <stop offset="100%" stop-color="#F2F4FC" />
    </linearGradient>
  </defs>

  <rect x="1.5" y="1.5" width="29" height="29" rx="8" fill="url(#pt-sheet-32)" stroke="#D1D8EE" stroke-width="1" />

  <path d="M7.5 10.2H21" stroke="#A0ABC4" stroke-width="1.8" stroke-linecap="round" />
  <path d="M7.5 15.2H16" stroke="#C0C8DC" stroke-width="1.8" stroke-linecap="round" />
  <path
    d="M14 19.6C15.5 21.1 16.9 22.8 18 24C20.2 20.5 22.5 17 25.2 13.8"
    stroke="#6E87E2"
    stroke-width="2.6"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <circle cx="24.2" cy="10.2" r="1.3" fill="#B6C9FE" />
</svg>`.trim();
}

function buildMicro16Svg() {
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">
  <rect x="0.5" y="0.5" width="15" height="15" rx="4" fill="#FDFEFF" stroke="#CCD4EC" stroke-width="1" />
  <path d="M3.5 5H10.5" stroke="#9CA7C0" stroke-width="1.25" stroke-linecap="round" />
  <path d="M3.5 8H7.2" stroke="#BCC4D9" stroke-width="1.25" stroke-linecap="round" />
  <path
    d="M6.8 10.2C7.6 11 8.3 11.8 8.9 12.4C10.1 10.5 11.4 8.6 12.8 7"
    stroke="#6B85E0"
    stroke-width="1.85"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
</svg>`.trim();
}

const ICON_TARGETS = [
  { size: 128, file: 'icon-128.png', svg: buildLargeIconSvg() },
  { size: 48, file: 'icon-48.png', svg: buildLargeIconSvg() },
  { size: 32, file: 'icon-32.png', svg: buildCompact32Svg() },
  { size: 16, file: 'icon-16.png', svg: buildMicro16Svg() },
];

async function renderSvgToPng(page, svg, size, outputPath) {
  await page.setViewportSize({ width: size, height: size });
  const encoded = Buffer.from(svg, 'utf8').toString('base64');
  const html = `<!doctype html><html><body style="margin:0;padding:0;width:${String(size)}px;height:${String(size)}px;background:transparent;overflow:hidden;"><img src="data:image/svg+xml;base64,${encoded}" width="${String(size)}" height="${String(size)}" style="display:block;width:${String(size)}px;height:${String(size)}px;" /></body></html>`;
  await page.setContent(html, { waitUntil: 'load' });
  await page.screenshot({
    path: outputPath,
    omitBackground: true,
    clip: { x: 0, y: 0, width: size, height: size },
  });
}

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ deviceScaleFactor: 1 });
    const page = await context.newPage();
    for (const target of ICON_TARGETS) {
      const outputPath = path.join(OUTPUT_DIR, target.file);
      await renderSvgToPng(page, target.svg, target.size, outputPath);
      console.log(`Gerado: ${path.relative(process.cwd(), outputPath)} (${String(target.size)}px)`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
