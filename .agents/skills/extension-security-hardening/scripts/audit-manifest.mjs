#!/usr/bin/env node
/**
 * Auditor de segurança para manifest.json (Manifest V3).
 * Uso: node audit-manifest.mjs <caminho/para/manifest.json>
 * Sem dependências externas. Retorna código 1 se encontrar falhas críticas.
 */

import fs from 'node:fs';
import path from 'node:path';

const manifestPath = process.argv[2];
if (!manifestPath) {
  console.error('Uso: node audit-manifest.mjs <caminho/para/manifest.json>');
  process.exit(2);
}

const resolvedPath = path.resolve(manifestPath);
if (!fs.existsSync(resolvedPath)) {
  console.error(`Arquivo não encontrado: ${resolvedPath}`);
  process.exit(2);
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
} catch (err) {
  console.error(`Erro ao fazer parse do JSON: ${err.message}`);
  process.exit(2);
}

const errors = [];
const warnings = [];

// 1. Versão do Manifest
if (manifest.manifest_version !== 3) {
  errors.push(`manifest_version deve ser 3 (encontrado: ${manifest.manifest_version}).`);
}

// 2. Permissões de alto risco
const HIGH_RISK_PERMISSIONS = new Set([
  'debugger',
  'cookies',
  'webRequest',
  'webRequestBlocking',
  'history',
  'bookmarks',
  'clipboardRead',
  'management',
  'nativeMessaging',
  'proxy',
  'tabs',
]);

for (const perm of manifest.permissions ?? []) {
  if (HIGH_RISK_PERMISSIONS.has(perm)) {
    errors.push(`Permissão de alto risco detectada em permissions: "${perm}". Remova ou justifique formalmente em ADR.`);
  }
}

// 3. Host permissions amplas
const BROAD_HOST_PATTERNS = new Set(['<all_urls>', '*://*/*', 'http://*/*', 'https://*/*']);
for (const host of manifest.host_permissions ?? []) {
  if (BROAD_HOST_PATTERNS.has(host)) {
    errors.push(
      `host_permissions excessivamente amplo: "${host}". Restrinja a endpoints de API específicos ou mova para optional_host_permissions.`
    );
  } else if (host.startsWith('http://') && !host.startsWith('http://localhost')) {
    errors.push(`host_permissions inseguro (HTTP sem TLS): "${host}".`);
  }
}

// 4. CSP restritiva
const csp = manifest.content_security_policy?.extension_pages ?? '';
if (!csp) {
  warnings.push('content_security_policy.extension_pages não declarada explicitamente (recomenda-se declarar "script-src \'self\'; object-src \'none\';").');
} else {
  if (/unsafe-eval|unsafe-inline/i.test(csp)) {
    errors.push(`CSP insegura detectada em extension_pages: "${csp}".`);
  }
  if (/http:\/\//i.test(csp)) {
    errors.push(`CSP permite origem HTTP sem TLS: "${csp}".`);
  }
}

// 5. web_accessible_resources
for (const entry of manifest.web_accessible_resources ?? []) {
  const matches = entry.matches ?? [];
  if (matches.includes('<all_urls>') || matches.includes('*://*/*')) {
    warnings.push(
      `web_accessible_resources exposto a todas as origens (${JSON.stringify(entry.resources)}). Evite expor recursos desnecessários para prevenir fingerprinting.`
    );
  }
}

// 6. Content scripts em todas as páginas — lembrar de isolamento e bloqueio de campos sensíveis
for (const cs of manifest.content_scripts ?? []) {
  if ((cs.matches ?? []).some((m) => BROAD_HOST_PATTERNS.has(m))) {
    warnings.push(
      'content_scripts inclui padrão amplo de URLs. Confirme que o bloqueio de campos sensíveis e o isolamento em Shadow DOM estão cobertos por testes.'
    );
  }
  if (cs.world === 'MAIN') {
    errors.push('content_scripts configurado com world: "MAIN". Use o isolated world padrão para proteger a extensão contra scripts da página.');
  }
}

console.log(`Auditoria de manifest: ${resolvedPath}`);
for (const w of warnings) console.warn(`[AVISO] ${w}`);
for (const e of errors) console.error(`[ERRO]  ${e}`);

if (errors.length > 0) {
  console.error(`\nFalha na auditoria: ${errors.length} erro(s), ${warnings.length} aviso(s).`);
  process.exit(1);
}

console.log(`\nAuditoria aprovada com 0 erros e ${warnings.length} aviso(s).`);
