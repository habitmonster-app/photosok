'use strict';
// 첫 실행 소개 3장. 언제든 건너뛸 수 있고, 한 번 보면 다시 나오지 않는다.
// 자동 검사(브라우저 자동화)에서는 띄우지 않는다. 주소에 ?onboard=1 을 붙이면 항상 보인다.
(() => {
  const KEY = 'photosok-onboarded';
  const force = /[?&]onboard=1/.test(location.search);
  let seen = false;
  try { seen = localStorage.getItem(KEY) === '1'; } catch (_) {}
  if (!force && (seen || navigator.webdriver)) return;

  // 1.37: 가장 많이 찾는 "폰 용량 부족"(공간 확보)을 먼저 보여 주고, 마지막 장에서 바로 해 볼 수 있게 한다.
  // 공간 확보를 못 쓰는 곳(웹, 안드로이드 10 이하)에서는 그 장을 빼고 '사진 줄이기'만 권한다.
  const bridge = window.PhotoSokNative;
  let canClean = false;
  try { canClean = !!(bridge && typeof bridge.mediaStatus === 'function' && bridge.mediaStatus() !== 'unsupported'); } catch (_) {}
  const SLIDES = [
    ...(canClean ? [{ art: '<div class="ob-big"><s>저장공간 가득</s><b>-2.4GB</b></div>', title: '폰 용량, 사진부터 비워요', text: '큰 사진은 줄여 바꾸고, 똑같은 사진·스크린샷·큰 동영상은 골라 지워요. 지운 사진은 30일 안에 되살릴 수 있어요.' }] : []),
    { art: '<div class="ob-big"><s>5.2MB</s><b>480KB</b></div>', title: '원하는 용량으로 딱', text: '100KB, 200KB, 500KB… 고르면 그 이하로 맞춰요. 원본 사진은 그대로 남아요.' },
    { art: '<div class="ob-icon"><svg><use href="#i-lock"/></svg></div>', title: '사진은 휴대폰 안에서만', text: canClean ? '줄이기·꾸미기는 사진 접근 권한 없이 써요. 공간 확보를 쓸 때만 사진 접근 권한을 물어요. 파일은 휴대폰 밖으로 보내지 않아요.' : '사진 접근 권한 없이 고른 사진만 열어요. 파일은 휴대폰 밖으로 보내지 않아요.' },
  ];
  const log = (action, at) => window.PhotoSokStats?.log('onboarding', { action, slide: at + 1 });
  const d = document.createElement('dialog');
  d.id = 'onboard'; d.className = 'onboard';
  d.innerHTML = `<div class="ob-track">${SLIDES.map((s, i) => `<section class="ob-slide" aria-hidden="${i ? 'true' : 'false'}"><div class="ob-art">${s.art}</div><h2>${s.title}</h2><p>${s.text}</p></section>`).join('')}</div>
    <div class="ob-dots" aria-hidden="true">${SLIDES.map(() => '<i></i>').join('')}</div>
    <div class="ob-actions" id="obSteps"><button type="button" class="ob-skip" id="obSkip">건너뛰기</button><button type="button" class="primary ob-next" id="obNext" autofocus>다음</button></div>
    <div class="ob-actions ob-final" id="obFinal" hidden>
      ${canClean ? '<button type="button" class="primary ob-next" id="obClean">공간 확보부터 해 보기</button><button type="button" class="ob-next ob-alt" id="obShrink">사진 줄이기부터 할게요</button>' : '<button type="button" class="primary ob-next" id="obShrink">사진 골라 줄여 보기</button>'}
      <button type="button" class="ob-skip" id="obLater">그냥 둘러볼게요</button>
    </div>`;
  let i = 0;
  const track = () => d.querySelector('.ob-track');
  function show(n) {
    i = Math.max(0, Math.min(SLIDES.length - 1, n));
    track().style.transform = `translateX(${-i * 100}%)`;
    d.querySelectorAll('.ob-slide').forEach((s, k) => s.setAttribute('aria-hidden', k !== i));
    d.querySelectorAll('.ob-dots i').forEach((dot, k) => dot.classList.toggle('on', k === i));
    const last = i === SLIDES.length - 1;
    d.querySelector('#obSteps').hidden = last;
    d.querySelector('#obFinal').hidden = !last;
  }
  function done(then) {
    try { localStorage.setItem(KEY, '1'); } catch (_) {}
    d.close();
    if (then) setTimeout(then, 60);
  }
  function init() {
    document.body.append(d);
    d.querySelector('#obSkip').onclick = () => { log('skip', i); done(); };
    d.querySelector('#obNext').onclick = () => show(i + 1);
    d.querySelector('#obLater').onclick = () => { log('browse', i); done(); };
    d.querySelector('#obClean')?.addEventListener('click', () => { log('clean', i); done(() => window.PhotoSokCleanup?.open()); });
    d.querySelector('#obShrink').onclick = () => { log('shrink', i); done(() => document.getElementById('heroGo')?.click()); };
    d.addEventListener('cancel', e => { e.preventDefault(); log('skip', i); done(); });
    d.addEventListener('close', () => d.remove());
    // 손가락으로 넘기기
    let x0 = null;
    d.addEventListener('pointerdown', e => { x0 = e.clientX; });
    d.addEventListener('pointerup', e => { if (x0 == null) return; const dx = e.clientX - x0; x0 = null; if (Math.abs(dx) > 50) show(i + (dx < 0 ? 1 : -1)); });
    show(0);
    d.showModal();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
