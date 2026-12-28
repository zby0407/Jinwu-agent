import { expect, test } from "@playwright/test";

test("local subscription requires confirmation and a one-time approval", async ({
  page,
}) => {
  const actions = [];
  const queue = [];
  await page.route("**/be/api/codex/local-agent", async (route) => {
    const req = route.request();
    expect(req.headers()["x-jw-local"]).toBe("1");
    const body = req.postDataJSON();
    const { action } = body;
    actions.push(body);
    let json = {};
    if (action === "status")
      json = { installed: true, supported: true, login: "unknown" };
    if (action === "open")
      json = { token: "session", model: "opencode-go/example" };
    if (action === "prompt")
      queue.push(
        { type: "text", text: "开始检查" },
        {
          type: "permission",
          key: "approval",
          option: "允许",
          title: "写入测试文件",
        }
      );
    if (action === "approve")
      queue.push(
        { type: "text", text: "已完成" },
        { type: "done", reason: "end_turn" }
      );
    if (action === "poll") {
      await new Promise((resolve) => setTimeout(resolve, 100));
      json = { events: queue.splice(0) };
    }
    await route.fulfill({ json });
  });
  await page.goto("/subscriptions");
  await page.getByRole("button", { name: "OpenCode Go" }).click();
  await expect(page.getByText(/Use balance/)).toBeVisible();
  const connect = page.getByRole("button", { name: "连接官方客户端" });
  await expect(connect).toBeDisabled();
  await page.getByRole("checkbox").check();
  await connect.click();
  await expect(page.getByText(/opencode-go\/example/)).toBeVisible();
  await page.getByRole("textbox").fill("测试");
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page.getByText("开始检查")).toBeVisible();
  expect(actions.some((a) => a.action === "approve")).toBe(false);
  await page.getByRole("button", { name: /仅允许一次/ }).click();
  await expect(page.getByText(/已完成/)).toBeVisible();
  expect(actions.filter((a) => a.action === "approve")).toEqual([
    {
      source: "go",
      action: "approve",
      token: "session",
      key: "approval",
      allow: true,
    },
  ]);
  await page.getByRole("button", { name: "结束会话" }).click();
  await expect.poll(() => actions.some((a) => a.action === "close")).toBe(true);
});
