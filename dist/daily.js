'use strict';
// 오늘의 정리 5분(1.35): 하루에 사진 10장만 한 장씩 보여 주고, 왼쪽으로 밀면 버리기·오른쪽으로 밀면 남기기.
// 다 보면 버리기로 고른 사진만 안드로이드 확인 창을 거쳐 휴지통으로 보낸다(30일 안에 되살릴 수 있음).
// - N년 전 오늘: 예전 같은 날짜에 찍은 사진을 보여 주고, 같은 방식으로 넘겨 보며 정리할 수 있다.
// - 연속 기록은 PhotoSokHistory(history.js)가 센다. 주간 알림은 앱(안드로이드)이 보낸다. 켜고 끄기만 여기서.
// - 모든 비교·선택은 기기 안에서만 한다. 공간 확보와 같은 사진 권한을 쓰고, 안드로이드 앱에서만 보인다.
(() => {
  const $ = id => document.getElementById(id);
  const bridge = window.PhotoSokNative;
  const MEDIA = new URL('../media/', document.baseURI).href;
  const trim = s => s.replace(/\.0$/, '');
  const fmt = b => b >= 1e9 ? trim((b / 1e9).toFixed(1)) + 'GB' : b >= 1e6 ? trim((b / 1e6).toFixed(b >= 1e8 ? 0 : 1)) + 'MB' : Math.max(1, Math.round(b / 1e3)) + 'KB';
  const H = () => window.PhotoSokHistory;
  const COUNT = 10, DAY = 864e5;
  const STATE = 'photosok-daily', SEEN = 'photosok-daily-seen';
  const inApp = () => !!(bridge && typeof bridge.mediaStatus === 'function');
  const status = () => { try { return inApp() ? bridge.mediaStatus() : 'web'; } catch (_) { return 'web'; } };
  const allowed = () => { const s = status(); return s === 'granted' || s === 'partial'; };
  const isShot = p => /screenshot/i.test((p.path || '') + ' ' + (p.album || '') + ' ' + (p.name || ''));
  const dayKey = () => (H() ? H().dayKey() : new Date().toISOString().slice(0, 10));
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (_) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const ymd = t => { const d = new Date(t); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };
  async function getJSON(path) { const r = await fetch(MEDIA + path); if (!r.ok) throw new Error(r.status); return r.json(); }
  // 아이폰(1.37부터)에서는 안내 글의 '안드로이드'·'갤러리'를 아이폰 말로 바꾼다.
  const IOS = document.documentElement.classList.contains('ios-app');
  const OS_SWAP = [['안드로이드가 꼭 다시', '아이폰이 꼭 다시'], ['휴지통으로 보낼지 안드로이드가', '지울지 아이폰이'], ['갤러리를 살펴봐야', '사진 보관함을 살펴봐야'], ['갤러리의 동영상을', '사진 보관함의 동영상을'], ['갤러리 사진을 이미', '사진 보관함의 사진을 이미']];
  const os = s => (IOS ? OS_SWAP.reduce((t, [a, b]) => t.split(a).join(b), s) : s);
  function el(html) { const t = document.createElement('template'); t.innerHTML = os(html).trim(); return t.content.firstElementChild; }

  // ---- 오늘의 10장 고르기 ----
  // 날짜로 정해지는 섞기라 같은 날 다시 열어도 같은 사진이 나온다. 이미 본 사진(남기기로 고른 것 포함)은 다시 안 나온다.
  function rng(seed) { let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; }
  function shuffle(list, r) { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function pick(list) {
    const seen = new Set(load(SEEN, []));
    const now = Date.now(), r = rng(dayKey());
    const pool = list.filter(p => !p.mine && p.w > 0 && !seen.has(p.id));
    // 방금 찍은 사진(3일 안)은 아직 고르기 이르니 뒤로. 오래된 스크린샷은 지울 만한 게 많아 최대 4장 먼저.
    const old = pool.filter(p => now - p.date > 3 * DAY);
    const shots = shuffle(old.filter(p => isShot(p) && now - p.date > 7 * DAY), r).slice(0, 4);
    const ids = new Set(shots.map(p => p.id));
    const rest = shuffle(old.filter(p => !ids.has(p.id)), r);
    const fresh = shuffle(pool.filter(p => now - p.date <= 3 * DAY), r);
    return shuffle(shots.concat(rest, fresh).slice(0, COUNT), r).map(p => ({ id: p.id, size: p.size, date: p.date }));
  }

  // ---- 상태 ----
  // today: { day, items, i, drop: [id], done, freed, trashed }
  let dialog = null, view = 'intro', today = null, session = null, memories = null, memLoading = false, weekly = 'none';
  function todayState() {
    const s = load(STATE, null);
    if (s && s.day === dayKey() && Array.isArray(s.items)) return s;
    return null;
  }
  async function prepareToday() {
    today = todayState();
    if (today) return today;
    const list = await getJSON('list/recent/5000.json');
    today = { day: dayKey(), items: pick(list), i: 0, drop: [], done: false, freed: 0, trashed: 0 };
    save(STATE, today);
    return today;
  }
  function remember(ids) {
    const seen = load(SEEN, []); const set = new Set(seen);
    for (const id of ids) if (!set.has(id)) { seen.push(id); set.add(id); }
    save(SEEN, seen.slice(-6000));
  }
  async function loadMemories() {
    if (memories || memLoading || !allowed()) return;
    memLoading = true;
    try { memories = await getJSON('list/onthisday/0.json'); } catch (_) { memories = []; }
    memLoading = false;
    syncCard();
    if (dialog?.open && (view === 'intro' || view === 'done')) render();
  }
  function memoryYears() {
    const now = new Date(), y = now.getFullYear(), by = new Map();
    for (const p of memories || []) {
      if (p.mine) continue;
      const ago = y - new Date(p.date).getFullYear();
      if (ago < 1) continue;
      if (!by.has(ago)) by.set(ago, []);
      by.get(ago).push(p);
    }
    return [...by.entries()].sort((a, b) => a[0] - b[0]).slice(0, 6);
  }

  // ---- 화면 ----
  function build() {
    dialog = document.createElement('dialog');
    dialog.id = 'dailyDialog'; dialog.className = 'fullsheet';
    dialog.innerHTML = `
      <div class="fs-head"><button type="button" class="icon-button" id="dailyClose" aria-label="오늘의 정리 닫기"><svg><use href="#i-back"/></svg></button><h2 id="dailyTitle">오늘의 정리</h2></div>
      <div class="fs-body" id="dailyBody"></div>
      <div class="fs-bar" id="dailyBar" hidden></div>`;
    document.body.append(dialog);
    $('dailyClose').onclick = back;
    dialog.addEventListener('cancel', e => { if (view === 'swipe' || view === 'review') { e.preventDefault(); back(); } });
    dialog.addEventListener('close', syncCard);
  }
  function back() {
    if (view === 'swipe' || view === 'review') { view = today?.done ? 'done' : 'intro'; session = null; render(); return; }
    dialog.close();
  }
  function setBar(html) { const bar = $('dailyBar'); bar.hidden = !html; bar.innerHTML = html || ''; return bar; }
  function render() {
    const body = $('dailyBody'); body.replaceChildren(); setBar('');
    dialog.classList.toggle('dl-swiping', view === 'swipe');
    $('dailyTitle').textContent = session?.kind === 'memory' ? session.title : '오늘의 정리';
    if (!allowed()) return renderPermission(body);
    if (view === 'swipe') return renderSwipe(body);
    if (view === 'review') return renderReview(body);
    renderHome(body);
  }

  function renderPermission(body) {
    const s = status();
    if (s === 'unsupported') {
      body.append(el(`<div class="fs-empty"><div class="fs-badge"><svg><use href="#i-image"/></svg></div><h3>안드로이드 11 이상에서 쓸 수 있어요</h3><p>원본을 안전하게 휴지통으로 보내는 기능이 안드로이드 11부터 있어서, 이 휴대폰에서는 쓸 수 없어요.</p></div>`));
      return;
    }
    body.append(el(`<div class="fs-empty"><div class="fs-badge dl-badge"><svg><use href="#i-flame"/></svg></div><h3>하루 5분, 사진 10장만</h3>
      <p>매일 사진 10장을 한 장씩 보여 드려요. 밀어서 남길지 버릴지만 고르면 끝나요.</p>
      <ul class="fs-points"><li>사진은 휴대폰 밖으로 보내지 않아요.</li><li>지우기 전에 안드로이드가 꼭 다시 물어봐요.</li><li>버린 사진은 휴지통에서 30일 안에 되살릴 수 있어요.</li></ul>
      <button type="button" class="primary fs-main" id="dailyAllow">${mediaBlocked ? '설정에서 허용하기' : '사진 접근 허용하기'}</button></div>`));
    $('dailyAllow').onclick = () => mediaBlocked ? bridge.openAppSettings() : bridge.requestMedia();
  }
  let mediaBlocked = false;
  window.addEventListener('photosok-media', e => {
    mediaBlocked = !!e.detail?.blocked;
    if (dialog?.open) { render(); start(); }
    syncCard();
  });

  function weekRow() {
    const set = new Set(H()?.days() || []);
    const now = new Date(); now.setHours(12, 0, 0, 0);
    const monday = new Date(now); monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    const lang = document.documentElement.lang || 'ko';
    let wd; try { wd = new Intl.DateTimeFormat(lang, { weekday: 'narrow' }); } catch (_) { wd = new Intl.DateTimeFormat('en', { weekday: 'narrow' }); }
    let html = '<div class="dl-week no-i18n" aria-hidden="true">';
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday); d.setDate(monday.getDate() + i);
      const k = H()?.dayKey(d.getTime());
      const cls = (set.has(k) ? ' on' : '') + (k === dayKey() ? ' today' : '') + (d > now ? ' later' : '');
      html += `<span class="dl-day${cls}"><i>${set.has(k) ? '<svg><use href="#i-check"/></svg>' : ''}</i><small>${wd.format(d)}</small></span>`;
    }
    return html + '</div>';
  }

  function renderHome(body) {
    const st = H()?.streak() || 0, done = today?.done;
    body.append(el(`<section class="dl-hero">
      <div class="dl-flame${st ? ' lit' : ''}"><svg><use href="#i-flame"/></svg></div>
      <div class="dl-hero-text"><strong>${st ? `${st}일 연속` : '연속 기록 0일'}</strong><span>${done ? '오늘 정리 끝! 내일 또 만나요' : st ? '오늘도 정리하면 기록이 이어져요' : '오늘 정리하면 1일째가 시작돼요'}</span></div>
    </section>`));
    body.lastElementChild.append(el(weekRow()));

    if (!today) {
      body.append(el(`<p class="fs-loading">오늘의 사진을 고르는 중…</p>`));
    } else if (done) {
      body.append(el(`<section class="hist-card dl-today done"><h3 class="hist-h">오늘의 사진 ${today.items.length}장</h3>
        <p class="dl-result">${today.trashed ? `${today.trashed}장 정리 · ${fmt(today.freed)} 비움` : '모두 남겼어요'}</p></section>`));
      window.PhotoSokComeback?.attach(body);
    } else if (!today.items.length) {
      body.append(el(`<section class="hist-card dl-today"><h3 class="hist-h">오늘은 볼 사진이 없어요</h3><p class="fs-note">갤러리 사진을 이미 다 살펴봤어요. 새 사진이 생기면 다시 보여 드릴게요.</p></section>`));
    } else {
      const left = today.items.length - today.i;
      const card = el(`<section class="hist-card dl-today"><h3 class="hist-h">오늘의 사진 ${today.items.length}장</h3><div class="dl-peek"></div></section>`);
      const peek = card.querySelector('.dl-peek');
      today.items.slice(0, 5).forEach((p, i) => peek.append(el(`<span class="dl-peek-item" style="--i:${i}"><img alt="" decoding="async" src="${MEDIA}thumb/${p.id}/200"></span>`)));
      card.append(el(`<p class="fs-note">${today.i ? `${today.i} / ${today.items.length}장까지 봤어요` : '밀어서 남길지 버릴지만 고르면 끝나요. 1분이면 충분해요.'}</p>`));
      body.append(card);
      setBar(`<button type="button" class="primary fs-main" id="dailyGo">${today.i ? `이어서 하기 · ${left}장 남음` : '10장 넘겨 보기'}</button>`).querySelector('#dailyGo').onclick = () => startSession('daily');
    }

    renderMemories(body);
    renderWeekly(body);
    if (H() && H().total() >= 1000) {
      const b = el(`<button type="button" class="text-button dl-histlink">정리 기록 보기</button>`);
      b.onclick = () => H().open();
      body.append(b);
    }
  }

  function renderMemories(body) {
    if (!memories) { if (memLoading) body.append(el(`<p class="fs-note dl-memnote">N년 전 오늘 사진을 찾는 중…</p>`)); return; }
    const years = memoryYears();
    if (!years.length) return;
    const sec = el(`<section class="hist-card dl-mem"><h3 class="hist-h">N년 전 오늘</h3></section>`);
    for (const [ago, list] of years) {
      const row = el(`<button type="button" class="dl-memrow"><span class="dl-memhead"><strong>${ago}년 전 오늘</strong><small>${new Date(list[0].date).getFullYear()} · ${list.length}장</small></span><span class="dl-strip"></span></button>`);
      const strip = row.querySelector('.dl-strip');
      list.slice(0, 4).forEach(p => strip.append(el(`<img alt="" loading="lazy" decoding="async" src="${MEDIA}thumb/${p.id}/200">`)));
      if (list.length > 4) strip.append(el(`<span class="dl-more">+${list.length - 4}</span>`));
      row.onclick = () => startSession('memory', list, ago);
      sec.append(row);
    }
    sec.append(el(`<p class="fs-note">눌러서 한 장씩 보며 추억은 남기고 필요 없는 사진은 정리해요.</p>`));
    body.append(sec);
  }

  // ---- 주간 알림 켜고 끄기 (앱이 보냄. 기본은 꺼짐) ----
  const weeklyReady = () => !!(bridge && typeof bridge.weeklyStatus === 'function');
  function readWeekly() { try { weekly = weeklyReady() ? bridge.weeklyStatus() : 'none'; } catch (_) { weekly = 'none'; } }
  function renderWeekly(body) {
    readWeekly();
    if (weekly === 'none') return;
    const on = weekly === 'on', blocked = weekly === 'blocked';
    const card = el(`<section class="hist-card dl-weekly"><div class="dl-wk-top"><span class="dl-bell${on ? ' on' : ''}"><svg><use href="#i-bell"/></svg></span><span class="dl-wk-text"><strong>${on ? '주간 알림 켜짐' : '주간 정리 알림'}</strong><small>${blocked ? '휴대폰 설정에서 사진집사 알림이 꺼져 있어요.' : '일요일 저녁, 이번 주 늘어난 스크린샷과 사진 수를 알려 드려요.'}</small></span></div>
      <button type="button" class="${on ? 'chip' : 'primary'} dl-wk-btn" id="dailyWeekly">${blocked ? '설정에서 알림 허용하기' : on ? '알림 끄기' : '알림 받기'}</button></section>`);
    card.querySelector('#dailyWeekly').onclick = () => {
      let r = '';
      try { r = blocked ? bridge.openNotifySettings() : bridge.setWeekly(on ? 'off' : 'on'); } catch (_) {}
      if (r !== 'asked') onWeekly(!on && !blocked);
    };
    body.append(card);
  }
  // 앱이 알림 권한을 물은 뒤 부른다.
  function onWeekly(turningOn = true) { readWeekly(); if (dialog?.open && (view === 'intro' || view === 'done')) render(); if (turningOn && weekly === 'on') window.toast?.('일요일 저녁에 알려 드릴게요.'); }

  // ---- 넘겨 보기 ----
  // session: { kind: daily|memory, items, i, drop:Set, title }
  function startSession(kind, list, ago) {
    if (kind === 'daily') {
      if (!today || !today.items.length) return;
      if (today.i >= today.items.length) { session = { kind, items: today.items, i: today.i, drop: new Set(today.drop) }; view = 'review'; render(); return; }
      session = { kind, items: today.items, i: today.i, drop: new Set(today.drop) };
    } else {
      session = { kind, items: list.slice(0, 40).map(p => ({ id: p.id, size: p.size, date: p.date })), i: 0, drop: new Set(), title: `${ago}년 전 오늘` };
    }
    view = 'swipe'; render();
  }
  function persist() {
    if (session?.kind !== 'daily' || !today) return;
    today.i = session.i; today.drop = [...session.drop]; save(STATE, today);
  }
  function renderSwipe(body) {
    const s = session, p = s.items[s.i];
    if (!p) { view = 'review'; return render(); }
    const next = s.items[s.i + 1];
    const stage = el(`<div class="dl-stage">
      <div class="dl-progress"><span class="no-i18n" dir="ltr">${s.i + 1} / ${s.items.length}</span><div class="dl-pbar"><i style="width:${(s.i / s.items.length) * 100}%"></i></div></div>
      <div class="dl-deck">
        ${next ? `<div class="dl-card under"><img alt="" decoding="async" src="${MEDIA}thumb/${next.id}/512"></div>` : ''}
        <div class="dl-card top" id="dailyCard"><img alt="" decoding="async" src="${MEDIA}thumb/${p.id}/512"><span class="dl-stamp drop">버리기</span><span class="dl-stamp keep">남기기</span></div>
      </div>
      <p class="dl-meta"><span class="no-i18n" dir="ltr">${ymd(p.date)}</span> · <span dir="ltr">${fmt(p.size)}</span></p>
      <p class="dl-hint">왼쪽으로 밀면 버리기, 오른쪽으로 밀면 남기기</p>
    </div>`);
    body.append(stage);
    const bar = setBar(`<div class="dl-actions"><button type="button" class="dl-btn drop" id="dailyDrop"><svg><use href="#i-close"/></svg><span>버리기</span></button><button type="button" class="dl-btn undo" id="dailyUndo" aria-label="되돌리기"${s.i ? '' : ' disabled'}><svg><use href="#i-undo"/></svg></button><button type="button" class="dl-btn keep" id="dailyKeep"><svg><use href="#i-heart"/></svg><span>남기기</span></button></div>`);
    bar.querySelector('#dailyDrop').onclick = () => fling(-1);
    bar.querySelector('#dailyKeep').onclick = () => fling(1);
    bar.querySelector('#dailyUndo').onclick = () => { if (!s.i) return; s.i--; s.drop.delete(s.items[s.i].id); persist(); render(); };
    drag($('dailyCard'));
    // 다음 장을 미리 받아 둔다.
    if (s.items[s.i + 2]) { const im = new Image(); im.src = `${MEDIA}thumb/${s.items[s.i + 2].id}/512`; }
  }
  function decide(dir) {
    const s = session; const p = s.items[s.i]; if (!p) return;
    if (dir < 0) s.drop.add(p.id); else s.drop.delete(p.id);
    s.i++; persist();
    if (s.i >= s.items.length) view = 'review';
    render();
  }
  function fling(dir) {
    const card = $('dailyCard'); if (!card || card.dataset.gone) return;
    card.dataset.gone = '1';
    card.classList.add('fly', dir < 0 ? 'show-drop' : 'show-keep');
    card.style.transform = `translateX(${dir * 130}%) rotate(${dir * 18}deg)`;
    setTimeout(() => decide(dir), 220);
  }
  function drag(card) {
    if (!card) return;
    let x0 = 0, y0 = 0, dx = 0, on = false;
    card.addEventListener('pointerdown', e => { on = true; x0 = e.clientX; y0 = e.clientY; dx = 0; card.setPointerCapture(e.pointerId); card.classList.remove('fly'); });
    card.addEventListener('pointermove', e => {
      if (!on) return;
      dx = e.clientX - x0; const dy = (e.clientY - y0) * .2;
      card.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`;
      card.classList.toggle('show-drop', dx < -30); card.classList.toggle('show-keep', dx > 30);
    });
    const end = () => {
      if (!on) return; on = false;
      const w = card.offsetWidth || 300;
      if (Math.abs(dx) > w * .28) fling(dx < 0 ? -1 : 1);
      else { card.classList.add('fly'); card.style.transform = ''; card.classList.remove('show-drop', 'show-keep'); }
    };
    card.addEventListener('pointerup', end); card.addEventListener('pointercancel', end);
  }

  // ---- 다 본 뒤: 버릴 사진 확인 → 휴지통 ----
  function renderReview(body) {
    const s = session;
    const drop = s.items.filter(p => s.drop.has(p.id));
    const size = drop.reduce((a, p) => a + p.size, 0);
    if (!drop.length) {
      body.append(el(`<div class="fs-empty"><div class="fs-badge ok"><svg><use href="#i-heart"/></svg></div><h3>모두 남기기로 했어요</h3><p>${s.items.length}장 모두 소중한 사진이네요.</p></div>`));
      setBar(`<button type="button" class="primary fs-main" id="dailyFinish">끝내기</button>`).querySelector('#dailyFinish').onclick = () => finish(0, 0);
      return;
    }
    body.append(el(`<div class="fs-summary"><strong>${drop.length}장 · ${fmt(size)}</strong><span>버리기로 고른 사진이에요. 눌러서 빼면 남겨요.</span></div>`));
    const grid = el(`<div class="fs-grid"></div>`);
    for (const p of drop) {
      const cell = el(`<button type="button" class="fs-cell del on" data-id="${p.id}"><img loading="lazy" decoding="async" alt="" src="${MEDIA}thumb/${p.id}/200"><span class="fs-size">${fmt(p.size)}</span><span class="fs-check" aria-hidden="true"></span></button>`);
      cell.onclick = () => { s.drop.has(p.id) ? s.drop.delete(p.id) : s.drop.add(p.id); cell.classList.toggle('on', s.drop.has(p.id)); persist(); syncReview(); };
      grid.append(cell);
    }
    body.append(grid);
    body.append(el(`<p class="fs-note">휴지통으로 보낸 사진은 30일 안에 되살릴 수 있어요.</p>`));
    syncReview();
  }
  function syncReview() {
    const s = session;
    const drop = s.items.filter(p => s.drop.has(p.id));
    const size = drop.reduce((a, p) => a + p.size, 0);
    const bar = setBar(`<button type="button" class="primary fs-main danger" id="dailyTrash">${drop.length ? `${drop.length}장 휴지통으로 · ${fmt(size)}` : '모두 남기고 끝내기'}</button>`);
    bar.querySelector('#dailyTrash').onclick = async () => {
      if (!drop.length) return finish(0, 0);
      const btn = bar.querySelector('#dailyTrash'); btn.disabled = true;
      const ok = window.PhotoSokCleanup?.askTrash ? await window.PhotoSokCleanup.askTrash(drop.map(p => p.id)) : false;
      btn.disabled = false;
      if (!ok) { window.toast?.('휴지통으로 보내지 않았어요. 사진은 그대로예요.'); return; }
      finish(drop.length, size);
    };
  }
  function finish(count, size) {
    const s = session;
    remember(s.items.map(p => p.id));
    if (count) H()?.record(s.kind === 'memory' ? 'memory' : 'daily', count, size);
    if (s.kind === 'daily' && today) {
      today.done = true; today.i = today.items.length; today.drop = [...s.drop]; today.trashed = count; today.freed = size; save(STATE, today);
      H()?.markDay(true);
    } else if (count) {
      H()?.markDay(false);
    }
    if (s.kind === 'memory' && count) {
      const gone = new Set(s.items.filter(p => s.drop.has(p.id)).map(p => p.id));
      memories = (memories || []).filter(p => !gone.has(p.id));
    }
    session = null; view = 'done';
    render(); syncCard();
    if (count) {
      const asked = window.PhotoSokReview ? window.PhotoSokReview.afterCleanup(size) : false;
      if (!asked) window.PhotoSokAds?.afterSave(IOS ? '사진 앱' : '갤러리');
    }
    celebrate();
  }
  function celebrate() {
    const hero = dialog.querySelector('.dl-hero'); if (!hero) return;
    hero.classList.add('pop'); setTimeout(() => hero.classList.remove('pop'), 900);
  }

  async function start() {
    if (!allowed()) return;
    try { await prepareToday(); } catch (_) { today = { day: dayKey(), items: [], i: 0, drop: [], done: false, freed: 0, trashed: 0 }; }
    if (today.done && view === 'intro') view = 'done';
    if (dialog?.open && (view === 'intro' || view === 'done')) render();
    loadMemories();
    syncCard();
  }
  function open() {
    if (!inApp()) return;
    if (!dialog) build();
    today = todayState(); session = null;
    view = today?.done ? 'done' : 'intro';
    render();
    if (!dialog.open) dialog.showModal();
    start();
  }

  // ---- 첫 화면 카드 ----
  function syncCard() {
    let card = $('dailyCard0');
    const s = status();
    if (!inApp() || s === 'unsupported') { if (card) card.hidden = true; return; }
    if (!card) {
      const hero = $('homeHero'); if (!hero) return;
      card = el(`<button type="button" class="daily-card" id="dailyCard0"><span class="daily-flame"><svg><use href="#i-flame"/></svg><b class="no-i18n" id="dailyStreak"></b></span><span class="daily-text"><strong id="dailyCardTitle"></strong><small id="dailyCardSub"></small></span><svg class="tool-chev"><use href="#i-chev"/></svg></button>`);
      card.onclick = open;
      hero.after(card);
    }
    card.hidden = false;
    const st = H()?.streak() || 0, done = H()?.dailyDoneToday();
    card.classList.toggle('done', !!done); card.classList.toggle('lit', st > 0);
    $('dailyStreak').textContent = st ? String(st) : '';
    $('dailyCardTitle').textContent = done ? '오늘 정리 끝!' : '오늘의 정리 5분';
    const years = memories ? memoryYears() : [];
    $('dailyCardSub').textContent = done ? `${st}일 연속 · 내일 또 만나요`
      : years.length ? `${years[0][0]}년 전 오늘 사진도 기다려요`
      : st ? `${st}일 연속 중 · 오늘도 이어 가요` : '사진 10장만 넘겨 보면 끝나요';
  }
  window.addEventListener('photosok-streak', syncCard);
  window.addEventListener('photosok-saved', syncCard);
  const boot = () => { syncCard(); if (inApp() && allowed()) loadMemories(); };
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', boot); else boot();
  // 자정을 넘겨 다시 열면 새 날짜로.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    syncCard();
    // 휴대폰 설정(알림·사진 권한)에서 돌아왔을 수 있다.
    if (dialog?.open && (view === 'intro' || view === 'done')) render();
  });

  window.PhotoSokDaily = Object.freeze({ open, onWeekly });
})();
