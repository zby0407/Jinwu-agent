import { test, expect } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { mockBotBackend, botThreadId, normalThreadId } from "./helpers/bot-backend.js";

const input = page => page.getByRole("textbox", { name: "消息", exact: true });
const surface = page => page.locator(".chat-composer-surface");
const attachments = page => surface(page).getByLabel("已附加文件");
const send = page => surface(page).getByRole("button", { name: "发送消息" });
const hint = page => page.getByText("松开添加附件");

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function setup(page, { messages, upload, interrupt } = {}) {
  const backend = await mockBotBackend(page, { messages });
  const binds = [], uploads = [], created = [];
  await page.addInitScript(() => localStorage.setItem("jw-active-project", "solar"));
  await page.route("**/api/workspace/bind", async route => {
    const body = route.request().postDataJSON();
    binds.push(body);
    await route.fulfill({ json: { binding: { workspace: `/workspace/projects/${body.projectId}/runs/shared` } } });
  });
  await page.route("**/api/workspace/upload?*", async route => {
    const request = route.request();
    const form = await new Response(request.postDataBuffer(), {
      headers: { "Content-Type": request.headers()["content-type"] },
    }).formData();
    const files = form.getAll("files").map(file => ({
      name: file.name, size: file.size, path: `/inputs/${file.name}`,
    }));
    uploads.push({ threadId: new URL(request.url()).searchParams.get("threadId"), files });
    const failure = await upload?.(uploads.length);
    if (failure) return route.fulfill({ status: 400, json: { error: failure } });
    await route.fulfill({ json: { files } });
  });
  await page.route("**/be/api/codex/threads", route => {
    created.push(route.request().postDataJSON());
    return route.fallback();
  });
  if (interrupt) {
    await page.route(`**/be/api/codex/threads/${normalThreadId}`, route => route.fulfill({ json: {
      thread: { threadId: normalThreadId }, messages: [], items: [],
      pendingApprovals: [{ approvalId: "test", method: "commandExecution", params: {} }],
    } }));
  }
  return { binds, uploads, created, turns: () => backend.requests.filter(r => r.path === "/api/codex/turns") };
}

async function paste(page, names, text = "") {
  return input(page).evaluate(async (element, { names, text }) => {
    const clipboardData = new DataTransfer();
    if (text) clipboardData.setData("text/plain", text);
    for (const name of names) {
      const content = name.endsWith(".png")
        ? await new Promise(resolve => document.createElement("canvas").toBlob(resolve))
        : new Blob(["fixture"], { type: "application/octet-stream" });
      clipboardData.items.add(new File([content], name, { type: content.type }));
    }
    return element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true, bubbles: true }));
  }, { names, text });
}

async function dragFiles(page, files) {
  const cdp = await page.context().newCDPSession(page);
  return async (type, target) => {
    const box = await target.boundingBox();
    await cdp.send("Input.dispatchDragEvent", {
      type, x: box.x + box.width / 2, y: box.y + box.height / 2,
      data: { items: [], files, dragOperationsMask: 1 },
    });
  };
}

test("drop across the composer and paste into a new draft, then send only retained files", async ({ page }, info) => {
  const { binds, uploads, created, turns } = await setup(page);
  await page.goto("/");
  await input(page).fill("请核对这组观测数据");
  const files = [info.outputPath("observations.csv"), info.outputPath("notes.txt")];
  await Promise.all(files.map(path => writeFile(path, "time,flux\n1,3")));
  const drag = await dragFiles(page, files);
  const button = surface(page).getByRole("button", { name: "上传文件到工作区" });
  await drag("dragEnter", input(page));
  await drag("dragOver", input(page));
  await expect(hint(page)).toBeVisible();
  await drag("dragOver", button);
  await expect(hint(page)).toBeVisible();
  await drag("dragOver", page.locator("[data-jw-chat-scroll-root]"));
  await expect(hint(page)).toBeHidden();
  await drag("dragOver", button);
  await expect(hint(page)).toBeVisible();
  await drag("drop", button);
  await expect(hint(page)).toBeHidden();
  await expect(attachments(page)).toContainText("observations.csv");
  await expect(attachments(page)).toContainText("notes.txt");
  expect(await paste(page, ["image.png"], "file:///tmp/image.png")).toBe(false);
  await expect(attachments(page)).toContainText("image.png");
  await expect(input(page)).toHaveValue("请核对这组观测数据");
  expect(uploads.map(u => u.files.map(f => f.name))).toEqual([["observations.csv", "notes.txt"], ["image.png"]]);
  expect(uploads[1].files[0].size).toBeGreaterThan(0);
  expect(created).toHaveLength(0);
  expect(turns()).toHaveLength(0);
  await surface(page).getByRole("button", { name: "从此消息中移除 notes.txt" }).click();
  await send(page).click();
  await expect.poll(turns).toHaveLength(1);
  const id = uploads[0].threadId;
  expect(id).toBeTruthy();
  expect(uploads[1].threadId).toBe(id);
  expect(binds).toEqual(Array(3).fill({ threadId: id, projectId: "solar" }));
  expect(created).toMatchObject([{ threadId: id }]);
  expect(turns()[0].body).toMatchObject({
    threadId: id, cwd: "/workspace/projects/solar/runs/shared",
    text: "请核对这组观测数据\n\nWorkspace files uploaded for this request:\n- /inputs/observations.csv\n- /inputs/image.png",
  });
  await expect(attachments(page)).toHaveCount(0);
});

test("text, URLs and non-file drags retain native handling", async ({ page }) => {
  const { uploads } = await setup(page);
  await page.goto("/");
  for (const text of ["普通文字", "https://example.org/file.csv", "/tmp/spectrum.csv"]) {
    expect(await paste(page, [], text)).toBe(true);
    await input(page).focus();
    await page.keyboard.insertText(text);
  }
  await expect(input(page)).toHaveValue("普通文字https://example.org/file.csv/tmp/spectrum.csv");
  const allowed = await input(page).evaluate(element => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", "文字");
    return ["dragenter", "dragover", "drop"].map(type => element.dispatchEvent(
      new DragEvent(type, { dataTransfer, cancelable: true, bubbles: true })
    ));
  });
  expect(allowed).toEqual([true, true, true]);
  await expect(hint(page)).toHaveCount(0);
  expect(uploads).toHaveLength(0);
});

test("rapid transfers serialize; failed upload keeps previous files and draft for picker retry", async ({ page }) => {
  const gate = deferred();
  const second = deferred();
  const { uploads, turns } = await setup(page, { upload: async index => {
    if (index === 1) await gate.promise;
    if (index === 2) return second.promise;
  } });
  await page.goto(`/?threadId=${normalThreadId}`);
  await input(page).fill("草稿");
  await paste(page, ["first.txt"]);
  await paste(page, ["retry.csv"]);
  await expect.poll(() => uploads.length).toBe(1);
  await input(page).press("End");
  await page.keyboard.insertText("继续编辑");
  await input(page).press("Enter");
  await expect(send(page)).toBeDisabled();
  await expect(input(page)).toHaveValue("草稿继续编辑");
  expect(turns()).toHaveLength(0);
  gate.resolve();
  await expect(attachments(page)).toHaveText("first.txt");
  await expect.poll(() => uploads.length).toBe(2);
  await expect(send(page)).toBeDisabled();
  second.resolve("所选文件超过 100 MB 上传上限。");
  await expect(page.getByText("所选文件超过 100 MB 上传上限。")).toBeVisible();
  await expect(attachments(page)).toHaveText("first.txt");
  await expect(input(page)).toHaveValue("草稿继续编辑");
  const chooser = page.waitForEvent("filechooser");
  await surface(page).getByRole("button", { name: "上传文件到工作区" }).click();
  await (await chooser).setFiles({ name: "retry.csv", mimeType: "text/csv", buffer: Buffer.from("1,2") });
  await expect(attachments(page)).toContainText("retry.csv");
  await input(page).press("Enter");
  await expect.poll(turns).toHaveLength(1);
  expect(turns()[0].body.text).toContain("- /inputs/first.txt\n- /inputs/retry.csv");
  expect(uploads.map(u => u.threadId)).toEqual(Array(3).fill(normalThreadId));
});

test("a bot quote survives paste and is sent with the non-image files", async ({ page }) => {
  const quote = "请核对原始样本";
  const { turns, uploads } = await setup(page, { messages: [{ role: "assistant", content: quote }] });
  await page.goto("/?view=bot");
  await page.getByText(quote, { exact: true }).evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  });
  await page.locator("[data-jw-selection-action='quote']").click();
  await input(page).fill("对比两份文件");
  await paste(page, ["spectrum.csv", "report.pdf"], "report.pdf");
  await expect(attachments(page)).toContainText("report.pdf");
  await expect(page.locator("[data-jw-pending-quote]")).toHaveCount(1);
  await input(page).press("Enter");
  await expect.poll(turns).toHaveLength(1);
  expect(uploads[0].threadId).toBe(botThreadId);
  expect(turns()[0].body.threadId).toBe(botThreadId);
  expect(turns()[0].body.text).toContain(`> ${quote}`);
  expect(turns()[0].body.text).toContain("对比两份文件\n\nWorkspace files uploaded for this request:\n- /inputs/spectrum.csv\n- /inputs/report.pdf");
});

test("late upload and queued batches do not reach the next conversation", async ({ page }) => {
  const gate = deferred();
  const { uploads, turns } = await setup(page, { upload: () => gate.promise });
  await page.goto(`/?threadId=${normalThreadId}`);
  await paste(page, ["late.txt"]);
  await paste(page, ["queued.txt"]);
  await expect.poll(() => uploads.length).toBe(1);
  await page.getByRole("button", { name: /金乌 bot/ }).first().click();
  await expect(page).toHaveURL(new RegExp(botThreadId));
  await input(page).fill("新对话");
  const complete = page.waitForResponse("**/api/workspace/upload?*");
  gate.resolve();
  await complete;
  await send(page).click();
  await expect.poll(turns).toHaveLength(1);
  expect(turns()[0].body).toMatchObject({ text: "新对话", threadId: botThreadId });
  expect(uploads).toHaveLength(1);
  await expect(attachments(page)).toHaveCount(0);
});

test("history navigation invalidates a pending bind without uploading into another draft", async ({ page }) => {
  const gate = deferred();
  const { uploads } = await setup(page);
  await page.route("**/api/workspace/bind", async route => {
    await gate.promise;
    await route.fallback();
  });
  await page.goto(`/?threadId=${normalThreadId}`);
  const bind = page.waitForRequest("**/api/workspace/bind");
  await paste(page, ["previous.txt"]);
  await bind;
  await page.evaluate(() => {
    history.pushState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(surface(page).getByRole("button", { name: "上传文件到工作区" })).toBeEnabled();
  await input(page).fill("另一份草稿");
  const complete = page.waitForResponse("**/api/workspace/bind");
  gate.resolve();
  await complete;
  await paste(page, ["next.txt"]);
  await expect(attachments(page)).toHaveText("next.txt");
  await expect(input(page)).toHaveValue("另一份草稿");
  expect(uploads).toHaveLength(1);
  expect(uploads[0].threadId).not.toBe(normalThreadId);
});

test("an approval lock prevents files from bypassing the disabled picker", async ({ page }) => {
  const { uploads, binds } = await setup(page, { interrupt: true });
  await page.goto(`/?threadId=${normalThreadId}`);
  await expect(input(page)).toBeDisabled();
  await expect(surface(page).getByRole("button", { name: "上传文件到工作区" })).toBeDisabled();
  await paste(page, ["locked.txt"]);
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(["locked"], "locked.txt"));
    return data;
  });
  await surface(page).dispatchEvent("dragenter", { dataTransfer });
  await expect(hint(page)).toHaveCount(0);
  await surface(page).dispatchEvent("drop", { dataTransfer });
  expect(uploads).toHaveLength(0);
  expect(binds).toHaveLength(0);
});
