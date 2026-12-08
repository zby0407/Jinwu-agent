import { test, expect } from "@playwright/test";

const THREAD_ID = "00000000-0000-4000-8000-000000000061";
const CONFIG = { deploymentUrl: "/be", assistantId: "JW" };
const SHOTS = process.env.SW011_SCREENSHOTS;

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
  const requests = { files: [] };
  const json = (route, body, status = 200) =>
    route.fulfill({ status, json: body });

  await page.route("**/api/jw-config", (route) =>
    route.fulfill({ json: { desktopManaged: false } })
  );
  await page.route("**/api/workspace**", (route) => {
    const url = new URL(route.request().url());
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
        json: { backendReady: true, canSend: true, agentRuntime: "deepagents", elapsedMs: 0 },
      });
    }
    if (path === "/info") return route.fulfill({ json: { version: "test" } });
    if (path === "/ok") return route.fulfill({ json: { ok: true } });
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

test.beforeEach(async ({ page }) => {
  await mockBackend(page);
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

  const tree = page.getByRole("tabpanel", { name: "工作区" });
  await expect(tree.getByText("目录树")).toBeVisible();

  await tree.getByRole("button", { name: "analysis.py" }).click();
  const preview = page.getByRole("region", { name: "文件预览 analysis.py" });
  await expect(preview).toBeVisible();
  await expect(preview.getByText("print('peak', 138)")).toBeVisible();
  // Previews replace the file list inside the sidebar instead of a modal.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tree.getByText("目录树")).toHaveCount(0);
  await expect(preview).toBeFocused();

  const drawerHeader = drawer(page).getByRole("tablist", { name: "研究工作区" });
  expect(
    await drawerHeader.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)
  ).toBe(true);
  // The conversation toggle sits in its own row and never covers the messages.
  const scrollRootTop = (await page.locator('[data-jw-chat-scroll-root="true"]').boundingBox()).y;
  expect(scrollRootTop).toBeGreaterThanOrEqual(toggleBox.y + toggleBox.height);

  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/workspace-preview-light.png` });
  }

  await preview.getByRole("button", { name: "返回文件列表" }).click();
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
    await page.screenshot({ path: `${SHOTS}/workspace-preview-dark.png` });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    await report.getByRole("button", { name: "返回文件列表" }).click();
  }

  // Empty and error states stay inside the preview surface.
  await tree.getByRole("button", { name: "empty.txt" }).click();
  await expect(page.getByText("文件为空")).toBeVisible();
  await page.getByRole("button", { name: "返回文件列表" }).click();
  await tree.getByRole("button", { name: "broken.md" }).click();
  await expect(page.getByRole("alert").filter({ hasText: BROKEN_ERROR })).toBeVisible();
  await expect(page.getByRole("button", { name: "返回文件列表" })).toBeVisible();
  await page.getByRole("button", { name: "返回文件列表" }).click();

  await close.click();
  await expect(drawer(page)).toHaveCSS("width", "0px");
});

test("artifacts preview inside the artifacts tab", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(`/?threadId=${THREAD_ID}&inspector=1&inspectorTab=artifacts`);

  const artifacts = page.getByRole("tabpanel", { name: "产物" });
  await artifacts.getByRole("button", { name: /report\.md/ }).first().click();

  const preview = page.getByRole("region", { name: "文件预览 deliverables/report.md" });
  await expect(preview).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Artifact previews stay read-only and keep their download action.
  await expect(preview.getByRole("button", { name: "编辑文件" })).toHaveCount(0);
  await expect(preview.getByRole("link", { name: "下载" })).toBeVisible();

  await preview.getByRole("button", { name: "返回文件列表" }).click();
  await expect(artifacts.getByRole("button", { name: /report\.md/ }).first()).toBeFocused();
});

test("mobile sidebar keeps the preview inside the drawer", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/?threadId=${THREAD_ID}`);

  await page.getByRole("button", { name: "打开工作区侧栏" }).click();
  const tree = page.getByRole("tabpanel", { name: "工作区" });
  await tree.getByRole("button", { name: "analysis.py" }).click();
  const preview = page.getByRole("region", { name: "文件预览 analysis.py" });
  await expect(preview).toBeVisible();

  const drawerBox = await drawer(page).boundingBox();
  const previewBox = await preview.boundingBox();
  expect(previewBox.x).toBeGreaterThanOrEqual(drawerBox.x - 1);
  expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(drawerBox.x + drawerBox.width + 1);

  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/workspace-preview-mobile.png` });
  }

  await preview.getByRole("button", { name: "返回文件列表" }).click();
  await expect(tree.getByText("目录树")).toBeVisible();
  await page.getByRole("button", { name: "收起右侧工作区" }).click();
  await expect(page.getByRole("button", { name: "打开工作区侧栏" })).toBeVisible();
});

test("sidebar motion respects the reduced-motion preference", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?threadId=${THREAD_ID}`);
  await page.getByRole("button", { name: "打开工作区侧栏" }).click();
  await expect(drawer(page)).toHaveAttribute("data-open", "true");
  expect(await drawer(page).evaluate((node) => getComputedStyle(node).transitionDuration)).toBe("0s");

  const tree = page.getByRole("tabpanel", { name: "工作区" });
  await tree.getByRole("button", { name: "analysis.py" }).click();
  await expect(page.getByRole("region", { name: "文件预览 analysis.py" })).toBeVisible();
});
