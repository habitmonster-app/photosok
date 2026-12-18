'use strict';
// 업데이트 소식: 이미 앱을 쓰던 사람이 새 버전으로 업데이트한 뒤 처음 열 때 한 번만 아래에서 올라오는 카드.
// 처음 설치한 사람은 첫 실행 소개(onboard.js)를 보므로 이 카드는 띄우지 않고 '본 것'으로 해 둔다.
// 새 버전을 낼 때: ID를 바꾸고 ITEMS를 그 버전의 새 기능으로 고친다(ID가 같으면 다시 뜨지 않는다).
// 자동 검사(브라우저 자동화)에서는 띄우지 않는다. 주소에 ?whatsnew=1 을 붙이면 항상 보인다.
(() => {
  const ID = '1.39';
  const KEY = 'photosok-whatsnew';
  const force = /[?&]whatsnew=1/.test(location.search);
  const get = k => { try { return localStorage.getItem(k); } catch (_) { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} };
  const $ = id => document.getElementById(id);
  const visible = node => !!node && !node.hidden && getComputedStyle(node).display !== 'none';

  // 보여 줄 새 기능. when: 이 폰에서 쓸 수 있을 때만 보인다.
  // go: 누르면 그 기능을 바로 연다. 최대 4개.
  const IOS = () => document.documentElement.classList.contains('ios-app');
  const ITEMS = [
    // 1.39: 7일 목표(하루 한 칸, 7칸째 큰 상 광고 없이 3일), 광고 없는 시간 저금통, 내일 알림(켠 사람만)
    { icon: 'i-check', color: '#c8f04a', title: '7일 목표', text: '하루에 한 번 정리하면 한 칸씩 채워져요. 7칸을 채우면 3일 동안 광고 없이 써요.', when: () => visible($('dailyCard0')) && typeof window.PhotoSokNative?.grantAdFree === 'function', go: () => $('dailyCard0').click() },
    { icon: 'i-sparkle', color: '#ffb35c', title: '광고 없는 시간 모으기', text: '앱을 꺼 둔 동안 1시간에 5분씩 광고 없는 시간이 쌓여요.', when: () => visible($('dailyCard0')) && typeof window.PhotoSokNative?.grantAdFree === 'function' },
    // 1.38: 성장·추억 앨범(아이·반려동물·커플 사진을 개월별로, 포토북 PDF)
    { icon: 'i-heart', color: '#ff9cc6', title: '성장·추억 앨범', text: '아이·반려동물·커플 사진을 개월별로 모아 포토북 PDF로 만들어요.', when: () => visible($('growTile')), go: () => $('growTile').click() },
    // 1.37 (1.37을 건너뛴 사람도 보게 남겨 둠): 아이폰에도 공간 확보·오늘의 정리가 생김. 안드로이드는 의견 보내기·친구에게 알려주기만.
    { icon: 'i-space', color: '#ffb35c', title: '아이폰에서도 공간 확보', text: '큰 사진·똑같은 사진·스크린샷·큰 동영상을 찾아 정리해요.', when: () => IOS() && visible($('cleanTile')), go: () => $('cleanTile').click() },
    { icon: 'i-flame', color: '#ffa24d', title: '오늘의 정리 5분', text: '하루 사진 10장, 밀어서 남기거나 버리면 끝나요.', when: () => IOS() && visible($('dailyCard0')), go: () => $('dailyCard0').click() },
    { icon: 'i-text', color: '#7fb2ff', title: '의견 보내기', text: '불편한 점이나 원하는 기능을 바로 보낼 수 있어요.', when: () => visible($('sendFeedback')), go: () => $('sendFeedback').scrollIntoView({ behavior: 'smooth', block: 'center' }) },
    { icon: 'i-heart', color: '#ff8fb1', title: '친구에게 알려주기', text: '도움이 됐다면 카톡으로 앱을 알려 주세요.', when: () => visible($('shareApp')), go: () => $('shareApp').click() },
  ];

  let d = null;
  function build(items) {
    d = document.createElement('dialog');
    d.id = 'whatsNew'; d.className = 'sheet whatsnew';
    d.innerHTML = `<div class="sheet-grip" aria-hidden="true"></div>
      <p class="wn-kicker">업데이트 소식</p>
      <h2>새로 생긴 기능</h2>
      <ul class="wn-list"></ul>
      <button type="button" class="primary wn-ok" id="wnOk" autofocus>확인</button>`;
    const ul = d.querySelector('.wn-list');
    for (const it of items) {
      const li = document.createElement('li');
      const tag = it.go ? 'button' : 'div';
      li.innerHTML = `<${tag}${it.go ? ' type="button"' : ''} class="wn-item"><span class="wn-icon" style="background:${it.color}"><svg><use href="#${it.icon}"/></svg></span><span class="wn-text"><strong></strong><small></small></span>${it.go ? '<svg class="wn-chev"><use href="#i-chev"/></svg>' : ''}</${tag}>`;
      li.querySelector('strong').textContent = it.title;
      li.querySelector('small').textContent = typeof it.text === 'function' ? it.text() : it.text;
      if (it.go) li.firstElementChild.onclick = () => { close(); setTimeout(it.go, 50); };
      ul.append(li);
    }
    document.body.append(d);
    d.querySelector('#wnOk').onclick = close;
    d.addEventListener('click', e => { if (e.target === d) close(); });
    d.addEventListener('close', () => { set(KEY, ID); d.remove(); d = null; });
  }
  function close() { if (d?.open) d.close(); }

  function maybeShow() {
    if (!force) {
      if (navigator.webdriver) return;
      if (get(KEY) === ID) return;
      // 처음 설치한 사람(첫 실행 소개를 아직 안 봄)은 이번 버전 소식을 본 것으로 둔다.
      if (get('photosok-onboarded') !== '1') { set(KEY, ID); return; }
      // 위젯·알림·공유로 열어서 다른 창이 이미 떠 있거나 작업 화면이면 이번에는 건너뛰고 다음에 연다.
      if (document.querySelector('dialog[open]') || document.body.dataset.screen === 'work') return;
    }
    const items = ITEMS.filter(it => { try { return it.when(); } catch (_) { return false; } }).slice(0, 4);
    if (!items.length) { set(KEY, ID); return; }
    build(items);
    d.showModal();
  }
  // 첫 화면 카드(오늘의 정리 등)가 그려진 뒤에 판단한다.
  const start = () => setTimeout(maybeShow, 1200);
  if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
  window.PhotoSokWhatsNew = Object.freeze({ id: ID, show: () => { if (!d) { const items = ITEMS.filter(it => { try { return it.when(); } catch (_) { return false; } }).slice(0, 4); build(items); d.showModal(); } } });
})();
