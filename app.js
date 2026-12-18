/*!
 * Looda Tools — 면세사업자 사업장현황신고 대조·검증기 UI
 * Everything stays in this browser tab: files are read with FileReader, parsed in memory,
 * and rendered with textContent only (no innerHTML with data).
 */
(function () {
  'use strict';
  var ER = window.ExemptRecon;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  var state = {
    datasets: [],
    business: {
      year: 2026, industry: 'medical', uptae: '', jongmok: '', code: '',
      isNew: false, prevRevenue: 0, bookkeeping: 'auto', blended: false,
      cashOnly: false, smallOverride: false,
      salesInvoiceSubmitted: true, purchaseInvoiceSubmitted: true, purchaseTaxInvoiceSubmitted: true,
      lateWithinMonth: false, bizAccountUsed: 'yes', bizAccountUnusedAmount: 0,
      cashMissedAmount: 0, underReportAmount: ''
    },
    activeTab: 'data',
    isSample: false,
    basis: 'hometax',
    diffOnly: false,
    problemFilter: 'all',
    nextId: 1,
    result: null,
    loaded: false,
    pendingType: null
  };

  /* ─────────────── helpers ─────────────── */
  function E(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.textContent = v;
      else if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.keys(v).forEach(function (d) { el.dataset[d] = v[d]; });
      else if (k === 'style' && typeof v === 'object') Object.keys(v).forEach(function (sk) { el.style[sk] = v[sk]; });
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) {
      if (c == null || c === false) return;
      el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return el;
  }
  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function won(n) { return n == null ? '—' : ER.fmtWon(n) + '원'; }
  function numText(n) { return n == null ? '' : n.toLocaleString('ko-KR'); }
  function parseNumInput(v) {
    if (v == null || String(v).trim() === '') return null;
    var n = Number(String(v).replace(/[, ]/g, ''));
    return isFinite(n) ? n : null;
  }

  /* ─────────────── dataset handling ─────────────── */
  function buildDataset(name, type, table, source) {
    var mapping = ER.autoMap(table.headers, type);
    var rec = ER.recordsFromTable(table, type, mapping);
    var dates = rec.records.map(function (r) { return r.date; }).filter(Boolean).sort();
    return {
      id: state.nextId++, name: name, type: type, source: source || 'file',
      headers: table.headers, rows: table.rows, mapping: mapping,
      records: rec.records, total: rec.total, skipped: rec.skipped,
      notes: (table.notes || []).concat(rec.notes || []),
      dateMin: dates[0] || '', dateMax: dates[dates.length - 1] || ''
    };
  }

  function addDatasetFromText(text, name, typeOverride, source) {
    var table = ER.tableFromText(text);
    if (!table.headers.length || table.rows.length === 0) {
      flashStatus((name || '파일') + ': 인식할 수 있는 줄이 없습니다. 머리글 행과 금액 열을 확인하세요.');
      return null;
    }
    var detected = ER.detectType(table.headers, name);
    var type = typeOverride || detected || 'ledger';
    var ds = buildDataset(name || ('자료 ' + state.nextId), type, table, source);
    state.datasets.push(ds);
    if (source !== 'sample') state.isSample = false;
    return ds;
  }

  function rebuildDataset(ds) {
    var table = { headers: ds.headers, rows: ds.rows, notes: ds.notesTable || [] };
    ds.mapping = ER.autoMap(ds.headers, ds.type);
    var rec = ER.recordsFromTable(table, ds.type, ds.mapping);
    ds.records = rec.records; ds.total = rec.total; ds.skipped = rec.skipped;
    var dates = rec.records.map(function (r) { return r.date; }).filter(Boolean).sort();
    ds.dateMin = dates[0] || ''; ds.dateMax = dates[dates.length - 1] || '';
  }

  function applyMappingChange(ds) {
    var table = { headers: ds.headers, rows: ds.rows };
    var rec = ER.recordsFromTable(table, ds.type, ds.mapping);
    ds.records = rec.records; ds.total = rec.total; ds.skipped = rec.skipped;
    var dates = rec.records.map(function (r) { return r.date; }).filter(Boolean).sort();
    ds.dateMin = dates[0] || ''; ds.dateMax = dates[dates.length - 1] || '';
  }

  function readFile(file) {
    var name = file.name || 'file';
    var lower = name.toLowerCase();
    var reader = new FileReader();
    if (/\.(xlsx|xlsm|xlsb|xls)$/.test(lower)) {
      reader.onload = function (ev) {
        try {
          var sheets = window.LoodaCensus.workbookToSheets(ev.target.result);
          var added = 0;
          sheets.forEach(function (s, i) {
            if (!s.rows || s.rows.filter(function (r) { return r && r.join('').trim() !== ''; }).length < 2) return;
            var table = ER.prepareTable(s.rows);
            if (!table.headers.length) return;
            var sheetName = name + (sheets.length > 1 ? ' [' + s.name + ']' : '');
            var detected = ER.detectType(table.headers, name);
            var type = state.pendingType || detected || 'ledger';
            state.datasets.push(buildDataset(sheetName, type, table, 'file'));
            state.isSample = false;
            added++;
          });
          if (!added) flashStatus(name + ': 시트에서 읽을 데이터를 찾지 못했습니다.');
          else flashStatus(name + ' 에서 ' + added + '개 시트를 불러왔습니다.');
          recomputeAndRender();
        } catch (err) {
          flashStatus(name + ' 을(를) 읽지 못했습니다: ' + (err && err.message ? err.message : err));
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      reader.onload = function (ev) {
        var text = ev.target.result;
        var ds = addDatasetFromText(text, name, state.pendingType || null, 'file');
        if (ds) flashStatus(name + ': ' + ds.records.length + '건, 합계 ' + won(ds.total) + ' 불러왔습니다.');
        recomputeAndRender();
      };
      reader.readAsText(file, 'utf-8');
    }
  }

  function flashStatus(msg) {
    var el = $('#dataStatus');
    if (el) el.textContent = msg;
  }

  /* ─────────────── sample ─────────────── */
  function loadSample() {
    var S = window.SAMPLE_EXEMPT;
    if (!S) return;
    state.datasets = [];
    var order = ['ledger', 'card', 'cash', 'salesInvoice', 'purchaseInvoice', 'purchaseTaxInvoice'];
    order.forEach(function (k) {
      var d = S.datasets[k];
      addDatasetFromText(d.csv, d.name, d.type, 'sample');
    });
    state.business = Object.assign({}, state.business, S.business);
    state.basis = 'hometax';
    state.problemFilter = 'all';
    state.diffOnly = false;
    syncBusinessInputs();
    state.loaded = true;
    state.isSample = true;
    flashStatus('샘플 자료 6개(자체 장부 1 · 홈택스 5)를 불러왔습니다 — 가상의 사업장·가상 금액입니다.');
    recomputeAndRender();
    switchTab('recon');
    var wb = $('#workbench');
    if (wb && wb.scrollIntoView) wb.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ─────────────── analyze ─────────────── */
  function collectData() {
    var data = { ledger: [], card: [], cash: [], salesInvoice: [], purchaseInvoice: [], purchaseTaxInvoice: [] };
    var provided = { ledger: false, card: false, cash: false, salesInvoice: false, purchaseInvoice: false, purchaseTaxInvoice: false };
    state.datasets.forEach(function (ds) {
      var recs = ds.records || [];
      switch (ds.type) {
        case 'ledger': case 'ledger_sales': case 'ledger_purchase':
          provided.ledger = true; recs.forEach(function (r) { data.ledger.push(r); }); break;
        case 'hometax_card': provided.card = true; recs.forEach(function (r) { data.card.push(r); }); break;
        case 'hometax_cash': provided.cash = true; recs.forEach(function (r) { data.cash.push(r); }); break;
        case 'hometax_sales_invoice': provided.salesInvoice = true; recs.forEach(function (r) { data.salesInvoice.push(r); }); break;
        case 'hometax_purchase_invoice': provided.purchaseInvoice = true; recs.forEach(function (r) { data.purchaseInvoice.push(r); }); break;
        case 'hometax_purchase_taxinvoice': provided.purchaseTaxInvoice = true; recs.forEach(function (r) { data.purchaseTaxInvoice.push(r); }); break;
      }
    });
    data.provided = provided;
    return data;
  }

  function readBusinessFromInputs() {
    var b = state.business;
    b.industry = $('#bizIndustry').value;
    b.uptae = $('#bizUptae').value.trim();
    b.jongmok = $('#bizJongmok').value.trim();
    b.code = $('#bizCode').value.trim();
    var prev = parseNumInput($('#bizPrevRevenue').value); b.prevRevenue = prev == null ? 0 : prev;
    b.bookkeeping = $('#bizBookkeeping').value;
    b.isNew = $('#bizNew').checked;
    b.cashOnly = $('#bizCashOnly').checked;
    b.smallOverride = $('#bizSmallOverride').checked;
    b.blended = $('#bizBlended').checked;
    b.salesInvoiceSubmitted = $('#subSales').checked;
    b.purchaseInvoiceSubmitted = $('#subPurInv').checked;
    b.purchaseTaxInvoiceSubmitted = $('#subPurTax').checked;
    b.lateWithinMonth = $('#lateMonth').checked;
    b.bizAccountUsed = $('#bizAccountUsed').value;
    var unused = parseNumInput($('#bizAccountUnused').value); b.bizAccountUnusedAmount = unused == null ? 0 : unused;
    var cm = parseNumInput($('#cashMissed').value); b.cashMissedAmount = cm == null ? 0 : cm;
    var ur = parseNumInput($('#underReportAmount').value); b.underReportAmount = (ur == null) ? '' : ur;
  }

  function syncBusinessInputs() {
    var b = state.business;
    $('#bizIndustry').value = b.industry || 'medical';
    $('#bizUptae').value = b.uptae || '';
    $('#bizJongmok').value = b.jongmok || '';
    $('#bizCode').value = b.code || '';
    $('#bizPrevRevenue').value = b.prevRevenue == null ? '' : b.prevRevenue;
    $('#bizBookkeeping').value = b.bookkeeping || 'auto';
    $('#bizNew').checked = !!b.isNew;
    $('#bizCashOnly').checked = !!b.cashOnly;
    $('#bizSmallOverride').checked = !!b.smallOverride;
    $('#bizBlended').checked = !!b.blended;
    $('#subSales').checked = b.salesInvoiceSubmitted !== false;
    $('#subPurInv').checked = b.purchaseInvoiceSubmitted !== false;
    $('#subPurTax').checked = b.purchaseTaxInvoiceSubmitted !== false;
    $('#lateMonth').checked = !!b.lateWithinMonth;
    $('#bizAccountUsed').value = b.bizAccountUsed || 'yes';
    $('#bizAccountUnused').value = b.bizAccountUnusedAmount == null ? '' : b.bizAccountUnusedAmount;
    $('#cashMissed').value = b.cashMissedAmount == null ? '' : b.cashMissedAmount;
    $('#underReportAmount').value = (b.underReportAmount === '' || b.underReportAmount == null) ? '' : b.underReportAmount;
  }

  function recompute() {
    readBusinessFromInputs();
    var data = collectData();
    state.result = ER.analyze({ business: state.business, data: data });
    if (!state.result.drafts[state.basis]) state.basis = state.result.defaultBasis;
  }

  function recomputeAndRender() {
    recompute();
    renderAll();
  }

  /* ─────────────── render: dataset list ─────────────── */
  function typeLabel(key) {
    var t = ER.DATASET_TYPES.filter(function (x) { return x.key === key; })[0];
    return t ? t.short : key;
  }

  function renderDatasets() {
    var box = $('#datasetList'); clear(box);
    if (!state.datasets.length) {
      box.appendChild(E('p', { class: 'hint', text: '아직 불러온 자료가 없습니다. 위의 「샘플 장부·홈택스 자료 1클릭 체험」을 누르거나 CSV·XLSX 파일을 올려 보세요.' }));
      return;
    }
    state.datasets.forEach(function (ds) {
      var sel = E('select', { 'aria-label': ds.name + ' 자료 종류' });
      ER.DATASET_TYPES.forEach(function (t) {
        var o = E('option', { value: t.key, text: t.label });
        if (t.key === ds.type) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        ds.type = sel.value; rebuildDataset(ds); recomputeAndRender();
      });
      var srcLabel = ds.source === 'sample' ? '샘플' : ds.source === 'paste' ? '붙여넣기' : '파일';
      var head = E('div', { class: 'ds-head' }, [
        E('div', { class: 'ds-title' }, [
          E('span', { class: 'ds-name', text: ds.name }),
          E('span', { class: 'pill ' + (ds.source === 'sample' ? 'na' : 'pass'), text: srcLabel }),
          E('span', { class: 'pill na', text: ds.records.length + '건' }),
          E('span', { class: 'pill ' + (ds.type.indexOf('hometax') === 0 ? 'pass' : 'warn'), text: typeLabel(ds.type) })
        ]),
        E('div', { class: 'ds-tools' }, [
          sel,
          E('button', { class: 'btn small ghost', type: 'button', text: '삭제', onclick: function () {
            state.datasets = state.datasets.filter(function (x) { return x.id !== ds.id; });
            recomputeAndRender();
          } })
        ])
      ]);
      var stats = E('p', { class: 'ds-stats', text: '합계 ' + won(ds.total) + ' · 기간 ' + (ds.dateMin || '—') + ' ~ ' + (ds.dateMax || '—') + (ds.skipped ? ' · 금액 없는 행 ' + ds.skipped + '건 건너뜀' : '') });
      var notes = null;
      if (ds.notes && ds.notes.length) notes = E('p', { class: 'hint', text: ds.notes.join(' / ') });

      // column mapping details
      var mapDetails = E('details', { class: 'inner-details' }, [
        E('summary', { text: '열 매핑 — 자동 인식 결과 (다르면 바꾸세요) · 원본 열: ' + ds.headers.join(', ') })
      ]);
      var grid = E('div', { class: 'mapgrid' });
      var fields = [['date', '날짜'], ['amount', '금액'], ['partner', '거래처'], ['kind', '매출/매입'], ['method', '결제수단'], ['taxStatus', '과세구분'], ['invoiceKind', '계산서구분'], ['cashKind', '발급유형']];
      fields.forEach(function (f) {
        var key = f[0], label = f[1];
        if (ds.type.indexOf('hometax') === 0 && !['date', 'amount', 'partner', 'cashKind', 'invoiceKind'].includes(key)) return;
        if (ds.type === 'hometax_card' && ['kind', 'method', 'taxStatus', 'invoiceKind', 'cashKind'].includes(key)) return;
        var s = E('select', { 'aria-label': ds.name + ' ' + label + ' 열' });
        s.appendChild(E('option', { value: '-1', text: '— 없음 —' }));
        ds.headers.forEach(function (h, i) {
          var o = E('option', { value: String(i), text: i + ': ' + h });
          if (ds.mapping[key] === i) o.selected = true;
          s.appendChild(o);
        });
        if (ds.mapping[key] == null) s.value = '-1';
        s.addEventListener('change', function () {
          var v = Number(s.value);
          if (v < 0) delete ds.mapping[key]; else ds.mapping[key] = v;
          applyMappingChange(ds); recomputeAndRender();
        });
        grid.appendChild(E('div', { class: 'mf' }, [E('label', { text: label }), s]));
      });
      mapDetails.appendChild(grid);
      box.appendChild(E('div', { class: 'ds-card' }, [head, stats, notes, mapDetails]));
    });
  }

  /* ─────────────── render: business panel ─────────────── */
  function renderIndustryCard() {
    var b = state.result ? state.result.business : ER.normalizeBusiness(state.business);
    var spec = ER.INDUSTRIES[b.industry] || ER.INDUSTRIES.other;
    var box = $('#industryCard'); clear(box);
    box.appendChild(E('h3', { text: '선택한 업종: ' + spec.label }));
    var ul = E('ul', { class: 'bullets' });
    ul.appendChild(E('li', { text: '수입금액 검토표: ' + spec.form + (spec.formNote ? ' — ' + spec.formNote : '') }));
    ul.appendChild(E('li', { text: '현황신고 불성실 가산세(0.5%): ' + (spec.underReportPenalty ? '대상 업종 (미신고·미달 수입금액의 0.5%)' : '해당 없음 (미신고 시 세무서 조사·확인 사유는 됨)') }));
    ul.appendChild(E('li', { text: '현금영수증 의무발행업종: ' + (spec.cashReceiptMandatory ? '해당 (건당 10만원 이상 현금 거래 시 발급 의무)' : '해당 없음(별표 3의3 확인)') }));
    ul.appendChild(E('li', { text: '장부 유형: ' + (spec.bookkeeping === 'double' ? '복식부기 의무 (간편장부대상자 제외)' : '직전 연도 수입금액에 따라 복식부기·간편장부') }));
    if (spec.codeHints) ul.appendChild(E('li', { text: '업종코드 예시: ' + spec.codeHints }));
    box.appendChild(ul);
    box.appendChild(E('h3', { text: '이 업종의 검토표·주의 항목' }));
    var ol = E('ul', { class: 'bullets' });
    spec.watch.forEach(function (w) { ol.appendChild(E('li', { text: w })); });
    box.appendChild(ol);
  }

  /* ─────────────── render: reconciliation ─────────────── */
  function statusPill(c) {
    if (c.status === 'match') return E('span', { class: 'pill pass', text: '일치' });
    if (c.status === 'diff') return E('span', { class: 'pill fail', text: '차액 있음' });
    if (c.status === 'no_ext') return E('span', { class: 'pill na', text: '홈택스 자료 없음' });
    return E('span', { class: 'pill na', text: '참고(장부만)' });
  }

  function renderTiles(r) {
    var box = $('#tiles'); clear(box);
    var t = r.totals;
    var hasExt = r.provided.card || r.provided.cash || r.provided.salesInvoice;
    var otherCat = r.categories.filter(function (c) { return c.key === 'other'; })[0];
    var otherAmt = otherCat ? otherCat.ledger : 0;
    var diffNote = !hasExt ? '홈택스 자료를 불러오면 계산됩니다' : ((t.reconDiff === 0 ? '장부와 홈택스가 일치' : (t.reconDiff > 0 ? '장부가 더 큼 — 홈택스 자료 누락 의심' : '홈택스가 더 큼 — 장부 누락 의심')) +
      (otherAmt ? ' · 대조 대상 3범주(카드·현금영수증·계산서) 기준 — 기타 매출 ' + won(otherAmt) + ' 제외' : ''));
    var tiles = [
      { k: '장부 면세 매출', v: won(t.ledgerSales), s: '카드·현금영수증·계산서·기타(과세 매출 제외)', cls: '' },
      { k: '홈택스 자료 합계', v: hasExt ? won(t.extSales) : '—', s: '신용카드 + 현금영수증 + 전자계산서', cls: '' },
      { k: '대조 차액 (장부 − 홈택스)', v: hasExt ? won(t.reconDiff) : '—', s: diffNote, cls: hasExt ? (t.reconDiff === 0 ? 'pass' : 'fail') : 'na' },
      { k: '원인 태그', v: r.problems.length + '건', s: '누락 의심 · 차액 · 중복 계상', cls: r.problems.length ? 'fail' : 'pass' }
    ];
    tiles.forEach(function (x) {
      box.appendChild(E('div', { class: 'tile ' + x.cls }, [
        E('div', { class: 'tk', text: x.k }), E('div', { class: 'tv', text: x.v }), E('div', { class: 'ts', text: x.s })
      ]));
    });
  }

  function renderReconTable(r) {
    var box = $('#reconTable'); clear(box);
    var tbl = E('table', { class: 'tbl' });
    tbl.appendChild(E('thead', {}, [E('tr', {}, [
      E('th', { text: '대조 항목' }), E('th', { class: 'num', text: '자체 장부' }), E('th', { class: 'num', text: '홈택스 자료' }),
      E('th', { class: 'num', text: '차액 (장부 − 홈택스)' }), E('th', { text: '상태' }), E('th', { text: '일치 / 차이' })
    ])]));
    var tb = E('tbody');
    r.categories.forEach(function (c) {
      var diffCls = c.diff ? 'strong' : '';
      var badge = c.diff != null && c.diff !== 0 ? E('span', { class: 'num ' + diffCls, text: won(c.diff) }) : E('span', { class: 'dim', text: c.diff == null ? '—' : '0원' });
      var detail = c.ext == null ? '—' : ('일치 ' + c.counts.matched + ' · 시차 ' + (c.counts.dateShift + c.counts.carryover) + ' · 금액차 ' + c.counts.amountDiff + ' · 장부만 ' + c.counts.ledgerOnly + ' · 홈택스만 ' + c.counts.extOnly);
      tb.appendChild(E('tr', { class: c.status === 'diff' ? 'hl' : '' }, [
        E('td', {}, [E('strong', { text: c.label }), E('span', { class: 'sub', text: c.desc })]),
        E('td', { class: 'num', text: won(c.ledger) }),
        E('td', { class: 'num', text: c.ext == null ? '—' : won(c.ext) }),
        E('td', { class: 'num' }, [badge]),
        E('td', {}, [statusPill(c)]),
        E('td', { class: 'small dim wrap', text: detail })
      ]));
    });
    tbl.appendChild(tb);
    box.appendChild(tbl);
  }

  function renderCategoryCards(r) {
    var box = $('#categoryCards'); clear(box);
    r.categories.forEach(function (c) {
      if (c.ext == null) return;
      var rows = r.problems.filter(function (p) { return p.category === c.key; });
      if (state.diffOnly && !rows.length) return;
      var card = E('div', { class: 'rescard' }, [
        E('h3', {}, [c.label, statusPill(c)])
      ]);
      card.appendChild(E('div', { class: 'kv' }, [
        E('div', {}, [E('div', { class: 'k', text: '장부' }), E('div', { class: 'v', text: won(c.ledger) })]),
        E('div', {}, [E('div', { class: 'k', text: '홈택스' }), E('div', { class: 'v', text: won(c.ext) })]),
        E('div', {}, [E('div', { class: 'k', text: '차액' }), E('div', { class: 'v', text: c.diff === 0 ? '0원' : won(c.diff) })]),
        E('div', {}, [E('div', { class: 'k', text: '원인 건수' }), E('div', { class: 'v', text: rows.length + '건' })])
      ]));
      if (rows.length) {
        var ul = E('ul', { class: 'mini-list' });
        rows.slice(0, 6).forEach(function (p) {
          ul.appendChild(E('li', {}, [
            E('span', { class: 'tagc ' + ((ER.TAG_META[p.tag] || {}).level || ''), text: (ER.TAG_META[p.tag] || {}).label || p.tag }),
            document.createTextNode(' ' + (p.date || '') + ' ' + (p.partner || '') + ' · ' + won(p.ledger != null ? p.ledger : p.ext) + (p.diff != null ? ' (차 ' + won(p.diff) + ')' : ''))
          ]));
        });
        if (rows.length > 6) ul.appendChild(E('li', { class: 'dim', text: '외 ' + (rows.length - 6) + '건 — 「4 · 누락 의심」 탭에서 모두 확인' }));
        card.appendChild(ul);
      }
      box.appendChild(card);
    });
  }

  /* ─────────────── render: missing / problems ─────────────── */
  function renderTagChips(r) {
    var box = $('#tagChips'); clear(box);
    var counts = {};
    r.problems.forEach(function (p) { counts[p.tag] = (counts[p.tag] || 0) + 1; });
    var keys = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
    var chip = function (label, key, n) {
      var b = E('button', { class: 'chip' + (state.problemFilter === key ? ' on' : ''), type: 'button', text: label + ' ' + n,
        onclick: function () { state.problemFilter = key; renderProblems(r); } });
      box.appendChild(b);
    };
    chip('전체', 'all', r.problems.length);
    keys.forEach(function (k) { chip((ER.TAG_META[k] || {}).label || k, k, counts[k]); });
  }

  function renderProblems(r) {
    renderTagChips(r);
    var box = $('#problemTable'); clear(box);
    var list = r.problems.filter(function (p) { return state.problemFilter === 'all' || p.tag === state.problemFilter; });
    if (!list.length) {
      box.appendChild(E('p', { class: 'hint', text: state.datasets.length ? '이 조건에 해당하는 항목이 없습니다.' : '먼저 자료를 불러와 주세요.' }));
      return;
    }
    var tbl = E('table', { class: 'tbl' });
    tbl.appendChild(E('thead', {}, [E('tr', {}, [
      E('th', { text: '#' }), E('th', { text: '원인' }), E('th', { text: '일자' }), E('th', { text: '거래처' }),
      E('th', { class: 'num', text: '장부' }), E('th', { class: 'num', text: '홈택스' }), E('th', { class: 'num', text: '차액' }), E('th', { text: '권장 조치' })
    ])]));
    var tb = E('tbody');
    list.forEach(function (p) {
      var meta = ER.TAG_META[p.tag] || { label: p.tag, level: 'info' };
      var catRow = (ER.CATEGORY_META.filter(function (c) { return c.key === p.category; })[0] || {}).short || '';
      tb.appendChild(E('tr', {}, [
        E('td', { class: 'num', text: p.id }),
        E('td', { class: 'wrap' }, [E('span', { class: 'tagc ' + meta.level, text: meta.label }), E('span', { class: 'sub', text: catRow + (p.memo ? ' · ' + p.memo : '') })]),
        E('td', { text: (p.date || '—') + (p.dateExt && p.dateExt !== p.date ? ' / ' + p.dateExt : '') }),
        E('td', { text: p.partner || '—' }),
        E('td', { class: 'num', text: p.ledger == null ? '—' : won(p.ledger) }),
        E('td', { class: 'num', text: p.ext == null ? '—' : won(p.ext) }),
        E('td', { class: 'num strong', text: p.diff == null ? '—' : won(p.diff) }),
        E('td', { class: 'small wrap', text: meta.action || '' })
      ]));
    });
    tbl.appendChild(tb);
    box.appendChild(tbl);
  }

  /* ─────────────── render: draft ─────────────── */
  function tableBlock(title, rows, note) {
    var wrap = E('div', { class: 'draft-block' }, [E('h3', { text: title })]);
    var tbl = E('table', { class: 'tbl' });
    var tb = E('tbody');
    rows.forEach(function (r) {
      if (r.head) {
        tb.appendChild(E('tr', { class: 'total' }, r.cells.map(function (c) { return E('td', { text: c }); })));
        return;
      }
      tb.appendChild(E('tr', {}, r.cells.map(function (c, i) {
        return E('td', { class: i === 0 ? '' : 'num', text: c });
      })));
    });
    tbl.appendChild(tb);
    wrap.appendChild(E('div', { class: 'tablewrap' }, [tbl]));
    if (note) wrap.appendChild(E('p', { class: 'hint', text: note }));
    return wrap;
  }

  function renderDraft(r) {
    var d = r.drafts[state.basis] || r.drafts[r.defaultBasis];
    var summary = $('#draftSummary');
    if (summary) {
      summary.textContent = '예상 가산세 합계 ' + won(r.riskTotal) + '원 · 초안 ② 합계 ' + won(d.table2.total) + '원 (' +
        (d.basis === 'hometax' ? '홈택스 우선' : '장부 기준') + ') · 홈택스 우선과 장부 기준 차이 ' + won(r.totals.draftDiff) + '원';
    }
    var box = $('#draftTables'); clear(box);

    box.appendChild(tableBlock('① 수입금액(매출액) 명세 — 별지 제19호서식', [
      { cells: ['업태', '종목', '업종코드', '합계 수입금액', '수입금액 제외'] },
      { cells: [d.table1.uptae || '—', d.table1.jongmok || '—', d.table1.code || '—', won(d.table1.total), won(d.table1.excluded)] }
    ], '세무서 제출 전 홈택스 신고서 화면에서 ①의 업태·종목·업종코드를 사업자등록증과 맞춰 확인하세요.'));

    box.appendChild(tableBlock('② 수입금액(매출액) 구성 명세', [
      { cells: ['합계', '계산서 발급분', '매입자발행 계산서', '신용카드 매출', '현금영수증 매출', '기타 매출'] },
      { cells: [won(d.table2.total), won(d.table2.invoiceIssued), won(d.table2.buyerIssued), won(d.table2.card), won(d.table2.cashReceipt), won(d.table2.other)] }
    ], '계산서발행금액과 신용카드·현금영수증·기타 매출이 겹치면 계산서발행금액에만 적습니다(별지 제19호서식 작성방법 3). 합계는 ①의 수입금액(수입금액 제외 후)과 같아야 합니다.'));

    var t3 = d.table3;
    box.appendChild(tableBlock('③ 적격증명(계산서·세금계산서·신용카드) 수취금액', [
      { cells: ['합계', '매입 계산서 전자', '매입 계산서 전자 외', '매입자발행 계산서', '매입 세금계산서 전자', '매입 세금계산서 전자 외', '매입자발행 세금계산서', '신용카드·현금영수증 매입'] },
      { cells: [won(t3.total), won(t3.purchaseInvoiceElectronic), won(t3.purchaseInvoicePaper), won(t3.purchaseInvoiceBuyer), won(t3.purchaseTaxElectronic), won(t3.purchaseTaxPaper), won(t3.purchaseTaxBuyer), won(t3.cardCashPurchase)] }
    ], '공급가액 기준입니다. "전자계산서·전자세금계산서"는 매출처가 과세기간 종료일의 다음 달 11일까지 국세청에 전송한 분을 적습니다(별지 제19호서식 작성방법 4).'));

    var chk = $('#draftChecks'); clear(chk);
    var ok1 = d.checks.table2VsTable1;
    chk.appendChild(E('p', { class: 'statusline ' + (ok1 ? 'okline' : 'badline'),
      text: (ok1 ? '✓ ' : '✗ ') + '② 구성 명세 합계 = ① 수입금액 (' + won(d.table2.total) + ')' }));
    chk.appendChild(E('p', { class: 'hint', text: '초안 기준: ' + (d.basis === 'hometax' ? '홈택스 우선 — 카드·현금영수증·전자계산서는 홈택스 조회 자료, 종이계산서·기타매출은 장부 보완' : '장부 기준 — 자체 매출장 금액 그대로') +
      ' · 홈택스 우선 초안과 장부 기준 초안의 차이 ' + won(r.totals.draftDiff) + ' (' + (r.totals.draftDiff > 0 ? '홈택스가 더 큼' : r.totals.draftDiff < 0 ? '장부가 더 큼' : '같음') + ')' }));

    /* schedules */
    var sw = $('#scheduleTables'); clear(sw);
    function sched(title, list, withTax) {
      var t = E('table', { class: 'tbl' });
      var heads = ['거래처', '구분', '건수', '공급가액'];
      if (withTax) heads.push('세액');
      t.appendChild(E('thead', {}, [E('tr', {}, heads.map(function (h, i) { return E('th', { class: i >= 2 ? 'num' : '', text: h }); }))]));
      var tb = E('tbody');
      var sumAmt = 0, sumTax = 0, sumCnt = 0;
      list.forEach(function (x) {
        sumAmt += x.amount; sumTax += (x.tax || 0); sumCnt += x.count;
        var row = [E('td', { text: x.partner }), E('td', { text: x.invoiceKind === 'paper' ? '전자 외(종이)' : x.invoiceKind === 'buyer_issued' ? '매입자발행' : '전자' }), E('td', { class: 'num', text: x.count }), E('td', { class: 'num', text: won(x.amount) })];
        if (withTax) row.push(E('td', { class: 'num', text: won(x.tax || 0) }));
        tb.appendChild(E('tr', {}, row));
      });
      var totalRow = [E('td', { text: '합계' }), E('td', { text: '' }), E('td', { class: 'num', text: sumCnt }), E('td', { class: 'num', text: won(sumAmt) })];
      if (withTax) totalRow.push(E('td', { class: 'num', text: won(sumTax) }));
      tb.appendChild(E('tr', { class: 'total' }, totalRow));
      t.appendChild(tb);
      return E('div', { class: 'draft-block' }, [E('h3', { text: title }), E('div', { class: 'tablewrap' }, [t])]);
    }
    sw.appendChild(sched('매출처별 계산서합계표 초안 (매출 계산서)', d.schedules.salesInvoice, false));
    sw.appendChild(sched('매입처별 계산서합계표 초안 (매입 계산서)', d.schedules.purchaseInvoice, false));
    sw.appendChild(sched('매입처별 세금계산서합계표 초안', d.schedules.purchaseTaxInvoice, true));

    /* risks */
    var rw = $('#riskTable'); clear(rw);
    var rt = E('table', { class: 'tbl' });
    rt.appendChild(E('thead', {}, [E('tr', {}, [E('th', { text: '가산세·경보' }), E('th', { text: '근거' }), E('th', { class: 'num', text: '기준 금액' }), E('th', { class: 'num', text: '세율' }), E('th', { class: 'num', text: '예상 가산세' }), E('th', { text: '메모' })])]));
    var rtb = E('tbody');
    r.risks.forEach(function (x) {
      var amt = x.amount || 0;
      var shown = amt > 0 ? won(amt) : (x.potentialAmount > 0 ? '0원 (미제출 시 ' + won(x.potentialAmount) + ')' : '0원');
      rtb.appendChild(E('tr', { class: amt > 0 ? 'hl' : '' }, [
        E('td', {}, [E('strong', { text: x.label })]),
        E('td', { class: 'small wrap', text: x.basis }),
        E('td', { class: 'num', text: won(x.potentialBase != null ? x.potentialBase : x.base) }),
        E('td', { class: 'num', text: (x.rate * 100).toFixed(1) + '%' }),
        E('td', { class: 'num strong', text: shown }),
        E('td', { class: 'small wrap', text: x.note })
      ]));
    });
    rtb.appendChild(E('tr', { class: 'total' }, [E('td', { text: '합계' }), E('td', { text: '' }), E('td', { text: '' }), E('td', { text: '' }), E('td', { class: 'num', text: won(r.riskTotal) }), E('td', { text: '현재 입력 기준 예상 가산세' })]));
    rt.appendChild(rtb);
    rw.appendChild(rt);

    var wb = $('#bizWarnings'); clear(wb);
    r.warnings.forEach(function (w) {
      wb.appendChild(E('div', { class: 'warn ' + (w.level === 'warn' ? 'warnlvl' : 'info'), text: w.text }));
    });
  }

  /* ─────────────── render: sticky, export ─────────────── */
  function renderSticky(r) {
    var bar = $('#stickyBar');
    if (!r || !state.datasets.length) { bar.hidden = true; return; }
    bar.hidden = false;
    $('#stickyTitle').textContent = '대조 차액 (장부 − 홈택스)';
    $('#stickyValue').textContent = won(r.totals.reconDiff) + ' · 원인 ' + r.problems.length + '건';
    $('#stickySub').textContent = '홈택스 우선 초안 ' + won(r.totals.hometaxDraftTotal) + ' / 장부 ' + won(r.totals.ledgerDraftTotal);
    bar.className = 'stickybar ' + (r.problems.length ? 'fail' : 'pass');
  }

  function renderExport(r) {
    var box = $('#exportSummary'); clear(box);
    if (!r) return;
    box.appendChild(E('p', { class: 'hint', text: '대조표·누락 의심·신고서 초안·계산서합계표 초안을 모두 내 PC에 CSV 파일로 저장합니다. 파일은 브라우저 메모리에서 만들어지며 어디에도 전송되지 않습니다.' }));
    var ul = E('ul', { class: 'bullets' });
    ul.appendChild(E('li', { text: '대조표: 5개 대조 범주 + 기타 매출 · 합계' }));
    ul.appendChild(E('li', { text: '누락 의심: 원인 태그 ' + r.problems.length + '건 (CSV)' }));
    ul.appendChild(E('li', { text: '신고서 초안: 별지 제19호서식 ①②③ 칸별 숫자 (' + (state.basis === 'hometax' ? '홈택스 우선' : '장부 기준') + ')' }));
    ul.appendChild(E('li', { text: '계산서합계표 초안: 매출처별 계산서 · 매입처별 계산서 · 매입처별 세금계산서' }));
    box.appendChild(ul);
  }

  function downloadCsv(name, text) {
    var blob = new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  /* ─────────────── render all ─────────────── */
  function renderAll() {
    var r = state.result;
    renderDatasets();
    renderIndustryCard();
    if (r) {
      renderTiles(r);
      renderReconTable(r);
      renderCategoryCards(r);
      renderProblems(r);
      renderDraft(r);
      renderSticky(r);
      renderExport(r);
    } else {
      renderSticky(null);
    }
    var hasData = state.datasets.length > 0;
    var sb = $('#sampleBanner');
    if (sb) sb.hidden = !(state.isSample && hasData);
    var counts = { recon: r ? r.problems.length : 0 };
    var badge = $('#tabReconBadge');
    if (badge) badge.textContent = hasData ? (r ? r.problems.length + '건' : '') : '';
  }

  /* ─────────────── tabs ─────────────── */
  function switchTab(name) {
    state.activeTab = name;
    $$('.tabbtn').forEach(function (b) {
      var on = b.dataset.tab === name;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
    ['data', 'biz', 'recon', 'missing', 'draft', 'export'].forEach(function (k) {
      var p = $('#panel-' + k);
      if (p) p.hidden = (k !== name);
    });
  }

  /* ─────────────── wire events ─────────────── */
  function wire() {
    $('#dsType').addEventListener('change', function () { state.pendingType = $('#dsType').value || null; });
    $('#btnSampleHero').addEventListener('click', loadSample);
    $('#btnSample').addEventListener('click', loadSample);
    $('#btnSampleToData').addEventListener('click', function () { switchTab('data'); var dz = $('#dropZone'); if (dz && dz.scrollIntoView) dz.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    $('#btnChooseFile').addEventListener('click', function () { $('#fileInput').click(); });
    $('#fileInput').addEventListener('change', function (ev) {
      Array.prototype.forEach.call(ev.target.files || [], readFile);
      ev.target.value = '';
    });
    var dz = $('#dropZone');
    dz.addEventListener('click', function () { $('#fileInput').click(); });
    dz.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); $('#fileInput').click(); } });
    ['dragenter', 'dragover'].forEach(function (evName) { dz.addEventListener(evName, function (ev) { ev.preventDefault(); dz.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (evName) { dz.addEventListener(evName, function (ev) { ev.preventDefault(); dz.classList.remove('over'); }); });
    dz.addEventListener('drop', function (ev) {
      var files = ev.dataTransfer && ev.dataTransfer.files;
      Array.prototype.forEach.call(files || [], readFile);
    });

    $('#btnPasteToggle').addEventListener('click', function () {
      var w = $('#pasteWrap'); w.classList.toggle('hidden');
      $('#btnPasteToggle').setAttribute('aria-expanded', w.classList.contains('hidden') ? 'false' : 'true');
    });
    $('#btnParsePaste').addEventListener('click', function () {
      var text = $('#pasteBox').value;
      if (!text.trim()) { $('#pasteMsg').textContent = '붙여넣은 내용이 없습니다.'; return; }
      var ds = addDatasetFromText(text, '붙여넣기 ' + new Date().toLocaleTimeString('ko-KR'), state.pendingType || null, 'paste');
      if (ds) { $('#pasteMsg').textContent = ds.records.length + '건 · 합계 ' + won(ds.total); recomputeAndRender(); }
    });

    $$('.tabbtn').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.dataset.tab); });
      b.addEventListener('keydown', function (ev) {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
        var tabs = $$('.tabbtn'); var i = tabs.indexOf(b);
        var ni = (i + (ev.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
        tabs[ni].focus(); switchTab(tabs[ni].dataset.tab);
      });
    });

    // business inputs → recompute live
    ['bizIndustry', 'bizUptae', 'bizJongmok', 'bizCode', 'bizPrevRevenue', 'bizBookkeeping', 'bizNew', 'bizCashOnly',
      'bizSmallOverride', 'bizBlended', 'subSales', 'subPurInv', 'subPurTax', 'lateMonth', 'bizAccountUsed', 'bizAccountUnused',
      'cashMissed', 'underReportAmount'].forEach(function (id) {
        var el = $('#' + id);
        if (!el) return;
        el.addEventListener('input', function () { recomputeAndRender(); });
        el.addEventListener('change', function () { recomputeAndRender(); });
      });

    $('#draftBasis').addEventListener('change', function () { if (!state.result) return; state.basis = $('#draftBasis').value; renderDraft(state.result); renderExport(state.result); });
    $('#diffOnly').addEventListener('change', function () { if (!state.result) return; state.diffOnly = $('#diffOnly').checked; renderCategoryCards(state.result); });

    $('#btnCsvRecon').addEventListener('click', function () { var c = ER.buildCsvs(state.result, state.basis); downloadCsv('면세사업장현황_대조표.csv', c.reconcile); });
    $('#btnCsvProblems').addEventListener('click', function () { var c = ER.buildCsvs(state.result, state.basis); downloadCsv('면세사업장현황_누락의심.csv', c.problems); });
    $('#btnCsvDraft').addEventListener('click', function () { var c = ER.buildCsvs(state.result, state.basis); downloadCsv('면세사업장현황_신고서초안.csv', c.draft); });
    $('#btnCsvSalesInv').addEventListener('click', function () { var c = ER.buildCsvs(state.result, state.basis); downloadCsv('매출처별_계산서합계표_초안.csv', c.salesInvoice); });
    $('#btnCsvPurInv').addEventListener('click', function () { var c = ER.buildCsvs(state.result, state.basis); downloadCsv('매입처별_계산서합계표_초안.csv', c.purchaseInvoice); });
    $('#btnCsvPurTax').addEventListener('click', function () { var c = ER.buildCsvs(state.result, state.basis); downloadCsv('매입처별_세금계산서합계표_초안.csv', c.purchaseTaxInvoice); });
    $('#btnJson').addEventListener('click', function () { var c = ER.buildCsvs(state.result, state.basis); var blob = new Blob([c.json], { type: 'application/json' }); var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = '면세사업장현황_결과.json'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500); });
    $('#btnPrint').addEventListener('click', function () {
      document.body.classList.add('printing-draft');
      var cleanup = function () { document.body.classList.remove('printing-draft'); window.removeEventListener('afterprint', cleanup); };
      window.addEventListener('afterprint', cleanup);
      try { window.print(); } finally { setTimeout(cleanup, 0); }
    });
    $('#stickyGo').addEventListener('click', function () { switchTab('recon'); var wb = $('#workbench'); if (wb) wb.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  }

  function init() {
    wire();
    syncBusinessInputs();
    switchTab('data');
    recomputeAndRender();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
