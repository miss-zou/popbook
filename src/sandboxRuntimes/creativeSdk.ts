/**
 * `creative-sdk` 离线能力包（Tier-2 轻量接口）：Canvas 挂载、最小字号标签、竖屏三区安全矩形、AABB 碰撞自检。
 * 完整 40 图元 Tier-1 渲染由宿主可信代码 `DeclarativeSceneRenderer` 承担，不进入 iframe。
 * 依赖 `ir-core`（`BivviaIR`）。
 */
export const CREATIVE_SDK_SOURCE = String.raw`(function (g) {
  'use strict';
  var IR = g.BivviaIR;
  var MIN_FONT_PX = 12;
  // 在容器内创建高清 Canvas，返回 2D 上下文与逻辑尺寸
  function mountCanvas(container, width, height, dpr) {
    var doc = container.ownerDocument || document;
    var canvas = doc.createElement('canvas');
    var ratio = dpr || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    canvas.style.display = 'block';
    container.appendChild(canvas);
    var ctx = canvas.getContext('2d');
    if (ctx && ctx.setTransform) ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { canvas: canvas, ctx: ctx, width: width, height: height };
  }
  // 画标签：字号被强制不低于 12px，返回实际包围盒用于自检
  function drawLabel(ctx, text, x, y, opts) {
    var o = opts || {};
    var px = Math.max(MIN_FONT_PX, o.fontPx || 14);
    ctx.font = (o.weight || 600) + ' ' + px + 'px system-ui, sans-serif';
    ctx.fillStyle = o.color || '#0f172a';
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
    var w = ctx.measureText ? ctx.measureText(text).width : px * String(text).length;
    var left = ctx.textAlign === 'center' ? x - w / 2 : (ctx.textAlign === 'right' ? x - w : x);
    return { x: left, y: y - px / 2, w: w, h: px, fontPx: px, text: String(text) };
  }
  // 竖屏三区安全矩形：A 条件胶囊 / B 主图 / C 算式
  function safeZones(width, height) {
    var pad = 8;
    var zoneA = { x: pad, y: pad, w: width - 2 * pad, h: 56 };
    var zoneC = { x: pad, y: height - pad - 96, w: width - 2 * pad, h: 96 };
    var by = zoneA.y + zoneA.h + 10;
    var zoneB = { x: pad, y: by, w: width - 2 * pad, h: zoneC.y - 10 - by };
    return { zoneA: zoneA, zoneB: zoneB, zoneC: zoneC };
  }
  // 两两 AABB 碰撞检测，供场景自检
  function findCollisions(boxes, tol) {
    var out = [];
    for (var i = 0; i < boxes.length; i++) {
      for (var j = i + 1; j < boxes.length; j++) {
        if (IR.aabbOverlap(boxes[i], boxes[j], tol)) out.push([boxes[i].id, boxes[j].id]);
      }
    }
    return out;
  }
  Object.defineProperty(g, 'BivviaSDK', {
    value: Object.freeze({
      version: '1.0.0', MIN_FONT_PX: MIN_FONT_PX, mountCanvas: mountCanvas, drawLabel: drawLabel,
      safeZones: safeZones, findCollisions: findCollisions
    }),
    writable: false, configurable: false, enumerable: false
  });
})(globalThis);
`;
