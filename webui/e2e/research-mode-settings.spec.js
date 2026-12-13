import { test, expect } from "@playwright/test";

const THREAD_ID = "00000000-0000-4000-8000-000000000301";
const BACKEND_PREFIX = "/be";

async function seedBackend(page, baseURL) {
  const origin = new URL(baseURL).origin;
  const patches = [];

  await page.route(`**${BACKEND_PREFIX}/**`, (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    const json = (body, status = 200) =>
      route.fulfill({ status, json: body });

    if (path === "/api/runtime-status")
      return json({
        backendReady: true,
        canSend: true,
        elapsedMs: 0,
        agentRuntime: "codex",
      });

    if (method === "PATCH" && /\/api\/codex\/threads\/[^/]+\/metadata$/.test(path)) {
      patches.push({ path, body: route.request().postDataJSON() });
      const researchMode = route.request().postDataJSON().researchMode;
      return json({
        thread: { id: THREAD_ID, researchMode },
        applied: { researchMode },
      });
    }

    // Any other backend call is unexpected in the isolated settings flow.
    return route.fulfill({
      status: 418,
      json: { error: "Unexpected isolated backend request", path },
    });
  });
  await page.route("**/api/jw-config", (route) =>
    route.fulfill({ json: { desktopManaged: false } })
  );
  await page.route("**/api/model-config", (route) =>
    route.fulfill({
      json: {
        ok: true,
        available: true,
        configured: false,
        provider: null,
        model: null,
        schema: [],
        credentialProviders: [],
      },
    })
  );
  await page.addInitScript(
    ({ deploymentUrl }) => {
      localStorage.setItem(
        "jw-config",
        JSON.stringify({ deploymentUrl, assistantId: "JW" })
      );
    },
    { deploymentUrl: `${origin}${BACKEND_PREFIX}` }
  );

  return { patches };
}

async function openConversationPreferences(page) {
  await page.getByRole("tab", { name: "会话偏好" }).click();
  return page.getByTestId("research-mode");
}

test("settings hosts the research mode selection and the choice persists across reload", async ({ page, baseURL }) => {
  const { patches } = await seedBackend(page, baseURL);

  await page.goto("/?view=models");
  const control = await openConversationPreferences(page);

  await expect(control).toBeVisible();
  await expect(
    control.getByRole("button", { name: "自由探索" })
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    control.getByText("将作为新会话的默认科研模式。")
  ).toBeVisible();

  // No conversation is open, so switching only updates the local default.
  await control.getByRole("button", { name: "严谨定论" }).click();
  await expect(
    control.getByRole("button", { name: "严谨定论" })
  ).toHaveAttribute("aria-pressed", "true");
  expect(patches).toHaveLength(0);

  await page.reload();
  const reloaded = await openConversationPreferences(page);
  await expect(
    reloaded.getByRole("button", { name: "严谨定论" })
  ).toHaveAttribute("aria-pressed", "true");
});

test("changing the mode patches the open conversation's metadata", async ({ page, baseURL }) => {
  const { patches } = await seedBackend(page, baseURL);

  await page.goto(`/?view=models&threadId=${THREAD_ID}`);
  const control = await openConversationPreferences(page);

  await expect(
    control.getByText("更改立即作用于当前打开的会话，并作为新会话的默认模式。")
  ).toBeVisible();

  await control.getByRole("button", { name: "严谨定论" }).click();
  await expect(
    control.getByRole("button", { name: "严谨定论" })
  ).toHaveAttribute("aria-pressed", "true");
  expect(patches).toHaveLength(1);
  expect(patches[0].path).toContain(THREAD_ID);
  expect(patches[0].body).toEqual({ researchMode: "rigorous" });

  await control.getByRole("button", { name: "自由探索" }).click();
  await expect(
    control.getByRole("button", { name: "自由探索" })
  ).toHaveAttribute("aria-pressed", "true");
  expect(patches).toHaveLength(2);
  expect(patches[1].body).toEqual({ researchMode: "explore" });
});
