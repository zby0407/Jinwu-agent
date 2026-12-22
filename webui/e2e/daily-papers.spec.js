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

const issue = { id: "2026-12-22", date: "2026-12-22", papers, ai_brief: "本期累计 3 篇 · 最近新增 3 篇" };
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
  expect(await page.locator(".dp-root").evaluate(el => el.clientWidth)).toBeGreaterThan(300);
  if (process.env.PAPERS_SCREENSHOTS) {
    await page.screenshot({ path: `${process.env.PAPERS_SCREENSHOTS}/${name}.png`, animations: "disabled" });
  }
}

test("daily papers saves schedule and journals independently of manual fetch and preserves favorites", async ({ page }) => {
  const calls = await setup(page);
  await page.clock.setFixedTime(new Date("2026-12-22T04:00:00Z"));
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.goto("/?view=papers");
  await expect(page.getByRole("article")).toHaveCount(3);
  await expect(page.getByText(/下次 12-23 09:00/)).toBeVisible();
  await expect(page.getByRole("article").first()).toContainText("Solar Physics");
  await page.getByRole("button", { name: "收藏论文" }).first().click();
  await page.getByRole("button", { name: "标记已读" }).first().click();
  await page.reload();
  await expect(page.getByRole("button", { name: "取消收藏" })).toBeVisible();
  await expect(page.getByRole("button", { name: "已读", exact: true })).toBeVisible();
  await shot(page, "preferences");
  await page.getByLabel("选择每日论文期数").selectOption("2026-12-20");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: /收藏夹/ }).click();
  await expect(page.getByRole("article")).toContainText(papers[0].title);
  await page.getByRole("button", { name: "移除 Solar Physics" }).click();
  await page.getByLabel("指定期刊", { exact: true }).fill("0038-0938");
  await page.getByLabel("指定期刊", { exact: true }).press("Enter");
  await page.getByRole("switch").click();
  await page.getByLabel("每日推送时间").fill("08:35");
  await page.getByRole("button", { name: "保存偏好" }).click();
  await expect(page.getByText(/已暂停每日 08:35/)).toBeVisible();
  expect(calls).toEqual([{ ...preferences, enabled: false, time: "08:35", journals: ["The Astrophysical Journal", "0038-0938"] }]);
  await page.reload();
  await expect(page.getByRole("switch")).not.toBeChecked();
  await page.getByRole("button", { name: "清空指定期刊" }).click();
  await page.getByRole("switch").click();
  await page.getByRole("button", { name: "保存偏好" }).click();
  await expect(page.getByText(/下次 12-23 08:35/)).toBeVisible();
  expect(calls[1].journals).toEqual([]);
  await page.getByRole("button", { name: "拉取今日论文" }).click();
  await expect(page.getByText("没有符合条件的新论文")).toBeVisible();
  expect(calls[2]).toEqual({});
});

test("inbox opens exact delivery; failures can be replayed in narrow dark mode", async ({ page }) => {
  const calls = await setup(page);
  await page.clock.setFixedTime(new Date("2026-12-22T15:00:00Z"));
  await page.setViewportSize({ width: 1440, height: 920 });
  await page.goto("/?view=home");
  await page.getByRole("tab", { name: /消息/ }).click();
  await expect(page.locator(".inbox-message")).toContainText(papers[0].title);
  await page.getByRole("link", { name: "查看推送" }).click();
  const panel = page.getByLabel("推送管理", { exact: true });
  await expect(panel).toContainText(papers[0].title);
  await expect(panel).toContainText("2026-12-22 09:00");
  await shot(page, "records-dark");
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByRole("button", { name: /失败/ }).click();
  await expect(panel).toContainText(failure.errors[0]);
  await shot(page, "failure-narrow");
  await panel.getByRole("button", { name: /按原偏好重试/ }).click();
  await expect(panel).toContainText("没有符合条件的新论文");
  expect(calls).toEqual([{ retry_id: failure.id }]);
  await panel.getByRole("button", { name: "关闭推送管理" }).click();
  await expect(page.getByRole("article").first()).toBeVisible();
  await page.getByLabel("搜索论文").fill("Astrophysical");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: "推送偏好", exact: true }).click();
  await expect(page.getByRole("switch")).toBeVisible();
});
