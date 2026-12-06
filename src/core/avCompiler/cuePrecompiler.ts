/**
 * 双轨语音可信预编译器（M1-003，前后端同源：与 `server/cue_precompiler.py` 逐行为镜像）。
 *
 * 输入：导演产出的 `markedSpokenText`（内联 `<cue>` 锚点的纯口语发音稿）与 `displaySubtitles`。
 * 输出：剥离标签后的 `cleanText`（唯一送往 TTS 的文本）+ 每个 cue 的 Unicode **码点**半开区间
 * `[startCodepoint, endCodepoint)`（说明书 5.1 / 附录 A.1；绝不是 UTF-16 code unit）。
 *
 * TTS 前发音规范化硬门禁（任一命中即 `ok=false`，调用方必须阻断并让导演重写口语稿）：
 * - `CUE_TAG_INVALID`：未闭合 / 嵌套 / 多余闭合 / 空区间 / 非法属性 / 非法 id / 游离 `<` `>`
 * - `DUPLICATE_CUE_ID`：同一稿内 cueId 重复
 * - `UNNORMALIZED_MATH_SYMBOL`：残留裸数学符号或阿拉伯数字（`+ * / = × ÷ $ ^ ≤ ≥ ≈ ≠ % 3/4 16` …）
 * - `DISPLAY_SUBTITLES_INVALID`：字幕稿为空 / 混入 `<cue>` 标签 / `$` 公式定界符不成对
 *
 * 本模块不含任何按字数比例推算时间的逻辑：它只做文本层的确定性计算，毫秒由 TTS 字级时间戳 +
 * `AudioTimeTransformTable` 决定。
 */

export type CueGateCode =
  | 'CUE_TAG_INVALID'
  | 'DUPLICATE_CUE_ID'
  | 'UNNORMALIZED_MATH_SYMBOL'
  | 'DISPLAY_SUBTITLES_INVALID';

export interface CueGateIssue {
  code: CueGateCode;
  message: string;
  /** 问题起点：标签类问题为 markedSpokenText 码点下标；数学类问题为 cleanText 码点下标。 */
  index: number;
  snippet?: string;
  cueId?: string;
}

export interface PrecompiledCue {
  cueId: string;
  /** `point` = `<cue id="x"/>` 瞬时锚点（start === end）；`range` = `<cue id="x">…</cue>`。 */
  kind: 'point' | 'range';
  /** Unicode 码点下标（含）。 */
  startCodepoint: number;
  /** Unicode 码点下标（不含）。 */
  endCodepoint: number;
  /** 区间内文本；瞬时锚点为空串。 */
  text: string;
}

export interface CuePrecompileResult {
  ok: boolean;
  cleanText: string;
  codepointLength: number;
  cues: PrecompiledCue[];
  issues: CueGateIssue[];
}

export interface DualTrackInput {
  markedSpokenText: string;
  displaySubtitles: string;
}

export class CuePrecompileError extends Error {
  readonly code: CueGateCode;
  readonly issues: CueGateIssue[];
  constructor(issues: CueGateIssue[]) {
    const first = issues[0]!;
    super(`${first.code}: ${first.message}`);
    this.name = 'CuePrecompileError';
    this.code = first.code;
    this.issues = issues;
  }
}

/* ============================================================================
 * 码点工具（JS 字符串是 UTF-16；所有对外下标一律使用码点）
 * ============================================================================ */

export function codepointLength(text: string): number {
  let n = 0;
  for (const _ of text) n += 1;
  return n;
}

/** 码点下标 → UTF-16 下标（越界时钳制到字符串末尾）。 */
export function codepointToUtf16Index(text: string, codepointIndex: number): number {
  let cp = 0;
  let u16 = 0;
  for (const ch of text) {
    if (cp >= codepointIndex) return u16;
    u16 += ch.length;
    cp += 1;
  }
  return u16;
}

/** UTF-16 下标 → 码点下标（下标落在代理对中间时抛错）。 */
export function utf16ToCodepointIndex(text: string, utf16Index: number): number {
  let cp = 0;
  let u16 = 0;
  for (const ch of text) {
    if (u16 === utf16Index) return cp;
    if (u16 > utf16Index) throw new Error(`utf16 index ${utf16Index} splits a surrogate pair`);
    u16 += ch.length;
    cp += 1;
  }
  if (u16 === utf16Index) return cp;
  throw new Error(`utf16 index ${utf16Index} out of range`);
}

export function sliceByCodepoint(text: string, startCodepoint: number, endCodepoint: number): string {
  return Array.from(text).slice(startCodepoint, endCodepoint).join('');
}

/* ============================================================================
 * `<cue>` 解析
 * ============================================================================ */

const TAG_CANDIDATE_RE = /<\/?cue(?=[ \t\r\n/>])[^<>]*>/y;
const CLOSE_TAG_RE = /^<\/cue[ \t\r\n]*>$/;
const ATTR_ID_RE = /^[ \t\r\n]+id[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')[ \t\r\n]*$/;
const CUE_ID_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

interface ParsedTag {
  kind: 'open' | 'self' | 'close';
  id?: string;
  error?: string;
}

function parseTag(tag: string): ParsedTag {
  if (tag.startsWith('</')) {
    return CLOSE_TAG_RE.test(tag) ? { kind: 'close' } : { kind: 'close', error: 'closing tag must be exactly </cue>' };
  }
  let inner = tag.slice('<cue'.length, tag.length - 1);
  let self = false;
  const trimmed = inner.replace(/[ \t\r\n]+$/, '');
  if (trimmed.endsWith('/')) {
    self = true;
    inner = trimmed.slice(0, -1);
  }
  const kind: ParsedTag['kind'] = self ? 'self' : 'open';
  const m = ATTR_ID_RE.exec(inner);
  if (!m) return { kind, error: 'cue tag must carry exactly one attribute: id="..."' };
  const id = m[1] ?? m[2] ?? '';
  if (!CUE_ID_RE.test(id)) return { kind, error: `illegal cue id ${JSON.stringify(id)}` };
  return { kind, id };
}

export function precompileMarkedSpokenText(markedSpokenText: string): CuePrecompileResult {
  const issues: CueGateIssue[] = [];
  const out: string[] = [];
  const cues: Array<PrecompiledCue | null> = [];
  const seen = new Set<string>();
  let open: { id: string; start: number; slot: number; markedIndex: number } | null = null;
  let cleanCp = 0;
  let markedCp = 0;
  let j = 0;
  const s = markedSpokenText;

  const push = (code: CueGateCode, message: string, index: number, extra: Partial<CueGateIssue> = {}): void => {
    issues.push({ code, message, index, ...extra });
  };

  while (j < s.length) {
    const cp = s.codePointAt(j)!;
    const ch = String.fromCodePoint(cp);
    if (ch === '<') {
      TAG_CANDIDATE_RE.lastIndex = j;
      const m = TAG_CANDIDATE_RE.exec(s);
      if (!m) {
        push('CUE_TAG_INVALID', "illegal '<' (only <cue id=\"..\"/>, <cue id=\"..\">, </cue> are allowed)", markedCp);
        j += 1;
        markedCp += 1;
        continue;
      }
      const tag = m[0];
      const tagCpLen = codepointLength(tag);
      const parsed = parseTag(tag);
      if (parsed.error) {
        push('CUE_TAG_INVALID', parsed.error, markedCp, { snippet: tag });
      } else if (parsed.kind === 'close') {
        if (!open) {
          push('CUE_TAG_INVALID', 'closing </cue> without matching opening tag', markedCp, { snippet: tag });
        } else {
          const o = open;
          open = null;
          if (o.slot < 0) {
            // 重复 id 的区间：已报 DUPLICATE_CUE_ID，不再登记
          } else if (cleanCp === o.start) {
            push('CUE_TAG_INVALID', `empty range cue ${o.id}; use <cue id="${o.id}"/> for an instant anchor`, o.markedIndex, {
              cueId: o.id,
            });
            cues[o.slot] = null;
          } else {
            cues[o.slot] = {
              cueId: o.id,
              kind: 'range',
              startCodepoint: o.start,
              endCodepoint: cleanCp,
              text: sliceByCodepoint(out.join(''), o.start, cleanCp),
            };
          }
        }
      } else if ((parsed.kind === 'open' || parsed.kind === 'self') && open) {
        push('CUE_TAG_INVALID', `nested/overlapping cue ${parsed.id} inside unclosed cue ${open.id}`, markedCp, {
          snippet: tag,
          cueId: parsed.id!,
        });
      } else {
        const id = parsed.id!;
        if (seen.has(id)) {
          push('DUPLICATE_CUE_ID', `duplicate cue id ${id}`, markedCp, { cueId: id, snippet: tag });
          // 重复的区间标签仍需消费其配对的 </cue>，避免级联误报
          if (parsed.kind === 'open') open = { id, start: cleanCp, slot: -1, markedIndex: markedCp };
        } else {
          seen.add(id);
          if (parsed.kind === 'self') {
            cues.push({ cueId: id, kind: 'point', startCodepoint: cleanCp, endCodepoint: cleanCp, text: '' });
          } else {
            open = { id, start: cleanCp, slot: cues.length, markedIndex: markedCp };
            cues.push(null);
          }
        }
      }
      j += tag.length;
      markedCp += tagCpLen;
      continue;
    }
    if (ch === '>') {
      push('CUE_TAG_INVALID', "stray '>'", markedCp);
      j += 1;
      markedCp += 1;
      continue;
    }
    out.push(ch);
    j += ch.length;
    cleanCp += 1;
    markedCp += 1;
  }

  if (open) {
    push('CUE_TAG_INVALID', `unclosed cue ${open.id}`, open.markedIndex, { cueId: open.id });
    if (open.slot >= 0) cues[open.slot] = null;
  }

  const cleanText = out.join('');
  issues.push(...findUnnormalizedMathSymbols(cleanText));
  const finalCues = cues.filter((c): c is PrecompiledCue => c !== null);
  return { ok: issues.length === 0, cleanText, codepointLength: cleanCp, cues: finalCues, issues };
}

/** 双轨入口：同时校验 `displaySubtitles`。 */
export function precompileDualTrack(input: DualTrackInput): CuePrecompileResult {
  const res = precompileMarkedSpokenText(input.markedSpokenText);
  const sub = input.displaySubtitles;
  const issues = [...res.issues];
  if (typeof sub !== 'string' || !sub.trim()) {
    issues.push({ code: 'DISPLAY_SUBTITLES_INVALID', message: 'displaySubtitles must be a non-empty string', index: 0 });
  } else {
    const tagAt = sub.search(/<\/?cue(?=[ \t\r\n/>])/);
    if (tagAt >= 0) {
      issues.push({
        code: 'DISPLAY_SUBTITLES_INVALID',
        message: 'displaySubtitles must not contain <cue> tags',
        index: utf16ToCodepointIndex(sub, tagAt),
      });
    }
    const dollars = (sub.replace(/\\\$/g, '').match(/\$/g) ?? []).length;
    if (dollars % 2 !== 0) {
      issues.push({ code: 'DISPLAY_SUBTITLES_INVALID', message: "unbalanced '$' formula delimiters", index: 0 });
    }
  }
  return { ...res, ok: issues.length === 0, issues };
}

export function assertCuePrecompiled(markedSpokenText: string): CuePrecompileResult {
  const res = precompileMarkedSpokenText(markedSpokenText);
  if (!res.ok) throw new CuePrecompileError(res.issues);
  return res;
}

/**
 * 把区间 cue 转成编译器 `Cue`（UTF-16 `startChar/endChar`，直接对接 `compile()`）。
 * 瞬时锚点无文本区间，不在此转换，由 `AudioTimeTransformTable` 直接解析时间。
 */
export function toCompilerCues(
  clipId: string,
  cleanText: string,
  cues: readonly PrecompiledCue[]
): Array<{ id: string; clipId: string; startChar: number; endChar: number; text: string }> {
  return cues
    .filter((c) => c.kind === 'range')
    .map((c) => {
      const startChar = codepointToUtf16Index(cleanText, c.startCodepoint);
      const endChar = codepointToUtf16Index(cleanText, c.endCodepoint);
      return { id: c.cueId, clipId, startChar, endChar, text: cleanText.slice(startChar, endChar) };
    });
}

/* ============================================================================
 * 发音规范化门禁
 * ============================================================================ */

const MATH_SYMBOLS: ReadonlySet<string> = new Set([
  '+', '*', '/', '=', '×', '÷', '$', '^', '≤', '≥', '≈', '≠', '%', '−', '±', '√', '²', '³',
  '＋', '＊', '／', '＝', '％', '＄',
]);
const ASCII_DIGIT_RE = /[0-9０-９]/;
const NUMERAL_OR_ALNUM_RE = /[0-9A-Za-z零一二三四五六七八九十百千万两]/;

/** 在应送往 TTS 的文本里查找裸数学符号 / 阿拉伯数字。连续数字合并为一条。 */
export function findUnnormalizedMathSymbols(text: string): CueGateIssue[] {
  const issues: CueGateIssue[] = [];
  const chars = Array.from(text);
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i]!;
    if (ASCII_DIGIT_RE.test(ch)) {
      let k = i;
      while (k < chars.length && (ASCII_DIGIT_RE.test(chars[k]!) || (chars[k] === '.' && k + 1 < chars.length && ASCII_DIGIT_RE.test(chars[k + 1]!)))) {
        k += 1;
      }
      const run = chars.slice(i, k).join('');
      issues.push({
        code: 'UNNORMALIZED_MATH_SYMBOL',
        message: `arabic number ${JSON.stringify(run)} must be written as spoken Chinese`,
        index: i,
        snippet: run,
      });
      i = k;
      continue;
    }
    let bad = MATH_SYMBOLS.has(ch);
    if (!bad && (ch === '-' || ch === '－')) {
      const prev = chars[i - 1] ?? '';
      const next = chars[i + 1] ?? '';
      bad = prev !== '' && next !== '' && NUMERAL_OR_ALNUM_RE.test(prev) && NUMERAL_OR_ALNUM_RE.test(next);
    }
    if (bad) {
      issues.push({
        code: 'UNNORMALIZED_MATH_SYMBOL',
        message: `bare math symbol ${JSON.stringify(ch)} must be written as spoken Chinese`,
        index: i,
        snippet: ch,
      });
    }
    i += 1;
  }
  return issues;
}

/* ============================================================================
 * 确定性口语化辅助（供上游导演/管线调用；不是门禁豁免）
 * ============================================================================ */

const CN_DIGITS = '零一二三四五六七八九';

function digitwiseCn(digits: string): string {
  let out = '';
  for (const d of digits) out += CN_DIGITS[Number(d)]!;
  return out;
}

function sectionToCn(n: number, isLeading: boolean, liangAllowed: boolean): string {
  const ds = [Math.floor(n / 1000) % 10, Math.floor(n / 100) % 10, Math.floor(n / 10) % 10, n % 10];
  const units = ['千', '百', '十', ''];
  let out = '';
  let zero = false;
  let started = false;
  for (let i = 0; i < 4; i += 1) {
    const d = ds[i]!;
    const unit = units[i]!;
    if (d === 0) {
      if (started) zero = true;
      continue;
    }
    if (zero) {
      out += '零';
      zero = false;
    }
    if (d === 1 && unit === '十' && !started && isLeading) {
      out += '十';
    } else if (d === 2 && liangAllowed && (unit === '千' || unit === '百' || (unit === '' && !started))) {
      out += '两' + unit;
    } else {
      out += CN_DIGITS[d]! + unit;
    }
    started = true;
  }
  return out;
}

/** 非负整数（< 1e8）→ 中文读法；`liang` 为真时 2/200/2000/2万 读“两”。 */
export function integerToSpokenChinese(n: number, liang = false): string {
  if (!Number.isInteger(n) || n < 0 || n >= 100_000_000) throw new RangeError(`unsupported integer ${n}`);
  if (n === 0) return '零';
  const wan = Math.floor(n / 10000);
  const rest = n % 10000;
  let out = '';
  if (wan > 0) out += sectionToCn(wan, true, liang) + '万';
  if (rest > 0) {
    if (wan > 0 && rest < 1000) out += '零';
    out += sectionToCn(rest, wan === 0, liang);
  }
  return out;
}

const UNIT_NAMES: Record<string, string> = {
  km: '千米',
  cm: '厘米',
  mm: '毫米',
  kg: '千克',
  ml: '毫升',
  m: '米',
  g: '克',
  l: '升',
};

const NO_LIANG_PREV = '加减乘以于第负之正';
const NO_LIANG_NEXT = '加减乘除等约不小大月日号是的';
const CJK_RE = /[\u4e00-\u9fff]/;

function numberToSpoken(match: string, offset: number, whole: string): string {
  const [intPart, fracPart] = match.split('.') as [string, string | undefined];
  const end = offset + match.length;
  const prev = offset > 0 ? whole[offset - 1]! : '';
  const next = end < whole.length ? whole[end]! : '';
  let intCn: string;
  if (
    (intPart.length === 4 && next === '年') ||
    (intPart.length > 1 && intPart.startsWith('0')) ||
    intPart.length > 8
  ) {
    intCn = digitwiseCn(intPart);
  } else {
    const liang =
      fracPart === undefined &&
      !NO_LIANG_PREV.includes(prev || '\u0000') &&
      next !== '' &&
      CJK_RE.test(next) &&
      !NO_LIANG_NEXT.includes(next) &&
      !whole.startsWith('分之', end);
    intCn = integerToSpokenChinese(Number(intPart), liang);
  }
  return fracPart === undefined ? intCn : `${intCn}点${digitwiseCn(fracPart)}`;
}

const FULLWIDTH_MAP: Record<string, string> = {
  '＋': '+', '＝': '=', '＊': '*', '／': '/', '％': '%', '＄': '$', '－': '-',
};

/**
 * 确定性数学口语化：`8×2=16 → 八乘二等于十六`，`3/4 → 四分之三`，`25% → 百分之二十五`，
 * `5cm^2 → 五平方厘米`，`2条腿 → 两条腿`。`/` 夹在两个整数之间一律读作分数（`a/b → b分之a`），
 * 除法请使用 `÷`。同一输入在 TS / Python 两端输出逐字相同（固定向量对拍）。
 */
export function normalizeMathToSpoken(text: string): string {
  let s = text.replace(/[０-９]/g, (d) => String(d.charCodeAt(0) - 0xff10));
  s = s.replace(/[＋＝＊／％＄－]/g, (c) => FULLWIDTH_MAP[c]!);
  s = s.replace(/\$/g, '');

  // 带指数的单位：5cm^2 / m^3
  s = s.replace(
    /(^|[^A-Za-z0-9])(?:([0-9]+(?:\.[0-9]+)?)[ \t]*)?(km|cm|mm|m)\^([23])(?![A-Za-z])/g,
    (_m, pre: string, num: string | undefined, unit: string, exp: string) =>
      `${pre}${num ?? ''}${exp === '2' ? '平方' : '立方'}${UNIT_NAMES[unit]!}`
  );
  // 普通单位
  s = s.replace(
    /([0-9])[ \t]*(km|cm|mm|kg|ml|m|g|l)(?![A-Za-z])/g,
    (_m, d: string, unit: string) => `${d}${UNIT_NAMES[unit]!}`
  );
  // 分数 a/b → b分之a
  s = s.replace(/([0-9]+)[ \t]*\/[ \t]*([0-9]+)/g, (_m, a: string, b: string) => `${b}分之${a}`);
  // 百分数
  s = s.replace(/([0-9]+(?:\.[0-9]+)?)[ \t]*%/g, (_m, n: string) => `百分之${n}`);
  // 一般指数
  s = s.replace(/\^[ \t]*([0-9]+)/g, (_m, n: string) => (n === '2' ? '的平方' : n === '3' ? '的立方' : `的${n}次方`));
  // 运算符
  s = s
    .replace(/[ \t]*[×*][ \t]*/g, '乘')
    .replace(/[ \t]*÷[ \t]*/g, '除以')
    .replace(/[ \t]*\/[ \t]*/g, '除以')
    .replace(/[ \t]*\+[ \t]*/g, '加')
    .replace(/[ \t]*≈[ \t]*/g, '约等于')
    .replace(/[ \t]*≠[ \t]*/g, '不等于')
    .replace(/[ \t]*≤[ \t]*/g, '小于等于')
    .replace(/[ \t]*≥[ \t]*/g, '大于等于')
    .replace(/[ \t]*±[ \t]*/g, '正负')
    .replace(/[ \t]*=[ \t]*/g, '等于');
  // 减号：左右均为数字/括号；循环直到稳定（处理 10-5-2）
  for (;;) {
    const next = s.replace(/([0-9）)])[ \t]*[-−][ \t]*([0-9（(])/g, '$1减$2');
    if (next === s) break;
    s = next;
  }
  // 负号：行首或非数字/字母之后紧跟数字
  s = s.replace(/(^|[^0-9）)A-Za-z])[-−]([0-9])/g, '$1负$2');
  // 数字 → 中文
  s = s.replace(/[0-9]+(?:\.[0-9]+)?/g, (m: string, offset: number, whole: string) => numberToSpoken(m, offset, whole));
  return s;
}

/** 只口语化 `markedSpokenText` 的文本段，`<cue>` 标签原样保留（跨标签的数字“两/二”上下文判定会略保守）。 */
export function normalizeMarkedSpokenMath(markedSpokenText: string): string {
  const parts = markedSpokenText.split(/(<\/?cue(?=[ \t\r\n/>])[^<>]*>)/);
  return parts.map((p, i) => (i % 2 === 1 ? p : normalizeMathToSpoken(p))).join('');
}
