/* Fool IQ Plotter — click any row in a Fool IQ financials table to chart it.
   Works on Income Statement, Balance Sheet, Cash Flow, Ratios and Growth.
   The tables are CSS-grid + ARIA roles (not <table> markup), and some
   sub-rows are loose cells, so parsing is role-based and order-based. */
(function () {
  'use strict';

  var MAX_SERIES = 6;
  var PALETTE = ['#5457d6', '#0e9594', '#e39b2d', '#d65076', '#4c9f70', '#3e7cb1'];

  /* ---------------- utils ---------------- */

  function txt(el) { return (el.textContent || '').replace(/\s+/g, ' ').trim(); }

  function parseValue(raw) {
    if (raw == null) return null;
    var s = String(raw).replace(/,/g, '').trim();
    if (!s || s === '—' || s === '-' || s === '–' || s.toUpperCase() === 'N/A') return null;
    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    var pct = /%$/.test(s);
    s = s.replace(/%$/, '').replace(/^\$/, '').trim();
    if (!/^-?\d*\.?\d+$/.test(s)) return null;
    var v = parseFloat(s);
    if (neg) v = -v;
    return { value: v, pct: pct };
  }

  function fmtNum(v, pct) {
    if (v == null || isNaN(v)) return '—';
    var sign = v < 0 ? '-' : '';
    var a = Math.abs(v);
    var out;
    if (a >= 1000) out = a.toLocaleString('en-US', { maximumFractionDigits: 0 });
    else if (a >= 100) out = a.toFixed(1).replace(/\.0$/, '');
    else if (a >= 10) out = a.toFixed(2).replace(/0$/, '').replace(/\.$/, '');
    else out = a.toFixed(2);
    return sign + out + (pct ? '%' : '');
  }

  function fmtAxis(v, pct) {
    if (v === 0) return '0';
    var a = Math.abs(v);
    var s;
    if (a >= 10000) s = (v / 1000).toFixed(a >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k';
    else if (a >= 1000) s = v.toLocaleString('en-US', { maximumFractionDigits: 0 });
    else if (a >= 1) s = String(Math.round(v * 10) / 10);
    else s = v.toFixed(2).replace(/0$/, '');
    return s + (pct ? '%' : '');
  }

  function periodKey(label, idx) {
    var s = String(label).trim();
    if (/^ttm$/i.test(s)) return 1e9; // trailing twelve months = most recent
    var q = s.match(/Q\s*([1-4])\s*(?:FY\s*)?(\d{4})/i) || s.match(/(\d{4})\s*Q\s*([1-4])/i);
    if (q) {
      var yr = q[2] ? parseInt(q[2], 10) : parseInt(q[1], 10);
      var qn = q[2] ? parseInt(q[1], 10) : parseInt(q[2], 10);
      return yr * 10 + qn;
    }
    var y = s.match(/(\d{4})/);
    if (y) return parseInt(y[1], 10) * 10 + 5; // annual sits mid-year
    return 5000 + idx; // unknown label: keep display order, after dated ones
  }

  function debounce(fn, ms) {
    var t = null;
    return function () { clearTimeout(t); t = setTimeout(fn, ms); };
  }

  function hexToRgba(hex, alpha) {
    var h = hex.replace('#', '');
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  /* ---------------- table discovery & parsing ---------------- */

  function LOG() {
    try { console.log.apply(console, ['[fiqp]'].concat(Array.prototype.slice.call(arguments))); } catch (e) {}
  }

  function regionContainer() {
    return document.querySelector('[aria-label="Financial data table"], [aria-label="Ratios table"], ' +
      '[aria-label="Estimates table"], [aria-label="Multiples table"], [aria-label$=" table"]');
  }

  /* Rows that should draw as lines in Auto mode even though their values are
     plain numbers: valuation multiples and named ratios/yields. */
  function ratioLabel(label) {
    return /ratio|yield|^\s*p\/|\bev\/|\bpeg\b/i.test(label || '');
  }

  function periodLike(s) { return /ttm|\d{4}/i.test(s || ''); }

  function makeRow(label, rawVals, els, hitEls) {
    var allEmpty = rawVals.every(function (v) { return v === ''; });
    if (!label && allEmpty) return null;   // spacer row
    if (allEmpty) return null;             // section header — not plottable
    var values = rawVals.map(parseValue);
    var pctCount = values.filter(function (v) { return v && v.pct; }).length;
    var numCount = values.filter(Boolean).length;
    if (numCount === 0) return null;       // nothing plottable in this row
    var isPct = numCount > 0 && pctCount >= numCount / 2;
    return {
      label: label,
      values: values.map(function (v) { return v ? v.value : null; }),
      isPct: isPct,
      lineKind: isPct || ratioLabel(label),
      els: els,
      hitEls: hitEls || els
    };
  }

  function finishParse(periods, rows) {
    if (periods.length && /^category$/i.test(periods[0])) periods = periods.slice(1);
    rows.forEach(function (r) {
      while (r.values.length < periods.length) r.values.push(null);
      if (r.values.length > periods.length) r.values.length = periods.length;
    });
    if (!periods.length || !rows.length) return null;
    return { periods: periods, rows: rows };
  }

  /* Strategy A: explicit ARIA roles (row / cell / columnheader), including
     loose-cell sub-rows chunked by column count. */
  function parseRoles(scope) {
    var items = scope.querySelectorAll('[role="columnheader"], [role="row"], [role="cell"], [role="gridcell"]');
    if (!items.length) return null;
    var periods = [];
    var rows = [];
    var consumed = new Set();
    var loose = [];

    function flushLoose() {
      var n = periods.length; // still includes the leading "Category" header
      if (!n) return;
      while (loose.length >= n) {
        var chunk = loose.splice(0, n);
        var r = makeRow(txt(chunk[0]), chunk.slice(1).map(txt), chunk, chunk);
        if (r) rows.push(r);
      }
    }

    function cellsOf(rowEl) {
      var cells = rowEl.querySelectorAll('[role="cell"], [role="gridcell"], [role="columnheader"]');
      if (cells.length) return Array.prototype.slice.call(cells);
      return Array.prototype.slice.call(rowEl.children);
    }

    Array.prototype.forEach.call(items, function (el) {
      if (consumed.has(el)) return;
      var role = el.getAttribute('role');
      if (role === 'columnheader') {
        if (!el.closest('[role="row"]')) periods.push(txt(el));
        consumed.add(el);
        return;
      }
      if (role === 'row') {
        flushLoose();
        var cells = cellsOf(el);
        cells.forEach(function (c) { consumed.add(c); });
        consumed.add(el);
        if (cells.length) {
          var r = makeRow(txt(cells[0]), cells.slice(1).map(txt), cells, [el].concat(cells));
          if (r) rows.push(r);
        }
        return;
      }
      if (el.closest('[role="row"]')) { consumed.add(el); return; }
      consumed.add(el);
      loose.push(el);
      if (periods.length && loose.length >= periods.length) flushLoose();
    });
    flushLoose();
    if (loose.length > 1) {
      var tail = loose.splice(0, loose.length);
      var rt = makeRow(txt(tail[0]), tail.slice(1).map(txt), tail, tail);
      if (rt) rows.push(rt);
    }
    return finishParse(periods, rows);
  }

  /* Strategy B: a native <table> (roles implicit, no role attributes). */
  function parseNativeTable(scope) {
    var tables = scope.querySelectorAll('table');
    for (var t = 0; t < tables.length; t++) {
      var table = tables[t];
      var headCells = table.querySelectorAll('thead th, thead td');
      var periods, bodyRows;
      if (headCells.length >= 3) {
        periods = Array.prototype.map.call(headCells, txt);
        bodyRows = table.querySelectorAll('tbody tr');
      } else {
        var allRows = table.querySelectorAll('tr');
        if (!allRows.length) continue;
        periods = Array.prototype.map.call(allRows[0].querySelectorAll('th, td'), txt);
        bodyRows = Array.prototype.slice.call(allRows, 1);
      }
      if (periods.length < 3 || (!/^category$/i.test(periods[0]) && !periodLike(periods[1]))) continue;
      var rows = [];
      Array.prototype.forEach.call(bodyRows, function (tr) {
        var cells = Array.prototype.slice.call(tr.querySelectorAll('th, td'));
        if (!cells.length) return;
        var r = makeRow(txt(cells[0]), cells.slice(1).map(txt), cells, [tr].concat(cells));
        if (r) rows.push(r);
      });
      var out = finishParse(periods.slice(), rows);
      if (out) return { data: out, anchor: table };
    }
    return null;
  }

  /* Strategy C: geometry — group leaf elements into rows by their on-screen
     position. Works whatever markup Fool uses, as long as it looks like a grid. */
  function parseGeometry(container) {
    if (!container) return null;
    var all = container.querySelectorAll('*');
    var leaves = [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.children.length) continue;
      var t = txt(el);
      if (!t || t.length > 60) continue;
      var rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      leaves.push({ el: el, text: t, top: rect.top, left: rect.left });
    }
    if (leaves.length < 20) return null;
    leaves.sort(function (a, b) { return (a.top - b.top) || (a.left - b.left); });
    var groups = [];
    leaves.forEach(function (lf) {
      var g = groups[groups.length - 1];
      if (g && Math.abs(g.top - lf.top) <= 5) g.cells.push(lf);
      else groups.push({ top: lf.top, cells: [lf] });
    });
    groups.forEach(function (g) { g.cells.sort(function (a, b) { return a.left - b.left; }); });
    var hi = -1;
    for (var i = 0; i < groups.length; i++) {
      if (groups[i].cells.length >= 3 && /^category$/i.test(groups[i].cells[0].text)) { hi = i; break; }
    }
    if (hi < 0) return null;
    var periods = groups[hi].cells.map(function (c) { return c.text; });
    var rows = [];
    for (var j = hi + 1; j < groups.length; j++) {
      var cells = groups[j].cells;
      if (cells.length < 2) continue;
      var els = cells.map(function (c) { return c.el; });
      var r = makeRow(cells[0].text, cells.slice(1).map(function (c) { return c.text; }), els, els);
      if (r) rows.push(r);
    }
    var out = finishParse(periods, rows);
    return out ? { data: out, anchor: container } : null;
  }

  function anchorContainer() {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    var cat = null, node;
    while ((node = walker.nextNode())) {
      if (!node.children.length && txt(node) === 'Category') { cat = node; break; }
    }
    if (!cat) return null;
    var p = cat.parentElement, best = p;
    for (var lvl = 0; lvl < 12 && p && p !== document.body; lvl++) {
      var n = p.querySelectorAll('*').length;
      if (n >= 300 && n <= 9000) { best = p; break; }
      if (n > 9000) break;
      best = p;
      p = p.parentElement;
    }
    return best;
  }

  function roleScope() {
    var region = regionContainer();
    if (region) return region;
    var headers = document.querySelectorAll('[role="columnheader"]');
    for (var i = 0; i < headers.length; i++) {
      if (txt(headers[i]) === 'Category') {
        var p = headers[i];
        while (p && p !== document.body) {
          if (p.querySelectorAll && p.querySelectorAll('[role="columnheader"]').length >= 3) return p;
          p = p.parentElement;
        }
      }
    }
    return document.body;
  }

  /* Try each strategy in order; returns {data, anchor} or null. */
  function parseAny() {
    var scope = roleScope();
    try {
      var a = parseRoles(scope);
      if (a) { LOG('parsed via roles:', a.periods.length, 'periods,', a.rows.length, 'rows'); return { data: a, anchor: scope }; }
    } catch (e) { LOG('roles strategy failed', e); }
    try {
      var b = parseNativeTable(regionContainer() || document);
      if (b) { LOG('parsed via native table:', b.data.periods.length, 'periods,', b.data.rows.length, 'rows'); return b; }
    } catch (e) { LOG('native strategy failed', e); }
    try {
      var c = parseGeometry(regionContainer() || anchorContainer());
      if (c) { LOG('parsed via geometry:', c.data.periods.length, 'periods,', c.data.rows.length, 'rows'); return c; }
    } catch (e) { LOG('geometry strategy failed', e); }
    return null;
  }

  /* Status pill — guarantees a visible signal that the script ran. */
  var pill = null;
  function showPill(msg, sticky) {
    if (!document.body) return;
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'fiqp-pill';
      pill.addEventListener('click', function () { if (pill) { pill.remove(); pill = null; } });
      document.body.appendChild(pill);
    }
    pill.textContent = msg;
    pill.style.opacity = '1';
    if (!sticky) {
      setTimeout(function () {
        if (pill) { pill.style.opacity = '0'; setTimeout(function () { if (pill) { pill.remove(); pill = null; } }, 450); }
      }, 5200);
    }
  }

  var missPillFor = '', readyPillFor = '';
  function maybeShowMissPill() {
    if (!/financials|growth|estimates|multiples/.test(location.pathname)) return;
    if (missPillFor === location.pathname) return;
    missPillFor = location.pathname;
    showPill('Fool IQ Plotter is on, but could not read this table — let Muse know', true);
  }
  function maybeShowReadyPill() {
    if (readyPillFor === location.pathname) return;
    readyPillFor = location.pathname;
    showPill('Fool IQ Plotter ready — click any row in the table to chart it', false);
  }

  /* Chronological ordering of columns (oldest -> newest), values re-aligned. */
  function chronologize(parsed) {
    var idx = parsed.periods.map(function (p, i) { return i; });
    idx.sort(function (a, b) { return periodKey(parsed.periods[a], a) - periodKey(parsed.periods[b], b); });
    return {
      periods: idx.map(function (i) { return parsed.periods[i]; }),
      rows: parsed.rows.map(function (r) {
        return { label: r.label, isPct: r.isPct, lineKind: r.lineKind, els: r.els, hitEls: r.hitEls, values: idx.map(function (i) { return r.values[i]; }) };
      })
    };
  }

  /* ---------------- state ---------------- */

  var state = {
    path: location.pathname,
    parsed: null,          // chronologized {periods, rows}
    selected: [],          // [{key, label, color}]
    mode: 'values',        // values | indexed | growth
    range: 'all',          // all | 10 | 5 | 3 | 1  (years, by period label)
    chartType: 'auto',     // auto | line | bar (auto: percentages as lines, nominals as bars)
    tickerKey: null,
    smooth: true,
    area: true,
    log: false,
    forcedIndexedNote: false
  };

  function rowKey(row, occurrence) { return row.label + '##' + occurrence; }

  function pageMeta() {
    var parts = location.pathname.split('/').filter(Boolean);
    var ticker = '';
    var ci = parts.indexOf('company');
    if (ci >= 0 && parts[ci + 2]) ticker = parts[ci + 2];
    var statement = 'Financials';
    var fi = parts.indexOf('financials');
    var segIdx = fi >= 0 ? fi : parts.indexOf('analysis');
    if (segIdx >= 0 && parts[segIdx + 1]) {
      statement = parts[segIdx + 1].split('-').map(function (w) {
        return w.charAt(0).toUpperCase() + w.slice(1);
      }).join(' ');
    }
    return { ticker: ticker, statement: statement };
  }

  /* ---------------- cross-tab selections (persisted per company) ---------------- */

  function tabSegment() {
    var parts = location.pathname.split('/').filter(Boolean);
    var fi = parts.indexOf('financials');
    if (fi >= 0 && parts[fi + 1]) return parts[fi + 1];
    var ai = parts.indexOf('analysis');
    if (ai >= 0 && parts[ai + 1]) return parts[ai + 1];
    if (parts.indexOf('growth') >= 0) return 'growth';
    return 'other';
  }
  var TAB_SHORT = { 'income-statement': 'IS', 'balance-sheet': 'BS', 'cash-flow': 'CF', 'ratios': 'Ratios', 'growth': 'Growth', 'estimates': 'Est', 'multiples': 'Mult' };
  function tabShort(seg) { return TAB_SHORT[seg] || 'Other'; }

  function tickerKey() {
    var parts = location.pathname.split('/').filter(Boolean);
    var ci = parts.indexOf('company');
    if (ci >= 0 && parts[ci + 1] && parts[ci + 2]) return parts[ci + 1] + ':' + parts[ci + 2];
    return 'unknown';
  }
  function storageKey() { return 'fiqp-sel:' + tickerKey(); }

  function selId(tab, label, occ) { return tab + '|' + label + '##' + occ; }
  function selIdForRow(row, occ) { return selId(tabSegment(), row.label, occ); }

  function findRow(label, occ) {
    if (!state.parsed) return null;
    var seen = -1;
    for (var i = 0; i < state.parsed.rows.length; i++) {
      if (state.parsed.rows[i].label === label) { seen++; if (seen === occ) return state.parsed.rows[i]; }
    }
    return null;
  }

  /* Refresh snapshots for selections that live on the current tab from the
     live table (data may have updated, or the annual/quarterly view changed). */
  function refreshSnapshots() {
    if (!state.parsed) return;
    var seg = tabSegment();
    state.selected.forEach(function (sel) {
      if (sel.tab !== seg) return;
      var occ = parseInt((String(sel.id).split('##')[1] || '0'), 10) || 0;
      var row = findRow(sel.label, occ);
      if (!row) return;
      sel.isPct = row.isPct;
      sel.lineKind = row.lineKind || seg === 'multiples';
      var vals = {};
      state.parsed.periods.forEach(function (p, i) { vals[p] = row.values[i]; });
      sel.values = vals;
    });
  }

  var storeReadyFor = null, storePendingFor = null;
  function storageAvailable() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }
  function validSelection(s) {
    return !!(s && typeof s.id === 'string' && typeof s.label === 'string' && typeof s.tab === 'string' &&
      s.values && typeof s.values === 'object');
  }
  function saveStore() {
    if (!storageAvailable() || storeReadyFor !== tickerKey()) return;
    var obj = {};
    obj[storageKey()] = state.selected;
    try { chrome.storage.local.set(obj); } catch (e) { LOG('save failed', e); }
  }
  function kickLoadStore() {
    var key = tickerKey();
    if (!storageAvailable()) { storeReadyFor = key; return; }
    if (storeReadyFor === key || storePendingFor === key) return;
    storePendingFor = key;
    try {
      chrome.storage.local.get(storageKey(), function (res) {
        storePendingFor = null;
        if (tickerKey() !== key) return; // navigated away meanwhile
        var stored = (res && Array.isArray(res[storageKey()])) ? res[storageKey()].filter(validSelection) : [];
        // legacy: Estimates selections used to be stored under tab 'other'
        if (tabSegment() === 'estimates') {
          stored.forEach(function (s) {
            if (s.tab === 'other') {
              s.tab = 'estimates';
              s.id = 'estimates|' + String(s.id).split('|').slice(1).join('|');
            }
          });
        }
        var storedIds = {};
        stored.forEach(function (s) { storedIds[s.id] = true; });
        // keep anything selected while the load was in flight
        var extras = state.selected.filter(function (s) { return !storedIds[s.id]; });
        state.selected = stored.concat(extras);
        storeReadyFor = key;
        refreshSnapshots();
        saveStore();
        renderChips();
        applyRowStyles();
        render();
      });
    } catch (e) { LOG('load failed', e); storePendingFor = null; storeReadyFor = key; }
  }

  /* Union of period labels across all selected series, chronological.
     TTM is anchored immediately after the latest ACTUAL period: with forward
     estimates (e.g. 2026-2030) in the mix, TTM is the current year, not the
     end of time. */
  var lastPeriods = [];
  function currentPeriods() {
    var seen = {}, ordered = [];
    state.selected.forEach(function (sel) {
      Object.keys(sel.values).forEach(function (p) {
        if (!seen[p]) { seen[p] = true; ordered.push(p); }
      });
    });
    var actualMax = -Infinity;
    state.selected.forEach(function (sel) {
      if (sel.tab === 'estimates') return;
      Object.keys(sel.values).forEach(function (p) {
        if (/^ttm$/i.test(p)) return;
        var k = periodKey(p, 0);
        if (k < 1e8 && k > actualMax) actualMax = k;
      });
    });
    var ttmKey = actualMax > -Infinity ? actualMax + 0.5 : 1e9;
    var idxOf = {};
    ordered.forEach(function (p, i) { idxOf[p] = i; });
    ordered.sort(function (a, b) {
      var ka = /^ttm$/i.test(a) ? ttmKey : periodKey(a, idxOf[a]);
      var kb = /^ttm$/i.test(b) ? ttmKey : periodKey(b, idxOf[b]);
      return ka - kb;
    });
    return ordered;
  }

  /* ---------------- panel UI ---------------- */

  var panel = null, chipsEl = null, chartWrap = null, noteEl = null, titleEl = null;

  function buildPanel() {
    panel = document.createElement('div');
    panel.id = 'fiqp-panel';
    panel.innerHTML =
      '<div class="fiqp-head">' +
        '<div class="fiqp-title-wrap">' +
          '<div class="fiqp-title"></div>' +
          '<div class="fiqp-subtitle">Click any row in the table to plot it &middot; up to ' + MAX_SERIES + ' at once &middot; selections carry across this company&rsquo;s tabs</div>' +
        '</div>' +
        '<div class="fiqp-actions">' +
          '<button type="button" class="fiqp-btn" data-act="png" title="Download the chart as a PNG image">PNG</button>' +
          '<button type="button" class="fiqp-btn" data-act="csv" title="Download the selected data as CSV">CSV</button>' +
          '<button type="button" class="fiqp-btn" data-act="clear" title="Remove all plotted metrics">Clear</button>' +
        '</div>' +
      '</div>' +
      '<div class="fiqp-chips"></div>' +
      '<div class="fiqp-controls">' +
        '<div class="fiqp-seg" data-seg="mode">' +
          '<button type="button" data-val="values" class="on">Values</button>' +
          '<button type="button" data-val="indexed">Indexed</button>' +
          '<button type="button" data-val="growth">Growth</button>' +
        '</div>' +
        '<div class="fiqp-seg" data-seg="range">' +
          '<button type="button" data-val="all" class="on">All</button>' +
          '<button type="button" data-val="10">10Y</button>' +
          '<button type="button" data-val="5">5Y</button>' +
          '<button type="button" data-val="3">3Y</button>' +
          '<button type="button" data-val="1">1Y</button>' +
        '</div>' +
        '<div class="fiqp-seg" data-seg="type">' +
          '<button type="button" data-val="auto" class="on">Auto</button>' +
          '<button type="button" data-val="line">Line</button>' +
          '<button type="button" data-val="bar">Bars</button>' +
        '</div>' +
        '<label class="fiqp-toggle"><input type="checkbox" data-tog="smooth" checked><span>Smooth</span></label>' +
        '<label class="fiqp-toggle"><input type="checkbox" data-tog="area" checked><span>Area</span></label>' +
        '<label class="fiqp-toggle"><input type="checkbox" data-tog="log"><span>Log scale</span></label>' +
      '</div>' +
      '<div class="fiqp-chartwrap">' +
        '<div class="fiqp-empty">Click a row in the table below &mdash; revenue, margins, EPS, anything &mdash;<br>and it will appear here as a chart.</div>' +
      '</div>' +
      '<div class="fiqp-note"></div>';

    titleEl = panel.querySelector('.fiqp-title');
    chipsEl = panel.querySelector('.fiqp-chips');
    chartWrap = panel.querySelector('.fiqp-chartwrap');
    noteEl = panel.querySelector('.fiqp-note');

    panel.addEventListener('click', function (e) {
      var segBtn = e.target.closest('.fiqp-seg button');
      if (segBtn) {
        var seg = segBtn.parentElement.getAttribute('data-seg');
        segBtn.parentElement.querySelectorAll('button').forEach(function (b) { b.classList.remove('on'); });
        segBtn.classList.add('on');
        if (seg === 'mode') state.mode = segBtn.getAttribute('data-val');
        if (seg === 'range') state.range = segBtn.getAttribute('data-val');
        if (seg === 'type') state.chartType = segBtn.getAttribute('data-val');
        render();
        return;
      }
      var actBtn = e.target.closest('.fiqp-btn');
      if (actBtn) {
        var act = actBtn.getAttribute('data-act');
        if (act === 'clear') { clearSelection(); }
        if (act === 'png') { exportPNG(); }
        if (act === 'csv') { exportCSV(); }
        return;
      }
      var chip = e.target.closest('.fiqp-chip');
      if (chip) { toggleRow(chip.getAttribute('data-id'), true); }
    });

    panel.addEventListener('change', function (e) {
      var tog = e.target.closest('[data-tog]');
      if (!tog) return;
      var name = tog.getAttribute('data-tog');
      state[name] = tog.checked;
      render();
    });
  }

  function renderChips() {
    if (!state.selected.length) { chipsEl.innerHTML = ''; return; }
    var seg = tabSegment();
    chipsEl.innerHTML = state.selected.map(function (s) {
      var foreign = s.tab !== seg;
      return '<button type="button" class="fiqp-chip" data-id="' + String(s.id).replace(/"/g, '&quot;') + '" ' +
        'style="--c:' + s.color + '" title="Remove from chart">' +
        '<span class="fiqp-dot"></span>' + s.label.replace(/</g, '&lt;') +
        (foreign ? '<span class="fiqp-chip-tab">' + tabShort(s.tab) + '</span>' : '') +
        '<span class="fiqp-x">&times;</span></button>';
    }).join('');
  }

  /* ---------------- selection ---------------- */

  function applyRowStyles() {
    if (!state.parsed) return;
    var byId = {};
    state.selected.forEach(function (s) { byId[s.id] = s.color; });
    state.parsed.rows.forEach(function (row, i) {
      var key = selIdForRow(row, occurrenceOf(row, i));
      var color = byId[key];
      row.els.forEach(function (el, j) {
        if (color) {
          el.style.boxShadow = 'inset 0 0 0 2px ' + color;
          el.style.backgroundColor = hexToRgba(color, j === 0 ? 0.10 : 0.06);
        } else {
          el.style.boxShadow = '';
          el.style.backgroundColor = '';
        }
      });
      var labelEl = row.els[0];
      if (labelEl) {
        labelEl.style.cursor = 'pointer';
        labelEl.title = color ? 'Click to remove from chart' : 'Click to plot this row';
      }
    });
  }

  function occurrenceOf(row, idx) {
    // count how many earlier rows share this label
    var n = 0;
    for (var i = 0; i < idx; i++) if (state.parsed.rows[i].label === row.label) n++;
    return n;
  }

  function toggleRow(id, fromChip) {
    var ix = state.selected.findIndex(function (s) { return s.id === id; });
    if (ix >= 0) {
      state.selected.splice(ix, 1);
    } else {
      if (state.selected.length >= MAX_SERIES) {
        flashNote('Up to ' + MAX_SERIES + ' metrics at once — remove one to add another.');
        return;
      }
      // a new selection must come from a row on this page
      var seg = tabSegment();
      if (id.indexOf(seg + '|') !== 0) return;
      var rest = id.slice(seg.length + 1);
      var occ = parseInt((rest.split('##')[1] || '0'), 10) || 0;
      var label = rest.split('##')[0];
      var row = findRow(label, occ);
      if (!row) return;
      var used = state.selected.map(function (s) { return s.color; });
      var color = PALETTE.filter(function (c) { return used.indexOf(c) < 0; })[0] || PALETTE[state.selected.length % PALETTE.length];
      var vals = {};
      state.parsed.periods.forEach(function (p, i) { vals[p] = row.values[i]; });
      state.selected.push({ id: id, tab: seg, label: row.label, color: color, isPct: row.isPct, lineKind: row.lineKind || seg === 'multiples', values: vals });
    }
    saveStore();
    renderChips();
    applyRowStyles();
    render();
  }

  function clearSelection() {
    state.selected = [];
    saveStore();
    renderChips();
    applyRowStyles();
    render();
  }

  var noteTimer = null;
  function flashNote(msg) {
    noteEl.textContent = msg;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () { setDefaultNote(); }, 3200);
  }

  function setDefaultNote() {
    if (!state.parsed) { noteEl.textContent = ''; return; }
    var meta = pageMeta();
    var base = 'In millions of the reported currency, except per-share and ratio items.';
    var crossTab = state.selected.some(function (s) { return s.tab !== tabSegment(); });
    noteEl.textContent = state.forcedIndexedNote
      ? 'These metrics use very different scales, so they are shown indexed (first period = 100) to compare their shapes honestly.'
      : base + (meta.ticker ? '  ·  ' + meta.ticker + ' ' + meta.statement : '') +
        (crossTab ? '  ·  Includes series from other tabs — selections are saved for this company.' : '');
  }

  /* ---------------- data transform & axes ---------------- */

  function transformSeries(sel, vals) {
    if (state.mode === 'indexed') {
      var base = null;
      for (var i = 0; i < vals.length; i++) { if (vals[i] != null && vals[i] !== 0) { base = vals[i]; break; } }
      return {
        unit: 'idx',
        values: vals.map(function (v) { return (v == null || base == null) ? null : (v / base) * 100; })
      };
    }
    if (state.mode === 'growth') {
      return {
        unit: 'pct',
        values: vals.map(function (v, i) {
          if (i === 0 || v == null || vals[i - 1] == null || vals[i - 1] === 0) return null;
          return ((v - vals[i - 1]) / Math.abs(vals[i - 1])) * 100;
        })
      };
    }
    return { unit: sel.isPct ? 'pct' : 'num', values: vals.slice() };
  }

  /* Decide axis assignment: returns {series:[{...s, axis:0|1, unit}], axes:[{unit},{unit?}], forcedIndexed} */
  function periodYear(label) {
    var m = /(\d{4})/.exec(label);
    return m ? parseInt(m[1], 10) : null;
  }

  function planSeries() {
    var periods = currentPeriods();
    if (state.range !== 'all') {
      // Anchor the window on ACTUAL periods; periods that exist only in
      // estimates are the future tail and always stay.
      var inActual = {}, inEst = {};
      state.selected.forEach(function (sel) {
        Object.keys(sel.values).forEach(function (p) {
          (sel.tab === 'estimates' ? inEst : inActual)[p] = true;
        });
      });
      var estOnly = {};
      Object.keys(inEst).forEach(function (p) { if (!inActual[p]) estOnly[p] = true; });
      var anchorYrs = periods.filter(function (p) { return !estOnly[p]; })
        .map(periodYear).filter(function (y) { return y != null; });
      if (!anchorYrs.length) anchorYrs = periods.map(periodYear).filter(function (y) { return y != null; });
      if (anchorYrs.length) {
        var maxY = Math.max.apply(null, anchorYrs);
        var minY = maxY - parseInt(state.range, 10) + 1;
        var filtered = periods.filter(function (p) {
          var y = periodYear(p);
          return y == null || estOnly[p] || y >= minY;   // TTM and undated periods always stay
        });
        if (filtered.length) periods = filtered;
      }
    }
    lastPeriods = periods;
    function build(selList) {
      return selList.map(function (s) {
        var aligned = periods.map(function (p) { return s.values[p] != null ? s.values[p] : null; });
        var t = transformSeries(s, aligned);
        var lk = s.lineKind != null ? s.lineKind : (s.isPct || s.tab === 'multiples' || ratioLabel(s.label));
        return { id: s.id, label: s.label, color: s.color, unit: t.unit, values: t.values, raw: aligned, isPct: s.isPct, lineKind: lk };
      });
    }
    var picked = build(state.selected);

    state.forcedIndexedNote = false;
    if (state.mode !== 'values' || picked.length < 2) {
      return { series: picked.map(function (p) { p.axis = 0; return p; }), axes: [{ unit: picked.length ? picked[0].unit : 'num' }] };
    }
    var pcts = picked.filter(function (p) { return p.unit === 'pct'; });
    var nums = picked.filter(function (p) { return p.unit === 'num'; });
    if (pcts.length && nums.length) {
      // check whether the num group itself needs splitting -> would need 3 axes
      if (needsSplit(nums)) {
        state.forcedIndexedNote = true;
        var saved = state.mode; state.mode = 'indexed';
        var re = build(state.selected);
        re.forEach(function (p) { p.unit = 'idx'; p.axis = 0; });
        state.mode = saved;
        setDefaultNote();
        return { series: re, axes: [{ unit: 'idx' }] };
      }
      picked.forEach(function (p) { p.axis = p.unit === 'pct' ? 1 : 0; });
      return { series: picked, axes: [{ unit: 'num' }, { unit: 'pct' }] };
    }
    if (nums.length && needsSplit(nums)) {
      var maxes = nums.map(maxAbs);
      var big = Math.max.apply(null, maxes);
      nums.forEach(function (p) { p.axis = (maxAbs(p) <= big / 40) ? 1 : 0; });
      picked.forEach(function (p) { if (p.axis == null) p.axis = 0; });
      return { series: picked, axes: [{ unit: 'num' }, { unit: 'num' }] };
    }
    picked.forEach(function (p) { p.axis = 0; });
    return { series: picked, axes: [{ unit: picked.length ? picked[0].unit : 'num' }] };
  }

  function maxAbs(s) {
    var m = 0;
    s.values.forEach(function (v) { if (v != null) m = Math.max(m, Math.abs(v)); });
    return m;
  }

  function needsSplit(nums) {
    if (nums.length < 2) return false;
    var maxes = nums.map(maxAbs).filter(function (m) { return m > 0; });
    if (maxes.length < 2) return false;
    return Math.max.apply(null, maxes) / Math.min.apply(null, maxes) > 40;
  }

  function niceStep(range) {
    var raw = range / 4;
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var norm = raw / mag;
    var step;
    if (norm >= 5) step = 5; else if (norm >= 2.5) step = 2.5; else if (norm >= 2) step = 2; else if (norm >= 1) step = 1; else step = 0.5;
    return step * mag;
  }

  function makeScale(values, opts) {
    var min = Infinity, max = -Infinity;
    values.forEach(function (v) { if (v != null) { min = Math.min(min, v); max = Math.max(max, v); } });
    if (min === Infinity) { min = 0; max = 1; }
    if (opts.log) {
      var lo = Math.floor(Math.log10(Math.max(min, 1e-9)));
      var hi = Math.ceil(Math.log10(Math.max(max, 1e-9)));
      if (hi <= lo) hi = lo + 1;
      var lticks = [];
      for (var e = lo; e <= hi; e++) lticks.push(Math.pow(10, e));
      return { log: true, lo: lo, hi: hi, ticks: lticks,
        map: function (v) { return (Math.log10(Math.max(v, 1e-9)) - lo) / (hi - lo); } };
    }
    if (opts.bars) { min = Math.min(min, 0); max = Math.max(max, 0); }
    if (min === max) { max = min + 1; }
    var pad = (max - min) * 0.08;
    var dmin = opts.bars && min === 0 ? 0 : min - pad;
    var dmax = opts.bars && max === 0 ? 0 : max + pad;
    var step = niceStep(dmax - dmin);
    dmin = Math.floor(dmin / step) * step;
    dmax = Math.ceil(dmax / step) * step;
    var ticks = [];
    for (var t = dmin; t <= dmax + step * 0.001; t += step) ticks.push(Math.round(t * 1e9) / 1e9);
    return { log: false, min: dmin, max: dmax, ticks: ticks,
      map: function (v) { return (v - dmin) / (dmax - dmin); } };
  }

  /* ---------------- chart rendering ---------------- */

  var lastPlan = null;

  function smoothPath(pts) {
    if (pts.length < 3 || !state.smooth) {
      return pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ');
    }
    var d = 'M' + pts[0][0].toFixed(1) + ',' + pts[0][1].toFixed(1);
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      var c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
      var c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += 'C' + c1x.toFixed(1) + ',' + c1y.toFixed(1) + ' ' + c2x.toFixed(1) + ',' + c2y.toFixed(1) + ' ' + p2[0].toFixed(1) + ',' + p2[1].toFixed(1);
    }
    return d;
  }

  function render() {
    if (!panel) return;
    var meta = pageMeta();
    titleEl.textContent = (meta.ticker ? meta.ticker + ' · ' : '') + meta.statement;
    if (!state.selected.length) {
      chartWrap.innerHTML = '<div class="fiqp-empty">Click a row in the table below &mdash; revenue, margins, EPS, anything &mdash;<br>and it will appear here as a chart.</div>';
      lastPlan = null;
      setDefaultNote();
      return;
    }
    var plan = planSeries();
    lastPlan = plan;
    setDefaultNote();

    var W = Math.max(chartWrap.clientWidth || 720, 320);
    var H = 360;
    var hasRight = plan.axes.length > 1;
    var mL = 58, mR = hasRight ? 58 : 20, mT = 16, mB = 32;
    var pw = W - mL - mR, ph = H - mT - mB;
    var periods = lastPeriods;
    var n = periods.length;
    // per-series render type: Auto draws percentages as lines, nominals as bars
    plan.series.forEach(function (s) {
      s.rtype = state.chartType === 'auto' ? ((state.mode === 'growth' || s.lineKind) ? 'line' : 'bar') : state.chartType;
    });
    var barSeries = plan.series.filter(function (s) { return s.rtype === 'bar'; });
    barSeries.forEach(function (s, i) { s.barSlot = i; });
    var logOK = state.log && state.mode === 'values' && plan.series.every(function (s) {
      return s.rtype === 'line' && s.values.every(function (v) { return v == null || v > 0; });
    });

    var scales = plan.axes.map(function (ax, ai) {
      var vals = [];
      plan.series.forEach(function (s) { if (s.axis === ai) vals = vals.concat(s.values); });
      var axisBars = plan.series.some(function (s) { return s.axis === ai && s.rtype === 'bar'; });
      return makeScale(vals, { log: logOK && ai === 0, bars: axisBars });
    });

    function X(i) { return mL + (n === 1 ? pw / 2 : (i / (n - 1)) * pw); }
    function Y(ai, v) { var sc = scales[ai]; return mT + ph - sc.map(v) * ph; }

    var out = [];
    out.push('<svg class="fiqp-svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" font-family="-apple-system, BlinkMacSystemFont, \'Segoe UI\', Roboto, Helvetica, Arial, sans-serif">');
    out.push('<defs>');
    plan.series.forEach(function (s, i) {
      out.push('<linearGradient id="fiqp-g' + i + '" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0%" stop-color="' + s.color + '" stop-opacity="0.22"/>' +
        '<stop offset="100%" stop-color="' + s.color + '" stop-opacity="0.01"/></linearGradient>');
    });
    out.push('</defs>');

    // gridlines + y labels (left axis from its scale; right axis mirrored)
    scales.forEach(function (sc, ai) {
      var anchor = ai === 0 ? 'end' : 'start';
      var lx = ai === 0 ? mL - 9 : W - mR + 9;
      sc.ticks.forEach(function (t) {
        var y = Y(ai, t);
        if (y < mT - 1 || y > mT + ph + 1) return;
        var zero = Math.abs(t) < 1e-12;
        if (ai === 0) {
          out.push('<line x1="' + mL + '" y1="' + y + '" x2="' + (W - mR) + '" y2="' + y + '" stroke="' + (zero ? '#c9cbdd' : '#e9e9f2') + '" stroke-width="1"' + (zero ? '' : ' stroke-dasharray="3 4"') + '/>');
        }
        out.push('<text x="' + lx + '" y="' + (y + 3.5) + '" font-size="11" fill="#8a8fa3" text-anchor="' + anchor + '">' + fmtAxis(t, plan.axes[ai].unit === 'pct') + (plan.axes[ai].unit === 'idx' && ai === 0 ? '' : '') + '</text>');
      });
    });

    // x labels
    var stepLbl = Math.max(1, Math.ceil(n / 10));
    periods.forEach(function (p, i) {
      if (i % stepLbl !== 0 && i !== n - 1) return;
      out.push('<text x="' + X(i) + '" y="' + (H - 10) + '" font-size="11" fill="#8a8fa3" text-anchor="middle">' + String(p).replace(/</g, '&lt;') + '</text>');
    });

    if (barSeries.length) {
      var groupW = (pw / n) * 0.62;
      var barW = groupW / barSeries.length;
      barSeries.forEach(function (s) {
        var zeroY = Y(s.axis, 0);
        s.values.forEach(function (v, i) {
          if (v == null) return;
          var y = Y(s.axis, v);
          var x = X(i) - groupW / 2 + s.barSlot * barW;
          var top = Math.min(y, zeroY), hgt = Math.max(Math.abs(zeroY - y), 1);
          out.push('<rect x="' + x.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + Math.max(barW - 2, 1).toFixed(1) + '" height="' + hgt.toFixed(1) + '" rx="2.5" fill="' + s.color + '" fill-opacity="0.88"/>');
        });
      });
    }
    {
      plan.series.filter(function (s) { return s.rtype === 'line'; }).forEach(function (s) {
        var si = plan.series.indexOf(s);
        // split into runs of non-null points
        var runs = [], cur = [];
        s.values.forEach(function (v, i) { if (v == null) { if (cur.length) runs.push(cur); cur = []; } else cur.push(i); });
        if (cur.length) runs.push(cur);
        var baseY = scales[s.axis].log ? mT + ph : Y(s.axis, Math.max(0, scales[s.axis].min || 0));
        runs.forEach(function (run) {
          var pts = run.map(function (i) { return [X(i), Y(s.axis, s.values[i])]; });
          if (state.area && run.length > 1) {
            var areaD = smoothPath(pts) + 'L' + pts[pts.length - 1][0].toFixed(1) + ',' + baseY.toFixed(1) + ' L' + pts[0][0].toFixed(1) + ',' + baseY.toFixed(1) + ' Z';
            out.push('<path d="' + areaD + '" fill="url(#fiqp-g' + si + ')" stroke="none"/>');
          }
          if (pts.length === 1) {
            out.push('<circle cx="' + pts[0][0] + '" cy="' + pts[0][1] + '" r="4" fill="' + s.color + '"/>');
          } else {
            out.push('<path class="fiqp-line" pathLength="1" d="' + smoothPath(pts) + '" fill="none" stroke="' + s.color + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>');
          }
        });
        // last point dot + value
        for (var i = s.values.length - 1; i >= 0; i--) {
          if (s.values[i] != null) {
            var lx2 = X(i), ly2 = Y(s.axis, s.values[i]);
            out.push('<circle cx="' + lx2 + '" cy="' + ly2 + '" r="3.6" fill="#fff" stroke="' + s.color + '" stroke-width="2.4"/>');
            out.push('<text x="' + Math.min(lx2, W - mR - 2) + '" y="' + Math.max(ly2 - 10, 10) + '" font-size="11.5" font-weight="600" fill="' + s.color + '" text-anchor="end">' + fmtNum(s.values[i], s.unit === 'pct') + (s.unit === 'idx' ? '' : '') + '</text>');
            break;
          }
        }
      });
    }

    // hover overlay pieces
    out.push('<line class="fiqp-cross" x1="0" y1="' + mT + '" x2="0" y2="' + (mT + ph) + '" stroke="#b9bcd4" stroke-width="1" style="opacity:0"/>');
    plan.series.forEach(function (s, si) {
      out.push('<circle class="fiqp-hdot" data-si="' + si + '" r="4.4" fill="#fff" stroke="' + s.color + '" stroke-width="2.4" style="opacity:0"/>');
    });
    out.push('<rect class="fiqp-hoverzone" x="' + mL + '" y="' + mT + '" width="' + pw + '" height="' + ph + '" fill="transparent"/>');
    out.push('</svg>');
    out.push('<div class="fiqp-tip" style="opacity:0"></div>');

    chartWrap.innerHTML = out.join('');
    attachHover(plan, { X: X, Y: Y, mL: mL, mR: mR, mT: mT, ph: ph, W: W });
  }

  function attachHover(plan, g) {
    var svg = chartWrap.querySelector('svg');
    var tip = chartWrap.querySelector('.fiqp-tip');
    var cross = chartWrap.querySelector('.fiqp-cross');
    var dots = chartWrap.querySelectorAll('.fiqp-hdot');
    var zone = chartWrap.querySelector('.fiqp-hoverzone');
    if (!svg || !zone) return;
    var periods = lastPeriods;
    var n = periods.length;

    zone.addEventListener('mousemove', function (e) {
      var rect = svg.getBoundingClientRect();
      var mx = e.clientX - rect.left;
      var frac = (mx - g.mL) / (rect.width - g.mL - g.mR);
      var i = Math.round(frac * (n - 1));
      i = Math.max(0, Math.min(n - 1, i));
      var x = g.X(i);
      cross.setAttribute('x1', x); cross.setAttribute('x2', x);
      cross.style.opacity = '1';
      var rowsHtml = '';
      plan.series.forEach(function (s, si) {
        var d = dots[si];
        var v = s.values[i];
        if (v == null) { d.style.opacity = '0'; }
        else {
          d.setAttribute('cx', x); d.setAttribute('cy', g.Y(s.axis, v));
          d.style.opacity = '1';
        }
        rowsHtml += '<div class="fiqp-tiprow"><span class="fiqp-dot" style="background:' + s.color + '"></span>' +
          '<span class="fiqp-tiplabel">' + s.label.replace(/</g, '&lt;') + '</span>' +
          '<span class="fiqp-tipval">' + fmtNum(v, s.unit === 'pct') + '</span></div>';
      });
      tip.innerHTML = '<div class="fiqp-tiphead">' + String(periods[i]).replace(/</g, '&lt;') + '</div>' + rowsHtml;
      tip.style.opacity = '1';
      var tipW = tip.offsetWidth || 190;
      var left = x + 16;
      if (left + tipW > g.W - 4) left = x - tipW - 16;
      tip.style.left = left + 'px';
      tip.style.top = '18px';
    });
    zone.addEventListener('mouseleave', function () {
      cross.style.opacity = '0';
      tip.style.opacity = '0';
      dots.forEach(function (d) { d.style.opacity = '0'; });
    });
  }

  /* ---------------- exports ---------------- */

  function download(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
  }

  function fileBase() {
    var meta = pageMeta();
    return (meta.ticker || 'fool-iq') + '-' + meta.statement.replace(/\s+/g, '-').toLowerCase();
  }

  function exportCSV() {
    if (!lastPlan || !lastPeriods.length) { flashNote('Plot at least one row first.'); return; }
    var periods = lastPeriods;
    var lines = [['Period'].concat(lastPlan.series.map(function (s) { return '"' + s.label.replace(/"/g, '""') + '"'; })).join(',')];
    periods.forEach(function (p, i) {
      var cells = [p];
      lastPlan.series.forEach(function (s) { cells.push(s.raw[i] == null ? '' : s.raw[i]); });
      lines.push(cells.join(','));
    });
    download(new Blob([lines.join('\n')], { type: 'text/csv' }), fileBase() + '.csv');
  }

  function exportPNG() {
    var svg = chartWrap.querySelector('svg');
    if (!svg) { flashNote('Plot at least one row first.'); return; }
    var clone = svg.cloneNode(true);
    clone.querySelectorAll('.fiqp-cross, .fiqp-hdot, .fiqp-hoverzone').forEach(function (el) { el.remove(); });
    clone.querySelectorAll('path').forEach(function (p) { p.removeAttribute('style'); p.removeAttribute('class'); });
    var w = parseInt(svg.getAttribute('width'), 10), h = parseInt(svg.getAttribute('height'), 10);
    var bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('x', '0'); bg.setAttribute('y', '0');
    bg.setAttribute('width', w); bg.setAttribute('height', h);
    bg.setAttribute('fill', '#ffffff');
    clone.insertBefore(bg, clone.firstChild);
    var str = new XMLSerializer().serializeToString(clone);
    var img = new Image();
    img.onload = function () {
      var canvas = document.createElement('canvas');
      canvas.width = w * 2; canvas.height = h * 2;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(function (blob) { if (blob) download(blob, fileBase() + '.png'); }, 'image/png');
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(str);
  }

  /* ---------------- wiring ---------------- */

  function attachRowHandlers() {
    if (!state.parsed) return;
    state.parsed.rows.forEach(function (row, i) {
      var key = selIdForRow(row, occurrenceOf(row, i));
      (row.hitEls || row.els).forEach(function (el) {
        if (el.__fiqpBound) return;
        el.__fiqpBound = true;
        el.addEventListener('click', function (e) {
          // a click on a cell bubbles up to its row element, which is also
          // bound — handle each physical click exactly once
          if (e.__fiqpHandled) return;
          e.__fiqpHandled = true;
          // let the site's own highlight happen too; ours is additive
          toggleRow(key, false);
        });
      });
    });
  }

  function fingerprint(parsed) {
    return parsed.periods.join('|') + '::' + parsed.rows.map(function (r) { return r.label; }).join('|');
  }

  var lastFingerprint = '';

  function init() {
    if (!/(financials|growth|analysis)/.test(location.pathname)) return false;
    var found;
    try { found = parseAny(); }
    catch (e) {
      LOG('parse error', e);
      showPill('Fool IQ Plotter hit an error: ' + e.message + ' (click to dismiss)', true);
      return false;
    }
    if (!found) { maybeShowMissPill(); return false; }
    var anchor = found.anchor;
    var parsed = chronologize(found.data);
    var fp = fingerprint(parsed);
    if (!panel) buildPanel();
    if (panel.parentElement !== anchor.parentElement || panel.nextElementSibling !== anchor) {
      anchor.before(panel);
    }
    maybeShowReadyPill();
    if (fp !== lastFingerprint) {
      state.parsed = parsed;
      state.tickerKey = tickerKey();
      lastFingerprint = fp;
      kickLoadStore();
      refreshSnapshots();
      saveStore();
      attachRowHandlers();
      renderChips();
      applyRowStyles();
      render();
    } else {
      state.parsed = parsed;
      attachRowHandlers();
      applyRowStyles();
    }
    return true;
  }

  function resetForNavigation() {
    var newKey = tickerKey();
    var keyChanged = state.tickerKey && state.tickerKey !== newKey;
    state.path = location.pathname;
    state.tickerKey = newKey;
    if (keyChanged) {
      state.selected = [];
      storeReadyFor = null;
    }
    state.parsed = null;
    lastFingerprint = '';
    if (panel) { renderChips(); }
  }

  var rescan = debounce(function () {
    if (location.pathname !== state.path) resetForNavigation();
    init();
  }, 250);

  function boot() {
    init();
    var obs = new MutationObserver(rescan);
    obs.observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('resize', debounce(function () { render(); }, 200));
    setInterval(function () {
      if (location.pathname !== state.path) { resetForNavigation(); init(); }
    }, 1000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
