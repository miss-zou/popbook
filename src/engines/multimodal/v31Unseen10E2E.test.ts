import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import type { BtpV31Bundle } from '../../core/btp/btpTypes';
import {
  cycleColorForLabel,
  DeclarativeSceneRenderer,
  type DeclarativeSceneTree,
} from '../../core/creativeSdk/declarativeRenderer';
import { auditSnapshotGeometry } from '../../core/sandboxHost/g4Lite';
import { createV31StageSession, evaluateV31TimelineAt } from './AvCompiledMultimodalStage';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../..');
const lessonDir = path.join(repoRoot, 'public/av_lessons/v31_unseen');
const lessonFiles = fs.readdirSync(lessonDir)
  .filter((name) => /^u\d{2}_.*\.json$/.test(name))
  .sort();

describe('V3.1 unseen10 real-artifact stage E2E', () => {
  it('loads exactly ten real lesson bundles', () => {
    expect(lessonFiles).toHaveLength(10);
  });

  for (const file of lessonFiles) {
    it(`${file}: createV31StageSession renders 0/25/50/75/100% without faulting`, async () => {
      const document = JSON.parse(fs.readFileSync(path.join(lessonDir, file), 'utf8')) as {
        bundle: BtpV31Bundle;
      };
      const bundle = document.bundle;
      const tree = bundle.sceneArtifact.sceneTree as Record<string, unknown>;
      const entities = bundle.verifiedSolution.entities as Record<string, string | number>;
      const config = (tree.primitiveConfig ?? tree.clusterConfig ?? {}) as Record<string, unknown>;
      const resolve = (value: unknown): unknown => {
        if (typeof value !== 'string') return value;
        const match = /^\$sol\.entities\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(value);
        return match ? entities[match[1]] : value;
      };
      const answer = Number(bundle.verifiedSolution.finalAnswer.value);
      if (tree.primitiveId === 'object_cluster' && tree.subMode === 'queue_group') {
        const segments = config.segments as Array<{ count: string }>;
        expect(segments.reduce((sum, segment) => sum + Number(resolve(segment.count)), 0), file).toBe(answer);
      }
      if (tree.primitiveId === 'number_line_shape_2d' && tree.subMode === 'polygon_merge') {
        expect(Number(resolve(config.outerEdgeCount)) * Number(resolve(config.sideLengthLabel)), file).toBe(answer);
      }
      if (tree.primitiveId === 'pattern_cycle_gnomon' && tree.subMode === 'periodic_group') {
        const raw = resolve(config.cycleStates);
        const labels = Array.isArray(raw) ? raw : JSON.parse(String(raw)) as string[];
        const expected: Record<string, [string, string]> = {
          红: ['#FEE2E2', '#DC2626'], 黄: ['#FEF3C7', '#D97706'],
          蓝: ['#DBEAFE', '#2563EB'], 绿: ['#D1FAE5', '#059669'],
        };
        labels.forEach((label, index) => {
          if (expected[label]) expect(cycleColorForLabel(label, index), `${file}: ${label}`).toEqual(expected[label]);
        });
      }
      const session = await createV31StageSession(bundle, null, { pauseAudio: vi.fn() });
      try {
        expect(session.getFaultInfo()).toBeNull();
        expect(session.getState()).not.toBe('FAULTED');
        for (const ratio of [0, 0.25, 0.5, 0.75, 1]) {
          const timeMs = bundle.compiledTimeline.durationMs * ratio;
          const frame = evaluateV31TimelineAt(bundle.compiledTimeline, timeMs);
          session.renderAt(timeMs, { status: 'playing', state: frame.state });
          expect(session.getState(), `${file} @ ${ratio}`).not.toBe('FAULTED');
        }
        expect(session.getFaultInfo()).toBeNull();
        const gates = (bundle.sceneArtifact.sceneTree?.interactionGates ?? []) as Array<{
          prompt?: string;
          options?: string[];
        }>;
        for (const gate of gates) {
          expect(gate.prompt).not.toMatch(/引导学生|考察学生|触发互动/);
          expect(gate.options).not.toContain('我理解了');
          expect(gate.options).not.toContain('再听老师讲');
        }

        const renderer = new DeclarativeSceneRenderer({
          sceneTree: {
            durationMs: bundle.compiledTimeline.durationMs,
            ...(bundle.sceneArtifact.sceneTree as DeclarativeSceneTree),
            knownPills: Array.isArray(bundle.sceneArtifact.sceneTree?.knownPills)
              ? bundle.sceneArtifact.sceneTree.knownPills
              : bundle.verifiedSolution.stage0Warmup.knownConditions.map((text) => ({ text })),
            formulas: Array.isArray(bundle.sceneArtifact.sceneTree?.formulas)
              ? bundle.sceneArtifact.sceneTree.formulas
              : [],
          },
          solBag: { entities: bundle.verifiedSolution.entities },
          dataBindings: bundle.sceneArtifact.dataBindings,
          canvasWidth: 340,
          frameStateAt: (timeMs) => ({
            status: 'paused',
            state: evaluateV31TimelineAt(bundle.compiledTimeline, timeMs).state,
          }),
        });
        try {
          for (const ratio of [0, 0.25, 0.5, 0.75, 1]) {
            const timeMs = bundle.compiledTimeline.durationMs * ratio;
            const snap = renderer.inspectSceneGraph(timeMs);
            const findings = auditSnapshotGeometry(snap, false).filter(
              (f) => f.code === 'TEXT_COLLISION' || f.code === 'OUT_OF_VIEWPORT'
            );
            expect(findings, `${file} @340px ratio=${ratio}`).toEqual([]);
          }

          if (file === 'u09_periodic_beads.json') {
            const snap0 = renderer.inspectSceneGraph(0);
            expect(
              snap0.elements.some(
                (el) =>
                  (el.id === 'periodic-bot-banner' || el.id.toLowerCase().includes('bot')) &&
                  /[=÷]/.test(el.text)
              ),
              `${file}: 首帧不应出现含 =/÷ 的底部总结横幅`
            ).toBe(false);
            expect(
              snap0.elements.some((el) => el.id === 'periodic-bot-banner'),
              `${file}: 首帧不应渲染 periodic-bot-banner`
            ).toBe(false);
            const snapEnd = renderer.inspectSceneGraph(bundle.compiledTimeline.durationMs);
            expect(
              snapEnd.elements.some((el) => el.id === 'periodic-bot-banner'),
              `${file}: 末帧应渲染 periodic-bot-banner`
            ).toBe(true);
          }

          if (file === 'u10_queue_overlap.json') {
            const snapEnd = renderer.inspectSceneGraph(bundle.compiledTimeline.durationMs);
            const ids = new Set(snapEnd.elements.map((el) => el.id));
            expect(ids.has('venn-left-header'), `${file}: 缺少 venn-left-header`).toBe(true);
            expect(ids.has('venn-right-header'), `${file}: 缺少 venn-right-header`).toBe(true);
            expect(ids.has('venn-overlap-callout'), `${file}: 缺少 venn-overlap-callout`).toBe(true);
            const endFindings = auditSnapshotGeometry(snapEnd, false).filter(
              (f) => f.code === 'TEXT_COLLISION' || f.code === 'OUT_OF_VIEWPORT'
            );
            expect(endFindings, `${file}: 末帧零碰撞零越界`).toEqual([]);
          }
        } finally {
          renderer.dispose();
        }
      } finally {
        session.dispose();
      }
    }, 30000);
  }
});
