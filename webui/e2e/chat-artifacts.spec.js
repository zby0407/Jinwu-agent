import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { botThreadId, normalThreadId, mockBotBackend } from "./helpers/bot-backend.js";

const user = id => ({ id, type: "userMessage", content: [{ type: "text", text: "比较两种方法" }] });
const review = (id, text) => ({ ...user(id), content: [{ type: "text", text }] });
const comments = page => page.locator(".chat-user-message [data-artifact-comment]");
const highlights = page => page.evaluate(() =>
  Array.from(CSS.highlights.get("jw-artifact-comments") ?? [], range => range.toString()));
const final = (id, text) => ({ id, type: "agentMessage", phase: "final_answer", text, completedAtMs: Date.now() });
const tool = (id, tool, result) => ({
  id, tool, type: "mcpToolCall", server: "jw", status: "completed", arguments: {},
  result: { structuredContent: { result: JSON.stringify(result) } },
});
const snapshot = (page, threadId, items, activeTurnId = null) => page.route("**/be/api/codex/threads/" + threadId, route => route.fulfill({
  json: {
    thread: { threadId, title: threadId === botThreadId ? "金乌 bot" : "太阳风数据整理" },
    items, messages: [], activeTurnId, pendingApprovals: [], events: [], turnStatuses: {},
  },
}));
const button = (page, name) => page.getByRole("button", { name });
const link = (page, name) => page.getByRole("link", { name });
const preview = page => page.locator(".chat-workspace-drawer [data-markdown-preview] .art-panel");
const composer = page => page.getByRole("textbox", { name: "消息", exact: true });

const turns = backend => backend.requests.filter(r => r.path === "/api/codex/turns");

async function annotate(page, excerpt, comment) {
  const rail = preview(page);
  await rail.locator(".art-paper").evaluate((root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const start = node.data.indexOf(text);
      if (start < 0) continue;
      const range = new Range();
      range.setStart(node, start);
      range.setEnd(node, start + text.length);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    throw new Error("正文缺少 " + text);
  }, excerpt);
  await rail.getByRole("button", { name: "批注", exact: true }).click();
  const editor = rail.getByRole("textbox", { name: "批注内容" });
  await expect(editor).toBeFocused();
  await expect(button(rail, "发送评论")).toHaveCount(0);
  await expect(button(rail, "保存批注")).toBeDisabled();
  await editor.fill(comment);
}

async function saveNote(rail, count) {
  await button(rail, "保存批注").click();
  await expect(rail.getByLabel("批注内容")).toHaveCount(0);
  await expect(button(rail, count + " 处待发送")).toBeVisible();
}

async function expectToolbar(page, name) {
  const bar = page.locator(".chat-workspace-drawer .side-bar:visible");
  await expect(bar.getByRole("tab", { selected: true })).toHaveAccessibleName(name);
  await expect(preview(page).locator(".art-bar")).toHaveCount(0);
  await expect(button(preview(page), "下载 Markdown")).toHaveCount(0);
  const download = button(bar, "下载 Markdown");
  await expect(download).toBeInViewport();
  const d = await download.boundingBox();
  const resize = await button(bar, "放大右侧栏").boundingBox();
  expect(Math.abs(d.y - resize.y)).toBeLessThan(3);
  expect(resize.x - d.x - d.width).toBeLessThan(10);
  expect(resize.x).toBeGreaterThanOrEqual(d.x + d.width);
}

test("bot 的方案批注在切换标签后保留，放弃需确认，主动发送到对应会话", async ({ page }) => {
  const backend = await mockBotBackend(page, { messages: [{ role: "user", content: "比较两种方法" }] });
  const swarm = { id: "s1", parent_task_code: "TASK-3", proposals: [
    { title: "固定观测窗口", branch_key: "a", method: "按天分组" },
    { title: "滑动观测窗口", branch_key: "b", method: "每小时取样" },
  ] };
  await snapshot(page, botThreadId, [
    user("u1"), tool("p", "jw_bot_swarm_propose", { swarm }), final("m1", "请审阅 TASK-3 的两个方案。"),
  ]);
  await page.goto("/?view=bot");
  const rail = preview(page);
  await link(page, /方案 A1/).click();
  await expectToolbar(page, "方案 A1 v1");
  await annotate(page, "按天分组", "改用 UTC 日期");
  await link(page, /方案 A2/).click();
  await expect(rail).toContainText("每小时取样");
  await button(page, "关闭 方案 A1").click();
  await expect(rail.getByRole("alert")).toContainText("放弃未发送的批注");
  await button(rail, "继续编辑").click();
  await expect(rail.getByLabel("批注内容")).toHaveValue("改用 UTC 日期");
  await rail.getByLabel("批注内容").press("Control+Enter");
  await expect(button(rail, "1 处待发送")).toBeVisible();
  expect(turns(backend)).toHaveLength(0);
  await button(rail, "发送评论").click();
  await expect.poll(() => turns(backend)).toHaveLength(1);
  expect(turns(backend)[0].body).toMatchObject({
    threadId: botThreadId, text: expect.stringMatching(/方案批注.*TASK-3 · A1 · v1[\s\S]*> 按天分组[\s\S]*改用 UTC 日期/),
  });
  await expect(button(rail, "修改方案")).toBeVisible();
  await expect.poll(() => highlights(page)).toEqual(["按天分组"]);
  await expect(comments(page)).toHaveText("方案 A1 · 批注 1");
  await expect(comments(page)).toHaveCSS("color", "rgb(0, 90, 191)");
  await expect(page.locator(".art-review-message")).not.toContainText("按天分组");
  await link(page, /方案 A2/).click();
  await comments(page).click();
  await expect(rail.getByRole("dialog")).toContainText("改用 UTC 日期");
  await expect(button(rail, /编辑批注|删除批注|发送评论/)).toHaveCount(0);
});

test("bot 方案可编辑采纳，综合报告追溯原版并下载任务快照", async ({ page }) => {
  const backend = await mockBotBackend(page, { messages: [{ role: "user", content: "比较两种方法" }] });
  const swarm = {
    id: "s1", parent_task_code: "TASK-3", proposals: [
      { title: "固定观测窗口", branch_key: "a", method: "按天分组" },
      { title: "滑动观测窗口", branch_key: "b", method: "每小时取样" },
    ],
  };
  const task = backend.tasks.find(t => t.code === "TASK-3");
  await snapshot(page, botThreadId, [
    user("u1"), tool("p", "jw_bot_swarm_propose", { swarm }), final("m1", "请审阅 TASK-3 的两个方案。"),
    user("u2"), tool("r", "jw_bot_swarm_synthesize", {
      swarm: { ...swarm, synthesis: { comparison_table: [{ branch_key: "a", key_metrics: "24 组" }] } }, parent_task: task,
    }), final("m2", "分析完成。"),
  ]);
  await page.goto("/?view=bot");
  const first = link(page, /方案 A1/);
  const rail = preview(page);
  await expect(page.locator(".bot-incoming [data-artifact-kind=plan]")).toHaveCount(2);
  await expect(page.locator(".bot-incoming [data-artifact-kind=result]")).toHaveCount(1);
  await expect(first).toHaveText("方案 A1");
  const linkStyle = element => element.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.color, style.textDecorationLine, style.textUnderlineOffset];
  });
  expect(await linkStyle(first)).toEqual(await linkStyle(page.locator(".bot-incoming [data-task-code=TASK-3]")));
  await expect(page.locator(".art-cards,.art-result,.art-metrics")).toHaveCount(0);
  await first.click();
  await expect(rail).toBeVisible();
  await expect(rail).toContainText("按天分组");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".bot-rail-drawer .art-panel")).toBeVisible();
  await button(page, "修改方案").click();
  await page.getByLabel("方案标题").fill("修订观测窗口");
  await page.getByLabel("方案正文").fill("### 取样\n\n每 30 分钟取样");
  await link(page, /方案 A2/).click();
  await expect(rail).toContainText("每小时取样");
  await expect(page.getByRole("tab", { name: "方案 A1" })).toHaveAttribute("aria-selected", "false");
  await button(page, "关闭 方案 A1").click();
  await expect(rail.getByRole("alert")).toContainText("放弃未保存的修改");
  await button(rail, "继续编辑").click();
  await expect(page.getByLabel("方案正文")).toHaveValue(/每 30 分钟取样/);
  await button(rail, "预览").click();
  await expect(rail).toContainText("每 30 分钟取样");
  await button(page, "保存为 v2").click();
  await expectToolbar(page, "方案 A1 v2");
  await button(page, "采纳此方案").click();
  await expect(composer(page)).toHaveValue(/A1 · v2.*修订观测窗口[\s\S]+每 30 分钟取样/);
  await page.reload();
  await expect(link(page, /方案 A1.*修订观测窗口.*已采纳/)).toBeVisible();
  await link(page, /结果 A3/).click();
  await expect(rail.locator(".art-comparison")).toContainText("24 组");
  await expect(rail).toContainText("数据版本一致。");
  await button(rail, "依据 A1 · v1").click();
  await expect(rail).toContainText("按天分组");
  await expectToolbar(page, "方案 A1 v1");
  await button(page, "返回结果").click();
  await expectToolbar(page, "结果 A3 v1");
  const done = page.waitForEvent("download");
  await button(rail, "下载 review.md").click();
  const file = await done;
  expect(await readFile(await file.path(), "utf8")).toContain("# 复核报告");
  await page.keyboard.press("Escape");
  await expect(rail).toHaveCount(0);
  await expect(page.locator(".bot-head-rail-toggle")).toHaveAttribute("aria-label", "展开右侧栏");
});

test("普通多智能体在专家气泡里链接到右栏预览，多处批注合并发送并保留聊天草稿", async ({ page }) => {
  const backend = await mockBotBackend(page);
  const run = (id, agent, task, result) => ({
    type: "jwSubagent", id, agent, task, result: { result }, status: "completed",
  });
  await snapshot(page, normalThreadId, [
    user("u1"), run("a", "planner-agent", "确定样本", "### 分组方案\n按时间段拆分。"),
    run("b", "research-agent", "统计样本", "### 分析结果\n数据表见 deliverables/sample.csv。"),
    final("m1", "已完成。"),
  ]);
  await page.goto("/?assistantId=JW&threadId=" + normalThreadId);
  await expect(page.locator("#subagent-card-a .bot-incoming [data-artifact-kind=plan]")).toHaveCount(1);
  await expect(page.locator("#subagent-card-b .bot-incoming [data-artifact-kind=result]")).toHaveCount(1);
  await expect(page.locator(".chat-artifact-links")).toHaveCount(2);
  const tab = page.getByRole("tab", { name: "任务", exact: true });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await page.route("**/api/workspace/file?**", route => {
    const url = new URL(route.request().url());
    expect(url.pathname).toBe("/api/workspace/file");
    expect(url.searchParams.get("threadId")).toBe(normalThreadId);
    expect(url.searchParams.get("path")).toBe("deliverables/sample.csv");
    return route.fulfill({ contentType: "text/csv", body: "sample,1" });
  });
  await composer(page).fill("保留的草稿");
  await link(page, /结果 A2/).click();
  await expect(page.locator("#chat-workspace-drawer .art-panel")).toBeVisible();
  await expect(tab).toHaveAttribute("aria-selected", "false");
  const rail = preview(page);
  await expect(button(rail, /全屏|关闭文档|追问结果|发送评论/)).toHaveCount(0);
  await expectToolbar(page, "结果 A2 v1");
  await button(page, "放大右侧栏").click();
  await expect(page.locator(".chat-workspace-dock")).toHaveAttribute("data-preview-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(page.locator(".chat-workspace-dock")).not.toHaveAttribute("data-preview-expanded", "true");
  await link(page, /方案 A1/).click();
  await expect(preview(page)).toContainText("按时间段拆分");
  await link(page, /结果 A2/).click();
  await expect(button(page, "下载 sample.csv")).toBeVisible();
  const downloaded = page.waitForEvent("download");
  await button(page, "下载 sample.csv").click();
  expect(await readFile(await (await downloaded).path(), "utf8")).toBe("sample,1");
  await annotate(page, "数据表见", "补一下统计口径");
  await saveNote(rail, 1);
  expect(turns(backend)).toHaveLength(0);
  await annotate(page, "deliverables/sample.csv", "请标注单位");
  await saveNote(rail, 2);
  await button(rail, "2 处待发送").click();
  await button(rail, "编辑批注 1").click();
  await expect(rail.getByLabel("批注内容")).toHaveValue("补一下统计口径");
  expect(turns(backend)).toHaveLength(0);
  await rail.getByLabel("批注内容").fill("补一下统计口径及时间");
  await saveNote(rail, 2);
  await expect(rail.getByRole("dialog")).toHaveCount(0);
  await button(rail, "2 处待发送").click();
  await expect(rail).toContainText("请标注单位");
  expect(turns(backend)).toHaveLength(0);
  await button(rail, "发送评论").click();
  await expect.poll(() => turns(backend)).toHaveLength(1);
  const { body } = turns(backend)[0];
  expect(body.threadId).toBe(normalThreadId);
  expect(body.text).toMatch(/结果批注.*A2 · v1[\s\S]*> 数据表见[\s\S]*补一下统计口径及时间[\s\S]*> deliverables\/sample.csv[\s\S]*请标注单位/);
  expect(body.text).not.toContain("保留的草稿");
  await expect(composer(page)).toHaveValue("保留的草稿");
  await expect(rail.getByLabel("批注内容")).toHaveCount(0);
  await expect.poll(() => highlights(page)).toEqual(["数据表见", "deliverables/sample.csv"]);
  await expect(comments(page)).toHaveText(["结果 A2 · 批注 1", "结果 A2 · 批注 2"]);
  await expect(page.locator(".art-review-message")).not.toContainText("deliverables/sample.csv");
  await expect(page.locator(".art-review-message")).toContainText("补一下统计口径及时间");
  await button(page, "关闭 结果 A2").click();
  await expect(page.getByRole("tab", { name: "方案 A1" })).toHaveAttribute("aria-selected", "true");
  await button(page, "关闭 方案 A1").click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  expect(turns(backend)).toHaveLength(1);
});

for (const width of [375, 477]) {
  test(width + "px 下对比图、文档导出和批注各用当前版本", async ({ page }) => {
    await page.setViewportSize({ width, height: 665 });
    const backend = await mockBotBackend(page);
    const delivery = version => tool("tc" + version, "jw_task_complete", {
      task: { id: "same-task", code: "TASK-8", title: "[SWARM-7·branch] 边界复核",
        result: { id: "result-" + version, conclusion: "第 " + version + " 次复核" } },
    });
    await snapshot(page, normalThreadId, [
      user("u1"), delivery(1), final("m1", "原始计算，暂未做比较。"),
      user("u2"), delivery(2), final("m2", "| 指标 | 变化前 | 变化后 |\n|---|---|---|\n| 均值 | 6 | 24 |"),
    ]);
    await page.goto("/?assistantId=JW&threadId=" + normalThreadId);
    await link(page, /结果 A1 · v2/).click();
    const rail = preview(page);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(rail).toBeVisible();
    expect(await rail.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await expect(rail.locator(".art-metric")).toContainText("6 → 24");
    await expect(rail.getByRole("heading", { name: "边界复核" })).toBeVisible();
    await expect(rail).toBeInViewport({ ratio: 0.99 });
    await expectToolbar(page, "结果 A1 v2");
    await page.locator(".side-tab[data-active=true]").getByLabel("结果版本").selectOption("1");
    await expectToolbar(page, "结果 A1 v1");
    await expect(rail.locator(".art-metric")).toHaveCount(0);
    const done = page.waitForEvent("download");
    await button(page, "下载 Markdown").click();
    const file = await done;
    expect(file.suggestedFilename()).toBe("A1-v1.md");
    expect(await readFile(await file.path(), "utf8")).toContain("原始计算");
    await annotate(page, "第 1 次复核", "不发这一条");
    await saveNote(rail, 1);
    await button(rail, "1 处待发送").click();
    await button(rail, "删除批注 1").click();
    await expect(button(rail, "发送评论")).toHaveCount(0);
    await annotate(page, "原始计算", "请说明复核依据");
    await annotate(page, "第 1 次复核", "再举一个例子");
    await saveNote(rail, 2);
    expect(turns(backend)).toHaveLength(0);
    await page.getByLabel("结果版本").selectOption("2");
    await expect(rail.getByRole("alert")).toContainText("放弃未发送的批注");
    await button(rail, "继续编辑").click();
    await expect(page.getByLabel("结果版本")).toHaveValue("1");
    await expect(button(rail, "发送评论")).toBeInViewport();
    expect(await rail.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await button(rail, "发送评论").click();
    await expect.poll(() => turns(backend)).toHaveLength(1);
    const { text } = turns(backend)[0].body;
    expect(text).toMatch(/TASK-8 · A1 · v1[\s\S]*> 原始计算[\s\S]*请说明复核依据/);
    expect(text).toContain("再举一个例子");
    expect(text).not.toMatch(/v2|不发这一条/);
  });
}

const sampleExcerpt = "日冕物质抛射产生的高能粒子会影响近地空间的观测，需要区分源区和传播两种因素。";
async function openAnnotatedReport(page) {
  const backend = await mockBotBackend(page);
  await snapshot(page, normalThreadId, [
    user("u1"), final("m1", "### 研究报告\n\n" + sampleExcerpt + "接下来需要补充观测样本。\n\n" +
      "这里列出详细步骤和观测记录。\n\n".repeat(25) + "最后一段的待复核结论。"),
  ]);
  await page.goto("/?assistantId=JW&threadId=" + normalThreadId);
  await link(page, /结果 A1/).click();
  const rail = preview(page);
  await expect(rail.locator(".art-markdown p").first()).toBeVisible();
  return { backend, rail };
}

// Measure the text in the page rather than assuming fixed line breaks or fonts.
const linesOf = (paragraph, text) => paragraph.evaluate((p, text) => {
  const range = document.createRange();
  range.setStart(p.firstChild, 0);
  range.setEnd(p.firstChild, text.length);
  return Array.from(range.getClientRects(), rect => rect.toJSON());
}, text);

test("正文批注浮窗跟随跨行选区，移入可编辑，移出和滚动隐藏", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 724 });
  const { backend, rail } = await openAnnotatedReport(page);
  const paragraph = rail.locator(".art-markdown p").first();
  const pop = rail.locator(".art-note-popover");
  await annotate(page, sampleExcerpt, "请补上太阳风参数。");
  const lines = await linesOf(paragraph, sampleExcerpt);
  expect(lines.length).toBeGreaterThan(1);
  await expect(rail.locator("footer textarea")).toHaveCount(0);
  await expect(pop).toBeInViewport({ ratio: 0.99 });
  const box = await pop.boundingBox();
  expect(box.y - lines.at(-1).bottom).toBeCloseTo(10, 0);
  await saveNote(rail, 1);
  await expect(pop).toHaveCount(0);
  const hover = async (line) => page.mouse.move(line.left + 12, line.top + line.height / 2);
  await hover(lines[0]);
  await expect(pop).toContainText("请补上太阳风参数。");
  const edit = button(pop, "编辑批注 1");
  const editBox = await edit.boundingBox();
  await page.mouse.move(editBox.x + 8, editBox.y + 8, { steps: 9 });
  await edit.click();
  await expect(rail.getByLabel("批注内容")).toHaveValue("请补上太阳风参数。");
  await rail.getByLabel("批注内容").fill("请标注观测时间。");
  await saveNote(rail, 1);
  const tail = lines.at(-1);
  await hover(tail);
  await expect(pop).toContainText("请标注观测时间。");
  await page.mouse.move(tail.right + 5, tail.top + tail.height / 2);
  await expect(pop).toHaveCount(0);
  await hover(lines[0]);
  await expect(pop).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pop).toHaveCount(0);
  await expect(rail).toBeVisible();
  await hover(tail);
  await expect(pop).toBeVisible();
  const last = rail.locator(".art-markdown p").last();
  await last.scrollIntoViewIfNeeded();
  await expect(pop).toHaveCount(0);
  await annotate(page, "最后一段", "请补充来源。");
  await expect(pop).toHaveAttribute("data-side", "above");
  await saveNote(rail, 2);
  await hover((await linesOf(last, "最后一段"))[0]);
  await expect(pop).toContainText("请补充来源。");
  await expect(pop).toBeInViewport({ ratio: 0.99 });
  await button(pop, "删除批注 2").click();
  await expect(button(rail, "1 处待发送")).toBeVisible();
  expect(turns(backend)).toHaveLength(0);
});

test("页尾首次保存批注后原文可见，放大侧栏后仍可悬停", async ({ page }) => {
  const { rail } = await openAnnotatedReport(page);
  const last = rail.locator(".art-markdown p").last();
  await last.scrollIntoViewIfNeeded();
  await annotate(page, "最后一段", "重新计算");
  await saveNote(rail, 1);
  await expect(last).toBeInViewport({ ratio: 0.97 });
  const pop = rail.locator(".art-note-popover");
  await expect(pop).toHaveCount(0);
  await button(page, "放大右侧栏").click();
  await expect(button(page, "还原右侧栏")).toBeVisible();
  await last.scrollIntoViewIfNeeded();
  const [line] = await linesOf(last, "最后一段");
  await page.mouse.move(line.left + 12, line.top + line.height / 2);
  await expect(pop).toContainText("重新计算");
  await expect(pop).toBeInViewport({ ratio: 0.99 });
  await page.mouse.move(1, 1);
  await expect(pop).toHaveCount(0);
});

test.describe("触屏批注", () => {
  test.use({ hasTouch: true, viewport: { width: 477, height: 665 } });
  test("轻点划线查看，点空白收起，浮窗不溢出侧栏", async ({ page }) => {
    const { backend, rail } = await openAnnotatedReport(page);
    await annotate(page, "日冕物质抛射", "检查样本量");
    await saveNote(rail, 1);
    const pop = rail.locator(".art-note-popover");
    const [line] = await linesOf(rail.locator(".art-markdown p").first(), "日冕物质抛射");
    await page.touchscreen.tap(line.left + 10, line.top + line.height / 2);
    await expect(pop).toContainText("检查样本量");
    const area = await rail.boundingBox();
    const box = await pop.boundingBox();
    expect(box.x).toBeGreaterThan(area.x);
    expect(box.x + box.width).toBeLessThan(area.x + area.width);
    await page.touchscreen.tap(area.x + 5, area.y + 30);
    await expect(pop).toHaveCount(0);
    await expect(button(rail, "1 处待发送")).toBeVisible();
    expect(turns(backend)).toHaveLength(0);
  });
});

test("实际拖选后回车和连续点击保存都不会立即发给 Agent", async ({ page }) => {
  const backend = await mockBotBackend(page);
  await snapshot(page, normalThreadId, [
    user("u1"), final("m1", "### 研究报告\n\n样本用相同的窗口进行对照。详见 deliverables/results.md。"),
  ]);
  await page.goto("/?assistantId=JW&threadId=" + normalThreadId);
  await link(page, /结果 A1/).click();
  const rail = preview(page);
  const passage = rail.locator(".art-markdown p").first();
  await expect(passage).toBeInViewport();
  const rect = await passage.boundingBox();
  await page.mouse.move(rect.x + 2, rect.y + 12);
  await page.mouse.down();
  await page.mouse.move(rect.x + 102, rect.y + 12, { steps: 8 });
  await page.mouse.up();
  await rail.getByRole("button", { name: "批注", exact: true }).click();
  const editor = rail.getByLabel("批注内容");
  await editor.fill("请比较");
  await editor.press("Enter");
  await expect(editor).toHaveValue("请比较\n");
  const save = button(rail, "保存批注");
  await page.mouse.dblclick(...await save.evaluate(el => {
    const r = el.getBoundingClientRect();
    return [r.x + r.width / 2, r.y + r.height / 2];
  }), { delay: 35 });
  await expect(button(rail, "1 处待发送")).toBeVisible();
  expect(turns(backend)).toHaveLength(0);
});

test("Agent 忙时批注进入当前会话队列，不打断正在进行的任务", async ({ page }) => {
  const backend = await mockBotBackend(page);
  await snapshot(page, normalThreadId, [
    user("u1"), final("m1", "### 研究报告\n\n样本初步统计完成。详见 deliverables/summary.md。"),
    user("u2"),
  ], "running");
  await page.goto("/?assistantId=JW&threadId=" + normalThreadId);
  await link(page, /结果 A1/).click();
  await annotate(page, "样本初步统计完成", "请标出样本数");
  await saveNote(preview(page), 1);
  await button(preview(page), "发送评论").click();
  await expect(page.getByTestId("queue-counter")).toHaveText("1/1");
  await expect(page.getByLabel("排队消息", { exact: true })).toContainText("请标出样本数");
  await expect(button(preview(page), "发送评论")).toHaveCount(0);
  await expect.poll(() => highlights(page)).toEqual(["样本初步统计完成"]);
  expect(turns(backend)).toHaveLength(0);
});

test("右栏从收起状态打开时，长对话保留标题和底部输入框", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await mockBotBackend(page);
  const longText = "在相同窗口下，对照两批观测数据的变化，给出计算结果并注明局限。".repeat(32);
  await snapshot(page, normalThreadId, [
    user("u1"), final("old", longText), user("u2"),
    final("m1", "### 研究报告\n\n" + longText + "\n\n详见 deliverables/summary.md。"),
  ]);
  await page.goto("/?assistantId=JW&threadId=" + normalThreadId);
  const toggle = page.getByTestId("workspace-sidebar-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const last = link(page, /结果 A1/);
  await expect(last).toBeInViewport();
  const dock = page.locator(".chat-composer-dock");
  const bottom = async () => dock.evaluate(el => Math.round(el.getBoundingClientRect().bottom));
  const initialBottom = await bottom();
  await last.click();
  await expect(preview(page)).toBeInViewport({ ratio: 0.99 });
  await expect(toggle).toBeInViewport();
  await expect(last).toBeInViewport();
  await expect.poll(bottom).toBe(initialBottom);
  await button(page, "关闭 结果 A1").click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeInViewport();
  await expect.poll(bottom).toBe(initialBottom);
  await expect(last).toBeFocused();
});

test("发送后重新载入会话，多个链接复用侧栏并按实际选区定位重复原文", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const backend = await mockBotBackend(page);
  const duplicate = "需要复核的数字";
  const items = [user("u1"), final("report", "### 研究报告\n\n第一段的观测时间。\n\n" +
    duplicate + "是 1。\n\n" + "一系列中间过程。\n\n".repeat(30) + duplicate + "是 2。")];
  await snapshot(page, normalThreadId, items);
  await page.goto("/?assistantId=JW&threadId=" + normalThreadId);
  await link(page, /结果 A1/).click();
  const rail = preview(page);
  const popover = rail.getByRole("dialog");
  await annotate(page, "第一段", "补一下日期");
  await saveNote(rail, 1);
  const last = rail.locator(".art-markdown p").last();
  await last.scrollIntoViewIfNeeded();
  await last.evaluate((p, length) => window.getSelection().setBaseAndExtent(p.firstChild, 0, p.firstChild, length), duplicate.length);
  await button(rail, /^批注$/).click();
  await rail.getByLabel("批注内容").fill("核对第二个数字");
  await saveNote(rail, 2);
  await button(rail, "发送评论").click();
  await expect.poll(() => turns(backend)).toHaveLength(1);
  const raw = turns(backend)[0].body.text;
  expect(raw).toMatch(/2\. 原文（位置 \d+）\n> 需要复核的数字/);
  items.push(review("persisted", raw));
  await page.reload();
  await expect(comments(page)).toHaveCount(2);
  await expect(page.locator(".art-review-message")).not.toContainText(duplicate);
  await comments(page).last().click();
  await expect(popover).toContainText("核对第二个数字");
  await expect(popover).toContainText("已发送");
  await expect(last).toBeInViewport();
  await expect.poll(() => highlights(page)).toEqual(["第一段", duplicate]);
  await button(rail, "收起批注").click();
  const rect = (await linesOf(last, duplicate))[0];
  await page.mouse.move(rect.left + 6, rect.top + 5);
  await expect(popover).toContainText("核对第二个数字");
  await comments(page).first().click();
  await expect(rail.locator(".art-markdown p").first()).toBeInViewport();
  await expect(popover).toContainText("补一下日期");
  await expect(popover).toHaveAttribute("data-side", "below");
  await expect(button(rail, /删除批注|编辑批注|发送评论/)).toHaveCount(0);
  await annotate(page, "观测时间", "这是第三条");
  await comments(page).last().click();
  await expect(popover).toContainText("核对第二个数字");
  await expect(button(rail, "1 处待发送")).toBeVisible();
  await expect(page.getByRole("tab", { name: /结果 A1/ })).toHaveCount(1);
  expect(turns(backend)).toHaveLength(1);
});

test("旧版批注跨 Markdown 行内样式，切换版本后可从链接返回对应版本", async ({ page }) => {
  await mockBotBackend(page);
  const delivery = version => tool("t" + version, "jw_task_complete", {
    task: { id: "task", code: "TASK-12", title: "对照报告",
      result: { id: "result-" + version, conclusion: "第 " + version + " 次复核" } },
  });
  await snapshot(page, normalThreadId, [
    user("start"), delivery(1), final("m1", "原始计算为 **6**，前后相同。"),
    review("old", "结果批注（TASK-12 · A1 · v1 · 对照报告 · 金乌）\n\n1. 原文\n> 计算为 6，前后\n\n评论\n和基线比较"),
    review("later", "结果批注（TASK-12 · A1 · v1 · 对照报告 · 金乌）\n\n1. 原文\n> 第 1 次复核\n\n评论\n补充误差"),
    delivery(2), final("m2", "新的计算结果。"),
  ]);
  await page.goto("/?assistantId=JW&threadId=" + normalThreadId);
  await expect(comments(page)).toHaveText(["结果 A1 · v1 · 批注 1", "结果 A1 · v1 · 批注 2"]);
  await comments(page).last().click();
  await expect(preview(page).getByRole("dialog")).toContainText("补充误差");
  await comments(page).first().click();
  await expect(preview(page).getByRole("dialog")).toContainText("和基线比较");
  await expect.poll(() => highlights(page)).toEqual(["计算为 6，前后", "第 1 次复核"]);
  await page.getByLabel("结果版本").selectOption("2");
  await expect.poll(() => highlights(page)).toEqual([]);
  await comments(page).first().click();
  await expect(page.getByLabel("结果版本")).toHaveValue("1");
  await expect(preview(page).getByRole("dialog")).toContainText("和基线比较");
});
