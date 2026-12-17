import { collectPage } from './collector.js';
import { controlsCSV, renderHTML } from './report.js';

const $ = (id) => document.getElementById(id);
let report = null;
let screenshot = '';
let activeTab = null;
let scanning = false;

function status(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:\/\//i.test(tab.url ?? '')) throw new Error('Откройте обычную страницу http или https. Служебные страницы браузера недоступны.');
  return tab;
}

async function initialize() {
  try {
    activeTab = await currentTab();
    const url = new URL(activeTab.url);
    $('page').textContent = url.hostname + url.pathname;
    $('scan').disabled = false;
    status('Готово к сбору. Нажмите «Разобрать страницу».');
  } catch (error) {
    $('page').textContent = 'Страница недоступна';
    status(error.message, true);
  }
}

$('scan').addEventListener('click', async () => {
  if (scanning) return;
  scanning = true;
  $('scan').disabled = true;
  $('scan').textContent = 'Собираем интерфейс…';
  $('result').hidden = true;
  report = null;
  screenshot = '';
  status('Читаем элементы и оформление страницы…');
  try {
    activeTab = await currentTab();
    const results = await chrome.scripting.executeScript({ target: { tabId: activeTab.id, frameIds: [0] }, func: collectPage });
    const collected = results.find((item) => item.frameId === 0)?.result;
    if (!collected?.page || !Array.isArray(collected.controls)) throw new Error('Не удалось получить данные страницы. Перезагрузите её и повторите сбор.');
    report = collected;
    let screenshotError = '';
    if ($('screenshot').checked) {
      try {
        const tabBeforeCapture = await currentTab();
        if (tabBeforeCapture.id !== activeTab.id || tabBeforeCapture.url !== activeTab.url) throw new Error('Вкладка изменилась. Снимок не добавлен.');
        screenshot = await chrome.tabs.captureVisibleTab(activeTab.windowId, { format: 'png' });
        const tabAfterCapture = await currentTab();
        if (tabAfterCapture.id !== activeTab.id || tabAfterCapture.url !== activeTab.url) {
          screenshot = '';
          throw new Error('Вкладка изменилась во время снимка. Снимок не добавлен.');
        }
      } catch (error) {
        screenshot = '';
        screenshotError = ` Снимок недоступен: ${error.message}`;
      }
    }
    $('page').textContent = new URL(report.page.url).hostname + new URL(report.page.url).pathname;
    $('elements').textContent = report.coverage.rendered;
    $('controls').textContent = report.controls.length;
    $('components').textContent = report.components.length;
    $('png').hidden = !screenshot;
    $('result').hidden = false;
    status((report.coverage.truncated ? 'Собрана часть страницы: достигнут лимит элементов.' : 'Сбор завершён. Сохраните нужный формат.') + screenshotError);
  } catch (error) {
    status(`Сбор не выполнен: ${error.message}`, true);
  } finally {
    scanning = false;
    $('scan').disabled = false;
    $('scan').textContent = 'Разобрать страницу';
  }
});

function filename(extension) {
  const host = new URL(report.page.url).hostname.replace(/[^a-z0-9.-]/gi, '_');
  const date = report.page.capturedAt.replace(/[:.]/g, '-');
  return `mango-ui-${host}-${date}.${extension}`;
}

async function download(format) {
  if (!report) return;
  const button = $(format);
  button.disabled = true;
  let objectUrl = '';
  try {
    let url;
    if (format === 'png') {
      if (!screenshot) throw new Error('Сначала выполните сбор со снимком.');
      url = screenshot;
    } else {
      const content = format === 'html' ? renderHTML(report, screenshot) : format === 'csv' ? controlsCSV(report) : JSON.stringify(report, null, 2);
      const mime = format === 'html' ? 'text/html;charset=utf-8' : format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8';
      objectUrl = URL.createObjectURL(new Blob([content], { type: mime }));
      url = objectUrl;
    }
    await chrome.downloads.download({ url, filename: filename(format), saveAs: true });
    status('Файл передан в загрузки браузера.');
  } catch (error) {
    status(`Не удалось сохранить: ${error.message}`, true);
  } finally {
    if (objectUrl) setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    button.disabled = false;
  }
}

for (const format of ['html', 'json', 'csv', 'png']) $(format).addEventListener('click', () => download(format));
initialize();

async function crawlMessage(type, options = {}) {
  const response = await chrome.runtime.sendMessage({type, ...options});
  if (!response?.ok) throw new Error(response?.error || 'Расширение не ответило. Обновите его на chrome://extensions.');
  return response.result;
}
async function crawlStatus() {
  if (!chrome.runtime?.sendMessage) return;
  try {
    const j = await crawlMessage('crawl.status');
    const ongoing = j && ['running', 'paused'].includes(j.status);
    $('crawl-start').disabled = ongoing || !activeTab;
    $('scan').disabled = Boolean(ongoing) || scanning || !activeTab;
    $('crawl-pause').hidden = j?.status !== 'running';
    $('crawl-resume').hidden = j?.status !== 'paused';
    $('crawl-stop').hidden = !ongoing;
    $('crawl-report').hidden = !j;
    $('crawl-status').textContent = j ? `${j.status === 'running' ? j.phase : j.status === 'paused' ? 'Пауза' : 'Завершено'} · ${j.count} стр. · в очереди ${j.queue.length}. ${j.reason || ''}` : 'Снимки, структура UI и общий отчёт сохраняются автоматически.';
  } catch (e) { $('crawl-status').textContent = e.message; }
}
$('crawl-start').addEventListener('click', async () => {
  $('crawl-start').disabled = true;
  try {
    const tab = await currentTab();
    await crawlMessage('crawl.start', {tabId:tab.id, options:{maxPages:$('max-pages').value, shots:$('max-shots').value}});
    window.close();
  } catch (e) { $('crawl-status').textContent = e.message; $('crawl-start').disabled = false; }
});
for (const action of ['pause','resume','stop','report']) $('crawl-' + action).addEventListener('click', async () => {
  try {
    await crawlMessage('crawl.' + action);
    if (action === 'resume') window.close();
    else await crawlStatus();
  } catch (e) { $('crawl-status').textContent = e.message; }
});
void crawlStatus();
setInterval(crawlStatus, 1000);
