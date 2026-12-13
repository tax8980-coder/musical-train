/* 방문 통계 띠 (2026-12-12 홈 → 2026-12-13 전 페이지 헤더로 확대)
   - 13개 HTML 모두에 붙어 있다. 소개 아래 가로 띠는 그 영역이 있는 홈에만 생긴다.
   - /api/public-stats 의 '사람 기준' 누적 조회수·방문자 수만 보여 준다.
     크롤러 수·체류시간은 일반 방문자에게 의미가 없어 공개하지 않는다(서버에서도 안 내보냄).
   - 넓은 화면(≥1400px): 헤더 로고 왼쪽 빈 자리에 두 줄.
   - 그보다 좁으면 로고와 부딪히므로 숨기고, 대표 세무사 소개 아래 가로 한 줄로 대신 보여 준다.
   - 숫자를 못 받으면 아무것도 그리지 않는다(빈 칸이나 0이 보이지 않도록).
   CSS 는 styles.css 를 건드리지 않도록 이 파일 안에서 주입한다. */
(function () {
  'use strict';

  /* 방문자 의견 상자(👍/👎)도 여기서 함께 불러온다 — 모든 페이지에 이 파일이 붙어 있으므로 (2026-12-13) */
  (function () {
    if (document.querySelector('script[data-jy-fb]')) return;
    var fs = document.createElement('script');
    fs.src = '/assets/feedback.js?v=6';
    fs.defer = true;
    fs.setAttribute('data-jy-fb', '');
    document.head.appendChild(fs);
  })();

  var CSS = ''
    + '.site-header.is-static{position:relative}'
    + '.jy-stat{font-size:.7rem;color:#3A4A5E;line-height:1.3}'
    + '.jy-stat b{font-size:.92rem;color:#1E3A5F;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:-.01em}'
    /* 헤더 로고 왼쪽: 컨테이너(1120px) 바깥에 오른쪽 정렬로 붙인다.
       흰 헤더 위에서 또렷하도록 남색 바탕 + 흰 숫자 (2026-12-13, 옅은 회색 바탕은 글자와 구분이 안 됐음) */
    + '.jy-stat--hdr{position:absolute;top:50%;transform:translateY(-50%);'
    + 'right:calc(50% + 560px + 16px);display:flex;flex-direction:column;gap:2px;'
    + 'padding:8px 13px;border-radius:11px;background:#1E3A5F;border:1px solid #1E3A5F;'
    + 'box-shadow:0 2px 8px rgba(30,58,95,.18);white-space:nowrap;text-align:right;color:#D6E2F0;font-weight:600}'
    + '.jy-stat--hdr span{display:block}'
    + '.jy-stat--hdr b{color:#fff;margin-left:4px}'
    + '@media (max-width:1399px){.jy-stat--hdr{display:none}}'
    /* 좁은 화면 대체: 소개 아래 가로 한 줄 */
    /* 소개 영역이 grid 라 끼워 넣은 줄이 한 칸에 갇히지 않도록 전체 폭을 쓰게 한다 */
    + '.jy-stat--band{grid-column:1/-1;justify-self:center;margin:14px auto 0;padding:9px 15px;'
    + 'border-radius:999px;background:#F4F8FD;border:1px solid #E3EBF5;'
    + 'text-align:center;width:fit-content;max-width:100%;font-size:.78rem}'
    + '.jy-stat--band b{font-size:.86rem}'
    + '@media (min-width:1400px){.jy-stat--band{display:none}}'
    + '@media (max-width:560px){.jy-stat--band{font-size:.72rem;padding:8px 12px;line-height:1.5}}';

  function n(x) { return Number(x || 0).toLocaleString('ko-KR'); }

  function sinceText(d) {
    var m = /^(\d{4})-(\d{2})-/.exec(d || '');
    return m ? m[1] + '년 ' + Number(m[2]) + '월부터' : '';
  }

  function draw(s) {
    if (!s || (!s.pv && !s.visitors)) return;

    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);

    var since = sinceText(s.since);
    var tip = (since ? since + ' ' : '') + '사람 방문만 집계한 누적 수치입니다.';

    var hdr = document.querySelector('.site-header');
    if (hdr) {
      var box = document.createElement('div');
      box.className = 'jy-stat jy-stat--hdr';
      box.title = tip;
      box.innerHTML = '<span>누적 조회 <b>' + n(s.pv) + '</b></span>'
                    + '<span>방문자 <b>' + n(s.visitors) + '</b></span>';
      hdr.appendChild(box);
    }

    var anchor = document.querySelector('.profile-intro__creds')
              || document.querySelector('.profile-intro .container');
    if (anchor) {
      var band = document.createElement('p');
      band.className = 'jy-stat jy-stat--band';
      band.title = tip;
      band.innerHTML = (since ? since + ' ' : '') + '누적 <b>' + n(s.pv) + '</b>회 읽혔고, '
                     + '<b>' + n(s.visitors) + '</b>분이 찾아 주셨습니다.';
      anchor.parentNode.insertBefore(band, anchor.nextSibling);
    }
  }

  function run() {
    try {
      fetch('/api/public-stats', { credentials: 'omit' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { if (j && j.ok) draw(j.stats); })
        .catch(function () {});
    } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
