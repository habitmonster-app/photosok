'use strict';
// 첫 실행 소개(1.39부터 1장). 언제든 건너뛸 수 있고, 한 번 보면 다시 나오지 않는다.
// 자동 검사(브라우저 자동화)에서는 띄우지 않는다. 주소에 ?onboard=1 을 붙이면 항상 보인다.
(() => {
  const KEY = 'photosok-onboarded';
  const force = /[?&]onboard=1/.test(location.search);
  let seen = false;
  try { seen = localStorage.getItem(KEY) === '1'; } catch (_) {}
  if (!force && (seen || navigator.webdriver)) return;

  // 1.39: 소개는 1장. 첫 버튼에서 바로 해 보게 한다(설명보다 먼저 한 번 성공).
  // 공간 확보를 쓸 수 있으면 첫 버튼이 곧바로 사진 접근을 묻고 정리할 사진을 찾는다. 못 쓰는 곳(웹, 안드로이드 10 이하)은 '사진 줄이기'.
  const bridge = window.PhotoSokNative;
  let canClean = false;
  try { canClean = !!(bridge && typeof bridge.mediaStatus === 'function' && bridge.mediaStatus() !== 'unsupported'); } catch (_) {}
  const SLIDES = [canClean
    ? { art: '<div class="ob-big"><s>저장공간 가득</s><b>-2.4GB</b></div>', title: '폰 용량, 사진부터 비워요', text: '버튼 한 번이면 비울 수 있는 사진을 찾아요. 사진은 휴대폰 밖으로 나가지 않고, 지운 사진은 30일 안에 되살릴 수 있어요.' }
    : { art: '<div class="ob-big"><s>5.2MB</s><b>480KB</b></div>', title: '원하는 용량으로 딱', text: '사진을 고르면 바로 줄여요. 원본은 그대로 남고, 파일은 휴대폰 밖으로 보내지 않아요.' }];
  const log = (action, at) => window.PhotoSokStats?.log('onboarding', { action, slide: at + 1 });
  const d = document.createElement('dialog');
  d.id = 'onboard'; d.className = 'onboard';
  d.innerHTML = `<div class="ob-track">${SLIDES.map((s, i) => `<section class="ob-slide" aria-hidden="${i ? 'true' : 'false'}"><div class="ob-art">${s.art}</div><h2>${s.title}</h2><p>${s.text}</p></section>`).join('')}</div>
    <div class="ob-actions ob-final" id="obFinal">
      ${canClean ? '<button type="button" class="primary ob-next" id="obClean">내 폰에서 비울 사진 찾기</button><button type="button" class="ob-next ob-alt" id="obShrink">사진 하나 골라 줄이기</button>' : '<button type="button" class="primary ob-next" id="obShrink">사진 골라 줄여 보기</button>'}
      <button type="button" class="ob-skip" id="obLater">그냥 둘러볼게요</button>
    </div>`;
  const i = 0;
  function done(then) {
    try { localStorage.setItem(KEY, '1'); } catch (_) {}
    d.close();
    if (then) setTimeout(then, 60);
  }
  function init() {
    document.body.append(d);
    d.querySelector('#obLater').onclick = () => { log('browse', i); done(); };
    d.querySelector('#obClean')?.addEventListener('click', () => { log('clean', i); done(() => window.PhotoSokCleanup?.open(null, { ask: true })); });
    d.querySelector('#obShrink').onclick = () => { log('shrink', i); done(() => document.getElementById('heroGo')?.click()); };
    d.addEventListener('cancel', e => { e.preventDefault(); log('skip', i); done(); });
    d.addEventListener('close', () => d.remove());
    d.showModal();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
