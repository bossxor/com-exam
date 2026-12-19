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
    const override = path === "style.css" ? process.env.CBT_TEST_STYLE : undefined;
    const file = override || fileURLToPath(new URL(path, web));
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
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const fits = async (p, container, child) => p.evaluate(([container, child]) => {
    const box = document.querySelector(container), control = document.querySelector(child);
    const frame = box.getBoundingClientRect(), items = Array.from(control.children);
    return box.scrollWidth <= box.clientWidth + 1 && items.every(el => {
      const rect = el.getBoundingClientRect();
      return rect.left >= frame.left - 1 && rect.right <= frame.right + 1;
    });
  }, [container, child]);
  const largeText = () => page.addStyleTag({content:":root { font-size:200% !important }"});
  await page.goto(url);
  await largeText();
  await page.getByRole("button",{name:"풀이 시작"}).waitFor();
  const setupFits = await fits(page, "main", ".start-line");
  await page.locator('input[name="mode"][value="exam"]').check();
  await page.getByRole("button",{name:"풀이 시작"}).click();
  await page.keyboard.press("1");
  await page.keyboard.press("Enter");
  assert.equal(await fits(page, "main", ".exam-line"), true, "exam metadata and timer fit");
  page.once('dialog',d=>d.accept());
  await page.getByRole("button",{name:"제출"}).click();
  assert.equal(await fits(page, "main", ".score-line"), true, "results fit");
  await context.close();

  fixture=true;
  const visualContext=await browser.newContext({ viewport: {width:320,height:568}, reducedMotion:"reduce" });
  const visual=await visualContext.newPage();
  await visual.goto(url);
  await visual.addStyleTag({content:":root { font-size:200% !important }"});
  await visual.locator("#round").selectOption("visuals");
  await visual.getByRole("button",{name:"풀이 시작"}).click();
  await visual.getByRole("button",{name:"표·그림 확대"}).click();
  const viewerFits = await fits(visual, "#figure-viewer", ".viewer-controls");
  await visual.keyboard.press("Shift+Tab");
  assert.equal(await visual.locator(":focus").getAttribute("aria-label"), "확대");
  await visual.keyboard.press("Enter");
  assert.equal(await visual.locator("#figure-scale").textContent(), "150%");
  await visual.keyboard.press("Escape");
  assert.equal(await visual.locator(":focus").textContent(), "표·그림 확대");
  assert.deepEqual({ setupFits, viewerFits }, { setupFits:true, viewerFits:true },
    "320px at 200% text: setup submit and figure controls stay inside their containers");
  console.log("PASS 320px at 200% text, reduced motion: setup/figure controls fit, exam/results fit, zoom keyboard works");
} finally {
  await browser.close();
  server.close();
}
