import json
import os
import subprocess
import unittest

from server.tts_service import to_spoken_text_py


class TestTtsSpokenTextParity(unittest.TestCase):
    """Dedicated verification of Chinese spoken-text naturalization & TS/Python 100% parity."""

    def test_01_two_plus_classifier_and_boundary_guards(self):
        cases = [
            # Standalone 2 + classifiers -> 两 + classifier
            ("每换 1 只添 2 条腿", "每换 1 只添两条腿"),
            ("每个抽屉先放 2 本书", "每个抽屉先放两本书"),
            ("印出 2 次", "印出两次"),
            ("走 2 步", "走两步"),
            ("平均分成 2 份", "平均分成两份"),
            ("搬 2 块积木", "搬两块积木"),
            ("扩大到原来的 2 倍", "扩大到原来的两倍"),
            # Multi-digit & decimal boundary guards (MUST NOT convert to 两)
            ("一共 12 条腿、22 本书", "一共 12 条腿、22 本书"),
            ("扩大 0.2 倍或 2.5 倍", "扩大 0.2 倍或 2.5 倍"),
            # Ordinal & numbering guards (MUST NOT convert to 两)
            ("第 2 步、第 2 次、第 2 个、第 2 层、第 2 排、2 号位", "第 2 步、第 2 次、第 2 个、第 2 层、第 2 排、2 号位"),
            # Post-equals arithmetic result guard
            ("4 ÷ 2 = 2 本", "4 除以 2 等于 2 本"),
            ("1 + 1 = 2 个", "1 加 1 等于 2 个"),
            # Metric / currency / time / angle unit guards
            ("长 2 厘米、重 2 千克、容积 2 升、付 2 元 2 角、过 2 时 2 分 2 秒、转 2 度",
             "长 2 厘米、重 2 千克、容积 2 升、付 2 元 2 角、过 2 时 2 分 2 秒、转 2 度"),
            # Awkward / duplicate / glued copy sanitization
            ("把原来整桶水（单位“1”）看作单位“1”", "把原来一整桶水看作单位 1"),
            ("把原来整桶水，单位 1，看作单位 1", "把原来一整桶水看作单位 1"),
            ("在 3 时 30 分 时夹角是 75 度", "在 3 时 30 分夹角是 75 度"),
            ("在 3 点 30 分 时出发", "在 3 时 30 分出发"),
            ("贴地盖章！。真棒？。落在2", "贴地盖章！真棒？落在 2"),
        ]
        for raw, expected in cases:
            with self.subTest(raw=raw):
                got = to_spoken_text_py(raw)
                self.assertEqual(got, expected)
                # 100% idempotency check
                self.assertEqual(to_spoken_text_py(got), got)

    def test_02_grade12_placeholders_marks_ellipses_pipes_arrows_blanks_and_ranges(self):
        """Regression suite matching `src/core/spokenText.test.ts` Grade 1-2 full-catalog rules."""
        cases = [
            # 1. 数学图形占位符 □ / ○ / △ / ★ / ☆（同时保留纯装饰图标被剔除）
            (
                "已知★+★=12，△+△+△+△=12，求★和△分别代表的数。",
                "已知五角星 加 五角星 等于 12，三角形 加 三角形 加 三角形 加 三角形 等于 12，求五角星和三角形分别代表的数。",
            ),
            (
                "在○里填上“>”“<”或“=”，在□里填上合适的数：7○3，2>□",
                "在圆圈里填上 大于 小于 或 等于，在方框里填上合适的数：7 圆圈 3，2 大于 方框",
            ),
            (
                "5-□=□，1+3=□，5个□，8个○，3个△，画△，★ = 6",
                "5 减 方框 等于 方框，1 加 3 等于 方框，5个方框，8个圆圈，3个三角形，画三角形，五角星 等于 6",
            ),
            ("💡 ★ 🤔 ↑ 先想一想：折过去能重合吗？", "先想一想：折过去能重合吗？"),
            # 2. 对号 √ 与错号 (×) / 画“×” / 打“×”（且不破坏 2 × 3 乘法）
            (
                "在□里画“√”，判断：3(×)、1(×)，画“×”或打“×”",
                "在方框里画对号，判断：3，打叉，1，打叉，画错号或打叉",
            ),
            ("5(√) 对了，2 × 3 = 6", "5，打对号，对了，2 乘 3 等于 6"),
            # 3. 中文省略号 …… vs 有余数除法 4（盘）…… 3（个）
            ("余1根、余2根、余3根……可再添1根", "余 1根、余 2根、余 3根，可再添 1根"),
            ("一千，二千，三千……九千", "一千，二千，三千，九千"),
            ("23 ÷ 5 = 4（盘）…… 3（个）", "23 除以 5 等于 4 盘 余 3 个"),
            ("7 ÷ 2 = 3……1，9 ÷ 4 = 2……□", "7 除以 2 等于 3 余 1，9 除以 4 等于 2 余 方框"),
            # 4. 中文列表竖线 | vs 数学绝对值 |105° - 180°| / |A - B|
            ("上：十字 | 细长条 | 长方形 | 熊形", "上：十字，细长条，长方形，熊形"),
            (
                "锐角 ∠1 = 60°，|105° - 180°| = 75°，2² × 3 = 12",
                "锐角 角 1 等于 60 度，105 度 减 180 度 的绝对值，等于 75 度，2 的平方 乘 3 等于 12",
            ),
            ("|A - B| = 5", "A 减 B 的绝对值，等于 5"),
            # 5. ← / — / —— / vs / ____ / （） / 1-7号 / “-”是减号 / 每次 -1 / 第1、2组
            ("正方形←蓝正方体", "正方形，对应 蓝正方体"),
            ("1架飞机—1，卷笔刀—8，方法一——画图", "1架飞机 对应 1，卷笔刀 对应 8，方法一，画图"),
            ("乘法 vs 加法", "乘法 对比 加法"),
            ("门高约2____，一共有____个，3 + ____ = 8", "门高约 2 空格，一共有 几 个，3 加 几 等于 8"),
            ("（）个千，1000+900+（）+（）", "几个千，1000 加 900 加 几 加 几"),
            ("1-7号图形，“-”是减号，每次 -1，第1、2组", "1 到 7 号图形，短横线是减号，每次减 1，第 1、2组"),
        ]
        for raw, expected in cases:
            with self.subTest(raw=raw):
                got = to_spoken_text_py(raw)
                self.assertEqual(got, expected)
                self.assertEqual(to_spoken_text_py(got), got)

    def test_03_cross_language_ts_python_exact_parity_on_edge_corpus(self):
        project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
        corpus = [
            "每只亮起 2 条腿，每换 1 只兔添 2 条腿！。",
            "每个抽屉先放 2 本书，第 2 步看余下 1 本书。",
            "4 ÷ 2 = 2 本，12 条腿，0.2 倍，2.5 倍，2 厘米，2 升，2 元。",
            "把原来整桶水（单位“1”）看作单位“1”，上层橙色标出已用的 2/5。",
            "在 3 时 30 分 时，分针顺时针转到 180°，时针多走 15°。",
            "第 2 步向右滚落在2号位！。",
            "已知★+★=12，△+△+△+△=12，求★和△分别代表的数。",
            "在○里填上“>”“<”或“=”，在□里填上合适的数：7○3，2>□",
            "5-□=□，1+3=□，5个□，8个○，3个△，画△，★ = 6",
            "在□里画“√”，判断：3(×)、1(×)，画“×”或打“×”，5(√) 对了，2 × 3 = 6",
            "余1根、余2根、余3根……可再添1根。一千，二千，三千……九千。",
            "23 ÷ 5 = 4（盘）…… 3（个），7 ÷ 2 = 3……1，9 ÷ 4 = 2……□",
            "上：十字 | 细长条 | 长方形 | 熊形；|105° - 180°| = 75°；|A - B| = 5",
            "正方形←蓝正方体；1架飞机—1，卷笔刀—8，方法一——画图；乘法 vs 加法",
            "门高约2____，一共有____个，3 + ____ = 8；（）个千，1000+900+（）+（）",
            "1-7号图形，“-”是减号，每次 -1，第1、2组",
            "💡 ★ 🤔 ↑ 先想一想：折过去能重合吗？",
        ]
        node_code = f"""
        import {{ toSpokenText }} from './src/core/spokenText.ts';
        const corpus = {json.dumps(corpus, ensure_ascii=False)};
        console.log(JSON.stringify(corpus.map((s) => toSpokenText(s))));
        """
        proc = subprocess.run(
            ["npx", "vite-node", "-e", node_code],
            cwd=project_root,
            capture_output=True,
            text=True,
            timeout=30,
        )
        if proc.returncode != 0:
            # Fallback to esbuild bundle if vite-node is not installed
            esbuild_cmd = (
                "npx esbuild src/core/spokenText.ts --bundle --platform=node --format=cjs"
            )
            b = subprocess.run(
                esbuild_cmd, shell=True, cwd=project_root, capture_output=True, text=True, timeout=20
            )
            self.assertEqual(b.returncode, 0, b.stderr)
            runner = (
                "const mod = require('module'); const m = new mod();"
                f"m._compile({json.dumps(b.stdout)}, 'spoken.cjs');"
                f"const c = {json.dumps(corpus, ensure_ascii=False)};"
                "console.log(JSON.stringify(c.map(s => m.exports.toSpokenText(s))));"
            )
            proc = subprocess.run(
                ["node", "-e", runner], cwd=project_root, capture_output=True, text=True, timeout=15
            )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip().startswith("[")]
        ts_outputs = json.loads(lines[-1])
        for raw, ts_out in zip(corpus, ts_outputs):
            py_out = to_spoken_text_py(raw)
            self.assertEqual(py_out, ts_out, f"Mismatch for {raw!r}: py={py_out!r} vs ts={ts_out!r}")
            self.assertEqual(to_spoken_text_py(py_out), py_out)


if __name__ == "__main__":
    unittest.main()
