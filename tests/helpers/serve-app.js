const { createServer } = require("http");
const { readFileSync, existsSync } = require("fs");
const { extname, join } = require("path");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json"
};

function startAppServer(root, port) {
  const mock = readFileSync(join(root, "tests/helpers/mock-supabase.js"), "utf8");
  const server = createServer((req, res) => {
    const url = decodeURIComponent((req.url || "/").split("?")[0]);
    if (url === "/mock-supabase.js") {
      res.writeHead(200, { "content-type": MIME[".js"] });
      res.end(mock);
      return;
    }
    const rel = url === "/" ? "index.html" : url.replace(/^\//, "");
    const file = join(root, rel);
    if (!file.startsWith(root) || !existsSync(file)) {
      res.writeHead(404);
      res.end("missing");
      return;
    }
    if (rel === "index.html") {
      let html = readFileSync(file, "utf8");
      html = html.replace(
        /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@[^"]+"[^>]*><\/script>/,
        '<script src="/mock-supabase.js"></script>'
      );
      res.writeHead(200, { "content-type": MIME[".html"] });
      res.end(html);
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

module.exports = { startAppServer };
