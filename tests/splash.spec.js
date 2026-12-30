const path = require("path");
const { test, expect } = require("@playwright/test");
const { startAppServer } = require("./helpers/serve-app");

let server;
const BASE = "http://127.0.0.1:4178";
const ROOT = path.resolve(__dirname, "..");

test.beforeAll(async () => {
  server = await startAppServer(ROOT, 4178);
});

test.afterAll(async () => {
  if (server) server.close();
});

async function openSplash(page, opts) {
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err && err.message || err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.addInitScript((mockOpts) => {
    window.__P2_MOCK_OPTS = mockOpts;
  }, opts || { loggedOut: true });
  return errors;
}

async function canvasSignature(page, id) {
  return page.locator("#" + id).evaluate((canvas) => {
    if (!canvas || canvas.hidden) return "hidden";
    const ctx = canvas.getContext("2d");
    const { width, height } = canvas;
    if (!width || !height) return "empty";
    const sample = ctx.getImageData(0, 0, width, height).data;
    let hash = 0;
    let painted = 0;
    for (let i = 0; i < sample.length; i += 16) {
      hash = (hash * 33 + sample[i] + sample[i + 1] + sample[i + 2] + sample[i + 3]) >>> 0;
      if (sample[i + 3] > 12) painted += 1;
    }
    return hash + ":" + painted;
  });
}

test("opening splash renders emblem, motto, and forest background", async ({ page }) => {
  const errors = await openSplash(page);
  await page.goto(BASE + "/");
  const splash = page.locator("#p2-splash");
  await expect(splash).toBeVisible();
  await expect(page.locator(".p2-splash-emblem")).toBeVisible();
  await expect(page.locator(".p2-splash-emblem")).toHaveAttribute("src", "badge-splash.webp");
  await expect(page.locator("#p2-splash-school")).toHaveText("PLUS TWO HIGH SCHOOL");
  await expect(page.locator("#p2-splash-motto")).toContainText("COMBINE EFFORT");
  await expect(page.locator(".p2-splash-ring")).toBeVisible();
  await expect(page.locator(".p2-splash-medallion")).toBeVisible();
  const stage = await splash.evaluate((el) => {
    const style = getComputedStyle(el);
    const world = el.querySelector(".p2-splash-world");
    return {
      background: style.backgroundImage,
      perspective: style.perspective,
      preserve3d: world ? getComputedStyle(world).transformStyle : ""
    };
  });
  expect(stage.background).toContain("radial-gradient");
  expect(stage.perspective).not.toBe("none");
  expect(stage.preserve3d).toBe("preserve-3d");
  expect(errors, errors.join("\n")).toEqual([]);
});

test("splash canvas animates crawling termites", async ({ page }) => {
  const errors = await openSplash(page);
  await page.goto(BASE + "/");
  await expect(page.locator("#p2-splash")).toBeVisible();
  await page.waitForTimeout(180);
  const first = await canvasSignature(page, "p2-splash-back");
  const firstFront = await canvasSignature(page, "p2-splash-front");
  expect(first).not.toBe("hidden");
  expect(first.split(":")[1]).not.toBe("0");
  await page.waitForTimeout(280);
  const second = await canvasSignature(page, "p2-splash-back");
  const secondFront = await canvasSignature(page, "p2-splash-front");
  expect(second).not.toBe(first);
  expect(secondFront).not.toBe(firstFront);
  const frames = await page.evaluate(() => window.__p2Splash.frames);
  expect(frames).toBeGreaterThan(4);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("tap skips the splash immediately", async ({ page }) => {
  const errors = await openSplash(page);
  await page.goto(BASE + "/");
  await expect(page.locator("#p2-splash")).toBeVisible();
  await page.locator("#p2-splash").click({ position: { x: 24, y: 24 }, force: true });
  await expect(page.locator("#p2-splash")).toBeHidden({ timeout: 1500 });
  await expect(page.getByRole("heading", { name: "Staff Login" })).toBeVisible();
  const stopped = await page.evaluate(() => ({
    running: window.__p2Splash.running,
    raf: window.__p2Splash.raf,
    dismissed: window.__p2Splash.dismissed
  }));
  expect(stopped).toEqual({ running: false, raf: 0, dismissed: true });
  expect(errors, errors.join("\n")).toEqual([]);
});

test("splash fades out and stops animation loops", async ({ page }) => {
  const errors = await openSplash(page);
  await page.goto(BASE + "/");
  await expect(page.locator("#p2-splash")).toBeVisible();
  await expect(page.locator("#p2-splash")).toBeHidden({ timeout: 5500 });
  const after = await page.evaluate(() => ({
    running: window.__p2Splash.running,
    raf: window.__p2Splash.raf,
    dismissed: window.__p2Splash.dismissed,
    frames: window.__p2Splash.frames
  }));
  expect(after.running).toBe(false);
  expect(after.raf).toBe(0);
  expect(after.dismissed).toBe(true);
  await page.waitForTimeout(250);
  const laterFrames = await page.evaluate(() => window.__p2Splash.frames);
  expect(laterFrames).toBe(after.frames);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("prefers-reduced-motion shows a still emblem splash", async ({ page }) => {
  const errors = await openSplash(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(BASE + "/");
  const splash = page.locator("#p2-splash");
  await expect(splash).toBeVisible();
  await expect(splash).toHaveClass(/is-reduced/);
  await expect(page.locator(".p2-splash-emblem")).toBeVisible();
  await expect(page.locator("#p2-splash-motto")).toContainText("COMBINE EFFORT");
  await expect(page.locator("#p2-splash-back")).toBeHidden();
  await expect(page.locator("#p2-splash-front")).toBeHidden();
  const motion = await page.evaluate(() => ({
    running: window.__p2Splash.running,
    frames: window.__p2Splash.frames
  }));
  expect(motion.running).toBe(false);
  expect(motion.frames).toBe(0);
  await expect(splash).toBeHidden({ timeout: 5500 });
  expect(errors, errors.join("\n")).toEqual([]);
});
