import { expect, test } from "@playwright/test";
import { mockBotBackend, normalThreadId } from "./helpers/bot-backend.js";
import { mockTaskBackend, otherTaskThreadId, taskThreadId } from "./helpers/task-backend.js";

test("running command panel and pill stay centered above the composer", async ({ page }) => {
  await mockBotBackend(page);
  await page.route("**/be/api/background-processes?*", route => route.fulfill({
    json: {
      processes: [{
        process_id: "sample",
        name: "示例数据批次检查 · 样本数量与时间范围",
        status: "running",
        elapsed_seconds: 43,
      }],
    },
  }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/?threadId=${normalThreadId}`);

  const composer = page.locator(".chat-composer-surface");
  const panel = page.getByTestId("bg-command-float-panel");
  const pill = page.getByTestId("bg-command-float-pill");
  async function expectCentered(control) {
    await expect(control).toBeVisible();
    const input = await composer.boundingBox();
    const box = await control.boundingBox();
    expect(Math.abs(box.x + box.width / 2 - (input.x + input.width / 2))).toBeLessThan(1);
    expect(box.width).toBeLessThanOrEqual(input.width);
    expect(box.y + box.height).toBeLessThan(input.y);
    expect(await control.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }

  await expectCentered(pill);
  await pill.click();
  await expectCentered(panel);
  await page.getByRole("button", { name: "最小化浮窗" }).click();
  await expectCentered(pill);
  await page.setViewportSize({ width: 900, height: 800 });
  await page.getByRole("button", { name: "打开工作区侧栏" }).click();
  await expect.poll(async () => (await composer.boundingBox()).width).toBeLessThan(360);
  await expectCentered(pill);
  await pill.click();
  await expectCentered(panel);
});

test("only running commands survive a refresh, a failed selection, and a stop", async ({ page }) => {
  await mockBotBackend(page);
  const jobs = ["对齐时间", "核对误差", "绘制曲线"].map((name, i) => ({
    process_id: `job-${i}`, name, status: "running", started_ts: 100 - i,
  }));
  await page.route("**/be/api/background-processes?*", route => route.fulfill({ json: { processes: jobs } }));
  await page.route("**/be/api/background-processes/job-2/stop", route => {
    jobs[2].status = "stopped";
    return route.fulfill({ json: { process: jobs[2] } });
  });
  await page.goto(`/?threadId=${normalThreadId}`);
  const pill = page.getByTestId("bg-command-float-pill");
  const panel = page.getByTestId("bg-command-float-panel");
  await expect(pill).toContainText("后台运行中 · 3");
  await pill.click();
  await panel.getByRole("button", { name: /核对误差/ }).click();
  jobs[0].status = "exited";
  await expect(panel).toContainText("2 运行中");
  await expect(panel).not.toContainText("对齐时间");
  jobs[1].status = "failed";
  await expect(panel).toContainText("1 运行中");
  await expect(panel).not.toContainText("核对误差");
  await expect(panel).toContainText("绘制曲线");
  await panel.getByRole("button", { name: "停止进程" }).click();
  await expect(panel.or(pill)).toHaveCount(0);
});

test("interrupting a turn drops its live command but keeps a verified detached process", async ({ page }) => {
  await mockBotBackend(page);
  const items = [
    { type: "commandExecution", id: "live", turnId: "current", status: "inProgress", command: "npm run dev" },
    { type: "commandExecution", id: "child", turnId: "old", status: "completed", command: "python sweep.py & echo $!", aggregatedOutput: "4321" },
  ];
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, route =>
    route.fulfill({ json: { items, activeTurnId: "current" } })
  );
  let alive = true;
  await page.route("**/be/api/background-processes?*", route => {
    const pid = new URL(route.request().url()).searchParams.get("pids");
    return route.fulfill({ json: { processes: [], pid_alive: pid ? { [pid]: alive } : {} } });
  });
  await page.goto(`/?threadId=${normalThreadId}`);
  const pill = page.getByTestId("bg-command-float-pill");
  await expect(pill).toContainText("后台运行中 · 2");
  await page.getByRole("button", { name: "停止生成" }).click();
  await expect(pill).toContainText("后台运行中 · 1");
  await expect(pill).toContainText("python sweep.py");
  alive = false;
  await expect(pill.or(page.getByTestId("bg-command-float-panel"))).toHaveCount(0);
});

test("opening a detached command waits for its PID check and selects the requested job", async ({ page }) => {
  await mockBotBackend(page);
  const items = [
    { type: "commandExecution", id: "child", turnId: "current", status: "completed", command: "python sweep.py & echo $!", aggregatedOutput: "4321" },
  ];
  await page.route(`**/be/api/codex/threads/${normalThreadId}`, route =>
    route.fulfill({ json: { items, activeTurnId: "current" } })
  );
  let release;
  const checked = new Promise(resolve => { release = resolve; });
  await page.route("**/be/api/background-processes?*", async route => {
    const pid = new URL(route.request().url()).searchParams.get("pids");
    if (pid) await checked;
    return route.fulfill({ json: {
      processes: [{ process_id: "other", name: "另一条命令", status: "running", started_ts: 100 }],
      pid_alive: pid ? { [pid]: true } : {},
    } });
  });
  await page.goto(`/?threadId=${normalThreadId}`);
  await page.getByTitle("在浮窗中查看").click();
  const panel = page.getByTestId("bg-command-float-panel");
  await expect(panel).toHaveCount(0);
  release();
  await expect(panel).toContainText("PID 4321");
  await expect(panel).toContainText("2 运行中");
});

test("a late refresh cannot reopen a different conversation's commands", async ({ page }) => {
  await mockTaskBackend(page);
  const job = { process_id: "a", name: "活动区检查", status: "running", origin_thread_id: taskThreadId };
  const other = { process_id: "b", name: "太阳风检查", status: "running", origin_thread_id: otherTaskThreadId };
  let hold = false;
  let pending;
  await page.route("**/be/api/background-processes?*", route => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.has("all")).toBe(false);
    const id = params.get("thread_id");
    if (id === taskThreadId && hold) {
      pending = route;
      return;
    }
    return route.fulfill({ json: { processes: [id === taskThreadId ? job : other] } });
  });
  await page.goto(`/?threadId=${taskThreadId}`);
  const pill = page.getByTestId("bg-command-float-pill");
  await pill.click();
  hold = true;
  await page.getByRole("button", { name: "刷新后台命令状态" }).click();
  await expect.poll(() => Boolean(pending)).toBe(true);
  await page.locator(".thread-list-title").filter({ hasText: "太阳风数据整理" }).click();
  await expect(pill).toContainText("太阳风检查");
  await pending.fulfill({ json: { processes: [job] } }).catch(() => {});
  await pill.click();
  const panel = page.getByTestId("bg-command-float-panel");
  await expect(panel).toContainText("太阳风检查");
  await expect(panel).not.toContainText("活动区检查");
  hold = false;
  await page.locator(".thread-list-title").filter({ hasText: "活动区预报误差分析" }).click();
  await expect(pill).toContainText("活动区检查");
});
