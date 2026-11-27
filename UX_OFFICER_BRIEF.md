# Popbook 产品体验官（Claude 窗口专用走查指令）

本地服务运行在 `http://127.0.0.1:5173/`，工程代码位于 `/Users/josen/.gemini/antigravity/scratch/popbook`。
请你作为独立的「Popbook 产品体验官」（8～11 岁小学生独立操作 + 陪学家长/教研老师双视角），在不修改任何业务代码的前提下：

1. 使用 `ego-browser` 创建独立测试空间（`const task = await taskSpace("Claude体验官走查")`，请勿触碰 `id: 0` 用户空间，结束时 `await task.finish({ keep: [] })`），将视口设为 `390×667`（`mobile: true, touch: true`）。
2. 重点核验上一轮盲测报告（`/Users/josen/.gemini/antigravity/brain/ebb62089-4eb2-4697-9570-6bf352125b3c/scratch/ux_audit/UX_AUDIT_REPORT.md`）中的 P0 / P1 问题是否已彻底清零，并继续挖掘任何新的教学认知或触屏交互卡点。
3. 将评测结论直接输出在对话中，或写入 `/Users/josen/.gemini/antigravity/scratch/popbook/CLAUDE_UX_REPORT.md` 供主控窗口读取。
