'use strict';
// 여러 나라 말 화면 글자 만들기: node tools/l10n/gen.js
// 기준은 dist/i18n-en.js(한국어 → 영어). 언어마다 <코드>.txt에 영어 문장 번호별 번역, fn-<코드>.js에 숫자가 들어가는 문장 규칙을 둔다.
// 결과는 dist/i18n-<코드>.js. 영어 문장이 바뀌거나 늘면 extract로 목록을 다시 뽑고 txt에 줄을 더한다(없는 줄은 영어로 나온다).
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const LANGS = { ja: '日本語', es: 'Español', pt: 'Português (Brasil)', de: 'Deutsch', fr: 'Français', zh: '繁體中文', id: 'Bahasa Indonesia', vi: 'Tiếng Việt', th: 'ไทย', hi: 'हिन्दी', ar: 'العربية' };

const box = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'dist/i18n-en.js'), 'utf8'), box);
const EN = box.window.PhotoSokEN;

function sourceList() {
  const list = [], seen = new Set();
  const add = s => { if (!seen.has(s)) { seen.add(s); list.push(s); } };
  Object.values(EN.EXACT).forEach(add);
  EN.RULES.forEach(r => { if (typeof r[1] === 'string') add(r[1]); });
  EN.PHRASES.forEach(p => add(p[1]));
  return list;
}
// 번호는 source-en.txt에 고정한다. 새 영어 문장은 끝에 새 번호로 붙는다(기존 번호는 절대 바뀌지 않음).
const SRC_FILE = path.join(__dirname, 'source-en.txt');
const SRC = fs.existsSync(SRC_FILE) ? fs.readFileSync(SRC_FILE, 'utf8').split('\n').filter(Boolean).map(l => l.slice(l.indexOf('|') + 1)) : [];
{
  const have = new Set(SRC); let added = 0;
  for (const s of sourceList()) if (!have.has(s)) { SRC.push(s); have.add(s); added++; }
  if (added || !fs.existsSync(SRC_FILE)) fs.writeFileSync(SRC_FILE, SRC.map((s, i) => i + '|' + s).join('\n') + '\n');
  if (added) console.log('source-en.txt: new English lines', added);
}
if (process.argv[2] === 'extract') process.exit(0);

const placeholders = s => (s.match(/\$\d/g) || []).sort().join(',');
let failed = false;
for (const [code, name] of Object.entries(LANGS)) {
  const file = path.join(__dirname, code + '.txt');
  if (!fs.existsSync(file)) { console.log('skip', code); continue; }
  const T = new Map(); const nums = new Set();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const i = line.indexOf('|'); const n = +line.slice(0, i); const v = line.slice(i + 1);
    if (nums.has(n)) { console.error(code, 'duplicate line', n); failed = true; }
    nums.add(n);
    if (SRC[n] == null) { console.error(code, 'unknown line', n); failed = true; continue; }
    if (placeholders(SRC[n]) !== placeholders(v)) { console.error(code, 'placeholder mismatch', n, v); failed = true; }
    T.set(SRC[n], v);
  }
  const missing = SRC.filter(s => !T.has(s));
  if (missing.length) console.warn(code, 'missing', missing.length, '(shown in English)');
  const t = s => (T.has(s) ? T.get(s) : s);
  const fnSrc = fs.readFileSync(path.join(__dirname, 'fn-' + code + '.js'), 'utf8');
  const fns = vm.runInNewContext(fnSrc, { C: s => s, window: {} });
  const fnText = splitFns(fnSrc);
  const fnCount = EN.RULES.filter(r => typeof r[1] === 'function').length;
  if (fns.length !== fnCount || fnText.length !== fnCount) { console.error(code, 'rule functions', fns.length, 'need', fnCount); failed = true; continue; }
  let k = 0;
  const rules = EN.RULES.map(([re, rep]) => '    [' + re.toString() + ', ' + (typeof rep === 'string' ? JSON.stringify(t(rep)) : fnText[k++]) + '],');
  const exact = Object.entries(EN.EXACT).map(([ko, en]) => '    ' + JSON.stringify(ko) + ': ' + JSON.stringify(t(en)) + ',');
  const phrases = EN.PHRASES.map(([ko, en]) => '    [' + JSON.stringify(ko) + ', ' + JSON.stringify(t(en)) + '],');
  const out = `'use strict';
// ${name} — tools/l10n/gen.js가 i18n-en.js와 tools/l10n/${code}.txt로 만든 파일. 직접 고치지 말고 txt를 고친 뒤 다시 만든다.
(() => {
  const L = (window.PhotoSokL10N = window.PhotoSokL10N || {});
  const C = s => L[${JSON.stringify(code)}].core(s);
  L[${JSON.stringify(code)}] = { EXACT: {
${exact.join('\n')}
  }, RULES: [
${rules.join('\n')}
  ], PHRASES: [
${phrases.join('\n')}
  ] };
})();
`;
  fs.writeFileSync(path.join(ROOT, 'dist', 'i18n-' + code + '.js'), out);
  console.log(code, 'ok', T.size + '/' + SRC.length);
}
if (failed) process.exit(1);

// fn-<코드>.js는 "[\n(함수),\n(함수),\n]" 모양: 한 줄에 함수 하나
function splitFns(src) { return src.split('\n').map(l => l.trim()).filter(l => l.startsWith('(')).map(l => l.replace(/,$/, '')); }
