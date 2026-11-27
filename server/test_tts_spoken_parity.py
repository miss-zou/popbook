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

    def test_02_cross_language_ts_python_exact_parity_on_edge_corpus(self):
        project_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
        corpus = [
            "每只亮起 2 条腿，每换 1 只兔添 2 条腿！。",
            "每个抽屉先放 2 本书，第 2 步看余下 1 本书。",
            "4 ÷ 2 = 2 本，12 条腿，0.2 倍，2.5 倍，2 厘米，2 升，2 元。",
            "把原来整桶水（单位“1”）看作单位“1”，上层橙色标出已用的 2/5。",
            "在 3 时 30 分 时，分针顺时针转到 180°，时针多走 15°。",
            "第 2 步向右滚落在2号位！。",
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
