/* 맞벌이 부부 연말정산 최적 배분 계산기 (2026년 귀속) — 세금계산기 #couple 탭
   원본: 손창용 세무사 단일 HTML 계산기 v2.1(맞벌이_연말정산_계산기_2026귀속.html)을 옮긴 것.
   이름 격리: 전체를 함수로 감싸 전역을 만들지 않고, 화면 id 는 모두 dy- 접두사, CSS 는 .dy 아래로만.
   계산 엔진(YE)은 원본과 한 글자도 다르지 않게 유지한다 — 고칠 때는 원본과 함께 고칠 것. */
(function(){
"use strict";
if(!document.querySelector(".dy"))return;
const ROOT={};
/* 맞벌이 연말정산 최적 배분 계산 엔진 — 2026년 귀속 (v2: 검토의견 반영)
   브라우저·Node 공용. 외부 전송 없음. 기준값은 P 표만 매년 갱신. */
(function (root) {
  "use strict";
  const P = {
    baseyear: 2026, basic: 1500000, old: 1000000, dis: 2000000, woman: 500000, womanlim: 30000000,
    agechild: 20, ageparent: 60, ageold: 70, agefoster: 18, spouseGross: 5000000, vc1: 30000000, vc2: 50000000,
    e1: 5000000, e2: 15000000, e3: 45000000, e4: 100000000, emax: 20000000,
    wc_base: 1300000, wl1: 740000, wl2: 660000, wl3: 500000, wl4: 200000,
    ch1: 250000, ch2: 550000, ch3: 400000, chage: 9, chexcl: 2017,
    birth1: 300000, birth2: 500000, birth3: 700000,
    cmin: 0.25, c7k: 70000000, rcredit: 0.15, rdebit: 0.30, rmarket: 0.40, rculture: 0.30,
    lim0a: 3000000, lim1a: 3500000, lim2a: 4000000, lim0b: 2500000, lim1b: 2750000, lim2b: 3000000,
    addA: 3000000, addB: 2000000, cardkid: 20,
    insr: 0.12, insrd: 0.15, inslim: 1000000,
    mthr: 0.03, mlim: 7000000, mr: 0.15, mrp: 0.20, mri: 0.30, m6: 2019, m65: 65,
    er: 0.15, eu: 9000000, es: 3000000,
    dr1: 0.15, dr2: 0.30, dcut: 10000000, hs1: 100000, hsr2: 0.40, hsr3: 0.15, hsr3dis: 0.30, hslim: 20000000, pr2: 0.15,
    pens1: 6000000, pens2: 9000000, pensr1: 0.15, pensr2: 0.12, g55: 55000000, isar: 0.10, isalim: 3000000,
    rentmax: 80000000, rentr1: 0.17, rentr2: 0.15, rentlim: 10000000,
    hr: 0.40, hsr: 0.40, hsmax: 3000000, hs7k: 70000000, hjoint: 4000000,
    hm1: 20000000, hm2: 18000000, hm3: 8000000, hm4: 6000000,
    totlim: 25000000, smelim: 2000000,
    std: 130000, marry: 500000, local: 0.10
  };
  const BRACKETS = [[0, .06, 0], [14e6, .15, 1.26e6], [50e6, .24, 5.76e6], [88e6, .35, 15.44e6],
    [150e6, .38, 19.94e6], [300e6, .40, 25.94e6], [500e6, .42, 35.94e6], [1e9, .45, 65.94e6]];
  const BASIS = [
    ["근로소득공제", "소득세법 §47"],
    ["기본공제(소득요건: 소득금액 100만원 이하 또는 총급여 500만원 이하 근로소득만)", "소득세법 §50①"],
    ["나이·장애 판정 시기(과세기간 중 해당 나이인 날이 있으면 인정)", "소득세법 §53④⑤"],
    ["추가공제(경로우대·장애인·부녀자)", "소득세법 §51①"], ["연금보험료공제", "소득세법 §51의3"],
    ["보험료·주택자금 특별소득공제(세대주, 세대주 미공제 시 세대원)", "소득세법 §52①④⑤⑥"],
    ["주택청약종합저축(무주택 세대의 세대주 또는 그 배우자, 총급여 7천만원 이하)", "조특법 §87②⑤"],
    ["벤처투자 소득공제(직접·개인투자조합·온라인소액 3천만 이하 100%·5천만 이하 70%·초과 30%, 종합한도 제외 / 벤처투자조합·투자신탁 등 10%, 종합한도 대상, 종합소득금액 50% 한도)", "조특법 §16①, §132의2①3, 조특령 §14"],
    ["신용카드 등 소득공제(가족 사용분은 소득요건만, 나이요건 없음)", "조특법 §126의2①②③, 조특령 §121의2③"],
    ["카드 기본한도 자녀등 가산(20세 이하 직계비속·위탁아동 등)", "조특법 §126의2⑩⑪, 조특령 §121의2⑱"],
    ["소득공제 종합한도 2,500만원", "조특법 §132의2①"],
    ["기본세율", "소득세법 §55①"], ["근로소득세액공제", "소득세법 §59"],
    ["자녀세액공제(2026년 귀속 9세 이상, 2017년생 제외)", "소득세법 §59의2, 부칙(법률 제21548호) §2"],
    ["연금계좌세액공제(ISA 만기 전환 추가한도 포함)", "소득세법 §59의3"],
    ["보험료 세액공제(기본공제대상자 피보험자)", "소득세법 §59의4①"],
    ["의료비 세액공제(기본공제대상자를 위해 지급, 나이·소득 무관)", "소득세법 §59의4②"],
    ["교육비 세액공제(2026.1.1. 이후 지급분 나이·소득 무관)", "소득세법 §59의4③, 부칙(법률 제21221호) §5"],
    ["기부금 세액공제(부양가족 기부금은 소득요건만)", "소득세법 §59의4④"], ["표준세액공제", "소득세법 §59의4⑨"],
    ["고향사랑기부금(특별재난지역 20만원 초과분 30%)", "조특법 §58①"], ["정치자금기부금", "조특법 §76"], ["혼인세액공제(혼인신고한 과세기간에 1회)", "조특법 §92①"],
    ["월세세액공제(세대주 + 요건 갖춘 배우자, 부부 합계 1천만원)", "조특법 §95의2①②, 조특령 §95⑤"],
    ["중소기업 취업자 소득세 감면(70%·청년 90%, 연 200만원 한도)과 근로소득세액공제 감면비율 차감", "조특법 §30①, 조특령 §27⑧⑨"],
    ["기본공제는 부부 중 1인만", "소득세법 §50③"], ["장기주택저당 고정금리·비거치식 요건", "소득세법 §52⑥, 시행령 §112⑨"], ["지방소득세", "지방세법 §103의3"]
  ];

  const N = v => { const x = Number(String(v ?? "").replace(/[^0-9.\-]/g, "")); return isFinite(x) ? x : 0; };
  const tax = x => { let b = BRACKETS[0]; for (const r of BRACKETS) if (x >= r[0]) b = r; return x * b[1] - b[2]; };
  const marginal = x => { let b = BRACKETS[0]; for (const r of BRACKETS) if (x >= r[0]) b = r; return b[1]; };
  function earnDed(T) {
    let d;
    if (T <= P.e1) d = T * 0.7; else if (T <= P.e2) d = 3500000 + (T - P.e1) * 0.4;
    else if (T <= P.e3) d = 7500000 + (T - P.e2) * 0.15; else if (T <= P.e4) d = 12000000 + (T - P.e3) * 0.05;
    else d = 14750000 + (T - P.e4) * 0.02;
    return Math.min(P.emax, d);
  }
  function wcLimit(T) {
    if (T <= 33000000) return P.wl1;
    if (T <= 70000000) return Math.max(P.wl2, P.wl1 - (T - 33000000) * 8 / 1000);
    if (T <= 120000000) return Math.max(P.wl3, P.wl2 - (T - 70000000) / 2);
    return Math.max(P.wl4, P.wl3 - (T - 120000000) / 2);
  }
  function mortLimit(term, fix, nongrace) {
    const f = fix === "Y", n = nongrace === "Y";
    if (term === "15년 이상") return f && n ? P.hm1 : (f || n ? P.hm2 : P.hm3);
    if (term === "10년 이상 15년 미만") return f || n ? P.hm4 : 0;
    return 0;
  }
  const DESC = ["자녀", "손자녀", "위탁아동"];

  function depInfo(d) {
    const use = d.name ? 1 : 0, birth = N(d.birth), age = birth ? P.baseyear - birth : 0;
    const rel = d.rel, dis = d.dis === "Y", incOK = d.inc === "Y";
    const desc = DESC.includes(rel) ? 1 : 0;
    let ageok = 0;
    if (dis) ageok = 1;
    else if (rel === "자녀" || rel === "손자녀") ageok = age <= P.agechild;
    else if (rel === "위탁아동") ageok = age <= P.agefoster;
    else if (rel === "부모") ageok = age >= P.ageparent;
    else if (rel === "형제자매") ageok = age <= P.agechild || age >= P.ageparent;
    else if (rel === "수급자" || rel === "배우자") ageok = 1;
    const basic = use && incOK && ageok ? 1 : 0;
    const o = { use, age, birth, rel, dis, incOK, desc, basic, name: d.name || "" };
    o.pers = basic * (P.basic + (age >= P.ageold ? P.old : 0) + (dis ? P.dis : 0));
    o.child = basic * desc * (age >= P.chage ? 1 : 0) * (birth === P.chexcl ? 0 : 1);
    o.birthc = basic * desc * ({ "첫째": P.birth1, "둘째": P.birth2, "셋째 이상": P.birth3 }[d.bord] || 0);
    o.kid = basic * desc * ((age <= P.cardkid || dis) ? 1 : 0);
    o.cardok = use && incOK && ["자녀", "손자녀", "부모", "배우자"].includes(rel) ? 1 : 0;
    for (const k of ["ccredit", "cdebit", "cmarket", "ctrans", "cculture"]) { o["raw_" + k] = N(d[k]); o[k] = o.cardok * N(d[k]); }
    o.cardLost = (1 - o.cardok) * ["ccredit", "cdebit", "cmarket", "ctrans", "cculture"].reduce((a, k) => a + N(d[k]), 0);
    o.ins = basic * N(d.ins); o.insd = basic * (dis ? 1 : 0) * N(d.insd);
    o.insLost = (1 - basic) * (N(d.ins) + N(d.insd)) + basic * (dis ? 0 : N(d.insd));
    const spec = (birth >= P.m6 || age >= P.m65 || dis || d.sev === "Y") ? 1 : 0;
    o.spec = spec;
    o.medg = use * N(d.med) * (1 - spec); o.meds = use * N(d.med) * spec;
    o.medi = use * N(d.medi); o.medp = use * N(d.medp);
    const eduok = d.etype === "장애인특수" ? (dis ? 1 : 0) : (["자녀", "손자녀", "위탁아동", "형제자매", "배우자"].includes(rel) ? 1 : 0);
    o.edu = use * eduok * (d.etype === "대학" ? Math.min(N(d.edu), P.eu) : d.etype === "장애인특수" ? N(d.edu) : Math.min(N(d.edu), P.es));
    o.eduLost = Math.max(0, N(d.edu) - o.edu);
    o.don = use * (incOK ? 1 : 0) * N(d.don);
    o.drel = use * (incOK ? 1 : 0) * N(d.drel);
    o.lock = use === 0 ? 0 : (d.lock === "본인" ? 1 : d.lock === "배우자" ? 0 : -1);
    o.cmp = use * (d.cmp === "배우자" ? 0 : 1);
    o.payer = d.payer === "배우자" ? 0 : 1;
    o.meAmt = o.medg + o.meds + o.medi + o.medp + o.edu;
    return o;
  }

  // 세대 주택 요건(12.31. 현재) — 부부 각자의 주택 관련 공제 가능액
  function housing(hh, sp) {
    const own = hh.owner || "무주택", head = hh.head || "본인";
    const keys = ["H", "W"], res = { H: {}, W: {} }, notes = [];
    for (const s of keys) {
      const x = sp[s], r = res[s];
      r.hrent = own === "무주택" ? N(x.hrent) : 0;
      r.hmort = own !== "2주택 이상" ? N(x.hmort) : 0;
      r.rent = own === "무주택" && N(x.gross) <= P.rentmax ? N(x.rent) : 0;
      r.hsave = own === "무주택" && N(x.gross) <= P.hs7k ? N(x.hsave) : 0;
      if (own !== "무주택" && (N(x.hrent) || N(x.rent) || N(x.hsave))) notes.push(`${s === "H" ? "본인" : "배우자"}: 12.31. 현재 세대가 주택을 보유(${own})하여 주택임차차입금·월세·청약저축 공제를 제외했습니다(소득세법 §52④, 조특법 §87②·§95의2①).`);
      if (own === "2주택 이상" && N(x.hmort)) notes.push(`${s === "H" ? "본인" : "배우자"}: 2주택 이상 세대는 장기주택저당차입금 이자 공제를 받을 수 없어 제외했습니다(소득세법 §52⑤2).`);
    }
    let hd = head === "본인" ? "H" : head === "배우자" ? "W" : null;
    if (!hd) { // 부부 모두 세대원: 청약저축 불가, 월세는 큰 쪽을 주된 공제자로 가정
      for (const s of keys) if (res[s].hsave) { notes.push(`${s === "H" ? "본인" : "배우자"}: 부부 모두 세대주가 아니어서 주택청약종합저축 공제를 제외했습니다(조특법 §87②).`); res[s].hsave = 0; }
      hd = res.H.rent >= res.W.rent ? "H" : "W";
      notes.push("부부 모두 세대원으로 입력되어 세대주가 주택 관련 공제를 받지 않는 것으로 보고, 월세가 큰 쪽을 먼저 공제하는 것으로 가정했습니다(조특법 §95의2①).");
    }
    const mb = hd === "H" ? "W" : "H", headTakes = res[hd].hrent + res[hd].hmort + res[hd].hsave > 0;
    if (headTakes || res[hd].rent > 0) {
      if (res[mb].hrent || res[mb].hmort) notes.push(`${mb === "H" ? "본인" : "배우자"}(세대원): 세대주가 주택자금·월세·청약저축 공제를 받으므로 주택임차차입금·장기주택저당차입금 공제를 제외했습니다(소득세법 §52④⑤).`);
      res[mb].hrent = 0; res[mb].hmort = 0;
    }
    // 월세(조특법 §95의2)
    const hdRent = res[hd].rent, mbRentRaw = res[mb].rent;
    if (hdRent > 0) {
      if (mbRentRaw > 0) {
        if (sp[mb].rentReq === "Y") res[mb].rent = Math.max(0, mbRentRaw - Math.max(0, hdRent + mbRentRaw - P.rentlim));
        else { res[mb].rent = 0; notes.push(`${mb === "H" ? "본인" : "배우자"}: 배우자 월세 추가공제 요건(세대주와 주소지 시·군·구가 다름 등)을 '아니오'로 입력하여 월세 공제를 제외했습니다(조특법 §95의2②, 조특령 §95⑤).`); }
      }
    } else if (headTakes && mbRentRaw > 0) {
      res[mb].rent = 0; notes.push(`${mb === "H" ? "본인" : "배우자"}(세대원): 세대주가 주택자금·청약저축 공제를 받으므로 월세 공제를 제외했습니다(조특법 §95의2①).`);
    }
    res[hd].rent = Math.min(res[hd].rent, P.rentlim);
    res[mb].rent = Math.min(res[mb].rent, P.rentlim);
    res.head = hd;
    return { res, notes };
  }

  function spInfo(s, other, who, hz) {
    const x = {};
    const T = x.gross = N(s.gross);
    x.eded = earnDed(T); x.einc = T - x.eded;
    x.age = P.baseyear - N(s.birth);
    const oage = P.baseyear - N(other.birth);
    // 부양 배우자: 상대 총급여 500만원 이하(0 포함)·출생연도 입력, 본인 총급여 500만원 초과(소득세법 §50①2)
    x.spouseBasic = N(other.gross) <= P.spouseGross && N(other.birth) > 0 && T > P.spouseGross ? 1 : 0;
    x.pself = P.basic + (s.dis === "Y" ? P.dis : 0) + (x.age >= P.ageold ? P.old : 0)
      + (s.sex === "여" && x.einc <= P.womanlim ? P.woman : 0)
      + x.spouseBasic * (P.basic + (oage >= P.ageold ? P.old : 0) + (other.dis === "Y" ? P.dis : 0));
    x.npen = N(s.npen); x.hins = N(s.hins);
    x.h_rentIn = hz.hrent; x.h_saveIn = hz.hsave; x.h_mortIn = hz.hmort;
    x.h_rent = hz.hrent * P.hr;
    x.h_save = Math.min(hz.hsave, P.hsmax) * P.hsr;
    x.h_joint = Math.min(x.h_rent + x.h_save, P.hjoint);
    x.h_mlim = mortLimit(s.hmterm, s.hmfix, s.hmnongrace);
    x.h_pre = x.h_rent + x.h_save + hz.hmort;
    x.h_totA = hz.hmort > 0 && x.h_mlim > 0 ? Math.min(x.h_joint + hz.hmort, x.h_mlim) : x.h_joint;
    x.h_totB = Math.min(x.h_save, P.hjoint);
    x.special = x.hins + x.h_totA;
    x.otherL = N(s.otherdedL); x.otherX = N(s.otherdedX);
    // 벤처투자 소득공제(조특법 §16①): 직접·개인투자조합·온라인소액(3·4·6호) 3천만 이하 100%, 5천만 이하 70%, 초과 30% — 종합한도 제외(§132의2①3)
    // 벤처투자조합 출자·벤처기업투자신탁·창업벤처사모(1·2·5호) 10% — 종합한도 대상. 합계는 종합소득금액의 50% 한도
    const vd = N(s.vcdirect), vf = N(s.vcfund);
    x.vcDraw = Math.min(vd, P.vc1) + Math.max(Math.min(vd, P.vc2) - P.vc1, 0) * 0.7 + Math.max(vd - P.vc2, 0) * 0.3;
    x.vcFraw = vf * 0.1;
    x.vcCap = x.einc * 0.5;
    x.vcX = Math.min(x.vcDraw, x.vcCap);                    // 한도 내에서 종합한도 제외분을 먼저 적용(가정)
    x.vcL = Math.min(x.vcFraw, x.vcCap - x.vcX);
    x.vc = x.vcX + x.vcL;
    x.otherL += x.vcL; x.otherX += x.vcX;
    x.cmin = T * P.cmin; x.over7 = T > P.c7k ? 1 : 0; x.mthr = T * P.mthr; x.wlim = wcLimit(T);
    x.cultCredit = x.over7 && s.cultpay !== "체크·현금" ? 1 : 0;
    const pgen = Math.min(Math.min(N(s.pens), P.pens1) + N(s.irp), P.pens2);
    const pisa = Math.min(N(s.isa), (P.pens2 - pgen) + Math.min(N(s.isa) * P.isar, P.isalim)); // §59의3③④
    x.pension = (pgen + pisa) * (T <= P.g55 ? P.pensr1 : P.pensr2);
    x.marry = s.marry === "Y" ? P.marry : 0;
    x.rentIn = hz.rent;
    x.rent = hz.rent * (T <= P.g55 ? P.rentr1 : P.rentr2);
    const dh = N(s.dhome);
    x.home = Math.min(Math.min(dh, P.hslim), P.hs1) * 100 / 110 + Math.max(Math.min(dh, P.hs1 * 2) - P.hs1, 0) * P.hsr2
      + Math.max(Math.min(dh, P.hslim) - P.hs1 * 2, 0) * P.hsr3;
    // 특별재난지역 기부분은 20만원 초과 구간에 먼저 해당하는 것으로 가정하여 30% 적용(조특법 §58①3 괄호)
    x.home += Math.min(N(s.dhomeDis), Math.max(Math.min(dh, P.hslim) - P.hs1 * 2, 0)) * (P.hsr3dis - P.hsr3);
    const dp = N(s.dpol);
    x.pol = Math.min(dp, 100000) * 100 / 110 + Math.max(Math.min(dp, 30000000) - 100000, 0) * P.pr2 + Math.max(dp - 30000000, 0) * 0.25;
    x.othertc = N(s.othertc);
    x.sme = ({ "70%": 0.7, "90%": 0.9 }[s.sme] || 0) * (N(s.smeGross) > 0 && T > 0 ? Math.min(1, N(s.smeGross) / T) : 1);
    for (const k of ["ins", "insd", "med", "medi", "edu", "dsp", "dgen", "drel", "ccredit", "cdebit", "cmarket", "ctrans", "cculture"]) x["o_" + k] = N(s[k]);
    x.o_spec = (x.age >= P.m65 || s.dis === "Y" || s.sev === "Y") ? 1 : 0;
    x.hasMed = N(s.med) + N(s.medi) > 0;
    x.medpay = (s.medpay || who) === who ? 1 : 0;          // 신고용: 실제 지출자(1=본인)
    x.mlock = !x.hasMed ? 1 : (s.medlock === "본인" || s.medlock === "배우자") ? (s.medlock === who ? 1 : 0) : -1;
    x.mcmp = (s.medcmp || who) === who ? 1 : 0;
    x.paid = N(s.paid);
    return x;
  }

  // 한 사람의 세액. isH: 본인 여부, msf: 본인 의료비 본인 지출(1/0), mot: 상대 의료비 상대 지출(1/0)
  function person(fx, ox, deps, bits, isH, msf, mot, mode) {
    const own = j => isH ? bits[j] : 1 - bits[j];
    const pay = j => isH ? deps[j].payer : 1 - deps[j].payer;
    // 의료비·교육비 귀속 가중치, 보험료 가중치
    const wME = j => { const d = deps[j]; if (mode === "설계") return own(j); return d.basic ? own(j) * pay(j) : pay(j); };
    const wIns = j => (mode === "설계" ? own(j) : own(j) * pay(j));
    const sum = (k, w) => deps.reduce((a, d, j) => a + (w ? w(j) : own(j)) * d[k], 0);
    const c = {};
    c.pers = fx.pself + sum("pers");
    c.nkid = sum("kid");
    for (const k of ["ccredit", "cdebit", "cmarket", "ctrans", "cculture"]) c[k] = fx["o_" + k] + sum(k);
    c.ctot = c.ccredit + c.cdebit + c.cmarket + c.ctrans + c.cculture;
    const pc = c.ccredit + (fx.cultCredit ? c.cculture : 0);
    const pd = c.cdebit + (fx.cultCredit ? 0 : c.cculture);
    const cgross = (c.cmarket + c.ctrans) * P.rmarket + (fx.over7 ? pd * P.rdebit : (pd - c.cculture) * P.rdebit + c.cculture * P.rculture) + pc * P.rcredit;
    const mn = fx.cmin;
    const cdeduct = mn <= pc ? mn * P.rcredit : mn <= pc + pd ? pc * P.rcredit + (mn - pc) * P.rdebit
      : pc * P.rcredit + pd * P.rdebit + (mn - pc - pd) * P.rmarket;
    c.cpre = c.ctot <= mn ? 0 : Math.max(0, cgross - cdeduct);
    c.climit = fx.over7 ? (c.nkid >= 2 ? P.lim2b : c.nkid === 1 ? P.lim1b : P.lim0b)
      : (c.nkid >= 2 ? P.lim2a : c.nkid === 1 ? P.lim1a : P.lim0a);
    c.cadd = Math.min(Math.max(c.cpre - c.climit, 0), fx.over7 ? Math.min((c.cmarket + c.ctrans) * P.rmarket, P.addB)
      : Math.min((c.cmarket + c.ctrans) * P.rmarket + c.cculture * P.rculture, P.addA));
    c.card = Math.min(c.cpre, c.climit) + c.cadd;
    // 종합한도(조특법 §132의2)
    c.limA = fx.h_totA + c.card + fx.otherL; c.limB = fx.h_totB + c.card + fx.otherL;
    c.excA = Math.max(0, c.limA - P.totlim); c.excB = Math.max(0, c.limB - P.totlim);
    const base = fx.einc - c.pers - fx.npen - c.card - fx.otherL - fx.otherX;
    c.tiA = Math.max(0, base - fx.special + c.excA);
    c.tiB = Math.max(0, base - fx.h_totB + c.excB);
    c.calcA = tax(c.tiA); c.calcB = tax(c.tiB);
    const wc0 = cc => Math.min(cc <= P.wc_base ? cc * 0.55 : 715000 + (cc - P.wc_base) * 0.3, fx.wlim);
    c.redA = Math.min(c.calcA * fx.sme, P.smelim); c.redB = Math.min(c.calcB * fx.sme, P.smelim);
    c.wcA = wc0(c.calcA) * (c.calcA > 0 ? 1 - c.redA / c.calcA : 1);
    c.wcB = wc0(c.calcB) * (c.calcB > 0 ? 1 - c.redB / c.calcB : 1);
    const nch = sum("child");
    c.child = nch === 0 ? 0 : nch === 1 ? P.ch1 : P.ch2 + Math.max(nch - 2, 0) * P.ch3;
    c.birth = sum("birthc");
    c.insur = Math.min(fx.o_ins + sum("ins", wIns), P.inslim) * P.insr + Math.min(fx.o_insd + sum("insd", wIns), P.inslim) * P.insrd;
    const mG = sum("medg", wME) + (1 - mot) * ox.o_med * (1 - ox.o_spec);
    const mS = msf * fx.o_med + sum("meds", wME) + (1 - mot) * ox.o_med * ox.o_spec;
    const mP = sum("medp", wME);
    const mNn = msf * fx.o_medi + (1 - mot) * ox.o_medi + sum("medi", wME);
    c.medBase = mG + mS + mP + mNn;
    const sh1 = Math.max(fx.mthr - mG, 0), sh2 = Math.max(sh1 - mS, 0), sh3 = Math.max(sh2 - mP, 0);
    c.medc = (Math.min(Math.max(mG - fx.mthr, 0), P.mlim) + Math.max(mS - sh1, 0)) * P.mr
      + Math.max(mP - sh2, 0) * P.mrp + Math.max(mNn - sh3, 0) * P.mri;
    c.educ = (fx.o_edu + sum("edu", wME)) * P.er;
    const dG = fx.o_dgen + sum("don");
    const Y = fx.einc, Fa = Math.min(fx.o_dsp, Y), Y2 = Y - Fa, R = fx.o_drel + sum("drel");
    const dbase = Fa + Math.min(dG + R, R > 0 ? Y2 * 0.1 + Math.min(Y2 * 0.2, dG) : Y2 * 0.3);
    c.donc = Math.min(dbase, P.dcut) * P.dr1 + Math.max(dbase - P.dcut, 0) * P.dr2;
    c.common = c.child + c.birth + fx.pension + fx.marry + fx.home + fx.pol + fx.othertc;
    c.tcA = c.wcA + c.common + c.insur + c.medc + c.educ + c.donc + fx.rent;
    c.tcB = c.wcB + c.common + P.std;
    c.detA = Math.max(0, c.calcA - c.redA - c.tcA); c.detB = Math.max(0, c.calcB - c.redB - c.tcB);
    c.route = c.detA <= c.detB ? 1 : 0;
    c.det = Math.floor(Math.min(c.detA, c.detB) + 1e-9);
    c.loc = Math.floor(c.det * P.local + 1e-9);
    // 적용 경로 기준 표시값
    const A = c.route === 1;
    Object.assign(c, {
      ti: A ? c.tiA : c.tiB, calc: A ? c.calcA : c.calcB, red: A ? c.redA : c.redB, wc: A ? c.wcA : c.wcB,
      lim: A ? c.limA : c.limB, exc: A ? c.excA : c.excB,
      insurU: A ? c.insur : 0, medcU: A ? c.medc : 0, educU: A ? c.educ : 0, doncU: A ? c.donc : 0, rentU: A ? fx.rent : 0, stdU: A ? 0 : P.std,
      house: A ? fx.h_totA : fx.h_totB, hinsU: A ? fx.hins : 0
    });
    c.tc = A ? c.tcA : c.tcB;
    return c;
  }

  function solve(input) {
    const mode = input.mode === "설계" ? "설계" : "신고";
    const hz = housing(input.household || {}, { H: input.husband, W: input.wife });
    const H = spInfo(input.husband, input.wife, "본인", hz.res.H), W = spInfo(input.wife, input.husband, "배우자", hz.res.W);
    // 부양 배우자의 카드·보험료·교육비·기부금을 상대 배우자에게 이전(조특법 §126의2①, 조특령 §121의2③1, 소득세법 §59의4①③④)
    const spMoved = {};
    const moveSp = (X, Y, who) => {
      if (!Y.spouseBasic) return;
      const m = {};
      for (const k of ["ccredit", "cdebit", "cmarket", "ctrans", "cculture", "ins", "insd", "dsp", "dgen", "drel"]) { m[k] = X["o_" + k]; Y["o_" + k] += X["o_" + k]; X["o_" + k] = 0; }
      m.edu = Math.min(X.o_edu, P.eu); m.eduLost = X.o_edu - m.edu; Y.o_edu += m.edu; X.o_edu = 0;
      X.depSpouse = 1; spMoved[who] = m;
    };
    moveSp(W, H, "배우자"); moveSp(H, W, "본인");
    const deps = (input.deps || []).filter(d => d && d.name).map(depInfo);
    // 외벌이: ② '배우자' 행은 ④에서 총급여가 있는 사람에게 고정(공제·지출자 모두)
    const earner = N(input.husband && input.husband.gross) > 0 ? 1 : 0;
    deps.forEach(d => { if (d.rel === "배우자") { d.lock = earner; d.payer = earner; d.cmp = earner; } });
    const n = deps.length, total = 1 << (n + 2);
    const ev = (bits, mH, mW) => {
      const h = person(H, W, deps, bits, true, mH, mW, mode), w = person(W, H, deps, bits, false, mW, mH, mode);
      return { bits, mH, mW, h, w, tot: h.det + w.det, totloc: h.loc + w.loc, all: h.det + w.det + h.loc + w.loc };
    };
    const cmpBits = deps.map(d => d.cmp);
    const cmH = mode === "신고" ? H.medpay : H.mcmp, cmW = mode === "신고" ? W.medpay : W.mcmp;
    const cmp = ev(cmpBits, cmH, cmW);
    const chg = r => r.bits.reduce((a, b, j) => a + (b !== cmpBits[j]), 0) + (r.mH !== cmH) + (r.mW !== cmW);
    const list = [];
    for (let k = 0; k < total; k++) {
      const bits = deps.map((_, j) => (k >> j) & 1);
      const mH = (k >> n) & 1, mW = (k >> (n + 1)) & 1;
      let ok = deps.every((d, j) => d.lock < 0 || d.lock === bits[j]);
      if (mode === "신고") { if (mH !== H.medpay || mW !== W.medpay) ok = false; }
      else { if (H.mlock >= 0 && H.mlock !== mH) ok = false; if (W.mlock >= 0 && W.mlock !== mW) ok = false; }
      if (!ok) continue;
      const r = ev(bits, mH, mW); r.no = k; r.chg = chg(r); list.push(r);
    }
    list.sort((a, b) => a.all - b.all || a.chg - b.chg || a.no - b.no);
    const best = list[0];
    const cmpValid = deps.every((d, j) => d.lock < 0 || d.lock === cmpBits[j]) && (mode === "신고" || ((H.mlock < 0 || H.mlock === cmH) && (W.mlock < 0 || W.mlock === cmW)));
    const ties = list.filter(r => r.all === best.all).length;
    // 신고용: 기본공제자와 실제 지출자가 달라 공제되지 않는 금액
    const lostOf = r => deps.map((d, j) => {
      if (mode !== "신고" || !d.basic) return 0;
      return r.bits[j] !== d.payer ? d.meAmt + d.ins + d.insd : 0;
    });
    return { mode, P, BASIS, H, W, deps, best, cmp, cmpValid, ties, worst: list[list.length - 1], top: list.slice(0, 10),
      valid: list.length, total, housingNotes: hz.notes, spMoved, head: hz.res.head, lostBest: lostOf(best), lostCmp: lostOf(cmp), marginal };
  }

  // 입력 검증: errors(계산 중단), warns(안내)
  function validate(input) {
    const E = [], Wn = [];
    const sp = [["본인", input.husband || {}], ["배우자", input.wife || {}]];
    if (!N(sp[0][1].gross) && !N(sp[1][1].gross)) E.push("부부 중 적어도 한 사람의 총급여를 입력하세요.");
    const spRows = (input.deps || []).filter(d => d && d.name && d.rel === "배우자");
    const g0 = N(sp[0][1].gross) > 0, g1 = N(sp[1][1].gross) > 0;
    const oneEarner = (g0 !== g1);
    const emptyNm = !oneEarner ? "" : (g0 ? "배우자" : "본인");
    if (spRows.length > 1) E.push("② 부양가족에 '배우자'는 한 명만 입력할 수 있습니다.");
    if (spRows.length) {
      const o = g0 ? sp[1][1] : sp[0][1];
      if (!oneEarner) E.push("② 부양가족의 '배우자'는 외벌이(④에서 한 사람만 총급여 입력)일 때만 씁니다. 부부 모두 ④에 입력했다면 ② '배우자' 행을 지우세요. 총급여 500만원 이하 배우자는 ④ 입력만으로 부양 배우자로 처리됩니다.");
      else if (N(o.birth) > 0 || ["ccredit", "cdebit", "cmarket", "ctrans", "cculture", "ins", "insd", "med", "medi", "edu", "dsp", "dgen", "drel"].some(k => N(o[k]) > 0))
        E.push(`② 부양가족에 '배우자'를 넣었으므로 ④의 ${emptyNm} 칸(출생연도·지출액)은 비워 두세요. 같은 사람이 두 번 공제됩니다.`);
      else Wn.push(`② 부양가족의 '배우자'(${spRows[0].name})는 ④에서 총급여가 있는 ${g0 ? "본인" : "배우자"}가 공제받고 지출한 것으로 고정해 계산합니다. 카드·보험료·의료비·교육비(대학 등 900만원 한도)·기부금이 공제되며, 소득요건(연 소득금액 100만원 이하, 근로소득만 있으면 총급여 500만원 이하)을 갖춰야 합니다(소득세법 §50①2, §59의4, 조특법 §126의2①).`);
    }
    for (const [nm, s] of sp) {
      if (!N(s.birth) && !(spRows.length === 1 && oneEarner && nm === emptyNm)) E.push(`${nm}의 출생연도를 선택하세요.`);
      if (N(s.hmort) > 0 && !["15년 이상", "10년 이상 15년 미만", "10년 미만"].includes(s.hmterm)) E.push(`${nm}: 장기주택저당차입금 이자를 입력했으면 상환기간을 선택하세요.`);
      if (N(s.hmort) > 0 && s.hmterm === "10년 미만") Wn.push(`${nm}: 상환기간 10년 미만 차입금은 이자상환액 공제 대상이 아니어서 0원으로 계산합니다(소득세법 §52⑤⑥).`);
      if (s.marry === "Y") Wn.push(`${nm}: 혼인세액공제는 2026년에 혼인신고한 경우에만 받을 수 있습니다(2024·2025년 신고분은 그 해에 공제, 조특법 §92①).`);
      if (N(s.dhomeDis) > N(s.dhome)) E.push(`${nm}: 특별재난지역 고향사랑기부금이 고향사랑기부금 전체보다 큽니다.`);
      if (N(s.smeGross) > N(s.gross)) E.push(`${nm}: 감면대상 총급여가 총급여보다 큽니다.`);
      if (N(s.vcdirect) + N(s.vcfund) > 0) Wn.push(`${nm}: 벤처투자 소득공제는 출자·투자확인서를 회사에 내야 하고, 3년 안에 지분을 이전·회수하면 추징됩니다. 벤처기업투자신탁은 연 2천만원까지만 공제 대상입니다(조특법 §16②, 조특령 §14②⑥).`);
    }
    for (const [nm, s, o] of [["본인", sp[0][1], sp[1][1]], ["배우자", sp[1][1], sp[0][1]]]) {
      if (N(s.gross) <= P.spouseGross && N(s.birth) > 0 && N(o.gross) > P.spouseGross) {
        Wn.push(`${nm}의 총급여가 ${N(s.gross) ? "500만원 이하" : "0원"}이므로 상대 배우자의 '부양 배우자'로 봅니다. 배우자 기본공제(150만원, 경로·장애 추가)를 상대가 받고, ${nm} 칸의 카드 사용액·보험료·교육비·기부금도 상대에게 옮겨 계산합니다. 다른 소득이 없다고 가정합니다(소득세법 §50①2, §59의4①③④, 조특법 §126의2①).`);
        if (N(s.edu) > 0) Wn.push(`${nm}의 교육비는 배우자 교육비로 보아 대학 등 1명당 900만원 한도로 계산합니다. 대학원 교육비는 배우자 공제 대상이 아니므로 빼고 입력하세요(소득세법 §59의4③1).`);
      }
    }
    (input.deps || []).forEach((d, i) => {
      const lbl = d.name ? `부양가족 '${d.name}'` : `부양가족 ${i + 1}번째 줄`;
      const amt = ["ccredit", "cdebit", "cmarket", "ctrans", "cculture", "ins", "insd", "med", "medi", "medp", "edu", "don", "drel"].some(k => N(d[k]) > 0);
      if (!d.name) { if (amt) E.push(`${lbl}: 금액이 있는데 성명이 비어 있습니다. 성명을 넣거나 금액을 지우세요.`); return; }
      if (!d.rel) E.push(`${lbl}: 관계를 선택하세요.`);
      if (!N(d.birth)) E.push(`${lbl}: 출생연도를 선택하세요.`);
      if (d.inc !== "Y" && d.inc !== "N") E.push(`${lbl}: 소득요건 충족 여부를 선택하세요.`);
      if (d.etype === "장애인특수" && d.dis !== "Y" && N(d.edu) > 0) E.push(`${lbl}: 장애인 특수교육비는 장애인만 해당합니다. 장애인 여부 또는 교육비 구분을 확인하세요(소득세법 §59의4③3).`);
      if (N(d.birth) === 2019 && N(d.med) > 0) Wn.push(`${lbl}: 2019년생은 6세 이하로 보고 의료비 한도 없이 계산했습니다. 2019년 1월 1일생이면 일반 의료비(700만원 한도)입니다(소득세법 §59의4②2나).`);
      if (d.rel === "부모" && amt && ["ccredit", "cdebit", "cmarket", "ctrans", "cculture"].some(k => N(d[k]) > 0)) Wn.push(`${lbl}: 부모님 카드 사용액은 주민등록상 동거하며 생계를 같이 하는 경우에만 합산할 수 있습니다(조특령 §121의2③2).`);
      if (d.rel === "형제자매") Wn.push(`${lbl}: 형제자매는 생계를 같이 해야 기본공제 대상이며, 카드 사용액은 합산할 수 없습니다(소득세법 §53①, 조특법 §126의2③).`);
      if (d.rel === "수급자" || d.rel === "위탁아동") Wn.push(`${lbl}: ${d.rel}는 관련 요건(수급권자 증명, 6개월 이상 위탁 등)을 갖춘 경우에만 공제됩니다(소득세법 §50①3라·마).`);
    });
    const hh = input.household || {};
    if (hh.head === "부부 모두 세대원") Wn.push("부부 모두 세대원으로 선택했습니다. 주택청약종합저축은 세대주 또는 그 배우자만 공제됩니다(조특법 §87②).");
    return { errors: E, warns: Wn };
  }

  const api = { P, BRACKETS, BASIS, solve, validate, N, marginal };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.YE = api;
})(ROOT);
const YE=ROOT.YE;
(function(){
"use strict";
const $=s=>document.querySelector(s.replace(/^#/,"#dy-"));  // 홈피 이식: id 는 모두 dy- 접두사
const fmt=v=>Math.round(v).toLocaleString("ko-KR");
const won=v=>fmt(v)+"원";
const YN=["N","Y"];
const YEARS=[];for(let y=2026;y>=1920;y--)YEARS.push(y);
// ───────── 부부 입력 항목 [키, 이름, 근거, 형식]
const SP=[
 ["name","성명(표시용)","",{t:"text"}],
 ["sex","성별","부녀자공제 판정(소득세법 §51①3)",{t:"sel",o:["남","여"]}],
 ["birth","출생연도","경로우대·의료비 판정",{t:"sel",o:YEARS,blank:1}],
 ["dis","장애인 여부","소득세법 §51①2",{t:"sel",o:YN}],
 ["sev","중증·희귀난치·결핵(산정특례)","소득세법 §59의4②2마 · 상대 배우자가 의료비를 낸 경우 판정에 사용",{t:"sel",o:YN}],
 ["gross","총급여(비과세 제외)","소득세법 §20② · 500만원 이하이면 상대 배우자가 배우자공제",{t:"amt"}],
 ["paid","기납부세액(소득세)","원천징수 합계, 환급액 표시에만 사용",{t:"amt"}],
 ["npen","국민연금보험료","소득세법 §51의3",{t:"amt"}],
 ["hins","건강·장기요양·고용보험료","소득세법 §52①",{t:"amt"}],
 ["hrent","주택임차차입금 원리금상환액","소득세법 §52④ (무주택 세대의 세대주, 세대주 미공제 시 세대원) 40%",{t:"amt"}],
 ["hsave","주택청약종합저축 납입액","조특법 §87② (무주택 세대의 세대주 또는 그 배우자, 총급여 7천만 이하) 연 300만×40%",{t:"amt"}],
 ["hmort","장기주택저당차입금 이자상환액","소득세법 §52⑤ (무주택·1주택 세대의 세대주, 세대주 미공제 시 세대원)",{t:"amt"}],
 ["hmterm","└ 상환기간","소득세법 §52⑤⑥ · 이자 입력 시 필수",{t:"sel",o:["15년 이상","10년 이상 15년 미만","10년 미만"],blank:1}],
 ["hmfix","└ 고정금리 방식","소득세법 §52⑥, 시행령 §112⑨",{t:"sel",o:YN}],
 ["hmnongrace","└ 비거치식 분할상환","소득세법 §52⑥, 시행령 §112⑨",{t:"sel",o:YN}],
 ["vcdirect","벤처투자 — 벤처기업 직접투자·개인투자조합 출자·온라인소액투자 금액","조특법 §16①3·4·6호 · 3천만원까지 100%, 5천만원까지 70%, 초과 30% · 종합한도 제외 · 투자금액 입력",{t:"amt"}],
 ["vcfund","벤처투자 — 벤처투자조합 등 출자·벤처기업투자신탁·창업벤처전문사모 금액","조특법 §16①1·2·5호 · 10% · 종합한도 대상 · 투자금액 입력(투자신탁은 연 2천만원까지)",{t:"amt"}],
 ["otherdedL","기타 소득공제 — 종합한도 대상(국민성장펀드·우리사주·장기집합투자증권저축 등)","조특법 §132의2① 각 호 · 공제액 입력",{t:"amt"}],
 ["otherdedX","기타 소득공제 — 종합한도 제외","공제액 입력",{t:"amt"}],
 ["ccredit","신용카드 사용액","조특법 §126의2②5 (15%)",{t:"amt"}],
 ["cdebit","체크카드·현금영수증","조특법 §126의2②4 (30%)",{t:"amt"}],
 ["cmarket","전통시장 사용분","조특법 §126의2②1 (40%)",{t:"amt"}],
 ["ctrans","대중교통 이용분","조특법 §126의2②2 (40%)",{t:"amt"}],
 ["cculture","문화체육 사용분(도서·공연·영화·수영장·헬스장 등)","조특법 §126의2②3 (30%, 총급여 7천만 이하)",{t:"amt"}],
 ["cultpay","└ 문화체육 주된 결제수단(총급여 7천만 초과 시)","7천만 초과자는 결제수단별 공제율 적용(§126의2②4·5)",{t:"sel",o:["신용카드","체크·현금"]}],
 ["ins","보장성보험료(본인 피보험)","소득세법 §59의4①2 (12%)",{t:"amt"}],
 ["insd","장애인전용보장성보험료","소득세법 §59의4①1 (15%)",{t:"amt"}],
 ["med","본인 의료비(실손보험 수령액 차감 후)","소득세법 §59의4②2가",{t:"amt"}],
 ["medi","본인 난임시술비","소득세법 §59의4②4 (30%)",{t:"amt"}],
 ["medpay","└ 본인 의료비 실제 지출자","신고용 계산에 사용",{t:"sel",o:["본인","배우자"]}],
 ["medlock","└ [설계용] 본인 의료비 지출자 지정","자동 = 최적 지출자 탐색",{t:"sel",o:["자동","본인","배우자"]}],
 ["medcmp","└ [설계용 비교안] 본인 의료비 지출자","현재 방식과 비교용",{t:"sel",o:["본인","배우자"]}],
 ["edu","본인 교육비(대학원·직업훈련 포함)","소득세법 §59의4③2",{t:"amt"}],
 ["dsp","특례기부금","소득세법 §34②1",{t:"amt"}],
 ["dgen","일반기부금(종교단체 외)","소득세법 §34③1",{t:"amt"}],
 ["drel","종교단체 기부금","소득세법 §59의4④2가",{t:"amt"}],
 ["dhome","고향사랑기부금(전체)","조특법 §58①",{t:"amt"}],
 ["dhomeDis","└ 그중 특별재난지역 기부액","조특법 §58①3 (20만원 초과분 30%)",{t:"amt"}],
 ["dpol","정치자금기부금","조특법 §76",{t:"amt"}],
 ["pens","연금저축 납입액","소득세법 §59의3①",{t:"amt"}],
 ["irp","퇴직연금(IRP 등) 납입액","소득세법 §59의3①",{t:"amt"}],
 ["isa","ISA 만기자금 연금계좌 전환액","소득세법 §59의3③ (전환액 10%, 300만원 한도 추가)",{t:"amt"}],
 ["rent","월세 지급액","조특법 §95의2① (총급여 8천만 이하, 무주택 세대)",{t:"amt"}],
 ["rentReq","└ 배우자 월세 추가공제 요건(세대주가 아닌 쪽만)","조특법 §95의2②, 조특령 §95⑤ (세대주와 주소지 시·군·구가 다름 등)",{t:"sel",o:["N","Y"]}],
 ["marry","혼인세액공제 대상(2026년 혼인신고, 생애 1회)","조특법 §92① (혼인신고한 과세기간에만)",{t:"sel",o:YN}],
 ["sme","중소기업 취업자 감면율","조특법 §30① (청년 90%, 그 외 70%, 연 200만원 한도)",{t:"sel",o:["없음","70%","90%"]}],
 ["smeGross","└ 감면대상 총급여(비우면 총급여 전액)","조특령 §27⑧",{t:"amt"}],
 ["othertc","기타 세액공제액(직접 입력)","",{t:"amt"}]
];
const DEP=[
 ["name","성명",{t:"text"}],["rel","관계",{t:"sel",o:["자녀","손자녀","부모","형제자매","위탁아동","수급자","배우자"],blank:1}],
 ["birth","출생연도",{t:"sel",o:YEARS,blank:1}],["dis","장애인",{t:"sel",o:YN}],
 ["inc","소득요건 충족",{t:"sel",o:["Y","N"],blank:1}],["sev","중증·희귀난치·결핵(산정특례)",{t:"sel",o:YN}],
 ["bord","2026년 출산·입양",{t:"sel",o:["해당없음","첫째","둘째","셋째 이상"]}],
 ["ccredit","신용카드",{t:"amt"}],["cdebit","체크·현금영수증",{t:"amt"}],["cmarket","전통시장",{t:"amt"}],["ctrans","대중교통",{t:"amt"}],["cculture","문화체육",{t:"amt"}],
 ["ins","보장성보험료",{t:"amt"}],["insd","장애인전용보험료",{t:"amt"}],["med","의료비(실손 차감 후)",{t:"amt"}],["medi","난임시술비",{t:"amt"}],["medp","미숙아·선천성이상아",{t:"amt"}],
 ["edu","교육비",{t:"amt"}],["etype","교육비 구분",{t:"sel",o:["취학전·초중고","대학","장애인특수"]}],["don","일반기부금",{t:"amt"}],["drel","종교단체 기부금",{t:"amt"}],
 ["payer","실제 지출자(의료·교육·보험)",{t:"sel",o:["본인","배우자"]}],
 ["lock","귀속 지정",{t:"sel",o:["자동","본인","배우자"]}],["cmp","[비교안] 귀속",{t:"sel",o:["본인","배우자"]}]
];
const SP_DEF={sex:["남","여"],dis:["N","N"],sev:["N","N"],hmfix:["N","N"],hmnongrace:["N","N"],marry:["N","N"],medpay:["본인","배우자"],medlock:["자동","자동"],medcmp:["본인","배우자"],cultpay:["신용카드","신용카드"],rentReq:["N","N"],sme:["없음","없음"]};
const DEP_DEF={dis:"N",sev:"N",bord:"해당없음",etype:"취학전·초중고",payer:"본인",lock:"자동",cmp:"본인"};

function field(def,val,id){
  if(def.t==="sel") return `<select id="dy-${id}">${def.blank?`<option value="">선택</option>`:""}${def.o.map(o=>`<option${String(o)===String(val)?" selected":""}>${o}</option>`).join("")}</select>`;
  if(def.t==="amt") return `<input id="dy-${id}" class="amt" inputmode="numeric" value="${val?fmt(val):""}" placeholder="0">`;
  return `<input id="dy-${id}" value="${esc(val??"")}">`;
}
function buildSp(data){
  data=data||{husband:{},wife:{}};
  $("#spTable tbody").innerHTML=SP.map(([k,l,b,d])=>{
    const hv=data.husband[k]??(SP_DEF[k]?SP_DEF[k][0]:""), wv=data.wife[k]??(SP_DEF[k]?SP_DEF[k][1]:"");
    return `<tr><td>${l}${b?`<div class="note" style="font-size:11px">${b}</div>`:""}</td><td>${field(d,hv,"H_"+k)}</td><td>${field(d,wv,"W_"+k)}</td></tr>`;
  }).join("");
  const hh=data.household||{}; $("#owner").value=hh.owner||"무주택"; $("#head").value=hh.head||"본인"; $("#mode").value=data.mode||"신고";
}
let depCount=0;
function depHead(){ $("#depTable thead").innerHTML="<tr><th></th>"+DEP.map(d=>`<th>${d[1]}</th>`).join("")+"</tr>"; }
function addDep(v){
  if($("#depTable tbody").children.length>=8){alert("부양가족은 최대 8명까지 입력할 수 있습니다.");return;}
  v=v||{}; const i=depCount++;
  const tr=document.createElement("tr"); tr.dataset.i=i;
  tr.innerHTML=`<td><button class="small" title="삭제">✕</button></td>`+DEP.map(([k,,d])=>`<td>${field(d,v[k]??DEP_DEF[k]??"","D"+i+"_"+k)}</td>`).join("");
  tr.querySelector("button").onclick=()=>{tr.remove();};
  $("#depTable tbody").appendChild(tr);
}
function buildDeps(list){ $("#depTable tbody").innerHTML=""; depCount=0; (list&&list.length?list:[{}]).forEach(addDep); }
function readVal(el,def){ if(!el) return ""; if(def.t==="amt") return YE.N(el.value); if(def.t==="sel"&&def.o===YEARS) return el.value?Number(el.value):""; return el.value.trim(); }
function readAll(){
  const o={mode:$("#mode").value,household:{owner:$("#owner").value,head:$("#head").value},husband:{},wife:{},deps:[]};
  for(const [k,,,d] of SP){o.husband[k]=readVal($("#H_"+k),d);o.wife[k]=readVal($("#W_"+k),d);}
  for(const tr of $("#depTable tbody").children){const i=tr.dataset.i,v={};for(const [k,,d] of DEP)v[k]=readVal($("#D"+i+"_"+k),d);o.deps.push(v);}
  return o;
}
document.addEventListener("input",e=>{ if(e.target.classList.contains("amt")&&e.target.closest(".dy")){const n=YE.N(e.target.value);e.target.value=n?fmt(n):"";} });
function esc(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}

// 예시: 가상의 부부(엑셀 배포판 2.0 계산사례와 같은 자료)
const SAMPLE={mode:"신고",household:{owner:"1주택",head:"본인"},
 husband:{name:"본인A",sex:"남",birth:1983,dis:"N",gross:80000000,paid:8000000,npen:3600000,hins:3900000,hmort:6000000,hmterm:"15년 이상",hmfix:"Y",hmnongrace:"Y",ccredit:22000000,cdebit:3000000,cmarket:400000,ctrans:500000,cculture:300000,ins:1000000,med:1500000,dgen:300000,dhome:200000,pens:4000000,medpay:"본인",medlock:"자동",medcmp:"본인"},
 wife:{name:"배우자B",sex:"여",birth:1985,dis:"N",gross:55000000,paid:3500000,npen:2600000,hins:2700000,hmfix:"N",hmnongrace:"N",ccredit:10000000,cdebit:6000000,cmarket:600000,ctrans:400000,cculture:300000,ins:700000,med:2500000,edu:4000000,drel:600000,dhome:100000,pens:2000000,irp:1000000,medpay:"배우자",medlock:"자동",medcmp:"배우자"},
 deps:[
  {name:"자녀1",rel:"자녀",birth:2012,dis:"N",inc:"Y",cdebit:1500000,ins:500000,med:800000,edu:3000000,etype:"취학전·초중고",payer:"배우자",lock:"자동",cmp:"본인"},
  {name:"자녀2",rel:"자녀",birth:2019,dis:"N",inc:"Y",ins:400000,med:1200000,edu:2000000,etype:"취학전·초중고",payer:"본인",lock:"자동",cmp:"본인"},
  {name:"모(본인측)",rel:"부모",birth:1952,dis:"N",inc:"Y",med:4000000,etype:"취학전·초중고",payer:"본인",lock:"자동",cmp:"본인"},
  {name:"자녀0(대학생)",rel:"자녀",birth:2003,dis:"N",inc:"Y",cdebit:5000000,edu:6000000,etype:"대학",payer:"본인",lock:"자동",cmp:"본인"}]
};

// ───────── 결과 표시
function showVal(v){
  let h="";
  if(v.errors.length) h+=`<div class="msgbox err"><b>입력을 확인해 주세요 — 계산하지 않았습니다</b><ul>${v.errors.map(e=>`<li>${esc(e)}</li>`).join("")}</ul></div>`;
  if(v.warns.length) h+=`<div class="msgbox wn"><b>확인 필요 ${v.warns.length}건</b><ul>${v.warns.map(e=>`<li>${esc(e)}</li>`).join("")}</ul></div>`;
  if(!v.errors.length&&!v.warns.length) h=`<div class="msgbox" style="background:#eef7ea;border:1px solid #b9d8a8">입력 점검: 정상</div>`;
  $("#valBox").innerHTML=h;
}
function calc(){
  const inp=readAll(), v=YE.validate(inp); showVal(v);
  if(v.errors.length){$("#resultSec").classList.add("hide");$("#valBox").scrollIntoView({behavior:"smooth"});return;}
  inp.husband.name=inp.husband.name||"본인"; inp.wife.name=inp.wife.name||"배우자";
  const r=YE.solve(inp), HN=inp.husband.name, WN=inp.wife.name, B=r.best, C=r.cmp, mode=r.mode;
  const save=C.all-B.all;
  $("#modeTag").textContent=mode==="신고"?"연말정산 신고용":"사전 절세설계용";
  $("#cards").innerHTML=[
    [mode==="신고"?"이번 연말정산 절세효과":"예상 절세 가능액",won(save),"hl"],
    ["최적안 부부 총부담(소득세+지방소득세)",won(B.all),"hl"],
    ["비교안(현재 방식) 총부담",won(C.all),""],
    ["배분을 가장 잘못했을 때 총부담",won(r.worst.all),""],
    ["비교한 조합 수",r.valid+"개"+(r.ties>1?` · 같은 최저세액 ${r.ties}개`:""),""]
  ].map(([k,v,c])=>`<div class="card ${c}"><div class="k">${k}</div><div class="v">${v}</div></div>`).join("");
  let cw="";
  if(!r.cmpValid) cw+=`<div class="msgbox wn">⚠ 비교안이 현재 '귀속 지정' 조건과 맞지 않습니다. 비교안과 귀속 지정 내용을 확인하세요. 절세효과가 음수이거나 실제와 다를 수 있습니다.</div>`;
  if(r.ties>1) cw+=`<div class="msgbox wn">같은 최저세액을 적용받을 수 있는 배분 방법이 모두 ${r.ties}개 있습니다. 그중 비교안에서 바꾸는 항목이 가장 적은 방법을 최적안으로 표시했습니다.</div>`;
  $("#cmpWarn").innerHTML=cw;
  const who=b=>b?HN:WN;
  // 절세전략
  const st=[];
  r.deps.forEach((d,j)=>{
    const b=B.bits[j], c=C.bits[j];
    if(d.basic) st.push(`${esc(d.name)}의 기본공제는 <b>${esc(who(b))}</b>이(가) 받는 것이 유리합니다${b!==c?` (현재 ${esc(who(c))} → 변경)`:" (현재와 같음)"}.`);
    else if(d.cardok&&(d.ccredit+d.cdebit+d.cmarket+d.ctrans+d.cculture)>0) st.push(`${esc(d.name)}은(는) 기본공제 요건을 갖추지 못했지만 카드 사용액은 <b>${esc(who(b))}</b>에게 합산하는 것이 유리합니다.`);
    if(mode==="신고"&&r.lostBest[j]>0) st.push(`<span class="no">${esc(d.name)}의 의료비·교육비·보험료 ${won(r.lostBest[j])}은 기본공제자(${esc(who(b))})와 실제 지출자(${esc(who(d.payer))})가 달라 공제되지 않습니다. 그래도 이 배분이 부부 합산 세액이 가장 적습니다.</span>`);
  });
  if(mode==="신고") st.push(`부부 본인 의료비는 이미 지출한 금액이므로 실제 지출자(${esc(HN)}분: ${esc(who(r.H.medpay))}, ${esc(WN)}분: ${esc(r.W.medpay?WN:HN)})로 고정해 계산했습니다.`);
  else { st.push(`${esc(HN)}의 의료비는 <b>${esc(B.mH?HN:WN)}</b>이(가), ${esc(WN)}의 의료비는 <b>${esc(B.mW?WN:HN)}</b>이(가) 결제하는 것이 유리합니다(앞으로의 지출부터 적용).`);
    st.push(`부양가족의 의료비·교육비·보험료는 기본공제를 받는 사람이 직접 결제해야 공제됩니다.`); }
  st.push(`현재 배분과 비교한 ${mode==="신고"?"절세액":"예상 절세 가능액"}은 <b>${won(save)}</b>입니다(지방소득세 포함).`);
  $("#strategy").innerHTML=st.map(s=>`<li>${s}</li>`).join("");
  // 귀속표 + 판정
  const mk=(cls,t)=>`<span class="${cls}">● ${t}</span>`;
  let a=`<tr><th>대상</th><th>기본공제 귀속(최적)</th><th>비교안</th><th>기본공제</th><th>카드 사용액</th><th>의료비·교육비·보험료</th><th>기부금</th></tr>`;
  r.deps.forEach((d,j)=>{
    const b=B.bits[j];
    const basic=d.basic?mk("ok","대상"):mk("no",d.incOK?"나이요건 미충족":"소득요건 미충족");
    const cardAmt=["ccredit","cdebit","cmarket","ctrans","cculture"].reduce((s,k)=>s+d["raw_"+k],0);
    const card=!cardAmt?"-":d.cardok?(d.rel==="부모"?mk("chk",`${esc(who(b))}에게 합산(동거 요건 확인)`):mk("ok",`${esc(who(b))}에게 합산`)):mk("no","합산 불가");
    let me;
    if(!d.meAmt&&!(d.ins+d.insd)) me="-";
    else if(mode==="설계") me=mk("plan",`${esc(who(b))}이(가) 결제하면 공제`);
    else if(d.basic) me=b===d.payer?mk("ok",`${esc(who(b))} 공제`):mk("no",`공제 불가(지출자 ${esc(who(d.payer))})`);
    else me=mk("ok",`실제 지출자 ${esc(who(d.payer))} 공제(의료·교육)`);
    const don=!(d.don+d.drel)?"-":mk("ok",`${esc(who(b))}`);
    a+=`<tr><td>${esc(d.name)}<div class="note">${esc(d.rel)} · ${d.age}세</div></td><td style="text-align:center"><b>${esc(who(b))}</b></td><td style="text-align:center">${esc(who(C.bits[j]))}</td><td>${basic}</td><td>${card}</td><td>${me}</td><td>${don}</td></tr>`;
  });
  a+=`<tr><td>${esc(HN)} 본인 의료비</td><td style="text-align:center"><b>${esc(B.mH?HN:WN)}</b> 지출</td><td style="text-align:center">${esc(C.mH?HN:WN)}</td><td colspan="4">${mode==="신고"?mk("ok","실제 지출자 기준"):mk("plan","결제자를 바꾸면 적용")} <span class="note">배우자 의료비는 소득과 무관하게 지출한 배우자가 공제(소득세법 §59의4②)</span></td></tr>`;
  a+=`<tr><td>${esc(WN)} 본인 의료비</td><td style="text-align:center"><b>${esc(B.mW?WN:HN)}</b> 지출</td><td style="text-align:center">${esc(C.mW?WN:HN)}</td><td colspan="4">${mode==="신고"?mk("ok","실제 지출자 기준"):mk("plan","결제자를 바꾸면 적용")}</td></tr>`;
  $("#assignTable").innerHTML=a;
  // 절세 원인
  const both=f=>f(C.h)-f(B.h)+f(C.w)-f(B.w);
  const cr=f=>f(B.h)-f(C.h)+f(B.w)-f(C.w);
  const rows=[
    ["소득공제 변화에 따른 산출세액 감소(인적공제·카드·주택·종합한도 등)",both(c=>c.calc)],
    ["중소기업 취업자 감면 변화",cr(c=>c.red)],
    ["근로소득세액공제 변화",cr(c=>c.wc)],
    ["자녀·출산입양 세액공제 변화",cr(c=>c.child+c.birth)],
    ["보험료 세액공제 변화",cr(c=>c.insurU)],["의료비 세액공제 변화",cr(c=>c.medcU)],["교육비 세액공제 변화",cr(c=>c.educU)],
    ["기부금·월세 세액공제 변화",cr(c=>c.doncU+c.rentU)],["표준세액공제 변화",cr(c=>c.stdU)]
  ];
  const sumRows=rows.reduce((s,x)=>s+x[1],0), detDiff=C.tot-B.tot, adj=detDiff-sumRows, locDiff=C.totloc-B.totloc;
  rows.push(["결정세액 0원 하한·원 단위 절사 조정",adj],["소득세 절감액 합계",detDiff,1],["지방소득세 절감액",locDiff],["총 절세효과",save,1]);
  let ct=`<tr><th>절세효과 발생 원인</th><th>세액 효과(원)</th></tr>`+rows.map(([l,v,b])=>`<tr${b?' class="best"':""}><td>${l}</td><td class="num">${fmt(v)}</td></tr>`).join("");
  ct+=`<tr><td colspan="2" class="basis">참고 — 소득공제 금액 변화(최적안−비교안): 인적공제 ${fmt(B.h.pers+B.w.pers-C.h.pers-C.w.pers)}원, 신용카드 등 소득공제 ${fmt(B.h.card+B.w.card-C.h.card-C.w.card)}원. 공제 사이의 상호작용(산출세액에 따른 근로소득세액공제 변화 등)은 각 줄에 나누어 표시됩니다.</td></tr>`;
  $("#causeTable").innerHTML=ct;
  // 단계별
  const X=s=>s==="H"?r.H:r.W, row=(c,s)=>c[s==="H"?"h":"w"];
  const L=[
   ["총급여",(s)=>X(s).gross,"소득세법 §20②"],["근로소득공제",(s)=>X(s).eded,"소득세법 §47"],["근로소득금액",(s)=>X(s).einc,"소득세법 §20③"],
   ["인적공제(기본·추가, 배우자공제 포함)",(s,c)=>row(c,s).pers,"소득세법 §50·§51"],["연금보험료공제",(s)=>X(s).npen,"소득세법 §51의3"],
   ["건강·장기요양·고용보험료 공제",(s,c)=>row(c,s).hinsU,"소득세법 §52①"],
   ["주택자금 — 한도 적용 전(임차40%+청약40%+저당이자)",(s)=>X(s).h_pre,"소득세법 §52④⑤, 조특법 §87②"],
   ["주택자금 — 한도초과액",(s,c)=>X(s).h_pre-row(c,s).house,"§52④ 단서(400만)·⑤⑥ 한도"],
   ["주택자금 — 실제 적용액",(s,c)=>row(c,s).house,"표준세액공제 적용 시 청약저축만"],
   ["신용카드 등 소득공제",(s,c)=>row(c,s).card,"조특법 §126의2"],["  └ 카드 기본한도(자녀등 반영)",(s,c)=>row(c,s).climit,"조특법 §126의2⑩"],
   ["벤처투자 소득공제 — 종합한도 제외분(직접투자 등)",(s)=>X(s).vcX,"조특법 §16①3·4·6, §132의2①3"],
   ["벤처투자 소득공제 — 종합한도 대상분(조합 출자 등 10%)",(s)=>X(s).vcL,"조특법 §16①1·2·5 · 종합소득금액 50% 한도"],
   ["기타 소득공제(종합한도 대상+제외)",(s)=>X(s).otherL+X(s).otherX-X(s).vc,"입력값"],
   ["종합한도 대상 소득공제 합계",(s,c)=>row(c,s).lim,"조특법 §132의2①"],["  └ 종합한도 초과액(과세표준에 가산)",(s,c)=>row(c,s).exc,"2,500만원 초과분"],
   ["과세표준",(s,c)=>row(c,s).ti,"소득세법 §14"],["산출세액",(s,c)=>row(c,s).calc,"소득세법 §55①"],
   ["중소기업 취업자 감면",(s,c)=>row(c,s).red,"조특법 §30①, 조특령 §27⑧"],
   ["근로소득세액공제",(s,c)=>row(c,s).wc,"소득세법 §59, 조특령 §27⑨"],["자녀세액공제",(s,c)=>row(c,s).child,"소득세법 §59의2①, 부칙(2026.4.21.) §2"],
   ["출산·입양 세액공제",(s,c)=>row(c,s).birth,"소득세법 §59의2③"],["연금계좌 세액공제",(s)=>X(s).pension,"소득세법 §59의3"],
   ["보험료 세액공제",(s,c)=>row(c,s).insurU,"소득세법 §59의4①"],["의료비 세액공제",(s,c)=>row(c,s).medcU,"소득세법 §59의4②"],
   ["교육비 세액공제",(s,c)=>row(c,s).educU,"소득세법 §59의4③"],["기부금 세액공제",(s,c)=>row(c,s).doncU,"소득세법 §59의4④"],
   ["월세 세액공제",(s,c)=>row(c,s).rentU,"조특법 §95의2"],["  └ 월세 공제대상액",(s)=>X(s).rentIn,"부부 합계 1천만원"],
   ["표준세액공제",(s,c)=>row(c,s).stdU,"소득세법 §59의4⑨"],
   ["고향사랑·정치자금 세액공제",(s)=>X(s).home+X(s).pol,"조특법 §58·§76"],["혼인 세액공제",(s)=>X(s).marry,"조특법 §92"],
   ["기타 세액공제",(s)=>X(s).othertc,"입력값"],
   ["결정세액(소득세)",(s,c)=>row(c,s).det,"소득세법 §15",1],["지방소득세",(s,c)=>row(c,s).loc,"지방세법 §103의3"],
   ["기납부세액(소득세)",(s)=>X(s).paid,"입력값"],["차감징수(+)/환급(−) 소득세",(s,c)=>row(c,s).det-X(s).paid,"소득세법 §137",1]
  ];
  const cols=[["H",B],["W",B],["H",C],["W",C]];
  let t=`<tr><th>항목</th><th>${esc(HN)}(최적)</th><th>${esc(WN)}(최적)</th><th>${esc(HN)}(비교안)</th><th>${esc(WN)}(비교안)</th><th>근거</th></tr>`;
  for(const [l,f,b,bold] of L) t+=`<tr${bold?' class="best"':""}><td>${l}</td>${cols.map(([s,c])=>`<td class="num">${fmt(f(s,c))}</td>`).join("")}<td class="basis">${b}</td></tr>`;
  t+=`<tr><td>적용 방식</td>${cols.map(([s,c])=>`<td style="text-align:center">${row(c,s).route?"특별공제":"표준세액공제"}</td>`).join("")}<td class="basis">소득세법 §59의4⑨</td></tr>`;
  $("#detailTable").innerHTML=t;
  // 한계세율·여력
  const R=[["과세표준",c=>fmt(c.ti)],["한계세율",c=>Math.round(YE.marginal(c.ti)*100)+"%"],
   ["의료비 최저사용금액(총급여 3%)",(c,x)=>fmt(x.mthr)],["의료비 공제대상 지출 합계",c=>fmt(c.medBase)],
   ["카드 최저사용금액(총급여 25%)",(c,x)=>fmt(x.cmin)],["카드 등 사용 합계",c=>fmt(c.ctot)],
   ["카드 기본한도",c=>fmt(c.climit)],["카드 소득공제액",c=>fmt(c.card)],["카드 기본한도 잔여액",c=>fmt(Math.max(0,c.climit-Math.min(c.cpre,c.climit)))],
   ["종합한도 잔여액(2,500만원 기준)",c=>fmt(Math.max(0,YE.P.totlim-c.lim))],["결정세액",c=>fmt(c.det)]];
  $("#roomTable").innerHTML=`<tr><th>항목</th><th>${esc(HN)}</th><th>${esc(WN)}</th></tr>`+R.map(([l,f])=>`<tr><td>${l}</td><td class="num">${f(B.h,r.H)}</td><td class="num">${f(B.w,r.W)}</td></tr>`).join("");
  // 상위 10
  let tp=`<tr><th>순위</th><th>부부 총부담</th><th>최적 대비 추가부담</th><th>비교안 대비 변경 수</th><th>부양가족 귀속(입력 순서, 본=본인/배=배우자)</th><th>의료비 지출자(${esc(HN)}분/${esc(WN)}분)</th></tr>`;
  r.top.forEach((x,i)=>{tp+=`<tr${i===0?' class="best"':""}><td style="text-align:center">${i+1}</td><td class="num">${fmt(x.all)}</td><td class="num">${fmt(x.all-B.all)}</td><td style="text-align:center">${x.chg}</td><td style="text-align:center">${x.bits.map(b=>b?"본":"배").join(" ")||"-"}</td><td style="text-align:center">${x.mH?"본":"배"} / ${x.mW?"배":"본"}</td></tr>`;});
  $("#topTable").innerHTML=tp;
  $("#noteBox").innerHTML=r.housingNotes.length?`<div class="msgbox wn"><b>주택 관련 공제 판정</b><ul>${r.housingNotes.map(n=>`<li>${esc(n)}</li>`).join("")}</ul></div>`:"";
  $("#resultSec").classList.remove("hide"); $("#resultSec").scrollIntoView({behavior:"smooth"});
}

$("#basisTable").innerHTML="<tr><th style='width:55%'>항목</th><th>근거</th></tr>"+YE.BASIS.map(([a,b])=>`<tr><td>${a}</td><td>${b}</td></tr>`).join("");
$("#btnCalc").onclick=calc;
$("#btnAddDep").onclick=()=>addDep();
$("#btnSample").onclick=()=>{buildSp(SAMPLE);buildDeps(SAMPLE.deps);$("#valBox").innerHTML="";};
$("#btnReset").onclick=()=>{if(confirm("입력값을 모두 지울까요?")){buildSp();buildDeps();$("#valBox").innerHTML="";$("#resultSec").classList.add("hide");}};
$("#btnSave").onclick=()=>{const b=new Blob([JSON.stringify(readAll(),null,1)],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(b);a.download="연말정산_입력값_2026.json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);};
$("#loadFile").onchange=async e=>{const f=e.target.files[0];if(!f)return;try{/* 2026-12-18 이전에 저장한 입력값 파일은 값이 옛 라벨이라 본인으로 맞춰 준다 */const d=JSON.parse((await f.text()).replace(/"\uB0A8\uD3B8/g,'"\uBCF8\uC778'));buildSp(d);buildDeps(d.deps||[]);}catch(err){alert("입력값 파일을 읽지 못했습니다.");}e.target.value="";};
// ───────── 인쇄: 결과만(A4 세로) / 입력+결과(A4 가로, 결과는 새 쪽)
function doPrint(all){
  if(!all&&$("#resultSec").classList.contains("hide")){alert("먼저 [최적 배분 계산하기]를 눌러 결과를 만든 뒤 인쇄하세요.");return;}
  if(all&&$("#resultSec").classList.contains("hide")&&!confirm("아직 계산 결과가 없습니다. 입력내용만 인쇄할까요?"))return;
  document.body.classList.remove("dy-p-all","dy-p-result"); document.body.classList.add("dy-printing",all?"dy-p-all":"dy-p-result");
  let st=document.getElementById("dy-pageStyle"); if(!st){st=document.createElement("style");st.id="dy-pageStyle";document.head.appendChild(st);}
  st.textContent=`@page{size:A4 ${all?"landscape":"portrait"};margin:10mm}`;
  const d=new Date(); $("#printStamp").textContent=`인쇄일시 ${d.getFullYear()}.${d.getMonth()+1}.${d.getDate()}. ${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")} · 계산 방식: ${$("#mode").selectedOptions[0].text} · 이 출력물은 참고용이며 실제 세액은 회사 연말정산 결과와 다를 수 있습니다.`;
  document.querySelectorAll(".dy details").forEach(x=>x.open=true);
  window.print();
}
$("#btnPrintResult").onclick=$("#btnPrintResult2").onclick=()=>doPrint(false);
$("#btnPrintAll").onclick=$("#btnPrintAll2").onclick=()=>doPrint(true);
window.addEventListener("afterprint",()=>{document.body.classList.remove("dy-printing","dy-p-all","dy-p-result");const ps=document.getElementById("dy-pageStyle");if(ps)ps.textContent="";});
depHead(); buildSp(); buildDeps();

// ───────── 간소화 PDF (브라우저 안에서만 처리)
const PDFJS="https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/";
function loadPdfJs(){return new Promise((ok,no)=>{if(window.pdfjsLib)return ok(window.pdfjsLib);const s=document.createElement("script");s.src=PDFJS+"pdf.min.js";s.onload=()=>{pdfjsLib.GlobalWorkerOptions.workerSrc=PDFJS+"pdf.worker.min.js";ok(pdfjsLib);};s.onerror=()=>no(new Error("PDF 읽기 모듈을 불러오지 못했습니다(인터넷 연결 확인)."));document.head.appendChild(s);});}
// 구분 제목 키워드 → 입력 항목 (위에서부터 먼저 맞는 것 적용)
const MAP=[
 [/^\s*장애인\s*전용/,"insd","장애인전용보장성보험료"],[/보장성|보험료\s*\(?보장/,"ins","보장성보험료"],
 [/난임/,"medi","난임시술비"],[/미숙아|선천성/,"medp","미숙아·선천성이상아"],[/의료비/,"med","의료비"],
 [/교육비|교복|학자금/,"edu","교육비"],
 [/전통시장/,"cmarket","전통시장"],[/대중교통/,"ctrans","대중교통"],[/도서|공연|박물관|미술관|영화|체육시설|문화/,"cculture","문화체육"],
 [/직불|체크|선불|현금영수증/,"cdebit","체크·현금영수증"],[/신용카드/,"ccredit","신용카드"],
 [/개인연금|연금저축/,"pens","연금저축"],[/퇴직연금|IRP/i,"irp","퇴직연금(IRP)"],
 [/국민연금/,"npen","국민연금보험료"],[/건강보험|장기요양|고용보험/,"hins","건강·장기요양·고용보험료"],
 [/고향사랑/,"dhome","고향사랑기부금"],[/정치자금/,"dpol","정치자금기부금"],[/기부금/,"dgen","일반기부금"],
 [/장기주택저당/,"hmort","장기주택저당차입금 이자"],[/주택임차/,"hrent","주택임차차입금 원리금"],[/주택마련|청약/,"hsave","주택마련저축"],[/월세/,"rent","월세"]
];
const DEP_KEYS=new Set(["ccredit","cdebit","cmarket","ctrans","cculture","ins","insd","med","medi","medp","edu"]);
async function readPdf(file,pw){
  const lib=await loadPdfJs();
  const buf=new Uint8Array(await file.arrayBuffer());
  const task=lib.getDocument({data:buf,password:pw||undefined,isEvalSupported:false});
  let doc;
  try{doc=await task.promise;}catch(e){if(e&&e.name==="PasswordException")throw new Error(e.code===2?"PDF 비밀번호가 맞지 않습니다.":"비밀번호가 걸린 PDF입니다. 비밀번호를 입력한 뒤 파일을 다시 선택하세요.");throw e;}
  let att=null; try{att=await doc.getAttachments();}catch(e){}
  const lines=[];
  for(let p=1;p<=doc.numPages;p++){
    const page=await doc.getPage(p), tc=await page.getTextContent(), rows=new Map();
    for(const it of tc.items){const y=Math.round(it.transform[5]);let k=[...rows.keys()].find(v=>Math.abs(v-y)<=2);if(k===undefined){k=y;rows.set(k,[]);}rows.get(k).push({x:it.transform[4],s:it.str});}
    [...rows.entries()].sort((a,b)=>b[0]-a[0]).forEach(([,its])=>lines.push(its.sort((a,b)=>a.x-b.x).map(i=>i.s).join(" ").replace(/\s+/g," ").trim()));
  }
  return {lines:lines.filter(Boolean),att,pages:doc.numPages};
}
// 사람 식별: "홍길동(780101)", "홍길동 780101-1******", "성명 홍길동" 등에서 이름·생년 추출
const PERSON_RE=/([가-힣]{2,5})\s*[\(（]?\s*(\d{6})\s*(?:[-–]\s*[\d*]{1,7})?\s*[\)）]?/;
function knownNames(){
  const H=($("#H_name")||{}).value||"", W=($("#W_name")||{}).value||"", deps=[];
  for(const tr of $("#depTable tbody").children){const i=tr.dataset.i,n=$("#D"+i+"_name").value.trim();if(n)deps.push({i,n});}
  return {H:H.trim(),W:W.trim(),deps};
}
function findPerson(ln,K){
  const all=[K.H,K.W,...K.deps.map(d=>d.n)].filter(Boolean);
  const hit=all.find(n=>ln.includes(n)); if(hit) return {name:hit};
  const m=ln.match(PERSON_RE); if(m&&!/합\s*계|금액|사업자|번호/.test(m[1])) return {name:m[1],b6:m[2]};
  const m2=ln.match(/성\s*명\s*[:：]?\s*([가-힣]{2,5})/); if(m2) return {name:m2[1]};
  return null;
}
function parseLines(lines){
  const out=[]; let cur=null, who=null; const K=knownNames();
  for(const ln of lines){
    const head=ln.match(/^\s*[\[【■□◆▶]?\s*([가-힣A-Za-z·()\s,]{2,40}?)\s*[\]】]/);
    if(head||(/^[가-힣·\s()]{2,30}$/.test(ln)&&MAP.some(m=>m[0].test(ln)))){
      const title=(head?head[1]:ln).trim(); const m=MAP.find(m=>m[0].test(title)); cur=m?{title,key:m[1],label:m[2]}:null; who=null; continue;
    }
    const p=findPerson(ln,K); if(p) who=p;
    if(cur&&/합\s*계|인별\s*합계|총\s*계/.test(ln)&&!/총\s*합계|전체\s*합계/.test(ln)){
      const nums=(ln.match(/\d{1,3}(,\d{3})+|\d{4,}/g)||[]).map(s=>Number(s.replace(/,/g,""))).filter(v=>v>0&&!(String(v).length===6&&p&&p.b6===String(v)));
      if(nums.length) out.push({title:cur.title,key:cur.key,label:cur.label,line:ln,amount:nums[nums.length-1],person:p||who});
    }
  }
  return out;
}
const SPOUSE_ONLY=new Set(["npen","hins","pens","irp","dhome","dpol","hmort","hrent","hsave","rent"]);
// 대상자 자동 지정: PDF 주인 → 본인, 상대 배우자 → 상대, 부양가족 이름 일치 → 그 가족, 처음 보는 이름 → 부양가족 새로 추가
function autoTarget(p,owner,K){
  const other=owner==="H"?"W":"H";
  if(SPOUSE_ONLY.has(p.key)||!p.person) return owner;
  const n=p.person.name;
  if(n===K[owner]) return owner;
  if(n&&n===K[other]) return other;
  const d=K.deps.find(d=>d.n===n); if(d) return "D"+d.i;
  if(n) return "NEW:"+n+"|"+(p.person.b6||"");
  return owner;
}
function targetOptions(owner,sel){
  const lab={H:"본인",W:"배우자"}; let o="";
  for(const s of [owner,owner==="H"?"W":"H"]) o+=`<option value="${s}"${sel===s?" selected":""}>${lab[s]} 본인${s===owner?"(PDF 주인)":""}</option>`;
  for(const tr of $("#depTable tbody").children){const i=tr.dataset.i,n=$("#D"+i+"_name").value.trim();if(n)o+=`<option value="D${i}"${sel==="D"+i?" selected":""}>부양가족: ${esc(n)}</option>`;}
  if(sel&&sel.startsWith("NEW:")) o+=`<option value="${esc(sel)}" selected>부양가족 새로 추가: ${esc(sel.slice(4).split("|")[0])}</option>`;
  return o;
}
let pdfRows=[];
$("#pdfFile").onchange=async e=>{
  const f=e.target.files[0]; if(!f)return; const st=$("#pdfStatus"); st.textContent="PDF를 읽는 중입니다…";
  try{
    const r=await readPdf(f,$("#pdfPw").value); pdfRows=parseLines(r.lines);
    const attN=r.att?Object.keys(r.att).length:0, owner=$("#pdfOwner").value, K=knownNames();
    const keyOpts=MAP.map(m=>m[1]).filter((v,i,a)=>a.indexOf(v)===i);
    pdfRows.forEach(p=>p.tgt=autoTarget(p,owner,K));
    const nDep=pdfRows.filter(p=>p.tgt.startsWith("D")||p.tgt.startsWith("NEW:")).length;
    st.innerHTML=`${r.pages}쪽, 글자 줄 ${r.lines.length}개를 읽었습니다. 인식한 합계 ${pdfRows.length}건(부양가족분 ${nDep}건)${attN?`, 첨부 데이터 ${attN}건 발견(현재 버전은 첨부 데이터 대신 화면 글자를 읽습니다)`:""}.`+
      (pdfRows.length?" 대상자는 PDF에 적힌 이름으로 자동 지정했습니다. 확인 후 반영하세요.":" 인식한 항목이 없습니다. 비밀번호가 없는 홈택스 PDF인지 확인하거나 금액을 직접 입력해 주세요.");
    $("#pdfTable tbody").innerHTML=pdfRows.map((p,i)=>`<tr><td style="text-align:center"><input type="checkbox" id="dy-pc${i}" checked style="width:auto"></td><td>${esc(p.title)}</td><td class="basis">${esc(p.line.slice(0,80))}</td>
      <td><select id="dy-pk${i}">${keyOpts.map(k=>`<option value="${k}"${k===p.key?" selected":""}>${MAP.find(m=>m[1]===k)[2]}</option>`).join("")}</select></td>
      <td><select id="dy-pt${i}">${targetOptions(owner,p.tgt)}</select></td><td><input id="dy-pa${i}" class="amt" value="${fmt(p.amount)}"></td></tr>`).join("");
    $("#pdfReview").classList.toggle("hide",!pdfRows.length);
  }catch(err){st.textContent="읽기 실패: "+err.message;}
  e.target.value="";
};
function depIndexByName(n){for(const tr of $("#depTable tbody").children){const i=tr.dataset.i;if($("#D"+i+"_name").value.trim()===n)return i;}return null;}
function ensureDep(name,b6,owner){
  let i=depIndexByName(name); if(i!==null) return i;
  // 빈 줄이 있으면 사용, 없으면 추가
  for(const tr of $("#depTable tbody").children){const j=tr.dataset.i;if(!$("#D"+j+"_name").value.trim()){i=j;break;}}
  if(i===null){ if($("#depTable tbody").children.length>=8) return null; addDep({}); i=$("#depTable tbody").lastElementChild.dataset.i; }
  $("#D"+i+"_name").value=name;
  if(b6){const yy=Number(b6.slice(0,2)); const y=yy<=26?2000+yy:1900+yy; $("#D"+i+"_birth").value=String(y);}
  $("#D"+i+"_payer").value=owner==="H"?"본인":"배우자";
  return i;
}
$("#pdfApply").onclick=()=>{
  let n=0,nd=0,skip=[],added=new Set();
  const owner=$("#pdfOwner").value;
  pdfRows.forEach((p,i)=>{ if(!$("#pc"+i).checked)return;
    const key=$("#pk"+i).value, amt=YE.N($("#pa"+i).value); let tgt=$("#pt"+i).value;
    if(tgt.startsWith("NEW:")){ const [nm,b6]=tgt.slice(4).split("|"); const j=ensureDep(nm,b6,owner); if(j===null){skip.push(p.title+"(부양가족 8명 초과)");return;} added.add(nm); tgt="D"+j; }
    let id;
    if(tgt==="H"||tgt==="W"){ id=tgt+"_"+(key==="medp"?"med":key); }
    else { if(!DEP_KEYS.has(key)&&key!=="dgen"){skip.push(p.title);return;} id=tgt+"_"+(key==="dgen"?"don":key); nd++; }
    const el=$("#"+id); if(!el){skip.push(p.title);return;}
    el.value=fmt(YE.N(el.value)+amt); n++;
  });
  alert(`${n}건을 입력란에 더했습니다(부부 정보 ${n-nd}건, 부양가족 ${nd}건).`+
    (added.size?`\n부양가족을 새로 추가했습니다: ${[...added].join(", ")} — 관계·소득요건을 선택하고 실제 지출자를 확인하세요.`:"")+
    `\n배우자 PDF가 남았다면 '누구의 PDF인가요?'를 바꾼 뒤 파일을 선택하세요.`+(skip.length?`\n반영하지 못한 항목: ${skip.join(", ")}`:""));
};
$("#pdfClear").onclick=()=>{pdfRows=[];$("#pdfTable tbody").innerHTML="";$("#pdfReview").classList.add("hide");$("#pdfStatus").textContent="";};

})();

/* 제작자 홈페이지·블로그 주소: 빈 값이면 링크를 표시하지 않음 */
const SITE_LINKS=[
  {label:"🏠 홈페이지(세무법인 지율)", url:"https://taxin4u.com/"},
  {label:"📝 네이버 블로그", url:"https://blog.naver.com/taxin4u"}
];
(function(){
  const L=SITE_LINKS.filter(x=>/^https?:\/\//.test(x.url));
  const box=document.getElementById("dy-siteLinks"), pr=document.getElementById("dy-siteLinksPrint"), ft=document.getElementById("dy-footLinks");
  if(!L.length){box.style.display="none";return;}
  L.forEach(x=>{if(!/taxin4u\.com/.test(x.url)){const a=document.createElement("a");a.href=x.url;a.target="_blank";a.rel="noopener";a.textContent=x.label;box.appendChild(a);}
    if(/taxin4u\.com/.test(x.url))return;const f=document.createElement("a");f.href=x.url;f.target="_blank";f.rel="noopener";f.textContent=x.label.replace(/^\S+\s/,"");ft.append(" · ",f);});
  pr.textContent=L.map(x=>x.label.replace(/^\S+\s/,"")+" "+x.url).join("  |  ");
})();
})();
