import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const port = 4179;
const baseUrl = `http://127.0.0.1:${port}`;
const child = spawn("./node_modules/.bin/tsx", ["server.ts"], {
  env: {
    ...process.env,
    NODE_ENV: "production",
    VERCEL: "1",
    PORT: String(port),
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let output = "";
child.stdout.on("data", (chunk) => { output += chunk.toString(); });
child.stderr.on("data", (chunk) => { output += chunk.toString(); });

async function waitForServer() {
  let lastError;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error(`FiberDraft server exited before becoming ready.\n${output}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
      lastError = new Error(`Health endpoint returned HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw new Error(`FiberDraft server did not become ready: ${String(lastError)}\n${output}`);
}

try {
  await waitForServer();

  const rootResponse = await fetch(`${baseUrl}/`);
  assert.equal(rootResponse.status, 200, "GET / must serve the SPA document");
  assert.match(rootResponse.headers.get("content-type") || "", /text\/html/i);
  const html = await rootResponse.text();
  assert.match(html, /<div id="root">/i, "SPA document must contain the React mount element");

  const assetPaths = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)]
    .map((match) => match[1]);
  const jsPath = assetPaths.find((asset) => asset.endsWith(".js"));
  const cssPath = assetPaths.find((asset) => asset.endsWith(".css"));
  assert.ok(jsPath, "SPA document must reference its generated JavaScript bundle");
  assert.ok(cssPath, "SPA document must reference its generated CSS bundle");

  const jsResponse = await fetch(new URL(jsPath, baseUrl));
  assert.equal(jsResponse.status, 200, "generated JavaScript asset must be served");
  assert.match(jsResponse.headers.get("content-type") || "", /(javascript|ecmascript)/i);
  assert.ok((await jsResponse.arrayBuffer()).byteLength > 100, "JavaScript bundle must not be empty");

  const cssResponse = await fetch(new URL(cssPath, baseUrl));
  assert.equal(cssResponse.status, 200, "generated CSS asset must be served");
  assert.match(cssResponse.headers.get("content-type") || "", /text\/css/i);
  assert.ok((await cssResponse.text()).length > 100, "CSS bundle must not be empty");

  const spaRouteResponse = await fetch(`${baseUrl}/training`);
  assert.equal(spaRouteResponse.status, 200, "client-side routes must fall back to index.html");
  assert.match(spaRouteResponse.headers.get("content-type") || "", /text\/html/i);

  const healthResponse = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthResponse.status, 200, "registered API routes must run before the SPA fallback");
  const health = await healthResponse.json();
  assert.equal(health.ok, true);

  const missingApiResponse = await fetch(`${baseUrl}/api/not-a-real-endpoint`);
  assert.equal(missingApiResponse.status, 404, "unknown API requests must not receive index.html");
  const missingApi = await missingApiResponse.json();
  assert.match(missingApi.error || "", /API route not found/i);

  console.log("Vercel Express runtime smoke test passed: root, JS/CSS assets, SPA route and API routing.");
} finally {
  child.kill("SIGTERM");
}
