import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 940 },
  });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e);
    console.log(e);
  });
  page.on("console", (e) => {
    if (e.type() === "error") console.error(e.text().slice(0, 220));
  });
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url());
  });
  page.setDefaultTimeout(10000);
  const url = process.env.REVIEW_URL || "http://127.0.0.1:17865/";
  for (const j of [1, 2]) {
    await page.goto(url);
    await page
      .locator(".demos button")
      .nth(j - 1)
      .click();
    await page.getByText("切回原片", { exact: true }).waitFor();
    await page.waitForFunction(
      () => document.querySelector(".overlay video")?.readyState >= 2,
    );
    assert.match(
      await page.locator("main").innerText(),
      /173 cm 身高.*161 cm 杆高/,
    );
    await page.getByTitle("下一帧").click();
    assert.equal(await page.getByLabel("选区播放进度").inputValue(), "2");
    console.log("demo", j, "ok");
  }
  await page.goto(url);
  await page.locator("input[type=number]").first().fill("173");
  await page.locator("input[type=number]").last().fill("161");
  await page.locator("input[type=file]").setInputFiles("public/demo/1.mp4");
  await page.locator(".pick video").waitFor();
  await page
    .locator(".pick video")
    .click({
      position: await page
        .locator(".pick video")
        .evaluate((el) => ({
          x: el.clientWidth * 0.57,
          y: el.clientHeight * 0.51,
        })),
    });
  await page.getByText("地面标定 ·", { exact: false }).first().click();
  const box = await page.locator(".pick video").boundingBox();
  for (const [x, y] of [
    [0.35, 0.55],
    [0.7, 0.55],
    [0.1, 0.93],
    [0.9, 0.93],
  ])
    await page.mouse.click(box.x + x * box.width, box.y + y * box.height);
  await page.getByText("全程固定机位", { exact: false }).click();
  await page.locator(".calibrate input[type=range]").press("Home");
  for (let i = 0; i < 15; i++)
    await page.locator(".calibrate input[type=range]").press("ArrowRight");
  await page.getByText("设为终点 ·", { exact: false }).click();
  await page.getByText("开始分析").click();
  await page.getByText("切回原片", { exact: true }).waitFor({ timeout: 50000 });
  console.log(
    "import, ground and 90 fps ok",
    await page.locator(".timecode").innerText(),
  );
  assert.equal(errors.length, 0);
} catch (e) {
  console.log(
    (await browser.contexts()[0].pages()[0].locator("body").innerText()).slice(
      0,
      720,
    ),
  );
  throw e;
} finally {
  await browser.close();
}
