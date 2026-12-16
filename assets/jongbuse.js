/* 종합부동산세 개정 시뮬레이터 (jongbuse.html 전용)
   근거: 종합부동산세법 일부개정법률안(대안, 의안 2223417, 2026-12-02 국회 본회의 통과)
         제7조·제8조·제9조·제10조의2·제13조·제14조 및 부칙 + 현행 종합부동산세법.
   - 모든 계산은 브라우저 안에서만 이뤄지며 입력값은 서버로 전송하지 않는다.
   - 금액 단위: 공시가격은 화면·내부 모두 '원', 보정액은 화면 '만원' / 내부 '원'.
   - 공유 주소: 입력값을 담을 수 있다(맨 아래 '공유 주소' 절). v=1 이 붙은 주소로 들어오면
     예시 사례 대신 그 값으로 채운다. */
(function () {
  'use strict';

  var Y = [2026, 2027, 2028];

  /* ── 세율표 ─────────────────────────────────────────────
     EDGES 는 과세표준 구간의 상한(억원). 각 배열은 구간별 세율. */
  var EDGES    = [3, 6, 12, 25, 50, 94, Infinity];
  var R26_LOW  = [.005, .007, .010, .013, .015, .020, .027]; // 현행 2주택 이하
  var R26_HIGH = [.005, .007, .010, .020, .030, .040, .050]; // 현행 3주택 이상(중과)
  var R27_LOW  = [.005, .007, .013, .015, .020, .027, .035]; // 개정 2027년 2주택 이하
  var R_SINGLE = [.005, .007, .013, .020, .030, .040, .050]; // 2028년 이후 단일세율(= 2027년 3주택 이상)

  var LAND_EDGES = [15, 45, Infinity];                        // 종합합산 토지
  var SEP_EDGES  = [200, 400, Infinity];                      // 별도합산 토지
  var SEP_RATES  = [.005, .006, .007];

  function $(id) { return document.getElementById(id); }
  function num(id) { var n = Number(String($(id).value).replace(/,/g, '')); return isFinite(n) ? n : 0; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function won(x) { return Math.round(x).toLocaleString('ko-KR') + '원'; }
  function eok(x) {
    if (!isFinite(x)) return '—';
    return Number((x / 1e8).toFixed(4)).toLocaleString('ko-KR') + '억원';
  }
  function pct(x) { return Number(x.toFixed(1)).toLocaleString('ko-KR') + '%'; }

  /* 누진세율 적용: bounds(억원) 구간별로 rates 를 곱해 더한다 */
  function progressive(base, bounds, rates) {
    var prev = 0, tax = 0;
    for (var i = 0; i < rates.length; i++) {
      var top = bounds[i] * 1e8;
      tax += Math.max(0, Math.min(base, top) - prev) * rates[i];
      if (base <= top) break;
      prev = top;
    }
    return Math.round(tax);
  }

  function ageRate(a) { return a >= 70 ? .4 : a >= 65 ? .3 : a >= 60 ? .2 : 0; }
  function longRate(y) { return y >= 15 ? .5 : y >= 10 ? .4 : y >= 5 ? .2 : 0; }   // 현행 보유 / 개정 거주
  function holdRate27(y) { return y >= 15 ? .25 : y >= 10 ? .2 : y >= 5 ? .1 : 0; } // 2027년 보유기간 특례(제9조제9항)

  /* ── 한 해의 세액 계산 ───────────────────────────────── */
  function calc(o) {
    var land = (o.mode === 'land' || o.mode === 'separate');
    var oneHouse = (o.mode === 'single');            // 1세대 1주택자(공동명의 특례 포함)
    var threshold = 0, ded = 0, rateLabel = '';

    if (land) {
      ded = threshold = (o.mode === 'land' ? 5 : 80) * 1e8;
    } else if (o.mode === 'corp') {
      ded = threshold = 0;                            // 개정 제7조제1항제2호: 법인 0원
    } else if (oneHouse) {
      threshold = (o.year === 2026 ? 12 : 14) * 1e8;
      ded = (o.year === 2026 ? 12 : (o.resident ? 14 : 12)) * 1e8;
    } else if (o.mode === 'jointOne') {               // 공동명의 1주택자가 각자 납세의무를 지는 경우
      threshold = 9e8;
      ded = ((o.year === 2026 || o.resident) ? 9 : 6) * 1e8;
    } else {                                          // 그 밖의 개인(다주택 등)
      threshold = 9e8;
      ded = o.year === 2026 ? 9e8
        : 4e8 + 5e8 * (o.price > 0 ? clamp(o.resprice / o.price, 0, 1) : 0);
    }

    // 2027년부터는 제7조제1항의 판정금액을 넘지 못하면 주택분 납세의무 자체가 없다.
    var gate = (o.year >= 2027 && !land && o.mode !== 'corp');
    var notLiable = gate ? o.price <= threshold : (land ? o.price <= ded : false);
    var base = notLiable ? 0 : Math.floor(Math.max(0, o.price - ded) * o.ratio / 100);

    var gross;
    if (o.mode === 'land') {
      gross = progressive(base, LAND_EDGES, [.01, .02, o.year >= 2028 ? .04 : .03]);
      rateLabel = '종합합산 토지(45억 초과 ' + (o.year >= 2028 ? '4.0%' : '3.0%') + ')';
    } else if (o.mode === 'separate') {
      gross = progressive(base, SEP_EDGES, SEP_RATES);
      rateLabel = '별도합산 토지(0.5~0.7%)';
    } else if (o.mode === 'corp') {
      var cr2 = o.year >= 2028 ? .05 : (o.year === 2027 ? (o.count >= 3 ? .05 : .035) : (o.count >= 3 ? .05 : .027));
      gross = Math.round(base * cr2);
      rateLabel = '법인 단일세율 ' + pct(cr2 * 100);
    } else {
      var table, label;
      if (o.year === 2026) {
        table = o.count >= 3 ? R26_HIGH : R26_LOW;
        label = o.count >= 3 ? '현행 3주택 이상 중과세율(0.5~5.0%)' : '현행 2주택 이하 세율(0.5~2.7%)';
      } else if (o.year === 2027) {
        table = o.count >= 3 ? R_SINGLE : R27_LOW;
        label = o.count >= 3 ? '2027년 3주택 이상(단일세율표 0.5~5.0%)' : '2027년 2주택 이하(0.5~3.5%)';
      } else {
        table = R_SINGLE;
        label = '2028년 단일세율(주택 수 무관, 0.5~5.0%)';
      }
      gross = progressive(base, EDGES, table);
      rateLabel = label;
    }

    var property = Math.min(gross, Math.max(0, o.prop));
    var net = gross - property;

    // 1세대 1주택자 세액공제(고령자 + 장기보유/장기거주)
    var ar = 0, hr = 0, sr = 0, limit = Infinity;
    if (oneHouse) {
      ar = ageRate(o.age);
      if (o.year === 2026) { hr = longRate(o.hold); }
      else if (o.year === 2027) { hr = holdRate27(o.hold); sr = longRate(o.stay); limit = 8e6; }
      else { sr = longRate(o.stay); limit = 6e6; }
    }
    var cr = Math.min(.8, ar + Math.max(hr, sr));
    var credit = Math.min(Math.round(net * cr), limit);
    var capUsed = o.mode === 'corp' ? 0 : Math.min(Math.max(0, net - credit), Math.max(0, o.cap));
    var tax = Math.max(0, net - credit - capUsed);
    var rural = Math.round(tax * .2);

    return {
      threshold: threshold, gate: gate, ded: ded, ratio: o.ratio, base: base, gross: gross,
      property: property, net: net, ar: ar, hr: hr, sr: sr, cr: cr, limit: limit,
      credit: credit, capUsed: capUsed, tax: tax, rural: rural, total: tax + rural,
      price: o.price, notLiable: notLiable, rateLabel: rateLabel, usedStay: sr >= hr
    };
  }

  /* 부부 각자 과세분을 합친다(세액공제는 각자 1세대 1주택자가 아니므로 없음) */
  function combine(a, b) {
    var out = {}, keys = ['base', 'gross', 'property', 'net', 'credit', 'capUsed', 'tax', 'rural', 'total', 'price', 'ded'];
    keys.forEach(function (k) { out[k] = a[k] + b[k]; });
    out.threshold = a.threshold; out.gate = a.gate; out.ratio = a.ratio;
    out.ar = out.hr = out.sr = out.cr = 0; out.limit = Infinity;
    out.notLiable = a.notLiable && b.notLiable;
    out.rateLabel = a.rateLabel; out.usedStay = false;
    return out;
  }

  /* ── 입력칸 만들기 ───────────────────────────────────── */
  var FIELDS = {
    price:    ['공시가격 합계액 (원)', [3000000000, 3000000000, 3000000000], 0, 1e13, 1, true],
    resprice: ['거주주택 공시가격 (원)', [1500000000, 1500000000, 1500000000], 0, 1e13, 1, true],
    age:      ['만 나이 (세)', [65, 66, 67], 0, 120, 1],
    hold:     ['보유기간 (년)', [15, 16, 17], 0, 120, .1],
    stay:     ['거주기간 (년)', [0, 0, 0], 0, 120, .1],
    ratio:    ['공정시장가액비율 (%)', [60, 70, 70], 0, 100, 1]
  };
  var ADJ = {
    prop:  ['공제할 재산세액', [0, 0, 0]],
    cap:   ['세부담상한 초과세액', [0, 0, 0]],
    propA: ['개별과세 A: 공제할 재산세액', [0, 0, 0]],
    capA:  ['개별과세 A: 세부담상한 초과세액', [0, 0, 0]],
    propB: ['개별과세 B: 공제할 재산세액', [0, 0, 0]],
    capB:  ['개별과세 B: 세부담상한 초과세액', [0, 0, 0]]
  };

  /* 원 단위로 입력받는 금액칸(공시가격·거주주택 가액) */
  var MONEY = [];
  Object.keys(FIELDS).forEach(function (k) {
    if (FIELDS[k][5]) { MONEY.push(k + '0'); MONEY.push(k + '1'); MONEY.push(k + '2'); }
  });
  function comma(n) { return Math.round(Number(n) || 0).toLocaleString('ko-KR'); }

  function buildRows(tableId, defs, isAdj) {
    var html = Object.keys(defs).map(function (k) {
      var d = defs[k];
      var money = !isAdj && d[5];
      var min = isAdj ? 0 : d[2], max = isAdj ? 1e9 : d[3], step = isAdj ? 1 : d[4];
      return '<tr id="row_' + k + '"><th>' + esc(d[0]) + '</th>' + d[1].map(function (v, i) {
        if (money) {
          return '<td><input type="text" inputmode="numeric" autocomplete="off" id="' + k + i +
            '" aria-label="' + Y[i] + '년 ' + esc(d[0]) + '" value="' + comma(v) + '" />' +
            '<span class="jb-unit" id="u_' + k + i + '"></span></td>';
        }
        return '<td><input type="number" id="' + k + i + '" aria-label="' + Y[i] + '년 ' + esc(d[0]) +
          '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + v + '" /></td>';
      }).join('') + '</tr>';
    }).join('');
    $(tableId).querySelector('tbody').innerHTML = html;
  }
  buildRows('jbInputs', FIELDS, false);
  buildRows('jbAdjust', ADJ, true);

  /* 해가 지나면 나이·보유기간·거주기간은 그만큼 늘어난다.
     2026년 값에서 2027년 +1, 2028년 +2 를 만든다.
     거주기간만 예외: 0 이면 "거주하지 않는다"는 뜻이므로 계속 0 으로 둔다
     (자동으로 1년이 붙으면 넣지도 않은 거주 세액공제가 생긴다). */
  function stepYears(k, v0) {
    var v = Number(v0) || 0;
    if (k === 'stay' && v <= 0) return [0, 0, 0];
    return [v, v + 1, v + 2];
  }
  var AGING = ['age', 'hold', 'stay'];

  /* 2026년 칸에서 2027·2028년 칸을 다시 채운다. 사용자가 뒤 칸을 직접 고쳤더라도
     2026년을 다시 건드리면 이 규칙으로 돌아온다(공시가격 동기화와 같은 방식). */
  function spreadAging(k) {
    var vs = stepYears(k, $(k + '0').value);
    $(k + '1').value = vs[1];
    $(k + '2').value = vs[2];
  }

  function setRow(k, vs) {
    var money = FIELDS[k] && FIELDS[k][5];
    vs.forEach(function (v, i) { $(k + i).value = money ? comma(v) : v; });
  }
  /* 입력 중 콤마 다시 찍기(커서 위치 보정) */
  function reformat(el) {
    var raw = String(el.value).replace(/[^\d]/g, '');
    var before = el.value, pos = el.selectionStart;
    var out = raw ? Number(raw).toLocaleString('ko-KR') : '';
    if (out === before) return;
    el.value = out;
    try {
      var d = out.length - before.length;
      el.setSelectionRange(Math.max(0, pos + d), Math.max(0, pos + d));
    } catch (e) {}
  }
  function syncUnits() {
    MONEY.forEach(function (id) {
      var sp = $('u_' + id);
      if (sp) sp.textContent = eok(num(id));
    });
  }
  function cls(d) { return d > 0 ? 'up' : d < 0 ? 'down' : 'same'; }
  function delta(v, b) {
    var d = v - b;
    if (d === 0) return '변동 없음';
    var sign = d > 0 ? '▲ ' : '▼ ';
    var rate = b > 0 ? ' (' + (d > 0 ? '+' : '−') + pct(Math.abs(d) / b * 100) + ')' : (d > 0 ? ' (신규 발생)' : '');
    return sign + won(Math.abs(d)) + rate;
  }

  /* ── 화면 그리기 ─────────────────────────────────────── */
  function render() {
    var mode = $('jbMode').value;
    var land = (mode === 'land' || mode === 'separate');
    var isJoint = (mode === 'joint');
    var isCorp = (mode === 'corp');
    var isOther = (mode === 'other');
    var hasCredit = (mode === 'single' || isJoint);     // 세액공제 입력이 필요한 유형
    var resident = $('jbResident').value === 'yes';
    var count = Number($('jbCount').value);
    var share = clamp(num('jbShare'), 50, 99.99) / 100;
    var notes = [];

    $('jbCountWrap').hidden = !(isOther || isCorp);
    $('jbResWrap').hidden = !hasCredit;
    $('jbShareWrap').hidden = !isJoint;
    $('row_resprice').hidden = !isOther;
    ['age', 'hold', 'stay'].forEach(function (k) { $('row_' + k).hidden = !hasCredit; });
    ['propA', 'propB', 'capA', 'capB'].forEach(function (k) { $('row_' + k).hidden = !isJoint; });
    $('row_cap').hidden = isCorp;
    $('jbJointBox').hidden = !isJoint;

    $('jbModeNote').textContent = land
      ? '해당 과세유형 토지의 공시가격 합계액만 넣습니다. 다른 유형과 합산하지 않습니다.'
      : isJoint ? '부부가 각자 납세의무를 지는 경우의 합계액과 1세대 1주택 특례 세액을 함께 계산해 적은 쪽을 씁니다.'
      : isOther ? '다주택자 등 일반 개인입니다. 2027년 기본공제가 거주주택 비중에 따라 달라지므로 거주주택 공시가격도 넣습니다(미거주면 0).'
      : isCorp ? '합산배제·감면이 없는 일반 법인입니다. 법인은 기본공제와 세부담상한이 없습니다.'
      : '합산배제·특례주택이 없는 일반적인 1세대 1주택 사례를 가정합니다.';

    syncUnits();
    refreshShare();

    var all = Y.map(function (year, i) {
      var price = Math.max(0, num('price' + i));
      var resprice = clamp(num('resprice' + i), 0, price);
      var hold = clamp(num('hold' + i), 0, 120);
      var stay = clamp(num('stay' + i), 0, hold);
      var age = clamp(num('age' + i), 0, 120);

      // 공정시장가액비율: 2026년은 현행 시행령 값으로 고정, 2027년부터는 법정 하한 70% 이상
      var minRatio = year === 2026 ? (land ? 100 : 60) : 70;
      var ratio;
      if (year === 2026) { ratio = land ? 100 : 60; }
      else { ratio = clamp(num('ratio' + i), 70, 100); }
      $('ratio' + i).min = year === 2026 ? minRatio : 70;
      $('ratio' + i).disabled = (year === 2026);
      if (year === 2026) $('ratio' + i).value = ratio;
      if (year >= 2027 && num('ratio' + i) !== ratio) notes.push(year + '년 공정시장가액비율을 70~100% 범위로 보정했습니다.');
      if (hasCredit && num('stay' + i) > hold) notes.push(year + '년 거주기간을 보유기간 이내로 보정했습니다.');
      if (isOther && num('resprice' + i) > price) notes.push(year + '년 거주주택 가액을 공시가격 합계 이내로 보정했습니다.');

      var common = {
        year: year, mode: mode, price: price, resprice: resprice, age: age, hold: hold, stay: stay,
        resident: resident, ratio: ratio, count: (mode === 'single' ? 1 : count),
        prop: Math.max(0, num('prop' + i)) * 1e4,
        cap: isCorp ? 0 : Math.max(0, num('cap' + i)) * 1e4
      };

      if (isJoint) {
        var special = calc(Object.assign({}, common, { mode: 'single', count: 1 }));
        var a = calc(Object.assign({}, common, {
          mode: 'jointOne', count: 1, price: price * share,
          prop: Math.max(0, num('propA' + i)) * 1e4, cap: Math.max(0, num('capA' + i)) * 1e4
        }));
        var b = calc(Object.assign({}, common, {
          mode: 'jointOne', count: 1, price: price * (1 - share),
          prop: Math.max(0, num('propB' + i)) * 1e4, cap: Math.max(0, num('capB' + i)) * 1e4
        }));
        var individual = combine(a, b);
        var best = special.total <= individual.total ? '특례' : '개별';
        var picked = best === '특례' ? special : individual;
        return Object.assign({}, picked, { best: best, special: special, individual: individual });
      }
      return calc(common);
    });

    /* 안내 문구 */
    var warn = [];
    if (notes.length) warn.push(notes.filter(function (v, i, arr) { return arr.indexOf(v) === i; }).join(' '));
    if (!land && !isCorp) {
      var freed = all.filter(function (r, i) { return Y[i] >= 2027 && r.notLiable && r.price > 0; });
      if (freed.length) {
        warn.push('공시가격이 <b>납세의무 판정 기준(' + eok(all[2].threshold) + ')</b> 이하여서 2027년 이후 주택분 종합부동산세가 발생하지 않습니다.');
      }
    }
    if (hasCredit) {
      warn.push('개정법은 고령자·장기보유(거주) 세액공제를 받으려면 <b>해당 연도 9월 16일~9월 30일에 신청</b>하도록 했습니다(개정 제9조제12항).');
    }
    $('jbWarn').hidden = !warn.length;
    $('jbWarn').innerHTML = warn.join('<br />');

    var adjUsed = all.some(function (r) { return r.property > 0 || r.capUsed > 0; });
    $('jbBasis').textContent = adjUsed
      ? '입력하신 재산세 중복분·세부담상한 보정을 반영한 비교용 추정액입니다(농어촌특별세 포함).'
      : '재산세 중복분과 세부담상한을 반영하지 않은 비교용 추정액입니다(농어촌특별세 포함).';

    /* 카드 + 막대 */
    var baseline = all[0].total;
    var max = Math.max(1, all[0].total, all[1].total, all[2].total);
    $('jbCards').innerHTML = all.map(function (r, i) {
      return '<div class="jb-card' + (i === 0 ? ' is-base' : '') + '">' +
        '<div class="jb-cy">' + Y[i] + '년' + (i === 0 ? ' · 기준' : '') + '</div>' +
        '<div class="jb-cv">' + won(r.total) + '</div>' +
        '<div class="jb-cd ' + (i === 0 ? 'same' : cls(r.total - baseline)) + '">' +
        (i === 0 ? '비교 기준' : delta(r.total, baseline)) + '</div>' +
        (isJoint ? '<div class="jb-cy" style="margin-top:5px">' + r.best + ' 과세 기준</div>' : '') +
        '</div>';
    }).join('');
    $('jbBars').innerHTML = all.map(function (r, i) {
      var color = i === 0 ? '#8A9BAE' : (r.total > baseline ? '#B91C1C' : r.total < baseline ? '#047857' : '#2A5A9A');
      return '<div class="jb-bar"><span>' + Y[i] + '년</span>' +
        '<span class="jb-track"><span class="jb-fill" style="width:' + (r.total / max * 100) + '%;background:' + color + '"></span></span>' +
        '<span class="n">' + won(r.total) + '</span></div>';
    }).join('');
    $('jbMsg').textContent = '2028년은 2026년과 비교해 ' + delta(all[2].total, baseline) + (all[2].total === baseline ? '입니다.' : '입니다.');

    /* 상세 내역 */
    var rows = [
      ['적용 세율', function (r) { return r.rateLabel; }],
      ['납세의무 판정 기준', function (r, i) { return r.gate ? eok(r.threshold) : '—'; }],
      ['기본공제금액', function (r) { return eok(r.ded); }],
      ['공정시장가액비율', function (r) { return pct(r.ratio); }],
      ['과세표준', function (r) { return eok(r.base); }],
      ['세율 적용 산출세액', function (r) { return won(r.gross); }],
      ['(−) 공제할 재산세액', function (r) { return won(r.property); }, 'minus'],
      ['재산세 공제 후 산출세액', function (r) { return won(r.net); }],
      ['고령자 공제율', function (r) { return pct(r.ar * 100); }, '', true],
      ['장기보유 공제율', function (r) { return pct(r.hr * 100); }, '', true],
      ['장기거주 공제율', function (r) { return pct(r.sr * 100); }, '', true],
      ['적용 공제율(80% 한도)', function (r) { return pct(r.cr * 100); }, '', true],
      ['세액공제 한도', function (r) { return isFinite(r.limit) ? won(r.limit) : '없음'; }, '', true],
      ['(−) 세액공제액', function (r) { return won(r.credit); }, 'minus', true],
      ['(−) 세부담상한 초과세액', function (r) { return won(r.capUsed); }, 'minus'],
      ['종합부동산세 본세', function (r) { return won(r.tax); }],
      ['농어촌특별세(20%)', function (r) { return won(r.rural); }],
      ['합계 추정액', function (r) { return won(r.total); }, 'hl'],
      ['2026년 대비 증감', function (r, i) { return i === 0 ? '기준' : delta(r.total, baseline); }, 'hl']
    ].filter(function (row) { return !(row[3] && !hasCredit); });

    $('jbDetail').innerHTML = '<thead><tr><th>구분</th>' + Y.map(function (y) { return '<th>' + y + '년</th>'; }).join('') +
      '</tr></thead><tbody>' + rows.map(function (row) {
        return '<tr class="' + (row[2] || '') + '"><th>' + esc(row[0]) + '</th>' +
          all.map(function (r, i) { return '<td>' + esc(row[1](r, i)) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody>';

    if (isJoint) {
      var jrows = [
        ['부부 각자 과세 합계', function (r) { return won(r.individual.total); }],
        ['1세대 1주택 특례', function (r) { return won(r.special.total); }],
        ['유리한 방식', function (r) { return r.best + ' 과세'; }],
        ['두 방식의 차액', function (r) { return won(Math.abs(r.individual.total - r.special.total)); }]
      ];
      $('jbJoint').innerHTML = '<thead><tr><th>방식</th>' + Y.map(function (y) { return '<th>' + y + '년</th>'; }).join('') +
        '</tr></thead><tbody>' + jrows.map(function (row) {
          return '<tr><th>' + esc(row[0]) + '</th>' + all.map(function (r) { return '<td>' + esc(row[1](r)) + '</td>'; }).join('') + '</tr>';
        }).join('') + '</tbody>';
    }
  }

  /* ── 대표 사례 ───────────────────────────────────────── */
  var CASES = {
    live:  { mode: 'single', resident: 'yes', count: 1, price: 2000000000, resprice: 0,          age: 65, hold: 15, stay: 15 },
    non:   { mode: 'single', resident: 'no',  count: 1, price: 2000000000, resprice: 0,          age: 65, hold: 15, stay: 0 },
    multi: { mode: 'other',  resident: 'yes', count: 3, price: 3000000000, resprice: 1500000000, age: 50, hold: 0,  stay: 0 },
    joint: { mode: 'joint',  resident: 'yes', count: 1, price: 2400000000, resprice: 0,          age: 65, hold: 15, stay: 10 },
    corp:  { mode: 'corp',   resident: 'no',  count: 2, price: 3000000000, resprice: 0,          age: 0,  hold: 0,  stay: 0 },
    land:  { mode: 'land',   resident: 'no',  count: 1, price: 6000000000, resprice: 0,          age: 0,  hold: 0,  stay: 0 }
  };

  function resetRatio() {
    var land = ['land', 'separate'].indexOf($('jbMode').value) >= 0;
    setRow('ratio', land ? [100, 100, 100] : [60, 70, 70]);
  }

  function applyCase(key, btn) {
    var c = CASES[key];
    if (!c) return;
    $('jbMode').value = c.mode;
    $('jbResident').value = c.resident;
    $('jbCount').value = c.count;
    $('jbShare').value = 50;
    $('jbSync').checked = true;
    setRow('price', [c.price, c.price, c.price]);
    setRow('resprice', [c.resprice, c.resprice, c.resprice]);
    setRow('age', stepYears('age', c.age));
    setRow('hold', stepYears('hold', c.hold));
    setRow('stay', stepYears('stay', c.stay));
    Object.keys(ADJ).forEach(function (k) { setRow(k, [0, 0, 0]); });
    resetRatio();
    Array.prototype.forEach.call(document.querySelectorAll('.jb-case'), function (b) {
      b.classList.toggle('is-on', b === btn);
    });
    render();
  }

  Array.prototype.forEach.call(document.querySelectorAll('.jb-case'), function (b) {
    b.addEventListener('click', function () { applyCase(b.getAttribute('data-case'), b); });
  });
  $('jbPrint').addEventListener('click', function () { window.print(); });

  document.addEventListener('input', function (e) {
    if (!e.target || !e.target.id) return;
    if (MONEY.indexOf(e.target.id) >= 0) reformat(e.target);
    for (var ai = 0; ai < AGING.length; ai++) {
      if (e.target.id === AGING[ai] + '0') { spreadAging(AGING[ai]); break; }
    }
    if (e.target.id === 'price0' && $('jbSync').checked) {
      // 입력 중인 칸은 그대로 두고 2027·2028년에만 같은 값을 복사한다
      $('price1').value = $('price0').value;
      $('price2').value = $('price0').value;
    }
    if (e.target.id === 'jbMode') resetRatio();
    render();
  });
  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'jbMode') resetRatio();
    render();
  });

  /* ---------- 공유 주소 ----------
     주소에 입력값을 담을 수 있다. 값은 '연도3개를 -로 이은' 형태(예: price=20억-20억-20억).
     v=1 이 없으면 평범한 방문으로 보고 예시 사례를 띄운다. */
  var SHARE_FIELDS = Object.keys(FIELDS);
  var SHARE_ADJ = Object.keys(ADJ);
  var shareBox = $('jbShareUrl');
  var shareVals = $('jbShareVals');
  var toast = $('jbToast');
  var toastTimer = null;

  function triple(k) { return [0, 1, 2].map(function (i) { return num(k + i); }); }

  function shareUrl() {
    var base = location.protocol + '//' + location.host + location.pathname;
    if (!shareVals || !shareVals.checked) return base;
    var q = ['v=1', 'm=' + $('jbMode').value, 'r=' + $('jbResident').value, 'c=' + $('jbCount').value];
    if ($('jbMode').value === 'joint') q.push('sh=' + num('jbShare'));
    SHARE_FIELDS.forEach(function (k) { q.push(k + '=' + triple(k).join('-')); });
    SHARE_ADJ.forEach(function (k) {
      var v = triple(k);
      if (v[0] || v[1] || v[2]) q.push(k + '=' + v.join('-'));
    });
    return base + '?' + q.join('&');
  }

  function refreshShare() { if (shareBox) shareBox.value = shareUrl(); }

  function readQuery() {
    var o = {};
    location.search.replace(/^\?/, '').split('&').forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf('=');
      o[decodeURIComponent(i < 0 ? kv : kv.slice(0, i))] = decodeURIComponent(i < 0 ? '' : kv.slice(i + 1));
    });
    return o;
  }

  function applyShared() {
    var q = readQuery();
    if (q.v !== '1') return false;
    if (q.m) $('jbMode').value = q.m;
    if (q.r) $('jbResident').value = q.r;
    if (q.c) $('jbCount').value = q.c;
    if (q.sh) $('jbShare').value = q.sh;
    SHARE_FIELDS.concat(SHARE_ADJ).forEach(function (k) {
      if (!q[k]) return;
      var v = String(q[k]).split('-').map(function (x) { var n = Number(x); return isFinite(n) && n > 0 ? n : 0; });
      if (v.length === 3) setRow(k, v);
    });
    if (shareVals) shareVals.checked = true;
    $('jbSync').checked = false;   // 연도별로 다른 값이 올 수 있으므로 동기화는 끈다
    render();
    return true;
  }

  function showToast(msg) {
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.classList.remove('is-on'); }, 2200);
  }
  function legacyCopy(url) {
    var t = document.createElement('textarea');
    t.value = url;
    t.setAttribute('readonly', '');
    t.style.position = 'fixed'; t.style.top = '0'; t.style.left = '0'; t.style.opacity = '0';
    document.body.appendChild(t);
    t.focus(); t.select();
    try { t.setSelectionRange(0, url.length); } catch (e) {}
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(t);
    if (ok) showToast('링크를 복사했습니다');
    else window.prompt('아래 주소를 복사하세요', url);
  }
  function copyUrl(url) {
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(url).then(function () { showToast('링크를 복사했습니다'); })
        .catch(function () { legacyCopy(url); });
    } else { legacyCopy(url); }
  }
  if ($('jbCopy')) $('jbCopy').addEventListener('click', function () { copyUrl(shareUrl()); });
  if (shareBox) shareBox.addEventListener('focus', function () { this.select(); });

  // 첫 화면: 공유 주소로 들어왔으면 그 값, 아니면 실거주 1주택 사례
  if (!applyShared()) applyCase('live', document.querySelector('.jb-case[data-case="live"]'));
})();
