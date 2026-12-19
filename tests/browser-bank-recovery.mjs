// Run from any directory with Chromium and Playwright available.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const files = new URL("../web/", import.meta.url);
const types = { js: "text/javascript", css: "text/css", html: "text/html" };
let fail = new Set();
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
  if (!/^(?:[\w.-]+\/)*[\w.-]+$/.test(path) || path.split("/").includes(".."))
    return res.writeHead(400).end();
  if (fail.has(path) || (fail.has("*") && /^data\/ai/.test(path))) return res.writeHead(503).end();
  try {
    const content = await readFile(new URL(path, files));
    return res.writeHead(200, { "Content-Type": types[path.split(".").at(-1)] ?? "application/octet-stream", "Cache-Control": "no-store" }).end(content);
  } catch {
    return res.writeHead(404).end();
  }
});
const browser = await chromium.launch(process.env.CHROMIUM_BIN ? {
  executablePath: process.env.CHROMIUM_BIN, args: ["--no-sandbox", "--disable-dev-shm-usage"]
} : {});
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  for (const width of [320, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 780 } });
    const retry = page.getByRole("button", { name: "다시 불러오기" });
    const hasBank = id => page.locator(`#round option[value="${id}"]`).count();
    const saved = () => page.evaluate(() => localStorage.getItem("com1.v1"));
    fail = new Set(["data/ai-02.js"]);
    await page.goto(url);
    await page.locator("#round").waitFor();
    assert.equal(await hasBank("ai-01"), 1);
    assert.equal(await hasBank("ai-02"), 0);
    assert.equal(await retry.count(), 1, "partial bank outage must be visible and recoverable");
    assert.match(await page.getByRole("status").filter({ hasText: "문제집" }).innerText(), /일부 문제집/);
    assert.equal(await page.getByRole("button", { name: "풀이 시작" }).isEnabled(), true);
    assert.equal(await saved(), null);
    fail.clear();
    await retry.click();
    await page.locator("#round").waitFor();
    assert.equal(await hasBank("ai-02"), 1);
    assert.equal(await retry.count(), 0);
    await page.locator("#round").selectOption("ai-02");
    await page.getByRole("button", { name: "풀이 시작" }).click();
    await page.keyboard.press("1");
    const before = await saved();
    assert.notEqual(before, null);

    fail = new Set(["data/ai-02.js"]);
    await page.reload();
    await page.locator("#round").waitFor();
    assert.equal(await retry.count(), 1, "missing resume bank must show only one retry");
    assert.match(await page.getByRole("status").filter({ hasText: "기존 진행" }).innerText(), /기존 진행은 보관/);
    assert.equal(await saved(), before);
    fail.clear();
    await retry.click();
    await page.getByRole("button", { name: "이어서 풀기" }).waitFor();
    assert.equal(await saved(), before);
    await page.close();
    console.log(`PASS: partial outage and ongoing attempt recovery at ${width}px`);
  }
  const page = await browser.newPage({ viewport: { width: 320, height: 680 } });
  fail = new Set(["*"]);
  await page.goto(url);
  await page.getByRole("heading", { name: "연습 시작" }).waitFor();
  const retry = page.getByRole("button", { name: "다시 불러오기" });
  assert.equal(await retry.count(), 1, "all failed banks need an explicit retry");
  assert.equal(await page.getByRole("button", { name: "풀이 시작" }).count(), 0);
  fail = new Set(["data/index.js"]);
  await retry.click();
  await page.getByRole("heading", { name: "연습 시작" }).waitFor();
  assert.equal(await retry.count(), 1, "missing catalog must be recoverable too");
  fail.clear();
  await retry.click();
  await page.getByRole("button", { name: "풀이 시작" }).waitFor();
  assert.equal(await retry.count(), 0);
  console.log("PASS: full bank outage and missing catalog recover from the app");
} finally {
  await browser.close();
  server.close();
}
