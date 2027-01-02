import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {navigationURL, settings, addLinks} from '../extension/crawl-policy.js';
import {zip, crc32} from '../extension/zip.js';

const root = fileURLToPath(new URL('../', import.meta.url));
test('crawler scope, action exclusion, deduplication and budgets', () => {
  const base = 'https://example.com/';
  for (const path of ['https://elsewhere.test/','/logout','/delete/12','/cart/checkout','/a?act=delete','/a?token=secret','/a.pdf','javascript:alert(1)','https://name:pass@example.com/a']) assert.ok(!navigationURL(path, base, new URL(base).origin).url, path);
  assert.equal(navigationURL('/about?utm_source=ad#top', base, new URL(base).origin).url, base+'about');
  assert.equal(navigationURL('/#/section?page=2', base, new URL(base).origin).url, base+'#/section?page=2');
  assert.ok(!navigationURL('/#/delete/1', base, new URL(base).origin).url);
  assert.ok(!navigationURL('/%64elete/1', base, new URL(base).origin).url);
  const job = {origin:new URL(base).origin, visited:[base], queue:[], skipped:{}};
  addLinks(job, ['/a', '/a#x', '/a?utm_source=x', '/a?page=2', '/logout'], base);
  assert.deepEqual(job.queue, [base+'a', base+'a?page=2']);
  assert.equal(job.skipped.action, 1);
  assert.equal(settings({maxPages:1e9, shots:-3}).maxPages, 500);
  assert.equal(settings({maxPages:1e9, shots:-3}).shots, 1);
});
test('ZIP uses valid headers and CRC and rejects traversal', async () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const data = new Uint8Array(await zip([{name:'index.html',data:'Привет'},{name:'pages/0001.json',data:'{}'}]).arrayBuffer());
  assert.equal(new DataView(data.buffer).getUint32(0, true), 0x04034b50);
  assert.equal(new DataView(data.buffer).getUint32(data.length-22, true), 0x06054b50);
  assert.throws(() => zip([{name:'../bad',data:'x'}]));
});

test('real Chrome extension crawls, screenshots, pauses, resumes and exports', {timeout:180000}, async () => {
  const hits = [], output = join(root, 'reports', 'auto-crawl');
  await mkdir(output, {recursive:true});
  const server = createServer((req,res) => {
    const path = new URL(req.url, 'http://localhost').pathname; hits.push(path);
    res.setHeader('Content-Type','text/html;charset=utf-8');
    if (path === '/favicon.ico') { res.writeHead(404).end(); return; }
    res.end(`<!doctype html><meta charset="utf-8"><title>UI ${path}</title><style>body{font:24px system-ui;background:#f0f7ed;margin:30px}a{display:block;padding:10px}main{height:${path === '/' ? 1400 : 500}px}input{padding:15px}</style><main><h1>Страница ${path}</h1><a href="/about">О нас</a><a href="/about?utm_source=dup#top">Дубликат</a><a href="/faq">Вопросы</a><a href="/logout">Выйти</a><a href="/a?act=delete">Удалить</a><a href="/file.pdf">Файл</a><a href="https://example.com/">Другой сайт</a><button onclick="fetch('/mutate')">Оплатить</button><form action="/mutate" method="post"><input value="SECRET_INPUT"><button>Отправить</button></form><div id="lazy"></div></main><script>if(location.pathname==='/')addEventListener('scroll',()=>{if(scrollY>100)document.querySelector('#lazy').innerHTML='<a href="/late">Поздняя ссылка</a>';});</script>`);
  });
  await new Promise(r => server.listen(0,'127.0.0.1',r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const profile = await mkdtemp(join(output, 'profile-'));
  let context;
  const completedDownloads = [], downloadErrors = [];
  try {
    // Extensions.triggerAction is newer than the Chromium bundled with Playwright 1.58.
    // Use current stable Chrome for the real activeTab / action-button workflow.
    const executablePath = process.env.CHROME_PATH || process.env.BROWSER_PATH;
    context = await chromium.launchPersistentContext(profile, {executablePath, channel:executablePath ? undefined : 'chrome', headless:true, ignoreDefaultArgs:['--disable-extensions'], args:['--enable-unsafe-extension-debugging'], viewport:{width:1000,height:700}, acceptDownloads:true});
    context.on('page', p => p.on('download', async d => {
      try { await d.saveAs(join(output,'site.zip')); completedDownloads.push(d.suggestedFilename()); }
      catch(e) { downloadErrors.push(e.message); }
    }));
    const page = await context.newPage(), cdp = await context.browser().newBrowserCDPSession();
    const extension = await cdp.send('Extensions.loadUnpacked',{path:join(root,'extension')});
    await page.goto(origin); await page.bringToFront();
    const {targetInfos} = await cdp.send('Target.getTargets',{filter:[{type:'tab'}]});
    await cdp.send('Extensions.triggerAction',{id:extension.id,targetId:targetInfos.find(t=>t.url===page.url()).targetId});
    let worker = context.serviceWorkers().find(w=>w.url().includes(extension.id));
    if (!worker) worker = await context.waitForEvent('serviceworker');
    let popup = context.pages().find(p=>p.url().startsWith(`chrome-extension://${extension.id}/popup.html`));
    if (!popup) { popup = await context.newPage(); await popup.goto(`chrome-extension://${extension.id}/popup.html`); await page.bringToFront(); await popup.reload(); }
    await popup.locator('#max-pages').fill('10'); await popup.locator('#max-shots').fill('3');
    await popup.locator('#crawl-start').click();
    const readStore = (store, all) => worker.evaluate(({store,all}) => new Promise((resolve,reject) => {
      const request = indexedDB.open('mango-ui-crawl',1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { const db = request.result, tx = db.transaction(store), r = all ? tx.objectStore(store).getAll() : tx.objectStore(store).get('current'); r.onsuccess = () => resolve(r.result); tx.oncomplete = () => db.close(); };
    }), {store,all});
    const state = () => readStore('state',false);
    async function until(predicate, timeout=65000) {
      const start = Date.now(); let j;
      while (Date.now()-start<timeout) { j = await state(); if(predicate(j))return j; await new Promise(r=>setTimeout(r,300)); }
      throw new Error('State timeout: '+JSON.stringify(j));
    }
    await until(j => j?.status === 'running' || j?.status === 'paused');
    // The extension must close its action popup without a manual click.
    for (let i = 0; i < 50 && !popup.isClosed(); i++) await new Promise(r => setTimeout(r, 100));
    assert.ok(popup.isClosed(), 'Starting a crawl closes the action popup');
    await page.bringToFront();
    // Some headless Chrome builds leave the browser window unfocused
    // after closing a popup. In that case verify the safety pause first,
    // then use the same visible Resume action as a user would.
    const openPanel = async () => {
      const panel = await context.newPage();
      await panel.goto(`chrome-extension://${extension.id}/crawl.html`);
      await panel.locator('#resume').waitFor({state:'visible'});
      return panel;
    };
    const progress = j => j.count >= 1 || j.status === 'paused';
    let first = await until(progress);
    if (first.status === 'paused') {
      assert.match(first.reason, /^Окно сайта не активно/);
      assert.equal(first.count, 0);
      assert.equal((await readStore('pages', true)).length, 0);
      const startPanel = await openPanel();
      await startPanel.locator('#resume').click();
      await until(j => j.status === 'running' || j.count >= 1, 10000);
      first = await until(progress);
    }
    assert.equal(first.status, 'running', first.reason);
    // Interrupt via a second visible tab. Completed records must survive.
    const other = await context.newPage(); await other.goto('about:blank'); await other.bringToFront();
    const paused = await until(j => j.status === 'paused');
    assert.ok(paused.count >= 1);
    const panel = await openPanel();
    assert.ok(Number(await panel.locator('#count').textContent()) >= 1);
    await panel.locator('#resume').click();
    const complete = await until(j => j.status === 'done', 90000);
    assert.equal(complete.errors, 0); assert.equal(complete.count, 4);
    assert.equal(complete.queue.length, 0);
    const records = await readStore('pages',true);
    assert.equal(records.length, 4);
    assert.ok(records.every(r => r.screenshots.length >= 1 && r.screenshots.every(s => s.png.startsWith('data:image/png;base64,'))));
    assert.ok(!JSON.stringify(records).includes('SECRET_INPUT'));
    assert.ok(!hits.includes('/logout') && !hits.includes('/mutate') && !hits.includes('/file.pdf') && !hits.includes('/a'));
    const report = context.pages().find(p=>p.url().includes('/crawl.html?export=1')) || await context.waitForEvent('page');
    await report.waitForLoadState('domcontentloaded');
    await report.waitForFunction(()=>document.getElementById('status')?.textContent.includes('Архив передан'),null,{timeout:30000});
    for(let i=0;i<100 && !completedDownloads.length && !downloadErrors.length;i++) await new Promise(r=>setTimeout(r,100));
    assert.ok(completedDownloads.some(name=>name.endsWith('.zip')), 'Archive download: '+JSON.stringify({completedDownloads,downloadErrors}));
    await report.screenshot({path:join(output,'report.png'),fullPage:true});
    const result = {count:complete.count, screenshots:records.reduce((n,r)=>n+r.screenshots.length,0), skipped:complete.skipped, errors:complete.errors, popupClosed:true, pauseResume:true, archiveQueued:true, forbiddenRequests:false};
    await writeFile(join(output,'results.json'),JSON.stringify(result,null,2));
    console.log(JSON.stringify(result));
  } finally { await context?.close(); await new Promise(r=>server.close(r)); }
});
