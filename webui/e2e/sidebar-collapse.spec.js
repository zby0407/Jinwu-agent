import { test, expect } from "@playwright/test";

const config = { deploymentUrl: "**/be", assistantId: "JW" };
const firstId = "00000000-0000-4000-8000-000000000091";
const secondId = "00000000-0000-4000-8000-000000000092";
const updated = "2026-12-09T13:00:00Z";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/jw-config", (route) =>
    route.fulfill({ json: { desktopManaged: false } })
  );
  // A regression run must never reach a locally running backend.
  await page.route(`${config.deploymentUrl}/**`, (route) => route.abort());
  await page.route(`${config.deploymentUrl}/api/runtime-status`, (route) =>
    route.fulfill({
      json: { backendReady: true, canSend: true, agentRuntime: "codex" },
    })
  );
  await page.route(`${config.deploymentUrl}/info`, (route) =>
    route.fulfill({ json: { version: "test" } })
  );
  await page.route(`${config.deploymentUrl}/threads/search`, (route) =>
    route.fulfill({
      json: [
        {
          thread_id: firstId,
          updated_at: updated,
          status: "busy",
          metadata: { title: "耀斑预测实验", graph_id: "JW" },
        },
        {
          thread_id: secondId,
          updated_at: updated,
          status: "idle",
          metadata: { title: "调研太阳风论文", graph_id: "JW" },
        },
      ],
    })
  );
  await page.route(`${config.deploymentUrl}/api/codex/threads/list*`, (route) =>
    route.fulfill({
      json: {
        threads: [
          {
            id: firstId,
            updatedAt: Math.floor(new Date(updated).getTime() / 1000),
            status: "busy",
            title: "耀斑预测实验",
            description: "",
          },
          {
            id: secondId,
            updatedAt: Math.floor(new Date(updated).getTime() / 1000),
            status: "idle",
            title: "调研太阳风论文",
            description: "",
          },
        ],
      },
    })
  );
  await page.addInitScript(
    (value) => localStorage.setItem("jw-config", JSON.stringify(value)),
    config
  );
});

test("hovering the brand reveals a collapse control that folds the sessions sidebar", async ({
  page,
}) => {
  await page.goto("/");
  const sidebar = page.locator("#research-history-sidebar");
  const collapseButton = page.getByRole("button", { name: "折叠左侧会话栏" });
  await expect(collapseButton).toBeVisible();
  await expect(collapseButton).toHaveAttribute("aria-expanded", "true");
  await expect(collapseButton).toHaveAttribute(
    "aria-controls",
    "research-history-sidebar"
  );
  await expect(sidebar).toBeVisible();
  await expect(
    page.getByRole("separator", { name: "调整左侧会话栏宽度" })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^耀斑预测实验/ })
  ).toBeVisible();

  // 指针悬停：logo 淡出为折叠图标。
  await collapseButton.hover();
  await expect(collapseButton.locator("img")).toHaveCSS("opacity", "0");
  await expect(collapseButton.locator(".platform-brand-toggle-icon")).toHaveCSS(
    "opacity",
    "1"
  );

  await collapseButton.click();
  await expect(sidebar).toBeHidden();
  await expect(sidebar).toHaveCSS("width", "0px");
  await expect(
    page.getByRole("separator", { name: "调整左侧会话栏宽度" })
  ).toHaveCount(0);
  // 折叠后的会话内容退出无障碍树与 Tab 序。
  await expect(page.getByRole("button", { name: /^耀斑预测实验/ })).toHaveCount(
    0
  );

  // 展开入口常驻同一位置，悬停显示展开图标。
  const expandButton = page.getByRole("button", { name: "展开左侧会话栏" });
  await expect(expandButton).toBeVisible();
  await expect(expandButton).toHaveAttribute("aria-expanded", "false");
  await expandButton.hover();
  await expect(expandButton.locator(".platform-brand-toggle-icon")).toHaveCSS(
    "opacity",
    "1"
  );
  await expandButton.click();
  await expect(
    page.getByRole("button", { name: "折叠左侧会话栏" })
  ).toHaveAttribute("aria-expanded", "true");
  await expect(sidebar).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^耀斑预测实验/ })
  ).toBeVisible();

  // 会话选择逻辑保留。
  await page.getByRole("button", { name: /^调研太阳风论文/ }).click();
  await expect(page).toHaveURL(new RegExp(`threadId=${secondId}`));
});

test("keyboard focus and activation toggle the sessions sidebar", async ({
  page,
}) => {
  await page.goto("/");
  const collapseButton = page.getByRole("button", { name: "折叠左侧会话栏" });
  await expect(collapseButton).toBeVisible();
  // 消息输入框挂载后自动聚焦；先回到 body，从外壳首个可聚焦控件开始。
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press("Tab");
  await expect(collapseButton).toBeFocused();
  // 键盘聚焦同样切换为折叠图标。
  await expect(collapseButton.locator(".platform-brand-toggle-icon")).toHaveCSS(
    "opacity",
    "1"
  );
  await page.keyboard.press("Enter");
  const expandButton = page.getByRole("button", { name: "展开左侧会话栏" });
  await expect(page.locator("#research-history-sidebar")).toBeHidden();
  await expect(expandButton).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.locator("#research-history-sidebar")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "折叠左侧会话栏" })
  ).toBeFocused();
});

test("views without the sessions sidebar keep the brand as home navigation", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "折叠左侧会话栏" }).click();
  await expect(page.locator("#research-history-sidebar")).toBeHidden();

  const navigation = page.getByRole("navigation", { name: "平台导航" });
  await navigation.getByRole("button", { name: "工作台" }).click();
  await expect(page.getByRole("heading", { name: "科研工作台" })).toBeVisible();
  const homeBrand = page.getByRole("button", { name: "返回工作台" });
  await expect(homeBrand).toBeVisible();
  await expect(homeBrand).not.toHaveAttribute("aria-expanded");
  await homeBrand.hover();
  await expect(homeBrand.locator("img")).toHaveCSS("opacity", "1");
  await expect(homeBrand.locator(".platform-brand-toggle-icon")).toHaveCount(0);

  // 回到会话视图后折叠状态保留。
  await navigation.getByRole("button", { name: "金乌科研助手" }).click();
  await expect(
    page.getByRole("button", { name: "展开左侧会话栏" })
  ).toBeVisible();
  await expect(page.locator("#research-history-sidebar")).toBeHidden();
});

test("collapse works in dark mode and on narrow desktop widths", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const collapseButton = page.getByRole("button", { name: "折叠左侧会话栏" });
  await collapseButton.hover();
  await expect(collapseButton.locator(".platform-brand-toggle-icon")).toHaveCSS(
    "opacity",
    "1"
  );
  await collapseButton.click();
  await expect(page.locator("#research-history-sidebar")).toBeHidden();

  await page.setViewportSize({ width: 800, height: 720 });
  await expect(page.locator("#research-history-sidebar")).toBeHidden();
  await page.getByRole("button", { name: "展开左侧会话栏" }).click();
  await expect(page.locator("#research-history-sidebar")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^耀斑预测实验/ })
  ).toBeVisible();
});

test("mobile layout keeps the header brand as home navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "折叠左侧会话栏" })
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "返回工作台" })).toBeVisible();
  await page.getByRole("button", { name: "打开平台导航" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});
