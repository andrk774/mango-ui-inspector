import {readJob, readPages, readPage, pageList} from './crawl-store.js';
import {renderHTML, controlsCSV, escapeHtml, isPngDataUrl} from './report.js';
import {zip} from './zip.js';
const $ = id => document.getElementById(id);
const reasons = {action:'действия', parameters:'неизвестные параметры', file:'файлы', external:'другие сайты', invalid:'некорректные адреса', queueLimit:'лимит очереди'};
let job, lastKey = '', exporting = false;
async function command(type) {
  const r = await chrome.runtime.sendMessage({type});
  if (!r?.ok) throw new Error(r?.error || 'Не удалось выполнить действие');
  return r.result;
}
async function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  try {
    const id = await chrome.downloads.download({url, filename, saveAs:false});
    const listener = delta => { if (delta.id === id && (delta.state || delta.error)) { URL.revokeObjectURL(url); chrome.downloads.onChanged.removeListener(listener); } };
    chrome.downloads.onChanged.addListener(listener);
    setTimeout(() => { URL.revokeObjectURL(url); chrome.downloads.onChanged.removeListener(listener); }, 600000);
  } catch (e) { URL.revokeObjectURL(url); throw e; }
}
async function exportAll() {
  if (exporting) return;
  exporting = true; $('export').disabled = true;
  try {
    const snapshot = await readJob();
    if (!snapshot || snapshot.status === 'running') throw new Error('Сначала приостановите или завершите обход.');
    $('status').textContent = 'Собираем страницы и снимки в архив…';
    const pages = await readPages(), files = [], rows = [], metadata = [];
    for (const page of pages) {
      const base = String(page.index).padStart(4, '0'), pictures = [];
      for (const [i, shot] of (page.screenshots || []).entries()) {
        if (!isPngDataUrl(shot.png)) continue;
        const name = `pages/${base}-${String(i + 1).padStart(2, '0')}.png`;
        files.push({name, data:Uint8Array.from(atob(shot.png.split(',')[1]), c => c.charCodeAt(0))});
        const {png, ...position} = shot; pictures.push({file:name, ...position});
      }
      const {screenshots, ...data} = page;
      files.push({name:`pages/${base}.json`, data:JSON.stringify({...data, screenshots:pictures}, null, 2)});
      let html = page.report ? renderHTML(page.report) : `<!doctype html><meta charset="utf-8"><p>${escapeHtml(page.error)}</p>`;
      const gallery = `<section><h2>Скриншоты страницы</h2><p>Серия видимых областей при прокрутке. ${page.partial ? 'Страница собрана частично: достигнут лимит снимков или ссылок.' : ''}</p>${pictures.map(p => `<figure><img style="max-width:100%" src="${p.file.split('/').pop()}" alt="Прокрутка ${p.y} px"><figcaption>Y: ${p.y} · ${p.width} × ${p.height}</figcaption></figure>`).join('')}</section>`;
      html = html.replace('img-src data:', "img-src 'self' data:").replace('</main>', gallery + '</main>');
      files.push({name:`pages/${base}.html`, data:html});
      if (page.report) files.push({name:`pages/${base}.csv`, data:controlsCSV(page.report)});
      rows.push(`<article><h2><a href="pages/${base}.html">${escapeHtml(page.title)}</a></h2><p>${escapeHtml(page.url)}</p><p>${pictures.length} снимков${page.partial ? ' · частичный охват' : ''}${page.error ? ' · ' + escapeHtml(page.error) : ''}</p>${pictures[0] ? `<a href="pages/${base}.html"><img loading="lazy" src="${pictures[0].file}" alt="Превью"></a>` : ''}</article>`);
      metadata.push({index:page.index, url:page.url, title:page.title, error:page.error, partial:page.partial, screenshots:pictures});
    }
    const latest = await readJob();
    if (latest?.id !== snapshot.id || latest.count !== snapshot.count) throw new Error('Отчёт изменился во время экспорта. Повторите сохранение.');
    const summary = {schemaVersion:1, origin:snapshot.origin, startedAt:snapshot.startedAt, endedAt:snapshot.endedAt, status:snapshot.status, reason:snapshot.reason, options:snapshot.options, skipped:snapshot.skipped, skippedExamples:snapshot.skippedExamples || [], remaining:snapshot.queue.length, remainingPages:snapshot.queue, pages:metadata};
    files.push({name:'report.json', data:JSON.stringify(summary, null, 2)});
    files.push({name:'index.html', data:`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>UI Inspector — сайт</title><style>body{font:16px/1.6 system-ui;color:#193e32;background:#f3f6ef;max-width:1100px;margin:30px auto;padding:20px}article{padding:24px;margin:20px 0;background:white;border-radius:20px}img{max-width:100%;max-height:500px}a{color:#235e49}p{overflow-wrap:anywhere}</style><h1>UI Inspector · ${escapeHtml(snapshot.origin)}</h1><p>${escapeHtml(snapshot.reason)} Страниц: ${pages.length}; в очереди осталось: ${snapshot.queue.length}.</p><p>Обработаны доступные ссылки выбранного сайта. Действия, скрытые разделы, iframe и Shadow DOM не проверялись. Подробности и причины пропусков: report.json.</p>${rows.join('')}</html>`});
    const stamp = snapshot.startedAt.replace(/[:.]/g, '-'), host = new URL(snapshot.origin).hostname.replace(/[^a-z0-9.-]/gi, '_');
    await download(zip(files), `MangoUI/mango-ui-${host}-${stamp}.zip`);
    $('status').textContent = 'Архив передан в загрузки браузера. Распакуйте его и откройте index.html.';
  } catch (e) { $('status').textContent = `Не удалось сохранить: ${e.message}`; }
  finally { exporting = false; $('export').disabled = false; }
}
async function refresh() {
  job = await readJob();
  if (!job) { $('empty').hidden = false; $('origin').textContent = 'Новый обход сайта'; return; }
  const rows = await pageList();
  $('origin').textContent = job.origin;
  $('count').textContent = job.count; $('queue').textContent = job.queue.length;
  $('errors').textContent = job.errors; $('shots').textContent = rows.reduce((n, p) => n + p.shots, 0);
  $('resume').hidden = job.status !== 'paused'; $('stop').hidden = !['running','paused'].includes(job.status);
  $('export').disabled = exporting || job.status === 'running';
  if (!exporting && lastKey !== `${job.id}:${job.count}:${job.status}`) $('status').textContent = job.reason || 'Обход идёт. Переключение с вкладки сайта приостанавливает снимки.';
  $('limits').textContent = `Лимит: ${job.options.maxPages} стр., ${job.options.shots} снимков на страницу, 180 МиБ. Пропуски: ${Object.entries(job.skipped).map(([k,v]) => `${reasons[k] || k}: ${v}`).join(', ') || 'нет'}.`;
  const key = `${job.id}:${job.count}:${job.status}`;
  if (key === lastKey) return;
  lastKey = key; $('pages').replaceChildren();
  for (const row of rows) {
    const card = document.createElement('article'); card.className = 'card';
    card.innerHTML = `<h2>${row.index}. ${escapeHtml(row.title)}</h2><p class="muted">${escapeHtml(row.url)}</p><p>${row.shots} снимков${row.partial ? ' · <span class="tag">Частичный охват</span>' : ''}</p>${row.error ? `<p>${escapeHtml(row.error)}</p>` : ''}<details><summary>Показать скриншоты</summary><div class="gallery"></div></details>`;
    const details = card.querySelector('details');
    details.addEventListener('toggle', async () => {
      if (!details.open || details.dataset.loaded) return;
      details.dataset.loaded = '1';
      const page = await readPage(row.index);
      if ((await readJob())?.id !== job.id) return;
      for (const shot of page?.screenshots || []) if (isPngDataUrl(shot.png)) { const img = document.createElement('img'); img.src = shot.png; img.alt = 'Область страницы на высоте ' + shot.y; details.querySelector('.gallery').append(img); }
    });
    $('pages').append(card);
  }
}
$('export').addEventListener('click', exportAll);
$('stop').addEventListener('click', async () => { await command('crawl.stop'); await refresh(); });
$('resume').addEventListener('click', async () => {
  try { await chrome.windows.update(job.windowId, {focused:true}); await chrome.tabs.update(job.tabId, {active:true}); await command('crawl.resume'); }
  catch (e) { $('status').textContent = e.message; }
});
await refresh();
if (new URL(location.href).searchParams.has('export') && job && !sessionStorage.getItem(job.id)) { sessionStorage.setItem(job.id, '1'); await exportAll(); }
setInterval(() => { void refresh(); }, 1500);
