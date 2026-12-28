// Decoded XML is data only: no APK execution or external entity resolution.
export function androidReport(files, Parser = DOMParser) {
  if (!files.length || files.length > 200) throw new Error('Выберите от 1 до 200 XML-файлов.');
  const result = {format:'mango-android-static-v1', capturedAt:new Date().toISOString(), files:[], package:'', controls:[], tokens:[], strings:[], limitations:['Статические XML не описывают Compose и динамические экраны.', 'Android dp/sp и CSS px не эквивалентны. Ресурсы темы и локали сохраняются отдельно.']};
  let total = 0;
  for (const file of files) {
    total += file.text.length;
    if (file.text.length > 1000000 || total > 8000000) throw new Error('Лимит XML: 1 МБ на файл, 8 МБ всего.');
    if (/<!DOCTYPE|<!ENTITY/i.test(file.text)) throw new Error('DTD и внешние сущности запрещены.');
    const doc = new Parser().parseFromString(file.text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('Некорректный XML: ' + file.name);
    const nodes = doc.getElementsByTagName('*');
    if (nodes.length > 10000) throw new Error('Слишком много элементов XML.');
    result.files.push(file.name);
    if (doc.documentElement.tagName === 'manifest') result.package = doc.documentElement.getAttribute('package') || '';
    for (const node of nodes) {
      const type = node.tagName, source = file.name;
      if (['color','dimen'].includes(type)) result.tokens.push({name:node.getAttribute('name') || '', value:node.textContent.trim(), type, source, unit: /(?:dp|dip|sp|px)$/.exec(node.textContent.trim())?.[0] || null});
      if (type === 'string') result.strings.push({name:node.getAttribute('name') || '', value:node.textContent.trim(), source});
      const attr = n => node.getAttributeNS('http://schemas.android.com/apk/res/android', n) || node.getAttribute('android:' + n) || '';
      const role = androidRole(type);
      if (role || attr('id')) result.controls.push({type, role:role || 'container', id:attr('id'), label:attr('text') || attr('contentDescription'), source});
    }
  }
  return result;
}
export function androidRole(type) {
  const name = type.split('.').pop();
  if (/RadioButton$/.test(name)) return 'radio';
  if (/ToggleButton$/.test(name)) return 'switch';
  if (/Button$/.test(name)) return 'button';
  if (/EditText$/.test(name)) return 'textbox';
  if (/Switch/.test(name)) return 'switch';
  if (/CheckBox/.test(name)) return 'checkbox';
  if (/Spinner/.test(name)) return 'combobox';
  if (/SeekBar/.test(name)) return 'slider';
  if (/RecyclerView|ListView/.test(name)) return 'list';
  return '';
}
export function comparePlatforms(android, web) {
  const counts = controls => controls.reduce((out,c) => {out[c.role] = (out[c.role] || 0) + 1; return out;}, Object.create(null));
  return {androidRoles:counts(android.controls), webRoles:counts(web?.controls || []), androidTokens:android.tokens, webTokens:web?.tokens || {}, interpretation:'Сопоставление ролей и исходных токенов, не оценка визуального совпадения. Android dp/sp и CSS px не пересчитываются; темы и локали требуют отдельной проверки.'};
}
