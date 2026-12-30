const { defineConfig } = require("@playwright/test");
const fs = require("fs");

const chrome = process.env.PLAYWRIGHT_CHROME
  || (fs.existsSync("/usr/bin/google-chrome") ? "/usr/bin/google-chrome" : undefined);

module.exports = defineConfig({
  testDir: "./tests",
  testMatch: /.*\.spec\.js/,
  timeout: 45000,
  fullyParallel: false,
  retries: 0,
  use: {
    browserName: "chromium",
    launchOptions: {
      ...(chrome ? { executablePath: chrome } : {}),
      args: ["--no-sandbox"]
    },
    viewport: { width: 375, height: 812 },
    deviceScaleFactor: 2
  },
  reporter: [["list"]]
});
