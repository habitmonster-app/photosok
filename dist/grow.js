'use strict';
// 성장·추억 앨범(1.38): 아이·반려동물·커플·나/기타 앨범마다 기준 날짜(생일, 데려온 날, 처음 만난 날, 시작한 날)를 넣으면
// 휴대폰 사진을 찍은 날짜로 "N개월"별로 나눠 보여 주고, 고른 사진으로 포토북 PDF(표지 + 개월별 페이지)를 만든다.
// 종류(type)는 문구만 바꾼다(정리 방식은 같다). 예전에 만든 앨범은 type 이 없으면 아이(kid).
// - 사진은 휴대폰 밖으로 보내지 않는다. 고른 사진은 번호(id)와 찍은 날짜만 이 기기(localStorage)에 적어 둔다.
// - 갤러리 목록은 앱의 /media/list/since/<생일 밀리초>.json (안드로이드 MainActivity, 아이폰 PhotoLibrary).
// - 앱(안드로이드·아이폰)에서만 보인다. 웹에는 갤러리 목록이 없어서 처음 화면 칸을 숨긴다.
// - 0~23개월은 한 달씩, 두 돌부터는 한 해씩(만 N살) 묶는다.
(() => {
  const $ = id => document.getElementById(id);
  const bridge = window.PhotoSokNative;
  const MEDIA = new URL('../media/', document.baseURI).href;
  const KEY = 'photosok-grow';
  const MAX_PHOTOS = 600, AUTO_PER = 4, MAX_PAGES = 160, MAX_KIDS = 6;
  const T = s => (window.PhotoSokLang ? window.PhotoSokLang.t(s) : s);
  const inApp = () => !!(bridge && typeof bridge.mediaStatus === 'function');
  const status = () => { try { return inApp() ? bridge.mediaStatus() : 'web'; } catch (_) { return 'web'; } };
  const allowed = () => { const s = status(); return s === 'granted' || s === 'partial'; };
  const IOS = document.documentElement.classList.contains('ios-app');
  const isShot = p => !!p.shot || /screenshot/i.test((p.path || '') + ' ' + (p.album || '') + ' ' + (p.name || ''));
  const isCamera = p => /(^|\/)DCIM\/Camera(\/|$)|^Camera$/i.test(p.path || p.album || '');
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

  // ---- 저장 ----
  // { kids: [{ id, name, birth: 'YYYY-MM-DD', photos: [{ id, date }], notes: { 섹션: 글 }, cover: id|null }], cur: id }
  function load() {
    try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); if (v && Array.isArray(v.kids)) return v; } catch (_) {}
    return { kids: [], cur: null };
  }
  let data = load();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (_) {} };
  const kid = () => data.kids.find(k => k.id === data.cur) || data.kids[0] || null;

  // ---- 앨범 종류: 날짜 이름과 개월 문구만 다르다 ----
  const TYPES = {
    kid: { label: '아이', icon: 'i-baby', date: '생일', ph: '예: 지안', first: '태어난 첫 달', one: '첫 돌', age: n => `생후 ${n}개월`, year: n => `만 ${n}살`, since: d => `${d} 태어남`, title: n => `${n}의 성장 앨범` },
    pet: { label: '반려동물', icon: 'i-paw', date: '생일 또는 데려온 날', ph: '예: 콩이', first: '처음 만난 달', one: '함께한 1년', age: n => `함께한 지 ${n}개월`, year: n => `만 ${n}년`, since: d => `${d}부터 함께`, title: n => `${n}의 성장 앨범` },
    couple: { label: '커플', icon: 'i-heart', date: '처음 만난 날', ph: '예: 우리 둘', first: '처음 만난 달', one: '1주년', age: n => `만난 지 ${n}개월`, year: n => `만 ${n}년`, since: d => `${d}부터 함께`, title: n => `${n}의 추억 앨범` },
    other: { label: '나·기타', icon: 'i-image', date: '시작한 날', ph: '예: 운동 기록, 우리 집', first: '첫 달', one: '1년', age: n => `시작한 지 ${n}개월`, year: n => `만 ${n}년`, since: d => `${d} 시작`, title: n => `${n}의 추억 앨범` },
  };
  const typeOf = k => TYPES[k?.type] || TYPES.kid;

  // ---- 나이 계산 ----
  const birthOf = k => { const [y, m, d] = k.birth.split('-').map(Number); return new Date(y, m - 1, d); };
  function addMonths(b, n) {
    const d = new Date(b.getFullYear(), b.getMonth() + n, 1);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(b.getDate(), last));
    return d;
  }
  function monthsOld(b, t) {
    const at = new Date(t);
    let m = (at.getFullYear() - b.getFullYear()) * 12 + at.getMonth() - b.getMonth();
    if (at < addMonths(b, m)) m--;
    return m;
  }
  // 섹션 번호: 0~23 = 개월, 102 = 만 2살, 103 = 만 3살 …
  const sectionOf = (b, t) => { const m = monthsOld(b, t); return m < 0 ? -1 : m < 24 ? m : 100 + Math.floor(m / 12); };
  function sectionLabel(s, k = kid()) {
    const t = typeOf(k);
    if (s >= 100) return t.year(s - 100);
    if (s === 0) return t.first;
    if (s === 12) return `12개월 · ${t.one}`;
    return `${s}개월`;
  }
  function sectionRange(b, s) {
    const from = s >= 100 ? (s - 100) * 12 : s, len = s >= 100 ? 12 : 1;
    const start = addMonths(b, from), end = addMonths(b, from + len); end.setDate(end.getDate() - 1);
    return [start, end];
  }
  const ymd = t => { const d = new Date(t); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };
  const rangeText = (b, s) => { const [a, z] = sectionRange(b, s); return `${ymd(a)} ~ ${ymd(z)}`; };
  function group(b, photos) {
    const by = new Map();
    for (const p of photos) { const s = sectionOf(b, p.date); if (s < 0) continue; if (!by.has(s)) by.set(s, []); by.get(s).push(p); }
    for (const list of by.values()) list.sort((x, y) => x.date - y.date);
    return [...by.entries()].sort((x, y) => x[0] - y[0]);
  }

  // ---- 갤러리 목록 ----
  let gallery = null, galleryFor = '', galleryLoading = null;
  async function loadGallery(k, force) {
    const key = k.id + '|' + k.birth;
    if (!force && gallery && galleryFor === key) return gallery;
    if (galleryLoading && galleryFor === key) return galleryLoading;
    galleryFor = key;
    galleryLoading = (async () => {
      const r = await fetch(MEDIA + 'list/since/' + birthOf(k).getTime() + '.json');
      if (!r.ok) throw new Error(r.status);
      const list = (await r.json()).filter(p => p.w > 0 && !p.mine);
      gallery = list;
      // 갤러리에서 지워진 사진은 앨범에서도 뺀다(목록을 다 받은 때만: 15,000장 넘으면 뒤쪽이 잘릴 수 있다).
      if (list.length < 15000 && k.photos.length) {
        const have = new Set(list.map(p => p.id));
        const before = k.photos.length;
        k.photos = k.photos.filter(p => have.has(p.id));
        if (k.cover && !have.has(k.cover)) k.cover = null;
        if (k.photos.length !== before) save();
      }
      return list;
    })();
    try { return await galleryLoading; } finally { galleryLoading = null; }
  }

  // ---- 화면 ----
  let dialog = null, view = 'timeline', marked = new Set(), pick = null, book = null, notice = '', building = null;
  function build() {
    dialog = document.createElement('dialog');
    dialog.id = 'growDialog'; dialog.className = 'fullsheet';
    dialog.innerHTML = `
      <div class="fs-head"><button type="button" class="icon-button" id="growClose" aria-label="앨범 닫기"><svg><use href="#i-back"/></svg></button><h2 id="growTitle">아이 성장 앨범</h2></div>
      <div class="fs-body" id="growBody"></div>
      <div class="fs-bar" id="growBar" hidden></div>`;
    document.body.append(dialog);
    $('growClose').onclick = back;
    dialog.addEventListener('cancel', e => { if (view !== 'timeline' || building) { e.preventDefault(); back(); } });
  }
  function back() {
    if (building) { building.stop = true; return; }
    if (view === 'pick' || view === 'book' || (view === 'form' && data.kids.length)) { view = 'timeline'; pick = null; render(); return; }
    dialog.close();
  }
  function setBar(html) { const bar = $('growBar'); bar.hidden = !html; bar.innerHTML = html || ''; return bar; }
  function setTitle(text, isName) { const h = $('growTitle'); h.textContent = text; h.classList.toggle('no-i18n', !!isName); }
  function render() {
    const body = $('growBody'); body.replaceChildren(); setBar('');
    const k = kid();
    if (!k && view !== 'form') view = 'intro';
    if (view === 'intro') return renderIntro(body);
    if (view === 'form') return renderForm(body);
    if (!allowed()) return renderPermission(body);
    if (view === 'pick') return renderPick(body);
    if (view === 'book') return renderBook(body);
    renderTimeline(body);
  }
  function showNotice(body) {
    if (!notice) return;
    const n = el(`<p class="gr-notice" role="status"></p>`); n.textContent = notice; body.prepend(n); notice = '';
  }

  function renderIntro(body) {
    setTitle('성장·추억 앨범');
    body.append(el(`<div class="fs-empty"><div class="fs-badge gr-badge"><svg><use href="#i-heart"/></svg></div><h3>소중한 사진, 개월별로 한눈에</h3>
      <p>아이 생일, 반려동물을 데려온 날, 처음 만난 날처럼 기준 날짜만 넣으면 휴대폰 사진을 찍은 날짜로 개월별로 나눠 드려요. 골라 둔 사진은 포토북 PDF로 만들 수 있어요.</p>
      <ul class="fs-points"><li>사진은 휴대폰 밖으로 보내지 않아요.</li><li>0~23개월은 한 달씩, 그 뒤로는 한 해씩 정리해요.</li><li>포토북은 PDF로 저장해서 인화소에 맡기거나 집에서 인쇄해요.</li></ul>
      <button type="button" class="primary fs-main" id="growStart">앨범 만들기</button></div>`));
    $('growStart').onclick = () => { view = 'form'; formFor = null; formType = null; render(); };
  }

  let formFor = null, formType = null;
  function renderForm(body) {
    const k = formFor ? data.kids.find(x => x.id === formFor) : null;
    setTitle(k ? '앨범 정보 고치기' : '새 앨범');
    let type = k?.type || formType || 'kid';
    const today = new Date(); const max = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    body.append(el(`<form class="gr-form" id="growForm" autocomplete="off">
      <p class="field-label">어떤 앨범인가요?</p>
      <div class="fs-row gr-types">${Object.entries(TYPES).map(([v, t]) => `<button type="button" class="chip${v === type ? ' on' : ''}" data-v="${v}"><svg><use href="#${t.icon}"/></svg>${t.label}</button>`).join('')}</div>
      <label class="field-label" for="growName">이름 (애칭도 좋아요)</label>
      <input id="growName" maxlength="20" required placeholder="${typeOf({ type }).ph}" value="${k ? esc(k.name) : ''}">
      <label class="field-label" for="growBirth" id="growDateLabel">${typeOf({ type }).date}</label>
      <input id="growBirth" type="date" required min="1990-01-01" max="${max}" value="${k ? k.birth : ''}">
      <p class="fs-note">이름과 날짜는 이 휴대폰에만 저장돼요. 날짜는 개월 수를 셀 때만 써요.</p>
      ${k ? '<button type="button" class="text-button muted gr-remove" id="growRemove">이 앨범 지우기</button>' : ''}
    </form>`));
    $('growForm').querySelectorAll('.gr-types .chip').forEach(c => c.onclick = () => {
      type = c.dataset.v; formType = type;
      $('growForm').querySelectorAll('.gr-types .chip').forEach(x => x.classList.toggle('on', x === c));
      $('growDateLabel').textContent = T(TYPES[type].date); $('growName').placeholder = T(TYPES[type].ph);
    });
    const bar = setBar(`<button type="button" class="primary fs-main" id="growSave">${k ? '저장' : '앨범 만들기'}</button>`);
    const submit = () => {
      const name = $('growName').value.trim(), birth = $('growBirth').value;
      if (!name) { $('growName').focus(); window.toast?.('이름을 적어 주세요.', true); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || birth > max) { $('growBirth').focus(); window.toast?.(birth > max ? '오늘이나 그 전 날짜를 골라 주세요.' : '날짜를 골라 주세요.', true); return; }
      if (k) {
        if (k.birth !== birth) gallery = null;
        k.name = name; k.birth = birth; k.type = type;
      } else {
        const id = 'k' + Date.now().toString(36);
        data.kids.push({ id, type, name, birth, photos: [], notes: {}, cover: null });
        data.cur = id;
      }
      save(); view = 'timeline'; marked.clear(); render();
    };
    $('growForm').onsubmit = e => { e.preventDefault(); submit(); };
    bar.querySelector('#growSave').onclick = submit;
    // 확인 창(confirm) 대신 두 번 누르기: 아이폰 웹뷰는 confirm 창을 띄우지 않는다.
    if (k) $('growRemove').onclick = e => {
      if (!e.currentTarget.dataset.sure) { e.currentTarget.dataset.sure = '1'; e.currentTarget.textContent = '한 번 더 누르면 지워요 (휴대폰 사진은 그대로)'; return; }
      data.kids = data.kids.filter(x => x.id !== k.id);
      data.cur = data.kids[0]?.id || null; save();
      view = data.kids.length ? 'timeline' : 'intro'; render();
    };
    if (!k) setTimeout(() => $('growName')?.focus(), 50);
  }

  let mediaBlocked = false;
  function renderPermission(body) {
    setTitle(kid().name, true);
    body.append(el(`<div class="fs-empty"><div class="fs-badge gr-badge"><svg><use href="#i-image"/></svg></div><h3>사진을 보려면 허용이 필요해요</h3>
      <p>찍은 날짜로 사진을 개월별로 나누려면 휴대폰 사진을 살펴봐야 해요. 사진은 휴대폰 밖으로 보내지 않아요.</p>
      <button type="button" class="primary fs-main" id="growAllow">${mediaBlocked ? '설정에서 허용하기' : '사진 접근 허용하기'}</button></div>`));
    $('growAllow').onclick = () => mediaBlocked ? bridge.openAppSettings() : bridge.requestMedia();
  }
  window.addEventListener('photosok-media', e => { mediaBlocked = !!e.detail?.blocked; if (dialog?.open) render(); });

  // 앨범 고르기 줄(여러 앨범)
  function kidRow(k) {
    const row = el(`<div class="fs-row gr-kids"></div>`);
    for (const x of data.kids) {
      const b = el(`<button type="button" class="chip no-i18n${x.id === k.id ? ' on' : ''}"></button>`);
      b.textContent = x.name;
      b.onclick = () => { if (x.id === data.cur) return; data.cur = x.id; save(); marked.clear(); gallery = null; render(); };
      row.append(b);
    }
    const edit = el(`<button type="button" class="chip">정보 고치기</button>`);
    edit.onclick = () => { formFor = k.id; view = 'form'; render(); };
    row.append(edit);
    if (data.kids.length < MAX_KIDS) {
      const add = el(`<button type="button" class="chip">＋ 새 앨범</button>`);
      add.onclick = () => { formFor = null; formType = null; view = 'form'; render(); };
      row.append(add);
    }
    return row;
  }

  function renderTimeline(body) {
    const k = kid(); const b = birthOf(k);
    setTitle(k.name, true);
    body.append(kidRow(k));
    const age = Math.max(0, monthsOld(b, Date.now()));
    body.append(el(`<div class="fs-summary"><strong>${k.photos.length}장</strong><span>${typeOf(k).age(age)} · ${typeOf(k).since(ymd(b))}</span></div>`));
    showNotice(body);
    loadGallery(k).catch(() => {}); // 아이폰은 목록을 한 번 받아야 썸네일 번호를 안다
    if (!k.photos.length) {
      body.append(el(`<div class="gr-start">
        <p>아직 고른 사진이 없어요. 달마다 몇 장씩 자동으로 골라 드릴까요?</p>
        <button type="button" class="primary fs-main" id="growAuto">달마다 4장씩 자동으로 고르기</button>
        <button type="button" class="small-button gr-wide" id="growPick">직접 고르기</button></div>`));
      $('growAuto').onclick = autoFill;
      $('growPick').onclick = openPick;
      return;
    }
    const acts = el(`<div class="gr-acts"><button type="button" class="small-button" id="growPick"><svg><use href="#i-plus"/></svg>사진 고르기</button><button type="button" class="small-button" id="growAuto"><svg><use href="#i-sparkle"/></svg>빈 달 자동으로 채우기</button></div>`);
    body.append(acts);
    $('growPick').onclick = openPick; $('growAuto').onclick = autoFill;
    body.append(el(`<p class="fs-note">사진을 누르면 앨범에서 뺄 수 있어요. 한 장만 고르면 표지로 정할 수 있어요.</p>`));
    const cover = coverId(k);
    for (const [s, list] of group(b, k.photos)) {
      const g = el(`<section class="gr-sec"><div class="gr-sec-head"><h3>${sectionLabel(s)}</h3><span>${rangeText(b, s)} · ${list.length}장</span></div>
        <input class="gr-memo" maxlength="60" placeholder="한 줄 메모 (포토북에 들어가요)"><div class="fs-grid"></div></section>`);
      const memo = g.querySelector('.gr-memo');
      memo.value = k.notes[s] || '';
      memo.onchange = () => { const v = memo.value.trim(); if (v) k.notes[s] = v; else delete k.notes[s]; save(); };
      const grid = g.querySelector('.fs-grid');
      for (const p of list) {
        const cell = el(`<button type="button" class="fs-cell del${marked.has(p.id) ? ' on' : ''}" data-id="${p.id}"><img loading="lazy" decoding="async" alt="" src="${MEDIA}thumb/${p.id}/200">${p.id === cover ? '<span class="fs-star">표지</span>' : `<span class="fs-size">${ymd(p.date).slice(5)}</span>`}<span class="fs-check" aria-hidden="true"></span></button>`);
        cell.onclick = () => { if (marked.has(p.id)) marked.delete(p.id); else marked.add(p.id); cell.classList.toggle('on', marked.has(p.id)); timelineBar(); };
        cell.querySelector('img').onerror = function () { this.style.visibility = 'hidden'; };
        grid.append(cell);
      }
      body.append(g);
    }
    timelineBar();
  }
  function timelineBar() {
    const k = kid();
    if (!marked.size) {
      const bar = setBar(`<button type="button" class="primary fs-main" id="growBook"><svg><use href="#i-pdf"/></svg>포토북 만들기</button>`);
      bar.querySelector('#growBook').onclick = () => { view = 'book'; book = null; render(); };
      return;
    }
    const bar = setBar(`<div class="gr-barrow">${marked.size === 1 ? '<button type="button" class="small-button" id="growCover">표지로 하기</button>' : ''}<button type="button" class="small-button" id="growUnmark">취소</button><button type="button" class="primary" id="growRemovePh">${marked.size}장 빼기</button></div>`);
    bar.querySelector('#growUnmark').onclick = () => { marked.clear(); render(); };
    bar.querySelector('#growRemovePh').onclick = () => {
      k.photos = k.photos.filter(p => !marked.has(p.id));
      if (k.cover && marked.has(k.cover)) k.cover = null;
      marked.clear(); save(); render();
    };
    const c = bar.querySelector('#growCover');
    if (c) c.onclick = () => { k.cover = [...marked][0]; marked.clear(); save(); render(); };
  }
  const coverId = k => (k.cover && k.photos.some(p => p.id === k.cover) ? k.cover : (k.photos[0] && [...k.photos].sort((a, b) => a.date - b.date)[0].id) || null);

  // ---- 자동으로 고르기: 사진이 없는 달마다 4장, 한 달 안에서 고르게 퍼지게(같은 순간 연사는 피한다) ----
  async function autoFill() {
    const k = kid(); const b = birthOf(k);
    const btn = $('growAuto'); if (btn) { btn.disabled = true; btn.textContent = T('사진을 살펴보는 중…'); }
    let list;
    try { list = await loadGallery(k); } catch (_) { notice = '사진 목록을 읽지 못했어요. 다시 시도해 주세요.'; render(); return; }
    const filled = new Set(k.photos.map(p => sectionOf(b, p.date)));
    const have = new Set(k.photos.map(p => p.id));
    let added = 0, months = 0;
    for (const [s, all] of group(b, list.filter(p => !isShot(p) && Math.min(p.w, p.h) >= 400 && !have.has(p.id)))) {
      if (filled.has(s)) continue;
      const cam = all.filter(isCamera);
      const pool = cam.length >= AUTO_PER ? cam : all;
      const per = s >= 100 ? AUTO_PER * 2 : AUTO_PER; // 한 해 묶음은 8장
      const chosen = [];
      for (let i = 0; i < pool.length && chosen.length < per; i++) {
        const p = pool[Math.floor((chosen.length + 0.5) * pool.length / per)] || pool[i];
        if (chosen.some(c => c.id === p.id || Math.abs(c.date - p.date) < 30 * 60e3)) { const alt = pool.find(q => !chosen.some(c => c.id === q.id || Math.abs(c.date - q.date) < 30 * 60e3)); if (!alt) break; chosen.push(alt); } else chosen.push(p);
      }
      if (k.photos.length + chosen.length > MAX_PHOTOS) break;
      for (const p of chosen) k.photos.push({ id: p.id, date: p.date });
      added += chosen.length; if (chosen.length) months++;
    }
    save();
    notice = added ? `${months}개 묶음에서 사진 ${added}장을 골랐어요. 마음에 안 드는 사진은 눌러서 빼 주세요.`
      : list.length ? '새로 고를 사진이 없어요. 모든 달에 이미 사진이 있어요.' : '그 날짜 뒤에 찍은 사진을 찾지 못했어요. 날짜를 확인해 주세요.';
    view = 'timeline'; render();
  }

  // ---- 직접 고르기: 위에 개월 칸, 아래에 그 기간 사진 ----
  function openPick() {
    const k = kid();
    pick = { sel: new Set(k.photos.map(p => p.id)), dates: new Map(k.photos.map(p => [p.id, p.date])), sec: null, shots: false };
    view = 'pick'; render();
  }
  async function renderPick(body) {
    const k = kid(); const b = birthOf(k);
    setTitle('사진 고르기');
    body.append(el(`<p class="fs-loading">사진을 살펴보는 중…</p>`));
    let list;
    try { list = await loadGallery(k); } catch (_) { body.replaceChildren(el(`<p class="fs-loading">사진 목록을 읽지 못했어요. 다시 시도해 주세요.</p>`)); return; }
    if (view !== 'pick') return;
    body.replaceChildren();
    const groups = group(b, list.filter(p => pick.shots || !isShot(p)));
    if (!groups.length) { body.append(el(`<div class="fs-empty"><h3>그 날짜 뒤에 찍은 사진이 없어요</h3><p>날짜가 맞는지 확인해 주세요. 사진 접근을 일부만 허용했다면 더 허용해 주세요.</p></div>`)); return; }
    if (pick.sec == null || !groups.some(g => g[0] === pick.sec)) pick.sec = (groups.find(g => !g[1].some(p => pick.sel.has(p.id))) || groups[0])[0];
    const tabs = el(`<div class="gr-tabs" role="tablist"></div>`);
    for (const [s, ps] of groups) {
      const n = ps.filter(p => pick.sel.has(p.id)).length;
      const t = el(`<button type="button" role="tab" class="chip${s === pick.sec ? ' on' : ''}${n ? ' has' : ''}">${sectionLabel(s).split(' · ')[0]}${n ? ` <b class="no-i18n">${n}</b>` : ''}</button>`);
      t.onclick = () => { pick.sec = s; renderPick($('growBody')); };
      tabs.append(t);
    }
    body.append(tabs);
    const [, cur] = groups.find(g => g[0] === pick.sec);
    const head = el(`<div class="fs-selrow"><span>${rangeText(b, pick.sec)} · ${cur.length}장</span><button type="button" class="link-button" id="growShots">${pick.shots ? '스크린샷 빼고 보기' : '스크린샷도 보기'}</button></div>`);
    body.append(head);
    $('growShots').onclick = () => { pick.shots = !pick.shots; renderPick($('growBody')); };
    const grid = el(`<div class="fs-grid"></div>`);
    for (const p of cur) {
      const cell = el(`<button type="button" class="fs-cell${pick.sel.has(p.id) ? ' on' : ''}"><img loading="lazy" decoding="async" alt="" src="${MEDIA}thumb/${p.id}/200"><span class="fs-size">${ymd(p.date).slice(5)}</span><span class="fs-check" aria-hidden="true"></span></button>`);
      cell.onclick = () => {
        if (pick.sel.has(p.id)) pick.sel.delete(p.id);
        else { if (pick.sel.size >= MAX_PHOTOS) return; pick.sel.add(p.id); pick.dates.set(p.id, p.date); }
        cell.classList.toggle('on', pick.sel.has(p.id)); pickBar(); syncTab();
      };
      grid.append(cell);
    }
    body.append(grid);
    const tab = tabs.querySelector('.on'); if (tab) tab.scrollIntoView({ block: 'nearest', inline: 'center' });
    function syncTab() {
      const n = cur.filter(p => pick.sel.has(p.id)).length;
      tab.classList.toggle('has', !!n);
      tab.innerHTML = `${sectionLabel(pick.sec).split(' · ')[0]}${n ? ` <b class="no-i18n">${n}</b>` : ''}`;
    }
    pickBar();
  }
  function pickBar() {
    const bar = setBar(`<button type="button" class="primary fs-main" id="growPickDone">${pick.sel.size}장으로 앨범 만들기</button>`);
    bar.querySelector('#growPickDone').onclick = () => {
      const k = kid();
      k.photos = [...pick.sel].map(id => ({ id, date: pick.dates.get(id) })).filter(p => p.date);
      if (k.cover && !pick.sel.has(k.cover)) k.cover = null;
      save(); pick = null; view = 'timeline'; render();
    };
  }

  // ---- 포토북 ----
  const SHAPES = { a4: { w: 1240, h: 1754, pw: 595.276, ph: 841.89 }, square: { w: 1600, h: 1600, pw: 566.93, ph: 566.93 } };
  function bookPages(k, per) {
    const b = birthOf(k), pages = [{ kind: 'cover' }];
    for (const [s, list] of group(b, k.photos)) for (let i = 0; i < list.length; i += per) pages.push({ kind: 'sec', s, list: list.slice(i, i + per), first: i === 0 });
    return pages;
  }
  function renderBook(body) {
    const k = kid();
    if (!book) book = { title: T(typeOf(k).title(k.name)), shape: 'a4', per: 4, memo: true, dates: true, blob: null, previews: [] };
    setTitle('포토북 만들기');
    if (!k.photos.length) { body.append(el(`<div class="fs-empty"><h3>먼저 사진을 골라 주세요</h3></div>`)); return; }
    const pages = bookPages(k, book.per);
    const form = el(`<div class="gr-book">
      <label class="field-label" for="growBookTitle">표지 제목</label><input id="growBookTitle" maxlength="30">
      <p class="field-label">책 모양</p><div class="fs-row" id="growShape"><button type="button" class="chip" data-v="a4">A4 세로</button><button type="button" class="chip" data-v="square">정사각형</button></div>
      <p class="field-label">한 쪽에 사진</p><div class="fs-row" id="growPer"><button type="button" class="chip gr-num" data-v="1">1</button><button type="button" class="chip gr-num" data-v="2">2</button><button type="button" class="chip gr-num" data-v="4">4</button></div>
      <label class="check-row"><input type="checkbox" id="growMemo"><span>한 줄 메모 넣기</span></label>
      <label class="check-row"><input type="checkbox" id="growDates"><span>사진 아래 찍은 날짜 넣기</span></label>
      <p class="fs-note" id="growPages"></p>
      <div class="fs-progress" id="growProg" hidden><progress max="100" value="0"></progress><p></p></div>
      <div class="gr-previews" id="growPrev"></div>
    </div>`);
    body.append(form);
    const title = $('growBookTitle'); title.value = book.title; title.oninput = () => { book.title = title.value; book.blob = null; };
    const chips = (id, keyName, conv) => form.querySelectorAll(`#${id} .chip`).forEach(c => {
      c.classList.toggle('on', String(book[keyName]) === c.dataset.v);
      c.onclick = () => { book[keyName] = conv(c.dataset.v); book.blob = null; book.previews = []; render(); };
    });
    chips('growShape', 'shape', v => v); chips('growPer', 'per', Number);
    $('growMemo').checked = book.memo; $('growMemo').onchange = e => { book.memo = e.target.checked; book.blob = null; };
    $('growDates').checked = book.dates; $('growDates').onchange = e => { book.dates = e.target.checked; book.blob = null; };
    $('growPages').textContent = pages.length > MAX_PAGES ? `${pages.length}쪽이라 너무 많아요. 한 쪽에 사진을 더 넣거나 사진을 줄여 주세요.` : `표지 포함 ${pages.length}쪽 · 사진 ${k.photos.length}장`;
    for (const src of book.previews) $('growPrev').append(el(`<img alt="" src="${src}">`));
    bookBar(pages.length <= MAX_PAGES);
  }
  function bookBar(ok) {
    if (book.blob) {
      const bar = setBar(`<div class="gr-barrow"><button type="button" class="small-button" id="growShare">공유</button><button type="button" class="primary" id="growSavePdf"><svg><use href="#i-download"/></svg>PDF 저장</button></div>`);
      bar.querySelector('#growSavePdf').onclick = async () => {
        const r = await window.FileDelivery.save(book.blob, fileName());
        if (r.status === 'saved') { notice = r.message || '저장했어요.'; showNotice($('growBody')); $('growBody').scrollTop = 0; }
        else if (r.status === 'failed' && r.message) { notice = r.message; showNotice($('growBody')); $('growBody').scrollTop = 0; }
      };
      bar.querySelector('#growShare').onclick = () => window.FileDelivery.share([new File([book.blob], fileName(), { type: 'application/pdf' })]);
      return;
    }
    const bar = setBar(`<button type="button" class="primary fs-main" id="growMake"${ok ? '' : ' disabled'}><svg><use href="#i-pdf"/></svg>포토북 PDF 만들기</button>`);
    bar.querySelector('#growMake').onclick = makeBook;
  }
  const fileName = () => (book.title.trim() || T('앨범')).replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.pdf';

  async function fontsReady() { try { await Promise.all([document.fonts.load('800 60px Pretendard'), document.fonts.load('500 30px Pretendard')]); } catch (_) {} }
  async function bitmap(id) {
    for (const src of [MEDIA + 'full/' + id, MEDIA + 'thumb/' + id + '/512']) {
      try { const r = await fetch(src); if (!r.ok) continue; return await createImageBitmap(await r.blob(), { imageOrientation: 'from-image' }); } catch (_) {}
    }
    return null;
  }
  function rounded(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  // 칸을 꽉 채우게 자른다. 세로 사진은 얼굴이 있을 만한 위쪽을 더 남긴다.
  function drawCover(ctx, img, x, y, w, h, r) {
    ctx.save(); rounded(ctx, x, y, w, h, r); ctx.clip();
    ctx.fillStyle = '#ece7dd'; ctx.fillRect(x, y, w, h);
    if (img) {
      const s = Math.max(w / img.width, h / img.height), dw = img.width * s, dh = img.height * s;
      ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) * 0.3, dw, dh);
    }
    ctx.restore();
  }
  function wrap(ctx, text, maxW, lines) {
    const out = []; let line = '';
    for (const ch of [...text]) { if (ctx.measureText(line + ch).width > maxW && line) { out.push(line); line = ch; if (out.length === lines) break; } else line += ch; }
    if (out.length < lines && line) out.push(line);
    return out;
  }
  const INK = '#2b2620', SOFT = '#8a8174', PAPER = '#fffcf6', ACCENT = '#f08a5d';
  async function drawPage(page, k, S) {
    const c = document.createElement('canvas'); c.width = S.w; c.height = S.h;
    const ctx = c.getContext('2d'); const W = S.w, H = S.h, M = Math.round(W * 0.075), F = W / 1240;
    ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = 'alphabetic'; ctx.direction = document.documentElement.dir === 'rtl' ? 'rtl' : 'ltr';
    const b = birthOf(k);
    if (page.kind === 'cover') {
      const img = await bitmap(coverId(k));
      const ph = Math.round(H * (S === SHAPES.square ? 0.62 : 0.6));
      drawCover(ctx, img, M, M, W - M * 2, ph, 36 * F); img?.close?.();
      ctx.textAlign = 'center';
      ctx.fillStyle = INK; ctx.font = `800 ${Math.round(76 * F)}px Pretendard, sans-serif`;
      const tl = wrap(ctx, book.title.trim() || T(typeOf(k).title(k.name)), W - M * 2, 2);
      let y = M + ph + 130 * F;
      for (const l of tl) { ctx.fillText(l, W / 2, y); y += 92 * F; }
      ctx.fillStyle = ACCENT; ctx.fillRect(W / 2 - 40 * F, y - 50 * F, 80 * F, 6 * F);
      ctx.fillStyle = SOFT; ctx.font = `500 ${Math.round(34 * F)}px Pretendard, sans-serif`;
      ctx.fillText(T(typeOf(k).since(ymd(b))), W / 2, y + 20 * F);
      const secs = group(b, k.photos).map(g => g[0]);
      if (secs.length) ctx.fillText(T(sectionLabel(secs[0], k).split(' · ')[0]) + '  –  ' + T(sectionLabel(secs[secs.length - 1], k).split(' · ')[0]), W / 2, y + 72 * F);
      return c;
    }
    // 머리: 개월 이름, 기간, 메모
    ctx.textAlign = document.documentElement.dir === 'rtl' ? 'right' : 'left';
    const tx = ctx.textAlign === 'right' ? W - M : M;
    let y = M + 64 * F;
    ctx.fillStyle = INK; ctx.font = `800 ${Math.round(64 * F)}px Pretendard, sans-serif`;
    ctx.fillText(T(sectionLabel(page.s, k)), tx, y);
    y += 50 * F; ctx.fillStyle = SOFT; ctx.font = `500 ${Math.round(28 * F)}px Pretendard, sans-serif`;
    ctx.fillText(rangeText(b, page.s), tx, y);
    const memo = book.memo && page.first ? (k.notes[page.s] || '') : '';
    if (memo) {
      y += 58 * F; ctx.fillStyle = INK; ctx.font = `500 ${Math.round(34 * F)}px Pretendard, sans-serif`;
      for (const l of wrap(ctx, '“' + memo + '”', W - M * 2, 2)) { ctx.fillText(l, tx, y); y += 46 * F; }
      y -= 46 * F;
    }
    // 사진 칸
    const top = y + 44 * F, gap = 28 * F, cap = book.dates ? 46 * F : 0;
    const areaW = W - M * 2, areaH = H - M - top;
    const n = page.list.length, wide = S.w >= S.h;
    let cells;
    if (n === 1) cells = [[0, 0, 1, 1]];
    else if (n === 2) cells = wide ? [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]] : [[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]];
    else if (n === 3) cells = [[0, 0, 1, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]];
    else cells = [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]];
    for (let i = 0; i < n; i++) {
      if (building?.stop) break;
      const [cx, cy, cw, ch] = cells[i];
      const x = M + cx * areaW + (cx ? gap / 2 : 0), yy = top + cy * areaH + (cy ? gap / 2 : 0);
      const w = cw * areaW - (cw < 1 ? gap / 2 : 0), h = ch * areaH - (ch < 1 ? gap / 2 : 0) - cap;
      const img = await bitmap(page.list[i].id);
      drawCover(ctx, img, x, yy, w, h, 24 * F); img?.close?.();
      if (cap) { ctx.fillStyle = SOFT; ctx.font = `500 ${Math.round(24 * F)}px Pretendard, sans-serif`; ctx.textAlign = 'center'; ctx.fillText(ymd(page.list[i].date), x + w / 2, yy + h + 34 * F); }
    }
    return c;
  }
  // 쪽마다 JPEG 한 장을 꽉 채운 PDF
  function writePdf(jpegs, S) {
    const enc = new TextEncoder(), chunks = [], offsets = []; let len = 0;
    const add = d => { const p = typeof d === 'string' ? enc.encode(d) : d; chunks.push(p); len += p instanceof Blob ? p.size : p.byteLength; };
    const obj = (id, body) => { offsets[id] = len; add(`${id} 0 obj\n${body}\nendobj\n`); };
    add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Count ${jpegs.length} /Kids [${jpegs.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
    jpegs.forEach((jpg, i) => {
      const id = 3 + i * 3, pw = S.pw.toFixed(3), ph = S.ph.toFixed(3);
      obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
      offsets[id + 1] = len;
      add(`${id + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${S.w} /Height ${S.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.size} >>\nstream\n`);
      add(jpg); add('\nendstream\nendobj\n');
      const st = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`;
      obj(id + 2, `<< /Length ${enc.encode(st).byteLength} >>\nstream\n${st}endstream`);
    });
    const xref = len, count = 3 + jpegs.length * 3;
    add(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let id = 1; id < count; id++) add(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
    add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(chunks, { type: 'application/pdf' });
  }
  async function makeBook() {
    const k = kid(), S = SHAPES[book.shape], pages = bookPages(k, book.per);
    building = { stop: false };
    const prog = $('growProg'), bar = prog.querySelector('progress'), txt = prog.querySelector('p');
    prog.hidden = false; $('growPrev').replaceChildren(); book.previews = [];
    setBar(`<button type="button" class="small-button fs-main" id="growStop">멈추기</button>`).querySelector('#growStop').onclick = () => { building.stop = true; };
    try {
      await loadGallery(k).catch(() => {});
      await fontsReady();
      const jpegs = [];
      for (let i = 0; i < pages.length; i++) {
        if (building.stop) throw new Error('stop');
        txt.textContent = T(`${i + 1} / ${pages.length}쪽 만드는 중…`); bar.value = Math.round(i / pages.length * 100);
        const c = await drawPage(pages[i], k, S);
        jpegs.push(await new Promise(r => c.toBlob(r, 'image/jpeg', 0.86)));
        if (i < 6) { const t = document.createElement('canvas'); t.width = 240; t.height = Math.round(240 * S.h / S.w); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height); const src = t.toDataURL('image/jpeg', 0.8); book.previews.push(src); $('growPrev').append(el(`<img alt="" src="${src}">`)); }
        c.width = c.height = 1;
      }
      book.blob = writePdf(jpegs, S);
      bar.value = 100; txt.textContent = T(`포토북 ${pages.length}쪽을 만들었어요 (${(book.blob.size / 1e6).toFixed(1)}MB)`);
      window.PhotoSokStats?.log('grow_book', { pages: pages.length, photos: k.photos.length });
    } catch (e) {
      txt.textContent = T(building.stop ? '멈췄어요.' : '만들지 못했어요. 사진 수를 줄이거나 다시 시도해 주세요.');
    } finally {
      building = null;
      bookBar(true);
    }
  }

  function open() {
    if (!inApp()) return;
    if (!dialog) build();
    data = load(); marked.clear(); pick = null; book = null;
    view = kid() ? 'timeline' : 'intro';
    render();
    if (!dialog.open) dialog.showModal();
  }

  // 처음 화면 칸: 앱에서만 보인다.
  function syncTile() {
    const t = $('growTile'); if (!t) return;
    t.hidden = !inApp() || status() === 'unsupported';
  }
  const boot = () => { syncTile(); $('growTile')?.addEventListener('click', open); };
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', boot); else boot();
  window.PhotoSokGrow = Object.freeze({ open, _test: { monthsOld, sectionOf, sectionLabel, addMonths } });
})();
