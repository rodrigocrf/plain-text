#!/usr/bin/env node
/**
 * Empacotador MV3 determinístico para Google Chrome e Microsoft Edge (mesmo pacote .zip).
 * - Zero dependências externas (usa apenas node:fs, node:path, node:crypto e node:zlib).
 * - Sempre grava caminhos POSIX ('/') exigidos pela Chrome Web Store e Edge Add-ons.
 * - Valida versão SemVer, ausência de sourcemaps/.env/localhost e integridade do ZIP gerado.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIST_DIR = path.resolve(process.cwd(), 'dist/chrome-mv3');
const PACKAGE_JSON_PATH = path.resolve(process.cwd(), 'package.json');

const REQUIRED_FILES = [
  'manifest.json',
  'background.js',
  'options.html',
  'popup.html',
  'editor.html',
  'content-scripts/content.js',
  'dictionaries/pt-BR.aff.gz',
  'dictionaries/pt-BR.dic.gz',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png',
];

const FORBIDDEN_FILE_PATTERNS = [
  /\.map$/i,
  /(^|\/)\.env(\..+)?$/i,
  /\.(pem|key|p12|pfx|jks|zip|crx|xpi)$/i,
  /playground\.html$/i,
];

const ALREADY_COMPRESSED_EXTS = new Set(['.gz', '.png', '.jpg', '.jpeg', '.webp']);

function collectFilesRecursively(baseDir, currentDir = baseDir) {
  const entries = [];
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      entries.push(...collectFilesRecursively(baseDir, fullPath));
      continue;
    }
    const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
    entries.push({ relPath, fullPath });
  }
  return entries.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

function validateProductionBuild(files, pkgVersion) {
  const relSet = new Set(files.map((f) => f.relPath));

  for (const required of REQUIRED_FILES) {
    if (!relSet.has(required)) {
      throw new Error(`Arquivo obrigatório ausente no build de produção: ${required}`);
    }
  }

  for (const file of files) {
    if (FORBIDDEN_FILE_PATTERNS.some((pattern) => pattern.test(file.relPath))) {
      throw new Error(`Arquivo proibido encontrado no build de produção: ${file.relPath}`);
    }
  }

  const manifestRaw = fs.readFileSync(path.join(DIST_DIR, 'manifest.json'), 'utf8');
  if (/localhost|127\.0\.0\.1|<all_urls>|http:\/\/\*\//i.test(manifestRaw)) {
    throw new Error('manifest.json de produção contém origem de desenvolvimento ou padrão amplo.');
  }

  const manifest = JSON.parse(manifestRaw);
  if (manifest.version !== pkgVersion) {
    throw new Error(
      `Versão divergente: package.json (${pkgVersion}) != manifest.json (${manifest.version}).`
    );
  }
  if ('update_url' in manifest) {
    throw new Error('manifest.json não pode conter update_url para compatibilidade com Edge.');
  }
}

function createZipEntryBuffers(relPath, rawData) {
  const nameBuf = Buffer.from(relPath, 'utf8');
  const crc = zlib.crc32(rawData) >>> 0;
  const ext = path.extname(relPath).toLowerCase();
  const useStore = ALREADY_COMPRESSED_EXTS.has(ext);
  const method = useStore ? 0 : 8;
  const compressed = useStore ? rawData : zlib.deflateRawSync(rawData, { level: 9 });

  // Local file header (30 bytes)
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4); // version needed: 2.0
  localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
  localHeader.writeUInt16LE(method, 8);
  localHeader.writeUInt16LE(0, 10); // deterministic mtime
  localHeader.writeUInt16LE(0x5b8a, 12); // deterministic mdate
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(compressed.length, 18);
  localHeader.writeUInt32LE(rawData.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);

  return { localHeader, nameBuf, compressed, crc, method, uncompressedLen: rawData.length };
}

function createCentralDirHeader(entry, localOffset) {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(0x0314, 4); // Unix + ZIP 2.0
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(0x0800, 8);
  header.writeUInt16LE(entry.method, 10);
  header.writeUInt16LE(0, 12);
  header.writeUInt16LE(0x5b8a, 14);
  header.writeUInt32LE(entry.crc, 16);
  header.writeUInt32LE(entry.compressed.length, 20);
  header.writeUInt32LE(entry.uncompressedLen, 24);
  header.writeUInt16LE(entry.nameBuf.length, 28);
  header.writeUInt16LE(0, 30);
  header.writeUInt16LE(0, 32);
  header.writeUInt16LE(0, 34);
  header.writeUInt16LE(0, 36);
  header.writeUInt32LE(0x81a40000, 38); // rw-r--r--
  header.writeUInt32LE(localOffset, 42);
  return Buffer.concat([header, entry.nameBuf]);
}

function buildZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const rawData = fs.readFileSync(file.fullPath);
    const entry = createZipEntryBuffers(file.relPath, rawData);
    centralParts.push(createCentralDirHeader(entry, offset));
    localParts.push(entry.localHeader, entry.nameBuf, entry.compressed);
    offset += entry.localHeader.length + entry.nameBuf.length + entry.compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function verifyGeneratedZip(zipBuffer, expectedCount) {
  const eocdOffset = zipBuffer.length - 22;
  if (eocdOffset < 0 || zipBuffer.readUInt32LE(eocdOffset) !== 0x06054b50) {
    throw new Error('Cabeçalho EOCD inválido no arquivo ZIP gerado.');
  }
  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10);
  if (entryCount !== expectedCount) {
    throw new Error(`Contagem divergente no ZIP: esperado ${expectedCount}, obtido ${entryCount}.`);
  }

  let cursor = zipBuffer.readUInt32LE(eocdOffset + 16);
  const names = [];
  for (let i = 0; i < entryCount; i += 1) {
    if (zipBuffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`Entrada corrompida no Central Directory (índice ${i}).`);
    }
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const name = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    if (name.includes('\\')) {
      throw new Error(`Caminho não-POSIX encontrado no ZIP: ${name}`);
    }
    names.push(name);
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

function main() {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error(
      'Build de produção não encontrado em dist/chrome-mv3. Execute "npm run build".'
    );
  }

  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf8'));
  const version = String(pkg.version);
  const files = collectFilesRecursively(DIST_DIR);
  validateProductionBuild(files, version);

  const zipBuffer = buildZipBuffer(files);
  const verifiedNames = verifyGeneratedZip(zipBuffer, files.length);

  const outputPath = path.resolve(process.cwd(), `dist/plain-text-v${version}-chromium-mv3.zip`);
  fs.writeFileSync(outputPath, zipBuffer);

  const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');
  const sizeKb = (zipBuffer.length / 1024).toFixed(2);
  console.log(`Pacote gerado e verificado: dist/plain-text-v${version}-chromium-mv3.zip`);
  console.log(`Entradas (${verifiedNames.length}): ${verifiedNames.join(', ')}`);
  console.log(`Tamanho: ${sizeKb} KB | SHA-256: ${sha256}`);
}

main();
