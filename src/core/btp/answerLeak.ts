/**
 * stage0Warmup 防答案剧透检测（与 server/btp_schema.py 的 _answer_leaks 同源、逐步对应）。
 *
 * 归一化流程：NFKC → 去零宽/不可见字符 → 去全部空白 → 统一负号 → 仅 ASCII 大写转小写
 * → 去千分位逗号 → 中文数字转阿拉伯数字 → `X分之Y`→`Y/X`、`X点Y`→`X.Y`、`负N`→`-N`。
 * 所有字符集均显式列出（不依赖 \s / \d / Unicode 类别），以保证 JS 与 Python 逐码点一致。
 *
 * 匹配规则：
 * - 答案归一化后是“纯数字/分数”（如 `10`、`-3`、`1/2`、`.5`）：只比较字段中的数值 token
 *   （有理数精确等价：`0.5` ≡ `1/2`），因此答案 `2` 不会误杀 `2024年`、`12个`。
 * - 其余（带单位如 `10人`、长文本）：归一化后的子串匹配，且首/尾为数字时要求非数字边界。
 * - 每个字段（knownConditions 的每个元素、coreQuestion、unitReminder）单独检测，不拼接。
 */

const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/g;
const WHITESPACE = /[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/g;
const MINUS_LIKE = /[\u2212\u2012-\u2015\ufe63]/g;
const UPPER_ASCII = /[A-Z]/g;
const THOUSANDS = /(?<=[0-9]),(?=[0-9]{3}(?![0-9]))/g;
const CN_RUN = /[零〇○一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]+/g;
const CN_RUN_MAX = 20;

const CN_DIGIT: Record<string, number> = {
  '零': 0, '〇': 0, '○': 0, '一': 1, '壹': 1, '二': 2, '两': 2, '贰': 2, '三': 3, '叁': 3, '四': 4, '肆': 4,
  '五': 5, '伍': 5, '六': 6, '陆': 6, '七': 7, '柒': 7, '八': 8, '捌': 8, '九': 9, '玖': 9,
};
const CN_SMALL: Record<string, number> = { '十': 10, '拾': 10, '百': 100, '佰': 100, '千': 1000, '仟': 1000 };
const CN_BIG: Record<string, number> = { '万': 10000, '亿': 100000000 };

const NUM = '(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)';
const TOKEN_SOURCE = `-?${NUM}(?:/${NUM})?`;
const PURE_NUMBER = new RegExp(`^${TOKEN_SOURCE}$`);

function chineseRunToNumber(run: string): string {
  if (run.length > CN_RUN_MAX) return run;
  const chars = [...run];
  if (!chars.some(ch => ch in CN_SMALL || ch in CN_BIG)) return chars.map(ch => String(CN_DIGIT[ch])).join('');
  let total = 0;
  let section = 0;
  let num = 0;
  for (const ch of chars) {
    if (ch in CN_DIGIT) num = CN_DIGIT[ch];
    else if (ch in CN_SMALL) { section += (num || 1) * CN_SMALL[ch]; num = 0; }
    else {
      section += num;
      num = 0;
      if (section === 0) section = 1;
      total += section * CN_BIG[ch];
      section = 0;
    }
  }
  return String(total + section + num);
}

export function normalizeForLeak(raw: string): string {
  let text = raw.normalize('NFKC').replace(INVISIBLE, '').replace(WHITESPACE, '');
  text = text.replace(MINUS_LIKE, '-')
    .replace(UPPER_ASCII, ch => String.fromCharCode(ch.charCodeAt(0) + 32))
    .replace(THOUSANDS, '')
    .replace(CN_RUN, run => chineseRunToNumber(run));
  return text
    .replace(/([0-9]+)分之([0-9]+)/g, '$2/$1')
    .replace(/([0-9]+)点([0-9]+)/g, '$1.$2')
    .replace(/负(?=[0-9.])/g, '-');
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

function component(part: string): [number, number] | null {
  const dot = part.indexOf('.');
  const intPart = dot < 0 ? part : part.slice(0, dot);
  const frac = (dot < 0 ? '' : part.slice(dot + 1)).replace(/0+$/, '');
  const digits = (intPart + frac).replace(/^0+(?=[0-9])/, '') || '0';
  if (digits.length > 7) return null;
  return [Number(digits), 10 ** frac.length];
}

/** 数值 token → 规范 key；有理数约分后相等即等价（0.5 ≡ 1/2）。 */
function tokenKey(token: string): string {
  const negative = token.startsWith('-');
  const body = negative ? token.slice(1) : token;
  const [top, bottom] = body.split('/');
  const a = component(top);
  const b = bottom === undefined ? ([1, 1] as [number, number]) : component(bottom);
  if (!a || !b) return `raw:${negative ? '-' : ''}${body.replace(/^0+(?=[0-9])/, '')}`;
  let n = a[0] * b[1];
  let d = a[1] * b[0];
  if (d === 0) return 'nan';
  const g = gcd(n, d);
  n /= g;
  d /= g;
  if (n === 0) return '0';
  return `${negative ? '-' : ''}${n}${d === 1 ? '' : `/${d}`}`;
}

function numericKeys(text: string): Set<string> {
  const keys = new Set<string>();
  for (const match of text.matchAll(new RegExp(TOKEN_SOURCE, 'g'))) {
    let token = match[0];
    const index = match.index ?? 0;
    if (token.startsWith('-') && index > 0 && /[0-9a-z]/.test(text[index - 1])) token = token.slice(1);
    keys.add(tokenKey(token));
  }
  return keys;
}

const isDigit = (ch: string | undefined) => ch !== undefined && ch >= '0' && ch <= '9';

function substringHit(field: string, answer: string): boolean {
  let from = 0;
  for (;;) {
    const index = field.indexOf(answer, from);
    if (index < 0) return false;
    const end = index + answer.length;
    let ok = true;
    if (isDigit(answer[0])) {
      const prev = field[index - 1];
      if (isDigit(prev) || ((prev === '.' || prev === '/') && isDigit(field[index - 2]))) ok = false;
    }
    if (ok && isDigit(answer[answer.length - 1])) {
      const next = field[end];
      if (isDigit(next) || ((next === '.' || next === '/') && isDigit(field[end + 1]))) ok = false;
    }
    if (ok) return true;
    from = index + 1;
  }
}

/** number 型答案值 → 文本；极端量级返回 null（两端 repr 不一致区间，不参与比较）。 */
export function answerNumberText(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const abs = Math.abs(value);
  if (abs >= 1e15 || (abs !== 0 && abs < 1e-4)) return null;
  return String(value);
}

export function answerLeaks(candidates: Array<string | null | undefined>, fields: string[]): boolean {
  const answers = [...new Set(candidates.filter((c): c is string => typeof c === 'string').map(normalizeForLeak))]
    .filter(a => a.length > 0);
  for (const rawField of fields) {
    const field = normalizeForLeak(rawField);
    if (!field) continue;
    let keys: Set<string> | null = null;
    for (const answer of answers) {
      if (PURE_NUMBER.test(answer)) {
        keys ??= numericKeys(field);
        if (keys.has(tokenKey(answer))) return true;
      } else if (substringHit(field, answer)) return true;
    }
  }
  return false;
}
