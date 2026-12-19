// Optional: node tests/browser-banks.mjs (uses an existing Playwright installation).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const web = new URL("../web/", import.meta.url);
const types = { html: "text/html", js: "text/javascript", css: "text/css", png: "image/png", json: "application/json" };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");
let fixture = false;
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
  if (!/^(?:[\w.-]+\/)*[\w.-]+$/.test(path) || path.split("/").some(part => part === "..")) return res.writeHead(400).end();
  if (fixture && path === "data/index.js") return res.writeHead(200, { "Content-Type": "text/javascript" })
    .end('window.BANK_FILES = ["visuals.js"];');
  if (fixture && path === "data/img/fixture.png") return res.writeHead(200, { "Content-Type": "image/png" }).end(png);
  if (fixture && path === "data/visuals.js") {
    const table = "<table><tr><td>표 자료</td></tr></table>";
    const image = '<img src="img/fixture.png" alt="보기 그림">';
    const variants = [{ visual: table }, { image: "img/fixture.png" },
      { choiceVisuals: [image, "", "", ""] }, { explanationVisual: table }];
    const bank = { id: "visuals", title: "합성 시각 자료", source: "ai", verified: true, questions: variants.map((variant, i) => ({
      ...variant, n: i+1, subject: 1, topic: "xl-basic", text: "합성 문항 " + (i+1),
      choices: ["하나" + i, "둘" + i, "셋" + i, "넷" + i], answer: 0, explanation: "합성 해설"
    })) };
    return res.writeHead(200, { "Content-Type": "text/javascript" }).end("addBank(" + JSON.stringify(bank) + ");");
  }
  try {
    const file = path === "app.js" && process.env.CBT_TEST_APP ? process.env.CBT_TEST_APP : fileURLToPath(new URL(path, web));
    const content = await readFile(file);
    res.writeHead(200, { "Content-Type": types[path.split(".").pop()] || "application/octet-stream", "Cache-Control": "no-store" }).end(content);
  } catch {
    res.writeHead(404).end();
  }
});
const browser = await chromium.launch(process.env.CHROMIUM_BIN
  ? { executablePath: process.env.CHROMIUM_BIN, args: ["--no-sandbox", "--disable-dev-shm-usage"] }
  : {});
const stored = p => p.evaluate(() => JSON.parse(localStorage.getItem("com1.v1")).current);
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  const offline = await browser.newContext({ offline: true });
  const coldOffline = await offline.newPage();
  await assert.rejects(() => coldOffline.goto(url));
  await offline.close();
  const ids = ["ai-01", "ai-02", "ai-03", "ai-04", "ai-05", "ai-06", "ai-07", "ai-xl-01", "ai-xl-02", "ai-xl-03"];
  const failures = [];
  for (const id of ids) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    let page = await context.newPage();
    await page.goto(url);
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0);
    await page.locator("#round").selectOption(id);
    await page.locator('input[name="mode"][value="exam"]').check();
    await page.getByRole("button", { name: "풀이 시작" }).click();
    assert.match((await stored(page)).ids[0], new RegExp("^" + id + "-"));
    await page.keyboard.press("2");
    assert.equal((await stored(page)).answers[0], 1);
    await page.keyboard.press("Enter");
    if ((await stored(page)).idx !== 1) {
      failures.push(id);
      await page.locator('[data-action="next"]').click();
    }
    const before = await stored(page);
    const title = await page.locator("h1.question").textContent();
    assert.equal(before.idx, 1);
    assert.equal(before.answers[0], 1);
    await page.close();
    page = await context.newPage();
    await page.goto(url);
    await page.getByRole("button", { name: "이어서 풀기" }).focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("h1.question").textContent(), title);
    assert.equal((await stored(page)).answers[0], 1);
    await page.locator('[data-action="prev"]').focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.locator('[data-index="1"][data-action="choice"]').getAttribute("aria-pressed"), "true");
    await page.locator('[data-index="2"][data-action="choice"]').focus();
    await page.keyboard.press("Enter");
    assert.equal((await stored(page)).idx, 0, "ordinary Enter on a focused choice still chooses instead of advancing");
    assert.equal((await stored(page)).answers[0], 2);
    await context.close();
  }
  console.log("PASS: 10 bank cold starts, no service worker, stored answer trails after close/reopen");
  console.log("Keyboard digit→Enter failures:", failures.join(", ") || "none");

  fixture = true;
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url);
  await page.locator("#round").selectOption("visuals");
  await page.getByRole("button", { name: "풀이 시작" }).click();
  for (let n = 1; n <= 4; n++) {
    if (n === 4) assert.equal(await page.getByRole("button", { name: "표·그림 확대" }).count(), 0);
    await page.keyboard.press("1");
    const zoom = page.getByRole("button", { name: "표·그림 확대" });
    await zoom.focus();
    await page.keyboard.press("Enter");
    const viewer = page.locator("#figure-viewer");
    assert.equal(await viewer.evaluate(dialog => dialog.open), true);
    if (n === 2 || n === 3) {
      await viewer.locator("img").evaluate(img => img.decode());
      assert.ok(await viewer.locator("img").evaluate(img => img.naturalWidth > 0));
    } else {
      assert.equal(await viewer.locator("table").count(), 1);
    }
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(":focus").textContent(), "표·그림 확대");
    await page.locator('[data-action="next"]').focus();
    await page.keyboard.press("Enter");
  }
  assert.equal(await page.locator("h1").textContent(), "채점 결과");
  console.log("PASS: synthetic stem table, separate image, choice image, explanation table and result via keyboard");
  assert.deepEqual(failures, [], "digit then Enter must advance exam without an extra Tab");
} finally {
  await browser.close();
  server.close();
}
