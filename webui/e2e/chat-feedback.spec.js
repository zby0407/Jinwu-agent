import { test, expect } from "@playwright/test";

const THREAD_ID = "00000000-0000-4000-8000-000000000051";
const RENDER_DIR = process.env.JW_RENDER_DIR || "";

// Clean SVG chart served as image/svg+xml so Canvas compositing & visual screenshots look crisp.
const CHART_SVG_1 = `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="500" viewBox="0 0 840 500">
  <rect width="840" height="500" fill="#ffffff"/>
  <rect x="70" y="55" width="720" height="370" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5"/>
  <text x="430" y="34" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="700" fill="#0f172a">Solar Flare 24h Forecast Reliability Curve (AR 13842)</text>
  <line x1="70" y1="425" x2="790" y2="55" stroke="#94a3b8" stroke-dasharray="6 4" stroke-width="1.5"/>
  <polyline fill="none" stroke="#0284c7" stroke-width="3" points="70,420 190,375 310,305 430,240 550,175 670,115 790,72"/>
  <polyline fill="none" stroke="#ea580c" stroke-width="2.5" points="70,422 190,390 310,335 430,275 550,220 670,155 790,95"/>
  <rect x="545" y="75" width="220" height="66" rx="6" fill="#ffffff" stroke="#cbd5e1"/>
  <line x1="560" y1="98" x2="592" y2="98" stroke="#0284c7" stroke-width="3"/>
  <text x="602" y="103" font-family="sans-serif" font-size="12" fill="#0f172a">JW Ensemble (BSS=0.34)</text>
  <line x1="560" y1="122" x2="592" y2="122" stroke="#ea580c" stroke-width="2.5"/>
  <text x="602" y="127" font-family="sans-serif" font-size="12" fill="#0f172a">Climatology Baseline</text>
  <text x="430" y="472" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#475569">Predicted M1.0+ Flare Probability</text>
  <text x="24" y="240" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#475569" transform="rotate(-90 24 240)">Observed Frequency</text>
</svg>`;

const CHART_SVG_2 = `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="500" viewBox="0 0 840 500">
  <rect width="840" height="500" fill="#ffffff"/>
  <rect x="70" y="55" width="720" height="370" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5"/>
  <text x="430" y="34" text-anchor="middle" font-family="sans-serif" font-size="18" font-weight="700" fill="#0f172a">SHARP Magnetic Flux Evolution (24h Window)</text>
  <polyline fill="none" stroke="#16a34a" stroke-width="3" points="70,360 190,320 310,295 430,210 550,180 670,130 790,105"/>
  <text x="430" y="472" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#475569">UTC Hours Before Issuance</text>
</svg>`;

const HUMAN_MSG = {
  id: "msg-human-1",
  type: "human",
  content: "请总结 AR 13842 的 24 小时耀斑预测评估结果，并给出可靠性曲线图。",
};

const AI_MSG = {
  id: "msg-ai-1",
  type: "ai",
  content: [
    "## AR 13842 24 小时耀斑预测评估摘要",
    "",
    "集成模型在最近 14 天验证窗口中表现稳定，M1.0+ 耀斑的 Brier Score 为 0.082，相对气候态基线取得显著正增益。",
    "",
    "主要局限在于高活动度边缘区域样本仍偏少，建议后续结合多波段 EUV 特征进一步校准概率尾部。",
    "",
    "![可靠性曲线](outputs/flare_reliability.svg)",
    "",
    "![磁场通量演化](/be/files/sharp_flux.svg)",
  ].join("\n"),
};

async function installMockBackend(
  page,
  baseURL,
  { canSend = true, withLaterTurn = false } = {}
) {
  const origin = new URL(baseURL).origin;
  const captured = {
    sentMessages: [],
    uploadedFiles: [],
    errors: [],
    wikiCandidates: [],
    forkState: null,
    forkThreadId: null,
    forkCreateBody: null,
    forkCreateCalls: 0,
    forkDeleteCalls: 0,
    holdForkCreate: false,
    onForkCreateStarted: null,
    releaseForkCreate: null,
  };
  page.on("pageerror", (err) => captured.errors.push(err.message));

  const assistant = {
    assistant_id: "00000000-0000-4000-8000-000000000053",
    graph_id: "JW",
    name: "JW",
    metadata: { created_by: "system" },
    config: {},
    context: {},
    version: 1,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };

  const laterHuman = {
    id: "msg-human-2",
    type: "human",
    content: "后续问题：给出简短结论。",
  };
  const laterAssistant = {
    id: "msg-ai-2",
    type: "ai",
    content: "## 后续回复\n\n这是后续回复，不能进入前一条回复的 Wiki 候选或分叉。",
  };
  let messages = withLaterTurn
    ? [HUMAN_MSG, AI_MSG, laterHuman, laterAssistant]
    : [HUMAN_MSG, AI_MSG];
  captured.originalMessages = messages.map((message) => ({ ...message }));
  captured.laterAssistant = laterAssistant;

  const makeSnapshot = () => ({
    values: { messages, todos: [], files: {}, async_tasks: {} },
    next: [],
    tasks: [],
    checkpoint: { thread_id: THREAD_ID, checkpoint_ns: "", checkpoint_id: "cp-1" },
    parent_checkpoint: null,
    created_at: "2026-01-01T00:00:00.000Z",
    metadata: { source: "loop", step: 1, parents: {} },
  });

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const json = (body) => route.fulfill({ status: 200, json: body });

    if (url.origin !== origin) {
      return route.abort("blockedbyclient");
    }

    if (path === "/be/files/sharp_flux.svg") {
      return route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: CHART_SVG_2,
      });
    }

    if (path.startsWith("/be/")) {
      const apiPath = path.slice(3);
      if (method === "POST" && apiPath === "/assistants/search") return json([assistant]);
      if (method === "POST" && apiPath === "/threads/search") {
        const body = request.postDataJSON();
        if (captured.forkThreadId && body?.ids?.includes(captured.forkThreadId)) {
          return json([
            {
              thread_id: captured.forkThreadId,
              created_at: "2026-01-01T00:00:00.000Z",
              updated_at: "2026-01-02T00:00:00.000Z",
              status: "idle",
              metadata: { graph_id: "JW", project_id: "default" },
              values: captured.forkState ?? {},
              interrupts: {},
            },
          ]);
        }
        return json([
          {
            thread_id: THREAD_ID,
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T00:00:00.000Z",
            status: "idle",
            metadata: { graph_id: "JW", title: "AR 13842 耀斑预测评估" },
            values: makeSnapshot().values,
            interrupts: {},
          },
        ]);
      }
      if (method === "POST" && apiPath === "/threads") {
        captured.forkCreateCalls += 1;
        captured.forkCreateBody = request.postDataJSON();
        captured.forkThreadId = "00000000-0000-4000-8000-000000000052";
        if (captured.holdForkCreate) {
          captured.onForkCreateStarted?.();
          await new Promise((resolve) => {
            captured.releaseForkCreate = resolve;
          });
        }
        return json({
          thread_id: captured.forkThreadId,
          metadata: captured.forkCreateBody?.metadata ?? {},
        });
      }
      if (
        method === "DELETE" &&
        captured.forkThreadId &&
        apiPath === `/threads/${captured.forkThreadId}`
      ) {
        captured.forkDeleteCalls += 1;
        return json({});
      }
      if (
        method === "POST" &&
        captured.forkThreadId &&
        apiPath === `/threads/${captured.forkThreadId}/state`
      ) {
        const body = request.postDataJSON();
        captured.forkState = body?.values ?? body;
        return json({
          checkpoint: {
            thread_id: captured.forkThreadId,
            checkpoint_id: "fork-cp-1",
          },
        });
      }
      if (
        method === "GET" &&
        captured.forkThreadId &&
        apiPath === `/threads/${captured.forkThreadId}/state`
      ) {
        return json({ values: captured.forkState, checkpoint: { checkpoint_id: "fork-cp-1" } });
      }
      if (
        method === "GET" &&
        captured.forkThreadId &&
        apiPath === `/threads/${captured.forkThreadId}`
      ) {
        return json({
          thread_id: captured.forkThreadId,
          status: "idle",
          metadata: { graph_id: "JW", project_id: "default" },
          values: captured.forkState,
          interrupts: {},
        });
      }
      if (method === "GET" && apiPath === `/threads/${THREAD_ID}/state`) return json(makeSnapshot());
      if (method === "GET" && apiPath === `/threads/${THREAD_ID}`) {
        return json({
          thread_id: THREAD_ID,
          status: "idle",
          metadata: { graph_id: "JW", title: "AR 13842 耀斑预测评估" },
          values: makeSnapshot().values,
          interrupts: {},
        });
      }
      if (method === "GET" && apiPath === `/threads/${THREAD_ID}/runs`) return json([]);
      if (method === "POST" && apiPath === `/threads/${THREAD_ID}/history`) {
        const firstReplySnapshot = {
          ...makeSnapshot(),
          values: {
            messages: [HUMAN_MSG, AI_MSG],
            todos: [],
            files: {},
            async_tasks: {},
          },
          checkpoint: {
            thread_id: THREAD_ID,
            checkpoint_ns: "",
            checkpoint_id: "cp-after-first-reply",
          },
        };
        return json([makeSnapshot(), firstReplySnapshot]);
      }
      if (method === "POST" && apiPath === `/threads/${THREAD_ID}/runs/stream`) {
        const body = request.postDataJSON();
        const incoming = body?.input?.messages?.[0]?.content ?? "";
        captured.sentMessages.push(incoming);
        const userMsg = {
          id: `msg-human-${captured.sentMessages.length + 1}`,
          type: "human",
          content: incoming,
        };
        const replyMsg = {
          id: `msg-ai-${captured.sentMessages.length + 1}`,
          type: "ai",
          content: "已收到您的批注与修改意见，正在按要求更新报告与图表。",
        };
        messages = [...messages, userMsg, replyMsg];
        const sse = `event: values\ndata: ${JSON.stringify({ messages, todos: [], files: {}, async_tasks: {} })}\n\n`;
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream",
          headers: { "Cache-Control": "no-cache" },
          body: sse,
        });
      }
      if (apiPath === "/api/models") return json({ entries: [], default: null });
      if (apiPath === "/api/runtime-status") {
        return json({
          backendReady: true,
          canSend,
          elapsedMs: 0,
          agentRuntime: "deepagents",
        });
      }
      if (method === "POST" && apiPath === "/api/kb/entries") {
        captured.wikiCandidates.push(request.postDataJSON());
        return json({ entry: { id: `candidate-${captured.wikiCandidates.length}` } });
      }
      if (apiPath === "/api/solar-live/overview") {
        const unavailable = { status: "error", error: "fixture" };
        return json({ status: "partial", xray: unavailable, flares: unavailable, protons: unavailable, regions: unavailable, images: {} });
      }
      if (apiPath === "/runs/crons/search") return json([]);
      if (apiPath === "/info") return json({ version: "e2e" });
      if (apiPath === "/api/coding-plan-usage") return json({ available: false });
      return json({});
    }

    if (path === "/api/workspace/file") {
      return route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: CHART_SVG_1,
      });
    }
    if (path === "/api/workspace/bind" && method === "POST") {
      return json({ binding: { workspace: "/tmp/jw-e2e-workspace" } });
    }
    if (path === "/api/workspace/upload" && method === "POST") {
      const contentType = request.headers()["content-type"] || "";
      const uploadedName = `flare_reliability-annotated-${captured.uploadedFiles.length + 1}.png`;
      captured.uploadedFiles.push({ contentType, name: uploadedName });
      return json({
        files: [
          {
            name: uploadedName,
            path: `/inputs/${uploadedName}`,
            size: 18420,
          },
        ],
      });
    }
    if (path === "/api/workspace") {
      return json({ dir: "/tmp/jw-e2e-workspace", entries: [] });
    }
    if (path === "/api/jw-config") return json({ desktopManaged: false });
    if (path === "/api/model-config") {
      return json({ ok: true, available: true, configured: false, schema: [], credentialProviders: [] });
    }
    if (path.startsWith("/api/memory") || path.startsWith("/api/skills") || path.startsWith("/api/solar-cycle")) {
      return json({ entries: [], items: [] });
    }

    return route.continue();
  });

  return captured;
}

async function selectTextInParagraph(page, substring) {
  await page.evaluate((target) => {
    const scope = document.querySelector("[data-jw-assistant-selectable='true']");
    if (!scope) throw new Error("Missing assistant selectable scope");
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const text = node.textContent || "";
      const idx = text.indexOf(target);
      if (idx >= 0) {
        node.parentElement?.scrollIntoView({ block: "center", behavior: "instant" });
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, idx + target.length);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        const rect = range.getBoundingClientRect();
        document.dispatchEvent(
          new MouseEvent("mouseup", {
            bubbles: true,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
          })
        );
        return;
      }
    }
    throw new Error(`Text not found: ${target}`);
  }, substring);
}

test("text selection popover (copy / quote / multi-annotation send) & image lightbox annotation handback", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const captured = await installMockBackend(page, baseURL);

  await page.goto(`/?threadId=${THREAD_ID}`);
  await expect(
    page.getByRole("heading", { name: "AR 13842 24 小时耀斑预测评估摘要" })
  ).toBeVisible();
  // Wait for both inline images to finish decoding so stick-to-bottom stops adjusting scroll position.
  await expect(page.locator("img[alt='可靠性曲线']").first()).toBeVisible();
  await expect(page.locator("img[alt='磁场通量演化']").first()).toBeVisible();
  await page.waitForTimeout(300);

  // 1. Select text inside agent message -> Selection popover appears with Copy / Quote / Annotate
  await selectTextInParagraph(page, "Brier Score 为 0.082");
  const popover = page.locator("[data-jw-selection-popover='true']");
  await expect(popover).toBeVisible();
  await expect(popover.locator("[data-jw-selection-action='copy']")).toBeVisible();
  await expect(popover.locator("[data-jw-selection-action='quote']")).toBeVisible();
  await expect(popover.locator("[data-jw-selection-action='annotate']")).toBeVisible();

  // Test Copy action feedback
  await popover.locator("[data-jw-selection-action='copy']").click();
  await expect(popover.getByText("已复制")).toBeVisible();
  await expect(popover).toBeHidden();

  // Test Quote action -> adds quote card to pending bar without overwriting user input
  const composer = page.getByRole("textbox", { name: "消息" });
  await composer.fill("另外请附上置信区间。");
  await selectTextInParagraph(page, "相对气候态基线取得显著正增益");
  await expect(popover).toBeVisible();
  await popover.locator("[data-jw-selection-action='quote']").click();
  await expect(page.locator("[data-jw-pending-quote='true']")).toHaveCount(1);
  await expect(composer).toHaveValue("另外请附上置信区间。");

  // Test adding two annotations across different excerpts
  await selectTextInParagraph(page, "Brier Score 为 0.082");
  await expect(popover).toBeVisible();
  await popover.locator("[data-jw-selection-action='annotate']").click();
  await popover.getByLabel("批注内容").fill("请补充与气候态基线的 BSS 数值对比");
  await popover.locator("[data-jw-annotation-submit='true']").click();

  await selectTextInParagraph(page, "高活动度边缘区域样本仍偏少");
  await expect(popover).toBeVisible();
  await popover.locator("[data-jw-selection-action='annotate']").click();
  await popover.getByLabel("批注内容").fill("请注明具体样本数量 N 和覆盖年份");
  await popover.locator("[data-jw-annotation-submit='true']").click();

  await expect(page.locator("[data-jw-pending-annotation='true']")).toHaveCount(2);

  // Re-select a phrase so visual render captures BOTH the floating selection toolbar AND the pending annotations bar
  await selectTextInParagraph(page, "进一步校准概率尾部");
  await expect(popover).toBeVisible();
  if (RENDER_DIR) {
    await page.screenshot({
      path: `${RENDER_DIR}/01-selection-popover-and-annotations.png`,
      fullPage: false,
    });
  }
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();

  // Click one-click hand-back button -> structured prompt sent to backend
  await page.locator("[data-jw-send-annotations='true']").click();
  await expect.poll(() => captured.sentMessages.length).toBe(1);
  const firstSent = captured.sentMessages[0];
  expect(firstSent).toContain("引用内容：");
  expect(firstSent).toContain("请根据以下文本批注修改上述回复：");
  expect(firstSent).toContain("请补充与气候态基线的 BSS 数值对比");
  expect(firstSent).toContain("请注明具体样本数量 N 和覆盖年份");
  expect(firstSent).toContain("补充说明：\n另外请附上置信区间。");
  await expect(page.locator("[data-jw-pending-feedback-bar='true']")).toBeHidden();

  // 2. Click agent image -> opens Lightbox with gallery navigation & zoom
  const firstImage = page.locator("img[alt='可靠性曲线']").first();
  await expect(firstImage).toBeVisible();
  await firstImage.click();

  const lightbox = page.locator("[data-jw-image-lightbox='true']");
  await expect(lightbox).toBeVisible();
  await expect(lightbox.getByText("1 / 2")).toBeVisible();

  // Verify gallery next/prev
  await lightbox.getByLabel("下一张图片").click();
  await expect(lightbox.getByText("2 / 2")).toBeVisible();
  await lightbox.getByLabel("上一张图片").click();
  await expect(lightbox.getByText("1 / 2")).toBeVisible();

  // Verify zoom controls
  await lightbox.getByRole("button", { name: "放大", exact: true }).click();
  await expect(lightbox.locator("[data-jw-lightbox-zoom='true']")).toHaveText("125%");
  await lightbox.getByRole("button", { name: "适配窗口", exact: true }).click();
  await expect(lightbox.locator("[data-jw-lightbox-zoom='true']")).toHaveText("100%");

  // Switch to Box annotation mode and draw two boxes
  await lightbox.locator("[data-jw-lightbox-tool='box']").click();
  const overlay = lightbox.locator("[data-jw-lightbox-overlay='true']");
  const bounds = await overlay.boundingBox();
  expect(bounds).not.toBeNull();

  // Box 1: bottom axis label
  await page.mouse.move(bounds.x + bounds.width * 0.28, bounds.y + bounds.height * 0.86);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.72, bounds.y + bounds.height * 0.97, { steps: 6 });
  await page.mouse.up();
  await lightbox.locator("[data-jw-lightbox-comment='1']").fill("坐标轴字体太小，请放大到 14pt 并加粗");

  // Box 2: legend box
  await page.mouse.move(bounds.x + bounds.width * 0.63, bounds.y + bounds.height * 0.13);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.93, bounds.y + bounds.height * 0.30, { steps: 6 });
  await page.mouse.up();
  await lightbox.locator("[data-jw-lightbox-comment='2']").fill("图例偏右上且略遮挡曲线，请移到左上角空白区");

  await expect(lightbox.locator("[data-jw-lightbox-box='1']")).toBeVisible();
  await expect(lightbox.locator("[data-jw-lightbox-box='2']")).toBeVisible();

  if (RENDER_DIR) {
    await page.screenshot({
      path: `${RENDER_DIR}/02-image-lightbox-annotation.png`,
      fullPage: false,
    });
  }

  // Hand back annotated image to composer (uploads PNG + adds pending image feedback)
  await lightbox.locator("[data-jw-lightbox-attach='true']").click();
  await expect(lightbox).toBeHidden();
  await expect.poll(() => captured.uploadedFiles.length).toBe(1);
  await expect(page.locator("[data-jw-pending-image-feedback='true']")).toBeVisible();
  await expect(page.getByLabel("已附加文件")).toBeVisible();

  if (RENDER_DIR) {
    await page.screenshot({
      path: `${RENDER_DIR}/03-image-feedback-in-composer.png`,
      fullPage: false,
    });
  }

  // Send the image feedback to agent and verify structured instructions + uploaded file path
  await page.locator("[data-jw-send-annotations='true']").click();
  await expect.poll(() => captured.sentMessages.length).toBe(2);
  const secondSent = captured.sentMessages[1];
  expect(secondSent).toContain("请根据以下图片批注修改图像：");
  expect(secondSent).toContain("outputs/flare_reliability.svg");
  expect(secondSent).toContain("/inputs/flare_reliability-annotated-1.png");
  expect(secondSent).toContain("坐标轴字体太小，请放大到 14pt 并加粗");
  expect(secondSent).toContain("图例偏右上且略遮挡曲线，请移到左上角空白区");
  expect(secondSent).toContain("Workspace files uploaded for this request:");
  expect(captured.errors).toEqual([]);
});

test("each assistant reply has scoped Wiki and copy actions", async ({
  page,
  baseURL,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const captured = await installMockBackend(page, baseURL, {
    withLaterTurn: true,
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await expect(page.getByRole("heading", { name: "后续回复" })).toBeVisible();

  const firstReply = page.locator(`[data-message-id="msg-ai-1"]`);
  await expect(
    firstReply.getByRole("button", { name: "复制消息" })
  ).toBeVisible();
  await expect(
    firstReply.getByRole("button", { name: "沉淀到 LLM Wiki" })
  ).toBeVisible();
  await expect(
    firstReply.getByRole("button", { name: "从此回复分叉对话" })
  ).toBeVisible();
  await expect(
    page.getByText(/是否将本条解释沉淀/)
  ).toHaveCount(0);

  await firstReply.getByRole("button", { name: "复制消息" }).click();
  await expect(
    firstReply.getByRole("button", { name: "已复制" })
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    AI_MSG.content
  );
  await firstReply
    .getByRole("button", { name: "沉淀到 LLM Wiki" })
    .evaluate((button) => {
      button.click();
      button.click();
    });
  await expect.poll(() => captured.wikiCandidates.length).toBe(1);
  const candidate = captured.wikiCandidates[0];
  expect(candidate.source_ref).toBe(`chat:${THREAD_ID}:msg-ai-1`);
  expect(candidate.content.physical_notes).toBe(AI_MSG.content);
  expect(candidate.content.physical_notes).not.toContain("后续回复");
  const secondReply = page.locator(`[data-message-id="msg-ai-2"]`);
  await secondReply.getByRole("button", { name: "沉淀到 LLM Wiki" }).click();
  await expect.poll(() => captured.wikiCandidates.length).toBe(2);
  expect(captured.wikiCandidates[1].source_ref).toBe(
    `chat:${THREAD_ID}:msg-ai-2`
  );
  expect(captured.wikiCandidates[1].content.physical_notes).toBe(
    captured.laterAssistant.content
  );

  if (RENDER_DIR) {
    const actionRow = firstReply.locator("div.mt-1.flex.items-center.gap-1");
    await actionRow.evaluate((element) =>
      element.scrollIntoView({ block: "center" })
    );
    const bounds = await actionRow.boundingBox();
    const viewport = page.viewportSize();
    if (bounds && viewport) {
      const x = Math.max(0, bounds.x - 14);
      const y = Math.max(0, bounds.y - 48);
      await page.screenshot({
        path: `${RENDER_DIR}/assistant-message-actions.png`,
        clip: {
          x,
          y,
          width: Math.min(bounds.width + 28, viewport.width - x),
          height: Math.min(bounds.height + 62, viewport.height - y),
        },
      });
    }
  }
  expect(captured.errors).toEqual([]);
});

test("fork uses the selected assistant checkpoint and switches threads", async ({
  page,
  baseURL,
}) => {
  const captured = await installMockBackend(page, baseURL, {
    withLaterTurn: true,
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await expect(page.getByRole("heading", { name: "后续回复" })).toBeVisible();

  const firstReply = page.locator(`[data-message-id="msg-ai-1"]`);
  await firstReply
    .getByRole("button", { name: "从此回复分叉对话" })
    .click();
  await expect.poll(() => captured.forkState).not.toBeNull();
  await expect(page).toHaveURL(/threadId=00000000-0000-4000-8000-000000000052/);

  expect(captured.forkState.messages.map((message) => message.id)).toEqual([
    "msg-human-1",
    "msg-ai-1",
  ]);
  expect(captured.forkCreateBody.metadata).toMatchObject({
    graph_id: "JW",
    project_id: "default",
  });
  expect(captured.forkCreateCalls).toBe(1);
  expect(JSON.stringify(captured.forkCreateBody.metadata)).not.toContain("secret");
  expect(captured.originalMessages.map((message) => message.id)).toEqual([
    "msg-human-1",
    "msg-ai-1",
    "msg-human-2",
    "msg-ai-2",
  ]);
  await expect(page.getByText(/这是后续回复/)).toHaveCount(0);
  expect(captured.errors).toEqual([]);
});

test("a late fork result is discarded after switching sessions", async ({
  page,
  baseURL,
}) => {
  const captured = await installMockBackend(page, baseURL, {
    withLaterTurn: true,
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await expect(page.getByRole("heading", { name: "后续回复" })).toBeVisible();

  captured.holdForkCreate = true;
  const forkCreateStarted = new Promise((resolve) => {
    captured.onForkCreateStarted = resolve;
  });
  await page
    .locator(`[data-message-id="msg-ai-1"]`)
    .getByRole("button", { name: "从此回复分叉对话" })
    .evaluate((button) => button.click());
  await forkCreateStarted;

  await page
    .getByRole("complementary", { name: "研究会话" })
    .getByRole("button", { name: "开始新实验" })
    .click();
  await expect(page).not.toHaveURL(/threadId=/);
  captured.releaseForkCreate?.();
  await expect.poll(() => captured.forkDeleteCalls).toBe(1);
  await expect(page).not.toHaveURL(/threadId=/);
  expect(captured.errors).toEqual([]);
});

async function openMessages(page, baseURL) {
  await page.goto(`/?threadId=${THREAD_ID}`);
  await expect(
    page.getByRole("heading", { name: "AR 13842 24 小时耀斑预测评估摘要" })
  ).toBeVisible();
  await expect(page.locator("img[alt='可靠性曲线']").first()).toBeVisible();
  await page.waitForTimeout(300);
}

async function addAnnotation(page, quoteText, comment) {
  const popover = page.locator("[data-jw-selection-popover='true']");
  await selectTextInParagraph(page, quoteText);
  await expect(popover).toBeVisible();
  await popover.locator("[data-jw-selection-action='annotate']").click();
  await popover.getByLabel("批注内容").fill(comment);
  await popover.locator("[data-jw-annotation-submit='true']").click();
}

// Codex review 4811305110: sends from the composer (button or Enter) must run
// through buildFeedbackMessage instead of posting the bare text.
test("composer send button and Enter carry pending quotes and annotations", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const captured = await installMockBackend(page, baseURL);
  await openMessages(page, baseURL);

  const composer = page.getByRole("textbox", { name: "消息" });
  const popover = page.locator("[data-jw-selection-popover='true']");
  const pendingBar = page.locator("[data-jw-pending-feedback-bar='true']");

  // Text + quote → click the send button.
  await composer.fill("请补充说明。");
  await selectTextInParagraph(page, "Brier Score 为 0.082");
  await expect(popover).toBeVisible();
  await popover.locator("[data-jw-selection-action='quote']").click();
  await expect(page.locator("[data-jw-pending-quote='true']")).toHaveCount(1);

  await page.locator("[data-jw-composer-send='true']").click();
  await expect.poll(() => captured.sentMessages.length).toBe(1);
  expect(captured.sentMessages[0]).toContain("引用内容：");
  expect(captured.sentMessages[0]).toContain("> Brier Score 为 0.082");
  expect(captured.sentMessages[0]).toContain("请补充说明。");
  await expect(pendingBar).toBeHidden();

  // Text + annotation → press Enter.
  await composer.fill("再补一条说明。");
  await addAnnotation(page, "高活动度边缘区域样本仍偏少", "请注明具体样本数量与覆盖年份");
  await expect(page.locator("[data-jw-pending-annotation='true']")).toHaveCount(1);

  await composer.press("Enter");
  await expect.poll(() => captured.sentMessages.length).toBe(2);
  const second = captured.sentMessages[1];
  expect(second).toContain("请根据以下文本批注修改上述回复：");
  expect(second).toContain("> 高活动度边缘区域样本仍偏少");
  expect(second).toContain("请注明具体样本数量与覆盖年份");
  expect(second).toContain("补充说明：\n再补一条说明。");
  await expect(pendingBar).toBeHidden();
  expect(captured.errors).toEqual([]);
});

// Codex review 4811305114: an immediate handback that cannot be sent must keep
// the annotations instead of reporting success and dropping them.
test("blocked immediate image handback keeps the drawn annotations", async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const captured = await installMockBackend(page, baseURL, { canSend: false });
  await openMessages(page, baseURL);

  await page.locator("img[alt='可靠性曲线']").first().click();
  const lightbox = page.locator("[data-jw-image-lightbox='true']");
  await expect(lightbox).toBeVisible();

  await lightbox.locator("[data-jw-lightbox-tool='box']").click();
  const overlay = lightbox.locator("[data-jw-lightbox-overlay='true']");
  const bounds = await overlay.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds.x + bounds.width * 0.3, bounds.y + bounds.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.7, bounds.y + bounds.height * 0.95, { steps: 6 });
  await page.mouse.up();
  await lightbox.locator("[data-jw-lightbox-comment='1']").fill("坐标轴字体太小");

  await lightbox.locator("[data-jw-lightbox-send-now='true']").click();

  // Nothing was sent, yet the annotation survives in the pending bar.
  await expect(lightbox).toBeHidden();
  expect(captured.sentMessages.length).toBe(0);
  const pendingImage = page.locator("[data-jw-pending-image-feedback='true']");
  await expect(pendingImage).toBeVisible();
  await expect(pendingImage).toContainText("坐标轴字体太小");
  expect(captured.errors).toEqual([]);
});
