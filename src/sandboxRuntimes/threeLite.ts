/**
 * `three-lite` 离线能力包：零依赖的确定性正交 / 等轴测投影小工具（不是 Three.js，避免涨包与网络依赖）。
 * 适用于立体图形线框、三视图、旋转成体等 Tier-2 画法；旋转角由调用方按 timeMs 解析给出，保证随机 Seek 一致。
 */
export const THREE_LITE_SOURCE = String.raw`(function (g) {
  'use strict';
  // 先绕 Y 轴再绕 X 轴旋转
  function rotate(p, rotY, rotX) {
    var cy = Math.cos(rotY), sy = Math.sin(rotY);
    var x1 = p[0] * cy + p[2] * sy;
    var z1 = -p[0] * sy + p[2] * cy;
    var cx = Math.cos(rotX), sx = Math.sin(rotX);
    var y2 = p[1] * cx - z1 * sx;
    var z2 = p[1] * sx + z1 * cx;
    return [x1, y2, z2];
  }
  // 正交投影到屏幕坐标（y 轴向下）
  function project(p, view) {
    var r = rotate(p, view.rotY || 0, view.rotX || 0);
    return { x: view.cx + r[0] * view.scale, y: view.cy - r[1] * view.scale, depth: r[2] };
  }
  // 长方体 12 条棱（以原点为中心）
  function boxEdges(w, h, d) {
    var hx = w / 2, hy = h / 2, hz = d / 2;
    var v = [
      [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
      [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]
    ];
    var idx = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
    var out = [];
    for (var i = 0; i < idx.length; i++) out.push([v[idx[i][0]], v[idx[i][1]]]);
    return out;
  }
  function wireBox(ctx, w, h, d, view, style) {
    var edges = boxEdges(w, h, d);
    ctx.strokeStyle = (style && style.color) || '#334155';
    ctx.lineWidth = (style && style.lineWidth) || 1.5;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < edges.length; i++) {
      var a = project(edges[i][0], view), b = project(edges[i][1], view);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      minX = Math.min(minX, a.x, b.x); maxX = Math.max(maxX, a.x, b.x);
      minY = Math.min(minY, a.y, b.y); maxY = Math.max(maxY, a.y, b.y);
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }
  Object.defineProperty(g, 'BivviaThree', {
    value: Object.freeze({ version: '1.0.0', rotate: rotate, project: project, boxEdges: boxEdges, wireBox: wireBox }),
    writable: false, configurable: false, enumerable: false
  });
})(globalThis);
`;
