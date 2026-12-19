// Optional browser regression: node tests/browser-resume.mjs
// Install Playwright in a separate test environment. PLAYWRIGHT_MODULE,
// CHROMIUM_BIN and CBT_TEST_APP can point at alternate test installations/sources.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const web = new URL("../web/", import.meta.url);
let blocked = false;
let keyboardFixture = false;
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
  if (!/^(?:[\w.-]+\/)*[\w.-]+$/.test(path) || path.split("/").some(part => part === "..")) {
    return res.writeHead(400).end();
  }
  if (blocked && /^data\/ai/.test(path)) return res.writeHead(503).end();
  if (keyboardFixture && path === "data/index.js") {
    return res.writeHead(200, { "Content-Type": "text/javascript" }).end('window.BANK_FILES = ["keyboard-fixture.js"];');
  }
  if (keyboardFixture && path === "data/keyboard-fixture.js") {
    const bank = { id: "keyboard-fixture", title: "키보드 회귀 테스트", source: "ai", verified: true, questions: [
      { n: 1, subject: 1, topic: "xl-basic", text: "표가 있는 연습 문제", choices: ["하나", "둘", "셋", "넷"],
        answer: 0, explanation: "첫 번째 보기입니다.", visual: "<table><tr><td>자료</td></tr></table>" }
    ] };
    return res.writeHead(200, { "Content-Type": "text/javascript" }).end("addBank(" + JSON.stringify(bank) + ");");
  }
  const mime = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "text/html";
  try {
    const override = path === "app.js" ? process.env.CBT_TEST_APP
      : path === "core.js" ? process.env.CBT_TEST_CORE : undefined;
    const asset = override || fileURLToPath(new URL(path, web));
    const bytes = await readFile(asset);
    res.writeHead(200, { "Content-Type": mime, "Cache-Control": "no-store" }).end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});
const storage = page => page.evaluate(() => JSON.parse(localStorage.getItem("com1.v1")));
const browser = await chromium.launch(process.env.CHROMIUM_BIN
  ? { executablePath: process.env.CHROMIUM_BIN, args: ["--no-sandbox", "--disable-dev-shm-usage"] }
  : {});
try {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  let page = await context.newPage();
  await page.goto(url);
  await page.locator("#round").selectOption("ai-01");
  await page.getByRole("button", { name: "풀이 시작" }).click();
  await page.locator('[data-action="choice"]').first().click();
  assert.ok(await page.locator("#feedback").innerText());
  await page.locator('[data-action="next"]').click();
  const title = await page.locator("h1.question").textContent();
  const current = (await storage(page)).current;
  assert.equal(current.idx, 1);
  await page.close();

  blocked = true;
  page = await context.newPage();
  await page.goto(url);
  await page.locator("h1").waitFor();
  assert.deepEqual((await storage(page)).current, current, "failed bank loads must not mutate saved answers");
  await page.getByText("기존 진행은 보관 중입니다.", { exact: false }).waitFor();
  blocked = false;
  await page.getByRole("button", { name: "다시 불러오기" }).click();
  await page.getByRole("button", { name: "이어서 풀기" }).click();
  assert.equal(await page.locator("h1.question").textContent(), title);
  console.log("PASS: tab close, bank outage and recovery preserve answer and question");
  await context.close();

  const exam = await browser.newContext();
  page = await exam.newPage();
  await page.clock.install();
  await page.goto(url);
  await page.evaluate(() => {
    localStorage.setItem("com1.v1", JSON.stringify({ version: 1, q: {}, sessions: [],
      current: { mode: "exam", ids: ["ai-01-1"], answers: [null], idx: 0, secondsLeft: 8, startedAt: 0 } }));
  });
  await page.reload();
  await page.getByRole("button", { name: "이어서 풀기" }).click();
  assert.equal(await page.locator("#timer").textContent(), "00:08");
  await page.clock.fastForward(3200);
  assert.equal(await page.locator("#timer").textContent(), "00:05", "delayed foreground tick must account for elapsed time");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(20000);
  assert.equal(await page.locator("#timer").textContent(), "00:05");

  await page.close();
  page = await exam.newPage();
  await page.clock.install();
  await page.goto(url);
  await page.getByRole("button", { name: "이어서 풀기" }).click();
  assert.equal(await page.locator("#timer").textContent(), "00:05", "closed tab must preserve remaining time");
  await page.clock.fastForward(5200);
  assert.equal(await page.locator("h1").textContent(), "채점 결과");
  const record = await storage(page);
  assert.equal(record.current, null);
  assert.equal(record.sessions.length, 1);
  console.log("PASS: foreground delay, background pause, tab reopen and score once");
  await exam.close();

  const shared = await browser.newContext();
  const olderTab = await shared.newPage();
  // Pin the old clock while tab two explicitly replaces the attempt. Slow
  // catalog loading must not create a genuine, different save conflict first.
  await olderTab.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await olderTab.clock.pauseAt(new Date("2026-01-01T00:00:01Z"));
  await olderTab.goto(url);
  await olderTab.locator("#round").selectOption("ai-01");
  await olderTab.locator('input[name="mode"][value="exam"]').check();
  await olderTab.getByRole("button", { name: "풀이 시작" }).click();
  const newerTab = await shared.newPage();
  await newerTab.goto(url);
  await newerTab.locator("#round").selectOption("ai-02");
  newerTab.once("dialog", dialog => dialog.accept());
  await newerTab.getByRole("button", { name: "풀이 시작" }).click();
  const newest = (await storage(newerTab)).current;
  assert.equal(newest.ids[0], "ai-02-1");

  await olderTab.clock.fastForward(15000);
  await olderTab.locator('[data-action="choice"]').first().click();
  const noticeWasVisible = await olderTab.getByRole("button", { name: "다시 열기" }).isVisible();
  await olderTab.close();
  assert.deepEqual((await storage(newerTab)).current, newest,
    "old tab's timer/answer/close must not overwrite the newer attempt");
  assert.equal(noticeWasVisible, true);
  await newerTab.reload();
  await newerTab.getByRole("button", { name: "이어서 풀기" }).click();
  assert.equal((await storage(newerTab)).current.ids[0], "ai-02-1");
  console.log("PASS: older timer, answer and tab close cannot overwrite newer deliberate replacement");
  await shared.close();

  keyboardFixture = true;
  const keyboard = await browser.newContext();
  page = await keyboard.newPage();
  await page.clock.install();
  await page.goto(url);
  await page.evaluate(() => localStorage.setItem("com1.v1", JSON.stringify({ version: 1, q: {}, sessions: [],
    current: { mode: "exam", ids: ["keyboard-fixture-1"], answers: [null], idx: 0, secondsLeft: 20, startedAt: 0 } })));
  await page.reload();
  await page.getByRole("button", { name: "이어서 풀기" }).focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(":focus").textContent(), "표가 있는 연습 문제");
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(":focus").textContent(), "표·그림 확대");
  await page.keyboard.press("Enter");
  const viewer = page.locator("#figure-viewer");
  assert.equal(await viewer.evaluate(dialog => dialog.open), true);
  assert.equal(await page.locator(":focus").textContent(), "닫기");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.locator(":focus").getAttribute("aria-label"), "확대");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#figure-scale").textContent(), "150%");
  await page.keyboard.press("1");
  assert.equal((await storage(page)).current.answers[0], null, "exam answer shortcuts must be inactive in modal");
  await page.keyboard.press("Escape");
  assert.equal(await viewer.evaluate(dialog => dialog.open), false);
  assert.equal(await page.locator(":focus").textContent(), "표·그림 확대");
  await page.keyboard.press("1");
  assert.equal((await storage(page)).current.answers[0], 0);
  // Restore the zoom trigger using keyboard navigation from the selected choice.
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.locator(":focus").textContent(), "표·그림 확대");
  await page.keyboard.press("Enter");
  await page.clock.fastForward(21000);
  assert.equal((await storage(page)).sessions.length, 1);
  assert.equal(await viewer.evaluate(dialog => dialog.open), false, "elapsed exam must close stale question viewer");
  assert.equal(await page.locator(":focus").textContent(), "채점 결과");
  for (let i = 0; i < 4 && await page.locator(":focus").getAttribute("id") !== "wrong-only"; i++) {
    await page.keyboard.press("Tab");
  }
  assert.equal(await page.locator(":focus").getAttribute("id"), "wrong-only");
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(":focus").evaluate(el => el.tagName), "SUMMARY");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(":focus").textContent(), "표·그림 확대");
  await page.keyboard.press("Enter");
  assert.equal(await viewer.evaluate(dialog => dialog.open), true);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(":focus").textContent(), "표·그림 확대");
  console.log("PASS: keyboard zoom, Esc focus restore, choice shortcut, expiry focus and review zoom");
} finally {
  await browser.close();
  server.close();
}
