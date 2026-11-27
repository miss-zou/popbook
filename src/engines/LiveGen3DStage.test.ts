import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  compileAndMountLiveScene,
  createPopbook3DToolkit,
  disposeSceneRoot,
  validateSceneCodeSafety,
} from './LiveGen3DStage';
import { SELF_MODEL_LIVE3D_SHOWCASE_ITEMS } from '../data/selfModelLive3dShowcase';

describe('Popbook3DToolkit & LiveGen3DStage Sandbox Compiler', () => {
  it('models exact triangles by Law of Sines (triangleByAngles) with centered centroid and crisp edges', () => {
    const root = new THREE.Group();
    const kit = createPopbook3DToolkit(root);

    const tri = kit.triangleByAngles(60, 90, { baseLen: 2.0, color: '#60a5fa' });
    expect(tri.angles).toEqual([60, 90, 30]);
    expect(root.children).toContain(tri.group);
    expect(tri.mesh).toBeInstanceOf(THREE.Mesh);

    // Centroid (A + B + C) / 3 must be at (0, 0, 0)
    const cx = (tri.A[0] + tri.B[0] + tri.C[0]) / 3;
    const cy = (tri.A[1] + tri.B[1] + tri.C[1]) / 3;
    const cz = (tri.A[2] + tri.B[2] + tri.C[2]) / 3;
    expect(Math.abs(cx)).toBeLessThan(1e-4);
    expect(Math.abs(cy)).toBeLessThan(1e-4);
    expect(Math.abs(cz)).toBeLessThan(1e-4);

    // Verify exact Law of Sines side lengths: c = AB = 2.0, C = 30° => hypotenuse BC = c * sin(60°)/sin(30°) = 2*sqrt(3), AC = c * sin(90°)/sin(30°) = 4.0
    const vA = new THREE.Vector3(...tri.A);
    const vB = new THREE.Vector3(...tri.B);
    const vC = new THREE.Vector3(...tri.C);
    expect(vA.distanceTo(vB)).toBeCloseTo(2.0, 3);
    expect(vA.distanceTo(vC)).toBeCloseTo(4.0, 3);
    expect(vB.distanceTo(vC)).toBeCloseTo(2 * Math.sqrt(3), 3);

    // Verify interior angle at B is 90° (BA · BC == 0)
    const ba = vA.clone().sub(vB);
    const bc = vC.clone().sub(vB);
    expect(Math.abs(ba.dot(bc))).toBeLessThan(1e-3);
  });

  it('builds all 3D primitives, spatial annotations, and animation helpers cleanly', () => {
    const root = new THREE.Group();
    const kit = createPopbook3DToolkit(root);

    const poly = kit.polygon3D(
      [
        [-1, -1],
        [1, -1],
        [1, 0.4],
        [0.4, 1],
        [-1, 1],
      ],
      { depth: 0.1, color: '#34d399' }
    );
    expect(poly.mesh).toBeInstanceOf(THREE.Mesh);

    const h = kit.hinge([-1.5, 0.08, 0]);
    const stick = kit.rod(1.8, { color: '#ef4444', parent: h });
    expect(h.children).toContain(stick);

    const seg = kit.segment3D([0, 0, 0], [1, 1, 0], { color: '#f59e0b' });
    seg.setEndpoints([0, 0, 0], [0, 2, 0]);
    expect(seg.scale.y).toBeCloseTo(2.0, 4);

    const redCloth = kit.cloth(1.6, 1.2, { color: '#ef4444', opacity: 0.9, arch: 0.14 });
    redCloth.setOpacity(0.35);
    expect((redCloth.mesh.material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(0.35, 3);

    const waterBox = kit.box(1, 0.8, 1, { water: true, bottomAtZero: true });
    const glassCyl = kit.cylinder(0.5, 0.5, 1.2, { glass: true });
    const coneObj = kit.cone(0.5, 1.2, { color: '#8b5cf6' });
    const sphObj = kit.sphere(0.3, { color: '#ec4899' });
    const ringObj = kit.ring(0.3, 0.7, 0.08, { color: '#14b8a6' });
    const pawnCar = kit.pawn('小汽车', { kind: 'car', color: '#2563eb', pos: [-1, 0, 0] });
    pawnCar.setLabel('快车A');

    expect(waterBox.mesh).toBeInstanceOf(THREE.Mesh);
    expect(glassCyl.mesh).toBeInstanceOf(THREE.Mesh);
    expect(coneObj.mesh).toBeInstanceOf(THREE.Mesh);
    expect(sphObj.mesh).toBeInstanceOf(THREE.Mesh);
    expect(ringObj.mesh).toBeInstanceOf(THREE.Mesh);

    const rightArc = kit.angleArc([0, 0, 0], 0, kit.deg(90), {
      label: '90°',
      isRightAngle: true,
    });
    const acuteArc = kit.angleArc([0, 0, 0], [1, 0, 0], [0.5, 0, -0.866], {
      label: '60°',
    });
    const auxLine = kit.line(
      [
        [-1, 0.1, 0],
        [1, 0.1, 0],
      ],
      { dashed: true }
    );
    const dim = kit.dimension([-1, 0, 0.8], [1, 0, 0.8], '6 cm');
    dim.setText('底边 6 cm');

    const lbl = kit.label('测试标签', [0, 1, 0]);
    expect(lbl.renderOrder).toBe(999);
    expect(lbl.scale.y).toBeCloseTo(0.34, 4);
    expect((lbl.material as THREE.SpriteMaterial).depthTest).toBe(false);
    lbl.setVisible(false);
    expect(lbl.visible).toBe(false);
    lbl.setText('更新后标签');

    expect(rightArc).toBeInstanceOf(THREE.Group);
    expect(acuteArc).toBeInstanceOf(THREE.Group);
    expect(auxLine).toBeInstanceOf(THREE.Line);

    // Math helpers
    expect(kit.clamp(1.5, 0, 1)).toBe(1);
    expect(kit.lerp(10, 20, 0.5)).toBe(15);
    expect(kit.ease(0)).toBe(0);
    expect(kit.ease(1)).toBe(1);
    expect(kit.window(0.5, 0.25, 0.75)).toBeCloseTo(0.5, 2);
    kit.lerpVec(pawnCar, [-1, 0, 0], [1, 0, 0], 0.75);
    expect(pawnCar.position.x).toBeCloseTo(0.5, 4);

    disposeSceneRoot(root);
    expect(root.children.length).toBe(0);
  });

  it('compiles valid sceneCode, drives step updates, and blocks forbidden identifiers or syntax errors', () => {
    expect(validateSceneCodeSafety('window.location.href = "x";')).toContain('window');
    expect(validateSceneCodeSafety('fetch("https://evil.com")')).toContain('fetch');
    expect(validateSceneCodeSafety('const x = eval("1+1");')).toContain('eval');

    const root = new THREE.Group();
    const validSceneCode = `
      const tri = kit.triangleByAngles(60, 80, { baseLen: 1.8, color: '#60a5fa' });
      const cloth = kit.cloth(1.5, 1.2, { color: '#ef4444', pos: [0.3, 0.12, 0] });
      const lbl = kit.label('60°', [0, 0.6, 0]);
      return {
        update(stepIndex, stepProgress) {
          if (stepIndex === 0) {
            cloth.setOpacity(0.9);
            lbl.setVisible(true);
          } else {
            const w = kit.window(stepProgress, 0.1, 0.9);
            kit.lerpVec(cloth, [0.3, 0.12, 0], [1.6, 0.8, -0.5], w);
            cloth.setOpacity(kit.lerp(0.9, 0, w));
            lbl.setVisible(false);
          }
        }
      };
    `;

    const mounted = compileAndMountLiveScene(root, validSceneCode);
    expect(mounted.error).toBeNull();
    expect(mounted.controller).not.toBeNull();
    expect(root.children.length).toBe(3);

    mounted.controller!.update!(0, 0.5, 0.25, 1.0);
    mounted.controller!.update!(1, 1.0, 1.0, 2.5);

    const blocked = compileAndMountLiveScene(root, 'document.body.innerHTML = "";');
    expect(blocked.controller).toBeNull();
    expect(blocked.error).toContain('document');

    const badSyntax = compileAndMountLiveScene(root, 'const broken = { ;');
    expect(badSyntax.controller).toBeNull();
    expect(badSyntax.error).toBeTruthy();
  });

  it('punches true 3D penetration holes in polygon3D and reflects 2D points across arbitrary axes', () => {
    const root = new THREE.Group();
    const kit = createPopbook3DToolkit(root);

    // 1) Exact 2D reflection across vertical, horizontal, and 45° diagonal lines
    expect(kit.reflect2D([-0.35, 0.2], [0, -1], [0, 1])).toEqual([0.35, 0.2]);
    expect(kit.reflect2D([0.4, -0.25], [-1, 0], [1, 0])).toEqual([0.4, 0.25]);
    const diagMirror = kit.reflect2D([-0.25, 0.15], [-0.8, -0.8], [0.8, 0.8]);
    expect(diagMirror[0]).toBeCloseTo(0.15, 5);
    expect(diagMirror[1]).toBeCloseTo(-0.25, 5);

    // 2) True penetration holes (circular & polygon) carve interior hole walls in ExtrudeGeometry
    const solidSlab = kit.polygon3D(
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      { depth: 0.04 }
    );
    const perforatedSlab = kit.polygon3D(
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      {
        depth: 0.04,
        holes: [
          [-0.4, -0.3, 0.1],
          { x: 0.35, z: -0.3, r: 0.09 },
          [
            [-0.15, 0.2],
            [0.15, 0.2],
            [0, 0.55],
          ],
        ],
      }
    );
    const solidVerts = solidSlab.mesh.geometry.attributes.position.count;
    const perfVerts = perforatedSlab.mesh.geometry.attributes.position.count;
    expect(perfVerts).toBeGreaterThan(solidVerts + 40);
  });

  it('models vertical-fold 3 diagonal holes unfolding into symmetric V-shape 6 holes and lifts strictly into +Y', () => {
    const root = new THREE.Group();
    const kit = createPopbook3DToolkit(root);

    // Textbook Fig (2): rectangle folded right-to-left along vertical midline (x = 0),
    // 3 diagonal holes from top-left open edge -> middle -> bottom-right crease edge
    const paper2 = kit.foldedPaper({
      width: 1.6,
      depth: 1.3,
      crease: [
        [0, -0.65],
        [0, 0.65],
      ],
      stationaryPoint: [-0.4, 0],
      holes: [
        [-0.66, -0.45, 0.062],
        [-0.38, -0.08, 0.062],
        [-0.12, 0.44, 0.062],
      ],
    });

    expect(paper2.stationaryHoles).toHaveLength(3);
    expect(paper2.reflectedHoles).toHaveLength(3);
    expect(paper2.allUnfoldedHoles).toHaveLength(6);

    // Mirrored holes must be at (+0.66, -0.45), (+0.38, -0.08), (+0.12, 0.44) -> Top-wide, bottom-narrow V-shape!
    expect(paper2.reflectedHoles[0].x).toBeCloseTo(0.66, 4);
    expect(paper2.reflectedHoles[0].z).toBeCloseTo(-0.45, 4);
    expect(paper2.reflectedHoles[1].x).toBeCloseTo(0.38, 4);
    expect(paper2.reflectedHoles[1].z).toBeCloseTo(-0.08, 4);
    expect(paper2.reflectedHoles[2].x).toBeCloseTo(0.12, 4);
    expect(paper2.reflectedHoles[2].z).toBeCloseTo(0.44, 4);

    const topSpan = paper2.reflectedHoles[0].x - paper2.stationaryHoles[0].x;
    const midSpan = paper2.reflectedHoles[1].x - paper2.stationaryHoles[1].x;
    const botSpan = paper2.reflectedHoles[2].x - paper2.stationaryHoles[2].x;
    expect(topSpan).toBeGreaterThan(midSpan);
    expect(midSpan).toBeGreaterThan(botSpan);

    // At 90° mid-unfold (foldRatio = 0.5), moving flap must arch strictly above desk (+Y), NEVER into -Y!
    paper2.setFold(0.5);
    paper2.updateMatrixWorld(true);
    const box90 = new THREE.Box3().setFromObject(paper2.movingGroup);
    expect(box90.min.y).toBeGreaterThanOrEqual(-1e-3);
    expect(box90.max.y).toBeGreaterThan(0.75);

    // At 0° fully unfolded (foldRatio = 0), full rectangle spans [-0.8, 0.8] flat on desk
    paper2.setFold(0);
    paper2.updateMatrixWorld(true);
    const box0 = new THREE.Box3().setFromObject(paper2);
    expect(box0.min.x).toBeCloseTo(-0.8, 3);
    expect(box0.max.x).toBeCloseTo(0.8, 3);
    expect(box0.min.y).toBeGreaterThanOrEqual(-1e-3);
  });

  it('models 45° diagonal square fold with 1 hole unfolding into 2 diagonal-symmetric holes and +Y lift', () => {
    const root = new THREE.Group();
    const kit = createPopbook3DToolkit(root);

    // Textbook Fig (1): square folded along top-left [-0.65,-0.65] to bottom-right [0.65,0.65] diagonal
    // onto lower-left right triangle, punched with 1 hole
    const paper1 = kit.foldedPaper({
      width: 1.3,
      depth: 1.3,
      crease: [
        [-0.65, -0.65],
        [0.65, 0.65],
      ],
      stationaryPoint: [-0.35, 0.35],
      holes: [[-0.24, 0.14, 0.068]],
      cutouts: [
        [
          [-0.08, -0.08],
          [0.08, 0.08],
          [-0.12, 0.12],
        ],
      ],
    });

    expect(paper1.stationaryPoly).toHaveLength(3);
    expect(paper1.movingPoly).toHaveLength(3);
    expect(paper1.stationaryHoles).toHaveLength(1);
    expect(paper1.reflectedHoles).toHaveLength(1);

    // Reflection of (-0.24, 0.14) across x = z diagonal is (+0.14, -0.24)
    expect(paper1.reflectedHoles[0].x).toBeCloseTo(0.14, 4);
    expect(paper1.reflectedHoles[0].z).toBeCloseTo(-0.24, 4);

    // Folded state (foldRatio = 1): moving triangle sits cleanly above stationary triangle (no Z-fighting)
    paper1.setFold(1);
    paper1.updateMatrixWorld(true);
    const statBox = new THREE.Box3().setFromObject(paper1.stationaryGroup, true);
    const movBoxFolded = new THREE.Box3().setFromObject(paper1.movingGroup, true);
    expect(movBoxFolded.min.y).toBeGreaterThan(statBox.max.y + 0.003);

    // Mid-fold (foldRatio = 0.5): actual triangle vertices lift into +Y air space, NEVER underground (-Y)
    paper1.setFold(0.5);
    paper1.updateMatrixWorld(true);
    const movBoxMid = new THREE.Box3().setFromObject(paper1.movingGroup, true);
    expect(movBoxMid.min.y).toBeGreaterThanOrEqual(-1e-3);
    expect(movBoxMid.max.y).toBeGreaterThan(0.6);
  });

  it('prevents ReferenceError when update() omits elapsedSec/totalProgress and shadows window without false-positives', () => {
    const root = new THREE.Group();
    const trickySceneCode = `
      // Destructuring kit.window or naming local variable must NOT be false-flagged!
      const { window: winHelper } = kit;
      const { window } = kit;
      if (typeof document !== 'undefined' || typeof globalThis !== 'undefined' || typeof fetch !== 'undefined') {
        throw new Error('Browser globals were not shadowed!');
      }
      const spheres = [kit.sphere(0.15, { pos: [-0.5, 0.2, 0] }), kit.sphere(0.15, { pos: [0.5, 0.2, 0] })];
      return {
        // Deliberately omit totalProgress and elapsedSec from formal parameters (real production bug repro!)
        update(stepIndex, stepProgress) {
          const w = window(stepProgress, 0.1, 0.9) * 0.5 + winHelper(totalProgress, 0, 1) * 0.5;
          spheres.forEach((sp, idx) => {
            sp.position.y = 0.2 + elapsedSec * 0.1 + idx * 0.05 + w * 0.1;
          });
        }
      };
    `;

    expect(validateSceneCodeSafety(trickySceneCode)).toBeNull();
    const mounted = compileAndMountLiveScene(root, trickySceneCode);
    expect(mounted.error).toBeNull();
    expect(mounted.controller).not.toBeNull();

    // Invoking update(0, 0.5, 0.25, 4.0) syncs closure elapsedSec = 4.0 & totalProgress = 0.25 cleanly!
    expect(() => mounted.controller!.update!(0, 0.5, 0.25, 4.0)).not.toThrow();
    const firstSphere = root.children[0] as THREE.Object3D;
    expect(firstSphere.position.y).toBeGreaterThan(0.55);
  });

  it('compiles and sweeps all 3 Flagship Carbon Showcase LIVE_GEN_3D scenes across every step with zero errors', () => {
    expect(SELF_MODEL_LIVE3D_SHOWCASE_ITEMS).toHaveLength(3);

    for (const item of SELF_MODEL_LIVE3D_SHOWCASE_ITEMS) {
      expect(item.engineType).toBe('LIVE_GEN_3D');
      expect(item.liveGen3D).toBeDefined();
      const params = item.liveGen3D!;

      expect(validateSceneCodeSafety(params.sceneCode)).toBeNull();

      const root = new THREE.Group();
      const mounted = compileAndMountLiveScene(root, params.sceneCode);
      expect(mounted.error).toBeNull();
      expect(mounted.controller).not.toBeNull();
      expect(root.children.length).toBeGreaterThan(0);

      const stepCount = params.steps.length;
      expect(stepCount).toBeGreaterThanOrEqual(3);

      for (let si = 0; si < stepCount; si++) {
        for (const sp of [0, 0.25, 0.5, 0.75, 1.0]) {
          const tp = (si + sp) / stepCount;
          expect(() => mounted.controller!.update!(si, sp, tp, 1.85)).not.toThrow();
        }
      }

      disposeSceneRoot(root);
      expect(root.children.length).toBe(0);
    }
  });

  it('maps holesUV normalized [0..1] bbox coordinates and preserves full-circle radius near crease', () => {
    const root = new THREE.Group();
    const kit = createPopbook3DToolkit(root);

    // 1) Diagonal square fold with crease-adjacent holeUV [0.41, 0.48]:
    //    both stationary and reflected holes must stay near (0, 0) center (|x|, |z| < 0.22), NOT at corner +0.42
    const paper1 = kit.foldedPaper({
      width: 1.32,
      depth: 1.32,
      crease: [
        [-0.66, -0.66],
        [0.66, 0.66],
      ],
      stationaryPoint: [-0.36, 0.36],
      holesUV: [[0.41, 0.48]],
    });
    expect(paper1.stationaryHoles).toHaveLength(1);
    expect(paper1.reflectedHoles).toHaveLength(1);
    expect(Math.abs(paper1.stationaryHoles[0].x)).toBeLessThan(0.22);
    expect(Math.abs(paper1.stationaryHoles[0].z)).toBeLessThan(0.22);
    expect(Math.abs(paper1.reflectedHoles[0].x)).toBeLessThan(0.22);
    expect(Math.abs(paper1.reflectedHoles[0].z)).toBeLessThan(0.22);
    expect(paper1.stationaryHoles[0].r).toBeGreaterThanOrEqual(0.055);

    // 2) Vertical-fold rectangle with holesUV [[0.14, 0.12], [0.48, 0.50], [0.84, 0.88]] -> V-shaped 6 holes!
    const paper2 = kit.foldedPaper({
      width: 1.64,
      depth: 1.32,
      crease: [
        [0, -0.66],
        [0, 0.66],
      ],
      stationaryPoint: [-0.41, 0],
      holesUV: [
        [0.14, 0.12],
        [0.48, 0.50],
        [0.84, 0.88],
      ],
    });
    expect(paper2.allUnfoldedHoles).toHaveLength(6);
    const topSpan = paper2.reflectedHoles[0].x - paper2.stationaryHoles[0].x;
    const midSpan = paper2.reflectedHoles[1].x - paper2.stationaryHoles[1].x;
    const botSpan = paper2.reflectedHoles[2].x - paper2.stationaryHoles[2].x;
    expect(topSpan).toBeGreaterThan(midSpan);
    expect(midSpan).toBeGreaterThan(botSpan);
  });

  it('compiles and sweeps ALL bespoke Grade-1 & Grade-2 (1A+1B+2A+2B) 3D scenes through real compileAndMountLiveScene with zero errors', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const bespokeItems: any[] = [];
    for (const book of ['1A', '1B', '2A', '2B']) {
      const catalogPath = path.resolve(process.cwd(), `public/book_catalogs/${book}.json`);
      const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf-8'));
      for (const it of catalog.items || []) {
        if (it.bespoke3D === true) bespokeItems.push(it);
      }
    }
    expect(bespokeItems.length).toBeGreaterThanOrEqual(1054);

    const failures: string[] = [];
    for (const item of bespokeItems) {
      const root = new THREE.Group();
      const res = compileAndMountLiveScene(root, item.params.sceneCode);
      if (res.error || !res.controller) {
        failures.push(`${item.id}: compile error: ${res.error}`);
        continue;
      }
      const steps = item.params.steps || [];
      try {
        for (let si = 0; si < steps.length; si++) {
          for (const sp of [0, 0.5, 1.0]) {
            res.controller.update?.(si, sp, (si + sp) / Math.max(1, steps.length), si * 2 + sp);
          }
        }
      } catch (err: any) {
        failures.push(`${item.id}: runtime sweep error: ${err?.message || String(err)}`);
      } finally {
        disposeSceneRoot(root);
      }
    }
    expect(failures).toEqual([]);
  }, 90000);
});
