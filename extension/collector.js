// Kept self-contained so Chrome can inject the function without a remote script.
export function collectPage(options = {}) {
  const limit = Math.max(1, Math.min(Number(options.maxElements) || 12000, 30000));
  const maxControls = 500;
  const maxAssets = 200;
  const urlOf = (value) => {
    if (!value) return '';
    try {
      const url = new URL(value, location.href);
      if (!['http:', 'https:'].includes(url.protocol)) return '';
      url.search = ''; url.hash = ''; url.username = ''; url.password = '';
      return url.href;
    } catch { return ''; }
  };
  const short = (value, size = 180) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, size);
  const tables = Object.fromEntries(['colors', 'backgrounds', 'fonts', 'fontSizes', 'fontWeights', 'radii', 'spacing', 'shadows', 'transitions', 'animations'].map(key => [key, new Map()]));
  const bump = (key, value) => {
    if (!value || ['none', 'normal', '0px', 'rgba(0, 0, 0, 0)', 'transparent'].includes(value)) return;
    tables[key].set(value, (tables[key].get(value) || 0) + 1);
  };
  const controls = [], assets = [], components = new Map();
  let visited = 0, rendered = 0, omittedControls = 0, omittedAssets = 0, frames = 0, shadowRoots = 0;
  const styleCache = new WeakMap();
  const styleOf = element => {
    if (!styleCache.has(element)) styleCache.set(element, getComputedStyle(element));
    return styleCache.get(element);
  };
  const visible = element => {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height || element.closest('[hidden], [inert], input[type="hidden"]')) return false;
    for (let node = element; node; node = node.parentElement) {
      const style = styleOf(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || Number(style.opacity) === 0 || style.contentVisibility === 'hidden') return false;
    }
    return true;
  };
  const selectorOf = element => {
    const parts = [];
    for (let node = element, depth = 0; node && depth < 5; node = node.parentElement, depth++) {
      const siblings = node.parentElement ? [...node.parentElement.children].filter(x => x.tagName === node.tagName) : [node];
      parts.unshift(node.tagName.toLowerCase() + (siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(node) + 1})` : ''));
      if (node.tagName === 'BODY') break;
    }
    return parts.join(' > ');
  };
  const textOf = element => {
    if (!element) return '';
    // Never export form contents, even if contenteditable is used instead of input.
    if (element.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) return '';
    const out = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode()) && out.join(' ').length < 250) {
      const parent = textNode.parentElement;
      if (!parent || parent.closest('script,style,noscript,input,textarea,select,[contenteditable]:not([contenteditable="false"])')) continue;
      if (visible(parent)) out.push(textNode.textContent);
    }
    return short(out.join(' '));
  };
  const labelOf = element => {
    if (element.getAttribute('aria-label')) return short(element.getAttribute('aria-label'));
    const labelled = (element.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).slice(0, 5).map(id => textOf(document.getElementById(id))).join(' ');
    if (labelled.trim()) return short(labelled);
    if (element.labels?.length) return short([...element.labels].map(textOf).join(' '));
    if (element.matches('input,textarea,select,[contenteditable]')) return short(element.getAttribute('placeholder') || element.getAttribute('title'));
    return textOf(element) || short(element.getAttribute('title')) || short(element.querySelector('img')?.getAttribute('alt'));
  };
  const iterator = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_ELEMENT);
  let element = iterator.currentNode;
  while (element && visited < limit) {
    visited++;
    if (element.tagName === 'IFRAME') frames++;
    if (element.shadowRoot) shadowRoots++;
    if (visible(element)) {
      rendered++;
      const style = styleOf(element), rect = element.getBoundingClientRect();
      bump('colors', style.color); bump('backgrounds', style.backgroundColor);
      bump('fonts', style.fontFamily); bump('fontSizes', style.fontSize); bump('fontWeights', style.fontWeight);
      bump('radii', style.borderRadius); bump('shadows', style.boxShadow);
      [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft, style.marginTop, style.marginRight, style.marginBottom, style.marginLeft, style.rowGap, style.columnGap].forEach(value => bump('spacing', value));
      if (style.transitionDuration.split(',').some(value => parseFloat(value) > 0)) bump('transitions', `${style.transitionProperty} · ${style.transitionDuration} · ${style.transitionTimingFunction}`);
      if (style.animationName !== 'none') bump('animations', `${style.animationName} · ${style.animationDuration} · ${style.animationTimingFunction}`);
      const seenComponents = new Set();
      for (const className of element.classList) {
        const match = /^vkui([A-Z][A-Za-z0-9]*)(?:__|$)/.exec(className);
        if (!match) continue;
        const item = components.get(match[1]) || { name: match[1], occurrences: 0, evidence: [] };
        if (!seenComponents.has(match[1])) item.occurrences++;
        seenComponents.add(match[1]);
        if (item.evidence.length < 3 && !item.evidence.includes(className)) item.evidence.push(className);
        components.set(match[1], item);
      }
      if (element.matches('button,a[href],input:not([type="hidden"]),textarea,select,summary,[role="button"],[role="tab"],[role="switch"],[role="checkbox"],[role="radio"],[role="combobox"],[role="menuitem"],[role="slider"],[contenteditable="true"]')) {
        if (controls.length < maxControls) {
          const role = element.getAttribute('role') || ({ A: 'link', BUTTON: 'button', TEXTAREA: 'textbox', SELECT: 'combobox', SUMMARY: 'disclosure', INPUT: element.type || 'input' }[element.tagName]) || 'editable';
          const label = labelOf(element);
          controls.push({
            tag: element.tagName.toLowerCase(), role, label,
            href: element.tagName === 'A' ? urlOf(element.getAttribute('href')) : '',
            disabled: Boolean(element.disabled || element.getAttribute('aria-disabled') === 'true'),
            selected: element.getAttribute('aria-selected'), expanded: element.getAttribute('aria-expanded'),
            selector: selectorOf(element),
            bounds: { x: Math.round(rect.left + scrollX), y: Math.round(rect.top + scrollY), width: Math.round(rect.width), height: Math.round(rect.height) },
            style: { color: style.color, background: style.backgroundColor, font: style.fontFamily, fontSize: style.fontSize, radius: style.borderRadius },
            behavior: 'Не проверено: элемент не активировался'
          });
        } else omittedControls++;
      }
      if (element.matches('img,video,svg')) {
        if (assets.length < maxAssets) assets.push({
          tag: element.tagName.toLowerCase(), source: urlOf(element.currentSrc || element.getAttribute('src') || element.getAttribute('poster') || ''),
          width: Math.round(rect.width), height: Math.round(rect.height),
          fit: style.objectFit, radius: style.borderRadius
        }); else omittedAssets++;
      }
    }
    element = iterator.nextNode();
  }
  const rootStyle = getComputedStyle(document.documentElement), variables = [];
  for (const name of rootStyle) {
    if (variables.length >= 250) break;
    if (/^--(?:vkui|vk-|vkit|color|font|spacing|radius|size|theme|background|text|accent)/i.test(name)) {
      const value = rootStyle.getPropertyValue(name).trim();
      if (value.length <= 300 && !/url\s*\(/i.test(value)) variables.push({ name, value });
    }
  }
  return {
    schemaVersion: 1,
    page: { title: short(document.title), url: urlOf(location.href), capturedAt: new Date().toISOString(), language: document.documentElement.lang || '', viewport: { width: innerWidth, height: innerHeight }, scroll: { x: scrollX, y: scrollY } },
    coverage: { visited, rendered, limit, truncated: Boolean(element), omittedControls, omittedAssets, iframesNotInspected: frames, openShadowRootsNotInspected: shadowRoots },
    tokens: Object.fromEntries(Object.entries(tables).map(([key, map]) => [key, [...map].sort((a,b) => b[1] - a[1]).slice(0, 40).map(([value,count]) => ({ value, count }))])),
    variables,
    components: [...components.values()].sort((a,b) => b.occurrences - a.occurrences),
    controls, assets,
    limitations: ['Собраны только отрисованные элементы загруженного документа; свёрнутые разделы и другие страницы нужно открыть отдельно.', 'Обработчики действий и серверные функции не проверяются. Совпадение класса UI — признак использования компонента, а не гарантия.', 'Частоты стилей включают наследование CSS. Это наблюдения, а не исходная дизайн-система.', 'Iframe и Shadow DOM не разбираются. Изображения и видео не скачиваются.', 'Адреса сохранены без query и hash. Значения полей и хранилище аккаунта не читаются. Подписи элементов и снимок могут содержать личные данные.']
  };
}
