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
    const override = path === "app.js" ? process.env.CBT_TEST_APP : path === "core.js" ? process.env.CBT_TEST_CORE : undefined;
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
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const url="http://127.0.0.1:"+server.address().port;
  const context=await browser.newContext({viewport:{width:320,height:568},reducedMotion:"reduce"});
  const p=await context.newPage();
  await p.goto(url);
  await p.getByRole("button",{name:"풀이 시작"}).waitFor();
  const history=[{at:11,mode:"study",bankIds:["ai-01"],scores:[100,null,null],counts:[1,0,0],passed:null}];
  const stats={"ai-01-1":{tries:1,wrong:1,streak:0,star:true}};
  const raw=JSON.stringify({version:1,q:stats,sessions:history,current:{mode:"exam",idx:0}});
  const errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  await p.evaluate(v=>localStorage.setItem("com1.v1",v),raw);
  await p.close();
  const page=await context.newPage();
  page.on("pageerror",e=>errors.push(e.message));
  await page.goto(url);
  const start=page.getByRole("button",{name:"풀이 시작"});
  const snapshot=()=>page.evaluate(()=>localStorage.getItem("com1.v1"));
  try { await start.waitFor({timeout:2500}); }
  catch { assert.fail("Quiz setup must be usable after malformed progress: " + errors.join(" ")); }
  assert.deepEqual(errors,[]);
  await page.getByText("저장된 풀이 진행을 열 수 없습니다.",{exact:false}).waitFor();
  assert.equal(await page.getByRole("button",{name:"이어서 풀기"}).count(),0);
  assert.equal(await snapshot(),raw,"loading must preserve original bytes");
  await page.locator("#round").selectOption("ai-02");
  page.once("dialog",d=>d.dismiss());
  await start.click();
  assert.equal(await snapshot(),raw,"cancel must preserve original bytes");
  page.once("dialog",d=>d.accept());
  await start.click();
  await page.locator("h1.question").waitFor();
  const record=JSON.parse(await snapshot());
  assert.deepEqual(record.q,stats);
  assert.deepEqual(record.sessions,history);
  assert.match(record.current.ids[0],/^ai-02-/);
  for (const prior of ['{"version":1,"q":', JSON.stringify({version:2,q:stats,sessions:history})]) {
    await page.evaluate(v=>localStorage.setItem("com1.v1",v),prior);
    await page.reload();
    await page.getByRole("button",{name:"풀이 시작"}).click();
    await page.locator("h1.question").waitFor();
    await page.locator('[data-action="choice"]').first().click();
    assert.equal(await snapshot(),prior,"unreadable or newer-format records must survive temporary practice");
    assert.match(await page.locator("#storage-status").innerText(),/임시/);
  }
  console.log("PASS malformed saved session keeps raw data until explicit replacement, preserves history/statistics, and permits first usable question");
} finally {
  await browser.close();
  server.close();
}
