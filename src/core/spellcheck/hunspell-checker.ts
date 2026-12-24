export interface SpellChecker {
  isWordCorrect(word: string): boolean;
}

interface AffixRule {
  readonly flag: string;
  readonly strip: string;
  readonly add: string;
  readonly continuationFlags: string;
  readonly conditionPattern: string | null;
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
  'backlog',
  'backend',
  'backup',
  'backups',
  'benchmark',
  'bluetooth',
  'brainstorm',
  'briefing',
  'browser',
  'bug',
  'bugs',
  'bulk',
  'cache',
  'chat',
  'check',
  'checklist',
  'checklists',
  'chip',
  'chips',
  'chrome',
  'cloud',
  'commit',
  'commits',
  'compliance',
  'dashboard',
  'dashboards',
  'deadline',
  'deploy',
  'deploys',
  'desktop',
  'display',
  'displays',
  'download',
  'downloads',
  'driver',
  'drivers',
  'e-mail',
  'e-mails',
  'edge',
  'email',
  'emails',
  'emoji',
  'emojis',
  'facebook',
  'feature',
  'features',
  'feedback',
  'feedbacks',
  'firewall',
  'firmware',
  'follow-up',
  'frontend',
  'fullstack',
  'fuser',
  'gemini',
  'github',
  'gmail',
  'google',
  'hardware',
  'hdmi',
  'hub',
  'hubs',
  'inkjet',
  'instagram',
  'internet',
  'ios',
  'ipad',
  'iphone',
  'kit',
  'kits',
  'laptop',
  'layout',
  'led',
  'leds',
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
  'mouse',
  'mouses',
  'networking',
  'newsletter',
  'newsletters',
  'notebook',
  'notebooks',
  'offline',
  'ok',
  'onboarding',
  'online',
  'outlook',
  'outsourcing',
  'patch',
  'pdf',
  'pdfs',
  'pipeline',
  'pix',
  'pixel',
  'pixels',
  'plotter',
  'plotters',
  'podcast',
  'podcasts',
  'print',
  'prints',
  'prompt',
  'prompts',
  'refil',
  'release',
  'releases',
  'reset',
  'resetada',
  'resetado',
  'resetar',
  'resets',
  'roadmap',
  'roller',
  'router',
  'scanner',
  'scanners',
  'script',
  'scripts',
  'server',
  'setup',
  'site',
  'sites',
  'slack',
  'slot',
  'slots',
  'smartphone',
  'smartphones',
  'software',
  'softwares',
  'spam',
  'spooler',
  'sprint',
  'sprints',
  'stakeholder',
  'stakeholders',
  'startup',
  'startups',
  'status',
  'streaming',
  'switch',
  'tablet',
  'tablets',
  'telegram',
  'template',
  'templates',
  'ticket',
  'tickets',
  'tiktok',
  'token',
  'tokens',
  'toner',
  'toners',
  'touch',
  'turnover',
  'update',
  'updates',
  'upgrade',
  'upgrades',
  'upload',
  'uploads',
  'url',
  'urls',
  'usb',
  'webinar',
  'webinars',
  'whatsapp',
  'wi-fi',
  'wifi',
  'windows',
  'workflow',
  'workflows',
  'workshop',
  'workshops',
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
  const conditionPattern = rawCond === '.' ? null : kind === 'SFX' ? `${rawCond}$` : `^${rawCond}`;
  return { flag, strip, add, continuationFlags, conditionPattern, crossProduct };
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

function trimRangeBounds(
  text: string,
  start: number,
  end: number
): { readonly start: number; readonly end: number } {
  let left = start;
  let right = end;
  while (right > left && text.charCodeAt(right - 1) <= 32) {
    right -= 1;
  }
  while (left < right && text.charCodeAt(left) <= 32) {
    left += 1;
  }
  return { start: left, end: right };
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

  let lineStart = 0;
  const len = affText.length;
  while (lineStart <= len) {
    const nlIdx = affText.indexOf('\n', lineStart);
    const lineEnd = nlIdx < 0 ? len : nlIdx;
    if (lineEnd > lineStart) {
      processAffixLine(affText.slice(lineStart, lineEnd), acc);
    }
    if (nlIdx < 0) {
      break;
    }
    lineStart = nlIdx + 1;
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

function insertDicEntry(
  dicText: string,
  start: number,
  end: number,
  stems: Map<string, string>
): void {
  const slashIdx = dicText.indexOf('/', start);
  const hasSlash = slashIdx >= 0 && slashIdx < end;
  const word = dicText.slice(start, hasSlash ? slashIdx : end);
  const flags = hasSlash ? dicText.slice(slashIdx + 1, end) : '';
  const existing = stems.get(word);
  stems.set(word, existing !== undefined ? `${existing}${flags}` : flags);
}

function parseDicText(dicText: string): Map<string, string> {
  const stems = new Map<string, string>();
  let lineStart = 0;
  let isFirstLine = true;
  const len = dicText.length;

  while (lineStart <= len) {
    const nlIdx = dicText.indexOf('\n', lineStart);
    const lineEnd = nlIdx < 0 ? len : nlIdx;
    const { start, end } = trimRangeBounds(dicText, lineStart, lineEnd);

    if (end > start) {
      const skipHeader = isFirstLine && /^\d+$/.test(dicText.slice(start, end));
      if (!skipHeader) {
        insertDicEntry(dicText, start, end, stems);
      }
    }
    isFirstLine = false;
    if (nlIdx < 0) {
      break;
    }
    lineStart = nlIdx + 1;
  }
  return stems;
}

export class HunspellChecker implements SpellChecker {
  private readonly stems: ReadonlyMap<string, string>;
  private readonly affix: ParsedAffixData;
  private readonly cache = new Map<string, boolean>();
  private readonly conditionRegexCache = new Map<string, RegExp | null>();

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
      this.cache.delete(trimmed);
      this.cache.set(trimmed, cached);
      return cached;
    }

    const result = this.evaluateWord(trimmed);
    if (this.cache.size >= MAX_LOOKUP_CACHE_SIZE) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(trimmed, result);
    return result;
  }

  private matchesCondition(pattern: string | null, candidate: string): boolean {
    if (pattern === null) {
      return true;
    }
    let compiled = this.conditionRegexCache.get(pattern);
    if (compiled === undefined) {
      compiled = compileRegexSafely(pattern);
      this.conditionRegexCache.set(pattern, compiled);
    }
    return compiled === null || compiled.test(candidate);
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
      if (this.matchesCondition(rule.conditionPattern, candidate)) {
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
        this.matchesCondition(rule.conditionPattern, candidate)
      ) {
        return true;
      }
      if (rule.crossProduct && this.matchesSuffix(candidate, rule.flag)) {
        if (this.matchesCondition(rule.conditionPattern, candidate)) {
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
