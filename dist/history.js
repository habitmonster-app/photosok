'use strict';
// 정리 기록(1.34): 사진을 줄여 저장하거나 공간 확보로 정리할 때마다 "얼마나 비웠는지"를 이 휴대폰 안에만 쌓아 두고 보여 준다.
// - 합계는 예전부터 쓰던 photosok-saved-total에 그대로 더한다(첫 화면 큰 숫자 카드와 같은 값).
// - 항목은 photosok-history에 최근 300개까지. 2분 안에 같은 종류가 이어지면 한 줄로 합친다(여러 장 저장 등).
// - 앱이면 합계를 앱에 알려 홈 화면 위젯에도 보이게 한다.
// 별점 요청(PhotoSokReview)도 여기 둔다: 정리가 눈에 띄게 성공한 직후에만 앱에 물어보라고 한다.
(() => {
  const $ = id => document.getElementById(id);
  const bridge = window.PhotoSokNative;
  const TOTAL = 'photosok-saved-total', LIST = 'photosok-history';
  const trim = s => s.replace(/\.0$/, '');
  const fmt = b => b >= 1e9 ? trim((b / 1e9).toFixed(1)) + 'GB' : b >= 1e6 ? trim((b / 1e6).toFixed(b >= 1e8 ? 0 : 1)) + 'MB' : Math.max(1, Math.round(b / 1e3)) + 'KB';
  const KINDS = {
    shrink: { label: '사진 줄여 저장', icon: 'i-shrink', color: '#c8f04a' },
    big: { label: '큰 사진 줄이기', icon: 'i-image', color: '#ffb15c' },
    video: { label: '큰 동영상 정리', icon: 'i-video', color: '#6ab7ff' },
    shots: { label: '스크린샷 정리', icon: 'i-image', color: '#b69cff' },
    blur: { label: '흐린 사진 정리', icon: 'i-focus', color: '#5fd6c0' },
    dup: { label: '똑같은 사진 정리', icon: 'i-image', color: '#ff8fb1' },
    sim: { label: '비슷한 사진 정리', icon: 'i-sparkle', color: '#ffd84d' },
    daily: { label: '오늘의 정리', icon: 'i-flame', color: '#ff9d4d' },
    memory: { label: '추억 사진 정리', icon: 'i-image', color: '#7fd1ff' },
    old: { label: '이전 기록', icon: 'i-check', color: '#9aa0a6' },
  };
  const read = () => { try { const v = JSON.parse(localStorage.getItem(LIST) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } };
  const total = () => { try { return Number(localStorage.getItem(TOTAL)) || 0; } catch (_) { return 0; } };
  function tellApp() { try { bridge?.setFreedTotal?.(String(Math.round(total()))); } catch (_) {} tellDaily(); }

  // ---- 연속 정리 기록(1.35) ----
  // 정리한 날(무엇이든 비웠거나 오늘의 정리를 끝낸 날)을 날짜로 모아 두고, 오늘(또는 어제)까지 며칠 이어졌는지 센다.
  const DAYS = 'photosok-days', BEST = 'photosok-best-streak', DAILY_DONE = 'photosok-daily-done';
  const pad = n => String(n).padStart(2, '0');
  const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const days = () => { try { const v = JSON.parse(localStorage.getItem(DAYS) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; } };
  function streak() {
    const set = new Set(days()); let n = 0;
    const d = new Date(); d.setHours(12, 0, 0, 0);
    if (!set.has(dayKey(d))) d.setDate(d.getDate() - 1);
    while (set.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  const best = () => { try { return Math.max(Number(localStorage.getItem(BEST)) || 0, streak()); } catch (_) { return streak(); } };
  const activeToday = () => days().includes(dayKey());
  const dailyDoneToday = () => { try { return localStorage.getItem(DAILY_DONE) === dayKey(); } catch (_) { return false; } };
  function markDay(daily) {
    const today = dayKey();
    try {
      const list = days();
      if (!list.includes(today)) { list.push(today); localStorage.setItem(DAYS, JSON.stringify(list.slice(-400))); }
      if (daily) localStorage.setItem(DAILY_DONE, today);
      localStorage.setItem(BEST, String(best()));
    } catch (_) {}
    tellDaily();
    try { window.dispatchEvent(new Event('photosok-streak')); } catch (_) {}
  }
  // 위젯(안드로이드)에 연속 기록과 오늘의 정리를 끝냈는지 알려 준다. 날짜가 바뀌면 위젯이 스스로 판단한다.
  function tellDaily() {
    try {
      const list = days();
      bridge?.setDaily?.(String(streak()), list[list.length - 1] || '', dailyDoneToday() ? dayKey() : '');
    } catch (_) {}
  }

  function record(kind, count, bytes) {
    bytes = Math.round(Number(bytes) || 0); if (bytes <= 0) return;
    window.PhotoSokStats?.log(kind === 'shrink' ? 'photos_saved' : 'cleanup_done', { kind, count: count || 0, mb: Math.round(bytes / 1e5) / 10 });
    const now = Date.now();
    try {
      localStorage.setItem(TOTAL, String(total() + bytes));
      const list = read(), last = list[0];
      if (last && last.k === kind && now - last.t < 120e3) { last.n += count || 0; last.b += bytes; last.t = now; }
      else list.unshift({ t: now, k: kind, n: count || 0, b: bytes });
      localStorage.setItem(LIST, JSON.stringify(list.slice(0, 300)));
    } catch (_) {}
    markDay(false);
    tellApp();
    try { window.dispatchEvent(new Event('photosok-saved')); document.dispatchEvent(new Event('photosok-saved')); } catch (_) {}
  }

  // ---- 화면 ----
  let dialog = null;
  const ymd = t => { const d = new Date(t); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };
  function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
  function build() {
    dialog = document.createElement('dialog');
    dialog.id = 'historyDialog'; dialog.className = 'fullsheet';
    dialog.innerHTML = `
      <div class="fs-head"><button type="button" class="icon-button" id="historyClose" aria-label="정리 기록 닫기"><svg><use href="#i-back"/></svg></button><h2>정리 기록</h2></div>
      <div class="fs-body" id="historyBody"></div>`;
    document.body.append(dialog);
    $('historyClose').onclick = () => dialog.close();
  }
  function render() {
    const body = $('historyBody'); body.replaceChildren();
    const list = read(), sum = total();
    if (sum < 1000) {
      body.append(el(`<div class="fs-empty"><div class="fs-badge ok"><svg><use href="#i-check"/></svg></div><h3>아직 기록이 없어요</h3><p>사진을 줄여 저장하거나 공간 확보로 정리하면, 비운 용량이 여기에 쌓여요.</p></div>`));
      addCleanButton(body);
      return;
    }
    const now = new Date(), monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const month = list.filter(e => e.t >= monthStart);
    const monthSum = month.reduce((s, e) => s + e.b, 0);
    const st = streak(), top = best();
    body.append(el(`<section class="hist-hero"><span class="hero-label">지금까지 비운 용량</span><p class="hist-value">${fmt(sum)}</p><p class="hist-sub">이번 달 ${fmt(monthSum)} · 정리 ${month.length}번</p>${top ? `<p class="hist-streak"><svg><use href="#i-flame"/></svg><span>${st ? `${st}일 연속 정리 중` : '오늘 정리하면 연속 기록이 다시 시작돼요'}</span>${top > 1 ? `<small>최고 ${top}일</small>` : ''}</p>` : ''}</section>`));
    // 종류별 합계. 기록을 쌓기 전에 줄인 용량은 '이전 기록'으로 보여 준다.
    const by = new Map();
    for (const e of list) by.set(e.k, (by.get(e.k) || 0) + e.b);
    const counted = [...by.values()].reduce((s, v) => s + v, 0);
    if (sum - counted >= 1000) by.set('old', sum - counted);
    const rows = [...by.entries()].filter(([k]) => KINDS[k]).sort((a, b) => b[1] - a[1]);
    const max = Math.max(...rows.map(r => r[1]), 1);
    const kinds = el(`<section class="hist-card"><h3 class="hist-h">어디서 비웠나요</h3></section>`);
    for (const [k, v] of rows) {
      kinds.append(el(`<div class="hist-kind"><div class="hist-kind-top"><span>${KINDS[k].label}</span><strong>${fmt(v)}</strong></div><div class="hist-bar"><i style="width:${Math.max(3, v / max * 100)}%;background:${KINDS[k].color}"></i></div></div>`));
    }
    body.append(kinds);
    if (list.length) {
      const recent = el(`<section class="hist-card"><h3 class="hist-h">최근 기록</h3><ul class="hist-list"></ul></section>`);
      const ul = recent.querySelector('ul');
      for (const e of list.slice(0, 50)) {
        const kind = KINDS[e.k] || KINDS.old;
        ul.append(el(`<li><span class="hist-dot" style="background:${kind.color}"></span><span class="hist-what"><strong>${kind.label}</strong><small>${ymd(e.t)}${e.n ? ` · ${e.n}${e.k === 'video' ? '개' : '장'}` : ''}</small></span><b dir="ltr">-${fmt(e.b)}</b></li>`));
      }
      body.append(recent);
    }
    body.append(el(`<p class="fs-note hist-foot">기록은 이 휴대폰 안에만 있어요. 앱을 지우면 함께 지워져요.</p>`));
    addCleanButton(body);
  }
  function addCleanButton(body) {
    const tile = $('cleanTile');
    if (!window.PhotoSokCleanup || !tile || getComputedStyle(tile).display === 'none') return;
    const b = el(`<button type="button" class="primary fs-main hist-go">공간 확보하러 가기</button>`);
    b.onclick = () => { dialog.close(); window.PhotoSokCleanup.open(); };
    body.append(b);
  }
  function open() {
    if (!dialog) build();
    render();
    if (!dialog.open) dialog.showModal();
  }

  // 첫 화면 큰 숫자 카드 아래 "정리 기록 보기"
  function syncLink() {
    const hero = $('homeHero'); if (!hero) return;
    let link = $('historyLink');
    if (!link) {
      link = el(`<button type="button" class="text-button hist-link" id="historyLink"><svg><use href="#i-chev"/></svg><span>정리 기록 보기</span></button>`);
      link.onclick = open;
      hero.querySelector('.hero-targets')?.before(link);
    }
    link.hidden = total() < 1000;
  }
  window.addEventListener('photosok-saved', syncLink);
  document.addEventListener('photosok-saved', syncLink);
  window.addEventListener('DOMContentLoaded', () => { syncLink(); tellApp(); });
  if (document.readyState !== 'loading') { syncLink(); tellApp(); }
  // 창이 열린 채 기록이 바뀌면 다시 그린다.
  window.addEventListener('photosok-saved', () => { if (dialog?.open) render(); });

  window.PhotoSokHistory = Object.freeze({ record, total, open, list: read, streak, best, days, dayKey, markDay, activeToday, dailyDoneToday });

  // ---- 별점 요청 ----
  // 정리가 눈에 띄게 성공한 직후에만 묻는다: 공간 확보로 10MB 이상 비웠을 때, 여러 장(2장 이상)을 줄여 5MB 이상 아꼈을 때.
  // 몇 번·얼마 만에 물을지(90일에 한 번, 모두 3번까지)는 앱이 지킨다. 물었으면 그 순간의 광고 카드는 띄우지 않는다.
  function ask() {
    if (!bridge || typeof bridge.askReview !== 'function') return false;
    let r = 'skip';
    try { r = bridge.askReview(); } catch (_) {}
    if (r === 'asked') { window.PhotoSokAds?.hold?.(); return true; }
    return false;
  }
  const afterCleanup = freed => (freed >= 10e6 ? ask() : false);
  const afterBatch = (saved, count) => (count >= 2 && saved >= 5e6 ? ask() : false);
  window.PhotoSokReview = Object.freeze({ afterCleanup, afterBatch });

  // ---- 위젯·알림에서 열기 (안드로이드: 위젯을 누르면 공간 확보, '오늘의 정리' 단추·주간 알림은 오늘의 정리) ----
  function runLaunch() {
    let to = '';
    try { to = bridge?.takeLaunch?.() || ''; } catch (_) {}
    if (to === 'clean' && window.PhotoSokCleanup) {
      document.querySelectorAll('dialog[open]').forEach(d => { if (d.id !== 'cleanDialog') d.close(); });
      window.PhotoSokCleanup.open();
    }
    // 위젯의 '오늘의 정리' 단추나 주간 알림을 누르면 오늘의 정리를 연다.
    if (to === 'daily' && window.PhotoSokDaily) {
      document.querySelectorAll('dialog[open]').forEach(d => { if (d.id !== 'dailyDialog') d.close(); });
      window.PhotoSokDaily.open();
    }
  }
  window.PhotoSokLaunch = Object.freeze({ run: runLaunch });
  window.addEventListener('load', () => setTimeout(runLaunch, 300));
})();
