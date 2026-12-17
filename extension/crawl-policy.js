const navigationKeys = new Set(['page','p','offset','start','tab','section','category','category_id','lang','language','sort','order','filter','id','q','query','search']);
const action = /(?:^|[\/_\-.])(logout|logoff|signout|sign-out|delete|remove|destroy|unsubscribe|subscribe|unfollow|follow|purchase|checkout|payment|pay|send|submit|accept|confirm|reset|revoke|disconnect|like|unlike|join|leave)(?:$|[\/_\-.])/i;
const file = /\.(?:pdf|docx?|xlsx?|pptx?|zip|rar|7z|gz|exe|apk|dmg|png|jpe?g|webp|gif|svg|ico|mp[34]|wav|ogg|webm|csv|txt|xml|json)$/i;

export function navigationURL(raw, base, origin) {
  try {
    const u = new URL(raw, base);
    if (!['http:', 'https:'].includes(u.protocol) || u.origin !== origin || u.username || u.password || u.href.length > 1600) return {reason:'external'};
    let path = decodeURIComponent(u.pathname);
    if (file.test(path)) return {reason:'file'};
    if (action.test(path)) return {reason:'action'};
    for (const [key, value] of [...u.searchParams]) {
      if (/^(utm_|track|ref$|from$|fbclid$|gclid$)/i.test(key)) { u.searchParams.delete(key); continue; }
      if (!navigationKeys.has(key.toLowerCase()) || value.length > 100 || /[<>\r\n]/.test(value)) return {reason:'parameters'};
    }
    if (u.hash && !/^#!?\//.test(u.hash)) u.hash = '';
    if (u.hash) {
      const route = new URL(u.hash.replace(/^#!/, '').replace(/^#/, ''), origin);
      const checked = navigationURL(route.href, origin, origin);
      if (!checked.url) return checked;
      const c = new URL(checked.url);
      u.hash = (u.hash.startsWith('#!') ? '!' : '') + c.pathname + c.search;
    }
    u.searchParams.sort();
    return {url:u.href};
  } catch { return {reason:'invalid'}; }
}

export function settings(input = {}) {
  const integer = (v, min, max, fallback) => Number.isFinite(Number(v)) ? Math.max(min, Math.min(max, Math.floor(Number(v)))) : fallback;
  return {maxPages:integer(input.maxPages, 1, 500, 50), shots:integer(input.shots, 1, 12, 6), delay:integer(input.delay, 1000, 10000, 1500), maxBytes:180 * 1024 * 1024};
}

export function addLinks(job, links, base) {
  const known = new Set([...job.visited, ...job.queue]);
  for (const raw of links) {
    const checked = navigationURL(raw, base, job.origin);
    if (!checked.url) {
      job.skipped[checked.reason] = (job.skipped[checked.reason] || 0) + 1;
      job.skippedExamples ||= [];
      try { const u = new URL(raw, base); if (job.skippedExamples.length < 100 && ['http:','https:'].includes(u.protocol)) job.skippedExamples.push({url:u.origin + u.pathname, reason:checked.reason}); } catch {}
      continue;
    }
    if (known.has(checked.url)) continue;
    if (known.size >= 2000) { job.skipped.queueLimit = (job.skipped.queueLimit || 0) + 1; continue; }
    known.add(checked.url); job.queue.push(checked.url);
  }
}

// Injected in the page's isolated world; does not activate controls or read input values.
export function pageLinks() {
  const anchors = [...document.querySelectorAll('a[href]')];
  return {links:anchors.slice(0, 3000).filter(a => !a.hasAttribute('download') && a.getAttribute('role') !== 'button' && !/nofollow/i.test(a.rel) && (!a.dataset.method || a.dataset.method.toUpperCase() === 'GET')).map(a => a.href), truncated:anchors.length > 3000};
}

export function pagePosition(y) {
  if (Number.isFinite(y)) window.scrollTo({top:y, left:0, behavior:'instant'});
  const scroller = document.scrollingElement || document.documentElement;
  return {x:scrollX, y:scrollY, width:innerWidth, height:innerHeight, documentHeight:scroller.scrollHeight, documentWidth:scroller.scrollWidth};
}
