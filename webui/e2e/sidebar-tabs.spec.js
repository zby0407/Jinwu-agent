import { test, expect } from "@playwright/test";
import { mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";

const drawer = page => page.locator("#chat-workspace-drawer");
const tabs = page => drawer(page).getByRole("tablist", { name: "研究工作区" }).getByRole("tab");
const button = (page, name) => drawer(page).getByRole("button", { name, exact: true });
const start = async page => {
  await mockBotBackend(page);
  await page.route("**/api/workspace?**", route => route.fulfill({ json: {
    entries: [
      { path: "report.md", name: "report.md", ext: "md", mtime: 10, size: 12, type: "file", sourceRun: "a", readOnly: false },
      { path: "task.json", name: "task.json", ext: "json", mtime: 20, size: 12, type: "file" },
    ],
  } }));
  await page.route("**/api/workspace/file?**", route => route.fulfill({ contentType: "text/markdown", body: "# 观测报告" }));
  await page.goto("/?assistantId=JW&threadId=" + normalThreadId + "&inspector=1");
  await expect(tabs(page)).toHaveText(["新标签页"]);
  await expect(button(page, "收起右侧栏")).toHaveCount(0);
  await expect(button(page, "放大右侧栏")).toBeVisible();
};

test("新标签页按需开工具，切换、收起、关闭和重开保持顺序", async ({ page }) => {
  await start(page);
  await button(page, "工作区").click();
  await button(page, "新建标签页").click();
  await button(page, "git").click();
  await button(page, "新建标签页").click();
  await button(page, "工作区").click();
  await expect(tabs(page)).toHaveText(["工作区", "git"]);
  await expect(tabs(page).first()).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("workspace-sidebar-toggle").click();
  await expect(drawer(page)).toBeHidden();
  await page.getByTestId("workspace-sidebar-toggle").click();
  await expect(tabs(page)).toHaveText(["工作区", "git"]);
  await button(page, "关闭 工作区").click();
  await expect(tabs(page)).toHaveText(["git"]);
  await expect(tabs(page)).toHaveAttribute("aria-selected", "true");
  await tabs(page).press("Delete");
  await expect(drawer(page)).toBeHidden();
  await page.getByTestId("workspace-sidebar-toggle").click();
  await expect(tabs(page)).toHaveText(["新标签页"]);
});

test("搜索打开文件，同一来源只保留一个标签，关闭后回到工作区", async ({ page }) => {
  await start(page);
  await expect(drawer(page).getByText("task.json")).toHaveCount(0);
  await button(page, "工作区").click();
  await button(page, "新建标签页").click();
  const search = drawer(page).getByRole("searchbox");
  await search.fill("REPORT");
  await expect(drawer(page).getByRole("button", { name: /^report\.md 项目文件/ })).toBeVisible();
  await search.press("Enter");
  await expect(drawer(page).getByRole("heading", { name: "观测报告" })).toBeVisible();
  await tabs(page).first().click();
  await drawer(page).getByRole("tabpanel").getByRole("button", { name: "report.md" }).click();
  await expect(tabs(page)).toHaveText(["工作区", "report.md"]);
  await button(page, "关闭 report.md").click();
  await expect(tabs(page)).toHaveText(["工作区"]);
});

test("窄屏网址预览仅在确认后加载，禁止脚本地址", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 690 });
  await start(page);
  let reads = 0;
  await page.route("https://example.test/demo", route => {
    reads++;
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: "<!doctype html><meta charset=utf-8><p>仪器数据</p>" });
  });
  const input = drawer(page).getByRole("searchbox");
  await input.fill("javascript:alert(1)");
  await input.press("Enter");
  await expect(tabs(page)).toHaveText(["新标签页"]);
  await input.fill("https://example.test/demo");
  await expect(drawer(page).getByRole("button", { name: /^打开网页/ })).toBeVisible();
  expect(reads).toBe(0);
  await input.press("Enter");
  await expect(drawer(page).frameLocator("iframe").getByText("仪器数据")).toBeVisible();
  await expect(drawer(page).locator("iframe")).toHaveAttribute("sandbox", "allow-scripts allow-forms");
  await expect(drawer(page).getByRole("link")).toHaveAttribute("href", "https://example.test/demo");
  await expect(tabs(page)).toHaveText(["example.test"]);
});
