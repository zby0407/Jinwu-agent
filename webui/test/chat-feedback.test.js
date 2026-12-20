import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import ts from "typescript";

async function loadModule(relPath) {
  const source = fs.readFileSync(new URL(relPath, import.meta.url), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString("base64")}`);
}

test("normalizeSelectionText trims and collapses excess blank lines", async () => {
  const { normalizeSelectionText } = await loadModule("../src/lib/chatFeedback.ts");
  assert.equal(normalizeSelectionText("  hello\r\n\r\n\r\nworld  "), "hello\n\nworld");
  assert.equal(normalizeSelectionText("   "), "");
});

test("sent quotes round-trip paragraphs, literal markers, multiple excerpts and empty replies", async () => {
  const { buildFeedbackMessage, splitFeedbackQuotes } = await loadModule("../src/lib/chatFeedback.ts");
  const excerpts = ["第一段\n换行\n\n> 保留原文中的符号", "第二条", "第三条"];
  const reply = "> 手写开头\n\n比较 a > b\n\n```js\nif (x > 0) return;\n```\n\n引用内容：\n> 属于回复";
  for (const quotes of [excerpts.slice(0, 1), excerpts]) {
    for (const body of ["", reply]) {
      const prompt = buildFeedbackMessage({
        userText: body,
        quotes: quotes.map((text, i) => ({ id: String(i), text })),
      });
      assert.deepEqual(splitFeedbackQuotes(prompt), { quotes, body });
    }
  }
});

test("legacy quote envelopes leave annotations, extra instructions and file paths intact", async () => {
  const { buildFeedbackMessage, splitFeedbackQuotes } = await loadModule("../src/lib/chatFeedback.ts");
  const suffix = buildFeedbackMessage({
    userText: "按周汇总。",
    textAnnotations: [{ id: "a", quote: "样本", comment: "列出数量", createdAt: 1 }],
    imageFeedbacks: [{ id: "i", sourceLabel: "chart.png", annotations: [], createdAt: 1 }],
  }) + "\n\nWorkspace files uploaded for this request:\n- /inputs/sample.csv";
  assert.deepEqual(splitFeedbackQuotes(`引用内容：\n> 旧摘录\n> 第二行\n\n${suffix}`), {
    quotes: ["旧摘录\n第二行"],
    body: suffix,
  });
});

test("plain text and incomplete quote envelopes stay literal", async () => {
  const { splitFeedbackQuotes } = await loadModule("../src/lib/chatFeedback.ts");
  for (const text of [
    "> 手写\n> 内容", "a > b", "```md\n引用内容：\n> 示例\n```",
    "说明\n\n引用内容：\n> 示例", "引用内容：\n>无空格", "引用内容：\n> ",
    "引用内容：\n> 摘录\n没有分隔", "引用片段 1：\n> 只有一条",
    "引用片段 1：\n> 第一条\n\n引用片段 3：\n> 编号跳跃",
    "文件引用（report.md）\n\n原文\n> 摘录",
  ]) {
    assert.equal(splitFeedbackQuotes(text), null, text);
  }
});

test("only the final complete upload list becomes filenames, independently of quotes", async () => {
  const { formatMessageWithFiles, splitMessageFiles, splitFeedbackQuotes } = await loadModule("../src/lib/chatFeedback.ts");
  const names = ["观测 (2).csv", "sample #1.png", "<b>report.txt", "论文.pdf"];
  const body = "引用内容：\n> 摘录\n\n示例：\n\nWorkspace files uploaded for this request:\n- /inputs/example.txt\n\n请核实。";
  const prompt = formatMessageWithFiles(body, names.map((name) => ({ path: `/inputs/${name}` })));
  assert.deepEqual(splitMessageFiles(prompt), { body, names });
  assert.deepEqual(splitFeedbackQuotes(splitMessageFiles(prompt).body)?.quotes, ["摘录"]);
  assert.equal(formatMessageWithFiles(body, []), body);
});

test("ordinary file references, invalid paths and partial lists stay untouched", async () => {
  const { splitMessageFiles } = await loadModule("../src/lib/chatFeedback.ts");
  const prefix = "查看文件\n\nWorkspace files uploaded for this request:\n";
  for (const body of [
    "/inputs/report.csv", "正文\n- /inputs/report.csv", "```text\n" + prefix + "- /inputs/demo.txt\n```",
    prefix, prefix + "- /etc/notes", prefix + "- /inputs/demo.txt\n更多正文",
    ...["", ".", "..", "../test", "a/b", "a\\b", "a\tb", "a\0b", " name"].map(
      (name) => `${prefix}- /inputs/ok.txt\n- /inputs/${name}`
    ),
  ]) {
    assert.deepEqual(splitMessageFiles(body), { body, names: [] });
  }
});

test("file feedback keeps the original excerpt, annotation, and file source in editable prompt text", async () => {
  const { buildFileFeedbackPrompt } = await loadModule("../src/lib/chatFeedback.ts");
  assert.equal(buildFileFeedbackPrompt({
    threadId: "thread-1",
    path: "reports/summary.md",
    quote: "First line\nSecond line",
    comment: "Explain the uncertainty.",
  }), "文件批注（reports/summary.md）\n\n原文\n> First line\n> Second line\n\n批注\nExplain the uncertainty.");
  assert.equal(buildFileFeedbackPrompt({
    threadId: "thread-1",
    path: "/project/inputs/reference.markdown",
    quote: "Original text",
  }), "文件引用（/project/inputs/reference.markdown）\n\n原文\n> Original text");
});

test("normalizeBoxCoords clamps to [0, 1] and handles reverse drag direction", async () => {
  const { normalizeBoxCoords } = await loadModule("../src/lib/chatFeedback.ts");
  const box = normalizeBoxCoords(0.8, 0.9, 0.2, 0.15);
  assert.deepEqual(box, { x: 0.2, y: 0.15, w: 0.6, h: 0.75 });

  const clamped = normalizeBoxCoords(-0.3, 1.4, 0.5, 0.2);
  assert.deepEqual(clamped, { x: 0, y: 0.2, w: 0.5, h: 0.8 });
});

test("buildFeedbackMessage formats quotes, multi-item text annotations, and extra notes cleanly", async () => {
  const { buildFeedbackMessage } = await loadModule("../src/lib/chatFeedback.ts");
  const msg = buildFeedbackMessage({
    userText: "整体语气再简洁一些。",
    quotes: [
      { id: "q1", text: "预测模型在 24h 窗口的 Brier Score 为 0.082。" },
    ],
    textAnnotations: [
      {
        id: "a1",
        quote: "Brier Score 为 0.082",
        comment: "请补充与气候态基线的 BSS 对比值",
        createdAt: 1,
      },
      {
        id: "a2",
        quote: "样本覆盖第 24 太阳周期",
        comment: "这里应明确起止年份（2010–2019）",
        createdAt: 2,
      },
    ],
  });

  assert.match(msg, /引用内容：\n> 预测模型在 24h 窗口的 Brier Score 为 0\.082。/);
  assert.match(msg, /请根据以下文本批注修改上述回复：/);
  assert.match(msg, /1\. 原文片段：\n> Brier Score 为 0\.082\n {3}修改意见：请补充与气候态基线的 BSS 对比值/);
  assert.match(msg, /2\. 原文片段：\n> 样本覆盖第 24 太阳周期\n {3}修改意见：这里应明确起止年份（2010–2019）/);
  assert.match(msg, /补充说明：\n整体语气再简洁一些。/);
});

test("buildFeedbackMessage formats image annotations with normalized coordinates and uploaded path", async () => {
  const { buildFeedbackMessage } = await loadModule("../src/lib/chatFeedback.ts");
  const msg = buildFeedbackMessage({
    userText: "",
    imageFeedbacks: [
      {
        id: "img1",
        sourceLabel: "outputs/flare_roc.png",
        workspacePath: "outputs/flare_roc.png",
        annotatedFilePath: "/inputs/flare_roc-annotated-20261205.png",
        annotations: [
          {
            id: "b1",
            index: 1,
            x: 0.12,
            y: 0.78,
            w: 0.35,
            h: 0.15,
            comment: "这里坐标轴字体太小",
            kind: "box",
          },
          {
            id: "b2",
            index: 2,
            x: 0.65,
            y: 0.2,
            w: 0,
            h: 0,
            comment: "图例遮挡了曲线",
            kind: "point",
          },
        ],
        createdAt: 10,
      },
    ],
  });

  assert.match(msg, /请根据以下图片批注修改图像：/);
  assert.match(msg, /- 原图引用：outputs\/flare_roc\.png/);
  assert.match(msg, /- 带标注预览图：\/inputs\/flare_roc-annotated-20261205\.png/);
  assert.match(msg, /1\. 框选区域 \[0\.120, 0\.780, 0\.350, 0\.150\]：这里坐标轴字体太小/);
  assert.match(msg, /2\. 标点 \[0\.650, 0\.200, 0\.000, 0\.000\]：图例遮挡了曲线/);
});

test("resolveWorkspaceImage preserves /be/ proxy paths and data URLs", async () => {
  const { resolveWorkspaceImage } = await loadModule("../src/lib/workspaceImage.ts");
  const beImg = resolveWorkspaceImage("/be/files/charts/solar.png", "t1");
  assert.deepEqual(beImg, { src: "/be/files/charts/solar.png", external: false });

  const dataImg = resolveWorkspaceImage("data:image/png;base64,iVBORw0KGgo=", "t1");
  assert.deepEqual(dataImg, { src: "data:image/png;base64,iVBORw0KGgo=", external: false });
});

test("hasPendingFeedback detects quotes, text annotations, and image drafts", async () => {
  const { hasPendingFeedback } = await loadModule("../src/lib/chatFeedback.ts");
  assert.equal(hasPendingFeedback(null), false);
  assert.equal(hasPendingFeedback({}), false);
  assert.equal(hasPendingFeedback({ quotes: [], textAnnotations: [], imageFeedbacks: [] }), false);
  assert.equal(hasPendingFeedback({ quotes: [{ id: "q" }] }), true);
  assert.equal(hasPendingFeedback({ textAnnotations: [{ id: "a" }] }), true);
  assert.equal(hasPendingFeedback({ imageFeedbacks: [{ id: "i" }] }), true);
});

test("explicit commands can precede quotes and annotations without changing normal order", async () => {
  const { buildFeedbackMessage, splitFeedbackQuotes, splitMessageFiles, formatMessageWithFiles } = await loadModule("../src/lib/chatFeedback.ts");
  const quotes = [{ id: "a", text: "/swarm 确认启动" }, { id: "b", text: "第一行\n第二行" }];
  const withContext = buildFeedbackMessage({
    userText: "/ swarm 先出方案", userTextFirst: true, quotes,
    textAnnotations: [{ id: "1", quote: "片段", comment: "请核对", createdAt: 1 }],
  });
  assert.equal(withContext, "/ swarm 先出方案\n\n引用片段 1：\n> /swarm 确认启动\n\n引用片段 2：\n> 第一行\n> 第二行\n\n请根据以下文本批注修改上述回复：\n1. 原文片段：\n> 片段\n   修改意见：请核对");
  assert.equal(buildFeedbackMessage({ userText: "仅解释", quotes: quotes.slice(0, 1) }), "引用内容：\n> /swarm 确认启动\n\n仅解释");
  const sent = splitMessageFiles(formatMessageWithFiles(withContext, [{ path: "/inputs/sample.csv" }]));
  assert.deepEqual(sent.names, ["sample.csv"]);
  assert.deepEqual(splitFeedbackQuotes(sent.body), {
    quotes: quotes.map(q => q.text),
    body: "/ swarm 先出方案\n\n请根据以下文本批注修改上述回复：\n1. 原文片段：\n> 片段\n   修改意见：请核对",
  });
  assert.deepEqual(splitFeedbackQuotes("/swarm 确认启动\n\n引用内容：\n> 方案"), { quotes: ["方案"], body: "/swarm 确认启动" });
  assert.equal(splitFeedbackQuotes("/swarm.md\n\n引用内容：\n> 方案"), null);
});
