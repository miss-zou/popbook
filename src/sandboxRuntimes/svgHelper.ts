/**
 * `svg-helper` 离线能力包：安全的 SVG 元素构造（拒绝 on* 事件属性与外部 href）。
 */
export const SVG_HELPER_SOURCE = String.raw`(function (g) {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  // 事件属性与外部引用一律丢弃（CSP 下也无法加载，这里提前拦截）
  function isSafeAttr(name, value) {
    var n = String(name).toLowerCase();
    if (n.indexOf('on') === 0) return false;
    if (n === 'href' || n === 'xlink:href' || n === 'src') return false;
    if (/url\(\s*['"]?\s*(https?:|\/\/)/i.test(String(value))) return false;
    return true;
  }
  function el(tag, attrs, parent) {
    var doc = (parent && parent.ownerDocument) || document;
    var node = doc.createElementNS(NS, tag);
    var a = attrs || {};
    for (var k in a) {
      if (Object.prototype.hasOwnProperty.call(a, k) && isSafeAttr(k, a[k])) node.setAttribute(k, String(a[k]));
    }
    if (parent) parent.appendChild(node);
    return node;
  }
  function svg(parent, width, height) {
    return el('svg', { viewBox: '0 0 ' + width + ' ' + height, width: width, height: height, role: 'img' }, parent);
  }
  function line(parent, x1, y1, x2, y2, attrs) {
    var a = attrs || {};
    a.x1 = x1; a.y1 = y1; a.x2 = x2; a.y2 = y2;
    if (a.stroke == null) a.stroke = '#0f172a';
    return el('line', a, parent);
  }
  function circle(parent, cx, cy, r, attrs) {
    var a = attrs || {};
    a.cx = cx; a.cy = cy; a.r = r;
    return el('circle', a, parent);
  }
  function rect(parent, x, y, w, h, attrs) {
    var a = attrs || {};
    a.x = x; a.y = y; a.width = w; a.height = h;
    return el('rect', a, parent);
  }
  function text(parent, x, y, content, attrs) {
    var a = attrs || {};
    a.x = x; a.y = y;
    var fs = Number(a['font-size']);
    if (!(fs >= 12)) a['font-size'] = 12;
    var node = el('text', a, parent);
    node.textContent = String(content);
    return node;
  }
  // 带箭头的线段：箭头用两条短线绘制，不依赖 marker / defs
  function arrow(parent, x1, y1, x2, y2, attrs) {
    var grp = el('g', {}, parent);
    line(grp, x1, y1, x2, y2, attrs);
    var ang = Math.atan2(y2 - y1, x2 - x1);
    var len = 8;
    line(grp, x2, y2, x2 - len * Math.cos(ang - 0.45), y2 - len * Math.sin(ang - 0.45), attrs);
    line(grp, x2, y2, x2 - len * Math.cos(ang + 0.45), y2 - len * Math.sin(ang + 0.45), attrs);
    return grp;
  }
  Object.defineProperty(g, 'BivviaSVG', {
    value: Object.freeze({
      version: '1.0.0', el: el, svg: svg, line: line, circle: circle, rect: rect, text: text,
      arrow: arrow, isSafeAttr: isSafeAttr
    }),
    writable: false, configurable: false, enumerable: false
  });
})(globalThis);
`;
