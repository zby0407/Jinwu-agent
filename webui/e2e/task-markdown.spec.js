import { test, expect } from "@playwright/test";
import { mockBotBackend } from "./helpers/bot-backend.js";

const description = String.raw`## 科学问题

率预测需要满足 $P(M^+) \ge P(C1)$，并比较不同活动区在连续观测中的表现。我们将使用连续多日的观测数据估计耀斑发生率，记录输入数据的版本、时间范围和样本选择条件。

$$
\begin{aligned}
P(M^+ \mid x) &= 1 - e^{-\lambda_M(x) \Delta t} \\
P(C1 \mid x) &= \frac{N_{C1}(x)}{N(x)}
\end{aligned}
$$

### 研究步骤

- 按活动区和观测时间对齐样本，保持训练集与验证集的时间范围互相独立。
- 比较基线与候选模型的 $\frac{TP}{TP + FN}$，同时报告误差与置信区间。
- 检查缺失观测、类别不平衡与连续时间窗口对最终结论的影响。

### 交付要求

交付可复现的分析报告、逐步运行说明和结果表格。每组实验需要记录参数与数据来源，解释率预测结果的适用范围，并列出支持结论的观测证据。

最终复核将再次检查 $P(M^+) \ge P(C1)$，确认公式、输入条件和实验结论一致。`;

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
]) {
  test(`bot task math and paragraphs do not overlap at ${viewport.width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize(viewport);
    const backend = await mockBotBackend(page, {
      messages: [{ role: "assistant", content: description }],
    });
    const task = backend.tasks[0];
    task.title = "不同活动区连续多日观测数据的质量与样本一致性复核";
    task.description = description;
    task.status = "todo";
    task.latest_dispatch.state = "failed";
    task.latest_dispatch.error = {
      code: "runtime_unavailable",
      message:
        "会话暂时不可用，本次派发未能完成。请检查会话状态后重新派发任务。",
    };
    backend.conversations[0].title = `${task.code} ${task.title}`;
    backend.event(task, "created", task.created_by);
    backend.event(task, "dispatched", task.created_by);
    for (const state of ["pending", "starting", "running", "failed"]) {
      backend.event(
        task,
        "dispatch_updated",
        { kind: "system", thread_id: null },
        { state }
      );
    }
    await page.goto("/?view=bot");
    if (viewport.width < 768) {
      await page.getByRole("button", { name: "更多金乌 bot 操作" }).click();
      await page
        .getByRole("menuitem", { name: "交付与任务", exact: true })
        .click();
    }
    await page.getByTestId("bot-task-TASK-1").click();
    const detail = page.getByRole("complementary", { name: "任务详情" });
    const markdown = detail.locator(".task-description .task-markdown");
    await expect(markdown.locator(".katex")).toHaveCount(4);
    await expect(markdown.locator(".katex-display")).toHaveCount(1);
    await expect(markdown.locator(".katex-error")).toHaveCount(0);
    await detail.getByRole("button", { name: "展开全部" }).click();
    await expect(
      detail.getByRole("button", { name: "收起内容" })
    ).toHaveAttribute("aria-expanded", "true");
    await page.evaluate(() => document.fonts.ready);
    const layout = await markdown.evaluate((element) => {
      const content = element.getBoundingClientRect();
      const body = element.closest(".task-collapsible-body");
      const container = body.getBoundingClientRect();
      const following = body.nextElementSibling.getBoundingClientRect();
      return {
        contentBottom: content.bottom,
        containerBottom: container.bottom,
        followingTop: following.top,
        blocks: Array.from(element.children, (child) => {
          const box = child.getBoundingClientRect();
          return { top: box.top, bottom: box.bottom };
        }),
        mathmlHeights: Array.from(
          element.querySelectorAll(".katex-mathml"),
          (mathml) => mathml.getBoundingClientRect().height
        ),
      };
    });
    expect(layout.containerBottom).toBeGreaterThanOrEqual(
      layout.contentBottom - 1
    );
    expect(layout.followingTop).toBeGreaterThanOrEqual(layout.contentBottom);
    for (let index = 1; index < layout.blocks.length; index += 1) {
      expect(layout.blocks[index].top).toBeGreaterThanOrEqual(
        layout.blocks[index - 1].bottom - 1
      );
    }
    for (const height of layout.mathmlHeights)
      expect(height).toBeLessThanOrEqual(1);
    await markdown.locator("p").last().scrollIntoViewIfNeeded();
    await expect(markdown.locator("p").last()).toBeInViewport();
    await page.screenshot({
      path: testInfo.outputPath("task-math.png"),
      fullPage: true,
    });

    const dispatch = detail.getByRole("region", { name: "派发状态" });
    const timeline = detail.getByRole("region", { name: "评论与活动" });
    await expect(dispatch.getByRole("alert")).toHaveText(
      task.latest_dispatch.error.message
    );
    await expect(timeline.locator(".task-activity")).toHaveCount(6);
    const alert = await dispatch.getByRole("alert").boundingBox();
    expect((await timeline.boundingBox()).y).toBeGreaterThanOrEqual(
      alert.y + alert.height
    );
    const scroll = detail.locator(".task-panel-scroll");
    const last = timeline.locator(".task-activity").last();
    await scroll.evaluate((el) => el.scrollTo(0, 0));
    await expect(last).not.toBeInViewport();
    await scroll.hover();
    await page.mouse.wheel(0, await scroll.evaluate((el) => el.scrollHeight));
    await expect(last).toBeInViewport({ ratio: 0.99 });
    expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const lastBox = await last.boundingBox();
    const composer = await detail.locator(".task-composer").boundingBox();
    expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(composer.y);
    await detail
      .getByRole("textbox", { name: "添加评论" })
      .fill("记录复核意见");
    await expect(
      detail.getByRole("button", { name: "发表评论" })
    ).toBeEnabled();
    await testInfo.attach("task-markdown-layout", {
      body: JSON.stringify(layout, null, 2),
      contentType: "application/json",
    });
  });
}
