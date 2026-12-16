/* ============================================================================
   site.js — Carbon Readout

   The local test site both browser tests use: two pages whose files have
   known sizes, one of them fetched from "localhost" to stand in for another
   domain. Serves on 127.0.0.1.
   ========================================================================= */

"use strict";

const http = require("http");

const FILES = {
  "/img/hero.png": { bytes: 300000, type: "image/png" },
  "/app.js": { bytes: 50000, type: "text/javascript" },
  "/style.css": { bytes: 10000, type: "text/css" },
  "/p2.js": { bytes: 20000, type: "text/javascript" },
  "/ext/widget.png": { bytes: 120000, type: "image/png" } // fetched via localhost
};
/* Images are a valid 1×1 PNG padded to size: Chrome stops downloading an
   image it cannot decode, which would make the byte counts unpredictable. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
const bodies = Object.fromEntries(Object.entries(FILES).map(([p, f]) => [
  p,
  f.type === "image/png"
    ? Buffer.concat([PNG, Buffer.alloc(f.bytes - PNG.length)])
    : Buffer.from("/*" + "x".repeat(f.bytes - 4) + "*/")
]));

function page(port, title, extra) {
  return `<!doctype html><html><head><title>${title}</title>
<link rel="stylesheet" href="/style.css"></head><body><h1>${title}</h1>
<img src="/img/hero.png" width="10" height="10">
${extra(port)}
<a href="/page2">next</a></body></html>`;
}

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const port = server.address().port;
      const url = req.url.split("?")[0];
      if (url === "/" || url === "/page2") {
        const html = url === "/"
          ? page(port, "Home", (p) => `<script src="/app.js"></script><img src="http://localhost:${p}/ext/widget.png" width="10" height="10">`)
          : page(port, "Page two", () => `<script src="/p2.js"></script>`);
        res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-cache" });
        return res.end(html);
      }
      const f = FILES[url];
      if (!f) { res.writeHead(404); return res.end(); }
      res.writeHead(200, {
        "Content-Type": f.type,
        "Content-Length": f.bytes,
        "Cache-Control": "max-age=3600",
        "Timing-Allow-Origin": url.startsWith("/ext/") ? "" : "*"
      });
      res.end(bodies[url]);
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

module.exports = { FILES, serve };
