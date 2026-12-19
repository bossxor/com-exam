// Synthetic bank; no external downloads, exam text, real scores, login or persisted user profile.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const web = new URL('../web/', import.meta.url)
const types = {html:'text/html',js:'text/javascript',css:'text/css',png:'image/png',json:'application/json'}
const table = '<table><tr><th>합성 자료 제목</th><th>값</th></tr>' +
  Array.from({length:28},(_,i)=>'<tr><td>가나다라마바사 합성 표 자료 '+(i+1)+'</td><td>'+i+'</td></tr>').join('')+'</table>'
const bank = {id:'cold-review',title:'합성 첫 연습',source:'ai',verified:true,questions:[0,1,2,3].map((i)=>({
  n:i+1,subject:1,topic:'xl-basic',text:'합성 '+(i+1)+'번 문항',
  choices:['첫 번째 보기 '+i,'두 번째 보기 '+i,'세 번째 보기 '+i,'네 번째 보기 '+i],answer:0,
  explanation:'합성 해설 '+i,...(i===0?{visual:table}:{}),
}))}
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname.slice(1)||'index.html'
  if(!/^(?:[\w.-]+\/)*[\w.-]+$/.test(path)||path.split('/').includes('..'))return res.writeHead(400).end()
  if(path==='data/index.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end('window.BANK_FILES=["cold-review.js"];')
  if(path==='data/cold-review.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end('addBank('+JSON.stringify(bank)+');')
  try {const bytes=await readFile(fileURLToPath(new URL(path,web)))
    res.writeHead(200,{'Content-Type':types[path.split('.').pop()]||'application/octet-stream','Cache-Control':'no-store'}).end(bytes)
  } catch {res.writeHead(404).end()}
})
const browser=await chromium.launch(process.env.CHROMIUM_BIN
  ? {executablePath:process.env.CHROMIUM_BIN,args:['--no-sandbox','--disable-dev-shm-usage']}
  : {})
const red=[]
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const url='http://127.0.0.1:'+server.address().port+'/'
  for(const [width,height,deviceScaleFactor] of [[320,660,1],[160,410,2],[1440,900,1]]) {
    const context=await browser.newContext({viewport:{width,height},deviceScaleFactor})
    await context.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort())
    const page=await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('dialog',prompt=>prompt.accept())
    let releaseBank;
    const heldBank = new Promise(resolve => { releaseBank = resolve });
    await page.route('**/data/cold-review.js', async route => {
      await heldBank;
      await route.continue();
    });
    await page.goto(url, {waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>typeof window.appBack==='function');
    const beforeBack = await page.evaluate(()=>localStorage.getItem('com1.v1'));
    assert.equal(await page.evaluate(()=>window.appBack()),false,'Android Back may exit while loading');
    assert.equal(await page.evaluate(()=>localStorage.getItem('com1.v1')),beforeBack,'loading Back must not alter stored progress');
    assert.equal(await page.getByRole('status').getByText('문제집을 불러오는 중입니다.').count(),1,'Back must not replace loading with empty home');
    releaseBank();
    await page.getByRole('heading',{name:'연습 시작'}).waitFor()
    assert.equal(await page.getByRole('heading',{name:'연습 시작'}).evaluate(el=>document.activeElement===el),true,'first ready screen owns focus after loading');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    await page.locator('#round').selectOption('cold-review')
    await page.getByRole('radio',{name:/실전처럼 풀기/}).check()
    await page.getByRole('button',{name:'풀이 시작'}).press('Enter')
    await page.getByRole('heading',{name:'합성 1번 문항'}).waitFor()

    const zoom=page.getByRole('button',{name:'표·그림 확대'})
    await zoom.press('Enter')
    const dialog=page.getByRole('dialog',{name:'표·그림 확대'})
    await dialog.waitFor()
    assert(await dialog.getByRole('button',{name:'닫기'}).evaluate(el=>document.activeElement===el))
    const before = await dialog.locator('.figure-stage').evaluate(el=>[el.clientWidth,parseInt(el.firstElementChild.style.width,10)])
    assert.deepEqual(before,[before[0],before[0]])
    // Simulate changing application width/zoom while the figure is already open.
    const nextWidth = width === 1440 ? 160 : 390
    await page.setViewportSize({width:nextWidth,height})
    await page.waitForTimeout(80)
    const resized = await dialog.locator('.figure-stage').evaluate(el=>[el.clientWidth,parseInt(el.firstElementChild.style.width,10)])
    if(resized[0]!==resized[1])red.push('figure width stale at '+width+'→'+nextWidth+': '+resized.join('/'))
    await dialog.getByRole('button',{name:'확대',exact:true}).press('Enter')
    assert.equal(await dialog.locator('#figure-scale').innerText(),'150%')
    await dialog.locator('.figure-stage').focus()
    await page.keyboard.press('PageDown')
    await page.waitForFunction(()=>document.querySelector('.figure-stage').scrollTop>0)
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    assert(await zoom.evaluate(el=>document.activeElement===el))
    await page.setViewportSize({width,height})

    // Existing loaded app can continue without a connection; reconnect and reload
    // to verify local resume. This is not an offline cold-start claim.
    await context.setOffline(true)
    await page.getByRole('heading',{name:'합성 1번 문항'}).focus()
    await page.keyboard.press('1')
    await page.keyboard.press('Enter')
    await page.getByRole('heading',{name:'합성 2번 문항'}).waitFor()
    await page.keyboard.press('2')
    await page.keyboard.press('Enter')
    await page.getByRole('heading',{name:'합성 3번 문항'}).waitFor()
    await context.setOffline(false)
    await page.reload()
    await page.getByRole('button',{name:'이어서 풀기'}).press('Enter')
    await page.getByRole('heading',{name:'합성 3번 문항'}).waitFor()
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('com1.v1')).current.answers),[0,1,null,null])
    await page.getByRole('button',{name:'제출'}).press('Enter')
    await page.getByRole('heading',{name:'채점 결과'}).waitFor()
    const summary=await page.locator('main').innerText()
    if(!summary.includes('오답 1개 · 미응답 2개'))red.push('report groups skipped items into incorrect at '+width+': '+summary.match(/이번에 틀린 문제[^\n]*/)?.[0])
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,'report should not overflow at this text scale')
    const retry=page.getByRole('button',{name:'미응답만 다시 풀기',exact:true})
    if(await page.getByRole('checkbox',{name:'오답·미응답만 보기'}).count()) {
      await page.getByRole('checkbox',{name:'오답·미응답만 보기'}).check()
      assert.equal(await page.locator('details > summary').count(),3,'review subset includes wrong and skipped, not correct')
    }
    if(await retry.count()) {
      await retry.press('Enter')
      await page.getByRole('heading',{name:'합성 3번 문항'}).waitFor()
      assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('com1.v1')).current.ids),['cold-review-3','cold-review-4'])
    } else red.push('no direct unanswered-only retry at '+width)
    console.log('Cold/resume/keyboard/long figure fixture complete, CSS width',width)
    await context.close()
  }
  assert.deepEqual(red,[],'ordinary review and viewer must keep their scope')
} finally {
  await browser.close()
  server.close()
}
