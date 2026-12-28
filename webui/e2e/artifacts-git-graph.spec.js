import { test, expect } from "@playwright/test";

const THREAD_ID = "00000000-0000-4000-8000-000000000044";
const CONFIG = { deploymentUrl: "**/be", assistantId: "JW" };

const GRAPH_ALL = {
  enabled: true,
  branch: "main",
  head: "a9f31d2c00000000000000000000000000000001",
  clean: false,
  changedFiles: 2,
  truncated: false,
  branches: [
    { name: "main", sha: "a9f31d2", kind: "branch", current: true },
    { name: "exp/solar-model", sha: "b4e7c10", kind: "branch", current: false },
  ],
  commits: [
    {
      sha: "a9f31d2c00000000000000000000000000000001",
      shortSha: "a9f31d2",
      parents: [
        "c2d8f01a00000000000000000000000000000002",
        "b4e7c10b00000000000000000000000000000003",
      ],
      authorName: "JW Agent",
      authorEmail: "agent@jw.local",
      authoredAt: "2026-12-05T13:05:00+08:00",
      relativeTime: "2 分钟前",
      refs: [
        { name: "main", kind: "branch", current: true },
        { name: "v0.2", kind: "tag", current: false },
      ],
      subject: "Merge exp/solar-model into main",
      isHead: true,
    },
    {
      sha: "c2d8f01a00000000000000000000000000000002",
      shortSha: "c2d8f01",
      parents: ["d1a0e99c00000000000000000000000000000004"],
      authorName: "JW Agent",
      authorEmail: "agent@jw.local",
      authoredAt: "2026-12-05T13:02:00+08:00",
      relativeTime: "5 分钟前",
      refs: [],
      subject: "Update solar cycle report tables",
      isHead: false,
    },
    {
      sha: "b4e7c10b00000000000000000000000000000003",
      shortSha: "b4e7c10",
      parents: ["d1a0e99c00000000000000000000000000000004"],
      authorName: "JW Agent",
      authorEmail: "agent@jw.local",
      authoredAt: "2026-12-05T13:00:00+08:00",
      relativeTime: "7 分钟前",
      refs: [{ name: "exp/solar-model", kind: "branch", current: false }],
      subject: "Checkpoint after turn turn-02 (completed)",
      isHead: false,
    },
    {
      sha: "d1a0e99c00000000000000000000000000000004",
      shortSha: "d1a0e99",
      parents: [],
      authorName: "JW Agent",
      authorEmail: "agent@jw.local",
      authoredAt: "2026-12-05T12:50:00+08:00",
      relativeTime: "17 分钟前",
      refs: [],
      subject: "Initialize task workspace",
      isHead: false,
    },
  ],
};

const GRAPH_EXP_ONLY = {
  ...GRAPH_ALL,
  commits: GRAPH_ALL.commits.filter(
    (c) => c.shortSha === "b4e7c10" || c.shortSha === "d1a0e99"
  ),
};

const COMMIT_DETAIL = {
  sha: "c2d8f01a00000000000000000000000000000002",
  shortSha: "c2d8f01",
  parents: ["d1a0e99c00000000000000000000000000000004"],
  authorName: "JW Agent",
  authorEmail: "agent@jw.local",
  authoredAt: "2026-12-05T13:02:00+08:00",
  relativeTime: "5 分钟前",
  refs: [],
  subject: "Update solar cycle report tables",
  body: "Refreshed Cycle 25 peak projection numbers and aligned F10.7 baselines.",
  stats: { filesChanged: 2, additions: 4, deletions: 1 },
  files: [
    {
      path: "deliverables/report.md",
      status: "M",
      additions: 3,
      deletions: 1,
      binary: false,
    },
    {
      path: "deliverables/peak_forecast.png",
      status: "A",
      additions: 0,
      deletions: 0,
      binary: true,
    },
  ],
  diff: [
    "diff --git a/deliverables/report.md b/deliverables/report.md",
    "index 1111111..2222222 100644",
    "--- a/deliverables/report.md",
    "+++ b/deliverables/report.md",
    "@@ -1,3 +1,5 @@",
    " # Solar Cycle 25 Report",
    "-Peak SSN: 132",
    "+Peak SSN: 138 +/- 12",
    "+Baseline: SILSO v2.0 + Penticton F10.7",
    "+Status: verified",
  ].join("\n"),
  diffTruncated: false,
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/jw-config", (route) =>
    route.fulfill({ json: { desktopManaged: false } })
  );
  await page.route("**/api/workspace/artifacts*", (route) =>
    route.fulfill({
      json: {
        artifacts: [
          {
            path: "deliverables/report.md",
            name: "report.md",
            ext: "md",
            size: 2048,
            mtime: Date.parse("2026-12-05T13:02:00+08:00"),
            category: "documents",
            source: "deliverables",
          },
        ],
        truncated: false,
      },
    })
  );
  await page.route("**/be/api/runtime-status", (route) =>
    route.fulfill({
      json: { backendReady: true, canSend: true, agentRuntime: "deepagents" },
    })
  );
  await page.route("**/be/info", (route) =>
    route.fulfill({ json: { version: "test" } })
  );
  await page.route("**/be/api/models", (route) =>
    route.fulfill({
      json: {
        entries: [
          {
            name: "claude-sonnet-4-6",
            model_id: "claude-sonnet-4-6",
            provider: "anthropic",
          },
        ],
        default: { name: "claude-sonnet-4-6", provider: "anthropic" },
      },
    })
  );
  await page.route("**/be/threads/search", (route) =>
    route.fulfill({
      json: [
        {
          thread_id: THREAD_ID,
          updated_at: "2026-12-05T13:05:00Z",
          status: "idle",
          metadata: { title: "太阳周期建模实验", graph_id: "JW" },
        },
      ],
    })
  );
  await page.route(`**/be/threads/${THREAD_ID}/state`, (route) =>
    route.fulfill({
      json: {
        values: {
          messages: [
            { id: "m1", type: "human", content: "生成太阳周期 25 峰值预测报告" },
            { id: "m2", type: "ai", content: "已完成预测模型更新并写入交付产物 `deliverables/report.md`。" },
          ],
        },
      },
    })
  );
  await page.route("**/be/api/workspace/git/graph*", (route) => {
    const url = new URL(route.request().url());
    const branch = url.searchParams.get("branch");
    return route.fulfill({
      json: branch === "exp/solar-model" ? GRAPH_EXP_ONLY : GRAPH_ALL,
    });
  });
  await page.route("**/be/api/workspace/git/commits/*", (route) =>
    route.fulfill({ json: COMMIT_DETAIL })
  );
  await page.addInitScript(
    (value) => localStorage.setItem("jw-config", JSON.stringify(value)),
    CONFIG
  );
});

test("git sidebar filters branches and previews commit diff from a legacy link", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(
    `/?threadId=${THREAD_ID}&inspector=1&inspectorTab=artifacts&artifactsView=git-graph`
  );

  await expect(page.getByRole("tab", { name: "git", exact: true })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await expect(page.getByRole("tab", { name: "交付文件" })).toHaveCount(0);
  await expect(page.getByTestId("git-graph-panel")).toBeVisible();
  await expect(page.getByText("Merge exp/solar-model into main")).toBeVisible();
  await expect(page.getByText("2 处未提交")).toBeVisible();

  // Click a commit to open change detail and expand file diff
  await page.getByTestId("git-commit-c2d8f01").click();
  const detail = page.getByTestId("git-commit-detail");
  await expect(detail).toBeVisible();
  await expect(detail.getByText("2 个文件变更")).toBeVisible();
  await detail.getByRole("button", { name: /deliverables\/report\.md/ }).click();
  await expect(detail.getByText("+Peak SSN: 138 +/- 12")).toBeVisible();

  // Capture verification screenshot when requested by env
  if (process.env.GIT_GRAPH_SCREENSHOT) {
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.screenshot({
      path: process.env.GIT_GRAPH_SCREENSHOT,
      fullPage: false,
      animations: "disabled",
    });
  }

  // Filter by branch
  await page.getByLabel("筛选分支").selectOption("exp/solar-model");
  await expect(
    page.getByText("Checkpoint after turn turn-02 (completed)")
  ).toBeVisible();
  await expect(
    page.getByText("Merge exp/solar-model into main")
  ).toHaveCount(0);

  // Filter by commit hash/message search
  const searchInput = page.getByLabel("搜索提交");
  await searchInput.fill("d1a0e99");
  await expect(page.getByText("Initialize task workspace")).toBeVisible();
  await expect(
    page.getByText("Checkpoint after turn turn-02 (completed)")
  ).toHaveCount(0);
  await searchInput.fill("");
});

test("git is the direct view for new and legacy sidebar links without artifact fetching", async ({ page }) => {
  const artifactRequests = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/workspace/artifacts") artifactRequests.push(request.url());
  });
  for (const query of ["inspector=1&inspectorTab=git", "inspector=1&inspectorTab=artifacts", "view=artifacts"]) {
    await page.goto(`/?threadId=${THREAD_ID}&${query}`);
    await expect(page.getByRole("tabpanel", { name: "git", exact: true })).toBeVisible();
    await expect(page.getByTestId("git-graph-panel")).toBeVisible();
    await expect(page.getByText("Merge exp/solar-model into main")).toBeVisible();
    await expect(page.getByRole("tab", { name: "交付文件" })).toHaveCount(0);
  }
  expect(artifactRequests).toEqual([]);
});

test("saving an active experiment refreshes the graph and reports skipped files", async ({
  page,
}) => {
  const branch = "experiment/control";
  let snapshot;
  await page.route("**/be/api/workspace/git/graph*", (route) =>
    route.fulfill({
      json: {
        ...GRAPH_ALL,
        experiments: [
          {
            name: "control",
            branch,
            status: "active",
            hypothesis: "固定输入，比较两种平滑方法的预测误差",
            diff: { files: snapshot ? [{ status: "M", path: "work/fit.py" }] : [] },
          },
          { name: "baseline", branch: "experiment/baseline", status: "archived" },
        ],
      },
    })
  );
  await page.route("**/be/api/workspace/git/experiments*", (route) => {
    const request = route.request();
    snapshot = {
      method: request.method(),
      thread: new URL(request.url()).searchParams.get("threadId"),
      payload: request.postDataJSON(),
    };
    return route.fulfill({
      json: { status: "committed", oversized_skipped: ["work/model.bin"] },
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?threadId=${THREAD_ID}&inspector=1&inspectorTab=git`);
  const panel = page.getByRole("region", { name: "项目实验" });
  const save = panel.getByRole("button", { name: "保存快照" });
  await expect(save).toHaveCount(1);
  await save.click();
  await expect(page.getByText("已保存实验快照，跳过了 1 个大文件")).toBeVisible();
  expect(snapshot).toEqual({
    method: "POST",
    thread: THREAD_ID,
    payload: { action: "snapshot", branch },
  });
  await expect(panel.getByText("M work/fit.py")).toBeVisible();
  if (process.env.EXPERIMENT_SCREENSHOT) {
    await panel.screenshot({
      path: process.env.EXPERIMENT_SCREENSHOT,
      animations: "disabled",
    });
  }
});

test("mobile git keeps commit navigation, status, and diff usable", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-08T12:00:00+08:00"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/?threadId=${THREAD_ID}&inspector=1&inspectorTab=git`);
  await expect(page.getByText("2 处未提交")).toBeVisible();
  await page.getByTestId("git-commit-c2d8f01").click();
  const detail = page.getByTestId("git-commit-detail");
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: /deliverables\/report\.md/ }).click();
  await expect(detail.getByText("+Peak SSN: 138 +/- 12")).toBeVisible();
  if (process.env.SW015_SCREENSHOTS) {
    await page.screenshot({ path: `${process.env.SW015_SCREENSHOTS}/git-mobile-light.png`, animations: "disabled" });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.screenshot({ path: `${process.env.SW015_SCREENSHOTS}/git-mobile-dark.png`, animations: "disabled" });
  }
});
