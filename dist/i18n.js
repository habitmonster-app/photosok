'use strict';
// 화면 언어: 한국어(기본) / English / 日本語 / Español / Português / Deutsch / Français / 繁體中文 / Bahasa Indonesia.
// 한국어 문구를 그대로 두고, 다른 언어일 때 화면에 보이는 글자를 바꿔 끼운다. 영어는 i18n-en.js, 나머지는 i18n-<코드>.js(tools/l10n/gen.js가 만든다).
// 사용자가 만든 내용(파일 이름, 입력한 글씨)은 바꾸지 않는다.
(() => {
  const KEY = 'photosok-lang';
  const EN = window.PhotoSokEN;
  const L10N = window.PhotoSokL10N || {};
  // 고르는 목록에 보이는 순서와 이름(각 나라 말로). html은 <html lang> 값.
  const LANGS = [
    { code: 'ko', name: '한국어', short: '한', html: 'ko' },
    { code: 'en', name: 'English', short: 'EN', html: 'en' },
    { code: 'ja', name: '日本語', short: '日', html: 'ja' },
    { code: 'zh', name: '繁體中文', short: '繁', html: 'zh-Hant' },
    { code: 'es', name: 'Español', short: 'ES', html: 'es' },
    { code: 'pt', name: 'Português', short: 'PT', html: 'pt-BR' },
    { code: 'de', name: 'Deutsch', short: 'DE', html: 'de' },
    { code: 'fr', name: 'Français', short: 'FR', html: 'fr' },
    { code: 'id', name: 'Bahasa Indonesia', short: 'ID', html: 'id' },
    { code: 'vi', name: 'Tiếng Việt', short: 'VI', html: 'vi' },
    { code: 'th', name: 'ไทย', short: 'TH', html: 'th' },
    { code: 'hi', name: 'हिन्दी', short: 'HI', html: 'hi' },
    { code: 'ar', name: 'العربية', short: 'AR', html: 'ar', rtl: true },
  ].filter(l => l.code === 'ko' || l.code === 'en' || L10N[l.code]);
  const known = c => LANGS.some(l => l.code === c);
  const dictOf = c => (c === 'en' ? EN : L10N[c]);
  // 폰 언어로 처음 언어 정하기. 중국어는 번체(대만·홍콩·마카오)만, 간체는 영어로.
  function fromPhone() {
    const list = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'ko']);
    for (const raw of list) {
      const t = String(raw || '').toLowerCase();
      const base = t.split(/[-_]/)[0];
      if (base === 'zh') { if (/hant|tw|hk|mo/.test(t)) return known('zh') ? 'zh' : 'en'; return 'en'; }
      const c = base === 'in' ? 'id' : base;
      if (known(c)) return c;
    }
    return 'en';
  }
  const HANGUL = /[가-힣]/;
  const SKIP = '.filename, #compareName, textarea, input, script, style, .no-i18n';
  const ATTRS = ['aria-label', 'placeholder', 'title', 'alt'];
  const orig = new WeakMap();
  let lang = 'ko';
  try { lang = localStorage.getItem(KEY) || fromPhone(); } catch (_) { try { lang = fromPhone(); } catch (__) {} }
  if (!known(lang)) lang = 'ko';
  let D = dictOf(lang) || EN;

  function tr(text) {
    const lead = text.match(/^\s*/)[0], tail = text.match(/\s*$/)[0];
    const t = text.trim();
    if (!t || !HANGUL.test(t)) return text;
    return lead + one(core(t)) + tail;
  }
  // 숫자 1 뒤 복수형 고치기("1 photos" → "1 photo"). 규칙 하나로 여러 숫자를 받는 문장이 많아서 결과에서 바꾼다.
  const ONE = {
    en: 'photos:photo videos:video months:month years:year pages:page faces:face days:day stickers:sticker periods:period groups:group tries:try cleanups:cleanup minutes:minute',
    es: 'fotos:foto páginas:página días:día videos:video meses:mes años:año caras:cara minutos:minuto periodos:periodo grupos:grupo intentos:intento limpiezas:limpieza',
    pt: 'fotos:foto páginas:página dias:dia vídeos:vídeo meses:mês anos:ano rostos:rosto minutos:minuto períodos:período grupos:grupo tentativas:tentativa limpezas:limpeza figurinhas:figurinha',
    de: 'Fotos:Foto Seiten:Seite Videos:Video Tage:Tag Monate:Monat Jahre:Jahr Jahren:Jahr Gesichter:Gesicht Zeiträumen:Zeitraum Minuten:Minute',
    fr: 'photos:photo pages:page jours:jour vidéos:vidéo ans:an visages:visage stickers:sticker périodes:période groupes:groupe essais:essai nettoyages:nettoyage minutes:minute',
  };
  const ONE_MAP = {};
  for (const [c, list] of Object.entries(ONE)) ONE_MAP[c] = Object.fromEntries(list.split(' ').map(x => x.split(':')));
  function one(s) {
    const maps = [ONE_MAP[lang], lang === 'en' ? null : ONE_MAP.en].filter(Boolean);
    if (!maps.length || !/(^|[^\d.,:\/])1 /.test(s)) return s;
    return s.replace(/(^|[^\d.,:\/])1 (\p{L}+)(?![\p{L}\d])/gu, (m, pre, w) => { for (const M of maps) if (M[w]) return pre + '1 ' + M[w]; return m; });
  }
  function core(t) { return coreIn(D, t); }
  function coreIn(X, t) {
    if (X.EXACT[t] != null) return X.EXACT[t];
    for (const [re, rep] of X.RULES) {
      const m = t.match(re);
      if (m) return typeof rep === 'function' ? rep(...m) : t.replace(re, rep);
    }
    for (const sep of [' · ', ' → ', '. ']) {
      if (t.includes(sep)) {
        const parts = t.split(sep);
        if (parts.length > 1 && parts.every(Boolean)) return parts.map(p => coreIn(X, p.trim())).join(sep);
      }
    }
    let out = t;
    for (const [k, v] of X.PHRASES) out = out.split(k).join(v);
    // 그 언어에 없는 새 문구는 한국어 대신 영어로
    if (X !== EN && HANGUL.test(out)) { const e = coreIn(EN, t); if (!HANGUL.test(e) || e !== t) return e; }
    return out;
  }

  EN.core = t => coreIn(EN, t);
  for (const l of LANGS) if (L10N[l.code]) { const X = L10N[l.code]; X.core = t => coreIn(X, t); }
  function skip(node) { const el = node.nodeType === 1 ? node : node.parentElement; return !el || !!el.closest(SKIP); }
  function doText(node) {
    if (skip(node)) return;
    const cur = node.nodeValue;
    if (lang !== 'ko') {
      if (!HANGUL.test(cur)) return;
      orig.set(node, cur);
      const next = tr(cur);
      if (next !== cur) node.nodeValue = next;
    } else if (orig.has(node)) {
      node.nodeValue = orig.get(node); orig.delete(node);
    }
  }
  function doAttrs(el) {
    if (el.closest('script, style, .no-i18n')) return;
    for (const a of ATTRS) {
      const store = 'data-ko-' + a;
      if (lang !== 'ko') {
        const v = el.getAttribute(a);
        if (v && HANGUL.test(v)) { const next = tr(v); if (next !== v) { el.setAttribute(store, v); el.setAttribute(a, next); } }
      } else if (el.hasAttribute(store)) { el.setAttribute(a, el.getAttribute(store)); el.removeAttribute(store); }
    }
  }
  function walk(root) {
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1) return;
    doAttrs(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let n; while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }
  let busy = false;
  const mo = new MutationObserver(list => {
    if (busy || lang === 'ko') return;
    busy = true;
    try {
      for (const m of list) {
        if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes') doAttrs(m.target);
        else m.addedNodes.forEach(walk);
      }
    } finally { busy = false; }
  });

  const TITLE_EN = 'Photo Butler · Shrink photos & PDFs on your phone';
  const TITLES = {
    ja: 'Photo Butler · 写真とPDFをスマホで軽く', zh: 'Photo Butler · 在手機上壓縮照片與 PDF',
    es: 'Photo Butler · Reduce fotos y PDF en tu móvil', pt: 'Photo Butler · Reduza fotos e PDFs no celular',
    de: 'Photo Butler · Fotos & PDFs am Handy verkleinern', fr: 'Photo Butler · Réduisez photos et PDF sur votre téléphone',
    id: 'Photo Butler · Kecilkan foto & PDF di HP',
    vi: 'Photo Butler · Giảm dung lượng ảnh & PDF trên điện thoại', th: 'Photo Butler · ย่อขนาดรูปและ PDF บนมือถือ',
    hi: 'Photo Butler · फ़ोन पर फ़ोटो और PDF छोटे करें', ar: 'Photo Butler · صغّر الصور وملفات PDF على هاتفك',
  };
  const titleKo = document.title;
  // 이름 칸·워터마크처럼 사용자가 고칠 수 있는 기본 글자는, 아직 기본값일 때만 언어에 맞춰 바꾼다.
  const defaultName = c => (c === 'ko' ? '제출서류' : coreIn(dictOf(c), '제출서류'));
  const allDefaultNames = () => LANGS.map(l => defaultName(l.code));
  function apply() {
    const info = LANGS.find(l => l.code === lang) || LANGS[0];
    D = dictOf(lang) || EN;
    document.documentElement.lang = info.html;
    document.documentElement.dir = info.rtl ? 'rtl' : 'ltr';
    // 앱(아이폰·안드로이드)의 저장 카드·확인 창도 같은 언어로
    try { if (window.PhotoSokNative && typeof window.PhotoSokNative.setLang === 'function') window.PhotoSokNative.setLang(lang); } catch (_) {}
    document.title = lang === 'ko' ? titleKo : (TITLES[lang] || TITLE_EN);
    busy = true;
    try {
      // 다른 언어에서 바로 바꿀 때: 먼저 한국어로 되돌린 뒤 새 언어로
      const keep = lang; lang = 'ko'; walk(document.body); lang = keep;
      if (lang !== 'ko') walk(document.body);
    } finally { busy = false; }
    const name = document.getElementById('pdfName');
    if (name && allDefaultNames().includes(name.value)) name.value = defaultName(lang);
    const btn = document.getElementById('langToggle');
    if (btn) { btn.textContent = info.short; btn.setAttribute('aria-label', 'Language · 언어 · ' + info.name); btn.setAttribute('aria-haspopup', 'menu'); }
  }
  function set(next) {
    lang = known(next) ? next : 'ko';
    try { localStorage.setItem(KEY, lang); } catch (_) {}
    closeMenu();
    apply();
  }
  // 언어 고르기 메뉴: 위쪽 버튼을 누르면 각 나라 말로 된 목록이 뜬다.
  let menu = null;
  function closeMenu() { if (menu) { menu.remove(); menu = null; document.removeEventListener('pointerdown', outside, true); } }
  function outside(e) { if (menu && !menu.contains(e.target) && e.target.id !== 'langToggle') closeMenu(); }
  function openMenu(btn) {
    if (menu) { closeMenu(); return; }
    menu = document.createElement('div');
    menu.className = 'lang-menu no-i18n'; menu.setAttribute('role', 'menu');
    for (const l of LANGS) {
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(l.code === lang)); b.lang = l.html;
      b.textContent = l.name; b.onclick = () => set(l.code);
      menu.appendChild(b);
    }
    document.body.appendChild(menu);
    const r = btn.getBoundingClientRect();
    menu.style.top = Math.round(r.bottom + 8) + 'px';
    menu.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + 'px';
    document.addEventListener('pointerdown', outside, true);
    const cur = menu.querySelector('[aria-checked="true"]'); if (cur) cur.focus();
  }
  function start() {
    const btn = document.getElementById('langToggle');
    if (btn) btn.onclick = () => openMenu(btn);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
    mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    apply();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  // 앱이 만드는 파일 이름(사진집사_…, _꾸미기 …)은 한국어가 아닐 때 영어로. 사용자가 고른 원래 파일 이름은 그대로 둔다.
  const FILE_WORDS = [
    [/(\d+)장\.zip$/, '$1_photos.zip'], [/사진집사/g, 'PhotoButler'], [/_샘플서류_/g, '_sample_doc_'], [/_샘플_풍경/g, '_sample'], [/_규격/g, '_size'],
    [/_꾸미기/g, '_decorated'], [/_보정/g, '_fixed'], [/_흰배경/g, '_white_bg'], [/_배경/g, '_bg'], [/_가림/g, '_hidden'],
    [/_인화용/g, '_print'], [/_선명/g, '_sharp'], [/_스티커/g, '_sticker'], [/_글씨/g, '_text'], [/_촬영/g, '_camera'], [/_파일/g, '_file'],
  ];
  function fileName(name) {
    if (lang === 'ko' || !name) return name;
    let out = String(name);
    for (const [re, rep] of FILE_WORDS) out = out.replace(re, rep);
    return out;
  }
  window.PhotoSokLang = Object.freeze({ get: () => lang, set, list: () => LANGS.map(l => l.code), t: s => lang === 'ko' ? s : tr(s), fileName });
  window.photoSokFileName = n => fileName(n);
})();
