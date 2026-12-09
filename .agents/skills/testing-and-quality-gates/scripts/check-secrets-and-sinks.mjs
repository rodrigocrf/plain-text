#!/usr/bin/env node
/**
 * Scanner estático de segredos hardcoded e sinks perigosos de DOM/JS.
 * Uso: node check-secrets-and-sinks.mjs <diretorio-alvo>
 * Sem dependências externas. Retorna código 1 se encontrar violações.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF_PATH = path.resolve(fileURLToPath(import.meta.url));

const targetDir = process.argv[2] ?? 'src';
const resolvedDir = path.resolve(targetDir);

if (!fs.existsSync(resolvedDir)) {
  console.error(`Diretório não encontrado: ${resolvedDir}`);
  process.exit(2);
}

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.html']);
const TEXT_CONFIG_EXTENSIONS = new Set(['.json', '.yml', '.yaml', '.toml', '.md', '.sh', '.ps1', '.txt']);
const IGNORED_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage']);

const FORBIDDEN_FILENAMES = [
  { id: 'FORBIDDEN_ENV_FILE', pattern: /^\.env(\..+)?$/i, allow: /^\.env\.(example|sample|template)$/i, message: 'Arquivo .env não deve existir/ser versionado em repositório público.' },
  { id: 'FORBIDDEN_KEY_FILE', pattern: /\.(pem|key|p12|pfx|jks)$/i, message: 'Arquivo de chave/certificado privado detectado no repositório.' },
];

const FORBIDDEN_RELATIVE_PATHS = [
  { id: 'FORBIDDEN_WORKSPACE_MCP', pattern: /(^|\/)\.agents\/mcp_config\.json$/i, message: 'mcp_config.json dentro do workspace pode vazar tokens em repositório público; use ~/.gemini/config/mcp_config.json.' },
];

const SINK_RULES = [
  { id: 'SINK_INNER_HTML', pattern: /\.\s*(innerHTML|outerHTML)\s*=/, message: 'Uso proibido de innerHTML/outerHTML.' },
  { id: 'SINK_INSERT_ADJACENT_HTML', pattern: /\binsertAdjacentHTML\s*\(/, message: 'Uso proibido de insertAdjacentHTML.' },
  { id: 'SINK_DOCUMENT_WRITE', pattern: /\bdocument\.write(ln)?\s*\(/, message: 'Uso proibido de document.write.' },
  { id: 'SINK_EVAL', pattern: /\beval\s*\(/, message: 'Uso proibido de eval().' },
  { id: 'SINK_NEW_FUNCTION', pattern: /\bnew\s+Function\s*\(/, message: 'Uso proibido de new Function().' },
  { id: 'STORAGE_SYNC_KEY', pattern: /chrome\.storage\.sync\b/, message: 'chrome.storage.sync detectado — nunca armazene chaves ou dados sensíveis em sync.' },
];

const SECRET_RULES = [
  { id: 'SECRET_GITHUB_PAT', pattern: /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})\b/, message: 'Token GitHub (PAT/OAuth) hardcoded detectado.' },
  { id: 'SECRET_GROQ', pattern: /\bgsk_[A-Za-z0-9]{20,}\b/, message: 'Possível chave de API Groq hardcoded.' },
  { id: 'SECRET_GOOGLE_API', pattern: /\bAIza[0-9A-Za-z\-_]{30,}\b/, message: 'Possível chave de API Google/Gemini hardcoded.' },
  { id: 'SECRET_ANTHROPIC', pattern: /\bsk-ant-[A-Za-z0-9\-_]{20,}\b/, message: 'Possível chave de API Anthropic hardcoded.' },
  { id: 'SECRET_OPENAI_LIKE', pattern: /\bsk-(proj-|live-|or-v1-)?[A-Za-z0-9\-_]{20,}\b/, message: 'Possível chave de API OpenAI/OpenRouter hardcoded.' },
  { id: 'SECRET_AWS_KEY', pattern: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/, message: 'Possível AWS Access Key ID hardcoded.' },
  { id: 'SECRET_PRIVATE_KEY', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, message: 'Chave privada detectada no código.' },
  { id: 'SECRET_URL_CREDENTIALS', pattern: /https?:\/\/[^/\s:@]+:[^/\s@]+@[^\s/]+/i, message: 'Credenciais embutidas em URL detectadas.' },
];

const findings = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
      continue;
    }
    if (path.resolve(fullPath) === SELF_PATH) continue;

    const relPath = path.relative(process.cwd(), fullPath).replace(/\\/g, '/');

    for (const rule of FORBIDDEN_FILENAMES) {
      if (rule.pattern.test(entry.name) && (!rule.allow || !rule.allow.test(entry.name))) {
        findings.push({ file: relPath, line: 1, id: rule.id, message: rule.message });
      }
    }
    for (const rule of FORBIDDEN_RELATIVE_PATHS) {
      if (rule.pattern.test(relPath)) {
        findings.push({ file: relPath, line: 1, id: rule.id, message: rule.message });
      }
    }

    const ext = path.extname(entry.name).toLowerCase();
    if (CODE_EXTENSIONS.has(ext)) {
      scanFile(fullPath, relPath, [...SINK_RULES, ...SECRET_RULES]);
    } else if (TEXT_CONFIG_EXTENSIONS.has(ext)) {
      scanFile(fullPath, relPath, SECRET_RULES);
    }
  }
}

function scanFile(filePath, relPath, rules) {
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  lines.forEach((line, idx) => {
    for (const rule of rules) {
      if (rule.pattern.test(line)) {
        findings.push({
          file: relPath,
          line: idx + 1,
          id: rule.id,
          message: rule.message,
        });
      }
    }
  });
}

walk(resolvedDir);

if (findings.length > 0) {
  console.error(`Foram encontradas ${findings.length} violação(ões) em ${resolvedDir}:`);
  for (const f of findings) {
    console.error(`[${f.id}] ${f.file}:${f.line} — ${f.message}`);
  }
  process.exit(1);
}

console.log(`Varredura limpa em ${resolvedDir}: 0 segredos ou sinks perigosos encontrados.`);
