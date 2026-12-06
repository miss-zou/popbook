/**
 * `ir-core` 离线能力包：确定性数学 / 缓动 / 种子随机 / 简易栈式布局 / AABB 工具。
 * 纯函数、无时钟、无网络；由宿主 Bootstrap 在场景脚本之前内联注入，暴露只读全局 `BivviaIR`。
 * 源码为 ES5 且保留换行（含 `//` 注释），用于验证 L-011 防护。
 */
export const IR_CORE_SOURCE = String.raw`(function (g) {
  'use strict';
  // 夹紧与插值：全部为纯函数，任意 timeMs 可重建
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function prog(t, start, end) { return end <= start ? (t >= end ? 1 : 0) : clamp((t - start) / (end - start), 0, 1); }
  function easeOutCubic(x) { var u = 1 - clamp(x, 0, 1); return 1 - u * u * u; }
  function easeInOutCubic(x) {
    var t = clamp(x, 0, 1);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }
  // FNV-1a 32 位字符串哈希：把任意 key 映射为种子
  function hashSeed(str) {
    var h = 2166136261;
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = (h * 16777619) >>> 0;
    }
    return h >>> 0;
  }
  // mulberry32：宿主下发固定种子，保证 Seek 后随机序列一致
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // 纵向栈式布局：items = [{ id, w, h }]，返回带 x / y 的矩形
  function stackLayout(items, opts) {
    var o = opts || {};
    var gap = o.gap == null ? 8 : o.gap;
    var x0 = o.x == null ? 0 : o.x;
    var y = o.y == null ? 0 : o.y;
    var width = o.width == null ? 0 : o.width;
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var x = o.align === 'center' && width ? x0 + (width - it.w) / 2 : x0;
      out.push({ id: it.id, x: x, y: y, w: it.w, h: it.h });
      y += it.h + gap;
    }
    return out;
  }
  // 自适应字号估算（CJK 约 1.02em，ASCII 约 0.6em），永不低于 minPx
  function fitFontPx(text, maxWidth, maxPx, minPx) {
    var s = String(text);
    var em = 0;
    for (var i = 0; i < s.length; i++) { em += s.charCodeAt(i) > 0x2e80 ? 1.02 : 0.6; }
    if (em === 0) return maxPx;
    return clamp(Math.floor(maxWidth / em), minPx == null ? 12 : minPx, maxPx);
  }
  function aabbOverlap(a, b, tol) {
    var t = tol == null ? 1.5 : tol;
    return Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > t &&
      Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > t;
  }
  Object.defineProperty(g, 'BivviaIR', {
    value: Object.freeze({
      version: '1.0.0', clamp: clamp, lerp: lerp, prog: prog, easeOutCubic: easeOutCubic,
      easeInOutCubic: easeInOutCubic, hashSeed: hashSeed, rng: rng, stackLayout: stackLayout,
      fitFontPx: fitFontPx, aabbOverlap: aabbOverlap
    }),
    writable: false, configurable: false, enumerable: false
  });
})(globalThis);
`;
