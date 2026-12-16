/* ============================================================================
   cdp.js — Carbon Readout tools

   Finds Chrome and drives it headless over the DevTools protocol on a pipe
   (fds 3 and 4, NUL-delimited JSON). No dependencies. Used by journey.js,
   e2e.js and calibrate.js.
   ========================================================================= */

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const candidates = {
    darwin: [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium"
    ],
    linux: ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"],
    win32: [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"
    ]
  }[process.platform] || [];
  return candidates.find((c) => fs.existsSync(c)) || null;
}

/* --- DevTools protocol over a pipe (fds 3 and 4, NUL-delimited JSON) ----- */

function launch(chromePath, extraArgs = []) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "carbon-journey-"));
  const proc = spawn(chromePath, [
    "--headless=new", "--remote-debugging-pipe", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", ...extraArgs, "about:blank"
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });

  let buf = "", nextId = 0;
  const pending = new Map();
  const listeners = [];
  proc.stdio[4].on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\0")) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) {
        listeners.forEach((f) => f(msg));
      }
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });
  /* Wait for Chrome to exit before removing its profile; it writes on the
     way out. A leftover temp folder is not worth failing a run over. */
  const close = async () => {
    const exited = new Promise((r) => proc.once("exit", r));
    proc.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // Left in the temp folder.
    }
  };
  return { send, on: (f) => listeners.push(f), close };
}

module.exports = { findChrome, launch };
