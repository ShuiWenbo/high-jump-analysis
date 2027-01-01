import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 930 },
  });
  page.on("pageerror", console.error);
  await page.goto(process.env.REVIEW_URL || "http://127.0.0.1:8765");
  await page.screenshot({ path: "models/home.png" });
  await page.locator("input[type=number]").first().fill("185");
  await page.locator("input[type=number]").last().fill("175");
  await page.locator("input[type=file]").setInputFiles("models/test.mp4");
  await page
    .getByText("标记横杆", { exact: false })
    .first()
    .click({ timeout: 12000 });
  await page.waitForFunction(
    () => document.querySelector(".pick video")?.videoWidth > 0,
  );
  const box = await page.locator(".pick video").boundingBox();
  for (const [x, y] of [
    [0.1, 0.2],
    [0.9, 0.2],
    [0.1, 0.9],
    [0.9, 0.9],
  ])
    await page.mouse.click(box.x + x * box.width, box.y + y * box.height);
  await page.getByText("改用自动选人").click();
  await page.getByText("开始分析").click({ timeout: 12000 });
  await page.getByText("视频复盘").waitFor({ timeout: 45000 });
  await page.getByText("切回原片", { exact: true }).waitFor({ timeout: 45000 });
  await page.waitForFunction(
    () => document.querySelector("video")?.readyState >= 2,
  );
  const progress = page.getByLabel("选区播放进度");
  await page.getByTitle("下一帧").click();
  await page.getByText("设为起点", { exact: true }).click();
  await page.getByTitle("下一帧").click();
  await page.getByText("设为终点", { exact: true }).click();
  await page.keyboard.press("ArrowLeft");
  assert.equal(await progress.inputValue(), "2");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await progress.inputValue(), "2");
  await page.keyboard.press("ArrowRight");
  assert.equal(await progress.inputValue(), "3");
  assert.equal(await page.getByTitle("下一帧").isDisabled(), true);
  await page.getByTitle("重置选区").click();
  await page.getByTitle("上一帧").click();
  await page.getByTitle("上一帧").click();
  await page.getByText("切回原片", { exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector("video")?.readyState >= 2,
  );
  await page.getByTitle("下一帧").click();
  await page.getByText("质心", { exact: true }).last().click();
  await page.waitForTimeout(800);
  console.log(await page.locator("main").innerText());
  await page.screenshot({ path: "models/review.png", fullPage: true });
  await page.locator("select").last().selectOption("1");
  await page.getByText("设为当前帧").click();
  await page.waitForTimeout(300);
  await page.getByText("确认分段", { exact: true }).click();
  await page.getByText(/分段已确认/).waitFor({ timeout: 4000 });
  const dl = page.waitForEvent("download");
  await page.getByText("CSV", { exact: true }).click();
  await (await dl).saveAs("models/test.csv");
  await page.pdf({ path: "models/test.pdf", format: "A4" });

  await page.getByText("训练记录").click();
  console.log(await page.locator("main").innerText());
} finally {
  await browser.close();
}
