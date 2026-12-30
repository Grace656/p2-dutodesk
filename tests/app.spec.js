const path = require("path");
const { test, expect } = require("@playwright/test");
const { startAppServer } = require("./helpers/serve-app");

let server;
const BASE = "http://127.0.0.1:4177";
const ROOT = path.resolve(__dirname, "..");

test.beforeAll(async () => {
  server = await startAppServer(ROOT, 4177);
});

test.afterAll(async () => {
  if (server) server.close();
});

async function openApp(page, opts) {
  const errors = [];
  page.on("pageerror", (err) => errors.push(String(err && err.message || err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.addInitScript((mockOpts) => {
    window.__P2_MOCK_OPTS = mockOpts;
  }, opts || { loggedOut: false });
  return errors;
}

async function waitSplashGone(page) {
  await expect(page.locator("#p2-splash")).toBeHidden({ timeout: 8000 });
}

async function waitDesk(page) {
  await waitSplashGone(page);
  await expect(page.locator(".desk-hello strong")).toBeVisible({ timeout: 15000 });
}

test("login screen renders", async ({ page }) => {
  const errors = await openApp(page, { loggedOut: true });
  await page.goto(BASE + "/");
  await waitSplashGone(page);
  await expect(page.getByRole("heading", { name: "Staff Login" })).toBeVisible();
  await expect(page.locator("#login-user")).toBeVisible();
  await expect(page.locator("#login-pass")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("every bottom-nav tab opens", async ({ page }) => {
  const errors = await openApp(page);
  await page.goto(BASE + "/#/");
  await waitDesk(page);
  await expect(page.locator(".desk-hello strong")).toContainText(/Good (morning|afternoon|evening), Katende/);
  await page.locator('.tabbar a[href="#/rota"]').click();
  await expect(page.getByRole("heading", { name: /Duty rota/ })).toBeVisible();
  await page.locator('.tabbar a[href="#/planner"]').click();
  await expect(page.getByText("Termly planner")).toBeVisible();
  await page.locator('.tabbar a[href="#/log"]').click();
  await expect(page.locator("#chat-log")).toBeVisible();
  await page.locator('.tabbar a[href="#/"]').click();
  await expect(page.getByText("Today's duty")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("plus button opens the quick-actions sheet", async ({ page }) => {
  const errors = await openApp(page);
  await page.goto(BASE + "/#/");
  await waitDesk(page);
  await page.locator("#tab-fab").click();
  await expect(page.locator("#quick-sheet")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Quick actions" })).toBeVisible();
  await expect(page.locator("#qa-broadcast")).toBeVisible();
  await expect(page.locator("#qa-timetable")).toBeVisible();
  await expect(page.locator("#qa-rota")).toBeVisible();
  await expect(page.locator("#qa-staff")).toBeVisible();
  await expect(page.locator("#qa-note")).toBeVisible();
  await expect(page.locator("#qa-chat")).toBeVisible();
  await expect(page.locator("#qa-tt")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("timetable views and sticky grid scroll", async ({ page }) => {
  const errors = await openApp(page);
  await page.goto(BASE + "/#/timetable");
  await waitDesk(page);
  await expect(page.locator('.tt .seg button[data-tt="mine"]')).toBeVisible();
  await page.locator('.tt .seg button[data-tt="school"]').click();
  await expect(page.locator(".tt table.g")).toBeVisible();
  await page.locator('.tt .chips button[data-form="S3"]').click();
  await expect(page.locator(".tt table.g")).toBeVisible();
  const wrap = page.locator(".tt .gridwrap");
  await expect(wrap).toBeVisible();
  const dayCell = page.locator(".tt table.g td.d").first();
  const before = await dayCell.boundingBox();
  await wrap.evaluate((el) => { el.scrollLeft = 120; });
  const after = await dayCell.boundingBox();
  expect(after.x).toBeGreaterThanOrEqual((before.x || 0) - 2);
  await page.locator('.tt .seg button[data-tt="exams"]').click();
  await expect(page.getByText("No exam timetable published yet")).toBeVisible();
  await page.locator('.tt .seg button[data-tt="publish"]').click();
  await expect(page.getByText("Add the timetable")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("duty log chat can send and open the long-press menu", async ({ page }) => {
  const errors = await openApp(page);
  await page.goto(BASE + "/#/log");
  await waitDesk(page);
  await expect(page.locator("#chat-log")).toContainText("dining hall");
  await page.locator("#chat-body").fill("Playwright duty note to the team.");
  await page.locator("#chat-send").click();
  await expect(page.locator("#chat-log")).toContainText("Playwright duty note to the team.");
  const bubble = page.locator("#chat-log .dl-b").first();
  await bubble.click({ button: "right" });
  await expect(page.locator(".lp-menu")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("profile sheet can add and remove a photo", async ({ page }) => {
  const errors = await openApp(page);
  await page.goto(BASE + "/#/");
  await waitDesk(page);
  await page.locator("#profile-open").click();
  await expect(page.locator("#profile-sheet")).toBeVisible();
  await expect(page.locator("#avatar-gallery")).toHaveCount(1);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await page.locator("#avatar-gallery").setInputFiles({ name: "face.png", mimeType: "image/png", buffer: png });
  await expect(page.locator("#avatar-remove")).toBeVisible({ timeout: 10000 });
  await page.locator("#avatar-remove").click();
  await expect(page.locator("#avatar-remove")).toHaveCount(0);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("profile photo option stays hidden until the migration exists", async ({ page }) => {
  const errors = await openApp(page, { loggedOut: false, noAvatars: true });
  await page.goto(BASE + "/#/");
  await waitDesk(page);
  await page.locator("#profile-open").click();
  await expect(page.locator("#profile-sheet")).toBeVisible();
  await expect(page.getByText("Profile photos will appear here after the school server is updated.")).toBeVisible();
  await expect(page.locator("#avatar-gallery")).toHaveCount(0);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("empty states explain what to do", async ({ page }) => {
  const errors = await openApp(page, { loggedOut: false, empty: true });
  await page.goto(BASE + "/#/timetable");
  await waitDesk(page);
  await expect(page.getByText("No timetable published yet")).toBeVisible();
  await expect(page.getByText("Admins can publish one from the + button.")).toBeVisible();
  await expect(page.locator("#empty-publish-tt")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("notification drawer opens from the bell", async ({ page }) => {
  const errors = await openApp(page);
  await page.goto(BASE + "/#/");
  await waitDesk(page);
  await page.locator("#bell-btn").click();
  await expect(page.locator("#notes-sheet")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
  await expect(page.getByText("Staff meeting Friday")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("next-lesson banner and drawer appear 10 minutes before class", async ({ page }) => {
  const errors = await openApp(page);
  await page.clock.install({ time: new Date("2026-12-30T04:50:00.000Z") });
  await page.goto(BASE + "/#/");
  await waitDesk(page);
  await expect(page.locator("#lesson-banner")).toBeVisible();
  await expect(page.locator("#lesson-banner")).toContainText("Next lesson in 10 min");
  await expect(page.locator("#lesson-banner")).toContainText("Mathematics");
  await expect(page.locator("#lesson-banner")).toContainText("3S");
  await expect(page.locator("#lesson-banner")).toContainText("Period 1");
  await page.locator("#bell-btn").click();
  await expect(page.locator("#note-next-lesson")).toBeVisible();
  await expect(page.locator("#note-next-lesson")).toContainText("Mathematics");
  await expect(page.locator("#note-next-lesson")).toContainText("3S");
  expect(errors, errors.join("\n")).toEqual([]);
});

test("profile can turn next-lesson reminders off", async ({ page }) => {
  const errors = await openApp(page);
  await page.clock.install({ time: new Date("2026-12-30T04:50:00.000Z") });
  await page.goto(BASE + "/#/");
  await waitDesk(page);
  await expect(page.locator("#lesson-banner")).toBeVisible();
  await page.locator("#profile-open").click();
  await expect(page.locator("#lesson-remind-toggle")).toBeVisible();
  await expect(page.locator("#lesson-remind-toggle")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#lesson-remind-toggle").click();
  await expect(page.locator("#lesson-banner")).toHaveCount(0);
  expect(errors, errors.join("\n")).toEqual([]);
});

test("My lessons hints when the teacher code is missing", async ({ page }) => {
  const errors = await openApp(page, { loggedOut: false, noTeacherCode: true });
  await page.goto(BASE + "/#/timetable");
  await waitDesk(page);
  await expect(page.locator("#tt-code-hint")).toContainText("Link your teacher code");
  expect(errors, errors.join("\n")).toEqual([]);
});

test("quick actions and timetable can log an extra lesson", async ({ page }) => {
  const errors = await openApp(page);
  await page.goto(BASE + "/#/");
  await waitDesk(page);
  await page.locator("#tab-fab").click();
  await expect(page.locator("#qa-extra")).toBeVisible();
  await page.locator("#qa-extra").click();
  await expect(page.locator("#extra-form")).toBeVisible();
  await page.locator("#extra-class").selectOption("3S");
  await page.locator("#extra-period").selectOption("Period 5");
  await expect(page.locator("#extra-time")).toHaveValue("3:20–4:40 PM");
  await page.locator("#extra-form button[type=submit]").click();
  await expect(page.locator("#extra-register")).toContainText("3S");
  await expect(page.locator("#extra-register")).toContainText("Period 5");
  await expect(page.locator("#extra-register")).toContainText("Katende Kenneth John");
  await page.locator('[data-extra-filter="mine"]').click();
  await expect(page.locator("#extra-register")).toContainText("3S");
  await page.locator('[data-extra-filter="class"]').click();
  await page.locator('[data-extra-class="3S"]').click();
  await expect(page.locator("#extra-register")).toContainText("Period 5");
  await expect(page.locator("#extra-csv")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("extra-lesson alerts go to duty members and DOS Mukasa once", async ({ page }) => {
  const errors = await openApp(page);
  await page.goto(BASE + "/#/timetable");
  await waitDesk(page);
  await page.locator('.tt .seg button[data-tt="extra"]').click();
  await expect(page.locator("#extra-form")).toBeVisible();
  await page.locator("#extra-class").selectOption("5E1");
  await page.locator("#extra-period").selectOption("Custom");
  await page.locator("#extra-time").fill("4:40–5:40 PM");
  await page.locator("#extra-form button[type=submit]").click();
  await expect(page.locator("#extra-register")).toContainText("5E1");
  const alerted = await page.evaluate(() => window.__P2_MOCK.lastExtraAlert);
  expect(alerted).toBeTruthy();
  expect(alerted.usernames.filter((u) => u === "mukasa.james")).toHaveLength(1);
  expect(alerted.usernames).toEqual(expect.arrayContaining(["mukasa.james", "joan.atuhaire", "nareeba.amos"]));
  expect(new Set(alerted.ids).size).toBe(alerted.ids.length);
  expect(alerted.usernames).not.toContain("kenneth");
  expect(errors, errors.join("\n")).toEqual([]);
});
