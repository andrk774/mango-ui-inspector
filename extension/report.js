export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

export function isPngDataUrl(value) {
  return typeof value === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[\s\uFEFF]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

export function controlsCSV(report) {
  const rows = [['Тег', 'Роль', 'Подпись', 'Адрес', 'Отключён', 'Выбран', 'Раскрыт', 'Селектор', 'X', 'Y', 'Ширина', 'Высота', 'Поведение']];
  for (const control of report.controls ?? []) {
    rows.push([control.tag, control.role, control.label, control.href, control.disabled, control.selected, control.expanded, control.selector,
      control.bounds?.x, control.bounds?.y, control.bounds?.width, control.bounds?.height, control.behavior]);
  }
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const tokenNames = {
  colors: 'Цвет текста', backgrounds: 'Фоны', fonts: 'Шрифты', fontSizes: 'Размеры текста', fontWeights: 'Насыщенность',
  radii: 'Скругления', spacing: 'Отступы', shadows: 'Тени', transitions: 'Переходы CSS', animations: 'Анимации CSS',
};

function swatch(value) {
  // Only plain color syntax is inserted into CSS; arbitrary page styles remain text.
  return /^(?:#[\da-f]{3,8}|rgba?\([\d\s.,%/]+\))$/i.test(value)
    ? `<span class="swatch" style="background:${escapeHtml(value)}" aria-hidden="true"></span>` : '';
}

function table(headers, rows) {
  if (!rows.length) return '<p class="muted">Не обнаружено в доступной части документа.</p>';
  return `<div class="table-wrap"><table><thead><tr>${headers.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((cells) => `<tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export function renderHTML(report, screenshot = '') {
  const e = escapeHtml;
  const coverage = report.coverage ?? {};
  const tokens = Object.entries(tokenNames).map(([key, title]) => {
    const items = report.tokens?.[key] ?? [];
    return `<section class="token"><h3>${e(title)}</h3>${items.length ? `<ul class="token-list">${items.map(({ value, count }) => `<li>${key === 'colors' || key === 'backgrounds' ? swatch(value) : ''}<code>${e(value)}</code><span class="count">${e(count)}</span></li>`).join('')}</ul>` : '<p class="muted">Не обнаружено</p>'}</section>`;
  }).join('');
  const controls = (report.controls ?? []).map((c) => [c.role, c.label || 'Без доступной подписи', c.href, c.disabled ? 'Отключён' : 'Доступен', c.selector,
    `${c.bounds?.width ?? 0} × ${c.bounds?.height ?? 0}`, c.behavior]);
  const components = (report.components ?? []).map((c) => [c.name, c.occurrences, (c.evidence ?? []).join(', ')]);
  const variables = (report.variables ?? []).map((v) => [v.name, v.value]);
  const assets = (report.assets ?? []).map((a) => [a.tag, a.source || 'Встроенный элемент / адрес не сохранён', `${a.width} × ${a.height}`, a.fit, a.radius]);
  const photo = isPngDataUrl(screenshot) ? `<section><h2>Снимок видимой области</h2><p class="muted">Снимок может содержать личные данные. Проверьте его перед передачей отчёта.</p><img class="screenshot" src="${screenshot}" alt="Снимок страницы во время сбора"></section>` : '';
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><title>UI Inspector — ${e(report.page?.title)}</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f4f6f2;color:#183c31;font:15px/1.55 system-ui,-apple-system,Segoe UI,sans-serif}main{max-width:1180px;margin:auto;padding:36px 24px 64px}header{padding:32px;border-radius:24px;background:linear-gradient(125deg,#e6f1dd,#fff6db);border:1px solid #dce5d5}.eyebrow{text-transform:uppercase;font-size:12px;letter-spacing:2px;font-weight:700;color:#52775e}h1{font-size:clamp(25px,4vw,40px);line-height:1.15;margin:12px 0}h2{margin:0 0 16px;font-size:23px}h3{margin:0 0 12px;font-size:16px}p{margin:8px 0}.muted{color:#61746b}.url{overflow-wrap:anywhere}section{background:white;border:1px solid #e0e7e0;border-radius:20px;padding:24px;margin-top:22px}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:24px}.stat{padding:18px;border-radius:16px;background:#ffffffb8}.stat b{display:block;font-size:30px}.stat span{color:#61746b}.notice{background:#fff7da;border-left:4px solid #b88b25;padding:12px 16px;margin-top:18px;border-radius:8px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.token{margin:0;padding:18px;min-width:0;border-radius:14px}.token-list{list-style:none;padding:0;margin:0;max-height:320px;overflow:auto}.token-list li{display:flex;gap:10px;align-items:center;padding:9px 0;border-bottom:1px solid #edf1ec}.token-list code{overflow-wrap:anywhere;min-width:0;flex:1}code{font:12px/1.45 ui-monospace,Consolas,monospace}.count{color:#61746b;font-variant-numeric:tabular-nums}.swatch{width:22px;height:22px;flex:0 0 22px;border:1px solid #ccd4cd;border-radius:7px}.table-wrap{overflow:auto}table{border-collapse:collapse;width:100%;font-size:13px}th{text-align:left;background:#f0f5ed;color:#375c4c}th,td{padding:12px;border-bottom:1px solid #e7ece6;vertical-align:top;min-width:85px}td{overflow-wrap:anywhere;max-width:340px}details{margin:16px 0}summary{cursor:pointer;font-weight:600}.screenshot{display:block;width:auto;max-width:100%;height:auto;border-radius:12px;border:1px solid #e0e7e0}footer{margin-top:24px;font-size:13px;color:#61746b}li{margin:6px 0}@media(max-width:650px){main{padding:16px 12px 32px}header,section{padding:18px}.grid{grid-template-columns:1fr}.stats{gap:6px}.stat{padding:12px}.stat b{font-size:24px}}@media print{body{background:white}main{max-width:none;padding:0}.token-list{max-height:none}.table-wrap{overflow:visible}.grid{display:block}.token{margin-top:12px}}
</style></head><body><main>
<header><div class="eyebrow">Mango · UI Inspector · локальный отчёт</div><h1>${e(report.page?.title || 'Интерфейс страницы')}</h1>
<p class="url">${e(report.page?.url)}</p><p class="muted">Собрано: ${e(report.page?.capturedAt)} · Окно ${e(report.page?.viewport?.width)} × ${e(report.page?.viewport?.height)} · Язык: ${e(report.page?.language || 'не указан')}</p>
<div class="stats"><div class="stat"><b>${e(coverage.rendered ?? 0)}</b><span>элементов</span></div><div class="stat"><b>${e(report.controls?.length ?? 0)}</b><span>управлений</span></div><div class="stat"><b>${e(report.components?.length ?? 0)}</b><span>типов UI</span></div></div></header>
<section><h2>Что удалось собрать</h2><p>Просмотрено элементов: ${e(coverage.visited ?? 0)} из лимита ${e(coverage.limit ?? 0)}. Пропущено управлений по лимиту: ${e(coverage.omittedControls ?? 0)}; медиа: ${e(coverage.omittedAssets ?? 0)}.</p>
<p>Не разобраны iframe: ${e(coverage.iframesNotInspected ?? 0)}; обнаруженные открытые Shadow DOM: ${e(coverage.openShadowRootsNotInspected ?? 0)}.</p>
${coverage.truncated ? '<p class="notice">Достигнут лимит обхода. Этот отчёт содержит только часть элементов страницы.</p>' : ''}
<p class="notice">Описано оформление и доступные элементы управления. Их действия и серверная логика не проверялись.</p>
<ul>${(report.limitations ?? []).map((item) => `<li>${e(item)}</li>`).join('')}</ul></section>
<section><h2>Оформление</h2><p class="muted">Частоты включают наследуемые стили. Показаны наиболее частые значения, а не исходные дизайн-токены.</p><div class="grid">${tokens}</div></section>
<section><h2>Компоненты UI</h2><p class="muted">Предположение по именам CSS-классов. На сайте без таких классов список будет пустым.</p>${table(['Компонент', 'Элементов', 'Признаки'], components)}</section>
<section><h2>Кнопки, поля и навигация</h2>${table(['Роль', 'Подпись', 'Адрес без параметров', 'Состояние', 'Селектор', 'Размер, px', 'Поведение'], controls)}</section>
<section><h2>Переменные темы</h2>${table(['Имя', 'Значение'], variables)}</section>
<section><h2>Медиаэлементы</h2><p class="muted">Файлы не скачивались; адреса приведены только для справки.</p>${table(['Тип', 'Адрес', 'Размер, px', 'Вписывание', 'Скругление'], assets)}</section>
${photo}<footer>Создан Mango UI Inspector. Отчёт не подключает внешние ресурсы и не выполняет скрипты.</footer>
</main></body></html>`;
}
