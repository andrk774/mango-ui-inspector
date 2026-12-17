import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, isPngDataUrl, controlsCSV, renderHTML } from '../extension/report.js';

test('HTML escapes page-controlled content and accepts only PNG data images', () => {
  assert.equal(escapeHtml('<img src="x">&\''), '&lt;img src=&quot;x&quot;&gt;&amp;&#39;');
  assert.equal(isPngDataUrl('https://example.com/tracker.png'), false);
  assert.equal(isPngDataUrl('data:image/svg+xml,<svg onload=alert(1)>'), false);
  assert.equal(isPngDataUrl('data:image/png;base64,aGVsbG8='), true);
  const html = renderHTML({
    page: { title: '<script>alert(1)</script>', url: 'https://example.com/', viewport: { width: 400, height: 800 } },
    coverage: {}, tokens: {}, variables: [], components: [], assets: [], limitations: [],
    controls: [{ label: '<img src=x onerror=alert(1)>', style: {}, bounds: {} }],
  }, 'https://example.com/tracker.png');
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('tracker.png'));
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(html.includes('Кнопки, поля и навигация'));
});

test('CSV preserves Unicode and neutralizes spreadsheet formulas', () => {
  const labels = ['=1+1', '+SUM(A1)', '-2+3', '@example', '\t=1', '  =2', 'Кнопка, "Отправить"'];
  const csv = controlsCSV({ controls: labels.map(label => ({ label, bounds: {} })) });
  assert.ok(csv.startsWith('\uFEFF'));
  for (const label of labels.slice(0, 6)) assert.ok(csv.includes(`"'${label}"`));
  assert.ok(csv.includes('"Кнопка, ""Отправить"""'));
});
