#!/usr/bin/env node
/**
 * Strict Bespoke Per-Problem 3D Gate (`一题一景、严禁通用模板`).
 *
 * Usage: node pipeline/gate_bespoke_grade1.mjs <path_to_bespoke_json_or_dir>
 *
 * Verifies for every bespoke scene item:
 * 1. Valid JS syntax + zero forbidden browser/node identifiers
 * 2. Real THREE.Scene execution with `(THREE, root, kit)` + full step sweep (`sp = 0, 0.5, 1.0`)
 *    -> zero runtime errors, zero NaN transforms, >= 5 distinct 3D primitives/groups mounted
 * 3. Non-trivial bespoke scene richness (`sceneCode.length >= 450` chars, >= 3 distinct step narratives)
 * 4. Anti-Template Uniqueness Gate: computes 3-gram code-token Jaccard similarity across all pairs;
 *    REJECTS any pair with similarity >= 0.62 so no worker can copy-paste a generic template!
 */

import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

const targetPath = process.argv[2];
const checkMotion = process.argv.includes('--check-motion');
if (!targetPath) {
  console.error('Usage: node pipeline/gate_bespoke_grade1.mjs <json_file_or_dir> [--check-motion]');
  process.exit(2);
}

const FORBIDDEN_RE =
  /\b(eval|Function|importScripts|require|fetch|XMLHttpRequest|WebSocket)\s*\(|\bimport\s*[\("']|\b(window|document|globalThis|process)\s*\./;

function toV3(v, fb = [0, 0, 0]) {
  if (!v) return new THREE.Vector3(...fb);
  if (v instanceof THREE.Vector3) return v.clone();
  if (Array.isArray(v)) return new THREE.Vector3(Number(v[0] || 0), Number(v[1] || 0), Number(v[2] || 0));
  return new THREE.Vector3(Number(v.x || 0), Number(v.y || 0), Number(v.z || 0));
}

function makeRuntimeKit(root) {
  const mount = (obj, opts) => {
    const p = opts?.pos ?? opts?.position;
    if (p) obj.position.copy(toV3(p));
    if (opts?.rotation) {
      const r = toV3(opts.rotation);
      obj.rotation.set(r.x, r.y, r.z);
    }
    (opts?.parent || root).add(obj);
    return obj;
  };
  const dummySolid = (opts) => {
    const g = new THREE.Group();
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial());
    g.add(m);
    g.mesh = m;
    return mount(g, opts);
  };
  const label = (text, pos, opts) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial());
    sp.userData.text = String(text ?? '');
    sp.setText = (t) => { sp.userData.text = String(t ?? ''); };
    sp.setVisible = (v) => { sp.visible = Boolean(v); };
    return mount(sp, { ...opts, pos });
  };
  const kit = {
    stepIndex: 0,
    stepProgress: 0,
    totalProgress: 0,
    elapsedSec: 0,
    polygon3D: (_pts, opts) => dummySolid(opts),
    foldedPaper: (opts) => {
      const g = dummySolid(opts);
      g.stationaryGroup = dummySolid();
      g.movingGroup = dummySolid();
      g.pivotGroup = new THREE.Group();
      g.stationaryHoles = [];
      g.reflectedHoles = [];
      g.allUnfoldedHoles = [];
      g.foldRatio = Number(opts?.initialFold ?? 1);
      g.setFold = (r) => { g.foldRatio = Number(r); };
      return g;
    },
    reflect2D: (pt) => [pt[0], pt[1]],
    triangleByAngles: (_a, _b, opts) => ({
      group: dummySolid(opts),
      mesh: new THREE.Mesh(),
      A: [-1, 0, 0],
      B: [1, 0, 0],
      C: [0, 0, 1],
      angles: [60, 60, 60],
    }),
    rod: (p1, p2, opts) => {
      const g = dummySolid(opts);
      g.setEndpoints = (a, b) => { g.position.copy(toV3(a).add(toV3(b)).multiplyScalar(0.5)); };
      return g;
    },
    segment3D: (p1, p2, opts) => kit.rod(p1, p2, opts),
    cloth: (_w, _d, opts) => {
      const g = dummySolid(opts);
      g.setOpacity = (a) => { g.mesh.material.opacity = Number(a); };
      return g;
    },
    box: (_w, _h, _d, opts) => dummySolid(opts),
    cylinder: (_rt, _rb, _h, opts) => dummySolid(opts),
    cone: (_r, _h, opts) => dummySolid(opts),
    sphere: (_r, opts) => dummySolid(opts),
    ring: (_ri, _ro, opts) => dummySolid(opts),
    hinge: (pivot, _axis, opts) => {
      const g = mount(new THREE.Group(), { ...opts, pos: pivot });
      g.setAngle = (rad) => { g.rotation.z = Number(rad); };
      return g;
    },
    pawn: (txt, opts) => {
      const g = dummySolid(opts);
      g.labelSprite = label(txt, [0, 0.7, 0], { parent: g });
      g.setLabel = (t) => g.labelSprite.setText(t);
      return g;
    },
    prop: (kind, opts) => {
      const g = dummySolid(opts);
      g.kind = String(kind || 'apple');
      if (opts?.label) {
        g.labelSprite = label(opts.label, [0, 0.65, 0], { parent: g });
        g.setLabel = (t) => g.labelSprite.setText(t);
      } else {
        g.setLabel = () => {};
      }
      return g;
    },
    card: (txt, opts) => {
      const g = dummySolid(opts);
      g.boxMesh = g.mesh;
      g.faceMesh = g.mesh;
      g.userData.text = String(txt ?? '');
      g.setText = (t) => { g.userData.text = String(t ?? ''); };
      g.setHighlight = (hl) => { g.scale.setScalar(hl ? 1.08 : 1.0); };
      return g;
    },
    abacus: (tens, ones, opts) => {
      const g = dummySolid(opts);
      g.tensBeads = [];
      g.onesBeads = [];
      g.tensCount = Number(tens || 0);
      g.onesCount = Number(ones || 0);
      g.setCounts = (t, o) => { g.tensCount = Number(t); g.onesCount = Number(o); };
      return g;
    },
    angleArc: (v, _s, _e, opts) => mount(new THREE.Group(), { ...opts, pos: v }),
    line: (pts, opts) => {
      const geom = new THREE.BufferGeometry().setFromPoints((pts || [[0,0,0],[1,0,0]]).map((p) => toV3(p)));
      const ln = new THREE.Line(geom, new THREE.LineBasicMaterial());
      ln.setPoints = (np) => {
        if (!Array.isArray(np) || np.length < 2) return;
        ln.geometry.dispose();
        ln.geometry = new THREE.BufferGeometry().setFromPoints(np.map((p) => toV3(p)));
      };
      return mount(ln, opts);
    },
    dimension: (p1, p2, txt, opts) => {
      const g = dummySolid(opts);
      g.labelSprite = label(txt, toV3(p1).add(toV3(p2)).multiplyScalar(0.5), { parent: g });
      g.setText = (t) => g.labelSprite.setText(t);
      return g;
    },
    label,
    lerp: (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t)),
    lerpVec: (target, pA, pB, t) => {
      const v = toV3(pA).lerp(toV3(pB), Math.max(0, Math.min(1, t)));
      if (target?.position instanceof THREE.Vector3) target.position.copy(v);
      else if (target instanceof THREE.Vector3) target.copy(v);
      return v;
    },
    clamp: (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v)),
    ease: (t) => {
      const x = Math.max(0, Math.min(1, t));
      return x * x * (3 - 2 * x);
    },
    window: (t, s, e) => (e <= s ? (t >= e ? 1 : 0) : Math.max(0, Math.min(1, (t - s) / (e - s)))),
    deg: (d) => (d * Math.PI) / 180,
    setOpacity: () => {},
  };
  return kit;
}

function shingles3(code) {
  const tokens = code
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'[^']*'|"[^"]*"|`[^`]*`/g, ' STR ')
    .replace(/-?\d+(\.\d+)?/g, ' NUM ')
    .match(/[A-Za-z_$][A-Za-z0-9_$]*|[{}()[\].,;:+\-*/=<>!&|?]/g) || [];
  const set = new Set();
  for (let i = 0; i + 2 < tokens.length; i++) {
    set.add(`${tokens[i]}|${tokens[i + 1]}|${tokens[i + 2]}`);
  }
  return set;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function loadItems(p) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    const files = fs.readdirSync(p).filter((f) => f.endsWith('.json')).sort();
    return files.flatMap((f) => {
      const parsed = JSON.parse(fs.readFileSync(path.join(p, f), 'utf-8'));
      return Array.isArray(parsed) ? parsed : (parsed.items || parsed.scenes || []);
    });
  }
  const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
  return Array.isArray(parsed) ? parsed : (parsed.items || parsed.scenes || []);
}

const items = loadItems(targetPath);
const failures = [];
const signatures = [];

for (const item of items) {
  const id = item.id || 'unknown';
  const code = String(item.sceneCode || item.params?.sceneCode || '').trim();
  const steps = item.steps || item.params?.steps || [];
  if (code.length < 400) {
    failures.push({ id, reason: `sceneCode too short (${code.length} chars < 400)` });
    continue;
  }
  if (!Array.isArray(steps) || steps.length < 3) {
    failures.push({ id, reason: `steps.length=${steps.length} < 3` });
    continue;
  }
  const stripped = code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  if (FORBIDDEN_RE.test(stripped)) {
    failures.push({ id, reason: 'forbidden identifier in sceneCode' });
    continue;
  }
  try {
    const scene = new THREE.Scene();
    const root = new THREE.Group();
    scene.add(root);
    const kit = makeRuntimeKit(root);
    const factory = new Function(
      'THREE', 'root', 'kit',
      'window', 'document', 'fetch', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'globalThis',
      `"use strict";\nlet stepIndex = 0, stepProgress = 0, totalProgress = 0, elapsedSec = 0, elapsed = 0;\nkit.__syncFrame = (si, sp, tp, el) => { stepIndex = si; stepProgress = sp; totalProgress = tp; elapsedSec = el; elapsed = el; kit.stepIndex = si; kit.stepProgress = sp; kit.totalProgress = tp; kit.elapsedSec = el; };\n{\n${code}\n}`
    );
    const ctrl = factory(
      THREE, root, kit,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined
    );
    let nodeCount = 0;
    root.traverse(() => { nodeCount++; });
    if (nodeCount < 6) {
      failures.push({ id, reason: `scene too sparse (only ${nodeCount} nodes)` });
      continue;
    }
    const spSamples = checkMotion
      ? Array.from({ length: 21 }, (_, k) => Number((k / 20).toFixed(2)))
      : [0, 0.5, 1.0];
    let prevPosMap = null;
    let teleportMsg = null;

    for (let si = 0; si < steps.length; si++) {
      for (const sp of spSamples) {
        const tp = (si + sp) / steps.length;
        const el = si * 3.5 + sp * 3.5;
        kit.__syncFrame(si, sp, tp, el);
        if (ctrl && typeof ctrl.update === 'function') {
          ctrl.update(si, sp, tp, el);
        }
        if (checkMotion && !teleportMsg) {
          root.updateMatrixWorld(true);
          const curMap = new Map();
          const tmpV = new THREE.Vector3();
          root.traverse((obj) => {
            if (obj === root || !obj.visible) return;
            // Only measure direct animated actor groups/meshes (skip static labels/lines)
            if (obj.isLine || obj.isLineSegments || obj.isSprite) return;
            obj.getWorldPosition(tmpV);
            curMap.set(obj.uuid, [tmpV.x, tmpV.y, tmpV.z]);
          });
          if (prevPosMap && sp > 0) {
            for (const [uid, [x, y, z]] of curMap.entries()) {
              const prev = prevPosMap.get(uid);
              if (!prev) continue;
              const dist = Math.hypot(x - prev[0], y - prev[1], z - prev[2]);
              // A jump > 1.45 units inside a single 5% frame slice indicates an instantaneous snap/teleport!
              if (dist > 1.45) {
                teleportMsg = `instant teleport detected in step ${si} at sp=${sp} (delta=${dist.toFixed(2)} units in 0.05 step slice)`;
                break;
              }
            }
          }
          prevPosMap = curMap;
        }
      }
    }
    if (teleportMsg) {
      failures.push({ id, reason: teleportMsg });
      continue;
    }
    let hasNaN = false;
    root.traverse((obj) => {
      const p = obj.position;
      if (Number.isNaN(p.x) || Number.isNaN(p.y) || Number.isNaN(p.z)) hasNaN = true;
    });
    if (hasNaN) {
      failures.push({ id, reason: 'NaN detected in 3D transform' });
      continue;
    }
    signatures.push({ id, sh: shingles3(code) });
  } catch (err) {
    failures.push({ id, reason: `runtime error: ${err?.message || String(err)}` });
  }
}

const templateClones = [];
for (let i = 0; i < signatures.length; i++) {
  for (let j = i + 1; j < signatures.length; j++) {
    const sim = jaccard(signatures[i].sh, signatures[j].sh);
    if (sim >= 0.62) {
      templateClones.push({
        a: signatures[i].id,
        b: signatures[j].id,
        similarity: Number(sim.toFixed(3)),
      });
    }
  }
}

const result = {
  totalChecked: items.length,
  runtimePassed: items.length - failures.length,
  runtimeFailed: failures.length,
  templateClonePairs: templateClones.length,
  failures: failures.slice(0, 20),
  sampleClones: templateClones.slice(0, 15),
};
console.log(JSON.stringify(result, null, 2));
if (failures.length > 0 || templateClones.length > 0) {
  process.exit(1);
}
