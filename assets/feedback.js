/* 방문자 의견 상자 「이 내용이 도움이 되었나요? 👍 도움됐어요 / 👎 아쉬워요」 (2026-12-13)
   - site-stats.js 가 모든 페이지에서 이 파일을 불러온다(페이지 HTML 은 건드리지 않음).
   - 놓는 자리
       창업가이드  : 탭(.st-panel)마다 끝 안내(.st-help-end) 바로 앞 → 키 /start.html?tab=<탭>
       세금계산기  : 탭([data-pane])마다 맨 끝                       → 키 /calculator.html#<탭>
       그 밖의 페이지: <main> 맨 끝 한 개                             → 키 = 경로
   - 숫자는 /api/feedback?base=<경로> 로 받아 버튼 옆에 공개한다(0이면 숫자를 감춤).
   - 같은 브라우저는 페이지(탭)마다 한 표(localStorage). 다른 쪽을 누르면 표가 옮겨 간다(이전 선택을 prev 로 보냄).
     서버도 IP·페이지·하루 한 표로 막는다.
   - 👎 를 누르면 숫자 줄·이유 고르기 없이 「더 도움이 될 수 있도록 노력하겠습니다.」만 보여 준다
     (2026-12-13 사용자 지시. 서버의 이유(why) 기능은 남아 있지만 화면에서는 쓰지 않음). */
(function () {
  'use strict';
  if (window.__jyFeedback) return;
  window.__jyFeedback = true;

  var REASONS = [['hard', '어려워요'], ['more', '정보가 부족해요'], ['wrong', '틀린 내용이 있어요'], ['etc', '기타']];

  var CSS = ''
    + '.jy-fb{margin:28px 0 8px;padding:18px 20px;border:1px solid #E3EBF5;border-radius:14px;background:#F8FBFF;text-align:center}'
    /* 질문과 버튼을 한 줄에 (2026-12-13). 좁은 화면에서 안 들어가면 버튼이 다음 줄로 내려간다 */
    + '.jy-fb__top{display:flex;align-items:center;justify-content:center;gap:10px 16px;flex-wrap:wrap}'
    + '.jy-fb__q{margin:0;font-size:17px;font-weight:700;color:#1E3A5F}'
    + '.jy-fb__btns{display:flex;justify-content:center;gap:10px;flex-wrap:wrap}'
    + '.jy-fb__b{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:9px 18px;border-radius:999px;'
    + 'border:1px solid #C9D7EA;background:#fff;color:#1E3A5F;font:inherit;font-size:16px;font-weight:700;cursor:pointer}'
    + '.jy-fb__b:hover{border-color:#2563EB;color:#2563EB}'
    + '.jy-fb__b.is-mine{background:#1E3A5F;border-color:#1E3A5F;color:#fff;cursor:default}'
    + '.jy-fb[data-mine] .jy-fb__btns .jy-fb__b:not(.is-mine){opacity:.7}'
    + '.jy-fb[data-mine] .jy-fb__btns .jy-fb__b:not(.is-mine):hover{opacity:1}'
    + '.jy-fb__n{font-variant-numeric:tabular-nums;font-weight:800}'
    + '.jy-fb__n:empty{display:none}'
    + '.jy-fb__why{margin-top:12px}'
    + '.jy-fb__why p{margin:0 0 8px;font-size:15px;color:#3A4A5E}'
    + '.jy-fb__why .jy-fb__b{min-height:38px;padding:6px 14px;font-size:15px;font-weight:600}'
    + '.jy-fb__thx{margin:10px 0 0;font-size:15px;color:#2563EB;font-weight:600}'
    + '.jy-fb__thx:empty{display:none}'
    /* 휴대폰도 한 줄 (2026-12-13): 질문을 「도움이 되었나요?」로 줄이고 글자·여백을 줄인다 */
    + '@media (max-width:560px){.jy-fb{padding:12px 8px}'
    + '.jy-fb__top{flex-wrap:nowrap;gap:5px}.jy-fb__btns{flex-wrap:nowrap;gap:4px}'
    + '.jy-fb__q{font-size:13px;flex:0 1 auto;min-width:0;word-break:keep-all;line-height:1.3;letter-spacing:-.02em}.jy-fb__q .jy-fb__lg{display:none}'
    + '.jy-fb__top .jy-fb__b{min-height:38px;padding:6px 6px;font-size:13px;gap:2px;white-space:nowrap;flex:0 0 auto;letter-spacing:-.02em}'
    + '.jy-fb__thx{font-size:14px}}'
    + '@media (max-width:359px){.jy-fb{padding:12px 6px}.jy-fb__top{gap:4px}.jy-fb__btns{gap:3px}.jy-fb__q{font-size:12px}.jy-fb__top .jy-fb__b{padding:5px 5px;font-size:12px}}';

  function n(x) { return Number(x || 0).toLocaleString('ko-KR'); }

  function basePath() {
    var p = location.pathname || '/';
    if (/^\/index\.html?$/i.test(p)) p = '/';
    return p;
  }

  function store(key, val) {
    try {
      if (val === undefined) return localStorage.getItem('jyfb:' + key);
      localStorage.setItem('jyfb:' + key, val);
    } catch (e) { return null; }
    return null;
  }

  function post(body, cb) {
    try {
      var x = new XMLHttpRequest();
      x.open('POST', '/api/feedback', true);
      x.setRequestHeader('Content-Type', 'application/json');
      x.onload = function () {
        var r = null;
        try { r = JSON.parse(x.responseText); } catch (e) {}
        cb(r);
      };
      x.onerror = function () { cb(null); };
      x.send(JSON.stringify(body));
    } catch (e) { cb(null); }
  }

  var boxes = [];

  var MSG_DOWN = '더 도움이 될 수 있도록 노력하겠습니다.';

  // 숫자는 버튼 옆에만 보인다. 「N명 중 M명이…」 줄은 사용자 지시로 뺐다(2026-12-13).
  function paint(box, c) {
    c = c || { up: 0, down: 0 };
    box.querySelector('[data-n="up"]').textContent = c.up ? n(c.up) : '';
    box.querySelector('[data-n="down"]').textContent = c.down ? n(c.down) : '';
  }


  // 내가 고른 쪽을 표시한다. 다른 쪽은 계속 누를 수 있다(선택 바꾸기, 2026-12-13).
  function mark(box, vote) {
    box.setAttribute('data-mine', vote);
    box.querySelectorAll('.jy-fb__btns .jy-fb__b').forEach(function (b) {
      var on = b.getAttribute('data-v') === vote;
      b.classList.toggle('is-mine', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function showWhy(box, key) {
    var w = box.querySelector('.jy-fb__why');
    w.hidden = false;
    w.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        var reason = b.getAttribute('data-r');
        w.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
        b.classList.add('is-mine');
        store(key, 'down:' + reason);
        post({ page: key, vote: 'why', reason: reason }, function () {});
        box.querySelector('.jy-fb__thx').textContent = '알려 주셔서 감사합니다. 더 알기 쉽게 고쳐 보겠습니다.';
        setTimeout(function () { w.hidden = true; }, 1200);
      });
    });
  }

  function build(key) {
    var box = document.createElement('div');
    box.className = 'jy-fb';
    box.setAttribute('data-fb-key', key);
    var why = REASONS.map(function (r) {
      return '<button type="button" class="jy-fb__b" data-r="' + r[0] + '">' + r[1] + '</button>';
    }).join(' ');
    box.innerHTML = ''
      + '<div class="jy-fb__top">'
      + '<p class="jy-fb__q"><span class="jy-fb__lg">이 내용이 </span>도움이 되었나요?</p>'
      + '<div class="jy-fb__btns">'
      + '<button type="button" class="jy-fb__b" data-v="up">👍 도움됐어요 <span class="jy-fb__n" data-n="up"></span></button>'
      + '<button type="button" class="jy-fb__b" data-v="down">👎 아쉬워요 <span class="jy-fb__n" data-n="down"></span></button>'
      + '</div></div>'
      + '<div class="jy-fb__why" hidden><p>어떤 점이 아쉬웠나요?</p>' + why + '</div>'
      + '<p class="jy-fb__thx"></p>';

    var mine = store(key);
    if (mine) {
      var mv = mine.split(':')[0];
      mark(box, mv);
      box.querySelector('.jy-fb__thx').textContent = mv === 'down' ? MSG_DOWN : '도움이 되었다니 기쁩니다. 감사합니다!';
    }
    box.querySelectorAll('.jy-fb__btns .jy-fb__b').forEach(function (b) {
      b.addEventListener('click', function () {
        var vote = b.getAttribute('data-v');
        var prev = box.getAttribute('data-mine') || '';
        if (vote === prev || box.getAttribute('data-busy')) return;
        box.setAttribute('data-busy', '1');
        mark(box, vote);
        store(key, vote);
        box.querySelector('.jy-fb__thx').textContent = vote === 'up'
          ? '도움이 되었다니 기쁩니다. 감사합니다!' : MSG_DOWN;
        post({ page: key, vote: vote, prev: prev }, function (r) {
          box.removeAttribute('data-busy');
          if (r && r.counts) paint(box, r.counts);
        });
      });
    });
    boxes.push(box);
    return box;
  }

  function mount() {
    var base = basePath();
    var placed = false;

    // 창업가이드: 탭마다
    document.querySelectorAll('.st-panel[data-panel]').forEach(function (p) {
      var tab = p.getAttribute('data-panel');
      var key = tab === 'start' ? base : base + '?tab=' + tab;
      var box = build(key);
      var end = p.querySelector(':scope > .st-help-end');
      if (end) p.insertBefore(box, end); else p.appendChild(box);
      placed = true;
    });

    // 세금계산기: 탭마다
    if (!placed && base === '/calculator.html') {
      document.querySelectorAll('.calc-wrap[data-pane]').forEach(function (p) {
        p.appendChild(build(base + '#' + p.getAttribute('data-pane')));
        placed = true;
      });
    }

    // 그 밖의 페이지: 본문 끝 한 개
    if (!placed) {
      var main = document.querySelector('main');
      if (!main) return;
      var wrap = document.createElement('div');
      wrap.className = 'container';
      wrap.style.paddingBottom = '24px';
      wrap.appendChild(build(base));
      main.appendChild(wrap);
    }

    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);

    // 공개 숫자
    try {
      var x = new XMLHttpRequest();
      x.open('GET', '/api/feedback?base=' + encodeURIComponent(base), true);
      x.onload = function () {
        var r = null;
        try { r = JSON.parse(x.responseText); } catch (e) {}
        if (!r || !r.counts) return;
        boxes.forEach(function (b) { paint(b, r.counts[b.getAttribute('data-fb-key')]); });
      };
      x.send();
    } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
