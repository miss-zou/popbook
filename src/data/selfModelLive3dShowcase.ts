import { LiveGen3DParams, PopbookProblemItem } from '../core/schema';

function createLiveShowcaseItem(spec: {
  id: string;
  badge: string;
  gradeLabel: string;
  params: LiveGen3DParams;
  followUpQuiz: PopbookProblemItem['followUpQuiz'];
}): PopbookProblemItem {
  const { id, badge, params, followUpQuiz } = spec;
  const N = Math.max(1, params.steps.length);
  return {
    id,
    title: params.title,
    badge,
    stemText: params.stemText,
    engineType: 'LIVE_GEN_3D',
    liveGen3D: params,
    commonMisconception: params.commonMisconception,
    acts: params.steps.map((st, idx) => ({
      id: `${id}_act_${idx + 1}`,
      title: `${idx + 1}. ${st.title}`,
      subtitle: st.narration,
      cameraPreset: st.cameraPreset || 'iso_45',
      defaultProgress: idx === N - 1 ? 1 : Number(((idx + 0.85) / N).toFixed(3)),
    })),
    clueText: params.steps[0]?.narration || params.summaryText,
    fullAnswerText: params.fullAnswerText,
    followUpQuiz,
  };
}

/**
 * Flagship Model Direct-Output 3D Benchmark (`selfModelLive3dShowcase.ts`).
 *
 * All 3 items use 100% genuine `engineType: 'LIVE_GEN_3D'` + sandboxed `sceneCode`
 * compiled and executed at runtime by `<LiveGen3DStage />` (`Popbook3DToolkit`),
 * demonstrating the true visual ceiling of our Three.js 3D toolkit when driven
 * by our flagship Carbon model directly inspecting the boss's 3 uploaded photos.
 */
export const SELF_MODEL_LIVE3D_SHOWCASE_ITEMS: PopbookProblemItem[] = [
  // =========================================================================
  // 真题 1：北师大三下 P8《猴子的烦恼：0÷3=0 与 306÷3=102 分桃子》（对应老板刚传的 333.png）
  // =========================================================================
  createLiveShowcaseItem({
    id: 'self_live3d_3b_monkey_peaches_306',
    badge: '🧪 旗舰模型直出 · 333.png 原题',
    gradeLabel: '三年级下册 · 除法',
    params: {
      title: '猴子的烦恼：0÷3=0 与 306÷3=102 分桃子',
      stemText:
        '猴子的烦恼：(1) 说一说，想一想：6个桃子分给3只猴子 6÷3=□；3个桃子分给3只猴子 3÷3=□；一个桃子也没有 0÷3=□。(2) 306个桃子平均分给3只猴子，每只猴子分到多少个？',
      summaryText: '6÷3=2，3÷3=1，0÷3=0；306 ÷ 3 = 102（个）',
      fullAnswerText:
        '0除以任何不是0的数都得0！把306个桃拆成3个百、0个十和6个一平均分给3只小猴：300÷3=100，十位上0÷3=0（在商的十位写0占位），6÷3=2，合起来100+2=102（个）。',
      commonMisconception:
        '常见误解：竖式计算 306 ÷ 3 时漏写商中间十位的 0 算成 12！十位上 0 个十除以 3 得 0，必须在商的十位写 0 占位。',
      equationLines: [
        '6 ÷ 3 = 2，3 ÷ 3 = 1，0 ÷ 3 = 0（0除以任何非0数都得0）',
        '百位分桃：300 ÷ 3 = 100（每只小猴先得1大筐100个）',
        '十位占位：0 ÷ 3 = 0（十位没有桃，商的十位写0占位！）',
        '个位合算：6 ÷ 3 = 2 ⇒ 100 + 0 + 2 = 102（个）',
      ],
      generatedModel: 'carbon-flagship-direct-3d',
      steps: [
        {
          title: '6个桃分给3只猴',
          formula: '6 ÷ 3 = 2（个）',
          narration:
            '先看树下有 6 颗粉红的大蜜桃，平均飞进 3 只小猴的木果盘里，6 除以 3 等于 2，每只小猴分到 2 颗桃子。',
          cameraPreset: 'iso_45',
        },
        {
          title: '0个桃分给3只猴',
          formula: '0 ÷ 3 = 0（0除以任何非0数都得0）',
          narration:
            '现在树上一个桃子也没有了！3 个果盘全都空空如也，0 除以 3 等于 0，记住啦：0 除以任何不是 0 的数都得 0。',
          cameraPreset: 'iso_45',
        },
        {
          title: '306先分3大筐整百桃',
          formula: '300 ÷ 3 = 100（个）',
          narration:
            '再来分 306 个桃子！它们由 3 大筐 100 个桃、中间空的 0 个十、和右边 6 颗单桃组成。先把 3 大筐整百桃分给 3 只小猴，300 除以 3，每猴先得 100 个！',
          cameraPreset: 'iso_45',
        },
        {
          title: '十位商0占位再分6单桃',
          formula: '306 ÷ 3 = 100 + 0 + 2 = 102（个）',
          narration:
            '关键看中间红色空托盘：十位是 0，0 除以 3 等于 0，商的十位必须写 0 占位！最后 6 颗单桃每猴再分 2 颗，合起来每只小猴分到 102 个桃子！',
          cameraPreset: 'iso_45',
        },
      ],
      sceneCode: `
const monkeyXs = [-1.55, 0, 1.55];

// 3 只立体棕色小猴 + 3 个浅木色圆果盘
const monkeys = monkeyXs.map((x, idx) => {
  const plate = kit.cylinder(0.42, 0.35, 0.055, {
    color: '#fde68a',
    edgeColor: '#d97706',
    bottomAtZero: true,
    pos: [x, 0, 0.38],
  });
  kit.ring(0.34, 0.42, 0.025, {
    color: '#f59e0b',
    edgeColor: '#b45309',
    pos: [x, 0.06, 0.38],
  });
  const m = kit.pawn('小猴' + (idx + 1), {
    kind: 'animal',
    color: '#b45309',
    scale: 1.06,
    pos: [x, 0, -0.66],
  });
  // 给小猴加温暖浅杏色小肚皮
  kit.sphere(0.105, {
    color: '#fed7aa',
    edgeColor: '#ea580c',
    pos: [0.06, 0.16, 0.09],
    parent: m,
  });
  return { monkey: m, plate };
});

// 顶部核心算式大灯牌
const topBanner = kit.label('6 ÷ 3 = 2（每猴 2 个桃）', [0, 1.32, -0.35], {
  bg: '#fffbeb',
  color: '#b45309',
  border: '#f59e0b',
  scale: 0.98,
});

// 中间空篮/十位 0 占位红框警示托盘
const emptyTenTray = kit.box(0.68, 0.048, 0.42, {
  color: '#fef2f2',
  edgeColor: '#dc2626',
  bottomAtZero: true,
  pos: [0, 0, -0.14],
});
const tenZeroLbl = kit.label('十位 0÷3=0（商十位写0占位！）', [0, 0.42, -0.14], {
  bg: '#fef2f2',
  color: '#dc2626',
  border: '#f87171',
  scale: 0.86,
});

// 3 大竹筐「100个桃」
const crates100 = monkeyXs.map((_, i) => {
  const grp = kit.box(0.46, 0.30, 0.36, {
    color: '#d97706',
    edgeColor: '#78350f',
    bottomAtZero: true,
    pos: [-1.15 + i * 0.56, 0, -0.16],
  });
  // 筐顶堆满粉红蜜桃球顶
  const domeOffsets = [
    [-0.11, 0.33, -0.07],
    [0.11, 0.33, -0.07],
    [-0.11, 0.33, 0.07],
    [0.11, 0.33, 0.07],
    [0, 0.40, 0],
  ];
  domeOffsets.forEach((off) => {
    kit.sphere(0.088, {
      color: '#fb7185',
      edgeColor: '#e11d48',
      pos: off,
      parent: grp,
    });
  });
  kit.label('100个', [0, 0.62, 0], {
    bg: '#fffbeb',
    color: '#92400e',
    border: '#f59e0b',
    scale: 0.72,
    parent: grp,
  });
  return grp;
});

// 6 颗带翠绿小叶的饱满 3D 蜜桃
const peaches = Array.from({ length: 6 }, (_, i) => {
  const p = kit.sphere(0.11, {
    color: '#fb7185',
    edgeColor: '#e11d48',
    pos: [0, 0.12, -0.1],
  });
  kit.cone(0.042, 0.085, {
    color: '#16a34a',
    edgeColor: '#15803d',
    pos: [0.03, 0.115, 0],
    rotation: [0, 0, -0.55],
    parent: p,
  });
  return p;
});

// 每只小猴盘前的最终得数绿牌
const resultTags = monkeyXs.map((x) =>
  kit.label('100+0+2 = 102个', [x, 0.52, 0.84], {
    bg: '#ecfdf5',
    color: '#047857',
    border: '#34d399',
    scale: 0.78,
  })
);

return {
  update(stepIndex, stepProgress, totalProgress, elapsedSec) {
    // 小猴灵动呼吸微跳动
    monkeys.forEach((m, i) => {
      m.monkey.position.y = 0.025 * Math.abs(Math.sin(elapsedSec * 3.2 + i * 1.1));
    });

    if (stepIndex === 0) {
      // 第1步：6颗桃子从中央沿优美抛物线两颗两颗飞入3个果盘
      crates100.forEach((c) => { c.visible = false; });
      emptyTenTray.visible = false;
      tenZeroLbl.setVisible(false);
      resultTags.forEach((t) => t.setVisible(false));

      peaches.forEach((p, i) => {
        p.visible = true;
        const mIdx = Math.floor(i / 2);
        const slotX = i % 2 === 0 ? -0.14 : 0.14;
        const startPos = [-0.36 + (i % 3) * 0.36, 0.12, -0.18 + Math.floor(i / 3) * 0.24];
        const endPos = [monkeyXs[mIdx] + slotX, 0.14, 0.38];
        const w = kit.window(stepProgress, mIdx * 0.18, 0.56 + mIdx * 0.18);
        kit.lerpVec(p, startPos, endPos, w);
        p.position.y += 0.52 * Math.sin(w * Math.PI);
      });
      topBanner.setText('6 ÷ 3 = 2（每只小猴分到 2 个桃）');
      topBanner.setVisible(true);
    } else if (stepIndex === 1) {
      // 第2步：0个桃子，3只果盘空空如也，点亮 0÷3=0 核心规律
      peaches.forEach((p) => { p.visible = false; });
      crates100.forEach((c) => { c.visible = false; });
      resultTags.forEach((t) => t.setVisible(false));

      emptyTenTray.visible = true;
      emptyTenTray.position.set(0, 0, -0.12);
      tenZeroLbl.setText('0 个桃子：3 只小猴都分不到！');
      tenZeroLbl.setVisible(true);
      topBanner.setText('0 ÷ 3 = 0（0除以任何不是0的数都得0）');
      topBanner.setVisible(true);
    } else if (stepIndex === 2) {
      // 第3步：306 = 3大筐100 + 十位0 + 6单桃，3大筐整百桃滑向3只小猴
      emptyTenTray.visible = true;
      emptyTenTray.position.set(0, 0, -0.12);
      tenZeroLbl.setText('十位：0筐（0个十）');
      tenZeroLbl.setVisible(true);
      resultTags.forEach((t) => t.setVisible(false));

      crates100.forEach((c, i) => {
        c.visible = true;
        const startC = [-1.45 + i * 0.52, 0, -0.14];
        const endC = [monkeyXs[i] - 0.10, 0.055, 0.28];
        const w = kit.window(stepProgress, 0.12 + i * 0.14, 0.68 + i * 0.14);
        kit.lerpVec(c, startC, endC, w);
        c.position.y += 0.28 * Math.sin(w * Math.PI);
      });

      peaches.forEach((p, i) => {
        p.visible = true;
        const col = i % 3;
        const row = Math.floor(i / 3);
        p.position.set(1.02 + col * 0.25, 0.12, -0.24 + row * 0.25);
      });
      topBanner.setText('先分整百：300 ÷ 3 = 100（每猴1大筐）');
      topBanner.setVisible(true);
    } else {
      // 第4步：高亮闪烁十位 0÷3=0 商0占位，同时6颗单桃两颗两颗飞入各果盘 -> 102个！
      emptyTenTray.visible = true;
      const pulse = 1 + 0.08 * Math.sin(elapsedSec * 5.0);
      emptyTenTray.scale.set(pulse, 1, pulse);
      tenZeroLbl.setText('十位 0÷3=0 → 商的十位写 0 占位！');
      tenZeroLbl.setVisible(true);

      crates100.forEach((c, i) => {
        c.visible = true;
        c.position.set(monkeyXs[i] - 0.10, 0.055, 0.28);
      });

      peaches.forEach((p, i) => {
        p.visible = true;
        const col = i % 3;
        const row = Math.floor(i / 3);
        const mIdx = Math.floor(i / 2);
        const slotZ = i % 2 === 0 ? 0.48 : 0.66;
        const startP = [1.02 + col * 0.25, 0.12, -0.24 + row * 0.25];
        const endP = [monkeyXs[mIdx] + 0.22, 0.14, slotZ];
        const w = kit.window(stepProgress, 0.12 + mIdx * 0.16, 0.66 + mIdx * 0.16);
        kit.lerpVec(p, startP, endP, w);
        p.position.y += 0.46 * Math.sin(w * Math.PI);
      });

      resultTags.forEach((t, i) => {
        t.setVisible(stepProgress > 0.55 + i * 0.1);
      });
      topBanner.setText('306 ÷ 3 = 102（个）· 每只小猴 102 个桃');
      topBanner.setVisible(true);
    }
  }
};
`,
    },
    followUpQuiz: {
      prompt: '用同样的方法算一算：408 个桃子平均分给 4 只小猴，每只小猴分到多少个？',
      options: ['12 个', '102 个', '120 个'],
      correctIndex: 1,
      retryHint: '百位 400÷4=100，十位 0÷4=0 记得在商的十位写 0 占位，个位 8÷4=2！',
      explanation: '400÷4=100，十位 0÷4=0 写 0 占位，个位 8÷4=2，合起来是 102 个。',
    },
  }),

  // =========================================================================
  // 真题 2：北师大三下 P25《折纸打孔展开 (1)(2)》（对角折1孔 + 竖折斜排3孔成V字6孔）
  // =========================================================================
  createLiveShowcaseItem({
    id: 'self_live3d_3b_folded_paper_v6',
    badge: '🧪 旗舰模型直出 · 折纸打孔真题',
    gradeLabel: '三年级下册 · 轴对称',
    params: {
      title: '轴对称折纸打孔：(1)对角折1孔与(2)竖折斜排3孔展开',
      stemText:
        '3. 按下面的方法做，展开后是什么图形？想一想，做一做。(1) 正方形沿左上到右下对角线对折成直角三角形打 1 个圆孔；(2) 长方形将右半边沿竖直中线向左对折后，从左上开口角斜向右下折痕角打 3 个圆孔。',
      summaryText: '(1) 对角对称2圆孔正方形；(2) 上宽下窄 V 字形6圆孔长方形',
      fullAnswerText:
        '(1) 展开后是沿左上—右下对角线对称分布 2 个圆孔的正方形；(2) 右侧竖直中线是折痕对称轴，左上远离折痕的孔展开间距最宽、右下紧靠折痕的孔展开间距最窄，6 个真穿透圆孔呈上宽下窄的对称 V 字形排列！',
      commonMisconception:
        '常见误解：把第(2)题右半向左折后的折痕边与左侧双层开口边看反，或把斜排3孔画成两列笔直竖排！越靠近折痕的孔展开后离对称轴越近。',
      equationLines: [
        '(1) 折痕为左上↘右下对角线：1 个穿透孔 ⇒ 展开成关于对角线对称的 2 个圆孔',
        '(2) 右半向左折，右边 x=0 为竖直对称轴：斜排 3 孔关于 x=0 镜像 ⇒ 上宽下窄 V 形 6 孔',
      ],
      generatedModel: 'carbon-flagship-direct-3d',
      steps: [
        {
          title: '观察两组双层折纸与穿透孔',
          formula: '(1) 对角折打1孔 · (2) 右向左竖折斜打3孔',
          narration:
            '小朋友先看桌面上的双层折纸：左边正方形沿左上到右下对角线折成三角形打 1 个孔；右边长方形把右半边向左对折，右边是折痕、左边是双层开口，斜着打 3 个孔。',
          cameraPreset: 'iso_45',
        },
        {
          title: '180°展开(1)组正方形折纸',
          formula: '沿对角折痕对称 ⇒ 2 个圆孔',
          narration:
            '先把第 1 组三角形绕对角线折痕向上平顺翻开 180 度！上层孔翻到右上方，与左下方的孔关于对角线精准对称，共有 2 个圆孔。',
          cameraPreset: 'iso_45',
        },
        {
          title: '180°展开(2)组长方形折纸',
          formula: '上距折痕远→宽，下距折痕近→窄 ⇒ V字6孔',
          narration:
            '再把第 2 组长方形绕竖直中线向右翻开 180 度！左上角离折痕最远展开最宽，右下角紧挨折痕展开最窄，6 个圆孔排成漂亮的上宽下窄 V 字形！',
          cameraPreset: 'top_ortho',
        },
        {
          title: '俯视对比两组对称规律',
          formula: '到对称轴距离相等 → 镜像对称',
          narration:
            '正俯视看清规律：折纸打孔展开后，每一对圆孔到折痕对称轴的距离都完全相等，所以第 1 组是对角 2 孔，第 2 组是 V 字形 6 孔！',
          cameraPreset: 'top_ortho',
        },
      ],
      sceneCode: `
// (1) 左侧正方形：沿左上[-0.66,-0.66]到右下[0.66,0.66]对角线折向左下半直角三角形，打 1 个真穿透圆孔
const paper1 = kit.foldedPaper({
  width: 1.32,
  depth: 1.32,
  crease: [[-0.66, -0.66], [0.66, 0.66]],
  stationaryPoint: [-0.36, 0.36],
  holesUV: [[0.42, 0.46, 0.058]],
  color: '#60a5fa',
  backColor: '#3b82f6',
  pos: [-1.28, 0, 0.14],
});
const tag1 = kit.label('(1) 对角对称 2 圆孔', [-1.28, 0.48, -0.76], {
  bg: '#eff6ff',
  color: '#1d4ed8',
  border: '#93c5fd',
  scale: 0.86,
});

// (2) 右侧长方形：右半沿竖直中线 x=0 向左翻折（x=0 是折痕，x=-0.82 是双层开口边），左上→中→右下斜排 3 孔
const paper2 = kit.foldedPaper({
  width: 1.64,
  depth: 1.32,
  crease: [[0, -0.66], [0, 0.66]],
  stationaryPoint: [-0.41, 0],
  holesUV: [
    [0.14, 0.12, 0.058],
    [0.48, 0.50, 0.058],
    [0.85, 0.88, 0.058],
  ],
  color: '#60a5fa',
  backColor: '#3b82f6',
  pos: [1.24, 0, 0.14],
});
const tag2 = kit.label('(2) 上宽下窄 V 形 6 孔', [1.24, 0.48, -0.76], {
  bg: '#fef2f2',
  color: '#b91c1c',
  border: '#fca5a5',
  scale: 0.86,
});

// V 字形对称间距辅助虚线（完全展开后高亮显示上宽、中适中、下窄）
const vLineLeft = kit.line(
  [
    [1.24 - 0.705, 0.06, 0.14 - 0.50],
    [1.24 - 0.123, 0.06, 0.14 + 0.50],
  ],
  { color: '#dc2626', dashed: true }
);
const vLineRight = kit.line(
  [
    [1.24 + 0.705, 0.06, 0.14 - 0.50],
    [1.24 + 0.123, 0.06, 0.14 + 0.50],
  ],
  { color: '#dc2626', dashed: true }
);
const spanTopLbl = kit.label('离折痕远 → 展开宽', [1.24, 0.36, 0.96], {
  bg: '#fffbeb',
  color: '#b45309',
  border: '#fcd34d',
  scale: 0.8,
});

return {
  update(stepIndex, stepProgress, totalProgress, elapsedSec) {
    if (stepIndex === 0) {
      paper1.setFold(1);
      paper2.setFold(1);
      tag1.setText('(1) 对角线对折 · 1孔');
      tag2.setText('(2) 右向左竖折 · 斜3孔');
      tag1.setVisible(true);
      tag2.setVisible(true);
      vLineLeft.visible = false;
      vLineRight.visible = false;
      spanTopLbl.setVisible(false);
    } else if (stepIndex === 1) {
      paper1.setFold(1 - stepProgress);
      paper2.setFold(1);
      tag1.setText(stepProgress > 0.7 ? '(1) 对角对称 2 圆孔' : '(1) 绕对角折痕展开中…');
      tag2.setText('(2) 右向左竖折 · 斜3孔');
      tag1.setVisible(true);
      tag2.setVisible(true);
      vLineLeft.visible = false;
      vLineRight.visible = false;
      spanTopLbl.setVisible(false);
    } else if (stepIndex === 2) {
      paper1.setFold(0);
      paper2.setFold(1 - stepProgress);
      tag1.setText('(1) 对角对称 2 圆孔');
      tag2.setText(stepProgress > 0.72 ? '(2) 上宽下窄 V 形 6 孔' : '(2) 绕竖直折痕展开中…');
      tag1.setVisible(true);
      tag2.setVisible(true);
      const showV = stepProgress > 0.82;
      vLineLeft.visible = showV;
      vLineRight.visible = showV;
      spanTopLbl.setVisible(showV);
    } else {
      paper1.setFold(0);
      paper2.setFold(0);
      tag1.setText('(1) 对角对称 2 圆孔');
      tag2.setText('(2) 上宽下窄 V 形 6 孔');
      tag1.setVisible(true);
      tag2.setVisible(true);
      vLineLeft.visible = true;
      vLineRight.visible = true;
      spanTopLbl.setVisible(true);
    }
  }
};
`,
    },
    followUpQuiz: {
      prompt: '如果把长方形对折后，紧贴着折痕剪去一个半圆，完全展开后会变成什么图形？',
      options: ['两个分开的半圆', '一个完整的圆', '一个正方形'],
      correctIndex: 1,
      retryHint: '紧贴折痕的半圆展开后，左右两半正好拼合在对称轴上！',
      explanation: '紧贴折痕剪出的半圆关于折痕镜像对称，展开后两半严丝合缝拼成一个完整的圆。',
    },
  }),

  // =========================================================================
  // 真题 3：北师大四下《红布遮住露出 60° 角的三角形，猜可能是什么三角形》
  // =========================================================================
  createLiveShowcaseItem({
    id: 'self_live3d_4b_red_cloth_triangle_60',
    badge: '🧪 旗舰模型直出 · 红布遮角真题',
    gradeLabel: '四年级下册 · 三角形分类',
    params: {
      title: '红布遮角猜图形：只露一个 60° 角可能是什么三角形？',
      stemText:
        '猜一猜：一个三角形被一块红布遮住了大部分，只露出左下角一个 60° 的锐角，它可能是什么三角形？',
      summaryText: '锐角三角形、直角三角形、钝角三角形都有可能！',
      fullAnswerText:
        '任何三角形都至少有 2 个锐角！只看到露出的 1 个 60° 锐角，另外两个角的度数和是 180° - 60° = 120°：最大角可能是锐角（如 60°·60°·60°）、直角（60°·90°·30°）或钝角（60°·100°·20°），因此三种三角形都有可能。',
      commonMisconception:
        '常见误解：看到露出的是 60° 锐角就脱口而出“一定是锐角三角形”！判断三角形类型必须看最大角，只凭 1 个锐角无法唯一确定最大角。',
      equationLines: [
        '三角形内角和 = 180° ⇒ 被遮住两角之和 = 180° - 60° = 120°',
        '情况① 锐角三角形：60° + 60° + 60° = 180°（三个角都是锐角）',
        '情况② 直角三角形：60° + 90° + 30° = 180°（含 1 个 90° 直角）',
        '情况③ 钝角三角形：60° + 100° + 20° = 180°（含 1 个 100° 钝角）',
      ],
      generatedModel: 'carbon-flagship-direct-3d',
      steps: [
        {
          title: '观察红布遮挡与露出的60°角',
          formula: '已知 1 个角 = 60°（其余两角被遮住）',
          narration:
            '看桌面上，一块立体红布遮住了三角形的大部分，只露出左下角一个 60 度的锐角。只看这一个锐角，能断定它是锐角三角形吗？',
          cameraPreset: 'iso_45',
        },
        {
          title: '掀开红布展开三种可能',
          formula: '其余两角和 = 180° - 60° = 120°',
          narration:
            '让我们掀开红布验证！因为剩下两个角的和是 120 度，桌面并列展出了锐角、直角、钝角三种完全合法的三角形，它们左下角全都是 60 度！',
          cameraPreset: 'iso_45',
        },
        {
          title: '对比最大角得出完整结论',
          formula: '最大角可为 60°(锐) / 90°(直) / 100°(钝)',
          narration:
            '看清每个图形的最大角：绿色是三个锐角的锐角三角形，蓝色带直角框是直角三角形，粉色含 100 度角是钝角三角形。所以三种三角形都有可能！',
          cameraPreset: 'iso_45',
        },
      ],
      sceneCode: `
const mainTri = kit.triangleByAngles(60, 72, {
  baseLen: 1.75,
  color: '#60a5fa',
  pos: [0, 0, 0.16],
});
kit.angleArc(mainTri.A, mainTri.B, mainTri.C, {
  radius: 0.38,
  label: '60°',
  color: '#f59e0b',
  parent: mainTri.group,
});

const redCloth = kit.cloth(1.62, 1.38, {
  color: '#ef4444',
  opacity: 0.94,
  arch: 0.15,
  pos: [0.38, 0.13, 0.04],
});
const coverTag = kit.label('只露出 1 个 60° 锐角，里面藏着什么角？', [0, 0.72, 0.15], {
  bg: '#fef2f2',
  color: '#b91c1c',
  border: '#fca5a5',
  scale: 0.9,
});

const specs = [
  { a: 60, b: 60, x: -1.62, col: '#34d399', title: '① 锐角 (60°·60°·60°)', right: false },
  { a: 60, b: 90, x: 0.0, col: '#60a5fa', title: '② 直角 (60°·90°·30°)', right: true },
  { a: 60, b: 100, x: 1.62, col: '#f472b6', title: '③ 钝角 (60°·100°·20°)', right: false },
];

const caseCards = specs.map((sp) => {
  const tri = kit.triangleByAngles(sp.a, sp.b, {
    baseLen: 1.12,
    color: sp.col,
    pos: [sp.x, 0, 0.14],
  });
  kit.angleArc(tri.A, tri.B, tri.C, {
    radius: 0.25,
    label: '60°',
    color: '#f59e0b',
    parent: tri.group,
  });
  kit.angleArc(tri.B, tri.C, tri.A, {
    radius: 0.24,
    label: sp.b + '°',
    isRightAngle: sp.right,
    color: '#dc2626',
    parent: tri.group,
  });
  const tag = kit.label(sp.title, [sp.x, 0.56, 0.78], {
    bg: '#ffffff',
    color: '#0f172a',
    border: sp.col,
    scale: 0.8,
  });
  return { tri, tag };
});

const summaryLbl = kit.label('结论：锐角、直角、钝角三角形都有可能！', [0, 1.18, -0.45], {
  bg: '#ecfdf5',
  color: '#047857',
  border: '#34d399',
  scale: 0.94,
});

return {
  update(stepIndex, stepProgress, totalProgress, elapsedSec) {
    if (stepIndex === 0) {
      mainTri.group.visible = true;
      kit.setOpacity(mainTri, 1);
      redCloth.visible = true;
      redCloth.position.set(0.38, 0.13 + 0.025 * Math.sin(elapsedSec * 2.8), 0.04);
      redCloth.setOpacity(0.94);
      coverTag.setVisible(true);
      summaryLbl.setVisible(false);
      caseCards.forEach((c) => {
        c.tri.group.visible = false;
        c.tag.setVisible(false);
      });
    } else if (stepIndex === 1) {
      const clothW = kit.window(stepProgress, 0, 0.65);
      kit.lerpVec(redCloth, [0.38, 0.13, 0.04], [1.45, 0.95, -0.65], clothW);
      redCloth.setOpacity(kit.lerp(0.94, 0, clothW));
      mainTri.group.visible = stepProgress < 0.55;
      kit.setOpacity(mainTri, kit.lerp(1, 0, kit.window(stepProgress, 0.2, 0.55)));
      coverTag.setVisible(false);
      summaryLbl.setVisible(false);

      caseCards.forEach((c, idx) => {
        const w = kit.window(stepProgress, 0.18 + idx * 0.18, 0.68 + idx * 0.16);
        c.tri.group.visible = w > 0.02;
        kit.setOpacity(c.tri, w);
        c.tag.setVisible(w > 0.55);
      });
    } else {
      mainTri.group.visible = false;
      redCloth.visible = false;
      coverTag.setVisible(false);
      summaryLbl.setVisible(true);
      caseCards.forEach((c, idx) => {
        c.tri.group.visible = true;
        kit.setOpacity(c.tri, 1);
        c.tri.group.position.y = 0.018 * Math.sin(elapsedSec * 2.4 + idx);
        c.tag.setVisible(true);
      });
    }
  }
};
`,
    },
    followUpQuiz: {
      prompt: '如果红布遮住三角形，露出的那一个角是 95°，那它一定是什么三角形？',
      options: ['锐角三角形', '直角三角形', '一定是钝角三角形'],
      correctIndex: 2,
      retryHint: '95° 已经大于 90° 了，一个三角形里最多只能有 1 个钝角哦！',
      explanation: '95° 本身就是钝角，而三角形内角和 180° 决定了最多只有 1 个钝角，所以它一定是钝角三角形！',
    },
  }),
];
