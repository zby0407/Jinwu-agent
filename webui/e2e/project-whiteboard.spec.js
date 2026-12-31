import { test, expect } from "@playwright/test";

test("手绘与金乌的补充在同一课题白板上合并，选区可带回会话", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const path = "/projects/flare-lab/whiteboard";
  const previewVersions = [];
  const board = {
    name: "耀斑预报",
    revision: 0,
    stamp: "empty",
    elements: [],
    appState: { viewBackgroundColor: "#ffffff" },
    files: {},
  };
  const note = {
    id: "peak",
    type: "text",
    x: 490,
    y: 300,
    width: 85,
    height: 25,
    text: "X8.7",
    fontFamily: 5,
    fontSize: 20,
    versionNonce: 123,
    version: 1,
  };
  await page.route("**/be/api/projects/flare-lab/whiteboard*", (route) => {
    const req = route.request();
    const params = new URL(req.url()).searchParams;
    if (req.method() === "POST") {
      expect(req.postDataBuffer().subarray(1, 4).toString()).toBe("PNG");
      previewVersions.push(Number(params.get("revision")));
      return route.fulfill({ status: 204 });
    }
    if (req.method() === "PUT") {
      const sent = req.postDataJSON();
      if (board.revision === 0) {
        // The Agent arrives while the person is still drawing.
        Object.assign(board, {
          revision: 1,
          stamp: "r1",
          author: "agent",
          elements: [note],
        });
      }
      if (sent.revision !== board.revision)
        return route.fulfill({ status: 409, json: {} });
      const revision = board.revision + 1;
      Object.assign(board, {
        revision,
        stamp: "r" + revision,
        author: "human",
        elements: sent.elements,
        files: sent.files,
      });
      return route.fulfill({ json: { revision, stamp: board.stamp } });
    }
    return params.get("since") === board.stamp
      ? route.fulfill({ status: 204 })
      : route.fulfill({ json: board });
  });
  await page.goto(path);
  await expect(page.getByRole("status")).toContainText("v0");
  await page.mouse.click(482, 450);
  await page.keyboard.press("7");
  await expect(page.getByTestId("toolbar-freedraw")).toBeChecked();
  await page.mouse.move(300, 300);
  await page.mouse.down();
  await page.mouse.move(440, 400, { steps: 18 });
  await page.mouse.move(320, 420, { steps: 15 });
  await page.mouse.up();
  await expect(page.getByRole("status")).toContainText("v2");
  await expect.poll(() => previewVersions).toContain(2);
  expect(board.elements).toHaveLength(2);
  const stroke = board.elements.find((el) => el.type === "freedraw");
  expect(stroke.points.length).toBeGreaterThan(10);
  expect(board.elements.find((el) => el.id === "peak").text).toBe("X8.7");
  await page.keyboard.press("v");
  await page.mouse.click(501, 366);
  await expect(page.getByRole("link", { name: "问金乌选区" })).toHaveAttribute(
    "href",
    "/?view=project&projectId=flare-lab&board=peak"
  );
  Object.assign(board, {
    revision: 3,
    stamp: "r3",
    author: "agent",
    elements: [stroke],
  });
  await expect(page.getByRole("status")).toContainText("金乌已更新 · v3");
  await expect.poll(() => previewVersions).toContain(3);
  await page.reload();
  await expect(page.getByRole("status")).toContainText("v3");
  await page.waitForTimeout(1700);
  expect(board.revision).toBe(3);
  expect(errors).toEqual([]);
});

test("课题白板按元素显示来源，批注可关联文件和已有会话", async ({ page }) => {
  const source = {
    createdBy: "agent",
    lastEditedBy: "agent",
    editedRevision: 1,
  };
  let board = {
    name: "太阳耀斑",
    revision: 1,
    stamp: "r1",
    author: "agent",
    files: {},
    attribution: { seed: source },
    appState: { viewBackgroundColor: "#ffffff" },
    elements: [
      {
        id: "seed",
        type: "text",
        text: "X8.7",
        x: 240,
        y: 200,
        width: 90,
        height: 30,
        fontFamily: 5,
        fontSize: 24,
        versionNonce: 18,
        version: 1,
      },
    ],
  };
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  await page.setViewportSize({ width: 830, height: 665 });
  await page.route("**/be/api/projects/flare-lab/home", (route) =>
    route.fulfill({
      json: {
        threads: [{ id: "thread-5", title: "磁场核对" }],
        project_files: [{ name: "peak.csv", path: "/project/peak.csv" }],
      },
    })
  );
  await page.route("**/be/api/projects/flare-lab/whiteboard*", (route) => {
    const req = route.request();
    if (req.method() === "POST") return route.fulfill({ status: 204 });
    if (req.method() === "PUT") {
      const sent = req.postDataJSON();
      const revision = board.revision + 1;
      const attribution = { ...board.attribution };
      for (const el of sent.elements)
        attribution[el.id] ??= {
          createdBy: "human",
          lastEditedBy: "human",
          editedRevision: revision,
        };
      board = {
        ...board,
        author: "human",
        elements: sent.elements,
        revision,
        stamp: "r" + revision,
        attribution,
      };
      return route.fulfill({ json: board });
    }
    if (new URL(req.url()).searchParams.get("since") === board.stamp)
      return route.fulfill({ status: 204 });
    return route.fulfill({ json: board });
  });
  await page.goto("/projects/flare-lab/whiteboard");
  await expect(page.getByRole("status")).toContainText("v1");
  const sources = page.getByRole("button", { name: "白板来源", exact: true });
  await sources.click();
  await page.getByRole("button", { name: /金乌创建.*X8.7/ }).click();
  await expect(
    page.getByRole("button", { name: "金乌创建", exact: true })
  ).toBeVisible();
  await page.getByRole("button", { name: "批注", exact: true }).click();
  await page.getByLabel("批注内容").fill("峰值前的变化呢？");
  await page.getByRole("button", { name: "保存批注" }).click();
  await expect(page.getByRole("status")).toContainText("v2");
  expect(board.elements[1].customData.jw).toMatchObject({
    pinned: true,
    kind: "note",
    targetIds: ["seed"],
  });
  expect(board.elements[0].width).toBe(90);
  await page.getByRole("button", { name: "查看 1 条批注" }).click();
  await expect(page.getByText(/我创建/)).toBeVisible();
  await expect(page.getByText("峰值前的变化呢？")).toBeVisible();
  await page.getByRole("button", { name: "会话", exact: true }).click();
  await page.getByRole("button", { name: "磁场核对" }).click();
  await page.getByRole("button", { name: "回复" }).click();
  await expect(page.getByRole("status")).toContainText("v3");
  expect(board.elements[2].link).toBe("/?threadId=thread-5");
  await expect(
    page.getByRole("button", { name: "查看 2 条批注" })
  ).toBeVisible();
  await page.reload();
  await expect(page.getByRole("status")).toContainText("v3");
  await page.getByRole("button", { name: "附上文件或会话" }).click();
  await page.getByRole("button", { name: "peak.csv" }).click();
  await page.getByRole("button", { name: "选择位置" }).click();
  await page.mouse.click(440, 460);
  await expect(page.getByRole("status")).toContainText("v4");
  expect(
    board.elements.find((el) => el.customData?.jw.kind === "file").link
  ).toContain("path=%2Fproject%2Fpeak.csv");
  await sources.click();
  const panel = page.getByRole("complementary", { name: "白板来源" });
  await panel.getByRole("button", { name: "批注与附件" }).click();
  await expect(panel.getByRole("link", { name: "打开引用" })).toHaveCount(2);
  await panel.getByRole("button", { name: "金乌", exact: true }).click();
  await expect(panel.getByText("峰值前的变化呢？")).toHaveCount(0);
  await expect(panel.getByText("X8.7")).toBeVisible();
  expect(problems).toEqual([]);
});

test("批注模式中点击和框选均不会移动原图，批注跟随对象，可继续绘图", async ({
  page,
}) => {
  await page.setViewportSize({ width: 830, height: 665 });
  const marks = [0, 1].map((i) => ({
    id: "shape-" + i,
    type: "rectangle",
    x: i * 240,
    y: 0,
    width: 120,
    height: 90,
    version: 1,
    versionNonce: 100 + i,
    backgroundColor: "#b2f2bb",
    fillStyle: "solid",
  }));
  const board = {
    name: "M+ 预测",
    revision: 1,
    stamp: "r1",
    elements: marks,
    files: {},
    appState: { viewBackgroundColor: "#ffffff" },
  };
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/be/api/projects/flare-lab/whiteboard*", (route) => {
    const req = route.request();
    if (req.method() === "POST") return route.fulfill({ status: 204 });
    if (req.method() === "PUT") {
      const revision = board.revision + 1;
      Object.assign(board, {
        ...req.postDataJSON(),
        revision,
        stamp: "r" + revision,
      });
      return route.fulfill({ json: board });
    }
    if (new URL(req.url()).searchParams.get("since") === board.stamp)
      return route.fulfill({ status: 204 });
    return route.fulfill({ json: board });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog", { name: "选区批注" });
  await page.goto("/projects/flare-lab/whiteboard");
  await expect(page.getByRole("status")).toContainText("v1");
  await button("批注").click();
  await page.mouse.click(291, 366);
  await expect(dialog).toContainText("已选 1 个元素");
  expect((await dialog.boundingBox()).x).toBeGreaterThan(352);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.mouse.move(205, 270);
  await page.mouse.down();
  await page.mouse.move(635, 450, { steps: 15 });
  await page.mouse.up();
  await expect(dialog).toContainText("已选 2 个元素");
  await dialog.getByLabel("批注内容").fill("两条路径的基线相同吗？");
  await button("保存批注").click();
  await expect(page.getByRole("status")).toContainText("v2");
  expect(board.elements.slice(0, 2)).toEqual(marks);
  expect(board.elements[2].customData.jw.targetIds).toEqual([
    "shape-0",
    "shape-1",
  ]);
  await button("完成批注").click();
  const pin = button("查看 1 条批注");
  const before = await pin.boundingBox();
  await page.reload();
  await expect(pin).toBeVisible();
  await page.mouse.move(525, 370);
  await page.mouse.down();
  await page.mouse.move(610, 370, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByRole("status")).toContainText("v3");
  expect((await pin.boundingBox()).x).toBeGreaterThan(before.x + 60);
  await pin.click();
  await expect(dialog).toContainText("两条路径的基线相同吗？");
  await page.keyboard.press("Escape");
  await page.mouse.click(455, 500);
  await page.keyboard.press("7");
  await expect(page.getByTestId("toolbar-freedraw")).toBeChecked();
  expect(errors).toEqual([]);
});

test("五处批注可合并派发，回复优先继续原会话，失败时保留选择", async ({
  page,
}) => {
  await page.setViewportSize({ width: 830, height: 665 });
  const board = {
    name: "太阳耀斑",
    revision: 7,
    stamp: "r7",
    files: {},
    deliveries: {},
    attribution: {},
    elements: [],
    appState: { viewBackgroundColor: "#ffffff" },
  };
  for (const [i, question] of [
    "阈值如何确定？",
    "补上各年的基线",
    "数据何时可用？",
    "看看误报",
    "对照滚动方案",
  ].entries()) {
    const target = {
      id: "cell-" + i,
      type: "text",
      text: "实验 " + i,
      x: i * 130,
      y: 50,
      width: 96,
      height: 25,
      fontSize: 20,
      version: 1,
      versionNonce: 17 + i,
    };
    const comment = {
      ...target,
      id: "note-" + i,
      text: question,
      customData: {
        jw: { kind: "note", pinned: true, targetIds: [target.id] },
      },
    };
    board.elements.push(target, comment);
    board.attribution[target.id] = {
      createdBy: "agent",
      lastEditedBy: "agent",
    };
    board.attribution[comment.id] = {
      createdBy: "human",
      lastEditedBy: "human",
    };
  }
  const requests = [];
  await page.route("**/be/api/projects/flare-lab/home", (route) =>
    route.fulfill({
      json: {
        threads: [
          { id: "analysis", title: "基线复核", status: "idle" },
          { id: "busy", title: "实验进行中", status: "busy" },
        ],
      },
    })
  );
  await page.route("**/be/api/projects/flare-lab/whiteboard*", (route) => {
    const req = route.request();
    if (req.method() === "POST") return route.fulfill({ status: 204 });
    if (req.method() === "PUT") {
      const json = req.postDataJSON();
      board.elements = json.elements;
      for (const e of board.elements)
        board.attribution[e.id] ??= {
          createdBy: "human",
          lastEditedBy: "human",
        };
      board.revision++;
      board.stamp = "r" + board.revision;
      return route.fulfill({ json: board });
    }
    return new URL(req.url()).searchParams.get("since") === board.stamp
      ? route.fulfill({ status: 204 })
      : route.fulfill({ json: board });
  });
  await page.route("**/be/api/codex/whiteboard/dispatch", (route) => {
    const request = route.request().postDataJSON();
    requests.push(request);
    if (requests.length === 1)
      return route.fulfill({
        status: 409,
        json: { error: "该会话忙碌，请重试。" },
      });
    const receipt = {
      threadId: request.threadId || "new",
      turnId: "batch-" + requests.length,
      sentAt: Date.now(),
    };
    for (const id of request.commentIds) board.deliveries[id] = receipt;
    return route.fulfill({ json: receipt });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.goto("/projects/flare-lab/whiteboard");
  await expect(page.getByText("5 处待发送")).toBeVisible();
  await button("发送批注").click();
  const review = page.getByRole("dialog", { name: "发送白板批注" });
  await expect(review.getByRole("checkbox")).toHaveCount(5);
  await review.getByRole("checkbox").last().uncheck();
  await expect(review).toContainText("已选 4 处 · 4 条批注");
  await review.getByRole("checkbox").last().check();
  await expect(
    review.getByRole("option", { name: /实验进行中/ })
  ).toHaveJSProperty("disabled", true);
  await review.getByLabel("发送到").selectOption("analysis");
  await review.getByLabel("补充要求").fill("逐处复核");
  expect(requests).toHaveLength(0);
  await button("派发到会话").click();
  await expect(review.getByRole("alert")).toContainText("忙碌");
  await expect(review.getByLabel("补充要求")).toHaveValue("逐处复核");
  await button("派发到会话").click();
  await expect(page.getByRole("link", { name: "查看会话" })).toHaveAttribute(
    "href",
    "/?threadId=analysis"
  );
  expect(requests[1]).toEqual({
    projectId: "flare-lab",
    threadId: "analysis",
    commentIds: ["note-0", "note-1", "note-2", "note-3", "note-4"],
    revision: 7,
    instruction: "逐处复核",
  });
  const reply = {
    ...board.elements[1],
    id: "agent-reply",
    text: "阈值沿用原方案",
    versionNonce: 99,
  };
  board.elements.push(reply);
  board.attribution[reply.id] = { createdBy: "agent", lastEditedBy: "agent" };
  board.revision++;
  board.stamp = "r8";
  await page.reload();
  await expect(page.getByText("批注已发送")).toBeVisible();
  await button("查看 2 条批注").click();
  await expect(page.getByText("阈值沿用原方案")).toBeVisible();
  await page.getByLabel("批注内容").fill("再看一个阈值");
  await button("回复").click();
  await expect(page.getByText("1 处待发送")).toBeVisible();
  await button("发送批注").click();
  await expect(review.getByLabel("发送到")).toHaveValue("analysis");
  await expect(review).toContainText("再看一个阈值");
  await expect(review).not.toContainText("阈值沿用原方案");
  await review.getByLabel("发送到").selectOption("");
  await button("发送给金乌").click();
  await expect(page.getByRole("link", { name: "查看会话" })).toHaveAttribute(
    "href",
    "/?threadId=new"
  );
  expect(requests[2].commentIds).toEqual([board.elements.at(-1).id]);
  expect(requests[2].threadId).toBeNull();
});
