import { test, expect } from "@playwright/test";
import { botThreadId, mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

const marker = "\n\n引用内容：\n> 对象引用：";
const input = page => page.getByRole("textbox", { name: "消息", exact: true });
const filter = (page, name) => page.getByRole("group", { name: "引用类型" }).getByRole("button", { name, exact: true });
const chips = page => page.getByRole("list", { name: "引用对象" });

async function mockCatalog(page) {
  await page.route("**/api/projects", route => route.fulfill({ json: {
    projects: [{ id: "solar-flares", name: "太阳耀斑预报", description: "活动区监测" }],
  } }));
  await page.route("**/be/api/data-sources", route => route.fulfill({ json: {
    sources: [
      { id: "silso-monthly-total-v2", title_zh: "SILSO 月度总黑子数", provider: "SILSO", query_mode: "local_dataset", enabled: true },
      { id: "offline", title_zh: "未启用数据", provider: "NOAA", query_mode: "local_dataset", enabled: false },
      { id: "remote", title_zh: "在线查询", provider: "NASA", query_mode: "tap", enabled: true },
    ],
  } }));
}

test("bot 手机端可组合引用、去重、移除，按 ID 发送并在历史中显示", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const { requests } = await mockBotBackend(page);
  await mockCatalog(page);
  await page.goto("/?view=bot");
  const box = input(page);
  await box.fill("对照@");
  await filter(page, "会话").click();
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(box).toBeFocused();
  await page.getByRole("option", { name: /太阳风数据整理/ }).click();
  await expect(box).toHaveValue("对照");
  await expect(chips(page)).toContainText("太阳风数据整理");
  await box.fill("对照＠太阳风");
  await box.press("Tab");
  await expect(box).toHaveValue("对照");
  await expect(chips(page).getByRole("listitem")).toHaveCount(1);
  await box.fill("对照@");
  await filter(page, "项目").click();
  await page.getByRole("option", { name: /太阳耀斑预报/ }).click();
  await chips(page).getByRole("button", { name: /移除项目/ }).click();
  await expect(chips(page)).not.toContainText("太阳耀斑预报");
  await box.fill("对照@solar-flares");
  await expect(page.getByRole("option", { name: /太阳耀斑预报/ })).toBeVisible();
  await box.press("Enter");
  await expect(box).toHaveValue("对照");
  await box.fill("对照@");
  await filter(page, "数据集").click();
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: /月度总黑子数/ }).click();
  await expect(chips(page).getByRole("listitem")).toHaveCount(3);
  await expect(box).toHaveValue("对照");
  expect(requests.some(row => row.path === "/api/codex/turns")).toBe(false);
  await box.fill("对照这些资料");
  await box.press("Enter");
  const sent = () => requests.find(row => row.path === "/api/codex/turns")?.body;
  await expect.poll(sent).toBeTruthy();
  expect(sent().threadId).toBe(botThreadId);
  const [question, data] = sent().text.split(marker);
  expect(question).toBe("对照这些资料");
  expect(JSON.parse(data)).toEqual([
    { kind: "thread", id: normalThreadId, title: "太阳风数据整理" },
    { kind: "project", id: "solar-flares", title: "太阳耀斑预报" },
    { kind: "dataset", id: "silso-monthly-total-v2", title: "SILSO 月度总黑子数" },
  ]);
  await page.reload();
  await expect(chips(page)).toContainText("SILSO 月度总黑子数");
  await expect(page.locator(".chat-user-message")).not.toContainText("对象引用：");
});

test("普通会话排除自己，数据目录不可用时仍可搜索项目", async ({ page }) => {
  await mockBotBackend(page);
  await mockCatalog(page);
  await page.route("**/be/api/data-sources", route => route.fulfill({ status: 503 }));
  await page.goto("/?threadId=" + normalThreadId);
  await input(page).fill("@");
  await filter(page, "会话").click();
  await expect(page.getByRole("listbox")).toContainText("暂无可引用的会话");
  await filter(page, "数据集").click();
  await expect(page.getByRole("listbox")).toContainText("数据集暂时无法加载");
  await filter(page, "项目").click();
  await input(page).pressSequentially("solar");
  await input(page).press("Tab");
  await expect(chips(page)).toContainText("太阳耀斑预报");
  await expect(input(page)).toHaveValue("");
});

test("引用对象可与附件和论文一同回显，损坏的引用按原文显示", async ({ page }) => {
  const refs = [{ kind: "dataset", id: "sample", title: "黑子统计" }];
  const paper = { id: "p1", title: "Sunspot analysis", authors: ["Reviewer"], abstract: "Methods" };
  const text = "对照资料" + marker + JSON.stringify(refs)
    + "\n\n引用内容：\n> 每日论文：" + JSON.stringify(paper)
    + "\n\nWorkspace files uploaded for this request:\n- /inputs/data.csv";
  await mockBotBackend(page, { messages: [
    { role: "user", content: text },
    { role: "assistant", content: "好" },
    { role: "user", content: "损坏的记录" + marker + "[null]" },
  ] });
  await page.goto("/?view=bot");
  const first = page.locator(".chat-user-message").first();
  await expect(first).toContainText("黑子统计");
  await expect(first).toContainText("Sunspot analysis");
  await expect(first).toContainText("data.csv");
  await expect(first).not.toContainText("对象引用：");
  await expect(page.locator(".chat-user-message").last()).toContainText("[null]");
});

test("有多页候选时只滚动菜单，确认后保留光标两边的正文", async ({ page }) => {
  await mockBotBackend(page);
  await page.route("**/be/api/codex/threads/list?*", route => route.fulfill({
    json: { threads: Array.from({ length: 35 }, (_, i) => ({
      title: "比较试验 " + i, id: "compare-" + i, kind: "chat", updatedAt: 1765430400,
    })) },
  }));
  await page.goto("/?view=bot");
  const box = input(page);
  await box.fill("核对结果");
  await box.press("ArrowLeft");
  await box.press("ArrowLeft");
  await box.pressSequentially("@");
  await filter(page, "会话").click();
  await expect(page.getByRole("option")).toHaveCount(35);
  const before = await box.boundingBox();
  await box.press("ArrowUp");
  await expect(page.getByRole("option", { name: /比较试验 34/ })).toBeInViewport();
  expect(Math.abs((await box.boundingBox()).y - before.y)).toBeLessThan(2);
  await box.press("Tab");
  await expect(box).toHaveValue("核对结果");
  await expect(chips(page)).toContainText("比较试验 34");
  await box.pressSequentially("A");
  await expect(box).toHaveValue("核对A结果");
});
