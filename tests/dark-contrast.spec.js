const path = require("path");
const { test, expect } = require("@playwright/test");
const { startAppServer } = require("./helpers/serve-app");

let server;
const BASE = "http://127.0.0.1:4179";
const ROOT = path.resolve(__dirname, "..");

test.beforeAll(async () => {
  server = await startAppServer(ROOT, 4179);
});

test.afterAll(async () => {
  if (server) server.close();
});

test.use({
  colorScheme: "dark",
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2
});

async function openDarkApp(page, opts) {
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err && err.message || err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.addInitScript((mockOpts) => {
    window.__P2_MOCK_OPTS = mockOpts;
    try { localStorage.setItem("p2-dutodesk-theme", "dark"); } catch (e) {}
  }, opts || { loggedOut: false });
  return errors;
}

async function waitSplashGone(page) {
  await expect(page.locator("#p2-splash")).toBeHidden({ timeout: 8000 });
}

async function waitDesk(page) {
  await waitSplashGone(page);
  await expect(page.locator(".desk-hello strong")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
}

async function contrastIssues(page, rootSelector) {
  return page.locator(rootSelector).evaluate((root) => {
    function parseColor(value) {
      const m = String(value || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)/);
      if (!m) return null;
      return { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] };
    }
    function lum(c) {
      const f = (n) => {
        n /= 255;
        return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    }
    function contrast(a, b) {
      const L1 = lum(a);
      const L2 = lum(b);
      const hi = Math.max(L1, L2);
      const lo = Math.min(L1, L2);
      return (hi + 0.05) / (lo + 0.05);
    }
    function backgroundOf(el) {
      let node = el;
      while (node && node !== document.documentElement) {
        const bg = parseColor(getComputedStyle(node).backgroundColor);
        if (bg && bg.a > 0.55) return bg;
        node = node.parentElement;
      }
      return parseColor(getComputedStyle(document.body).backgroundColor) || { r: 7, g: 26, b: 18, a: 1 };
    }
    const nodes = root.querySelectorAll("button, .pill, select, input, textarea, .btn, a.btn, .dl-week select, .note-item, .qa-item, .profile-row, th, .empty-state, .dl-nhead h2, .dl-shift button");
    const issues = [];
    nodes.forEach((el) => {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return;
      if (el.closest("[hidden]")) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return;
      const text = (el.innerText || el.value || el.getAttribute("placeholder") || "").trim();
      if (!text && el.tagName !== "SELECT" && el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") return;
      const fg = parseColor(style.color);
      const bg = backgroundOf(el);
      if (!fg || !bg) return;
      const ratio = contrast(fg, bg);
      if (ratio < 3) {
        issues.push({
          tag: el.tagName.toLowerCase(),
          id: el.id || "",
          cls: el.className && String(el.className).slice(0, 80),
          text: text.slice(0, 40),
          color: style.color,
          background: "rgb(" + bg.r + ", " + bg.g + ", " + bg.b + ")",
          ratio: Math.round(ratio * 100) / 100
        });
      }
    });
    return issues;
  });
}

test("login screen uses the StaffDesk name", async ({ page }) => {
  const errors = await openDarkApp(page, { loggedOut: true });
  await page.goto(BASE + "/");
  await waitSplashGone(page);
  await expect(page.getByRole("heading", { name: "StaffDesk" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Staff Login" })).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("dark mode keeps Duty notes controls readable", async ({ page }) => {
  const errors = await openDarkApp(page);
  await page.goto(BASE + "/#/log");
  await waitDesk(page);
  await page.locator('.app-log .pill[data-sec="sec-notes"]').click();
  await expect(page.getByRole("heading", { name: "Duty notes" })).toBeVisible();
  const week = page.locator(".dl-nhead #desk-week, .dl-nhead select").first();
  await expect(week).toBeVisible();
  const weekPaint = await week.evaluate((el) => {
    const s = getComputedStyle(el);
    return { color: s.color, background: s.backgroundColor, text: el.options[el.selectedIndex] && el.options[el.selectedIndex].text };
  });
  expect(weekPaint.text || "").toMatch(/Week|W/);
  expect(weekPaint.background).not.toBe("rgb(255, 255, 255)");
  expect(weekPaint.color).not.toBe(weekPaint.background);
  const issues = await contrastIssues(page, ".app-log");
  expect(issues, JSON.stringify(issues, null, 2)).toEqual([]);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("dark mode keeps timetable, extra lessons, profile, and notifications readable", async ({ page }) => {
  const errors = await openDarkApp(page);
  await page.goto(BASE + "/#/timetable");
  await waitDesk(page);
  await expect(page.locator(".tt")).toBeVisible();
  let issues = await contrastIssues(page, ".app-tt");
  expect(issues, "timetable " + JSON.stringify(issues, null, 2)).toEqual([]);

  await page.locator('.tt .seg button[data-tt="extra"]').click();
  await expect(page.locator("#extra-form")).toBeVisible();
  issues = await contrastIssues(page, ".app-tt");
  expect(issues, "extra lessons " + JSON.stringify(issues, null, 2)).toEqual([]);

  await page.goto(BASE + "/#/");
  await waitDesk(page);
  await page.locator("#profile-open").click();
  await expect(page.locator("#profile-sheet")).toBeVisible();
  issues = await contrastIssues(page, "#profile-sheet");
  expect(issues, "profile " + JSON.stringify(issues, null, 2)).toEqual([]);
  await page.locator("#profile-close").click();

  await page.locator("#bell-btn").click();
  await expect(page.locator("#notes-sheet")).toBeVisible();
  issues = await contrastIssues(page, "#notes-sheet");
  expect(issues, "notifications " + JSON.stringify(issues, null, 2)).toEqual([]);
  expect(errors, errors.join("\n")).toEqual([]);
});
