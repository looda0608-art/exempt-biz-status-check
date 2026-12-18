/*!
 * Looda Tools — 면세사업자 사업장현황신고 대조·검증 엔진 (소득세법 §78 · 시행령 §141 · 시행규칙 별지 제19호서식)
 * Pure functions only — no DOM, no network. Usable in the browser and in QuickJS tests.
 *
 * Basis date: 2026-12-19. 2026년 귀속 사업장현황신고 기한: 2027-02-10(수).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ExemptRecon = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ────────────────────────────── 기준 상수 ────────────────────────────── */
  var YEAR = 2026;
  var FILING_DEADLINE = { 2026: '2027-02-10' }; // 2026년 귀속 → 2027-02-10(수)
  var SMALL_BIZ_PREV_REVENUE = 48000000;       // 소득세법 시행령 §147조의6① — 간편장부대상자 직전 과세기간 수입금액 4,800만원 미만
  var EINVOICE_MANDATORY = 80000000;            // 소득세법 시행령 §211조의2② — 직전 과세기간 사업장별 총수입금액 8천만원 이상
  var CASH_RECEIPT_UNIT = 100000;               // 현금영수증 의무발행: 건당 10만원 이상
  var RATE_UNDERREPORT = 0.005;                 // §81조의3 현황신고 불성실 0.5% (의료업·수의업·약사업)
  var RATE_INVOICE_STMT = 0.005;                // §81조의10①2·3 계산서합계표 미제출 0.5%
  var RATE_INVOICE_STMT_LATE = 0.003;           // 기한 후 1개월 내 제출 0.3%
  var RATE_BIZ_ACCOUNT_UNUSED = 0.002;          // §81조의8①1 사업용계좌 미사용 0.2%
  var RATE_CASH_MISSED = 0.20;                  // §81조의9 의무발행업종 현금영수증 미발급 20% (10일 내 자진발급 10%)
  var RATE_CASH_MISSED_SELF = 0.10;

  /* 업종별 규칙 — 2026년 귀속 기준
   * underReportPenalty: 소득세법 §81조의3 + 시행령 §147조의2 (의료업·수의업·약사업만 0.5%)
   * form: 수입금액 검토표(업종별 부표) — 국세청 사업장현황신고 안내(2026) 기준 */
  var INDUSTRIES = {
    medical: {
      key: 'medical', label: '의료업 (병·의원·한의원·치과)',
      form: '의료업자 수입금액 검토표 (별지 제19호의2서식)',
      formNote: '성형외과·안과·치과·피부과·한방 병·의원은 각 전용 수입금액검토부표를 함께 씁니다.',
      underReportPenalty: true, cashReceiptMandatory: true, bookkeeping: 'double',
      businessAccountThreshold: 75000000, sincereThreshold: 500000000,
      codeHints: '한의원 851212 · 치과의원 851211 · 일반의원 851201~851219',
      watch: ['진료과목별·급여(건강보험)와 비급여 수입을 나누어 적습니다. 비급여·현금 수입이 국민건강보험공단 요양급여 자료에 잡히지 않는다고 빼면 안 됩니다.',
        '미용 목적 성형수술 등 과세 진료는 면세 수입금액에서 제외하고 부가가치세 신고에 반영합니다.',
        '현금영수증 의무발행업종 — 건당 10만원 이상 현금(계좌이체 포함) 거래는 요청이 없어도 발급합니다.',
        '의료업은 소득 규모와 무관하게 복식부기 의무자이며 간편장부대상자에서 빠집니다(소득세법 시행령 §208⑤ 단서).']
    },
    veterinary: {
      key: 'veterinary', label: '수의업 (동물병원)',
      form: '의료업자 수입금액 검토표 (별지 제19호의2서식)',
      formNote: '동물병원(수의사)은 수입금액 검토표 제출 대상입니다.',
      underReportPenalty: true, cashReceiptMandatory: true, bookkeeping: 'double',
      businessAccountThreshold: 75000000, sincereThreshold: 500000000,
      codeHints: '동물병원 업종코드는 사업자등록증에서 확인',
      watch: ['진료·예방접종·용품 판매(과세) 등 매출 성격을 구분합니다.', '현금영수증 의무발행업종 — 건당 10만원 이상 현금 거래는 발급합니다.',
        '현황신고 미신고·미달 신고 시 수입금액의 0.5% 가산세 대상입니다.']
    },
    pharmacy: {
      key: 'pharmacy', label: '약국 (약사업)',
      form: '수입금액 검토표 별도 부표 없음',
      formNote: '약국은 수입금액 검토표가 아닌 적격증빙 수취금액·계산서합계표를 점검합니다.',
      underReportPenalty: true, cashReceiptMandatory: true, bookkeeping: 'double',
      businessAccountThreshold: 300000000, sincereThreshold: 500000000,
      codeHints: '약국 업종코드는 사업자등록증에서 확인',
      watch: ['처방조제(면세)와 일반의약품 판매(과세)를 구분합니다.', '현금영수증 의무발행업종입니다.',
        '현황신고 미신고·미달 신고 시 수입금액의 0.5% 가산세 대상입니다.']
    },
    academy: {
      key: 'academy', label: '학원·교습소',
      form: '학원사업자 수입금액 검토표 (별지 제19호의5서식)',
      formNote: '자동차학원을 제외한 모든 학원사업자가 작성합니다.',
      underReportPenalty: false, cashReceiptMandatory: true, bookkeeping: 'simple',
      businessAccountThreshold: 75000000, sincereThreshold: 500000000,
      codeHints: '학원 업종코드는 사업자등록증에서 확인',
      watch: ['과목·반별 수강인원, 교습비(월수강료), 고용보험기금 등 지원금, 기타수입(입학금·교재대·모의고사비)을 구분합니다.',
        '수강연인원은 매월 실제 수강인원의 합계로 적습니다.', '현금영수증 의무발행업종입니다. 카드·현금영수증·계좌이체 수강료가 홈택스 자료와 맞는지 봅니다.']
    },
    housing_rental: {
      key: 'housing_rental', label: '주택임대업',
      form: '주택임대사업자 수입금액 검토표 (별지 제19호의7서식)',
      formNote: '임대물건별 보증금·월세·임대기간을 적습니다. 업종코드 예: 701102 일반주택, 701103 공동주택, 701104 다가구.',
      underReportPenalty: false, cashReceiptMandatory: false, bookkeeping: 'simple',
      businessAccountThreshold: 75000000, sincereThreshold: 500000000,
      codeHints: '701102 일반주택 · 701103 공동주택 · 701104 다가구 · 701101 고가주택',
      watch: ['임대물건별 월세 수입과 보증금을 구분합니다.', '부부합산 비소형주택 3채 이상 & 보증금 합계 3억원 초과이면 간주임대료를 검토합니다.',
        '월세·보증금은 입금일이 아니라 임대기간 귀속 기준으로 정리합니다.']
    },
    realestate_sale: {
      key: 'realestate_sale', label: '주택신축판매업·부동산매매업',
      form: '주택신축판매업자·부동산매매업자 수입금액 검토표',
      formNote: '주택(국민주택규모 이하) 신축판매업자·부동산매매업자는 검토표 제출 대상입니다.',
      underReportPenalty: false, cashReceiptMandatory: false, bookkeeping: 'simple',
      businessAccountThreshold: 300000000, sincereThreshold: 1500000000,
      codeHints: '업종코드는 사업자등록증에서 확인',
      watch: ['분양대금·매매대금의 귀속연도와 면세 여부를 확인합니다.', '간편장부대상자의 사업용 자산 처분은 수입금액 제외 칸으로 분리합니다.']
    },
    lending: {
      key: 'lending', label: '대부업',
      form: '대부업자 수입금액 검토표 (별지 제19호의3서식)',
      formNote: '대부업자는 수입금액 검토표 제출 대상입니다.',
      underReportPenalty: false, cashReceiptMandatory: false, bookkeeping: 'simple',
      businessAccountThreshold: 300000000, sincereThreshold: 500000000,
      codeHints: '업종코드는 사업자등록증에서 확인',
      watch: ['이자수입·수수료수입·연체이자를 구분하고 계약서·통장과 대조합니다.']
    },
    entertainment: {
      key: 'entertainment', label: '연예인 (가수·모델·배우 등)',
      form: '연예인 수입금액 검토표 (별지 제19호의6서식)',
      formNote: '연예인 수입금액 검토표 제출 대상입니다.',
      underReportPenalty: false, cashReceiptMandatory: false, bookkeeping: 'simple',
      businessAccountThreshold: 75000000, sincereThreshold: 500000000,
      codeHints: '업종코드는 사업자등록증에서 확인',
      watch: ['출연료·광고료·초상권 사용료 등 수입원별로 적습니다. 원천징수영수증과 대조합니다.']
    },
    agri: {
      key: 'agri', label: '농·축·수산물 도소매',
      form: '수입금액 검토표 별도 부표 없음',
      formNote: '법정도매시장 중도매인 등은 계산서 발급·합계표 의무를 별도로 확인합니다.',
      underReportPenalty: false, cashReceiptMandatory: false, bookkeeping: 'simple',
      businessAccountThreshold: 300000000, sincereThreshold: 1500000000,
      codeHints: '업종코드는 사업자등록증에서 확인',
      watch: ['가공 여부에 따라 과세·면세가 갈립니다(가공되지 않은 농·축·수산물은 면세).', '매입 증빙(경매 확인서·계산서)을 정리합니다.']
    },
    creator: {
      key: 'creator', label: '1인미디어콘텐츠창작자 (유튜버 등)',
      form: '1인미디어콘텐츠창작자 수입금액 검토표 (2026년 귀속 신설 · 소득세 사무처리규정 개정)',
      formNote: '2025-11 국세청 소득세 사무처리규정 개정안 행정예고로 2026년부터 검토표 제출 대상에 포함되었습니다.',
      underReportPenalty: false, cashReceiptMandatory: false, bookkeeping: 'simple',
      businessAccountThreshold: 75000000, sincereThreshold: 500000000,
      codeHints: '1인미디어콘텐츠창작자(면세) 업종코드 예: 940306',
      watch: ['채널 URL·플랫폼, 원화·외화 수입금액, 후원금·기타매출 건수와 금액, 경비 사용액을 적습니다.', '플랫폼 정산서(애드센스·수퍼챗 등)와 국내 원천징수 내역을 대조합니다.']
    },
    personal_service: {
      key: 'personal_service', label: '인적용역 (캐디·대리운전·퀵서비스 배달원 등)',
      form: '수입금액 검토표 별도 부표 없음',
      formNote: '인적용역 사업장현황신고 대상 여부는 국세청 안내를 확인합니다.',
      underReportPenalty: false, cashReceiptMandatory: false, bookkeeping: 'simple',
      businessAccountThreshold: 75000000, sincereThreshold: 500000000,
      codeHints: '업종코드는 사업자등록증에서 확인',
      watch: ['플랫폼 정산서·원천징수영수증과 수입금액을 대조합니다.', '2026년 귀속 신고분부터 유튜버 등 1인미디어콘텐츠창작자도 수입금액 검토표를 제출합니다(2025-11 행정예고).']
    },
    other: {
      key: 'other', label: '기타 면세사업',
      form: '수입금액 검토표 별도 부표 없음',
      formNote: '국세청장이 업종 특성·세원관리상 필요하다고 정한 사업장은 수입금액 명세서·관련 자료를 첨부합니다(소득세법 시행령 §141①).',
      underReportPenalty: false, cashReceiptMandatory: false, bookkeeping: 'simple',
      businessAccountThreshold: 75000000, sincereThreshold: 500000000,
      codeHints: '업종코드는 사업자등록증에서 확인',
      watch: ['부가가치세가 면제되는 재화·용역인지 사업자등록증의 과세 유형을 먼저 확인합니다.']
    }
  };

  /* 대조 대상 5개 범주 */
  var CATEGORY_META = [
    { key: 'card', label: '신용카드 매출', short: '카드', extKey: 'card',
      desc: '홈택스 「신용카드/판매(결제)대행 매출자료 조회」의 승인일 기준 합계' },
    { key: 'cash', label: '현금영수증 매출', short: '현금영수증', extKey: 'cash',
      desc: '홈택스 「현금영수증 매출내역 조회」 — 자진발급분 포함' },
    { key: 'invoice', label: '계산서 발급 매출 (전자계산서)', short: '계산서', extKey: 'salesInvoice',
      desc: '홈택스 「전자(세금)계산서 합계표 조회 — 전자계산서 매출」' },
    { key: 'purchase_invoice', label: '매입 계산서 (전자계산서)', short: '매입 계산서', extKey: 'purchaseInvoice',
      desc: '홈택스 전자계산서 매입 합계 — 적격증빙 수취금액 ③ 매입 계산서 전자' },
    { key: 'purchase_taxinvoice', label: '매입 세금계산서 (전자세금계산서)', short: '매입 세금계산서', extKey: 'purchaseTaxInvoice',
      desc: '홈택스 전자세금계산서 매입 합계 — 적격증빙 수취금액 ③ 매입 세금계산서 전자' }
  ];

  /* 원인 태그 */
  var TAG_META = {
    matched: { label: '일치', level: 'ok', action: '' },
    self_match: { label: '자진발급 일치', level: 'ok', action: '홈택스 현금영수증 매출에 포함된 자진발급분입니다. 장부 기타매출에 다시 넣지 않았는지 확인하세요.' },
    date_shift: { label: '승인·입금 시차', level: 'warn', action: '날짜 차이가 과세기간 안인지 확인하고, 승인일(거래일) 기준으로 장부 날짜를 맞춥니다.' },
    carryover: { label: '연말 카드 매출 이월', level: 'warn', action: '12월 31일 승인분은 2026년 매출입니다. 1월 입금일로 장부에 잡혔다면 12월 31일 귀속으로 수정하세요.' },
    amount_diff: { label: '금액 불일치', level: 'bad', action: '승인금액·부분취소·수수료 차이를 확인하고 차액을 장부 또는 신고서에 반영합니다.' },
    ledger_missing: { label: '장부 누락 의심', level: 'bad', action: '홈택스 자료에 있는데 장부에 없습니다. 매출 누락인지 확인해 장부에 반영하세요.' },
    hometax_missing: { label: '홈택스 자료 누락 의심', level: 'warn', action: '장부에만 있는 거래입니다. 승인취소·기간 외·증빙 유형 혼입인지 확인합니다.' },
    paper_invoice: { label: '종이계산서(전자 외)', level: 'warn', action: '전자계산서로 전송되지 않은 종이 계산서입니다. 매출처별·매입처별 계산서합계표로 2월 10일까지 제출해야 합니다.' },
    taxable_mix: { label: '과세·면세 겸영 혼입', level: 'bad', action: '과세 매출은 면세 사업장현황신고 수입금액에서 제외하고 부가가치세 신고에 반영합니다.' },
    cash_dup: { label: '현금영수증 자진발급분 중복', level: 'bad', action: '홈택스 현금영수증 매출(자진발급 포함)에 이미 들어 있는 금액을 기타매출에 또 넣으면 이중 계상입니다. 기타매출에서 빼세요.' },
    invoice_dup: { label: '계산서·카드 중복 계상', level: 'warn', action: '계산서 발행분과 신용카드·현금영수증 매출이 겹치면 계산서발행금액에만 적습니다(별지 제19호서식 작성방법 3).' },
    excluded: { label: '수입금액 제외', level: 'info', action: '간편장부대상자의 자산 매각 등 수입금액 제외 대상은 수입금액 제외 칸에 적습니다.' },
    out_of_period: { label: '과세기간 외', level: 'info', action: '2026년 귀속이 아니면 이번 신고에서 제외합니다.' }
  };

  /* 데이터셋 종류 */
  var DATASET_TYPES = [
    { key: 'ledger', label: '자체 매출·매입 장부 (통합)', short: '자체 장부' },
    { key: 'ledger_sales', label: '자체 매출장 (매출만)', short: '매출장' },
    { key: 'ledger_purchase', label: '자체 매입장 (매입만)', short: '매입장' },
    { key: 'hometax_card', label: '홈택스 · 신용카드 매출 자료', short: '홈택스 카드 매출' },
    { key: 'hometax_cash', label: '홈택스 · 현금영수증 매출 자료', short: '홈택스 현금영수증' },
    { key: 'hometax_sales_invoice', label: '홈택스 · 전자계산서 매출', short: '홈택스 계산서 매출' },
    { key: 'hometax_purchase_invoice', label: '홈택스 · 전자계산서 매입', short: '홈택스 계산서 매입' },
    { key: 'hometax_purchase_taxinvoice', label: '홈택스 · 전자세금계산서 매입', short: '홈택스 세금계산서 매입' }
  ];

  /* ────────────────────────────── 헤더 별칭 ────────────────────────────── */
  var ALIASES = {
    date: ['거래일자', '거래일', '승인일자', '승인일', '매출일자', '매출일', '작성일자', '작성일', '발급일자', '발급일',
      '사용일자', '사용일', '이용일자', '입금일자', '입금일', '일자', '날짜', '거래일시', '매입일자', '매입일'],
    amount: ['승인금액', '매출금액', '매출액', '공급가액', '거래금액', '결제금액', '사용금액', '합계금액', '합계', '금액', '매입금액', '매입액', '금액원'],
    partner: ['공급받는자상호', '공급받는자명', '공급받는자', '공급자상호', '공급자명', '공급자', '매입처명', '매입처', '매출처명', '매출처', '거래처명', '거래처', '가맹점명', '가맹점', '상호명', '상호', '사업자명'],
    bizNo: ['공급받는자등록번호', '공급자등록번호', '사업자등록번호', '사업자번호', '사업자등록번호사업자', '등록번호'],
    note: ['비고', '적요', '메모', '내용', '품목', '품명', '품목명'],
    kind: ['매출구분', '거래구분', '구분', '수입지출구분'],
    method: ['결제수단', '결제방법', '결제구분', '증빙종류', '증빙', '수단'],
    taxStatus: ['과세구분', '과세여부', '면세구분'],
    excluded: ['수입금액제외', '제외여부', '제외'],
    invoiceKind: ['계산서구분', '계산서유형', '발급구분', '전자구분', '발급방법'],
    cashKind: ['발급유형', '현금영수증구분', '영수증구분', '발급종류'],
    card: ['카드사', '카드종류', '카드'],
    approvalNo: ['승인번호', '거래번호', '영수증번호', '관리번호'],
    invoiceNo: ['계산서번호', '세금계산서번호', '발급번호', '전자문서번호'],
    tax: ['세액', '부가세', '부가가치세']
  };
  var SENSITIVE_HEADERS = ['주민등록번호', '주민번호', '주민', '생년월일', '성명', '대표자', '대표자명', '이름', '연락처', '전화번호', '휴대폰', '휴대전화', '이메일', '주소'];

  function normText(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function normHeader(s) { return normText(s).toLowerCase().replace(/[\s_\-.,()\[\]{}\/·:：]/g, ''); }
  function isBlank(v) { return v == null || String(v).trim() === ''; }

  /* ────────────────────────────── 금액·날짜 파서 ────────────────────────────── */
  function parseWon(v) {
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) ? Math.round(v) : null;
    var s = normText(v);
    if (!s) return null;
    if (/^(n\/?a|na|none|nil|-|—|–|\.|없음|해당없음)$/i.test(s)) return null;
    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/[₩$,\s%]/g, '').replace(/원/g, '').replace(/KRW/gi, '');
    if (s.charAt(0) === '△' || s.charAt(0) === '▲') { neg = !neg; s = s.slice(1); }
    if (s.charAt(0) === '-') { neg = !neg; s = s.slice(1); }
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    var n = Math.round(parseFloat(s));
    if (!isFinite(n)) return null;
    return neg ? -n : n;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function toIsoDate(v) {
    if (v == null || v === '') return '';
    if (v instanceof Date && !isNaN(v)) return v.getUTCFullYear() + '-' + pad2(v.getUTCMonth() + 1) + '-' + pad2(v.getUTCDate());
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      var ms = Math.round((v - 25569) * 86400 * 1000);
      var d = new Date(ms);
      return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
    }
    var s = String(v).trim();
    var m = /^(\d{4})[-/.년](\d{1,2})[-/.월](\d{1,2})/.exec(s);
    if (m) {
      var mm = +m[2], dd = +m[3];
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) return m[1] + '-' + pad2(mm) + '-' + pad2(dd);
    }
    m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/.exec(s);
    if (m) {
      var y = +m[3]; if (y < 100) y += (y > 70 ? 1900 : 2000);
      var a = +m[1], b = +m[2];
      var mon = a, day = b; if (a > 12) { mon = b; day = a; }
      if (mon >= 1 && mon <= 12) return y + '-' + pad2(mon) + '-' + pad2(day);
    }
    m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    m = /^(\d{8})$/.exec(s);
    if (m) return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
    return '';
  }

  function daysBetween(a, b) {
    if (!a || !b) return 9999;
    var ta = Date.parse(a + 'T00:00:00Z'), tb = Date.parse(b + 'T00:00:00Z');
    if (isNaN(ta) || isNaN(tb)) return 9999;
    return Math.round((tb - ta) / 86400000);
  }

  function addMonths(iso, months) {
    if (!iso) return '';
    var y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10);
    var nm = m - 1 + months, ny = y + Math.floor(nm / 12); nm = ((nm % 12) + 12) % 12;
    var last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
    return ny + '-' + pad2(nm + 1) + '-' + pad2(Math.min(d, last));
  }

  /* ────────────────────────────── 값 정규화 ────────────────────────────── */
  function normKind(s) {
    var t = normText(s).toLowerCase();
    if (!t) return '';
    if (/매입|지출|구매|매수|buy|purchase|out/.test(t)) return 'purchase';
    if (/매출|수입|판매|sale|in(come)?$/.test(t)) return 'sale';
    return '';
  }
  function normMethod(s) {
    var t = normText(s).toLowerCase().replace(/\s/g, '');
    if (!t) return '';
    if (/세금계산서|taxinvoice/.test(t)) return 'tax_invoice';
    if (/매입자발행/.test(t)) return 'buyer_invoice';
    if (/계산서|invoice/.test(t)) return 'invoice';
    if (/현금영수증|cashreceipt|현영/.test(t)) return 'cash_receipt';
    if (/카드|신용|체크|card/.test(t)) return 'card';
    if (/계좌|이체|transfer|bank|송금/.test(t)) return 'transfer';
    if (/현금|cash/.test(t)) return 'cash';
    return 'other';
  }
  function isTaxable(s) {
    var t = normText(s);
    return /과세/.test(t) && !/면세/.test(t) && !/과세아님|비과세/.test(t);
  }
  function isTruthyFlag(s) {
    var t = normText(s).toLowerCase();
    if (!t) return false;
    return !/^(n|no|0|false|아니|아니오|아니요|해당없음|-|—|x)$/.test(t);
  }
  function normInvoiceKind(s) {
    var t = normText(s).toLowerCase().replace(/\s/g, '');
    if (!t) return '';
    if (/매입자발행|buyer/.test(t)) return 'buyer_issued';
    if (/전자외|종이|paper|manual|수기/.test(t)) return 'paper';
    if (/전자|electronic|e-?invoice/.test(t)) return 'electronic';
    return '';
  }
  function normCashKind(s) {
    var t = normText(s).toLowerCase().replace(/\s/g, '');
    if (/자진|self|무기명|지정번호/.test(t)) return 'self';
    return 'consumer';
  }
  function maskRRN(s) {
    return String(s == null ? '' : s).replace(/\b(\d{6})[-\s]?\d{7}\b/g, function (m, a) { return a + '-*******'; });
  }
  function normPartner(s) {
    var t = normText(s).toLowerCase();
    t = t.replace(/주식회사|㈜|\(주\)|유한회사|유한책임회사|\(유\)/g, '');
    return t.replace(/\s+/g, '').replace(/[()\[\]·.,]/g, '');
  }

  /* ────────────────────────────── 표 정리 (파서) ────────────────────────────── */
  function findHeaderRow(rows) {
    var best = 0, bestScore = -1;
    var allAliases = [];
    Object.keys(ALIASES).forEach(function (k) { ALIASES[k].forEach(function (a) { allAliases.push(normHeader(a)); }); });
    for (var i = 0; i < Math.min(rows.length, 15); i++) {
      var r = rows[i] || [], nonEmpty = 0, hits = 0;
      for (var j = 0; j < r.length; j++) {
        var h = normHeader(r[j]);
        if (!h) continue;
        nonEmpty++;
        for (var k = 0; k < allAliases.length; k++) {
          if (h === allAliases[k] || (allAliases[k].length >= 2 && h.indexOf(allAliases[k]) >= 0)) { hits++; break; }
        }
      }
      var score = hits * 10 + nonEmpty;
      if (nonEmpty >= 2 && score > bestScore) { bestScore = score; best = i; }
    }
    return best;
  }

  function isTotalRow(row) {
    for (var i = 0; i < Math.min(row.length, 2); i++) {
      var s = normText(row[i]).toLowerCase().replace(/\s/g, '');
      if (/^(grand)?total$|^total|^합계$|^총계$|^소계$|^총합계$|^합계금액$|^계$/.test(s)) return true;
      if (/^(합계|총계|소계|총합계)/.test(s) && s.length <= 14) return true;
    }
    return false;
  }

  /**
   * rows(배열의 배열)를 받아 헤더·데이터 행으로 정리한다.
   * 주민등록번호·생년월일·성명 등 민감 열은 즉시 버리고, 셀 안에 섞인 주민번호는 마스킹한다.
   */
  function prepareTable(rawRows) {
    var rows = (rawRows || []).filter(function (r) { return r && r.length; }).map(function (r) { return r.map(function (c) { return c; }); });
    var notes = [];
    if (!rows.length) return { headers: [], rows: [], headerRowIndex: 0, notes: ['빈 파일입니다.'], droppedSensitive: [], maskedCells: 0 };
    var hIdx = findHeaderRow(rows);
    var headerRaw = (rows[hIdx] || []).map(function (h) { return normText(h) || ''; });
    var names = [], seen = {};
    headerRaw.forEach(function (h, i) {
      var name = h || ('열 ' + (i + 1));
      if (seen[name] != null) { seen[name]++; name = name + ' (' + seen[name] + ')'; } else seen[name] = 1;
      names.push(name);
    });
    var drop = {}, droppedSensitive = [];
    names.forEach(function (h, i) {
      var nh = normHeader(h);
      for (var s = 0; s < SENSITIVE_HEADERS.length; s++) {
        if (nh === normHeader(SENSITIVE_HEADERS[s])) { drop[i] = true; droppedSensitive.push(h); break; }
      }
    });
    // keep columns
    var keep = [];
    for (var c = 0; c < names.length; c++) if (!drop[c]) keep.push(c);
    var outRows = [], skippedTotals = 0, skippedBlank = 0, skippedRepeat = 0, ragged = 0, maskedCells = 0;
    for (var i = hIdx + 1; i < rows.length; i++) {
      var r = rows[i] || [];
      var nonEmpty = 0;
      for (var j = 0; j < r.length; j++) if (!isBlank(r[j])) nonEmpty++;
      if (nonEmpty === 0) { skippedBlank++; continue; }
      if (isTotalRow(r)) { skippedTotals++; continue; }
      var same = 0, cmp = Math.min(names.length, r.length);
      for (var k = 0; k < cmp; k++) if (normHeader(r[k]) && normHeader(r[k]) === normHeader(names[k])) same++;
      if (same >= Math.max(3, Math.floor(names.length * 0.6))) { skippedRepeat++; continue; }
      if (r.length !== names.length) ragged++;
      var out = [];
      for (var q = 0; q < keep.length; q++) {
        var v = r[keep[q]];
        if (v == null) v = '';
        if (typeof v === 'string') {
          var mv = maskRRN(v);
          if (mv !== v) { maskedCells++; v = mv; }
        }
        out.push(v);
      }
      outRows.push(out);
    }
    if (skippedTotals) notes.push('합계·총계 행 ' + skippedTotals + '개를 건너뛰었습니다.');
    if (skippedRepeat) notes.push('반복된 머리글 행 ' + skippedRepeat + '개를 건너뛰었습니다.');
    if (skippedBlank) notes.push('빈 행 ' + skippedBlank + '개를 건너뛰었습니다.');
    if (ragged) notes.push('열 수가 다른 행 ' + ragged + '개는 빈 칸으로 맞췄습니다.');
    if (droppedSensitive.length) notes.push('민감 열(' + droppedSensitive.join(', ') + ')은 읽는 즉시 버렸습니다.');
    if (maskedCells) notes.push('셀 안에 섞인 주민등록번호 ' + maskedCells + '건은 마스킹했습니다.');
    return {
      headers: keep.map(function (c) { return names[c]; }),
      rows: outRows, headerRowIndex: hIdx, notes: notes,
      droppedSensitive: droppedSensitive, maskedCells: maskedCells
    };
  }

  function detectType(headers, fileName) {
    var hs = (headers || []).map(normHeader).join('|');
    var fn = String(fileName || '').toLowerCase();
    // 자체 장부 신호(결제수단·적요·구분)를 먼저 본다 — 장부에도 계산서구분·발급유형 같은 열이 있기 때문
    if (/결제수단|결제방법|증빙종류|적요/.test(hs) || /장부|매출장|매입장|원장|일계표|ledger/.test(fn)) return /매입/.test(fn) && !/매출/.test(fn) ? 'ledger_purchase' : (/매출/.test(fn) && !/매입/.test(fn) ? 'ledger_sales' : 'ledger');
    if (/현금영수증|발급유형/.test(hs) || /현금영수증|현영/.test(fn)) return 'hometax_cash';
    if (/가맹점|카드사|승인번호|카드매출|카드내역/.test(hs) || /카드/.test(fn)) return 'hometax_card';
    if (/세금계산서/.test(hs) || /세금계산서/.test(fn)) {
      if (/매입|공급자|매입처/.test(hs) || /매입/.test(fn)) return 'hometax_purchase_taxinvoice';
    }
    if (/전자계산서|계산서번호|계산서발급/.test(hs) || /계산서/.test(fn)) {
      if (/공급자|매입|매입처/.test(hs) || /매입/.test(fn)) return 'hometax_purchase_invoice';
      if (/공급받는자|매출|매출처/.test(hs) || /매출/.test(fn)) return 'hometax_sales_invoice';
    }
    if (/결제수단|증빙|적요|구분/.test(hs) || /장부|매출장|매입장|원장|일계표/.test(fn)) return 'ledger';
    return '';
  }

  function autoMap(headers, type, opts) {
    opts = opts || {};
    var nh = headers.map(normHeader);
    var mapping = {};
    function pick(field, order) {
      var aliases = order || ALIASES[field] || [];
      var i, a, j;
      for (i = 0; i < aliases.length; i++) {          // exact
        a = normHeader(aliases[i]);
        for (j = 0; j < nh.length; j++) {
          if (mapping.__used && mapping.__used[j]) continue;
          if (nh[j] === a) { mapping[field] = j; (mapping.__used = mapping.__used || {})[j] = true; return j; }
        }
      }
      for (i = 0; i < aliases.length; i++) {          // contains
        a = normHeader(aliases[i]);
        if (a.length < 2) continue;
        for (j = 0; j < nh.length; j++) {
          if (mapping.__used && mapping.__used[j]) continue;
          if (nh[j].indexOf(a) >= 0) { mapping[field] = j; (mapping.__used = mapping.__used || {})[j] = true; return j; }
        }
      }
      return -1;
    }
    var isExt = /^hometax_/.test(type || '');
    var amtOrder = isExt ? ['공급가액', '승인금액', '매출금액', '금액', '합계', '거래금액', '사용금액'] : ALIASES.amount;
    pick('date');
    pick('amount', amtOrder);
    pick('partner');
    pick('bizNo');
    pick('note');
    if (type === 'ledger' || type === 'ledger_sales' || type === 'ledger_purchase') {
      pick('kind'); pick('method'); pick('taxStatus'); pick('excluded'); pick('invoiceKind'); pick('cashKind');
    }
    if (type === 'hometax_card') { pick('card'); pick('approvalNo'); }
    if (type === 'hometax_cash') { pick('cashKind'); pick('approvalNo'); }
    if (type === 'hometax_sales_invoice' || type === 'hometax_purchase_invoice') { pick('invoiceNo'); pick('tax'); }
    if (type === 'hometax_purchase_taxinvoice') { pick('invoiceNo'); pick('tax'); }
    delete mapping.__used;
    return mapping;
  }

  /* 표 → 레코드. type: ledger | ledger_sales | ledger_purchase | hometax_* */
  function recordsFromTable(table, type, mapping, opts) {
    opts = opts || {};
    var m = mapping || autoMap(table.headers, type, opts);
    var out = { records: [], notes: [], total: 0, skipped: 0, mapped: m };
    var rows = table.rows || [];
    var isLedger = type === 'ledger' || type === 'ledger_sales' || type === 'ledger_purchase';
    function cell(r, f) { var i = m[f]; return (i != null && i >= 0 && i < r.length) ? r[i] : ''; }
    for (var k = 0; k < rows.length; k++) {
      var r = rows[k];
      var amount = parseWon(cell(r, 'amount'));
      if (amount == null) { out.skipped++; continue; }
      var date = toIsoDate(cell(r, 'date'));
      var partner = normText(cell(r, 'partner'));
      var memo = normText(cell(r, 'note'));
      var rec = {
        date: date, amount: amount, partner: partner, memo: memo,
        bizNo: normText(cell(r, 'bizNo'))
      };
      if (isLedger) {
        var knd = normKind(cell(r, 'kind'));
        if (type === 'ledger_purchase') rec.kind = 'purchase';
        else if (type === 'ledger_sales') rec.kind = 'sale';
        else rec.kind = knd || 'sale';
        var mth = normMethod(cell(r, 'method'));
        if (!mth) {
          var clue = (memo + ' ' + partner).toLowerCase();
          if (/세금계산서/.test(clue)) mth = 'tax_invoice';
          else if (/계산서/.test(clue)) mth = 'invoice';
          else if (/현금영수증/.test(clue)) mth = 'cash_receipt';
          else if (/카드/.test(clue)) mth = 'card';
          else if (/이체|입금|송금/.test(clue)) mth = 'transfer';
          else if (/현금/.test(clue)) mth = 'cash';
          else mth = 'other';
        }
        rec.method = mth;
        rec.taxStatus = isTaxable(cell(r, 'taxStatus')) ? 'taxable' : 'exempt';
        rec.excluded = isTruthyFlag(cell(r, 'excluded'));
        rec.invoiceKind = normInvoiceKind(cell(r, 'invoiceKind'));
        rec.cashKind = normCashKind(cell(r, 'cashKind'));
        if (rec.cashKind !== 'self' && /자진발급/.test(memo)) rec.cashKind = 'self';
      } else {
        if (type === 'hometax_cash') rec.cashKind = normCashKind(cell(r, 'cashKind'));
        if (type === 'hometax_card') rec.card = normText(cell(r, 'card'));
        rec.approvalNo = normText(cell(r, 'approvalNo'));
        rec.invoiceNo = normText(cell(r, 'invoiceNo'));
        var tax = parseWon(cell(r, 'tax'));
        if (tax != null) rec.tax = tax;
        rec.invoiceKind = 'electronic';
      }
      out.records.push(rec);
    }
    out.total = out.records.reduce(function (s, x) { return s + x.amount; }, 0);
    return out;
  }

  /* CSV/TSV 텍스트 → 표 (census-parser 의 parseDelimited 재사용) */
  function tableFromText(text, opts) {
    var LC = (typeof globalThis !== 'undefined' && globalThis.LoodaCensus) || null;
    var parsed;
    if (LC && LC.parseDelimited) parsed = LC.parseDelimited(text);
    else parsed = { rows: simpleDelimited(text) };
    return prepareTable(parsed.rows);
  }
  function simpleDelimited(text) {
    text = String(text == null ? '' : text);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var rows = [], row = [], cell = '', inQ = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (inQ) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
        else cell += c;
      } else if (c === '"' && cell === '') inQ = true;
      else if (c === ',' || c === '\t') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = ''; rows.push(row); row = [];
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  /* ────────────────────────────── 대조 매칭 ────────────────────────────── */
  function matchPair(ledgerRows, extRows, opts) {
    opts = opts || {};
    var year = String(opts.year || YEAR);
    var nextYear = String(Number(year) + 1);
    var L = ledgerRows.map(function (r, i) { return { r: r, i: i, used: false, outOfYear: !(r.date && r.date.slice(0, 4) === year) }; });
    var E = extRows.map(function (r, i) { return { r: r, i: i, used: false }; });
    var pairs = [];

    function inYear(d) { return !!d && d.slice(0, 4) === year; }

    // 0) exact: same date + same amount
    L.forEach(function (l) {
      if (l.used) return;
      for (var e = 0; e < E.length; e++) {
        if (E[e].used) continue;
        if (l.r.amount === E[e].r.amount && l.r.date === E[e].r.date) {
          l.used = E[e].used = true;
          pairs.push({ kind: 'matched', l: l.r, e: E[e].r, dateDiff: 0, diff: 0 });
          return;
        }
      }
    });
    // 1) same amount, date within 31 days (cross-year → carryover)
    L.forEach(function (l) {
      if (l.used) return;
      var best = -1, bestDiff = 32;
      for (var e = 0; e < E.length; e++) {
        if (E[e].used) continue;
        if (l.r.amount !== E[e].r.amount) continue;
        var d = Math.abs(daysBetween(l.r.date, E[e].r.date));
        if (d <= 31 && d < bestDiff) { best = e; bestDiff = d; }
      }
      if (best >= 0) {
        E[best].used = true; l.used = true;
        var crossYear = l.r.date.slice(0, 4) !== E[best].r.date.slice(0, 4) || l.outOfYear;
        pairs.push({ kind: crossYear ? 'carryover' : 'date_shift', l: l.r, e: E[best].r, dateDiff: daysBetween(E[best].r.date, l.r.date), diff: 0 });
      }
    });
    // 2) same partner (or same date within 3 days when both are totals without a partner) but amount differs
    L.forEach(function (l) {
      if (l.used) return;
      var best = -1, bestScore = 1e9;
      for (var e = 0; e < E.length; e++) {
        if (E[e].used) continue;
        var d = Math.abs(daysBetween(l.r.date, E[e].r.date));
        var samePartner = l.r.partner && E[e].r.partner && normPartner(l.r.partner) === normPartner(E[e].r.partner);
        var noPartnerNear = (!l.r.partner || !E[e].r.partner) && d <= 3;
        if ((samePartner && d <= 31) || noPartnerNear) {
          var score = d;
          if (score < bestScore) { bestScore = score; best = e; }
        }
      }
      if (best >= 0) {
        E[best].used = true; l.used = true;
        pairs.push({ kind: 'amount_diff', l: l.r, e: E[best].r, dateDiff: daysBetween(E[best].r.date, l.r.date), diff: l.r.amount - E[best].r.amount });
      }
    });
    var lOnly = L.filter(function (x) { return !x.used; }).map(function (x) { return x.r; });
    var eOnly = E.filter(function (x) { return !x.used; }).map(function (x) { return x.r; });
    return { pairs: pairs, lOnly: lOnly, eOnly: eOnly };
  }

  /* ────────────────────────────── 사업장 정보 정규화 ────────────────────────────── */
  function normalizeBusiness(b) {
    b = b || {};
    var industry = INDUSTRIES[b.industry] ? b.industry : 'other';
    var spec = INDUSTRIES[industry];
    var bookkeeping = b.bookkeeping || 'auto';
    if (bookkeeping === 'auto') bookkeeping = (spec.bookkeeping === 'double') ? 'double' : 'simple';
    var prev = Number(b.prevRevenue);
    if (!isFinite(prev) || prev < 0) prev = 0;
    var isNew = !!b.isNew;
    var cashOnly = !!b.cashOnly; // 원천징수 사업소득만 있는 자
    var smallOverride = !!b.smallOverride;
    var smallBusiness = smallOverride || isNew || cashOnly ||
      (bookkeeping === 'simple' && prev < SMALL_BIZ_PREV_REVENUE);
    if (spec.bookkeeping === 'double') smallBusiness = smallOverride || isNew || cashOnly; // 의료업 등은 간편장부대상자에서 제외
    return {
      year: Number(b.year) || YEAR,
      industry: industry, spec: spec,
      uptae: normText(b.uptae) || '', jongmok: normText(b.jongmok) || '', code: normText(b.code) || '',
      isNew: isNew, cashOnly: cashOnly, smallOverride: smallOverride, prevRevenue: prev,
      bookkeeping: bookkeeping, smallBusiness: smallBusiness,
      blended: !!b.blended,
      salesInvoiceSubmitted: b.salesInvoiceSubmitted !== false,
      purchaseInvoiceSubmitted: b.purchaseInvoiceSubmitted !== false,
      purchaseTaxInvoiceSubmitted: b.purchaseTaxInvoiceSubmitted !== false,
      lateWithinMonth: !!b.lateWithinMonth,
      bizAccountUsed: b.bizAccountUsed || 'yes',
      bizAccountUnusedAmount: Math.max(0, Number(b.bizAccountUnusedAmount) || 0),
      cashMissedAmount: Math.max(0, Number(b.cashMissedAmount) || 0),
      carelessness: !!b.carelessness
    };
  }

  /* ────────────────────────────── 핵심 분석 ────────────────────────────── */
  function analyze(input) {
    input = input || {};
    var business = normalizeBusiness(input.business || {});
    var year = business.year;
    var ys = String(year), nys = String(year + 1);
    var data = input.data || {};
    var ledgerIn = data.ledger || [];
    var ext = {
      card: data.card || [],
      cash: data.cash || [],
      salesInvoice: data.salesInvoice || [],
      purchaseInvoice: data.purchaseInvoice || [],
      purchaseTaxInvoice: data.purchaseTaxInvoice || []
    };
    var provided = {
      ledger: ledgerIn.length > 0,
      card: (data.provided && data.provided.card != null) ? data.provided.card : ext.card.length > 0,
      cash: (data.provided && data.provided.cash != null) ? data.provided.cash : ext.cash.length > 0,
      salesInvoice: (data.provided && data.provided.salesInvoice != null) ? data.provided.salesInvoice : ext.salesInvoice.length > 0,
      purchaseInvoice: (data.provided && data.provided.purchaseInvoice != null) ? data.provided.purchaseInvoice : ext.purchaseInvoice.length > 0,
      purchaseTaxInvoice: (data.provided && data.provided.purchaseTaxInvoice != null) ? data.provided.purchaseTaxInvoice : ext.purchaseTaxInvoice.length > 0
    };

    function periodOf(d) {
      if (!d) return 'none';
      if (d >= ys + '-01-01' && d <= ys + '-12-31') return 'in';
      if (d >= nys + '-01-01' && d <= nys + '-01-31') return 'after';
      if (d < ys + '-01-01') return 'before';
      return 'out';
    }

    /* ── 1) 장부 분류 ── */
    var led = { card: [], cash: [], invoice: [], other: [] };
    var outAfter = { card: [], cash: [], invoice: [], other: [] }; // 과세기간 다음 달 후보(연말 이월)
    var pur = { invoice: [], taxInvoice: [], cardCash: [], other: [] };
    var taxableRows = [], excludedRows = [], cashDupRows = [], outOfPeriod = [];
    ledgerIn.forEach(function (r) {
      var per = periodOf(r.date);
      var isSale = r.kind !== 'purchase';
      if (!isSale) {
        if (per !== 'in') return;
        if (r.method === 'tax_invoice') pur.taxInvoice.push(r);
        else if (r.method === 'invoice' || r.method === 'buyer_invoice') pur.invoice.push(r);
        else if (r.method === 'card' || r.method === 'cash_receipt') pur.cardCash.push(r);
        else pur.other.push(r);
        return;
      }
      if (r.taxStatus === 'taxable') { if (per === 'in' || per === 'after') taxableRows.push(r); return; }
      if (r.excluded) { if (per === 'in') excludedRows.push(r); return; }
      var bucket = (r.method === 'card') ? 'card' : (r.method === 'cash_receipt') ? 'cash' : (r.method === 'invoice' || r.method === 'buyer_invoice') ? 'invoice' : 'other';
      if (per === 'in') {
        led[bucket].push(r);
        if (bucket === 'other' && r.cashKind === 'self') cashDupRows.push(r);
      } else if (per === 'after') {
        outAfter[bucket].push(r);
      } else if (per === 'out' || per === 'before') {
        outOfPeriod.push(r);
      }
    });
    var cashSelfLedger = led.cash.filter(function (r) { return r.cashKind === 'self'; });
    var cashConsumerLedger = led.cash.filter(function (r) { return r.cashKind !== 'self'; });

    function sum(arr) { var s = 0; for (var i = 0; i < arr.length; i++) s += arr[i].amount; return s; }
    var cashDupTotal = sum(cashDupRows);
    var otherLedgerDraft = sum(led.other) - cashDupTotal;

    /* ── 2) 범주별 대조 ── */
    var problems = [];
    var categories = [];
    var pid = 0;
    function addProblem(cat, tag, o) {
      o = o || {};
      problems.push({
        id: ++pid, category: cat, tag: tag,
        date: o.date || '', dateExt: o.dateExt || '', partner: o.partner || '',
        ledger: o.ledger == null ? null : o.ledger,
        ext: o.ext == null ? null : o.ext,
        diff: o.diff == null ? null : o.diff,
        memo: o.memo || '', action: (TAG_META[tag] && TAG_META[tag].action) || ''
      });
    }
    function zeroCounts() { return { matched: 0, dateShift: 0, carryover: 0, amountDiff: 0, extOnly: 0, ledgerOnly: 0, selfMatch: 0 }; }
    function pushPairs(catKey, m, opts) {
      opts = opts || {};
      var counts = zeroCounts();
      m.pairs.forEach(function (p) {
        if (p.kind === 'matched') { counts.matched++; return; }
        if (p.kind === 'self') { counts.selfMatch++; return; }
        if (p.kind === 'date_shift') { counts.dateShift++; addProblem(catKey, 'date_shift', { date: p.l.date, dateExt: p.e.date, partner: p.l.partner || p.e.partner, ledger: p.l.amount, ext: p.e.amount, memo: '날짜 차이 ' + p.dateDiff + '일' }); return; }
        if (p.kind === 'carryover') { counts.carryover++; addProblem(catKey, 'carryover', { date: p.l.date, dateExt: p.e.date, partner: p.l.partner || p.e.partner, ledger: p.l.amount, ext: p.e.amount, memo: '장부 ' + p.l.date + ' / 홈택스 ' + p.e.date }); return; }
        if (p.kind === 'amount_diff') { counts.amountDiff++; addProblem(catKey, 'amount_diff', { date: p.l.date, dateExt: p.e.date, partner: p.l.partner || p.e.partner, ledger: p.l.amount, ext: p.e.amount, diff: p.diff, memo: '장부 − 홈택스 = ' + comma(p.diff) + '원' }); return; }
      });
      m.eOnly.forEach(function (e) {
        counts.extOnly++;
        addProblem(catKey, 'ledger_missing', { date: e.date, dateExt: e.date, partner: e.partner, ledger: null, ext: e.amount, memo: e.memo || '' });
      });
      m.lOnly.forEach(function (l) {
        if (l.date && l.date.slice(0, 4) !== ys) { addProblem(catKey, 'out_of_period', { date: l.date, partner: l.partner, ledger: l.amount, memo: '과세기간 외 자료' }); return; }
        counts.ledgerOnly++;
        var isPaper = (catKey === 'invoice' || catKey === 'purchase_invoice' || catKey === 'purchase_taxinvoice') && (l.invoiceKind === 'paper' || l.invoiceKind === '');
        if (isPaper) addProblem(catKey, 'paper_invoice', { date: l.date, partner: l.partner, ledger: l.amount, memo: (catKey === 'invoice' ? '매출' : '매입') + ' 종이계산서' });
        else addProblem(catKey, 'hometax_missing', { date: l.date, partner: l.partner, ledger: l.amount, memo: l.memo || '' });
      });
      return counts;
    }
    function addCategory(meta, ledgerTotal, extTotal, counts, state) {
      var diff = (extTotal == null) ? null : (ledgerTotal - extTotal);
      var status = state ? state : (extTotal == null ? 'info' : (diff === 0 ? 'match' : 'diff'));
      categories.push({ key: meta.key, label: meta.label, short: meta.short, desc: meta.desc,
        ledger: ledgerTotal, ext: extTotal, diff: diff, status: status, counts: counts || zeroCounts() });
    }

    /* 카드 */
    var mCard = provided.card ? matchPair(led.card.concat(outAfter.card), ext.card, { year: year }) : null;
    var cntCard = mCard ? pushPairs('card', mCard) : zeroCounts();
    addCategory(CATEGORY_META[0], sum(led.card), provided.card ? sum(ext.card) : null, cntCard, !provided.card ? 'no_ext' : null);

    /* 현금영수증 (자진발급분은 별도 매칭) */
    var extCashConsumer = ext.cash.filter(function (r) { return r.cashKind !== 'self'; });
    var extCashSelf = ext.cash.filter(function (r) { return r.cashKind === 'self'; });
    var cntCash = zeroCounts();
    if (provided.cash) {
      var mCash = matchPair(cashConsumerLedger.concat(outAfter.cash), extCashConsumer, { year: year });
      cntCash = pushPairs('cash', mCash);
      // 자진발급: 홈택스 자진발급 합계와 장부 현금영수증(자진발급) 행을 합계 기준으로 대사
      var selfExtTotal = sum(extCashSelf), selfLedTotal = sum(cashSelfLedger);
      if (extCashSelf.length || cashSelfLedger.length) {
        if (selfExtTotal === selfLedTotal && selfExtTotal !== 0) {
          cntCash.selfMatch += extCashSelf.length;
        } else {
          if (selfExtTotal > selfLedTotal) addProblem('cash', 'ledger_missing', { date: '', partner: '', ledger: selfLedTotal, ext: selfExtTotal, diff: selfLedTotal - selfExtTotal, memo: '현금영수증 자진발급분(홈택스 합계 기준)' });
          if (selfLedTotal > selfExtTotal) addProblem('cash', 'hometax_missing', { date: '', partner: '', ledger: selfLedTotal, ext: selfExtTotal, diff: selfLedTotal - selfExtTotal, memo: '현금영수증 자진발급분(장부 기준)' });
        }
      }
    }
    if (cashDupRows.length) {
      cashDupRows.forEach(function (r) {
        addProblem('cash', 'cash_dup', { date: r.date, partner: r.partner, ledger: r.amount, memo: '기타매출에 자진발급분이 다시 계상됨 — 홈택스 현금영수증 매출에 이미 포함' });
      });
    }
    addCategory(CATEGORY_META[1], sum(led.cash), provided.cash ? sum(ext.cash) : null, cntCash, !provided.cash ? 'no_ext' : null);

    /* 계산서 매출 */
    var mInv = provided.salesInvoice ? matchPair(led.invoice.concat(outAfter.invoice), ext.salesInvoice, { year: year }) : null;
    var cntInv = mInv ? pushPairs('invoice', mInv) : zeroCounts();
    addCategory(CATEGORY_META[2], sum(led.invoice), provided.salesInvoice ? sum(ext.salesInvoice) : null, cntInv, !provided.salesInvoice ? 'no_ext' : null);

    /* 매입 계산서 */
    var mPurInv = provided.purchaseInvoice ? matchPair(pur.invoice, ext.purchaseInvoice, { year: year }) : null;
    var cntPurInv = mPurInv ? pushPairs('purchase_invoice', mPurInv) : zeroCounts();
    addCategory(CATEGORY_META[3], sum(pur.invoice), provided.purchaseInvoice ? sum(ext.purchaseInvoice) : null, cntPurInv, !provided.purchaseInvoice ? 'no_ext' : null);

    /* 매입 세금계산서 */
    var mPurTax = provided.purchaseTaxInvoice ? matchPair(pur.taxInvoice, ext.purchaseTaxInvoice, { year: year }) : null;
    var cntPurTax = mPurTax ? pushPairs('purchase_taxinvoice', mPurTax) : zeroCounts();
    addCategory(CATEGORY_META[4], sum(pur.taxInvoice), provided.purchaseTaxInvoice ? sum(ext.purchaseTaxInvoice) : null, cntPurTax, !provided.purchaseTaxInvoice ? 'no_ext' : null);

    /* 기타 매출 (장부만) */
    var otherMeta = { key: 'other', label: '기타 매출 (현금·계좌이체 등)', short: '기타 매출', desc: '홈택스 조회 자료가 없는 장부상 기타 매출 — 현금영수증 자진발급분 중복분은 제외' };
    categories.push({ key: 'other', label: otherMeta.label, short: otherMeta.short, desc: otherMeta.desc,
      ledger: otherLedgerDraft, ext: null, diff: null, status: 'info', counts: zeroCounts() });
    var pcMeta = { key: 'purchase_cardcash', label: '매입 신용카드·현금영수증 등', short: '매입 카드·현금영수증', desc: '적격증명 수취금액 ③의 신용카드·현금영수증 매입금액 — 장부 기준' };
    categories.push({ key: 'purchase_cardcash', label: pcMeta.label, short: pcMeta.short, desc: pcMeta.desc,
      ledger: sum(pur.cardCash), ext: null, diff: null, status: 'info', counts: zeroCounts() });

    /* 기타 원인 태그 */
    taxableRows.forEach(function (r) {
      addProblem('other', 'taxable_mix', { date: r.date, partner: r.partner, ledger: r.amount, memo: '과세 매출 — 면세 신고 수입금액에서 제외' });
    });
    excludedRows.forEach(function (r) {
      addProblem('other', 'excluded', { date: r.date, partner: r.partner, ledger: r.amount, memo: '수입금액 제외' });
    });
    outOfPeriod.forEach(function (r) {
      addProblem('other', 'out_of_period', { date: r.date, partner: r.partner, ledger: r.amount, memo: '과세기간 외' });
    });
    // 계산서·카드 중복 계상 (같은 거래처·금액이 계산서와 카드 장부에 모두 있는 경우)
    var ledgerInvRows = led.invoice;
    var ledgerCardRows = led.card.concat(led.cash);
    var invoiceDupCount = 0;
    ledgerInvRows.forEach(function (iv) {
      var hit = ledgerCardRows.find(function (c) { return c.amount === iv.amount && c.partner && iv.partner && normPartner(c.partner) === normPartner(iv.partner) && Math.abs(daysBetween(c.date, iv.date)) <= 31; });
      if (hit) { invoiceDupCount++; addProblem('invoice', 'invoice_dup', { date: iv.date, partner: iv.partner, ledger: iv.amount, ext: hit.amount, memo: '같은 거래처·금액이 ' + (hit.method === 'card' ? '카드' : '현금영수증') + ' 매출에도 있음' }); }
    });

    /* ── 3) 합계 ── */
    var reconLedgerTotal = sum(led.card) + sum(led.cash) + sum(led.invoice);
    var ledgerSalesTotal = reconLedgerTotal + otherLedgerDraft;
    var extSalesTotal = (provided.card ? sum(ext.card) : 0) + (provided.cash ? sum(ext.cash) : 0) + (provided.salesInvoice ? sum(ext.salesInvoice) : 0);

    /* ── 4) 신고서 초안 (별지 제19호서식) ── */
    function matchesFor(list) { return list; }
    // 매칭 결과에서 장부 단독(전자 외·종이 등)분 찾기
    function ledgerOnlyRows(m) { return m ? m.lOnly.filter(function (r) { return r.date && r.date.slice(0, 4) === ys; }) : []; }
    var invLOnly = ledgerOnlyRows(mInv);
    var purInvLOnly = ledgerOnlyRows(mPurInv);
    var purTaxLOnly = ledgerOnlyRows(mPurTax);

    function groupInvoices(rows, opts) {
      opts = opts || {};
      var map = {}, out = [];
      rows.forEach(function (r) {
        var p = normText(r.partner) || '(거래처 없음)';
        var key = p + '|' + (r.invoiceKind || '') + '|' + (r.bizNo || '');
        if (!map[key]) { map[key] = { partner: p, bizNo: r.bizNo || '', invoiceKind: r.invoiceKind || '', count: 0, amount: 0, tax: 0 }; out.push(map[key]); }
        map[key].count++; map[key].amount += r.amount; map[key].tax += (r.tax || 0);
      });
      out.sort(function (a, b) { return b.amount - a.amount; });
      return out;
    }
    var extInvRows = (ext.salesInvoice || []).map(function (r) { return Object.assign({}, r, { invoiceKind: 'electronic' }); });
    var extPurInvRows = (ext.purchaseInvoice || []).map(function (r) { return Object.assign({}, r, { invoiceKind: 'electronic' }); });
    var extPurTaxRows = (ext.purchaseTaxInvoice || []).map(function (r) { return Object.assign({}, r, { invoiceKind: 'electronic' }); });
    var salesScheduleHometax = groupInvoices(extInvRows.concat(invLOnly));
    var salesScheduleLedger = groupInvoices(led.invoice.concat(outAfter.invoice.length ? [] : []));
    var purScheduleHometax = groupInvoices(extPurInvRows.concat(purInvLOnly));
    var purScheduleLedger = groupInvoices(pur.invoice);
    var taxScheduleHometax = groupInvoices(extPurTaxRows.concat(purTaxLOnly));
    var taxScheduleLedger = groupInvoices(pur.taxInvoice);

    // 홈택스 우선 초안
    var hInvPaper = invLOnly.filter(function (r) { return r.invoiceKind !== 'buyer_issued'; });
    var hBuyerIssued = invLOnly.filter(function (r) { return r.invoiceKind === 'buyer_issued'; });
    var hInvoiceIssued = (provided.salesInvoice ? sum(ext.salesInvoice) : 0) + sum(hInvPaper);
    var hBuyer = sum(hBuyerIssued);
    var hCard = provided.card ? sum(ext.card) : sum(led.card);
    var hCash = provided.cash ? sum(ext.cash) : sum(led.cash);
    var hOther = otherLedgerDraft;
    var hTotal = hInvoiceIssued + hBuyer + hCard + hCash + hOther;

    // 장부 기준 초안
    var lInvoiceIssued = sum(led.invoice.filter(function (r) { return r.invoiceKind !== 'buyer_issued'; }));
    var lBuyer = sum(led.invoice.filter(function (r) { return r.invoiceKind === 'buyer_issued'; }));
    var lTotal = lInvoiceIssued + lBuyer + sum(led.card) + sum(led.cash) + hOther;

    // ③ 적격증명 수취금액 (홈택스 자료 + 장부 보완)
    var t3 = {
      purchaseInvoiceElectronic: provided.purchaseInvoice ? sum(ext.purchaseInvoice) : sum(pur.invoice.filter(function (r) { return r.invoiceKind === 'electronic'; })),
      purchaseInvoicePaper: sum(purInvLOnly.filter(function (r) { return r.invoiceKind !== 'buyer_issued'; })),
      purchaseInvoiceBuyer: sum(purInvLOnly.filter(function (r) { return r.invoiceKind === 'buyer_issued'; })),
      purchaseTaxElectronic: provided.purchaseTaxInvoice ? sum(ext.purchaseTaxInvoice) : sum(pur.taxInvoice.filter(function (r) { return r.invoiceKind === 'electronic'; })),
      purchaseTaxPaper: sum(purTaxLOnly),
      purchaseTaxBuyer: 0,
      cardCashPurchase: sum(pur.cardCash) + sum(pur.other)
    };
    t3.total = t3.purchaseInvoiceElectronic + t3.purchaseInvoicePaper + t3.purchaseInvoiceBuyer + t3.purchaseTaxElectronic + t3.purchaseTaxPaper + t3.purchaseTaxBuyer + t3.cardCashPurchase;
    var t3Ledger = {
      purchaseInvoiceElectronic: sum(pur.invoice.filter(function (r) { return r.invoiceKind === 'electronic'; })),
      purchaseInvoicePaper: sum(pur.invoice.filter(function (r) { return r.invoiceKind !== 'electronic' && r.invoiceKind !== 'buyer_issued'; })),
      purchaseInvoiceBuyer: sum(pur.invoice.filter(function (r) { return r.invoiceKind === 'buyer_issued'; })),
      purchaseTaxElectronic: sum(pur.taxInvoice.filter(function (r) { return r.invoiceKind === 'electronic'; })),
      purchaseTaxPaper: sum(pur.taxInvoice.filter(function (r) { return r.invoiceKind !== 'electronic' && r.invoiceKind !== 'buyer_issued'; })),
      purchaseTaxBuyer: 0,
      cardCashPurchase: sum(pur.cardCash) + sum(pur.other)
    };
    t3Ledger.total = t3Ledger.purchaseInvoiceElectronic + t3Ledger.purchaseInvoicePaper + t3Ledger.purchaseInvoiceBuyer +
      t3Ledger.purchaseTaxElectronic + t3Ledger.purchaseTaxPaper + t3Ledger.purchaseTaxBuyer + t3Ledger.cardCashPurchase;

    var excludedTotal = sum(excludedRows);
    function makeDraft(basis, invIssued, buyer, card, cash, other, total, t3v, scheduleSales, schedulePur, scheduleTax) {
      return {
        basis: basis,
        table1: { uptae: business.uptae, jongmok: business.jongmok, code: business.code,
          total: total + excludedTotal, excluded: excludedTotal, income: total },
        table2: { invoiceIssued: invIssued, buyerIssued: buyer, card: card, cashReceipt: cash, other: other, total: total },
        table3: t3v,
        schedules: { salesInvoice: scheduleSales, purchaseInvoice: schedulePur, purchaseTaxInvoice: scheduleTax },
        checks: {
          table2VsTable1: (invIssued + buyer + card + cash + other) === total,
          totalVsLedger: total - lTotal,
          totalVsHometax: total - hTotal
        }
      };
    }
    var draftHometax = makeDraft('hometax', hInvoiceIssued, hBuyer, hCard, hCash, hOther, hTotal, t3, salesScheduleHometax, purScheduleHometax, taxScheduleHometax);
    var draftLedger = makeDraft('ledger', lInvoiceIssued, lBuyer, sum(led.card), sum(led.cash), hOther, lTotal, t3, salesScheduleLedger, purScheduleLedger, taxScheduleLedger);
    var defaultBasis = provided.card || provided.cash || provided.salesInvoice ? 'hometax' : 'ledger';

    /* ── 5) 가산세·경보 ── */
    var spec = business.spec;
    var manualUnder = (input.business && input.business.underReportAmount !== '' && input.business.underReportAmount != null && isFinite(Number(input.business.underReportAmount)))
      ? Math.max(0, Math.round(Number(input.business.underReportAmount)))
      : null;
    var underBase = manualUnder != null ? manualUnder : Math.max(0, hTotal - lTotal);
    var risks = [];
    risks.push({
      key: 'underreport', label: '사업장현황신고 불성실 가산세',
      basis: '소득세법 §81조의3 · 시행령 §147조의2',
      applies: !!spec.underReportPenalty,
      base: underBase, rate: spec.underReportPenalty ? RATE_UNDERREPORT : 0,
      amount: spec.underReportPenalty ? Math.round(underBase * RATE_UNDERREPORT) : 0,
      note: spec.underReportPenalty
        ? '의료업·수의업·약사업(약국)만 대상. 실제 가산세는 「신고하여야 할 수입금액 − 신고한 수입금액」의 미달분 × 0.5%(산출세액이 없어도 적용)입니다. 표시된 추정 기준액 ' + comma(underBase) + '원은 홈택스 우선 초안 − 장부 기준 초안을 대용값으로 쓴 것이니 실제 신고액으로 직접 입력해 바꿀 수 있습니다.'
        : '이 업종은 수입금액 0.5% 가산세 대상(의료업·수의업·약사업)이 아닙니다. 다만 신고하지 않으면 세무서 조사·확인 대상이 될 수 있습니다(시행령 §141⑤).'
    });
    var invStmtBase = sum(invLOnly.filter(function (r) { return r.invoiceKind !== 'buyer_issued'; })) +
      sum(purInvLOnly.filter(function (r) { return r.invoiceKind !== 'buyer_issued'; })) +
      sum(purTaxLOnly);
    var invStmtOutstanding = 0;
    if (!business.salesInvoiceSubmitted) invStmtOutstanding += sum(invLOnly.filter(function (r) { return r.invoiceKind !== 'buyer_issued'; }));
    if (!business.purchaseInvoiceSubmitted) invStmtOutstanding += sum(purInvLOnly.filter(function (r) { return r.invoiceKind !== 'buyer_issued'; }));
    if (!business.purchaseTaxInvoiceSubmitted) invStmtOutstanding += sum(purTaxLOnly);
    var invRate = business.lateWithinMonth ? RATE_INVOICE_STMT_LATE : RATE_INVOICE_STMT;
    risks.push({
      key: 'invoice_statement', label: '계산서·세금계산서 합계표 제출 불성실 가산세', 
      basis: '소득세법 §81조의10①2·3 · 시행령 §147조의6',
      applies: !business.smallBusiness && invStmtBase > 0,
      exempt: business.smallBusiness,
      base: invStmtOutstanding, potentialBase: invStmtBase, rate: invRate,
      amount: (!business.smallBusiness) ? Math.round(invStmtOutstanding * invRate) : 0,
      potentialAmount: (!business.smallBusiness) ? Math.round(invStmtBase * invRate) : 0,
      potentialAmountFull: (!business.smallBusiness) ? Math.round(invStmtBase * RATE_INVOICE_STMT) : 0,
      note: business.smallBusiness
        ? '소규모사업자(신규 개업 · 간편장부대상자 직전 수입 4,800만원 미만 등)는 이 가산세 대상에서 빠집니다.'
        : (business.lateWithinMonth
          ? '기한 후 1개월 이내 제출 시 0.3% — 종이계산서·미전송분 공급가액 ' + comma(invStmtBase) + '원. 부가세 신고 때 매입처별 세금계산서합계표를 이미 냈다면 체크를 해제하세요.'
          : '미제출 시 공급가액의 0.5% (기한 후 1개월 내 제출 시 0.3%) — 종이계산서·미전송분 ' + comma(invStmtBase) + '원. 부가세 신고 때 매입처별 세금계산서합계표를 이미 냈다면 체크를 해제하세요.')
    });
    var bizReq = business.bookkeeping === 'double' && business.prevRevenue >= spec.businessAccountThreshold;
    risks.push({
      key: 'biz_account', label: '사업용계좌 미사용 가산세',
      basis: '소득세법 §81조의8 · §160조의5',
      applies: bizReq && business.bizAccountUsed !== 'yes' && business.bizAccountUnusedAmount > 0,
      required: bizReq,
      base: business.bizAccountUnusedAmount, rate: RATE_BIZ_ACCOUNT_UNUSED,
      amount: (bizReq && business.bizAccountUsed !== 'yes') ? Math.round(business.bizAccountUnusedAmount * RATE_BIZ_ACCOUNT_UNUSED) : 0,
      potentialAmount: bizReq ? Math.round(business.bizAccountUnusedAmount * RATE_BIZ_ACCOUNT_UNUSED) : 0,
      note: bizReq
        ? '복식부기의무자 중 업종별 직전연도 수입금액 기준(이 업종 ' + comma(spec.businessAccountThreshold / 10000) + '만원) 이상 — 사용하지 않은 금액의 0.2%'
        : '이 업종·규모는 사업용계좌 의무 대상이 아닙니다(복식부기의무자 & 업종별 기준금액 이상).'
    });
    var cashApplies = !!spec.cashReceiptMandatory;
    risks.push({
      key: 'cash_missed', label: '현금영수증 미발급 가산세',
      basis: '소득세법 §81조의9 · 시행령 별표 3의3',
      applies: cashApplies && business.cashMissedAmount > 0,
      base: business.cashMissedAmount, rate: RATE_CASH_MISSED,
      amount: cashApplies ? Math.round(business.cashMissedAmount * RATE_CASH_MISSED) : 0,
      note: cashApplies
        ? '현금영수증 의무발행업종 — 건당 10만원 이상 현금(계좌이체 포함) 거래 미발급 시 미발급금액의 20% (10일 내 자진발급 10%)'
        : '이 업종은 현금영수증 의무발행업종으로 분류되지 않습니다(별표 3의3에서 확인).'
    });
    var riskTotal = risks.reduce(function (s, r) { return s + (r.amount || 0); }, 0);

    var warnings = [];
    if (business.spec.sincereThreshold) {
      var sincere = hTotal >= business.spec.sincereThreshold;
      warnings.push({ key: 'sincere', level: sincere ? 'warn' : 'info',
        text: '성실신고확인 대상 기준(이 업종 ' + Math.round(business.spec.sincereThreshold / 100000000 * 10) / 10 + '억원 이상): ' +
          (sincere ? '해당 가능 — 종합소득세 신고는 5월 1일~6월 30일, 성실신고확인서 제출' : '아님 — 현재 수입금액 ' + comma(hTotal) + '원') });
    }
    warnings.push({ key: 'einvoice', level: 'info',
      text: '전자계산서 의무발급 기준(직전 과세기간 사업장별 총수입금액 8천만원 이상 — 의무기간 운영은 홈택스 안내 확인): ' +
        (business.prevRevenue >= EINVOICE_MANDATORY ? '대상 — ' + comma(business.prevRevenue) + '원' : '해당 없음 — ' + comma(business.prevRevenue) + '원') });
    warnings.push({ key: 'small', level: 'info',
      text: '소규모사업자(계산서합계표 가산세 제외): ' + (business.smallBusiness ? '해당' : '해당 없음') +
        ' — 신규 개업·간편장부대상자 직전 수입 4,800만원 미만·원천징수 사업소득만 있는 경우' });
    if (taxableRows.length) warnings.push({ key: 'taxable', level: 'warn', text: '과세 매출 ' + taxableRows.length + '건 ' + comma(sum(taxableRows)) + '원은 면세 사업장현황신고 수입금액에서 제외했습니다.' });
    if (business.blended) warnings.push({ key: 'blended', level: 'info', text: '과세·면세 겸영 사업자입니다. 부가가치세 신고 때 면세 수입금액을 함께 신고했다면 사업장현황신고를 한 것으로 봅니다(소득세법 §78①2 단서).' });
    if (spec.form && /별지|검토표 제출 대상|검토표$/.test(spec.form)) warnings.push({ key: 'form', level: 'warn', text: '수입금액 검토표 제출 대상: ' + spec.form });
    if (sum(outAfter.card) || sum(outAfter.cash) || sum(outAfter.invoice)) warnings.push({ key: 'after', level: 'warn', text: '다음 연도 1월 날짜의 장부 행이 있습니다 — 12월 매출 이월(CARRYOVER)인지 확인하세요.' });

    /* 태그 집계 */
    var tags = {};
    problems.forEach(function (p) {
      if (!tags[p.tag]) tags[p.tag] = { count: 0, amount: 0 };
      tags[p.tag].count++;
      tags[p.tag].amount += Math.abs(p.diff != null ? p.diff : (p.ext != null ? p.ext : (p.ledger || 0)));
    });

    return {
      year: year, business: business,
      deadline: FILING_DEADLINE[year] || (year + 1) + '-02-10',
      provided: provided,
      categories: categories,
      problems: problems,
      tags: tags,
      totals: {
        ledgerSales: ledgerSalesTotal, extSales: extSalesTotal, diff: ledgerSalesTotal - extSalesTotal,
        reconLedger: reconLedgerTotal, reconExt: extSalesTotal, reconDiff: reconLedgerTotal - extSalesTotal,
        hometaxDraftTotal: hTotal, ledgerDraftTotal: lTotal, draftDiff: hTotal - lTotal,
        taxable: sum(taxableRows), excluded: excludedTotal, cashDup: cashDupTotal,
        purchaseLedger: sum(pur.invoice) + sum(pur.taxInvoice) + sum(pur.cardCash) + sum(pur.other)
      },
      drafts: { hometax: draftHometax, ledger: draftLedger },
      defaultBasis: defaultBasis,
      risks: risks, riskTotal: riskTotal, warnings: warnings,
      invoiceStatementBase: invStmtBase
    };
  }

  /* ────────────────────────────── 포맷·CSV ────────────────────────────── */
  function comma(n) {
    var s = String(Math.round(Math.abs(n)));
    return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function fmtWon(n) {
    if (n == null || isNaN(n)) return '—';
    var sign = n < 0 ? '-' : '';
    return sign + comma(n);
  }
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function toCsv(rows) {
    return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }

  /* 대조표 CSV / 누락 의심 CSV / 신고서 초안 CSV / 계산서합계표 CSV */
  function buildCsvs(analysis, basis) {
    var out = {};
    var d = analysis.drafts[basis || analysis.defaultBasis] || analysis.drafts[analysis.defaultBasis];
    var rows = [['항목', '자체 장부(원)', '홈택스 자료(원)', '차액(장부-홈택스, 원)', '상태', '장부만(건)', '홈택스만(건)', '금액불일치(건)']];
    analysis.categories.forEach(function (c) {
      var st = c.status === 'match' ? '일치' : c.status === 'diff' ? '차액 있음' : c.status === 'no_ext' ? '홈택스 자료 없음' : '참고(장부만)';
      rows.push([c.label, c.ledger, c.ext == null ? '' : c.ext, c.diff == null ? '' : c.diff, st,
        c.counts.ledgerOnly || 0, c.counts.extOnly || 0, c.counts.amountDiff || 0]);
    });
    rows.push(['대조 3범주 합계(카드+현금영수증+계산서)', analysis.totals.reconLedger, analysis.totals.reconExt, analysis.totals.reconDiff, '', '', '', '']);
    rows.push(['참고: 장부 면세 매출 총계(기타 매출 포함)', analysis.totals.ledgerSales, '', '', '', '', '', '']);
    out.reconcile = toCsv(rows);

    var p = [['번호', '구분', '원인 태그', '원인', '장부 날짜', '홈택스 날짜', '거래처', '장부 금액(원)', '홈택스 금액(원)', '차액(원)', '메모', '권장 조치']];
    analysis.problems.forEach(function (x) {
      p.push([x.id, (CATEGORY_META.filter(function (c) { return c.key === x.category; })[0] || { label: x.category }).label,
        x.tag, TAG_META[x.tag] ? TAG_META[x.tag].label : x.tag, x.date, x.dateExt, x.partner,
        x.ledger == null ? '' : x.ledger, x.ext == null ? '' : x.ext, x.diff == null ? '' : x.diff, x.memo, x.action]);
    });
    out.problems = toCsv(p);

    var dr = [['구분', '칸', '금액(원)']];
    dr.push(['① 수입금액 명세', '업태', d.table1.uptae]);
    dr.push(['① 수입금액 명세', '종목', d.table1.jongmok]);
    dr.push(['① 수입금액 명세', '업종코드', d.table1.code]);
    dr.push(['① 수입금액 명세', '합계 수입금액', d.table1.total]);
    dr.push(['① 수입금액 명세', '수입금액 제외', d.table1.excluded]);
    dr.push(['① 수입금액 명세', '수입금액(제외 후)', d.table1.income]);
    dr.push(['② 수입금액 구성 명세', '계산서 발급분', d.table2.invoiceIssued]);
    dr.push(['② 수입금액 구성 명세', '매입자발행 계산서', d.table2.buyerIssued]);
    dr.push(['② 수입금액 구성 명세', '신용카드 매출', d.table2.card]);
    dr.push(['② 수입금액 구성 명세', '현금영수증 매출', d.table2.cashReceipt]);
    dr.push(['② 수입금액 구성 명세', '기타 매출', d.table2.other]);
    dr.push(['② 수입금액 구성 명세', '합계', d.table2.total]);
    dr.push(['③ 적격증명 수취금액', '매입 계산서 전자계산서', d.table3.purchaseInvoiceElectronic]);
    dr.push(['③ 적격증명 수취금액', '매입 계산서 전자계산서 외', d.table3.purchaseInvoicePaper]);
    dr.push(['③ 적격증명 수취금액', '매입자발행 계산서', d.table3.purchaseInvoiceBuyer]);
    dr.push(['③ 적격증명 수취금액', '매입 세금계산서 전자세금계산서', d.table3.purchaseTaxElectronic]);
    dr.push(['③ 적격증명 수취금액', '매입 세금계산서 전자세금계산서 외', d.table3.purchaseTaxPaper]);
    dr.push(['③ 적격증명 수취금액', '매입자발행 세금계산서', d.table3.purchaseTaxBuyer]);
    dr.push(['③ 적격증명 수취금액', '신용카드·현금영수증 매입금액', d.table3.cardCashPurchase]);
    dr.push(['③ 적격증명 수취금액', '합계', d.table3.total]);
    out.draft = toCsv(dr);

    function schedCsv(list) {
      var s = [['거래처', '사업자등록번호', '구분', '건수', '공급가액(원)', '세액(원)']];
      list.forEach(function (x) { s.push([x.partner, x.bizNo || '', x.invoiceKind === 'paper' ? '전자 외(종이)' : x.invoiceKind === 'buyer_issued' ? '매입자발행' : '전자', x.count, x.amount, x.tax || 0]); });
      return toCsv(s);
    }
    out.salesInvoice = schedCsv(d.schedules.salesInvoice);
    out.purchaseInvoice = schedCsv(d.schedules.purchaseInvoice);
    out.purchaseTaxInvoice = schedCsv(d.schedules.purchaseTaxInvoice);
    out.json = JSON.stringify({ year: analysis.year, basis: d.basis, table1: d.table1, table2: d.table2, table3: d.table3, problems: analysis.problems.length, tags: analysis.tags }, null, 1);
    return out;
  }

  return {
    YEAR: YEAR, FILING_DEADLINE: FILING_DEADLINE,
    SMALL_BIZ_PREV_REVENUE: SMALL_BIZ_PREV_REVENUE, EINVOICE_MANDATORY: EINVOICE_MANDATORY,
    RATE_UNDERREPORT: RATE_UNDERREPORT, RATE_INVOICE_STMT: RATE_INVOICE_STMT, RATE_INVOICE_STMT_LATE: RATE_INVOICE_STMT_LATE,
    RATE_BIZ_ACCOUNT_UNUSED: RATE_BIZ_ACCOUNT_UNUSED, RATE_CASH_MISSED: RATE_CASH_MISSED, RATE_CASH_MISSED_SELF: RATE_CASH_MISSED_SELF,
    INDUSTRIES: INDUSTRIES, CATEGORY_META: CATEGORY_META, TAG_META: TAG_META, DATASET_TYPES: DATASET_TYPES, ALIASES: ALIASES,
    normText: normText, normHeader: normHeader, parseWon: parseWon, toIsoDate: toIsoDate, daysBetween: daysBetween, addMonths: addMonths,
    normKind: normKind, normMethod: normMethod, normInvoiceKind: normInvoiceKind, normCashKind: normCashKind, isTaxable: isTaxable,
    normPartner: normPartner, maskRRN: maskRRN,
    prepareTable: prepareTable, detectType: detectType, autoMap: autoMap, recordsFromTable: recordsFromTable, tableFromText: tableFromText,
    matchPair: matchPair, normalizeBusiness: normalizeBusiness, analyze: analyze,
    fmtWon: fmtWon, toCsv: toCsv, buildCsvs: buildCsvs
  };
});
