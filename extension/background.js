import {collectPage} from './collector.js';
import {navigationURL, settings, addLinks, pageLinks, pagePosition} from './crawl-policy.js';
import {readJob, updateJob, resetJob, savePage} from './crawl-store.js';

const alarm = 'ui-crawl-watchdog';
let busy = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));
class Pause extends Error {}
async function running(id) {
  const j = await readJob();
  if (j?.id !== id || j.status !== 'running') throw new Pause();
  return j;
}
async function visible(job) {
  await running(job.id);
  let win = await chrome.windows.get(job.windowId);
  // On Windows the action popup can briefly own focus while it closes.
  // Still require the source window to be focused before any read or screenshot.
  for (let retry = 0; !win.focused && win.state !== 'minimized' && retry < 5; retry++) {
    await sleep(100);
    await running(job.id);
    win = await chrome.windows.get(job.windowId);
  }
  const tab = await chrome.tabs.get(job.tabId);
  const [active] = await chrome.tabs.query({active:true, windowId:job.windowId});
  if (active?.id !== job.tabId) throw new Pause('Открыта другая вкладка. Вернитесь во вкладку обхода и нажмите «Продолжить».');
  if (win.state === 'minimized') throw new Pause('Окно сайта свёрнуто. Разверните его и нажмите «Продолжить».');
  if (!win.focused) throw new Pause('Окно сайта не активно. Вернитесь в него и нажмите «Продолжить».');
  if (!tab.url || new URL(tab.url).origin !== job.origin) throw new Pause('Страница перешла на другой сайт. Вернитесь на исходный сайт и снова откройте расширение.');
  return tab;
}
async function inject(job, func, args = []) {
  await visible(job);
  const rows = await chrome.scripting.executeScript({target:{tabId:job.tabId, frameIds:[0]}, func, args});
  return rows.find(r => r.frameId === 0)?.result;
}
async function ready(job) {
  for (let elapsed = 0; elapsed < 25000; elapsed += 400) {
    await running(job.id);
    const tab = await chrome.tabs.get(job.tabId);
    if (tab.status === 'complete') { await visible(job); return tab; }
    await sleep(400);
  }
  throw new Error('Страница не загрузилась за 25 секунд.');
}
async function reportTab(auto = false) {
  return chrome.tabs.create({url:chrome.runtime.getURL('crawl.html') + (auto ? '?export=1' : '')});
}
async function finish(job, status, reason) {
  if (!await updateJob(job.id, 'running', {status, reason, endedAt:new Date().toISOString()})) return;
  await chrome.alarms.clear(alarm);
  await chrome.action.setBadgeText({text:status === 'done' ? '✓' : '■'});
  await reportTab(true);
}
async function step() {
  if (busy) return;
  busy = true;
  let j;
  try {
    j = await readJob();
    if (j?.status !== 'running') return;
    if (!j.queue.length || j.count >= j.options.maxPages || j.bytes >= j.options.maxBytes) {
      await finish(j, 'done', !j.queue.length ? 'Доступные ссылки обработаны.' : j.count >= j.options.maxPages ? 'Достигнут лимит страниц. Часть очереди осталась необработанной.' : 'Достигнут лимит размера 180 МиБ.'); return;
    }
    const target = j.queue[0];
    await visible(j);
    j = await updateJob(j.id, 'running', {phase:'Загрузка страницы', current:target});
    if (!j) throw new Pause();
    const tab = await chrome.tabs.get(j.tabId);
    // First page is already open. Later navigation uses URLs, never page click handlers.
    if (tab.url !== target && !(j.count === 0 && !j.retried)) await chrome.tabs.update(j.tabId, {url:target});
    await ready(j); await sleep(j.options.delay);
    const before = await visible(j);
    const final = navigationURL(before.url, j.origin, j.origin);
    const finalURL = final.url || j.current;
    const report = await inject(j, collectPage);
    if (!report?.page) throw new Error('Не удалось разобрать документ.');
    const screenshots = [], links = new Set();
    let partial = false, position, lastY = -1;
    for (let n = 0; n < j.options.shots; n++) {
      await running(j.id);
      position = await inject(j, pagePosition, [n === 0 ? 0 : lastY + position.height * .88]);
      await sleep(700);
      position = await inject(j, pagePosition);
      const found = await inject(j, pageLinks);
      found.links.forEach(l => links.add(l));
      if (found.truncated) partial = true;
      const current = await visible(j);
      if (current.url !== before.url) throw new Pause('Адрес изменился во время сбора. Продолжите обход из панели расширения.');
      const png = await chrome.tabs.captureVisibleTab(j.windowId, {format:'png'});
      if ((await visible(j)).url !== before.url) throw new Pause('Вкладка изменилась во время снимка. Повторите страницу.');
      screenshots.push({png, ...position});
      if (j.bytes + screenshots.reduce((sum, s) => sum + s.png.length, 0) >= j.options.maxBytes) { partial = true; break; }
      if (position.y + position.height >= position.documentHeight - 2) break;
      if (position.y === lastY) { partial = true; break; }
      lastY = position.y;
      if (n === j.options.shots - 1) partial = true;
    }
    // Collect again after lazy content has appeared; screenshots preserve intermediate viewports.
    const expanded = await inject(j, collectPage);
    await inject(j, pagePosition, [0]);
    const latest = await running(j.id);
    j = {...latest, phase:'Сохранение'};
    addLinks(j, [...links], before.url);
    j.queue.shift(); j.visited.push(target);
    if (final.url && final.url !== target) { j.visited.push(final.url); j.queue = j.queue.filter(u => u !== final.url); }
    const page = {index:j.count + 1, url:finalURL, title:report.page.title, report:expanded || report, screenshots, partial, capturedAt:new Date().toISOString()};
    const bytes = new Blob([JSON.stringify(page)]).size;
    if (j.bytes + bytes > j.options.maxBytes) { page.screenshots = []; page.partial = true; page.error = 'Снимки этой страницы не сохранены: достигнут лимит места.'; }
    j.bytes += new Blob([JSON.stringify(page)]).size; j.count++; j.retried = true;
    j.phase = 'Следующая страница';
    if (!await savePage(j, page)) throw new Pause();
    await chrome.action.setBadgeText({text:String(j.count)});
  } catch (error) {
    const latest = await readJob();
    if (!j || latest?.id !== j.id || latest.status !== 'running') return;
    if (error instanceof Pause || /No tab|No window|Cannot access|permission|closed|quota|storage/i.test(error.message)) {
      await updateJob(latest.id, 'running', {status:'paused', reason:error.message || 'Обход приостановлен.'}); await chrome.action.setBadgeText({text:'Ⅱ'});
    } else {
      latest.queue.shift(); latest.visited.push(latest.current); latest.count++; latest.errors++;
      await savePage(latest, {index:latest.count, url:latest.current, title:'Не удалось собрать страницу', error:'Загрузка или сбор не завершились. Откройте страницу вручную и повторите обход.', screenshots:[]});
    }
  } finally {
    busy = false;
    const latest = await readJob();
    if (latest?.status === 'running') setTimeout(() => { void step(); }, 200);
  }
}
chrome.alarms.onAlarm.addListener(a => { if (a.name === alarm) void step(); });
chrome.runtime.onStartup.addListener(() => { void readJob().then(async j => { if (j?.status === 'running') await updateJob(j.id, 'running', {status:'paused', reason:'Браузер перезапущен. Откройте расширение на исходном сайте и продолжите.'}); }); });
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  (async () => {
    if (message.type === 'crawl.status') return await readJob();
    if (message.type === 'crawl.report') { await reportTab(); return true; }
    if (message.type === 'crawl.start') {
      if (busy || (await readJob())?.status === 'running') throw new Error('Обход уже идёт. Сначала остановите его.');
      const tab = await chrome.tabs.get(message.tabId), u = new URL(tab.url);
      if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Откройте сайт по HTTP или HTTPS.');
      const normalized = navigationURL(tab.url, u.origin, u.origin);
      if (!normalized.url) throw new Error('Этот адрес содержит действие или неизвестные параметры. Откройте обычный раздел сайта без параметров.');
      const job = {id:crypto.randomUUID(), origin:u.origin, tabId:tab.id, windowId:tab.windowId, status:'running', startedAt:new Date().toISOString(), options:settings(message.options), queue:[normalized.url], visited:[], count:0, errors:0, bytes:0, skipped:{}, phase:'Начало', reason:''};
      await resetJob(job); await chrome.alarms.create(alarm, {periodInMinutes:.5}); setTimeout(() => { void step(); }, 300); return job;
    }
    const j = await readJob();
    if (!j) throw new Error('Сначала запустите обход сайта.');
    if (message.type === 'crawl.pause') return await updateJob(j.id, 'running', {status:'paused', reason:'Пауза по запросу.'});
    if (message.type === 'crawl.stop') { const next = await updateJob(j.id, null, {status:'stopped', reason:'Остановлено пользователем; сохранён частичный результат.', endedAt:new Date().toISOString()}); await chrome.alarms.clear(alarm); return next; }
    if (message.type === 'crawl.resume') {
      if (!['paused'].includes(j.status)) throw new Error('Обход не находится на паузе.');
      const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
      if (tab?.id !== j.tabId || !tab.url || new URL(tab.url).origin !== j.origin) throw new Error('Вернитесь в исходную вкладку сайта и откройте расширение в ней.');
      const next = await updateJob(j.id, 'paused', {status:'running', reason:'', retried:true});
      await chrome.alarms.create(alarm, {periodInMinutes:.5}); setTimeout(() => { void step(); }, 300); return next;
    }
    throw new Error('Неизвестное действие.');
  })().then(result => reply({ok:true, result}), error => reply({ok:false, error:error.message}));
  return true;
});
