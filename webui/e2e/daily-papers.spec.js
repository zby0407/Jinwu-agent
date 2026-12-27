import { test, expect } from "@playwright/test";
import { mockBotBackend } from "./helpers/bot-backend.js";

const preferences = {
  enabled: true, time: "09:00", topics: ["solar flare", "sunspot"], query: "",
  journals: ["Solar Physics", "The Astrophysical Journal"], exclude: ["review"],
  limit: 10, deduplicate: true, days: 30,
};

const papers = [
  ["Solar Physics", "Tracking magnetic flux emergence before solar flares",
    "We compare the emergence of magnetic flux in active regions with the timing of subsequent flares. A sequence of vector magnetograms reveals changes in the field near the polarity inversion line."],
  ["The Astrophysical Journal", "The role of coronal loops in energy transport",
    "We investigate the evolution of coronal loops across multiple ultraviolet passbands. The observed cooling sequence constrains the characteristic time scale for energy release."],
  ["Solar Physics", "A hemispheric view of sunspot activity across solar cycles",
    "We examine differences in the timing of sunspot maxima between the northern and southern hemispheres using daily records of active regions."],
].map(([journal, title, abstract], i) => ({
  id: `openalex:W${i}`, source_id: `openalex:W${i}`, journal, title, abstract,
  url: `https://example.org/papers/${i}`, published: `2026-12-${20-i}`, provider: "openalex",
  authors: ["R. Chen", "M. Taylor", "S. Li"], categories: ["Solar physics"], doi: "", pdf_url: "",
}));

const issue = {
  id: "2026-12-22", title: "2026-12-22 · 每日论文", date: "2026-12-22",
  papers, topics: preferences.topics, ai_brief: "本期共收录 3 篇文献，围绕太阳耀斑、磁通量与黑子活动展开。",
};
const delivered = {
  id: "delivery1", trigger: "scheduled", status: "success", issue_id: issue.id,
  started_at: "2026-12-22T01:00:00Z", finished_at: "2026-12-22T01:00:11Z",
  preferences, sources: ["openalex"], errors: [], papers, count: papers.length, kb_sync: { synced: 2, skipped: 1 },
};
const failure = {
  ...delivered, id: "failure", trigger: "catchup", status: "failed", papers: [], count: 0,
  issue_id: null, errors: ["OpenAlex 请求超时，请稍后重试。"], kb_sync: null,
  started_at: "2026-12-21T03:16:00Z", finished_at: "2026-12-21T03:16:08Z",
};

async function setup(page) {
  const backend = await mockBotBackend(page);
  await page.route("**/auth/**", route => route.fulfill({ status: 404 }));
  let state = {
    preferences, records: [delivered, failure], next_run: "2026-12-23T01:00:00Z", running: false,
    issues: [issue, { id: "2026-12-20", date: "2026-12-20", papers: [papers[2]] }],
  };
  const calls = [];
  await page.route("**/be/api/daily-papers**", route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: state });
    const body = req.postDataJSON();
    calls.push(body);
    if (req.url().endsWith("/translate")) return route.fulfill({ json: { title_zh: "耀斑前的磁通量演化", abstract_zh: "摘要译文" } });
    if (req.method() === "PUT") {
      state = { ...state, preferences: body, next_run: body.enabled ? `2026-12-23T${body.time}:00+08:00` : null };
      return route.fulfill({ json: state });
    }
    const record = { ...delivered, id: `manual${calls.length}`, trigger: "manual", status: "empty", count: 0, issue_id: null, papers: [], kb_sync: null };
    state = { ...state, records: [record, ...state.records] };
    return route.fulfill({ json: { ...state, record, issue: null } });
  });
  await page.route("**/be/api/kb/sources**", route => route.fulfill({ json: papers }));
  await page.route("**/be/api/kb/entries**", route => route.fulfill({ json: [] }));
  await page.route("**/be/api/solar-live/**", route => route.abort());
  await page.route("**/be/api/data-sources", route => route.fulfill({ json: { sources: [] } }));
  await page.route("**/be/api/kb/overview", route => route.fulfill({ json: { entries: 0 } }));
  await page.route(/\/be\/api\/tasks(?:\?|$)/, route => route.fulfill({
    json: { items: backend.tasks, next_cursor: null, total: backend.tasks.length, workspace_revision: 12 },
  }));
  await page.route("**/be/api/cron/messages?*", route => route.fulfill({ json: { messages: [{
    runId: "daily-papers:delivery1", jobName: "每日论文 · 新增 3 篇", trigger: "daily-papers",
    status: "completed", completedAt: delivered.finished_at, feedback: `Solar Physics · ${papers[0].title}`, deliverables: [],
  }] } }));
  return calls;
}

async function shot(page, name) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(await page.locator(".daily-papers-view").evaluate(el => el.clientWidth)).toBeGreaterThan(300);
  if (process.env.PAPERS_SCREENSHOTS) {
    if (page.viewportSize().width >= 1024) {
      await expect.poll(() => page.locator(".platform-sidebar-brand img").evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    }
    await page.screenshot({ path: `${process.env.PAPERS_SCREENSHOTS}/${name}.png`, animations: "disabled" });
  }
}

test("guide follows the visible batch, retries independently and opens a filtered-out paper", async ({ page }) => {
  const other = await setup(page);
  const pending = { status: "pending", key: "original", abstract_count: 3 };
  const previous = { id: "2026-12-20", date: "2026-12-20", papers: [papers[2]],
    brief: { status: "insufficient", key: "previous", abstract_count: 0 } };
  const snapshot = brief => ({ preferences, records: [], issues: [{ ...issue, brief }, previous] });
  const pick = { paper_id: papers[1].id, finding: "日冕环冷却顺序约束了能量释放时标。",
    reason: "可比较多个紫外波段。", evidence: papers[1].abstract };
  const generated = { ...pending, status: "generated", summary: "本期关注日冕环冷却。", picks: [pick] };
  const calls = [];
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  await page.route("**/be/api/daily-papers", route => route.fulfill({ json: snapshot(pending) }));
  await page.route("**/be/api/daily-papers/brief", async route => {
    const body = route.request().postDataJSON();
    calls.push(body);
    if (body.key === pending.key) {
      await slow;
      return route.fulfill({ json: generated });
    }
    return route.fulfill({ json: { ...generated, key: body.key, summary: "更新后的发现。" } });
  });
  await page.goto("/?view=papers");
  await expect(page.getByText(/正在根据 3 篇摘要/)).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(3);
  const select = page.getByLabel("选择每日论文期数");
  await select.selectOption(previous.id);
  const arrived = page.waitForResponse("**/be/api/daily-papers/brief");
  release();
  await arrived;
  await expect(page.getByText(/本期没有可用摘要/)).toBeVisible();
  await expect(page.getByText(generated.summary)).toHaveCount(0);
  await select.selectOption(issue.id);
  const guide = page.getByRole("region", { name: "本期 AI 导读" });
  await expect(guide).toContainText(pick.reason);
  await guide.getByText("摘要原句").click();
  await expect(guide.getByRole("blockquote")).toHaveText(pick.evidence);
  await page.getByPlaceholder("筛选标题、作者、摘要…").fill("sunspot");
  await expect(page.getByRole("article")).toHaveCount(1);
  await guide.getByRole("button", { name: /#2/ }).click();
  await expect(page.getByRole("article").nth(1)).toBeFocused();
  await expect(page.locator(".daily-papers-view aside").last()).toContainText(papers[1].title);
  await page.route("**/be/api/daily-papers/refresh", route => route.fulfill({ json: {
    ...snapshot({ ...pending, key: "updated", status: "failed" }), record: delivered,
  } }));
  await page.getByRole("button", { name: "拉取今日论文" }).click();
  await expect(guide).toHaveCount(0);
  await expect(page.getByText("导读未生成")).toBeVisible();
  await page.getByRole("button", { name: "重试生成" }).click();
  await expect(guide).toContainText("更新后的发现。");
  await page.getByRole("button", { name: /收藏夹/ }).click();
  await expect(guide).toHaveCount(0);
  expect(calls).toEqual([
    { issue_id: issue.id, key: pending.key, retry: false },
    { issue_id: issue.id, key: "updated", retry: true },
  ]);
  expect(other).toEqual([]);
});

test("original daily papers reader and inspector", async ({ page }) => {
  await setup(page);
  await page.clock.setFixedTime(new Date("2026-12-22T04:00:00Z"));
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto("/?view=papers");
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(page.getByText("论文操作台")).toBeVisible();
  await expect(page.getByRole("button", { name: "推送设置" })).toHaveCount(0);
  await expect(page.getByText("推送记录")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: issue.title })).toBeVisible();
  await expect(page.getByRole("article").first()).toContainText("已在文献库");
  await shot(page, "default");
  const inspector = page.locator(".daily-papers-view aside").last();
  await page.getByRole("article").nth(1).getByRole("heading").click();
  await expect(inspector).toContainText(papers[1].title);
  await inspector.getByRole("button", { name: "沉淀到 LLM Wiki" }).click();
  await expect(inspector.getByText("提交为 LLM Wiki 候选条目")).toBeVisible();
  await inspector.getByRole("button", { name: "沉淀到 LLM Wiki" }).click();
  await expect(inspector.getByText("提交为 LLM Wiki 候选条目")).toHaveCount(0);
  const first = page.getByRole("article").first();
  await first.getByRole("button", { name: "翻译中文" }).click();
  await expect(first).toContainText("耀斑前的磁通量演化");
  await first.getByRole("button", { name: "查看原文" }).click();
  await page.getByRole("button", { name: "收藏论文" }).first().click();
  await page.getByRole("button", { name: "标记已读" }).first().click();
  await page.reload();
  await expect(page.getByRole("button", { name: "取消收藏" })).toBeVisible();
  await expect(page.getByRole("button", { name: "已读", exact: true })).toBeVisible();
  await page.getByLabel("选择每日论文期数").selectOption("2026-12-20");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: /收藏夹/ }).click();
  await expect(page.getByRole("article")).toContainText(papers[0].title);
  await page.getByPlaceholder("在收藏夹中搜索…").fill("unmatched");
  await expect(page.getByRole("article")).toHaveCount(0);
});

async function openSettings(page) {
  await page.getByRole("button", { name: "研究主题", exact: true }).click();
  await page.getByRole("button", { name: "推送设置", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "推送设置" });
  await expect(dialog.getByRole("switch")).toBeVisible();
  return dialog;
}

test("daily papers saves schedule and journals independently of manual fetch", async ({ page }) => {
  const calls = await setup(page);
  await page.clock.setFixedTime(new Date("2026-12-22T04:00:00Z"));
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto("/?view=papers");
  await page.getByRole("button", { name: "研究主题", exact: true }).click();
  await expect(page.getByRole("button", { name: "推送设置" })).toHaveCount(1);
  await expect(page.getByText("关注关键词：")).toBeVisible();
  await shot(page, "entry");
  await page.getByRole("button", { name: "推送设置" }).click();
  const dialog = page.getByRole("dialog", { name: "推送设置" });
  await expect(dialog).toContainText("下次 2026-12-23 09:00");
  await shot(page, "settings");
  await page.getByRole("button", { name: "移除 Solar Physics" }).click();
  await page.getByLabel("指定期刊", { exact: true }).fill("0038-0938");
  await page.getByLabel("指定期刊", { exact: true }).press("Enter");
  await page.getByRole("switch").click();
  await page.getByLabel("每日推送时间").fill("08:35");
  await page.getByRole("button", { name: "保存偏好" }).click();
  await expect(dialog).toContainText("已暂停自动推送");
  expect(calls).toEqual([{ ...preferences, enabled: false, time: "08:35", journals: ["The Astrophysical Journal", "0038-0938"] }]);
  await page.reload();
  await openSettings(page);
  await expect(dialog.getByRole("switch")).not.toBeChecked();
  await expect(page.getByLabel("每日推送时间")).toHaveValue("08:35");
  await page.getByRole("button", { name: "清空指定期刊" }).click();
  await page.getByRole("switch").click();
  await page.getByRole("button", { name: "保存偏好" }).click();
  await expect(dialog).toContainText("下次 2026-12-23 08:35");
  expect(calls[1].journals).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await page.getByPlaceholder("添加关键词后回车…").fill("CME");
  await page.getByPlaceholder("添加关键词后回车…").press("Enter");
  await page.getByLabel("每次拉取").selectOption("15");
  await page.getByRole("button", { name: "推送设置" }).click();
  await expect(dialog).toContainText("CME · 每次 15 篇");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.getByLabel("每次拉取")).toHaveValue("15");
  await expect(page.getByRole("button", { name: "移除 CME" })).toBeVisible();
  await page.getByRole("button", { name: "保存并立即拉取" }).click();
  await expect(page.getByText("暂无新增论文")).toBeVisible();
  expect(calls[2]).toEqual({ topics: [...preferences.topics, "CME"], limit: 15 });
  await expect(page.getByRole("article")).toHaveCount(3);
  await page.getByRole("button", { name: "拉取今日论文" }).click();
  await expect.poll(() => calls.length).toBe(4);
});

test("original narrow dark reader", async ({ page }) => {
  await setup(page);
  await page.clock.setFixedTime(new Date("2026-12-22T15:00:00Z"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=papers");
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(page.getByText("论文操作台")).toBeVisible();
  await shot(page, "narrow-default");
});

test("inbox summary and delivery history inside push settings", async ({ page }) => {
  const calls = await setup(page);
  await page.clock.setFixedTime(new Date("2026-12-22T15:00:00Z"));
  await page.setViewportSize({ width: 1440, height: 920 });
  await page.goto("/?view=home");
  await page.getByRole("tab", { name: /消息/ }).click();
  await expect(page.locator(".inbox-message")).toContainText(papers[0].title);
  await page.goto("/?view=papers");
  const panel = await openSettings(page);
  await panel.getByRole("button", { name: "推送记录" }).click();
  await panel.getByRole("button", { name: /定时推送/ }).click();
  await expect(panel).toContainText(papers[0].title);
  await expect(panel).toContainText("Solar Physics");
  await expect(panel).toContainText("2026-12-22 09:00");
  await shot(page, "history");
  await panel.getByRole("button", { name: /查看 2026-12-22/ }).click();
  await expect(panel).not.toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await openSettings(page);
  await shot(page, "narrow-settings");
  await panel.getByRole("button", { name: "推送记录" }).click();
  await panel.getByRole("button", { name: /失败/ }).click();
  await expect(panel).toContainText(failure.errors[0]);
  await shot(page, "narrow-retry");
  await panel.getByRole("button", { name: /按原偏好重试/ }).click();
  await expect(panel).toContainText("没有符合条件的新论文");
  expect(calls).toEqual([{ retry_id: failure.id }]);
  await panel.getByRole("button", { name: "返回设置" }).click();
  await expect(panel.getByRole("switch")).toBeVisible();
  await panel.getByRole("button", { name: "关闭推送设置" }).click();
  await page.getByRole("button", { name: "研究主题", exact: true }).click();
  await expect(page.getByRole("button", { name: "推送设置" })).toHaveCount(0);
  await expect(page.getByRole("article").first()).toBeVisible();
});
