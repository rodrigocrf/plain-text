export interface SpellChecker {
  isWordCorrect(word: string): boolean;
}

interface AffixRule {
  readonly flag: string;
  readonly strip: string;
  readonly add: string;
  readonly continuationFlags: string;
  readonly condition: RegExp | null;
  readonly crossProduct: boolean;
}

interface ParsedAffixData {
  readonly forbiddenFlag: string;
  readonly sfxByAdd: ReadonlyMap<string, readonly AffixRule[]>;
  readonly pfxByAdd: ReadonlyMap<string, readonly AffixRule[]>;
  readonly maxSfxLen: number;
  readonly maxPfxLen: number;
  readonly breakPatterns: readonly RegExp[];
}

const MAX_LOOKUP_CACHE_SIZE = 10_000;

const SUPPLEMENTAL_PT_BR_WORDS = new Set([
  'android',
  'app',
  'apps',
  'backup',
  'backups',
  'bluetooth',
  'browser',
  'chat',
  'chrome',
  'cloud',
  'desktop',
  'download',
  'downloads',
  'e-mail',
  'e-mails',
  'edge',
  'email',
  'emails',
  'emoji',
  'emojis',
  'facebook',
  'feedback',
  'feedbacks',
  'firewall',
  'firmware',
  'gemini',
  'github',
  'gmail',
  'google',
  'hardware',
  'instagram',
  'internet',
  'ios',
  'ipad',
  'iphone',
  'laptop',
  'layout',
  'link',
  'linkedin',
  'links',
  'linux',
  'login',
  'logout',
  'macos',
  'markdown',
  'meeting',
  'mobile',
  'notebook',
  'notebooks',
  'offline',
  'ok',
  'online',
  'outlook',
  'pdf',
  'pdfs',
  'pix',
  'pixel',
  'pixels',
  'podcast',
  'print',
  'prints',
  'prompt',
  'prompts',
  'router',
  'scanner',
  'script',
  'scripts',
  'server',
  'site',
  'sites',
  'slack',
  'smartphone',
  'smartphones',
  'software',
  'softwares',
  'spam',
  'status',
  'streaming',
  'tablet',
  'tablets',
  'telegram',
  'template',
  'templates',
  'tiktok',
  'token',
  'tokens',
  'toner',
  'toners',
  'upload',
  'uploads',
  'url',
  'urls',
  'usb',
  'whatsapp',
  'wi-fi',
  'wifi',
  'windows',
  'youtube',
  'zoom',
]);

function compileRegexSafely(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

function parseAddAndContinuation(rawAdd: string): {
  readonly add: string;
  readonly continuationFlags: string;
} {
  const normalized = rawAdd === '0' ? '' : rawAdd;
  const slashIdx = normalized.indexOf('/');
  if (slashIdx < 0) {
    return { add: normalized, continuationFlags: '' };
  }
  return {
    add: normalized.slice(0, slashIdx),
    continuationFlags: normalized.slice(slashIdx + 1),
  };
}

function appendRule(map: Map<string, AffixRule[]>, rule: AffixRule): void {
  const bucket = map.get(rule.add);
  if (bucket) {
    bucket.push(rule);
    return;
  }
  map.set(rule.add, [rule]);
}

function createAffixRule(
  kind: 'SFX' | 'PFX',
  parts: readonly string[],
  crossProduct: boolean
): AffixRule | null {
  const flag = parts[1];
  const rawStrip = parts[2];
  const rawAdd = parts[3];
  const rawCond = parts[4];
  if (!flag || !rawStrip || !rawAdd || !rawCond) {
    return null;
  }
  const strip = rawStrip === '0' ? '' : rawStrip;
  const { add, continuationFlags } = parseAddAndContinuation(rawAdd);
  const condition =
    rawCond === '.' ? null : compileRegexSafely(kind === 'SFX' ? `${rawCond}$` : `^${rawCond}`);
  return { flag, strip, add, continuationFlags, condition, crossProduct };
}

interface AffixAccumulator {
  forbiddenFlag: string;
  readonly sfxMeta: Map<string, boolean>;
  readonly pfxMeta: Map<string, boolean>;
  readonly sfxByAdd: Map<string, AffixRule[]>;
  readonly pfxByAdd: Map<string, AffixRule[]>;
  readonly breakPatterns: RegExp[];
  maxSfxLen: number;
  maxPfxLen: number;
}

function processAffixEntry(
  kind: 'SFX' | 'PFX',
  parts: readonly string[],
  acc: AffixAccumulator
): void {
  const flag = parts[1];
  if (!flag) {
    return;
  }
  const metaMap = kind === 'SFX' ? acc.sfxMeta : acc.pfxMeta;
  if (parts.length === 4 && (parts[2] === 'Y' || parts[2] === 'N')) {
    metaMap.set(flag, parts[2] === 'Y');
    return;
  }
  if (parts.length < 5) {
    return;
  }
  const rule = createAffixRule(kind, parts, metaMap.get(flag) === true);
  if (!rule) {
    return;
  }
  if (kind === 'SFX') {
    acc.maxSfxLen = Math.max(acc.maxSfxLen, rule.add.length);
    appendRule(acc.sfxByAdd, rule);
  } else {
    acc.maxPfxLen = Math.max(acc.maxPfxLen, rule.add.length);
    appendRule(acc.pfxByAdd, rule);
  }
}

function registerBreakPattern(rawPattern: string | undefined, acc: AffixAccumulator): void {
  if (!rawPattern || /^\d+$/.test(rawPattern)) {
    return;
  }
  const compiled = compileRegexSafely(rawPattern);
  if (compiled) {
    acc.breakPatterns.push(compiled);
  }
}

function processAffixLine(rawLine: string, acc: AffixAccumulator): void {
  const line = rawLine.trim();
  if (line.length === 0 || line.startsWith('#')) {
    return;
  }
  const parts = line.split(/\s+/);
  const cmd = parts[0];
  if (cmd === 'FORBIDDENWORD' && parts[1]) {
    acc.forbiddenFlag = parts[1];
    return;
  }
  if (cmd === 'BREAK') {
    registerBreakPattern(parts[1], acc);
    return;
  }
  if (cmd === 'SFX' || cmd === 'PFX') {
    processAffixEntry(cmd, parts, acc);
  }
}

function parseAffixText(affText: string): ParsedAffixData {
  const acc: AffixAccumulator = {
    forbiddenFlag: '',
    sfxMeta: new Map(),
    pfxMeta: new Map(),
    sfxByAdd: new Map(),
    pfxByAdd: new Map(),
    breakPatterns: [],
    maxSfxLen: 0,
    maxPfxLen: 0,
  };

  for (const rawLine of affText.split(/\r?\n/)) {
    processAffixLine(rawLine, acc);
  }

  return {
    forbiddenFlag: acc.forbiddenFlag,
    sfxByAdd: acc.sfxByAdd,
    pfxByAdd: acc.pfxByAdd,
    maxSfxLen: acc.maxSfxLen,
    maxPfxLen: acc.maxPfxLen,
    breakPatterns: acc.breakPatterns,
  };
}

function parseDicText(dicText: string): Map<string, string> {
  const stems = new Map<string, string>();
  const lines = dicText.split(/\r?\n/);
  const startIndex = lines.length > 0 && /^\d+$/.test((lines[0] ?? '').trim()) ? 1 : 0;

  for (let i = startIndex; i < lines.length; i += 1) {
    const line = (lines[i] ?? '').trim();
    if (line.length === 0) {
      continue;
    }
    const slashIdx = line.indexOf('/');
    const word = slashIdx >= 0 ? line.slice(0, slashIdx) : line;
    const flags = slashIdx >= 0 ? line.slice(slashIdx + 1) : '';
    const existing = stems.get(word);
    stems.set(word, existing !== undefined ? `${existing}${flags}` : flags);
  }
  return stems;
}

export class HunspellChecker implements SpellChecker {
  private readonly stems: ReadonlyMap<string, string>;
  private readonly affix: ParsedAffixData;
  private readonly cache = new Map<string, boolean>();

  constructor(affText: string, dicText: string) {
    this.affix = parseAffixText(affText);
    this.stems = parseDicText(dicText);
  }

  public isWordCorrect(word: string): boolean {
    const trimmed = word.trim();
    if (trimmed.length === 0) {
      return true;
    }

    const cached = this.cache.get(trimmed);
    if (cached !== undefined) {
      return cached;
    }

    const result = this.evaluateWord(trimmed);
    if (this.cache.size >= MAX_LOOKUP_CACHE_SIZE) {
      this.cache.clear();
    }
    this.cache.set(trimmed, result);
    return result;
  }

  private evaluateWord(word: string): boolean {
    const lower = word.toLowerCase();
    if (SUPPLEMENTAL_PT_BR_WORDS.has(lower)) {
      return true;
    }
    if (this.checkSingleForm(word)) {
      return true;
    }
    if (lower !== word && this.checkSingleForm(lower)) {
      return true;
    }
    if (word.includes('-')) {
      return this.checkHyphenatedWord(word);
    }
    return false;
  }

  private isAllowedStem(candidate: string, requiredFlag?: string): boolean {
    const flags = this.stems.get(candidate);
    if (flags === undefined) {
      return false;
    }
    if (this.affix.forbiddenFlag.length > 0 && flags.includes(this.affix.forbiddenFlag)) {
      return false;
    }
    return requiredFlag === undefined || flags.includes(requiredFlag);
  }

  private matchesSuffix(word: string, requiredExtraFlag?: string): boolean {
    const maxLen = Math.min(word.length, this.affix.maxSfxLen);
    for (let len = 0; len <= maxLen; len += 1) {
      const suffix = word.slice(word.length - len);
      const rules = this.affix.sfxByAdd.get(suffix);
      if (!rules) {
        continue;
      }
      const base = word.slice(0, word.length - len);
      if (this.matchSuffixRules(base, rules, requiredExtraFlag)) {
        return true;
      }
    }
    return false;
  }

  private matchSuffixRules(
    base: string,
    rules: readonly AffixRule[],
    requiredExtraFlag?: string
  ): boolean {
    for (const rule of rules) {
      if (requiredExtraFlag && !rule.crossProduct) {
        continue;
      }
      const candidate = `${base}${rule.strip}`;
      if (!this.isAllowedStem(candidate, rule.flag)) {
        continue;
      }
      if (requiredExtraFlag && !this.isAllowedStem(candidate, requiredExtraFlag)) {
        continue;
      }
      if (rule.condition === null || rule.condition.test(candidate)) {
        return true;
      }
    }
    return false;
  }

  private matchesPrefix(word: string): boolean {
    const maxLen = Math.min(word.length, this.affix.maxPfxLen);
    for (let len = 1; len <= maxLen; len += 1) {
      const prefix = word.slice(0, len);
      const rules = this.affix.pfxByAdd.get(prefix);
      if (!rules) {
        continue;
      }
      const rest = word.slice(len);
      if (this.matchPrefixRules(rest, rules)) {
        return true;
      }
    }
    return false;
  }

  private matchPrefixRules(rest: string, rules: readonly AffixRule[]): boolean {
    for (const rule of rules) {
      const candidate = `${rule.strip}${rest}`;
      if (
        this.isAllowedStem(candidate, rule.flag) &&
        (rule.condition === null || rule.condition.test(candidate))
      ) {
        return true;
      }
      if (rule.crossProduct && this.matchesSuffix(candidate, rule.flag)) {
        if (rule.condition === null || rule.condition.test(candidate)) {
          return true;
        }
      }
    }
    return false;
  }

  private checkSingleForm(word: string): boolean {
    if (this.isAllowedStem(word)) {
      return true;
    }
    if (this.matchesSuffix(word)) {
      return true;
    }
    return this.matchesPrefix(word);
  }

  private checkHyphenatedWord(word: string): boolean {
    for (const breakRe of this.affix.breakPatterns) {
      const match = breakRe.exec(word);
      if (!match) {
        continue;
      }
      const remaining = `${word.slice(0, match.index)}${word.slice(match.index + match[0].length)}`;
      if (remaining.length > 0 && this.evaluateWord(remaining)) {
        return true;
      }
    }

    const parts = word.split('-').filter((segment) => segment.length > 0);
    if (parts.length < 2) {
      return false;
    }
    return parts.every(
      (part) => this.checkSingleForm(part) || this.checkSingleForm(part.toLowerCase())
    );
  }
}
