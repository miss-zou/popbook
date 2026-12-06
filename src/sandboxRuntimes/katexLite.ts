/**
 * `katex-lite` 离线能力包：零外部依赖的纯离线数学公式排版器（分式 / 上下标 / 根号 / 常用符号）。
 * - 仅由宿主按 `SceneArtifact.requiredRuntimes` 内联注入沙箱，绝不进入主包（ADR-002 D10）。
 * - 零 `innerHTML` 拼接，全部使用安全 DOM 节点构造或 Canvas 2D 绘制，字号强制 `>= 12px`。
 * - 内置反 DoS 保护：拒绝 `\def` / `\newcommand` 宏展开，限制输入长度与嵌套深度。
 * - 严格保留多行格式与 `//` 行注释，配合 L-011 换行保护验证。
 */
export const KATEX_LITE_SOURCE = String.raw`(function (g) {
  'use strict';
  var MIN_FONT_PX = 12;
  var MAX_INPUT_LEN = 2048;
  var MAX_DEPTH = 12;

  // 常用 LaTeX 符号到 Unicode 的确定性映射
  var SYMBOL_MAP = {
    '\\times': '×',
    '\\div': '÷',
    '\\cdot': '·',
    '\\pm': '±',
    '\\le': '≤',
    '\\leq': '≤',
    '\\ge': '≥',
    '\\geq': '≥',
    '\\neq': '≠',
    '\\ne': '≠',
    '\\approx': '≈',
    '\\pi': 'π',
    '\\infty': '∞',
    '\\triangle': '△',
    '\\angle': '∠',
    '\\perp': '⊥',
    '\\parallel': '∥',
    '\\circ': '°',
    '\\%': '%'
  };

  // 拦截宏定义指令，防止宏递归膨胀 DoS
  function assertSafeLatex(src) {
    var s = String(src == null ? '' : src);
    if (s.length > MAX_INPUT_LEN) {
      throw new RangeError('BivviaKaTeX: expression exceeds max length');
    }
    if (/\\(?:def|gdef|edef|xdef|newcommand|renewcommand|providecommand|let|csname)\b/.test(s)) {
      throw new SyntaxError('BivviaKaTeX: macro definitions are forbidden');
    }
    return s;
  }

  // 读取花括号分组 {...}，返回 { content, next }
  function readGroup(s, pos) {
    if (pos >= s.length) return { content: '', next: pos };
    if (s.charAt(pos) !== '{') {
      return { content: s.charAt(pos), next: pos + 1 };
    }
    var depth = 0;
    var start = pos + 1;
    for (var i = pos; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === '\\') { i++; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          return { content: s.slice(start, i), next: i + 1 };
        }
      }
    }
    throw new SyntaxError('BivviaKaTeX: unclosed brace group');
  }

  // 递归解析为轻量 AST 节点数组：text | frac | sqrt | sup | sub | row
  function parseNodes(raw, depth) {
    if (depth > MAX_DEPTH) {
      throw new RangeError('BivviaKaTeX: max nesting depth exceeded');
    }
    var s = raw;
    if (depth === 0) {
      s = assertSafeLatex(raw).replace(/^\$+|\$+$/g, '');
    }
    var nodes = [];
    var buf = '';
    function flush() {
      if (buf.length > 0) {
        nodes.push({ type: 'text', value: buf });
        buf = '';
      }
    }
    var i = 0;
    while (i < s.length) {
      var ch = s.charAt(i);
      if (ch === '\\') {
        var m = s.slice(i).match(/^\\[a-zA-Z%]+/);
        if (m) {
          var cmd = m[0];
          i += cmd.length;
          if (cmd === '\\frac' || cmd === '\\sqrt' || cmd === '\\text' || cmd === '\\mathrm') {
            while (i < s.length && s.charAt(i) === ' ') i++;
          }
          if (cmd === '\\frac') {
            flush();
            var numG = readGroup(s, i);
            i = numG.next;
            while (i < s.length && s.charAt(i) === ' ') i++;
            var denG = readGroup(s, i);
            i = denG.next;
            nodes.push({
              type: 'frac',
              num: parseNodes(numG.content, depth + 1),
              den: parseNodes(denG.content, depth + 1)
            });
          } else if (cmd === '\\sqrt') {
            flush();
            var radG = readGroup(s, i);
            i = radG.next;
            nodes.push({
              type: 'sqrt',
              body: parseNodes(radG.content, depth + 1)
            });
          } else if (cmd === '\\text' || cmd === '\\mathrm') {
            flush();
            var txtG = readGroup(s, i);
            i = txtG.next;
            nodes.push({ type: 'text', value: txtG.content });
          } else if (cmd === '\\left' || cmd === '\\right') {
            // 跳过定界修饰词，保留紧随括号字符
          } else if (Object.prototype.hasOwnProperty.call(SYMBOL_MAP, cmd)) {
            buf += SYMBOL_MAP[cmd];
          } else {
            buf += cmd.slice(1);
          }
        } else {
          if (i + 1 < s.length) {
            buf += s.charAt(i + 1);
            i += 2;
          } else {
            i++;
          }
        }
      } else if (ch === '^' || ch === '_') {
        flush();
        var kind = ch === '^' ? 'sup' : 'sub';
        var grp = readGroup(s, i + 1);
        i = grp.next;
        nodes.push({ type: kind, body: parseNodes(grp.content, depth + 1) });
      } else if (ch === '{') {
        flush();
        var subG = readGroup(s, i);
        i = subG.next;
        nodes.push({ type: 'row', body: parseNodes(subG.content, depth + 1) });
      } else if (ch === '}') {
        throw new SyntaxError('BivviaKaTeX: unexpected closing brace');
      } else {
        buf += ch;
        i++;
      }
    }
    flush();
    return nodes;
  }

  function astToPlainText(nodes) {
    var out = '';
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.type === 'text') out += n.value;
      else if (n.type === 'frac') out += '(' + astToPlainText(n.num) + ')/(' + astToPlainText(n.den) + ')';
      else if (n.type === 'sqrt') out += '√(' + astToPlainText(n.body) + ')';
      else if (n.type === 'sup') out += '^' + astToPlainText(n.body);
      else if (n.type === 'sub') out += '_' + astToPlainText(n.body);
      else if (n.type === 'row') out += astToPlainText(n.body);
    }
    return out;
  }

  function toPlainText(tex) {
    return astToPlainText(parseNodes(tex, 0));
  }

  // 安全构造 DOM 节点，绝不使用 innerHTML
  function buildDomNodes(doc, nodes, basePx) {
    var frag = doc.createDocumentFragment();
    var subPx = Math.max(MIN_FONT_PX, Math.round(basePx * 0.78));
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.type === 'text') {
        var span = doc.createElement('span');
        span.textContent = n.value;
        frag.appendChild(span);
      } else if (n.type === 'row') {
        frag.appendChild(buildDomNodes(doc, n.body, basePx));
      } else if (n.type === 'sup' || n.type === 'sub') {
        var tag = doc.createElement(n.type);
        tag.style.fontSize = subPx + 'px';
        tag.style.lineHeight = '1';
        tag.appendChild(buildDomNodes(doc, n.body, subPx));
        frag.appendChild(tag);
      } else if (n.type === 'sqrt') {
        var wrap = doc.createElement('span');
        wrap.style.display = 'inline-flex';
        wrap.style.alignItems = 'baseline';
        var rad = doc.createElement('span');
        rad.textContent = '√';
        rad.style.marginRight = '1px';
        var body = doc.createElement('span');
        body.style.borderTop = '1.2px solid currentColor';
        body.style.padding = '0 2px';
        body.appendChild(buildDomNodes(doc, n.body, basePx));
        wrap.appendChild(rad);
        wrap.appendChild(body);
        frag.appendChild(wrap);
      } else if (n.type === 'frac') {
        var fWrap = doc.createElement('span');
        fWrap.style.display = 'inline-flex';
        fWrap.style.flexDirection = 'column';
        fWrap.style.alignItems = 'center';
        fWrap.style.verticalAlign = 'middle';
        fWrap.style.margin = '0 2px';
        fWrap.style.fontSize = subPx + 'px';
        var numEl = doc.createElement('span');
        numEl.style.padding = '0 3px';
        numEl.style.borderBottom = '1.2px solid currentColor';
        numEl.style.lineHeight = '1.15';
        numEl.appendChild(buildDomNodes(doc, n.num, subPx));
        var denEl = doc.createElement('span');
        denEl.style.padding = '0 3px';
        denEl.style.lineHeight = '1.15';
        denEl.appendChild(buildDomNodes(doc, n.den, subPx));
        fWrap.appendChild(numEl);
        fWrap.appendChild(denEl);
        frag.appendChild(fWrap);
      }
    }
    return frag;
  }

  function renderToElement(tex, container, opts) {
    var o = opts || {};
    var px = Math.max(MIN_FONT_PX, Number(o.fontPx) || 15);
    var doc = (container && container.ownerDocument) || document;
    var ast = parseNodes(tex, 0);
    while (container.firstChild) container.removeChild(container.firstChild);
    var root = doc.createElement('span');
    root.className = 'bivvia-katex-lite';
    root.style.display = 'inline-flex';
    root.style.alignItems = 'center';
    root.style.fontSize = px + 'px';
    root.style.color = o.color || '#0f172a';
    root.style.fontFamily = 'system-ui, -apple-system, sans-serif';
    root.appendChild(buildDomNodes(doc, ast, px));
    container.appendChild(root);
    return { fontPx: px, text: astToPlainText(ast), element: root };
  }

  // Canvas 2D 度量与绘制：支持分式上下叠排、根号顶横线、上下标偏移
  function measureAst(ctx, nodes, px) {
    var subPx = Math.max(MIN_FONT_PX, Math.round(px * 0.78));
    var w = 0;
    var h = px * 1.25;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.type === 'text') {
        ctx.font = '600 ' + px + 'px system-ui, sans-serif';
        w += ctx.measureText ? ctx.measureText(n.value).width : n.value.length * px * 0.62;
      } else if (n.type === 'row') {
        var rm = measureAst(ctx, n.body, px);
        w += rm.w;
        h = Math.max(h, rm.h);
      } else if (n.type === 'sup' || n.type === 'sub') {
        var sm = measureAst(ctx, n.body, subPx);
        w += sm.w + 1;
        h = Math.max(h, px * 1.45);
      } else if (n.type === 'sqrt') {
        var qm = measureAst(ctx, n.body, px);
        w += px * 0.75 + qm.w + 4;
        h = Math.max(h, qm.h + 4);
      } else if (n.type === 'frac') {
        var nm = measureAst(ctx, n.num, subPx);
        var dm = measureAst(ctx, n.den, subPx);
        w += Math.max(nm.w, dm.w) + 8;
        h = Math.max(h, nm.h + dm.h + 6);
      }
    }
    return { w: Math.ceil(w), h: Math.ceil(h) };
  }

  function drawAst(ctx, nodes, x, midY, px, color) {
    var subPx = Math.max(MIN_FONT_PX, Math.round(px * 0.78));
    var curX = x;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.type === 'text') {
        ctx.font = '600 ' + px + 'px system-ui, sans-serif';
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(n.value, curX, midY);
        curX += ctx.measureText ? ctx.measureText(n.value).width : n.value.length * px * 0.62;
      } else if (n.type === 'row') {
        curX = drawAst(ctx, n.body, curX, midY, px, color);
      } else if (n.type === 'sup') {
        curX = drawAst(ctx, n.body, curX, midY - px * 0.34, subPx, color) + 1;
      } else if (n.type === 'sub') {
        curX = drawAst(ctx, n.body, curX, midY + px * 0.32, subPx, color) + 1;
      } else if (n.type === 'sqrt') {
        var qm = measureAst(ctx, n.body, px);
        ctx.font = '700 ' + px + 'px system-ui, sans-serif';
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('√', curX, midY + 1);
        var bodyX = curX + px * 0.72;
        var topY = midY - qm.h / 2;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(bodyX - 1, topY);
        ctx.lineTo(bodyX + qm.w + 2, topY);
        ctx.stroke();
        drawAst(ctx, n.body, bodyX + 1, midY + 1, px, color);
        curX = bodyX + qm.w + 4;
      } else if (n.type === 'frac') {
        var nm = measureAst(ctx, n.num, subPx);
        var dm = measureAst(ctx, n.den, subPx);
        var fw = Math.max(nm.w, dm.w) + 6;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(curX + 1, midY);
        ctx.lineTo(curX + fw - 1, midY);
        ctx.stroke();
        drawAst(ctx, n.num, curX + (fw - nm.w) / 2, midY - nm.h / 2 - 2, subPx, color);
        drawAst(ctx, n.den, curX + (fw - dm.w) / 2, midY + dm.h / 2 + 2, subPx, color);
        curX += fw + 2;
      }
    }
    return curX;
  }

  function renderToCanvas(ctx, tex, x, y, opts) {
    var o = opts || {};
    var px = Math.max(MIN_FONT_PX, Number(o.fontPx) || 14);
    var color = o.color || '#0f172a';
    var ast = parseNodes(tex, 0);
    var box = measureAst(ctx, ast, px);
    var startX = o.align === 'center' ? x - box.w / 2 : (o.align === 'right' ? x - box.w : x);
    drawAst(ctx, ast, startX, y, px, color);
    return {
      x: Math.round(startX),
      y: Math.round(y - box.h / 2),
      w: box.w,
      h: box.h,
      fontPx: px,
      text: astToPlainText(ast)
    };
  }

  Object.defineProperty(g, 'BivviaKaTeX', {
    value: Object.freeze({
      version: '1.0.0',
      MIN_FONT_PX: MIN_FONT_PX,
      parse: function (tex) { return parseNodes(tex, 0); },
      toPlainText: toPlainText,
      renderToElement: renderToElement,
      renderToCanvas: renderToCanvas
    }),
    writable: false,
    configurable: false,
    enumerable: false
  });
})(globalThis);
`;
