/**
 * 数学讲题口语化清洗层（字幕与口播「同义不同形」）
 *
 * 画面字幕保持精炼数学符号表达；送入神经网络 TTS（及离线语音兜底）前，
 * 通过 `toSpokenText` 转换为温柔自然的小学老师口语，彻底消除机械符号朗读。
 */

const CIRCLED_MAP: Record<string, number> = {
  '①': 1,
  '②': 2,
  '③': 3,
  '④': 4,
  '⑤': 5,
  '⑥': 6,
  '⑦': 7,
  '⑧': 8,
  '⑨': 9,
  '⑩': 10,
  '⑪': 11,
  '⑫': 12,
};

const CN_ORDINAL: Record<number, string> = {
  1: '第一',
  2: '第二',
  3: '第三',
  4: '第四',
  5: '第五',
  6: '第六',
  7: '第七',
  8: '第八',
  9: '第九',
  10: '第十',
  11: '第十一',
  12: '第十二',
};

const CIRCLED_CHARS = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫';
const CIRCLED_CLASS = `[${CIRCLED_CHARS}]`;

const TWO_CLASSIFIER_UNITS =
  '条|只|个|本|次|步|块|张|份|片|层|排|辆|桶|盘|盒|箱|袋|双|对|人|名|位|队|组|圈|轮|趟|遍|段|截|根|支|枝|朵|棵|座|扇|面|颗|粒|枚|把|顶|件|套|间|栋|艘|架|匹|头|倍';

const TWO_TO_LIANG_RE = new RegExp(
  `(?<![0-9.])(?<!\\d、)(?<!\\d、 )(?<!第)(?<!第 )(?<!等于)(?<!等于 )(?<!分之)(?<!分之 )(?<!余)(?<!余 )(?<!商)(?<!商 )(?<![0-9] 比 )(?<!选)(?<!选 )(?<!图)(?<!图 )(?<!目标 )2 ?(${TWO_CLASSIFIER_UNITS})`,
  'g'
);

const CJK_SPACE_LIANG_RE = new RegExp(
  `(?<=[\\u4e00-\\u9fa5])(?<![加减乘除以于比余商]) 两(?=(?:${TWO_CLASSIFIER_UNITS}))`,
  'g'
);

function replaceCircledNumbers(input: string): string {
  let s = input;

  // 1. "图③" / "图①②④" -> "图 3" / "图 1、2、4"
  s = s.replace(new RegExp(`图\\s*(${CIRCLED_CLASS}+)`, 'g'), (_, seq: string) => {
    const nums = Array.from(seq).map((ch) => CIRCLED_MAP[ch] ?? ch);
    return `图 ${nums.join('、')}`;
  });

  // 2. Consecutive circled list like "①②③④" -> "1、2、3、4"
  s = s.replace(new RegExp(`(${CIRCLED_CLASS}{2,})`, 'g'), (seq: string) => {
    return Array.from(seq)
      .map((ch) => CIRCLED_MAP[ch] ?? ch)
      .join('、');
  });

  // 3. "选③" -> "选 3"
  s = s.replace(new RegExp(`选\\s*(${CIRCLED_CLASS})`, 'g'), (_, ch: string) => {
    return `选 ${CIRCLED_MAP[ch] ?? ch}`;
  });

  // 4. Inside parentheses leading index like "（② 90° 垂直...）" -> "（90° 垂直...）"
  s = s.replace(new RegExp(`([（(])\\s*${CIRCLED_CLASS}\\s*`, 'g'), '$1');

  // 5. Clause-level or standalone circled numbers -> "第一，" / "第二，"
  s = s.replace(new RegExp(`${CIRCLED_CLASS}\\s*`, 'g'), (match: string) => {
    const ch = match.trim();
    const n = CIRCLED_MAP[ch];
    return n ? `${CN_ORDINAL[n] ?? `第 ${n}`}，` : '';
  });

  return s;
}

export function toSpokenText(raw: string): string {
  if (!raw || typeof raw !== 'string') return '';

  let s = raw.trim();
  if (!s) return '';

  // 1. Strip bracketed engineering/section headers like 【课本P14真题 (1-4-1型) · 解答】, 【当前纸面实时解答】
  s = s.replace(/【[^】]*】/g, '');

  // 1b. Preserve mathematical shape placeholders & check/cross marks BEFORE decorative icon stripping!
  // Checkmark √ and cross (×) / 画× / 打× (must precede × -> 乘!)
  s = s.replace(/画\s*[“"「『']?\s*√\s*[”"」』']?/g, '画对号');
  s = s.replace(/[（(]\s*√\s*[)）]/g, '，打对号，');
  s = s.replace(/√/g, '对号');
  s = s.replace(/画\s*[“"「『']?\s*×\s*[”"」』']?/g, '画错号');
  s = s.replace(/打\s*[“"「『']?\s*×\s*[”"」』']?/g, '打叉');
  s = s.replace(/[（(]\s*×\s*[)）]/g, '，打叉，');

  // Fill-in box □ & circle ○/◯ placeholders
  s = s.replace(/□/g, '方框');
  s = s.replace(/(\d|[)）])\s*[○◯]\s*(?=\d|[（(])/g, '$1 圆圈 ');
  s = s.replace(/[○◯]/g, '圆圈');

  // Triangle △ & star ★/☆ when acting as math placeholders or drawn shapes (decorative icons still stripped in step 2)
  s = s.replace(/(个|画|求|和|与|代表|表示)([“"「『'\s]*)△/g, '$1$2三角形');
  s = s.replace(/△([”"」』'\s]*)(代表|表示|和|与)/g, '三角形$1$2');
  for (let i = 0; i < 2; i++) {
    s = s.replace(/△(\s*[+\-−×÷=＝<>＜＞])/g, '三角形$1');
    s = s.replace(/([+\-−×÷=＝<>＜＞]\s*)△/g, '$1三角形');
  }
  s = s.replace(/(个|颗|画|求|和|与|代表|表示)([“"「『'\s]*)[★☆]/g, '$1$2五角星');
  s = s.replace(/[★☆]([”"」』'\s]*)(代表|表示|和|与)/g, '五角星$1$2');
  s = s.replace(/(……|\.{3,})(\s*)[★☆]/g, '$1$2五角星');
  for (let i = 0; i < 2; i++) {
    s = s.replace(/[★☆](\s*[+\-−×÷=＝<>＜＞])/g, '五角星$1');
    s = s.replace(/([+\-−×÷=＝<>＜＞]\s*)[★☆]/g, '$1五角星');
  }

  // Blank underscores (____) & empty fill-in parentheses (（）) before bracket unwrapping
  s = s.replace(/([=＝+\-−×÷<>＜＞]\s*)_{2,}/g, '$1 几 ');
  s = s.replace(/_{2,}(\s*[=＝+\-−×÷<>＜＞])/g, ' 几 $1');
  s = s.replace(
    /_{2,}(\s*(?:个|只|种|号|条|根|本|支|块|张|人|元|角|分|天|时|岁|位))/g,
    ' 几 $1'
  );
  s = s.replace(/_{2,}/g, ' 空格 ');
  s = s.replace(
    /[（(]\s*[)）](\s*(?:个|只|根|条|米|厘米|本|支|块|张|人|元|角|分|天|时|岁|位|千|百|十|一))/g,
    '几$1'
  );
  for (let i = 0; i < 2; i++) {
    s = s.replace(/([+\-−×÷=＝<>＜＞]\s*)[（(]\s*[)）]/g, '$1 几 ');
    s = s.replace(/[（(]\s*[)）](\s*[+\-−×÷=＝<>＜＞])/g, ' 几 $1');
  }

  // Quoted minus definition & numbered ranges & step deltas BEFORE hyphen subtraction rules
  s = s.replace(/[“"「『']\s*[-−]\s*[”"」』']\s*是减号/g, '短横线是减号');
  s = s.replace(/(\d+)\s*-\s*(\d+)\s*号/g, '$1 到 $2 号');
  s = s.replace(/(每次|每回|每隔[^，。！？；：]*?)\s*-\s*(\d+(?:\.\d+)?)/g, '$1减 $2');

  // 2. Strip leading/inline decorative icons & emojis
  s = s.replace(
    /(?:\p{Extended_Pictographic}|\uFE0F|\u200D|[✅💡★☆□△◇🤔⏸🎬🧩📋🛡️✓✔✗⚪🔊🔇✨🎯🚩⬆️⬇️⬅️➡️⬆⬇⬅➡↑🎲📘🔍🧊↩️👆])+/gu,
    ''
  );

  // 2b. Pre-clean redundant "单位 1" parenthetical phrasing before unwrapping brackets
  s = s.replace(
    /把原来一?整桶水\s*[（(]\s*单位\s*[“"「『']?1[”"」』']?\s*[)）]\s*看作单位\s*[“"「『']?1[”"」』']?/g,
    '把原来一整桶水看作单位 1'
  );
  s = s.replace(
    /把原来([^，。！？；：（()）]{1,12}?)\s*[（(]\s*单位\s*[“"「『']?1[”"」』']?\s*[)）]\s*看作单位\s*[“"「『']?1[”"」』']?/g,
    '把原来$1看作单位 1'
  );

  // 3. Convert circled numbers naturally
  s = replaceCircledNumbers(s);
  // Sub-question markers like "（1）估计在何处相遇？（2）出发后..." -> "第 1 问，..."
  s = s.replace(/(^|[。！？；：\s])[（(]\s*([1-9])\s*[)）](?=[\u4e00-\u9fa5])/g, '$1第 $2 问，');

  // 4. Textbook page tags & net type tags
  s = s.replace(
    /(课本|教材|一上|一下|二上|二下|三上|三下|四上|四下|五上|五下|六上|六下)\s*[Pp](\d+)/g,
    '$1第 $2 页'
  );
  // Parenthesized net type tags e.g. "(1-4-1型)" / "（2-3-1型）" -> natural pause comma
  s = s.replace(/\s*[（(]\s*(\d+)\s*-\s*(\d+)\s*-\s*(\d+)\s*型\s*[)）]/g, '，');
  // Unparenthesized "1-4-1型" -> "1 4 1 型" (prevent "-" from reading as minus)
  s = s.replace(/(\d+)\s*-\s*(\d+)\s*-\s*(\d+)\s*型/g, '$1 $2 $3 型');

  // 5. Crease / fold line notation ("第 2｜3 列之间", "2｜3列", "第 1｜2 列间") & absolute value "|A - B|"
  s = s.replace(/第\s*(\d+)\s*[｜|]\s*(\d+)\s*(列|行)之?间/g, '第 $1 $3和第 $2 $3之间');
  s = s.replace(/(\d+)\s*[｜|]\s*(\d+)\s*(列|行)之?间/g, '第 $1 $3和第 $2 $3之间');
  s = s.replace(/第\s*(\d+)\s*[｜|]\s*(\d+)\s*(列|行)/g, '第 $1 $3和第 $2 $3之间');
  s = s.replace(/(\d+)\s*[｜|]\s*(\d+)\s*(列|行)/g, '第 $1 $3和第 $2 $3之间');
  s = s.replace(/\|\s*([^|]+?)\s*\|/g, (_match, expr: string) => {
    const trimmed = expr.trim();
    if (
      /[0-9+\-−×÷°]/.test(trimmed) ||
      /^[A-Za-z](?:\s*[+\-−×÷]\s*[A-Za-z0-9]+)*$/.test(trimmed)
    ) {
      return `，${trimmed} 的绝对值，`;
    }
    return `，${trimmed}，`;
  });
  s = s.replace(/[｜|]/g, '，');

  // Ceiling brackets ("⌈m / n⌉") & geometry/temperature symbols ("∠1", "⊥", "℃", "±")
  s = s.replace(/⌈\s*([^⌉]+?)\s*⌉/g, '$1 向上取整');
  s = s.replace(/∠\s*([A-Za-z0-9]+)/g, '角 $1');
  s = s.replace(/∠/g, '角');
  s = s.replace(/\s*⊥\s*/g, ' 垂直于 ');
  s = s.replace(/℃/g, ' 摄氏度');
  s = s.replace(/±\s*(\d+(?:\.\d+)?)/g, '正负 $1');
  s = s.replace(/\s*±\s*/g, ' 加减 ');

  // 6. Opposite face symbols & mathematical arrows
  s = s.replace(/([A-Za-z0-9]+)\s*号面\s*⇔\s*([A-Za-z0-9]+)\s*号面/g, '$1 号面和 $2 号面相对');
  s = s.replace(/([A-Za-z0-9]+)\s*号\s*⇔\s*([A-Za-z0-9]+)\s*号/g, '$1 号和 $2 号相对');
  s = s.replace(/([A-Za-z0-9]+)\s*⇔\s*([A-Za-z0-9]+)/g, '$1 号和 $2 号相对');
  s = s.replace(/⇔/g, '相对');
  s = s.replace(/->/g, '→');
  s = s.replace(/<-/g, '←');
  s = s.replace(/\s*↔\s*/g, ' 对应 ');
  s = s.replace(/\s*←\s*/g, '，对应 ');
  s = s.replace(/\s*——\s*/g, '，');
  s = s.replace(/([\u4e00-\u9fa50-9A-Za-z])\s*—\s*([\u4e00-\u9fa50-9A-Za-z])/g, '$1 对应 $2');
  s = s.replace(/—/g, '，');
  s = s.replace(/\s*\bvs\b\s*/gi, ' 对比 ');

  // Contextual arrow "→": avoid "落到落到" when "落到" already follows, or general process steps
  s = s.replace(/\s*→\s*落(到|在|向)/g, '，落$1');
  s = s.replace(/\s*→\s*(第\s*\d+\s*(?:列|行|格))/g, '，落到$1');
  s = s.replace(/\s*→\s*(截面|得到|变成|变为|结果|即为|是|为)/g, '，$1');
  s = s.replace(/\s*→\s*/g, '，再看 ');

  // Implication arrow "⇒"
  s = s.replace(/\s*⇒\s*/g, '，所以 ');

  // 6b. Area / volume superscript units ("cm²", "cm³", "m²", "m³", "dm²", "dm³") & powers ("r²", "4²", "a³") & pi ("π") & delta ("Δh")
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*cm²\s*[)）]/gi, '$1 平方厘米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*cm³\s*[)）]/gi, '$1 立方厘米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*dm²\s*[)）]/gi, '$1 平方分米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*dm³\s*[)）]/gi, '$1 立方分米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*m²\s*[)）]/gi, '$1 平方米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*m³\s*[)）]/gi, '$1 立方米');

  s = s.replace(/\bcm²(?=[\s，。！？；：、)）]|$)/gi, '平方厘米');
  s = s.replace(/\bcm³(?=[\s，。！？；：、)）]|$)/gi, '立方厘米');
  s = s.replace(/\bdm²(?=[\s，。！？；：、)）]|$)/gi, '平方分米');
  s = s.replace(/\bdm³(?=[\s，。！？；：、)）]|$)/gi, '立方分米');
  s = s.replace(/\bmm²(?=[\s，。！？；：、)）]|$)/gi, '平方毫米');
  s = s.replace(/\bmm³(?=[\s，。！？；：、)）]|$)/gi, '立方毫米');
  s = s.replace(/\bkm²(?=[\s，。！？；：、)）]|$)/gi, '平方千米');
  s = s.replace(/\bm²(?=[\s，。！？；：、)）]|$)/g, '平方米');
  s = s.replace(/\bm³(?=[\s，。！？；：、)）]|$)/g, '立方米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*cm²/gi, '$1 平方厘米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*cm³/gi, '$1 立方厘米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*dm²/gi, '$1 平方分米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*dm³/gi, '$1 立方分米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*m²/g, '$1 平方米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*m³/g, '$1 立方米');

  // Delta height / delta notation
  s = s.replace(/Δ\s*h/gi, '高度差');
  s = s.replace(/Δ/g, '差值');

  // Pi symbol: separate adjacent numbers/variables cleanly ("2πr" -> "2 派 r", "πr²" -> "派 r²")
  s = s.replace(/([0-9a-zA-Z])\s*π\s*([0-9a-zA-Z])/g, '$1 派 $2');
  s = s.replace(/([0-9a-zA-Z])\s*π/g, '$1 派');
  s = s.replace(/π\s*([0-9a-zA-Z])/g, '派 $1');
  s = s.replace(/π/g, '派');

  // Powers: "4²" -> "4 的平方", "r²" -> "r 的平方", "a³" -> "a 的立方", higher powers
  s = s.replace(/(\d+(?:\.\d+)?|[a-zA-Z])\s*²/g, '$1 的平方');
  s = s.replace(/(\d+(?:\.\d+)?|[a-zA-Z])\s*³/g, '$1 的立方');
  s = s.replace(/(\d+(?:\.\d+)?|[a-zA-Z])\s*⁴/g, '$1 的 4 次方');
  s = s.replace(/(\d+(?:\.\d+)?|[a-zA-Z])\s*⁵/g, '$1 的 5 次方');
  s = s.replace(/(\d+(?:\.\d+)?|[a-zA-Z])\s*⁶/g, '$1 的 6 次方');
  s = s.replace(/²/g, '的平方');
  s = s.replace(/³/g, '的立方');
  s = s.replace(/⁴/g, '的 4 次方');
  s = s.replace(/⁵/g, '的 5 次方');
  s = s.replace(/⁶/g, '的 6 次方');
  s = s.replace(/\^2\b/g, ' 的平方');
  s = s.replace(/\^3\b/g, ' 的立方');
  s = s.replace(/\^(\d+)/g, ' 的 $1 次方');

  // 6c. Clock digital times ("8:00" -> "8 点整", "8:40" -> "8 点 40 分") vs Map Scales & Ratios ("1:500000" -> "1 比 500000", "2 : 3" -> "2 比 3")
  s = s.replace(/\b([01]?\d|2[0-3])\s*:\s*00\b/g, '$1 点整');
  s = s.replace(/\b([01]?\d|2[0-3])\s*:\s*0([1-9])\b/g, '$1 点零 $2 分');
  s = s.replace(
    /((?:从|到|在|至|上午|下午|早上|晚上|中午|凌晨|变成|时刻)\s*)([01]?\d|2[0-3])\s*:\s*([1-5]\d)\b/g,
    '$1$2 点 $3 分'
  );
  s = s.replace(
    /(?<!(?:比例尺|按|比是|比为|比)\s*)\b([01]?\d|2[0-3]):([1-5]\d)\b(?!\s*(?:齿轮|放大|缩小|的比))/g,
    '$1 点 $2 分'
  );
  for (let i = 0; i < 2; i++) {
    s = s.replace(
      /(\b(?:\d+(?:\.\d+)?|[a-zA-Z]))\s*:\s*(\b(?:\d+(?:\.\d+)?|[a-zA-Z]))/g,
      '$1 比 $2'
    );
  }
  s = s.replace(/([\u4e00-\u9fa5]+)\s+:\s+([\u4e00-\u9fa5]+)/g, '$1 比 $2');
  s = s.replace(/:/g, '：');

  // Division with remainder ellipsis ONLY after number / closing unit paren AND before digit / placeholder
  // (all other Chinese ellipses like "一千，二千……九千" or single "…" become natural comma pauses!)
  s = s.replace(/(\d|[)）])\s*(?:……|\.{3,})\s*(?=\d|方框|五角星)/g, '$1 余 ');
  s = s.replace(/(?:…+|\.{3,})/g, '，');

  // 7. Speeds, units, degrees, percentages, and ranges
  // Parenthesized rate unit after number: e.g. "120（m/分）" -> "每分钟 120 米", "35（棵/份）" -> "每份 35 棵"
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*[（(]\s*(?:m|米)\s*[/／]\s*(?:分钟|分|min)\s*[)）]/gi,
    '每分钟 $1 米'
  );
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*[（(]\s*(?:km|千米|公里)\s*[/／]\s*(?:小时|时|h)\s*[)）]/gi,
    '每小时 $1 千米'
  );
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*[（(]\s*(?:m|米)\s*[/／]\s*(?:秒|s)\s*[)）]/gi,
    '每秒 $1 米'
  );
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*[（(]\s*([\u4e00-\u9fa5]+)\s*[/／]\s*(份|盘|盒|人|天|格|次|只|辆|组|袋|箱)\s*[)）]/g,
    '每$3 $1 $2'
  );

  // Inline speeds: "70m/分", "80米/分", "60米/分钟", "630千米/时", "25 米/秒"
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*(?:m|米)\s*[/／]\s*(?:分钟|分|min)(?![a-zA-Z])/gi,
    '每分钟 $1 米'
  );
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*(?:km|千米|公里)\s*[/／]\s*(?:小时|时|h)(?![a-zA-Z])/gi,
    '每小时 $1 千米'
  );
  s = s.replace(/(\d+(?:\.\d+)?)\s*(?:m|米)\s*[/／]\s*(?:秒|s)(?![a-zA-Z])/gi, '每秒 $1 米');
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*(?:cm|厘米)\s*[/／]\s*(?:分钟|分|min)(?![a-zA-Z])/gi,
    '每分钟 $1 厘米'
  );
  s = s.replace(/(\d+(?:\.\d+)?)\s*(?:cm|厘米)\s*[/／]\s*(?:秒|s)(?![a-zA-Z])/gi, '每秒 $1 厘米');
  // Classical Chinese growth/motion rates: e.g. "7 寸/日", "1 尺/日"
  s = s.replace(/(\d+(?:\.\d+)?)\s*(寸|尺|步|里)\s*[/／]\s*(日|天|时)/g, '每$3 $1 $2');

  // Speed pair slash: e.g. "速度 70/50" or "把速度改成 80/60"
  s = s.replace(
    /(速度(?:改成|改为|切为|\s*)[（(]?)\s*(\d+(?:\.\d+)?)\s*[/／]\s*(\d+(?:\.\d+)?)/g,
    '$1 $2 和 $3'
  );

  // Numeric fractions: e.g. "2/5" -> "5 分之 2", "1/3" -> "3 分之 1"
  s = s.replace(/(?<![0-9.])(\d+)\s*[/／]\s*(\d+)(?![0-9.])/g, '$2 分之 $1');

  // Parenthesized single unit right after a number: e.g. "490（m）", "7（分）", "15（寸）", "6（日）", "250（mL）"
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*(?:m|米)\s*[)）]/g, '$1 米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*(?:km|千米)\s*[)）]/gi, '$1 千米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*(?:cm|厘米)\s*[)）]/gi, '$1 厘米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*(?:dm|分米)\s*[)）]/gi, '$1 分米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*(?:mm|毫米)\s*[)）]/gi, '$1 毫米');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*(?:kg|千克)\s*[)）]/gi, '$1 千克');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*(?:g|克)\s*[)）]/g, '$1 克');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*(?:ml|毫升)\s*[)）]/gi, '$1 毫升');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[（(]\s*(?:l|升)\s*[)）]/gi, '$1 升');
  s = s.replace(
    /(\d+(?:\.\d+)?)\s*[（(]\s*(分钟|分|小时|时|秒|寸|尺|日|天|瓶|个|盘|棵|升|毫升|只|条|条腿|辆|元|角|块|份|格|次|张|人|步|本|本书|支|枚|度|组|场|名|种|盏|面|朵|顶|把|件|双|套|盒|袋|箱|排|列|行|层|圈|段|道|页|题|倍)\s*[)）]/g,
    '$1 $2'
  );

  // Standalone English length/mass/volume units attached to numbers (strictly not followed by "/")
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*km\b(?!\s*[/／])/gi, '$1 千米');
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*cm\b(?!\s*[/／])/gi, '$1 厘米');
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*dm\b(?!\s*[/／])/gi, '$1 分米');
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*mm\b(?!\s*[/／])/gi, '$1 毫米');
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*kg\b(?!\s*[/／])/gi, '$1 千克');
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*ml\b(?!\s*[/／])/gi, '$1 毫升');
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*g\b(?!\s*[/／])/g, '$1 克');
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*m\b(?!\s*[/／])/g, '$1 米');
  // Standalone "r = 4 cm" when already separated by space or standalone unit "cm"
  s = s.replace(/\bcm\b(?!\s*[/／])/gi, '厘米');

  // Degrees & ranges ("0°～90°" -> "0 度到 90 度", "1～6" -> "1 到 6")
  s = s.replace(/(\d+(?:\.\d+)?)\s*°/g, '$1 度');
  s = s.replace(/(\d+(?:\.\d+)?\s*度)\s*[～~]\s*(\d+(?:\.\d+)?\s*度)/g, '$1到 $2');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[～~]\s*(\d+(?:\.\d+)?)/g, '$1 到 $2');
  s = s.replace(/[～~]/g, '到');

  // Percentages
  s = s.replace(/(\d+(?:\.\d+)?)\s*%/g, '百分之 $1');

  // 8. Algebraic equations & arithmetic expressions
  // Separate numeric coefficient and variable x: "70x" -> "70 x", "3x" -> "3 x"
  s = s.replace(/\b(\d+(?:\.\d+)?)([xX])\b/g, '$1 $2');

  // Parenthesized single fraction/term after ÷ or ×: "12 ÷ (3/4)" -> already "12 ÷ (4 分之 3)"
  // Parenthesized sum/difference after ÷ or ×: "300 ÷ (60 + 40) = 3" -> "300 除以，60 加 40 的和，等于 3"
  s = s.replace(/[÷]\s*[（(]\s*([^（）()]+?)\s*\+\s*([^（）()]+?)\s*[)）]/g, ' 除以，$1 加 $2 的和，');
  s = s.replace(
    /[÷]\s*[（(]\s*([^（）()]+?)\s*[−\-]\s*([^（）()]+?)\s*[)）]/g,
    ' 除以，$1 减 $2 的差，'
  );
  s = s.replace(/[×*]\s*[（(]\s*([^（）()]+?)\s*\+\s*([^（）()]+?)\s*[)）]/g, ' 乘，$1 加 $2 的和，');
  s = s.replace(
    /[×*]\s*[（(]\s*([^（）()]+?)\s*[−\-]\s*([^（）()]+?)\s*[)）]/g,
    ' 乘，$1 减 $2 的差，'
  );

  // Special grid reflection formula: "2×2 + 1 − 原列" -> "2 乘 2 加 1，减原来的列"
  s = s.replace(/([×*÷+\-−]\s*\d+(?:\.\d+)?)\s*[−\-]\s*原(列|行)/g, '$1，减原来的$2');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[−\-]\s*原(列|行)/g, '$1 减原来的$2');
  s = s.replace(/[−\-]\s*原(列|行)/g, '减原来的$1');

  // Multiplication & division
  s = s.replace(/\s*×\s*/g, ' 乘 ');
  s = s.replace(/(\d)\s*\*\s*(\d)/g, '$1 乘 $2');
  s = s.replace(/\s*÷\s*/g, ' 除以 ');

  // Negative number at start of clause/parenthesis or right after "=": e.g. "= -20", "-180 米" -> "负 180 米"
  s = s.replace(/=\s*[−\-]\s*(\d+(?:\.\d+)?)/g, '= 负 $1');
  s = s.replace(/(^|[，。！？；：（(\s])[−\-](\d+(?:\.\d+)?)\s*(米|厘米|格|度|克|步)/g, '$1负 $2 $3');

  // Addition "+" (loop to cover chained sums like "1 + 8 + 2 + 1 + 1", parenthesized terms "(20腿) + 鸡", plus unary "+20")
  for (let i = 0; i < 6; i++) {
    s = s.replace(
      /([0-9a-zA-Z\u4e00-\u9fa5)）%])\s*\+\s*([0-9a-zA-Z\u4e00-\u9fa5（(])/g,
      '$1 加 $2'
    );
  }
  s = s.replace(/\+\s*(\d+(?:\.\d+)?)/g, '加 $1');
  s = s.replace(/\s*\+\s*/g, ' 加 ');

  // Fullwidth minus "−"
  s = s.replace(/\s*−\s*/g, ' 减 ');

  // ASCII hyphen "-" when acting as math subtraction between numbers / fractions / variables / placeholders / Chinese math nouns
  for (let i = 0; i < 5; i++) {
    s = s.replace(
      /(\b(?:\d+(?:\.\d+)?(?:\s+分之\s+\d+)?(?:\s+[xX])?|[xX]))\s*-\s*(\b(?:\d+(?:\.\d+)?(?:\s+分之\s+\d+)?(?:\s+[xX])?|[xX]))/g,
      '$1 减 $2'
    );
  }
  for (let i = 0; i < 3; i++) {
    s = s.replace(
      /(\d+(?:\.\d+)?|方框|三角形|圆圈|五角星|几)\s*-\s*(\d+(?:\.\d+)?|方框|三角形|圆圈|五角星|几)/g,
      '$1 减 $2'
    );
  }
  s = s.replace(
    /(\d+(?:\.\d+)?(?:\s*[\u4e00-\u9fa5]+)?)\s*-\s*(百分之\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?)/g,
    '$1 减 $2'
  );
  s = s.replace(/\b([a-zA-Z])\s*-\s*(\d+(?:\.\d+)?)\b/g, '$1 减 $2');
  s = s.replace(/([\u4e00-\u9fa5]*(?:路程|h后|水深|高度))\s*-\s*([\u4e00-\u9fa5]*(?:路程|h前|水深|高度))/g, '$1 减 $2');
  s = s.replace(/([a-zA-Z\u4e00-\u9fa50-9]+)\s+-\s+([a-zA-Z\u4e00-\u9fa50-9]+)/g, '$1 减 $2');

  // Comparisons & equals (ASCII and fullwidth)
  s = s.replace(/\s*≈\s*/g, ' 约等于 ');
  s = s.replace(/\s*≠\s*/g, ' 不等于 ');
  s = s.replace(/\s*≤\s*/g, ' 小于或等于 ');
  s = s.replace(/\s*≥\s*/g, ' 大于或等于 ');
  s = s.replace(/\s*[＜<]\s*/g, ' 小于 ');
  s = s.replace(/\s*[＞>]\s*/g, ' 大于 ');
  s = s.replace(/\s*[＝=]\s*/g, ' 等于 ');

  // 9. Clean remaining slashes, quotes, middle dots, and parentheses for natural prosody
  s = s.replace(/\b([a-zA-Z])\s*[/／]\s*([a-zA-Z])\b/g, '$1 除以 $2');
  s = s.replace(/([\u4e00-\u9fa5])\s*[/／]\s*([\u4e00-\u9fa5])/g, '$1或$2');
  s = s.replace(/[/／]/g, '，');

  // Strip corner brackets and quotation marks so TTS never pauses awkwardly or reads quote names
  s = s.replace(/[「」『』“”"']/g, '');

  // Middle dot "·" & ampersand "&" -> comma / 和
  s = s.replace(/\s*·\s*/g, '，');
  s = s.replace(/\s*&\s*/g, '和');

  // Unwrap remaining parentheses into natural comma pauses (preserving explanatory content)
  for (let i = 0; i < 4; i++) {
    if (!/[（(]/.test(s)) break;
    s = s.replace(/[（(]\s*([^（）()]*?)\s*[)）]/g, (_, inner: string) => {
      const trimmed = inner.trim();
      return trimmed ? `，${trimmed}，` : '';
    });
  }
  // Remove any stray unmatched bracket characters
  s = s.replace(/[（()）[\]【】]/g, '');

  // 9b. Clean redundant/awkward phrasing & duplicate time markers
  s = s.replace(
    /把原来一?整桶水\s*[，,]\s*单位\s*1\s*[，,]\s*看作单位\s*1/g,
    '把原来一整桶水看作单位 1'
  );
  s = s.replace(/把原来整桶水\s*看作单位\s*1/g, '把原来一整桶水看作单位 1');
  s = s.replace(/在\s*(\d+)\s*[时点]\s*(\d+)\s*分\s*时/g, '在 $1 时 $2 分');
  s = s.replace(/(\d+)\s*[时点]\s*(\d+)\s*分\s+时(?=[，。！？；：、\s]|$)/g, '$1 时 $2 分');
  s = s.replace(/(\d+\s*[时点]整)\s+时(?=[，。！？；：、\s]|$)/g, '$1');

  // 10. Punctuation, Hanzi-digit spacing, colloquial "2 + 量词 -> 两", & whitespace normalization
  s = s.replace(/([\u4e00-\u9fa5])(\d)/g, '$1 $2');
  s = s.replace(/[ \t]*([，。！？；：、])[ \t]*/g, '$1');
  s = s.replace(/[ \t]{2,}/g, ' ').trim();

  // Colloquial Mandarin: standalone "2" + classifier -> "两" + classifier (with strict boundary guards)
  s = s.replace(TWO_TO_LIANG_RE, '两$1');
  s = s.replace(CJK_SPACE_LIANG_RE, '两');

  s = s.replace(/[ \t]*([，。！？；：、])[ \t]*/g, '$1');
  s = s.replace(/([：；。！？])[，、]+/g, '$1');
  s = s.replace(/[，、]+([。！？；：])/g, '$1');
  s = s.replace(/。+/g, '。');
  s = s.replace(/！+/g, '！');
  s = s.replace(/？+/g, '？');
  s = s.replace(/([！？])[。，；、]+/g, '$1');
  s = s.replace(/。([！？])/g, '$1');
  s = s.replace(/，、+/g, '，');
  s = s.replace(/、+，/g, '，');
  s = s.replace(/，{2,}/g, '，');
  s = s.replace(/、{2,}/g, '、');
  s = s.replace(/^[，、；：]+/g, '');
  s = s.replace(/[，、；：]+$/g, '');
  s = s.replace(/[ \t]{2,}/g, ' ').trim();

  return s;
}
