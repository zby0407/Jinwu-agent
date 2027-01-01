import { test, expect } from "@playwright/test";

const THREAD_ID = "00000000-0000-4000-8000-000000000061";
const CONFIG = { deploymentUrl: "/be", assistantId: "JW" };
const SHOTS = process.env.SW015_SCREENSHOTS || process.env.SW011_SCREENSHOTS;

const MARKDOWN = [
  "# 太阳周期 25 峰值报告",
  "",
  "预测峰值平滑黑子数 **138 ± 12**，基线为 SILSO v2.0。",
  "",
  "- 数据窗口：2019-01 至 2026-11",
  "- 模型：梯度提升树 + 残差校正",
].join("\n");
const SOURCE = "import numpy as np\n\nprint('peak', 138)\n";
const EMPTY_FILE = "";
const BROKEN_ERROR = "读取 work/broken.md 失败。";

const ROOT_ENTRIES = [
  {
    name: "deliverables",
    path: "deliverables",
    type: "dir",
    size: 0,
    mtime: Date.parse("2026-12-08T09:30:00+08:00"),
    ext: "",
  },
  {
    name: "analysis.py",
    path: "analysis.py",
    type: "file",
    size: 1200,
    mtime: Date.parse("2026-12-08T09:20:00+08:00"),
    ext: "py",
  },
  {
    name: "broken.md",
    path: "work/broken.md",
    type: "file",
    size: 20,
    mtime: Date.parse("2026-12-08T09:10:00+08:00"),
    ext: "md",
  },
  {
    name: "empty.txt",
    path: "work/empty.txt",
    type: "file",
    size: 0,
    mtime: Date.parse("2026-12-08T09:05:00+08:00"),
    ext: "txt",
  },
];
const DELIVERABLE_ENTRIES = [
  {
    name: "report.md",
    path: "deliverables/report.md",
    type: "file",
    size: 2048,
    mtime: Date.parse("2026-12-08T09:40:00+08:00"),
    ext: "md",
  },
];
const FILE_BODIES = {
  "deliverables/report.md": MARKDOWN,
  "analysis.py": SOURCE,
  "work/empty.txt": EMPTY_FILE,
};

async function mockBackend(page) {
  const requests = { files: [], sentMessages: [], runtime: "deepagents", items: [] };
  const json = (route, body, status = 200) =>
    route.fulfill({ status, json: body });

  await page.route("**/api/jw-config", (route) =>
    route.fulfill({ json: { desktopManaged: false } })
  );
  await page.route("**/api/workspace**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/workspace/bind") {
      return json(route, { binding: { workspace: "/fixture/task" } });
    }
    if (route.request().method() !== "GET") {
      return route.fulfill({ status: 405, json: { error: "read-only fixture" } });
    }
    if (url.pathname === "/api/workspace") {
      if (url.searchParams.get("recursive") === "1") {
        return route.fulfill({
          json: {
            entries: [...ROOT_ENTRIES, ...DELIVERABLE_ENTRIES],
            truncated: false,
          },
        });
      }
      const path = url.searchParams.get("path") ?? "";
      return route.fulfill({
        json: {
          dir: "/fixture",
          entries: path === "deliverables" ? DELIVERABLE_ENTRIES : ROOT_ENTRIES,
        },
      });
    }
    if (url.pathname === "/api/workspace/git") {
      return route.fulfill({ json: { enabled: false } });
    }
    if (url.pathname === "/api/workspace/artifacts") {
      return route.fulfill({
        json: {
          artifacts: [
            {
              path: "deliverables/report.md",
              name: "report.md",
              ext: "md",
              size: 2048,
              mtime: Date.parse("2026-12-08T09:40:00+08:00"),
              category: "documents",
              source: "deliverables",
            },
          ],
          truncated: false,
        },
      });
    }
    if (url.pathname === "/api/workspace/file") {
      const path = url.searchParams.get("path") ?? "";
      requests.files.push(path);
      if (path === "work/broken.md") {
        return route.fulfill({ status: 500, json: { error: BROKEN_ERROR } });
      }
      const body = FILE_BODIES[path] ?? "";
      return route.fulfill({
        status: 200,
        contentType: "text/plain; charset=utf-8",
        headers: {
          "Content-Disposition": `inline; filename="${path.split("/").pop()}"`,
        },
        body,
      });
    }
    return route.fulfill({ status: 404, json: { error: "not mocked" } });
  });
  await page.route("**/be/**", (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/be/, "");
    if (path === "/api/runtime-status") {
      return route.fulfill({
        json: { backendReady: true, canSend: true, agentRuntime: requests.runtime, elapsedMs: 0 },
      });
    }
    if (path === "/info") return route.fulfill({ json: { version: "test" } });
    if (path === "/ok") return route.fulfill({ json: { ok: true } });
    if (path === "/api/codex/threads/list") {
      return json(route, { threads: [{ id: THREAD_ID, status: "idle", title: "太阳周期 25 峰值实验" }] });
    }
    if (path === `/api/codex/threads/${THREAD_ID}`) {
      return json(route, { messages: [], items: requests.items, pendingApprovals: [], turnStatuses: {}, activeTurnId: null });
    }
    if (path === `/api/codex/threads/${THREAD_ID}/events`) {
      return route.fulfill({ contentType: "text/event-stream", body: "retry: 60000\n\n" });
    }
    if (path === "/api/codex/turns") {
      requests.sentMessages.push(route.request().postDataJSON().text);
      return json(route, { threadId: THREAD_ID, turnId: "fixture-turn" });
    }
    if (path === `/threads/${THREAD_ID}/runs/stream`) {
      const incoming = route.request().postDataJSON().input.messages[0].content;
      requests.sentMessages.push(incoming);
      return route.fulfill({
        contentType: "text/event-stream",
        body: `event: values\ndata: ${JSON.stringify({ messages: [{ id: "fixture-user", type: "human", content: incoming }] })}\n\n`,
      });
    }
    if (path === "/api/models") {
      return route.fulfill({
        json: {
          entries: [
            { name: "claude-sonnet-4-6", model_id: "claude-sonnet-4-6", provider: "anthropic" },
          ],
          default: { name: "claude-sonnet-4-6", provider: "anthropic" },
        },
      });
    }
    if (path === "/threads/search") {
      return route.fulfill({
        json: [
          {
            thread_id: THREAD_ID,
            created_at: "2026-12-08T01:00:00Z",
            updated_at: "2026-12-08T01:30:00Z",
            status: "idle",
            metadata: { title: "太阳周期 25 峰值实验", graph_id: "JW" },
          },
        ],
      });
    }
    if (path === "/assistants/search") {
      return route.fulfill({
        json: [
          {
            assistant_id: "00000000-0000-4000-8000-000000000003",
            graph_id: "JW",
            name: "JW",
            metadata: { created_by: "system" },
            config: {},
            context: {},
            version: 1,
            created_at: "2026-01-01T00:00:00.000Z",
            updated_at: "2026-01-01T00:00:00.000Z",
          },
        ],
      });
    }
    if (path === `/threads/${THREAD_ID}/history`) {
      return route.fulfill({
        json: [
          {
            values: {
              messages: [
                { id: "m1", type: "human", content: "整理太阳周期 25 峰值预测报告" },
                { id: "m2", type: "ai", content: "预测已完成，报告写入 `deliverables/report.md`。" },
              ],
            },
          },
        ],
      });
    }
    if (path === `/threads/${THREAD_ID}/state`) {
      return route.fulfill({
        json: {
          values: {
            messages: [
              { id: "m1", type: "human", content: "整理太阳周期 25 峰值预测报告" },
              { id: "m2", type: "ai", content: "预测已完成，报告写入 `deliverables/report.md`。" },
            ],
          },
        },
      });
    }
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/research-review/status", (route) =>
    route.fulfill({ json: { active: false } })
  );
  await page.route("**/api/memory**", (route) => route.fulfill({ json: [] }));
  await page.addInitScript(
    (value) => localStorage.setItem("jw-config", JSON.stringify(value)),
    CONFIG
  );
  return requests;
}

const drawer = (page) => page.locator(".chat-workspace-dock");
const readingShots = process.env.MARKDOWN_READING_SHOTS;

async function toggleReading(page, preview) {
  await preview.getByRole("button", { name: "全屏", exact: true }).click();
  await expect(preview.getByRole("button", { name: "退出全屏" })).toBeVisible();
  const { width, height } = page.viewportSize();
  expect(await preview.boundingBox()).toEqual({ x: 0, y: 0, width, height });
  expect(await preview.evaluate(el => [4, innerWidth - 4].every(x =>
    [4, innerHeight - 4].every(y => el.contains(document.elementFromPoint(x, y)))))).toBe(true);
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
let backend;

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-08T12:00:00+08:00"));
  backend = await mockBackend(page);
});

test("project files survive a session switch and preview the chosen source only", async ({ page }) => {
  const second = "00000000-0000-4000-8000-000000000062";
  const other = "00000000-0000-4000-8000-000000000063";
  const navigate = (id) => page.evaluate((next) => {
    const url = new URL(location.href);
    url.searchParams.set("threadId", next);
    history.pushState(null, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, id);
  await page.route("**/api/workspace?**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get("scope") !== "project") return route.fallback();
    if (query.get("threadId") === other) {
      return route.fulfill({ json: { projectId: "beta", entries: [] } });
    }
    const file = DELIVERABLE_ENTRIES[0];
    const entries = query.get("path") === "deliverables" || query.has("recursive")
      ? [
        { ...file, sourceRun: "shared", sourceLabel: "项目共享" },
        { ...file, sourceRun: "old", sourceLabel: "历史记录", readOnly: true },
      ]
      : [ROOT_ENTRIES[0]];
    return route.fulfill({ json: { projectId: "alpha", entries } });
  });
  await page.route("**/api/workspace/file?**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({ body: `${query.get("threadId")} / ${query.get("sourceRun")}\n\n[附录](appendix.MARKDOWN)` });
  });
  await page.goto(`/?threadId=${THREAD_ID}&inspector=1&inspectorTab=workspace`);
  const panel = page.getByRole("tabpanel", { name: "工作区" });
  await panel.getByText("deliverables", { exact: true }).click();
  await expect(panel.getByText("report.md")).toHaveCount(2);
  await navigate(second);
  await panel.getByText("历史记录", { exact: true }).click();
  await expect(drawer(page).getByRole("tabpanel").getByText(`${second} / old`)).toBeVisible();
  await expect(drawer(page).getByRole("button", { name: "删除" })).toHaveCount(0);
  await drawer(page).getByRole("button", { name: "附录" }).click();
  const appendix = drawer(page).getByRole("region", { name: "文件预览 deliverables/appendix.MARKDOWN" });
  await expect(appendix.getByText(`${second} / old`)).toBeVisible();
  await expect(appendix.getByRole("button", { name: "编辑文件" })).toHaveCount(0);
  await toggleReading(page, appendix);
  await expect(appendix.getByRole("button", { name: "编辑文件" })).toHaveCount(0);
  const href = await appendix.getByRole("link", { name: "下载" }).getAttribute("href");
  expect(Object.fromEntries(new URL(href, page.url()).searchParams)).toEqual({
    threadId: second, sourceRun: "old", path: "deliverables/appendix.MARKDOWN", download: "1",
  });
  await page.keyboard.press("Escape");
  await appendix.getByRole("button", { name: "关闭预览" }).click();
  await expect(drawer(page).getByRole("tabpanel").getByText(`${second} / old`)).toBeVisible();
  await drawer(page).getByRole("button", { name: "关闭预览" }).click();
  await panel.getByRole("button", { name: "按类型" }).click();
  await panel.getByText(/项目共享 \/ deliverables/).click();
  await expect(drawer(page).getByRole("tabpanel").getByText(`${second} / shared`)).toBeVisible();
  await navigate(other);
  await expect(panel.getByText("项目文件 · beta")).toBeVisible();
  await expect(panel.getByText("工作区中暂无文件")).toBeVisible();
  await expect(panel.getByText(/report\.md|历史记录/)).toHaveCount(0);
});

test("file links switch in place, returning to the active inspector without opening external links", async ({ page }) => {
  backend.runtime = "codex";
  backend.items.push({
    id: "m2", type: "agentMessage", turnId: "turn-1", phase: "final",
    text: "[本次报告](deliverables/solar%20peak.MARKDOWN#结果) · `/memories/profile/notes.MD` · [参考资料](https://example.org/notes.md) · `./analysis.py`",
  });
  await page.route("**/api/workspace/file?**", route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get("path") !== "deliverables/solar peak.MARKDOWN") return route.fallback();
    return route.fulfill({ body: "# 报告正文\n\n[下一个](report.md)" });
  });
  await page.route("**/api/memory?path=profile%2Fnotes.MD", route => route.fulfill({ json: { content: "# 记忆正文" } }));
  await page.goto(`/?threadId=${THREAD_ID}&inspector=1&inspectorTab=git`);
  const tab = drawer(page).getByRole("tab", { name: "git" });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("link", { name: "参考资料" })).toHaveAttribute("href", "https://example.org/notes.md");
  await page.getByRole("button", { name: "本次报告" }).click();
  await expect(drawer(page).getByRole("heading", { name: "报告正文" })).toBeVisible();
  await drawer(page).getByRole("button", { name: "下一个" }).click();
  await expect(drawer(page).getByRole("heading", { name: "太阳周期 25 峰值报告" })).toBeVisible();
  await page.getByTitle("打开 /memories/profile/notes.MD").click();
  await expect(drawer(page).getByRole("heading", { name: "记忆正文" })).toBeVisible();
  const memory = drawer(page).getByRole("region", { name: /文件预览 .*notes.MD/ });
  await toggleReading(page, memory);
  await memory.getByRole("button", { name: "退出全屏" }).click();
  await expect(drawer(page).getByRole("button", { name: "编辑文件" })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(page.context().pages()).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(drawer(page).getByRole("tab", { name: "report.md", exact: true })).toHaveAttribute("aria-selected", "true");
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await page.getByTitle("打开 ./analysis.py").click();
  await expect(drawer(page).getByRole("tabpanel")).toContainText("import numpy");
});

test("workbench banner and inbox preview the same cron run without exposing the chat workspace", async ({ page }) => {
  await page.route("**/be/api/solar-live/overview", route => route.fulfill({ status: 503, json: {} }));
  await page.route("**/be/api/data-sources", route => route.fulfill({ json: { sources: [] } }));
  await page.route("**/be/api/cron/messages?**", route => route.fulfill({ json: { messages: [{
    runId: "run-42", jobName: "观测周报", status: "completed", feedback: "完成",
    deliverables: [{ name: "weekly/summary.MD", size: 64 }, { name: "weekly/info.txt", size: 20 }],
  }] } }));
  await page.route("**/be/api/cron/runs/run-42/file?**", route => route.fulfill({ body: "# 周报内容" }));
  await page.goto("/?view=home");
  for (const feed of ["会话记录", "消息"]) {
    await page.getByRole("tab", { name: new RegExp(feed) }).click();
    await page.getByRole("button", { name: /summary.MD/ }).click();
    await expect(drawer(page).getByRole("heading", { name: "周报内容" })).toBeVisible();
    await toggleReading(page, drawer(page).getByRole("region", { name: /文件预览 .*summary.MD/ }));
    await page.keyboard.press("Escape");
    await expect(drawer(page).getByRole("link", { name: "下载" })).toHaveAttribute("href", /\/be\/api\/cron\/runs\/run-42\/file\?path=weekly%2Fsummary.MD&download=1/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(/view=home/);
    await drawer(page).getByRole("button", { name: "关闭预览" }).click();
    await expect(page.getByRole("tab", { name: new RegExp(feed) })).toHaveAttribute("aria-selected", "true");
  }
  await page.getByRole("button", { name: /info.txt/ }).click();
  await expect(page.getByRole("dialog", { name: /info.txt/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "全屏", exact: true })).toHaveCount(0);
  expect(backend.files).toEqual([]);
});

test("switching links or toggling the sidebar protects an unsaved Markdown edit", async ({ page }) => {
  backend.runtime = "codex";
  backend.items.push({
    id: "m2", type: "agentMessage", turnId: "turn-1", phase: "final",
    text: "本次报告：deliverables/report.md，附录：work/broken.MD",
  });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await page.getByTitle("打开 deliverables/report.md").click();
  await drawer(page).getByRole("button", { name: "编辑文件" }).click();
  const editor = drawer(page).getByRole("textbox", { name: "文件内容" });
  await editor.fill("未保存的报告修改");
  const preview = drawer(page).getByRole("region", { name: "文件预览 deliverables/report.md" });
  await toggleReading(page, preview);
  await expect(editor).toHaveValue("未保存的报告修改");
  await preview.getByRole("button", { name: "取消" }).click();
  await expect(page.getByRole("dialog", { name: "放弃未保存的更改？" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(preview.getByRole("button", { name: "退出全屏" })).toBeVisible();
  await editor.press("Escape");
  await expect(editor).toHaveValue("未保存的报告修改");
  await expect(preview.getByRole("button", { name: "全屏", exact: true })).toBeVisible();
  await page.locator("#workspace-sidebar-toggle").click();
  await expect(drawer(page)).toBeHidden();
  await page.locator("#workspace-sidebar-toggle").click();
  await expect(editor).toHaveValue("未保存的报告修改");
  await page.getByTitle("打开 work/broken.MD").click();
  await expect(drawer(page).getByRole("tab", { name: "broken.MD" })).toHaveAttribute("aria-selected", "true");
  await drawer(page).getByRole("button", { name: "关闭 report.md" }).click();
  await page.getByRole("button", { name: "继续编辑" }).click();
  await expect(editor).toHaveValue("未保存的报告修改");
  await drawer(page).getByRole("button", { name: "关闭 report.md" }).click();
  await page.getByRole("button", { name: "放弃更改" }).click();
  await expect(drawer(page).getByRole("region", { name: "文件预览 work/broken.MD" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

for (const width of [1440, 390]) {
  test(`Markdown reading preserves the current passage, draft and sidebar at ${width}px`, async ({ page }) => {
    const segments = Array.from({ length: 18 }, (_, i) => [
      `## ${i + 1}. 分段观测与复核`,
      "在相同的观测时段内，先对齐日均值与平滑月均值，再比较两组模型的峰值时间。不同窗口的边界会改变局部趋势，不能仅凭单月的异常值判断活动峰值。",
      "复核时保留原始观测日期，并单独标注缺测区间。空白值不视为零，避免低估短时间内的活动水平。",
      "- 基线：固定时间窗的移动平均\n- 对照：按活动区分层的残差校正\n- 指标：峰值时间偏差和峰值幅度偏差",
    ].join("\n\n"));
    const longReport = [
      "# 太阳周期 25 · 观测与预测",
      "本报告使用模拟数据，示范如何对比不同时间窗口的预测结果。",
      ...segments.slice(0, 8),
      "## 9. 低样本区的误差",
      "当可用观测集中在月初时，月均值主要反映前几天的活动。即使两种模型给出了接近的峰值，也需要先检查它们是否使用了同一批有效观测。",
      "**复核办法**：分别移除月初和月末的观测，重新计算两个窗口的预测差。若差异明显扩大，在图中标明该月的样本覆盖率。",
      "## 10. 交叉验证",
      "按时间顺序划分训练集和验证集。每轮只使用预测起点之前的资料，避免把未来的平滑值带入模型。",
      "- 逐月移动预测起点，记录下一季度的预测结果。\n- 在相同日期上比较基线模型与校正模型。\n- 分别汇总上升期和下降期的绝对误差。",
      "## 11. 结论与后续观测",
      "下一轮优先补齐时间覆盖不足的观测区间，再判断偏差是否来自模型。",
      ...segments.slice(11),
    ].join("\n\n");
    let reads = 0;
    await page.route("**/api/workspace/file?**", route => {
      reads++;
      return route.fulfill({ contentType: "text/markdown", body: longReport });
    });
    backend.runtime = "codex";
    backend.items.push({ id: "m2", type: "agentMessage", turnId: "t", phase: "final", text: "报告已整理：`deliverables/report.md`。" });
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?threadId=${THREAD_ID}`);
    const composer = page.getByRole("textbox", { name: "消息" });
    await composer.fill("请对比第八段与第九段的结论。");
    if (width === 390) await page.evaluate(() => document.documentElement.classList.add("dark"));
    if (width === 1440) await page.getByTitle("打开 deliverables/report.md").click();
    else await openMarkdown(page);
    const preview = drawer(page).getByRole("region", { name: "文件预览 deliverables/report.md" });
    let passage = preview.getByRole("heading", { name: "8. 分段观测与复核", exact: true });
    await passage.evaluate(el => el.scrollIntoView({ block: "start" }));
    const position = () => passage.evaluate(el => el.getBoundingClientRect().top - el.closest("[data-slot=scroll-area-viewport]").getBoundingClientRect().top);
    await expect.poll(position).toBeLessThan(2);
    const original = await preview.boundingBox();
    const initialReads = reads;
    expect(initialReads).toBeGreaterThan(0);
    if (readingShots) {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `${readingShots}/reading-sidebar-${width}.png`, animations: "disabled" });
    }
    await toggleReading(page, preview);
    await expect.poll(async () => Math.abs(await position())).toBeLessThan(3);
    expect((await passage.boundingBox()).width).toBeLessThanOrEqual(832);
    if (readingShots) {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: `${readingShots}/reading-full-${width}.png`, animations: "disabled" });
    }
    await page.keyboard.press("Escape");
    await expect(preview.getByRole("button", { name: "全屏", exact: true })).toBeVisible();
    await expect.poll(async () => Math.abs(await position())).toBeLessThan(3);
    expect((await preview.boundingBox()).width).toBeCloseTo(original.width, 0);
    await toggleReading(page, preview);
    passage = preview.getByRole("heading", { name: "12. 分段观测与复核", exact: true });
    await passage.evaluate(el => el.scrollIntoView({ block: "start" }));
    await preview.getByRole("button", { name: "退出全屏" }).click();
    await expect.poll(async () => Math.abs(await position())).toBeLessThan(3);
    await expect(composer).toHaveValue("请对比第八段与第九段的结论。");
    expect(reads).toBe(initialReads);
    expect(page.context().pages()).toHaveLength(1);
  });
}

test("Markdown reading keeps an in-progress annotation and Escape dismisses the inner action first", async ({ page }) => {
  backend.runtime = "codex";
  await page.goto(`/?threadId=${THREAD_ID}`);
  const preview = await openMarkdown(page);
  const editor = await annotate(page, "太阳周期 25 峰值报告", "保留正在编辑的批注");
  await preview.getByRole("button", { name: "全屏", exact: true }).click();
  await expect(editor.getByRole("textbox")).toHaveValue("保留正在编辑的批注");
  await preview.getByRole("button", { name: "退出全屏" }).click();
  await expect(editor.getByRole("textbox")).toBeInViewport();
  await expect(editor.getByRole("textbox")).toHaveValue("保留正在编辑的批注");
  await preview.getByRole("button", { name: "全屏", exact: true }).click();
  await editor.getByRole("textbox").press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(preview.getByRole("button", { name: "退出全屏" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(preview.getByRole("button", { name: "全屏", exact: true })).toBeVisible();
  await toggleReading(page, preview);
  const note = await annotate(page, "太阳周期 25 峰值报告", "全屏批注回填");
  await note.getByRole("button", { name: "放入输入框" }).click();
  const composer = page.getByRole("textbox", { name: "消息" });
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue(/全屏批注回填/);
  expect(backend.sentMessages).toEqual([]);
  await toggleReading(page, preview);
  await preview.getByRole("button", { name: "编辑文件" }).click();
  await page.keyboard.press("Escape");
  await expect(preview.getByRole("button", { name: "全屏", exact: true })).toBeVisible();
  await expect(preview.getByRole("textbox", { name: "文件内容" })).toBeVisible();
});

test("workspace files preview inside the sidebar and return to the list", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?threadId=${THREAD_ID}`);

  const toggle = page.getByRole("button", { name: "打开工作区侧栏" });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const chatBox = await page.locator('[data-panel-id="chat"]').boundingBox();
  const toggleBox = await toggle.boundingBox();
  // The entry point now lives in the conversation's top-right corner as a
  // compact icon-only control.
  expect(toggleBox.x).toBeGreaterThan(chatBox.x + chatBox.width / 2);
  expect(toggleBox.y).toBeLessThan(chatBox.y + 80);
  expect((await toggle.innerText()).trim()).toBe("");
  expect(toggleBox.width).toBeLessThanOrEqual(36);

  await toggle.click();
  await expect(drawer(page)).toHaveAttribute("data-open", "true");
  const close = page.getByRole("button", { name: "关闭工作区侧栏" });
  await expect(close).toHaveAttribute("aria-expanded", "true");

  await chooseWorkspace(page);
  const tree = page.getByRole("tabpanel", { name: "工作区" });
  await expect(tree.getByRole("button", { name: "目录树", exact: true })).toBeVisible();
  await expect(tree.getByText("目录树")).toBeVisible();

  await tree.getByRole("button", { name: "analysis.py" }).click();
  const preview = page.getByRole("region", { name: "文件预览 analysis.py" });
  await expect(preview).toBeVisible();
  await expect(preview.getByText("print('peak', 138)")).toBeVisible();
  // Previews replace the file list inside the sidebar instead of a modal.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tree.getByText("目录树")).toHaveCount(0);
  await expect(preview).toBeFocused();

  const chatPanel = page.locator('[data-panel-id="chat"]');
  const canvas = page.locator(".platform-canvas-frame");
  const canvasBox = await canvas.boundingBox();
  await expect(chatPanel).toBeVisible();
  await drawer(page).getByRole("button", { name: "放大右侧栏" }).click();
  await expect(drawer(page)).toHaveAttribute("data-preview-expanded", "true");
  await expect(drawer(page).getByRole("button", { name: "还原右侧栏" })).toBeVisible();
  await expect(chatPanel).toBeVisible();
  await expect.poll(async () => Math.round((await drawer(page).boundingBox()).width)).toBe(Math.round(canvasBox.width));

  await drawer(page).getByRole("button", { name: "还原右侧栏" }).click();
  await expect(drawer(page)).not.toHaveAttribute("data-preview-expanded", "true");
  await expect(drawer(page).getByRole("button", { name: "放大右侧栏" })).toBeVisible();

  await drawer(page).getByRole("button", { name: "放大右侧栏" }).click();
  await expect(drawer(page)).toHaveAttribute("data-preview-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(drawer(page)).not.toHaveAttribute("data-preview-expanded", "true");
  await expect(preview).toBeVisible();

  const workspaceTab = drawer(page).getByRole("tab", { name: "工作区" });
  await drawer(page).getByRole("button", { name: "放大右侧栏" }).click();
  await workspaceTab.focus();
  await page.keyboard.press("Escape");
  await expect(drawer(page)).not.toHaveAttribute("data-preview-expanded", "true");
  await expect(drawer(page)).toHaveAttribute("data-open", "true");

  await drawer(page).getByRole("button", { name: "放大右侧栏" }).click();
  await workspaceTab.focus();
  await workspaceTab.press("ArrowRight");
  await expect(drawer(page).getByRole("tab", { name: "analysis.py" })).toHaveAttribute("aria-selected", "true");
  await drawer(page).getByRole("button", { name: "还原右侧栏" }).click();
  await expect(drawer(page)).not.toHaveAttribute("data-preview-expanded", "true");
  await workspaceTab.click();
  await expect(tree.getByRole("button", { name: "目录树", exact: true })).toBeVisible();
  await tree.getByRole("button", { name: "analysis.py" }).click();
  await expect(preview).toBeVisible();

  const drawerHeader = drawer(page).getByRole("tablist", { name: "研究工作区" });
  expect(
    await drawerHeader.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)
  ).toBe(true);
  // The conversation toggle sits in its own row and never covers the messages.
  const scrollRootTop = (await page.locator('[data-jw-chat-scroll-root="true"]').boundingBox()).y;
  expect(scrollRootTop).toBeGreaterThanOrEqual(toggleBox.y + toggleBox.height);

  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/workspace-preview-light.png`, animations: "disabled" });
  }

  await preview.getByRole("button", { name: "关闭预览" }).click();
  await expect(tree.getByText("目录树")).toBeVisible();
  await expect(tree.getByRole("button", { name: "analysis.py" })).toBeFocused();
  await expect(page.getByRole("region", { name: /文件预览/ })).toHaveCount(0);

  // Escape in the preview steps back to the list before it closes the panel.
  await tree.getByRole("button", { name: "deliverables" }).click();
  await tree.getByRole("button", { name: "report.md" }).click();
  const report = page.getByRole("region", { name: "文件预览 deliverables/report.md" });
  await expect(report.getByRole("heading", { name: "太阳周期 25 峰值报告" })).toBeVisible();
  await report.press("Escape");
  await expect(tree.getByRole("button", { name: "report.md" })).toBeFocused();
  await expect(drawer(page)).toHaveAttribute("data-open", "true");

  if (SHOTS) {
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await tree.getByRole("button", { name: "report.md" }).click();
    await expect(report).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/workspace-preview-dark.png`, animations: "disabled" });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    await report.getByRole("button", { name: "关闭预览" }).click();
  }

  // Empty and error states stay inside the preview surface.
  await tree.getByRole("button", { name: "empty.txt" }).click();
  await expect(page.getByText("文件为空")).toBeVisible();
  await page.getByRole("button", { name: "关闭预览" }).click();
  await tree.getByRole("button", { name: "broken.md" }).click();
  await expect(page.getByRole("alert").filter({ hasText: BROKEN_ERROR })).toBeVisible();
  await expect(page.getByRole("button", { name: "关闭预览" })).toBeVisible();
  await page.getByRole("button", { name: "关闭预览" }).click();

  await close.click();
  await expect(drawer(page)).toHaveCSS("width", "0px");
});

test("mobile sidebar keeps the preview inside the drawer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/?threadId=${THREAD_ID}`);

  await page.getByRole("button", { name: "打开工作区侧栏" }).click();
  await chooseWorkspace(page);
  const tree = page.getByRole("tabpanel", { name: "工作区" });
  await tree.getByRole("button", { name: "analysis.py" }).click();
  const preview = page.getByRole("region", { name: "文件预览 analysis.py" });
  await expect(preview).toBeVisible();

  const drawerBox = await drawer(page).boundingBox();
  const previewBox = await preview.boundingBox();
  expect(previewBox.x).toBeGreaterThanOrEqual(drawerBox.x - 1);
  expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(drawerBox.x + drawerBox.width + 1);

  await drawer(page).getByRole("button", { name: "放大右侧栏" }).click();
  await expect(drawer(page)).toHaveAttribute("data-preview-expanded", "true");
  await expect(drawer(page).getByRole("button", { name: "还原右侧栏" })).toBeVisible();
  await expect.poll(async () => Math.round((await drawer(page).boundingBox()).width)).toBe(Math.round((await page.locator(".platform-canvas-frame").boundingBox()).width));
  await drawer(page).getByRole("button", { name: "还原右侧栏" }).click();
  await expect(drawer(page)).not.toHaveAttribute("data-preview-expanded", "true");

  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/workspace-preview-mobile.png`, animations: "disabled" });
  }

  await preview.getByRole("button", { name: "关闭预览" }).click();
  await expect(tree.getByText("目录树")).toBeVisible();
  await page.getByRole("button", { name: "返回对话", exact: true }).click();
  await expect(page.getByRole("button", { name: "打开工作区侧栏" })).toBeVisible();
});

test("sidebar motion respects the reduced-motion preference", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await page.getByRole("button", { name: "打开工作区侧栏" }).click();
  await expect(drawer(page)).toHaveAttribute("data-open", "true");
  expect(await drawer(page).evaluate((node) => getComputedStyle(node).transitionDuration)).toBe("0s");

  await chooseWorkspace(page);
  const tree = page.getByRole("tabpanel", { name: "工作区" });
  await tree.getByRole("button", { name: "analysis.py" }).click();
  await expect(page.getByRole("region", { name: "文件预览 analysis.py" })).toBeVisible();
});

async function chooseWorkspace(page) {
  const tab = drawer(page).getByRole("tab", { name: "工作区" });
  if (await tab.isVisible()) await tab.click();
  else await drawer(page).getByRole("button", { name: "工作区", exact: true }).click();
}

async function openMarkdown(page) {
  await expect(page.locator("#workspace-sidebar-toggle")).toBeVisible();
  const open = page.getByRole("button", { name: "打开工作区侧栏" });
  if (await open.isVisible()) await open.click();
  await chooseWorkspace(page);
  const tree = page.getByRole("tabpanel", { name: "工作区" });
  await expect(tree.getByRole("button", { name: "目录树", exact: true })).toBeVisible();
  if (!(await tree.getByRole("button", { name: "report.md", exact: true }).isVisible())) {
    await tree.getByRole("button", { name: "deliverables", exact: true }).click();
  }
  await tree.getByRole("button", { name: "report.md", exact: true }).click();
  return page.getByRole("region", { name: "文件预览 deliverables/report.md" });
}

async function selectFileText(page, text) {
  await page.locator("[data-jw-file-selectable='true']").evaluate((scope, target) => {
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const start = node.textContent.indexOf(target);
      if (start < 0) continue;
      node.parentElement.scrollIntoView({ block: "nearest" });
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + target.length);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      return;
    }
    throw new Error(`Missing file excerpt ${target}`);
  }, text);
  await expect(page.getByRole("dialog", { name: "选中文本操作" })).toBeVisible();
}

async function annotate(page, text, comment) {
  await selectFileText(page, text);
  await page.locator("[data-jw-selection-action='annotate']").click();
  const dialog = page.getByRole("dialog", { name: "添加文本批注" });
  await expect(dialog.getByRole("textbox", { name: "批注内容" })).toBeFocused();
  await dialog.getByRole("textbox", { name: "批注内容" }).fill(comment);
  return dialog;
}

test("selected excerpts use theme-aware text highlights and wrap within desktop and mobile previews", async ({ page }) => {
  const excerpt = "预测结果需要结合完整观测时间范围和模型假设逐项核对，保留跨行文字的清晰排版，并在发送批注前确认每一项来源与方法。";
  await page.route("**/api/workspace/file?**", route => route.fulfill({
    contentType: "text/plain; charset=utf-8",
    body: `${MARKDOWN}\n\n${excerpt}`,
  }));
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?threadId=${THREAD_ID}`);
    await openMarkdown(page);
    const colors = [];
    for (const theme of ["light", "dark"]) {
      await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), theme === "dark");
      const editor = await annotate(page, excerpt, "请核对观测范围与模型假设。");
      const presentation = await editor.locator("p").evaluate(paragraph => {
        const text = paragraph.querySelector("span");
        const rect = paragraph.getBoundingClientRect();
        const style = getComputedStyle(paragraph);
        return {
          borderLeft: style.borderLeftWidth,
          before: getComputedStyle(paragraph, "::before").content,
          background: getComputedStyle(text).backgroundColor,
          lines: text.getClientRects().length,
          contained: [...text.getClientRects()].every(line => line.left >= rect.left - 1 && line.right <= rect.right + 1),
        };
      });
      expect(presentation.borderLeft).toBe("0px");
      expect(["none", "normal"]).toContain(presentation.before);
      expect(presentation.background).not.toBe("rgba(0, 0, 0, 0)");
      expect(presentation.lines).toBeGreaterThan(1);
      expect(presentation.contained).toBe(true);
      colors.push(presentation.background);
      if (SHOTS) {
        const surface = width === 1440 ? "desktop" : "mobile";
        await page.screenshot({ path: `${SHOTS}/markdown-excerpt-${surface}-${theme}.png`, animations: "disabled" });
      }
      await editor.getByRole("button", { name: "取消", exact: true }).click();
    }
    expect(colors[0]).not.toBe(colors[1]);
  }
  expect(backend.sentMessages).toEqual([]);
});

for (const runtime of ["deepagents", "codex"]) {
  for (const send of ["button", "Enter"]) {
    test(`${runtime} stages editable Markdown annotations and sends them once using ${send}`, async ({ page }) => {
      backend.runtime = runtime;
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/?threadId=${THREAD_ID}`);
      const composer = page.locator("textarea").first();
      const draft = send === "button" ? "请保留我的原有草稿。" : "";
      await composer.fill(draft);
      const preview = await openMarkdown(page);
      const firstQuote = "太阳周期 25 峰值报告";
      const firstComment = "请在标题注明观测截止日期。";
      const firstDialog = await annotate(page, firstQuote, firstComment);
      if (SHOTS && runtime === "deepagents" && send === "button") {
        await page.screenshot({ path: `${SHOTS}/markdown-annotation-light.png`, animations: "disabled" });
      }
      await firstDialog.getByRole("button", { name: "放入输入框" }).click();
      await expect(composer).toBeFocused();
      expect(backend.sentMessages).toEqual([]);
      await expect(composer).toHaveValue(new RegExp(firstComment));
      expect(await composer.inputValue()).toContain(draft);
      if (SHOTS && runtime === "deepagents" && send === "button") {
        await composer.evaluate(node => { node.scrollTop = 0; });
        await page.screenshot({ path: `${SHOTS}/markdown-composer-light.png`, animations: "disabled" });
      }

      await preview.getByRole("button", { name: "关闭预览" }).click();
      await openMarkdown(page);
      const secondQuote = "梯度提升树 + 残差校正";
      const secondComment = "请补充交叉验证方法。";
      const secondDialog = await annotate(page, secondQuote, secondComment);
      await secondDialog.getByRole("textbox", { name: "批注内容" }).press("Enter");
      await expect(composer).toHaveValue(new RegExp(secondComment));
      const staged = await composer.inputValue();
      expect(staged).toContain("deliverables/report.md");
      expect(staged).toContain(firstQuote);
      expect(staged).toContain(firstComment);
      expect(staged).toContain(secondQuote);
      expect(staged).toContain(secondComment);
      expect(staged.startsWith(draft)).toBe(true);
      expect(backend.sentMessages).toEqual([]);
      await composer.fill(`${staged}\n我已核对原文。`);
      if (SHOTS && runtime === "deepagents" && send === "button") {
        await page.evaluate(() => document.documentElement.classList.add("dark"));
        await composer.evaluate(node => { node.scrollTop = 0; });
        await page.screenshot({ path: `${SHOTS}/markdown-composer-dark.png`, animations: "disabled" });
      }
      const expected = await composer.inputValue();
      if (send === "button") {
        await page.getByRole("button", { name: "发送消息", exact: true }).click();
      } else {
        await composer.press("Enter");
      }
      await expect.poll(() => backend.sentMessages.length).toBe(1);
      expect(backend.sentMessages[0]).toBe(expected);
      for (const text of [firstQuote, firstComment, secondQuote, secondComment]) {
        expect(backend.sentMessages[0].split(text).length - 1).toBe(1);
      }
      await expect(composer).toHaveValue("");
    });
  }
}

for (const width of [1440, 900, 390]) {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    test(`closed drawer has no visible or interactive remainder at ${width}px with ${reducedMotion}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion });
      await page.goto(`/?threadId=${THREAD_ID}`);
      const dock = drawer(page);
      const surface = page.locator("#chat-workspace-drawer");
      const chat = page.locator("[data-panel-id='chat']");
      const fullWidth = (await chat.boundingBox()).width;
      for (let iteration = 0; iteration < 3; iteration++) {
        await page.getByRole("button", { name: "打开工作区侧栏" }).click();
        await expect(surface).toBeVisible();
        if (width >= 768) {
          const handle = page.getByRole("separator", { name: "调整右侧工作区宽度" });
          await handle.focus();
          await handle.press("ArrowLeft");
        }
        await page.getByRole("button", { name: width >= 768 ? "关闭工作区侧栏" : "返回对话", exact: true }).click();
        await expect(dock).toHaveCSS("width", "0px");
        await expect(dock).toHaveCSS("visibility", "hidden");
        await expect(surface).toBeHidden();
        await expect(surface).toHaveAttribute("inert", "");
        await expect(page.getByRole("separator", { name: "调整右侧工作区宽度" })).toHaveCount(0);
        const visibleAtRightEdge = await page.evaluate(() =>
          document.elementsFromPoint(innerWidth - 12, innerHeight / 2)
            .some(element => element.closest(".chat-workspace-dock"))
        );
        expect(visibleAtRightEdge).toBe(false);
        expect(Math.abs((await chat.boundingBox()).width - fullWidth)).toBeLessThanOrEqual(1);
      }
      if (SHOTS && reducedMotion === "no-preference") {
        await page.screenshot({ path: `${SHOTS}/closed-sidebar-${width}-light.png`, animations: "disabled" });
        await page.evaluate(() => document.documentElement.classList.add("dark"));
        await page.screenshot({ path: `${SHOTS}/closed-sidebar-${width}-dark.png`, animations: "disabled" });
      }
    });
  }
}

test("mobile Markdown annotation returns to the composer and keeps the editable prompt", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await openMarkdown(page);
  const dialog = await annotate(page, "太阳周期 25 峰值报告", "请补充时间范围。");
  const bounds = await dialog.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/markdown-annotation-mobile.png`, animations: "disabled" });
  await dialog.getByRole("button", { name: "放入输入框" }).click();
  await expect(drawer(page)).toBeHidden();
  const composer = page.locator("textarea").first();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue(/请补充时间范围。/);
  await expect(page.getByRole("button", { name: "发送消息", exact: true })).toBeInViewport();
  if (SHOTS) {
    await composer.evaluate(node => { node.scrollTop = 0; });
    await page.screenshot({ path: `${SHOTS}/markdown-composer-mobile.png`, animations: "disabled" });
  }
  expect(backend.sentMessages).toEqual([]);
});

test("interrupted drawer transitions finish fully hidden and reopen cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?threadId=${THREAD_ID}`);
  const dock = drawer(page);
  const toggle = page.locator("#workspace-sidebar-toggle");
  for (let attempt = 0; attempt < 4; attempt++) {
    await toggle.dispatchEvent("click");
    await expect(dock).toHaveAttribute("data-open", "true");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await toggle.dispatchEvent("click");
    await expect(dock).toHaveAttribute("data-open", "false");
  }
  await expect(dock).toHaveCSS("width", "0px");
  await expect(dock).toHaveCSS("visibility", "hidden");
  await toggle.click();
  await expect(dock).toHaveCSS("visibility", "visible");
  await expect(page.getByRole("tabpanel", { name: "新标签页" })).toBeVisible();
  await toggle.click();
  await expect(dock).toHaveCSS("visibility", "hidden");
});

test("file selection cancels cleanly and rejects feedback from another conversation", async ({ page }) => {
  await page.goto(`/?threadId=${THREAD_ID}`);
  const preview = await openMarkdown(page);
  const dialog = await annotate(page, "太阳周期 25 峰值报告", "尚未添加的批注");
  await dialog.getByRole("textbox", { name: "批注内容" }).press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(preview).toBeVisible();
  await preview.getByRole("button", { name: "关闭预览" }).click();
  await expect(page.getByRole("dialog", { name: "选中文本操作" })).toHaveCount(0);
  const composer = page.locator("textarea").first();
  await expect(composer).toHaveValue("");
  const accepted = await page.evaluate(() => !window.dispatchEvent(new CustomEvent("jw:stage-file-feedback", {
    cancelable: true,
    detail: { threadId: "other-thread", path: "other.md", quote: "不可串入", comment: "其他会话" },
  })));
  expect(accepted).toBe(false);
  await expect(composer).toHaveValue("");
});

test("file selection follows sidebar scrolling, preview navigation, and annotation keyboard focus", async ({ page }) => {
  await page.route("**/api/workspace/file?**", route => route.fulfill({
    contentType: "text/plain; charset=utf-8",
    body: `${MARKDOWN}\n\n${Array.from({ length: 50 }, (_, index) => `段落 ${index}，用于检查侧栏预览滚动。`).join("\n\n")}`,
  }));
  await page.goto(`/?threadId=${THREAD_ID}`);
  const preview = await openMarkdown(page);
  await selectFileText(page, "太阳周期 25 峰值报告");
  const viewport = preview.locator("[data-slot='scroll-area-viewport']");
  await viewport.hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => viewport.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect(page.getByRole("dialog", { name: "选中文本操作" })).toHaveCount(0);
  await viewport.evaluate(node => new Promise(resolve => {
    node.addEventListener("scroll", resolve, { once: true });
    node.scrollTop = 0;
  }));
  const dialog = await annotate(page, "太阳周期 25 峰值报告", "保留尚未提交的意见。");
  await page.setViewportSize({ width: 900, height: 720 });
  await expect(dialog.getByRole("textbox", { name: "批注内容" })).toHaveValue("保留尚未提交的意见。");
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await selectFileText(page, "太阳周期 25 峰值报告");
  await drawer(page).getByRole("button", { name: "新建标签页" }).click();
  await drawer(page).getByRole("button", { name: "git", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "选中文本操作" })).toHaveCount(0);
  await expect(page.locator("textarea").first()).toHaveValue("");
});

test("URL history navigation clears staged file annotations before entering another conversation", async ({ page }) => {
  await page.goto(`/?threadId=${THREAD_ID}`);
  await openMarkdown(page);
  const dialog = await annotate(page, "太阳周期 25 峰值报告", "仅用于当前会话。");
  await dialog.getByRole("button", { name: "放入输入框" }).click();
  const composer = page.locator("textarea").first();
  await expect(composer).toHaveValue(/仅用于当前会话。/);
  const otherThread = "00000000-0000-4000-8000-000000000062";
  await page.evaluate(id => {
    const url = new URL(location.href);
    url.searchParams.set("threadId", id);
    history.pushState(null, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, otherThread);
  await expect(page).toHaveURL(new RegExp(otherThread));
  await expect(composer).toHaveValue("");
  expect(backend.sentMessages).toEqual([]);
});

for (const width of [1440, 390]) {
  test(`chat-linked Markdown sidebar keeps annotation controls visible and supports Escape at ${width}px`, async ({ page }) => {
    backend.runtime = "codex";
    backend.items.push({
      id: "m2", type: "agentMessage", turnId: "turn-1", phase: "final",
      text: "预测已完成，报告写入 `deliverables/report.md`。",
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/?threadId=${THREAD_ID}`);
    const composer = page.locator("textarea").first();
    await composer.fill("这是未发送的草稿。");
    await page.getByTitle("打开 deliverables/report.md", { exact: true }).click();
    const preview = drawer(page).getByRole("region", { name: "文件预览 deliverables/report.md" });
    await expect(preview.getByRole("heading", { name: "太阳周期 25 峰值报告" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(drawer(page)).toHaveAttribute("data-open", "true");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/chat-after-${width}.png`, animations: "disabled" });
    const editor = await annotate(page, "太阳周期 25 峰值报告", "从聊天文件链接添加的批注。");
    const box = await editor.boundingBox();
    const previewBox = await preview.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(previewBox.x);
    expect(box.y).toBeGreaterThanOrEqual(previewBox.y);
    expect(box.x + box.width).toBeLessThanOrEqual(previewBox.x + previewBox.width);
    expect(box.y + box.height).toBeLessThanOrEqual(previewBox.y + previewBox.height);
    await editor.getByRole("textbox", { name: "批注内容" }).press("Escape");
    await expect(editor).toHaveCount(0);
    await expect(preview).toBeVisible();
    const reopened = await annotate(page, "太阳周期 25 峰值报告", "从聊天文件链接添加的批注。");
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/markdown-sidebar-${width}.png`, animations: "disabled" });
    await reopened.getByRole("button", { name: "放入输入框" }).click();
    await expect(preview).toHaveCount(0);
    await expect(drawer(page)).toHaveAttribute("data-open", "false");
    await expect(composer).toHaveValue(/^这是未发送的草稿。/);
    await expect(page.locator("textarea").first()).toHaveValue(/从聊天文件链接添加的批注。/);
    await expect(page.locator("textarea").first()).toBeFocused();
    expect(backend.sentMessages).toEqual([]);
  });
}

test("narrow desktop Markdown preview keeps every selection action reachable", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await openMarkdown(page);
  await selectFileText(page, "太阳周期 25 峰值报告");
  const menu = page.getByRole("dialog", { name: "选中文本操作" });
  for (const name of ["复制", "引用", "批注"]) {
    const action = menu.getByRole("button", { name, exact: true });
    const reachable = await action.evaluate(button => {
      const rect = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    });
    expect(reachable).toBe(true);
  }
  await menu.getByRole("button", { name: "批注", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "添加文本批注" });
  await editor.getByRole("textbox", { name: "批注内容" }).fill("窄屏批注。");
  await editor.getByRole("button", { name: "放入输入框" }).click();
  await expect(page.locator("textarea").first()).toHaveValue(/窄屏批注。/);
  expect(backend.sentMessages).toEqual([]);
});
