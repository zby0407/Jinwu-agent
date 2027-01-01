import { expect, test } from "@playwright/test";

const date = "20240510";
const type = "shmi_maglc";
const filename = "shmi_maglc_fd_20240510_025830.png";
const answer = {
  observation: "磁图中可见相邻的黑白斑块。",
  change: "两帧相隔约八小时。",
  uncertainty: "不能从显示图推算磁场强度。",
  sources: [
    {
      label: "SolarMonitor · 全日面原图",
      time: "2024-05-10 02:58:30 UTC",
      detail: filename,
      url: `https://solarmonitor.org/data/2024/05/10/pngs/shmi/${filename}`,
      image: true,
    },
    {
      label: "SolarMonitor · 全日面原图",
      time: "2024-05-09 18:58:29 UTC",
      detail: "shmi_maglc_fd_20240509_185829.png",
      url: "https://solarmonitor.org/data/2024/05/09/pngs/shmi/shmi_maglc_fd_20240509_185829.png",
      image: true,
    },
  ],
};

async function openAnnotation(page, respond) {
  const questions = [];
  const writes = [];
  let bookmark;
  const manifest = {
    date,
    status: "ok",
    utc_today: date,
    has_data: true,
    ar_summary: [],
    ch_summary: [],
    forecast: [],
    na_events: [],
    thmb: [],
    fd: { [type]: filename },
    fd_panels: { 1: [{ type, state: "img", inst: "shmi", file: filename, caption: "HMI Mag" }] },
    fits: {},
    ch: {},
    pr: {},
    regions: {},
    imagemaps: {},
  };
  await page.route("**/api/jw-config", (route) =>
    route.fulfill({ json: { desktopManaged: false } })
  );
  await page.route("**/be/**", (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/be\/api\/solarmonitor\//, "");
    if (path === "manifest") return route.fulfill({ json: manifest });
    if (path.startsWith("asset/")) {
      return route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          "base64"
        ),
      });
    }
    if (path === "interpretation") {
      questions.push(req.postDataJSON());
      return respond(route, questions.length);
    }
    if (req.method() === "GET") {
      if (path === "bookmarks") {
        return route.fulfill({ json: { bookmarks: bookmark ? [bookmark] : [] } });
      }
      if (path === "datasets") return route.fulfill({ json: { datasets: [] } });
      return route.abort();
    }
    if (path.startsWith("bookmarks") || /threads|messages|runs|turns/.test(path)) writes.push(path);
    if (path === "bookmarks") {
      bookmark = { ...req.postDataJSON(), id: "bm1", annotations: [], note: "", tags: [] };
      return route.fulfill({ json: { bookmark } });
    }
    if (path === "bookmarks/bm1/annotations") {
      bookmark.annotations.push({
        ...req.postDataJSON(),
        id: "ann1",
        tags: [],
        category: "observation",
      });
      return route.fulfill({ json: { bookmark } });
    }
    return route.abort();
  });
  await page.goto("/?view=solar");
  await page.getByRole("button", { name: "批注 HMI 磁图", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  return { dialog, button, questions, writes, notes: () => bookmark.annotations };
}

test("金乌在批注中解读所选磁图，保留追问上下文，只在确认后保存本次回答和依据", async ({ page }) => {
  const next = "不是整整一天，不能把它当成日变化率。";
  const { dialog, button, questions, writes, notes } = await openAnnotation(page, (route, count) =>
    route.fulfill({ json: count === 1 ? answer : { ...answer, observation: next } })
  );
  const question = "有变化吗？";
  await dialog.getByRole("textbox").fill(question);
  await button("问金乌").click();
  await expect(dialog).toHaveAccessibleName("金乌解读");
  for (const heading of ["看到了什么", "发生了什么变化", "依据是什么"]) {
    await expect(dialog.getByRole("heading", { name: heading })).toBeVisible();
  }
  expect(questions).toHaveLength(1);
  expect(questions[0]).toMatchObject({ date, instrument: type, filename, question });
  for (const [i, source] of answer.sources.entries()) {
    await expect(dialog).toContainText(source.time);
    await expect(dialog.getByRole("link").nth(i)).toHaveAttribute("href", source.url);
  }
  await expect(dialog).toContainText(answer.uncertainty);
  await button("继续追问").click();
  const followup = "能算日变化率吗？";
  await dialog.getByLabel("追问内容").fill(followup);
  await button("发送追问").click();
  await expect(dialog).toContainText(next);
  expect(questions[1].history).toContain(question);
  expect(questions[1].history).toContain(answer.observation);
  expect(questions[1].question).toBe(followup);
  expect(writes).toEqual([]);
  await expect(page).toHaveURL(/view=solar/);
  await button("保存为批注").click();
  await expect(button("已保存为批注")).toBeDisabled();
  expect(writes).toEqual(["bookmarks", "bookmarks/bm1/annotations"]);
  expect(notes()).toHaveLength(1);
  for (const part of [
    question,
    followup,
    next,
    answer.uncertainty,
    ...answer.sources.flatMap((s) => [s.time, s.url]),
  ]) {
    expect(notes()[0].text).toContain(part);
  }
  await button("返回批注").click();
  await expect(dialog).toContainText("1 条批注");
  await expect(dialog.getByRole("textbox")).toHaveValue("");
});

test("缺图可重试，手机上长回答可追问，取消追问后保留上一次解读", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 660 });
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  const { dialog, button, writes } = await openAnnotation(page, async (route, count) => {
    if (count === 1) return route.fulfill({ status: 422, json: { error: "未找到所选影像。" } });
    if (count === 3) await hold;
    return route.fulfill({
      json: {
        ...answer,
        observation: count === 2 ? answer.observation.repeat(35) : "已取消的回答",
      },
    });
  });
  await button("让金乌分析").click();
  await expect(dialog.getByRole("alert")).toContainText("未找到所选影像");
  await expect(button("保存为批注")).toHaveCount(0);
  await button("重试").click();
  await expect(button("继续追问")).toBeInViewport();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button("继续追问").click();
  await dialog.getByLabel("追问内容").fill("请复核");
  const request = page.waitForRequest("**/be/api/solarmonitor/interpretation");
  await button("发送追问").click();
  await request;
  await expect(dialog.getByRole("status")).toBeVisible();
  await button("取消").click();
  release();
  await expect(dialog).toContainText(answer.observation);
  await expect(dialog).not.toContainText("已取消的回答");
  await expect(dialog.getByLabel("追问内容")).toHaveValue("请复核");
  expect(writes).toEqual([]);
});
