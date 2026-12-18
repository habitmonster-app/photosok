'use strict';
// 다시 오게 하기(1.39): 이미 있는 기능(오늘의 정리, 공간 확보, 연속 기록, 광고 없이 쓰기)만 써서
//  ① 정리가 끝난 화면에 "내일 오면 이걸 받아요" 카드
//  ② 폰 알림: 사용자가 그 카드에서 켰을 때만, 다음 날·3일째·7일째 저녁 7시에 한 번씩(밤 9시~아침 9시, 이미 앱을 연 날은 안 보냄)
//  ③ 7일 목표: 하루에 한 칸씩 열리는 과제, 7칸을 채우면 큰 상(광고 없이 3일)
//  ④ 광고 없는 시간 저금통: 앱을 꺼 둔 동안 1시간에 5분씩 쌓이고 60분이면 가득(알림 켠 사람에게는 가득 찼을 때 알림)
// 알림 글은 지금 화면 언어로 만들어 앱에 넘기고, 앱은 정해 준 시각에만 보낸다. 앱을 나갈 때마다 새로 맞춘다.
// 모든 기록은 이 휴대폰 안(localStorage)에만 둔다.
(() => {
  const $ = id => document.getElementById(id);
  const bridge = window.PhotoSokNative;
  const has = name => !!(bridge && typeof bridge[name] === 'function');
  const H = () => window.PhotoSokHistory;
  const T = s => (window.PhotoSokLang ? window.PhotoSokLang.t(s) : s);
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (_) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
  const DAY = 864e5, HOUR = 36e5;
  const pad = n => String(n).padStart(2, '0');
  const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const at = (key, h) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, h, 0, 0, 0).getTime(); };
  const addDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n, 12).getTime()); };
  function el(html) {
    const t = document.createElement('template');
    const ios = document.documentElement.classList.contains('ios-app');
    t.innerHTML = (ios ? html.split('안드로이드').join('아이폰') : html).trim();
    return t.content.firstElementChild;
  }
  const inApp = () => has('mediaStatus');
  const mediaStatus = () => { try { return inApp() ? bridge.mediaStatus() : 'web'; } catch (_) { return 'web'; } };
  const mediaOK = () => { const s = mediaStatus(); return s === 'granted' || s === 'partial'; };
  // 7일 목표·저금통은 앱(공간 확보를 쓸 수 있는 폰)에서만. 웹이나 안드로이드 10 이하에서는 숨긴다.
  const goalReady = () => inApp() && mediaStatus() !== 'unsupported';
  const bankReady = () => has('grantAdFree') && has('adFreeUntil');
  const notifyReady = () => has('setComeback') && has('comebackStatus');
  const NIGHT_START = 21, NIGHT_END = 9, REMIND_HOUR = 19;

  // ---- 7일 목표 ----
  // goal: { start: 첫 정리한 날, done: [칸을 채운 날짜...최대 7], prize: 큰 상 받은 날 }
  // 하루에 한 칸만 채운다. 빠진 날이 있어도 처음부터 다시 하지 않고 다음 칸에서 이어 간다.
  // 그날 무엇이든 정리하면(공간 확보, 오늘의 정리, 사진 줄여 저장) 그 칸이 채워진다. 칸마다 권하는 과제가 있다.
  const GOAL = 'photosok-goal';
  const TASKS = [
    { kind: 'big', icon: 'i-image', title: '큰 사진 줄여 공간 비우기', open: () => window.PhotoSokCleanup?.open('big') },
    { kind: 'daily', icon: 'i-flame', title: '오늘의 정리 10장 넘기기', open: () => window.PhotoSokDaily?.open() },
    { kind: 'shots', icon: 'i-image', title: '스크린샷 정리하기', open: () => window.PhotoSokCleanup?.open('shots') },
    { kind: 'blur', icon: 'i-focus', title: '흐린 사진 정리하기', open: () => window.PhotoSokCleanup?.open('blur') },
    { kind: 'dup', icon: 'i-image', title: '똑같은 사진 정리하기', open: () => window.PhotoSokCleanup?.open('dup') },
    { kind: 'sim', icon: 'i-sparkle', title: '비슷한 사진 정리하기', open: () => window.PhotoSokCleanup?.open('sim') },
    { kind: 'daily', icon: 'i-flame', title: '오늘의 정리 10장 넘기기', open: () => window.PhotoSokDaily?.open() },
  ];
  const PRIZE_DAYS = 3;
  const goal = () => load(GOAL, null);
  const goalDoneToday = g => !!g && g.done.includes(dayKey());
  const goalComplete = g => !!g && g.done.length >= 7;
  // 오늘 할 칸(0~6). 오늘 이미 채웠으면 다음 칸은 내일 열린다.
  const slotNow = g => (!g ? 0 : Math.min(6, goalDoneToday(g) ? g.done.length - 1 : g.done.length));
  function onActivity() {
    if (!goalReady()) return;
    let g = goal();
    const today = dayKey();
    if (!g) g = { start: today, done: [], prize: '' };
    if (goalComplete(g) || g.done.includes(today)) return;
    g.done.push(today);
    save(GOAL, g);
    if (goalComplete(g) && !g.prize) givePrize(g);
    syncHome();
  }
  function givePrize(g) {
    g.prize = dayKey(); save(GOAL, g);
    let until = 0;
    try { until = Number(bridge.grantAdFree(String(PRIZE_DAYS * DAY))) || 0; } catch (_) {}
    window.toast?.(until ? '7일 목표 달성! 큰 상으로 3일 동안 광고 없이 쓸 수 있어요.' : '7일 목표 달성! 정말 잘했어요.');
  }

  // ---- 광고 없는 시간 저금통 ----
  // bank: { min: 쌓인 분, leftAt: 앱을 나간 시각 }
  const BANK = 'photosok-bank', BANK_FULL = 60, BANK_RATE = 5; // 1시간에 5분, 60분이면 가득(12시간)
  const bank = () => load(BANK, { min: 0, leftAt: 0 });
  function bankAccrue() {
    const b = bank();
    if (b.leftAt) {
      const hours = Math.floor((Date.now() - b.leftAt) / HOUR);
      if (hours > 0) b.min = Math.min(BANK_FULL, b.min + hours * BANK_RATE);
      b.leftAt = 0;
      save(BANK, b);
    }
    return b;
  }
  function bankTake() {
    const b = bank(); if (!b.min) return;
    let until = 0;
    try { until = Number(bridge.grantAdFree(String(b.min * 60e3))) || 0; } catch (_) {}
    if (!until) { window.toast?.('지금은 받을 수 없어요. 잠시 뒤 다시 눌러주세요.', true); return; }
    const got = b.min; b.min = 0; save(BANK, b);
    window.toast?.(`광고 없이 ${got}분을 받았어요.`);
    syncHome();
  }

  // ---- 알림 (켠 사람에게만) ----
  const REMIND = 'photosok-remind';
  const remindOn = () => { try { return localStorage.getItem(REMIND) === '1'; } catch (_) { return false; } };
  function notifyStatus() { try { return notifyReady() ? bridge.comebackStatus() : 'none'; } catch (_) { return 'none'; } }
  // 밤(오후 9시 ~ 오전 9시)에 걸리면 아침 9시로 미룬다.
  function dayTime(t) {
    const d = new Date(t), h = d.getHours();
    if (h >= NIGHT_START) { d.setDate(d.getDate() + 1); d.setHours(NIGHT_END, 0, 0, 0); }
    else if (h < NIGHT_END) d.setHours(NIGHT_END, 0, 0, 0);
    return d.getTime();
  }
  // 다음 날·3일째·7일째(목표를 시작한 날 기준) 저녁 7시. 오늘 것은 넣지 않는다(오늘은 이미 앱을 열었으니까).
  function plan() {
    const g = goal(), start = g?.start || dayKey(), today = dayKey();
    const left = g ? 7 - g.done.length : 7;
    const items = [];
    const push = (key, title, body, launch) => { if (key > today) items.push({ at: at(key, REMIND_HOUR), title: T(title), body: T(body), launch }); };
    push(addDays(start, 1), '오늘의 사진 10장이 준비됐어요', '1분이면 끝나요. 연속 기록을 이어 가요.', 'daily');
    push(addDays(start, 2), '7일 목표 3일째 과제가 열렸어요', '오늘은 스크린샷 정리. 오래된 것부터 골라 둘게요.', 'clean');
    if (!goalComplete(g)) push(addDays(start, 6), left <= 1 ? '7일 목표 마지막 칸이에요' : '7일 목표, 큰 상까지 조금 남았어요', '오늘 정리하면 큰 상 ‘광고 없이 3일’에 한 걸음 더 가까워져요.', 'daily');
    // 저금통이 가득 차는 때(앱을 나가는 지금부터 셈)
    const b = bank();
    if (bankReady() && b.min < BANK_FULL) {
      const full = dayTime(Date.now() + Math.ceil((BANK_FULL - b.min) / BANK_RATE) * HOUR);
      // 같은 날 이미 다른 알림이 있으면 보내지 않는다(하루에 알림은 많아야 한 번).
      if (!items.some(x => dayKey(x.at) === dayKey(full))) items.push({ at: full, title: T('광고 없는 시간 60분이 가득 찼어요'), body: T('앱을 열고 받아 가세요.'), launch: '' });
    }
    return items;
  }
  // 앱을 나가고 들어올 때마다 새 계획으로(켠 사람만, 권한은 묻지 않음).
  function reschedule() {
    if (!remindOn() || !has('planComeback')) return;
    try { bridge.planComeback(JSON.stringify(plan())); } catch (_) {}
  }
  function toggleRemind() {
    const st = notifyStatus();
    if (st === 'blocked' && remindOn()) { try { bridge.openNotifySettings(); } catch (_) {} return; }
    const turnOn = !remindOn();
    try { localStorage.setItem(REMIND, turnOn ? '1' : '0'); } catch (_) {}
    let r = '';
    try { r = bridge.setComeback(turnOn ? 'on' : 'off', JSON.stringify(turnOn ? plan() : [])); } catch (_) {}
    if (r === 'asked') return; // 폰이 알림 허용을 묻는 중. 결과는 onNotify로.
    onNotify();
  }
  // 앱이 알림 허용을 물은 뒤(또는 켜고 끈 뒤) 부른다.
  function onNotify() {
    const st = notifyStatus();
    if (remindOn() && st === 'off') { try { localStorage.setItem(REMIND, '0'); } catch (_) {} }
    if (remindOn() && st === 'on') window.toast?.('내일 저녁 7시에 알려 드릴게요.');
    document.querySelectorAll('.cb-card').forEach(syncCardToggle);
  }

  // ---- ① 내일 약속 카드 ----
  function tomorrowCard() {
    const st = H()?.streak() || 0;
    const g = goal();
    const rows = [];
    if (mediaOK()) rows.push(['i-image', '새 사진 10장 · 오늘의 정리', '1분이면 끝나요']);
    rows.push(['i-flame', `연속 기록 ${Math.max(1, st) + 1}일째`, '내일도 정리하면 기록이 이어져요']);
    if (goalReady() && g && !goalComplete(g)) rows.push(['i-check', `7일 목표 ${Math.min(7, g.done.length + 1)}칸째 과제 열림`, '7칸을 채우면 광고 없이 3일']);
    if (bankReady()) rows.push(['i-sparkle', '광고 없는 시간이 쌓여요', '앱을 꺼 둔 동안 1시간에 5분씩']);
    const card = el(`<section class="cb-card"><h3>내일 오면 이걸 받아요</h3>
      ${rows.map(([i, a, b]) => `<div class="cb-row"><span class="cb-ic"><svg><use href="#${i}"/></svg></span><span><strong>${a}</strong><small>${b}</small></span></div>`).join('')}
      ${notifyReady() ? `<button type="button" class="cb-toggle"><span class="cb-bell"><svg><use href="#i-bell"/></svg></span><span><strong></strong><small></small></span><i class="cb-switch" aria-hidden="true"></i></button>` : ''}
    </section>`);
    card.querySelector('.cb-toggle')?.addEventListener('click', toggleRemind);
    syncCardToggle(card);
    return card;
  }
  function syncCardToggle(card) {
    const b = card.querySelector('.cb-toggle'); if (!b) return;
    const st = notifyStatus(), on = remindOn() && st === 'on', blocked = remindOn() && st === 'blocked';
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
    b.querySelector('strong').textContent = blocked ? '휴대폰 설정에서 알림이 꺼져 있어요' : on ? '내일 저녁 7시에 알려 드려요' : '내일 저녁 7시에 알려 주기';
    b.querySelector('small').textContent = blocked ? '눌러서 설정에서 허용하기' : '3일째·7일째에도 한 번씩만 · 밤에는 안 보내요';
  }
  // 정리가 끝난 화면 아래에 붙인다(공간 확보·오늘의 정리·사진 줄이기 결과). 같은 곳에 두 번 붙이지 않는다.
  function attach(where) {
    if (!where || where.querySelector(':scope > .cb-card')) return;
    where.append(tomorrowCard());
  }

  // ---- 처음 화면: 7일 목표판 + 저금통 ----
  function syncHome() {
    const anchor = $('dailyCard0') || $('homeHero');
    if (!anchor) return;
    let gc = $('goalCard');
    const g = goal();
    if (!goalReady() || !g || (goalComplete(g) && g.prize !== dayKey())) { if (gc) gc.hidden = true; }
    else {
      if (!gc) { gc = el(`<section class="cb-goal" id="goalCard"></section>`); anchor.after(gc); }
      gc.hidden = false;
      const done = g.done.length, now = slotNow(g), todayDone = goalDoneToday(g);
      const task = TASKS[Math.min(6, todayDone ? done : now)];
      let cells = '';
      for (let i = 0; i < 7; i++) {
        const cls = i < done ? ' done' : i === now && !todayDone ? ' today' : '';
        const mark = i < done ? '<svg><use href="#i-check"/></svg>' : i === 6 ? '<svg><use href="#i-heart"/></svg>' : `<b class="no-i18n">${i + 1}</b>`;
        cells += `<span class="cb-day${cls}${i === 6 ? ' prize' : ''}"><i>${mark}</i></span>`;
      }
      const head = goalComplete(g) ? '7일 목표 달성!' : `7일 목표 · ${Math.min(7, done + (todayDone ? 0 : 1))}칸째`;
      const sub = goalComplete(g) ? '큰 상으로 3일 동안 광고 없이 써요' : todayDone ? '오늘 칸을 채웠어요. 다음 칸은 내일 열려요' : '오늘 무엇이든 정리하면 한 칸 채워져요';
      gc.innerHTML = '';
      gc.append(el(`<div class="cb-goal-top"><strong>${head}</strong><small>${sub}</small></div>`));
      gc.append(el(`<div class="cb-days" aria-hidden="true">${cells}</div>`));
      if (!goalComplete(g)) {
        const go = el(`<button type="button" class="cb-task"><span class="cb-ic"><svg><use href="#${task.icon}"/></svg></span><span><strong><em>${todayDone ? '내일 과제' : '오늘 과제'}</em> <span>${task.title}</span></strong><small>7칸째 큰 상: 광고 없이 3일</small></span><svg class="tool-chev"><use href="#i-chev"/></svg></button>`);
        go.onclick = () => task.open();
        gc.append(go);
      }
    }
    let bc = $('bankCard');
    const b = bank();
    if (!bankReady() || !g || b.min <= 0) { if (bc) bc.hidden = true; return; }
    if (!bc) { bc = el(`<section class="cb-bank" id="bankCard"></section>`); ($('goalCard') && !$('goalCard').hidden ? $('goalCard') : anchor).after(bc); }
    bc.hidden = false;
    const full = b.min >= BANK_FULL;
    bc.innerHTML = '';
    bc.append(el(`<div class="cb-goal-top"><strong>${full ? '광고 없는 시간이 가득 찼어요' : '광고 없는 시간 모으는 중'}</strong><small>앱을 꺼 둔 동안 1시간에 5분씩 쌓여요</small></div>`));
    bc.append(el(`<div class="cb-bar" aria-hidden="true"><i style="width:${Math.round(b.min / BANK_FULL * 100)}%"></i></div>`));
    bc.append(el(`<p class="cb-bank-num"><b>${b.min}분 / ${BANK_FULL}분</b></p>`));
    const take = el(`<button type="button" class="primary cb-take">광고 없이 ${b.min}분 받기</button>`);
    take.onclick = bankTake;
    bc.append(take);
  }

  // ---- 연결 ----
  // 정리(공간 확보, 오늘의 정리, 사진 줄여 저장)가 기록되면 7일 목표 칸을 채운다.
  window.addEventListener('photosok-saved', onActivity);
  window.addEventListener('photosok-streak', () => { if (H()?.activeToday()) onActivity(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      const b = bank(); b.leftAt = Date.now(); save(BANK, b);
      reschedule();
    } else {
      bankAccrue(); syncHome(); reschedule();
    }
  });
  const boot = () => { bankAccrue(); syncHome(); reschedule(); };
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', () => setTimeout(boot, 0)); else setTimeout(boot, 0);
  window.addEventListener('photosok-media', () => setTimeout(syncHome, 0));
  // 사진 줄이기 결과를 저장하면(앱에서만) 결과 목록 아래에 내일 약속 카드를 붙인다.
  document.addEventListener('photosok-saved', () => { if (inApp() && document.body.dataset.screen === 'work' && !$('queueSection')?.hidden) attach($('queueSection')); });

  window.PhotoSokComeback = Object.freeze({ attach, onNotify, syncHome, _plan: plan });
})();
