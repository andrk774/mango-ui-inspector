import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPage } from '../extension/collector.js';
import { controlsCSV, renderHTML } from '../extension/report.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Локальный пример интерфейса</title><style>
:root{--vkui--color_background: #f2f3f5;--radius:16px}body{font:16px Arial;background:#f2f3f5;padding:24px}button,a,input,textarea{display:inline-block;padding:12px;margin:8px;border-radius:16px}button{color:#fff;background:#0077ff;transition:background-color .2s ease}.hidden{display:none}.transparent{opacity:0}
</style></head><body><h1>Пример интерфейса</h1><button class="vkuiButton__host vkuiButton__sizeL" onclick="window.clicked=true">Отправить</button><a href="https://example.com/music?token=private#secret">Музыка</a><label>Поиск<input value="PRIVATE_INPUT_VALUE"></label><textarea placeholder="Сообщение">PRIVATE_TEXTAREA_VALUE</textarea><div contenteditable="true">PRIVATE_EDITABLE_VALUE</div><div class="hidden"><button>HIDDEN_LABEL</button></div><div class="transparent"><button>TRANSPARENT_LABEL</button></div><svg width="24" height="24"><circle cx="12" cy="12" r="10"/></svg><div id="shadow"></div><iframe srcdoc="<button>FRAME_ONLY</button>"></iframe><script>document.getElementById('shadow').attachShadow({mode:'open'}).innerHTML='<button>SHADOW_ONLY</button>';</script></body></html>`;

test('browser collector and popup export workflow', async () => {
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/fixture') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fixture); return; }
    const name = pathname.replace(/^\//, '');
    if (!['popup.html', 'popup.css', 'popup.js', 'collector.js', 'report.js', 'android-report.js'].includes(name)) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8');
    res.end(await readFile(`${root}/extension/${name}`));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${server.address().port}`;
  const executablePath = process.env.BROWSER_PATH || undefined;
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath });
    const page = await browser.newPage({ viewport: { width: 1000, height: 760 } });
    await page.goto(`${address}/fixture?secret=private#private`);
    await page.evaluate(() => {
      window.clicked = false;
      for (const key of ['localStorage', 'sessionStorage']) Object.defineProperty(window, key, { get() { throw new Error('Storage must not be read'); } });
      Object.defineProperty(document, 'cookie', { get() { throw new Error('Cookies must not be read'); } });
      window.fetch = () => { throw new Error('No requests allowed'); };
    });
    const report = await page.evaluate(collectPage);
    const serialized = JSON.stringify(report);
    for (const privateValue of ['PRIVATE_INPUT_VALUE','PRIVATE_TEXTAREA_VALUE','PRIVATE_EDITABLE_VALUE','HIDDEN_LABEL','TRANSPARENT_LABEL','FRAME_ONLY','SHADOW_ONLY','token=private','secret=private']) assert.ok(!serialized.includes(privateValue), privateValue);
    assert.equal(report.page.url, `${address}/fixture`);
    assert.equal(report.controls.find(x => x.label === 'Музыка').href, 'https://example.com/music');
    assert.equal(report.assets.find(x => x.tag === 'svg').source, '');
    assert.equal(report.components.find(x => x.name === 'Button').occurrences, 1);
    assert.equal(report.coverage.iframesNotInspected, 1);
    assert.equal(report.coverage.openShadowRootsNotInspected, 1);
    assert.equal(await page.evaluate(() => window.clicked), false);
    const limited = await page.evaluate(collectPage, { maxElements: 2 });
    assert.equal(limited.coverage.visited, 2);
    assert.equal(limited.coverage.truncated, true);
    await page.evaluate(() => { const box = document.createElement('div'); box.innerHTML = '<button>Extra</button>'.repeat(510); document.body.append(box); });
    const capped = await page.evaluate(collectPage);
    assert.equal(capped.controls.length, 500);
    assert.ok(capped.coverage.omittedControls > 0);

    await mkdir(`${root}/examples`, { recursive: true });
    await writeFile(`${root}/examples/local-demo.json`, JSON.stringify(report, null, 2));
    await writeFile(`${root}/examples/local-demo.csv`, controlsCSV(report));
    await writeFile(`${root}/examples/local-demo.html`, renderHTML(report));

    const popup = await browser.newPage({ viewport: { width: 410, height: 900 } });
    await popup.addInitScript(({ report }) => {
      window.downloads = []; window.tabCalls = 0; window.failScan = false; window.switchTab = false;
      window.chrome = {
        tabs: { query: async () => { window.tabCalls++; return [{ id: window.switchTab && window.tabCalls > 1 ? 2 : 1, windowId: 1, url: 'https://example.com/ui?private=1' }]; }, captureVisibleTab: async () => 'data:image/png;base64,aGVsbG8=' },
        scripting: { executeScript: async () => { if (window.failScan) throw new Error('Injection denied'); return [{ frameId: 0, result: report }]; } },
        downloads: { download: async options => { const response = await fetch(options.url); window.downloads.push({ filename: options.filename, text: await response.text() }); return 1; } },
      };
    }, { report });
    await popup.goto(`${address}/popup.html`);
    await popup.locator('#scan').click();
    await popup.locator('#result:not([hidden])').waitFor();
    assert.equal(await popup.locator('#controls').textContent(), String(report.controls.length));
    for (const format of ['json', 'csv', 'html']) await popup.locator(`#${format}`).click();
    await popup.waitForFunction(() => window.downloads.length === 3);
    const downloads = await popup.evaluate(() => window.downloads);
    assert.equal(JSON.parse(downloads[0].text).schemaVersion, 1);
    assert.ok(downloads[1].text.includes('Отправить'));
    assert.ok(downloads[2].text.includes('default-src'));
    await popup.screenshot({ path: `${root}/examples/popup.png`, fullPage: true });
    // A slow earlier selection must not replace the latest export or its status.
    for (const reject of [false, true]) {
      await popup.evaluate(() => {
        const input = document.querySelector('#android-files');
        const slow = new File(['<Button/>'], 'old.xml');
        slow.text = () => new Promise((resolve, reject) => {
          window.finishOld = fail => fail ? reject(new Error('stale read')) : resolve('<Button/>');
        });
        for (const file of [slow, new File(['<LinearLayout><Button/><EditText/></LinearLayout>'], 'latest.xml')]) {
          const dt = new DataTransfer();
          dt.items.add(file);
          input.files = dt.files;
          input.dispatchEvent(new Event('change'));
        }
      });
      await popup.waitForFunction(() => !document.querySelector('#android-save').disabled);
      await popup.evaluate(fail => window.finishOld(fail), reject);
      await popup.locator('#android-save').click();
      const count = reject ? 5 : 4;
      await popup.waitForFunction(expected => window.downloads.length === expected, count);
      const exported = await popup.evaluate(() => JSON.parse(window.downloads.at(-1).text));
      assert.deepEqual(exported.android.files, ['latest.xml']);
      assert.match(await popup.locator('#android-status').textContent(), /2 элементов/);
    }
    await popup.evaluate(() => { window.switchTab = true; window.tabCalls = 0; });
    await popup.locator('#screenshot').check();
    await popup.locator('#scan').click();
    await popup.waitForFunction(() => document.getElementById('status').textContent.includes('Вкладка изменилась'));
    assert.equal(await popup.locator('#png').isVisible(), false);
    await popup.evaluate(() => { window.failScan = true; });
    await popup.locator('#scan').click();
    await popup.waitForFunction(() => document.getElementById('status').textContent.includes('Injection denied'));
    assert.equal(await popup.locator('#result').isVisible(), false);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
