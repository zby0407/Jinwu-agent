import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

test.beforeEach(async ({ page }) => {
  await page.goto("/artifact-demo");
  await expect(page.getByRole("button", { name: /方案 A1/ })).toBeVisible();
});

test("修改并采纳方案后，原报告仍能追溯所用的版本", async ({ page }) => {
  const button = name => page.getByRole("button", { name });
  await button(/方案 A1/).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "修改方案" }).click();
  await page.getByLabel("方案标题").fill("增加边界样本");
  await page.getByLabel("方案正文").fill("### 控制变量\n\n固定其余 **四个** 数。");
  await button("预览").click();
  await expect(dialog.locator("strong")).toHaveText("四个");
  await button("保存为 v2").click();
  await button("采纳此方案").click();
  await expect(button(/方案 A1.*增加边界样本.*已采纳/)).toBeVisible();
  await button(/打开结果 A3/).click();
  await button("依据 A1 · v1").click();
  await expect(dialog.getByRole("heading", { name: "单点替换对照实验" })).toBeVisible();
  await expect(page.getByLabel("方案版本")).toHaveValue("1");
  await button("返回结果").click();
  await expect(page.getByLabel("结果版本")).toHaveValue("2");
});

test("报告版本关联自己的附件、Markdown 和追问", async ({ page }) => {
  const button = name => page.getByRole("button", { name });
  const save = async (label, expectedName, expectedContent) => {
    const started = page.waitForEvent("download");
    await button(label).click();
    const file = await started;
    expect(file.suggestedFilename()).toBe(expectedName);
    expect(await readFile(await file.path(), "utf8")).toContain(expectedContent);
  };
  await button(/3 个附件/).click();
  await expect(button("下载 指标对照.csv")).toBeInViewport();
  await save("下载 指标对照.csv", "指标对照.csv", "100,6,24");
  await save("下载 排序对照图.svg", "排序对照图.svg", "<svg");
  await save("下载 median_check.py", "median_check.py", "assert median(values) == 6");
  await save("下载 Markdown", "A3-v2.md", "依据 A1 · v1");
  await page.getByLabel("结果版本").selectOption("1");
  await expect(button("下载 median_check.py")).toHaveCount(0);
  await expect(button("附件 · 1")).toBeVisible();
  await button("追问结果").click();
  await button("如果末项改成 5 呢？").click();
  await expect(page.getByText(/中位数变为 5，平均数为 5/)).toBeVisible();
  await button("A3 · v1").click();
  await expect(page.getByLabel("结果版本")).toHaveValue("1");
  await button("追问结果").click();
  await page.getByRole("textbox", { name: "追问结果" }).fill("为什么中位数是 6？");
  await button("发送追问").click();
  await expect(page.getByText(/10 和 100 均排在最后/)).toBeVisible();
});

test("窄屏下可审阅方案、查看图表、关闭文档和重置示例", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const button = name => page.getByRole("button", { name });
  await button(/方案 A2/).click();
  await expect(button("采纳此方案")).toBeInViewport();
  await button("采纳此方案").click();
  await button(/打开结果 A3/).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("img")).toBeInViewport();
  await expect(button("追问结果")).toBeInViewport();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await button("重置演示").click();
  await expect(button(/方案 A1.*已采纳/)).toBeVisible();
});
