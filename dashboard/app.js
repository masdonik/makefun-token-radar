// Token Radar dashboard. Reads window.RADAR (data.js, written by main.ts from the same board as board.json)
// and draws three views: the board, the live-token peers it is valued against, and the method. No network.
(function () {
  'use strict';
  var D = window.RADAR;
  var M = D.model;
  var ROWS = D.rows;
  var BY = {};
  ROWS.forEach(function (r) { BY[r.s] = r; });

  // ---- state, kept in the URL hash so a view can be linked and reproduced
  var S = { tab: 'board', q: '', cat: '', chain: '', tags: [], sort: 'v', dir: -1, sel: ROWS.length ? ROWS[0].s : '', share: M.airdrop_share, lq: '' };
  function readHash() {
    var h = location.hash.replace(/^#/, '');
    if (!h) return;
    h.split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i < 0) return;
      var k = kv.slice(0, i);
      var v = decodeURIComponent(kv.slice(i + 1));
      if (k === 'tags') S.tags = v ? v.split(',') : [];
      else if (k === 'dir') S.dir = v === 'asc' ? 1 : -1;
      else if (k === 'share') S.share = Math.min(0.3, Math.max(0.01, parseFloat(v) || M.airdrop_share));
      else if (k === 'p') S.sel = v;
      else if (k in S) S[k] = v;
    });
  }
  function writeHash() {
    var parts = ['tab=' + S.tab];
    if (S.q) parts.push('q=' + encodeURIComponent(S.q));
    if (S.cat) parts.push('cat=' + encodeURIComponent(S.cat));
    if (S.chain) parts.push('chain=' + encodeURIComponent(S.chain));
    if (S.tags.length) parts.push('tags=' + encodeURIComponent(S.tags.join(',')));
    if (S.sort !== 'v' || S.dir !== -1) parts.push('sort=' + S.sort, 'dir=' + (S.dir === 1 ? 'asc' : 'desc'));
    if (S.share !== M.airdrop_share) parts.push('share=' + S.share);
    if (S.sel) parts.push('p=' + encodeURIComponent(S.sel));
    try { history.replaceState(null, '', '#' + parts.join('&')); } catch (e) { /* a file page may refuse */ }
  }

  // ---- helpers
  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? (k.slice(0, 5) === 'aria-' ? 'true' : '') : String(v));
    });
    (kids || []).forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return e;
  }
  function usd(n) {
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n.toFixed(a >= 100 ? 0 : 2);
  }
  function pct(n) { return n === null ? 'n/a' : (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(1) + '%'; }
  function ageText(d) {
    if (d === null) return 'unknown';
    if (d < 120) return d + 'd';
    if (d < 730) return Math.round(d / 30.4) + 'mo';
    return (d / 365).toFixed(1) + 'y';
  }
  function upside(r) { return (r.v * S.share / r.tvl) * 1000; }

  var TAGS = [['watchlist', 'On the watchlist'], ['below floor', 'Below the floor'], ['early', 'Early: under ' + M.early_days + ' days'], ['growing', 'TVL growing'], ['long untokened', 'Long untokened']];
  var SORTS = { rank: ['rank', 1], v: ['v', -1], tvl: ['tvl', -1], d7: ['d7', -1], age: ['age', -1], up: ['up', -1] };

  function filtered() {
    var q = S.q.trim().toLowerCase();
    var out = ROWS.filter(function (r) {
      if (S.cat && r.c !== S.cat) return false;
      if (S.chain && r.ch.indexOf(S.chain) < 0) return false;
      for (var i = 0; i < S.tags.length; i++) if (r.tags.indexOf(S.tags[i]) < 0) return false;
      if (q && (r.n + ' ' + r.c + ' ' + r.ch.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = S.sort;
    function val(r) { return key === 'up' ? upside(r) : key === 'rank' ? r.rank : r[key]; }
    out.sort(function (a, b) {
      var x = val(a), y = val(b);
      if (x === null) x = -Infinity;
      if (y === null) y = -Infinity;
      return x === y ? a.rank - b.rank : (x < y ? -1 : 1) * S.dir;
    });
    return out;
  }

  // ---- views
  var main = document.getElementById('main');
  function setTab(t) { S.tab = t; writeHash(); render(); }
  function drawTabs() {
    var nav = document.getElementById('tabs');
    nav.textContent = '';
    [['board', 'Board'], ['live', 'Live-token peers'], ['method', 'Method']].forEach(function (t) {
      nav.appendChild(h('button', { type: 'button', role: 'tab', 'aria-selected': S.tab === t[0], onclick: function () { setTab(t[0]); } }, [t[1]]));
    });
  }

  function stats() {
    var total = ROWS.reduce(function (a, r) { return a + r.v; }, 0);
    var covered = ROWS.filter(function (r) { return r.w; }).length;
    return h('div', { class: 'stats' }, [
      h('div', { class: 'stat ok' }, [h('b', { text: covered + ' / ' + D.watchlist }), h('span', { text: 'watchlist protocols covered' })]),
      h('div', { class: 'stat' }, [h('b', { text: String(ROWS.length) }), h('span', { text: 'protocols with no token recorded, ranked' })]),
      h('div', { class: 'stat' }, [h('b', { text: usd(total) }), h('span', { text: 'implied value across the board' })]),
      h('div', { class: 'stat' }, [h('b', { text: String(D.live.length) }), h('span', { text: 'live-token peers the values are read from' })]),
    ]);
  }

  function controls(rows) {
    var cats = {};
    var chains = {};
    ROWS.forEach(function (r) { cats[r.c] = (cats[r.c] || 0) + 1; r.ch.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; }); });
    function opts(map, all) {
      var keys = Object.keys(map).sort(function (a, b) { return map[b] - map[a] || (a < b ? -1 : 1); });
      return [h('option', { value: '', text: all })].concat(keys.slice(0, 40).map(function (k) { return h('option', { value: k, selected: S.cat === k || S.chain === k, text: k + ' (' + map[k] + ')' }); }));
    }
    var search = h('input', { id: 'q', type: 'search', placeholder: 'Name or category', value: S.q, 'aria-label': 'Search protocols' });
    search.addEventListener('input', function () { S.q = search.value; writeHash(); drawBoard(); });
    var cat = h('select', { id: 'cat', 'aria-label': 'Category', onchange: function (e) { S.cat = e.target.value; writeHash(); drawBoard(); } }, opts(cats, 'All categories'));
    var chain = h('select', { id: 'chain', 'aria-label': 'Chain', onchange: function (e) { S.chain = e.target.value; writeHash(); drawBoard(); } }, opts(chains, 'All chains'));
    var chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Signals' }, TAGS.map(function (t) {
      return h('button', {
        type: 'button', class: 'chip', 'aria-pressed': S.tags.indexOf(t[0]) >= 0,
        onclick: function () {
          var i = S.tags.indexOf(t[0]);
          if (i >= 0) S.tags.splice(i, 1); else S.tags.push(t[0]);
          writeHash(); drawBoard();
        },
      }, [t[1]]);
    }));
    var share = h('input', { id: 'share', type: 'range', min: 1, max: 30, step: 1, value: Math.round(S.share * 100), 'aria-label': 'Airdrop share of supply' });
    share.addEventListener('input', function () { S.share = share.value / 100; writeHash(); drawBoard(true); });
    var reset = h('button', { type: 'button', class: 'reset', onclick: function () { S.q = ''; S.cat = ''; S.chain = ''; S.tags = []; S.sort = 'v'; S.dir = -1; writeHash(); render(); } }, ['Reset filters']);
    return h('div', { class: 'controls' }, [
      h('label', { class: 'field' }, ['Search', search]),
      h('label', { class: 'field' }, ['Category', cat]),
      h('label', { class: 'field' }, ['Chain', chain]),
      h('div', { class: 'field' }, ['Signals', chips]),
      h('label', { class: 'field' }, ['Airdrop share of supply: ' + Math.round(S.share * 100) + '%', share]),
      reset,
      h('span', { class: 'count', id: 'count', 'aria-live': 'polite', text: rows.length + ' of ' + ROWS.length + ' rows' }),
    ]);
  }

  function th(label, key, num) {
    var cur = S.sort === key;
    return h('th', { scope: 'col', class: num ? 'num' : '', 'aria-sort': cur ? (S.dir === 1 ? 'ascending' : 'descending') : 'none' }, [
      h('button', {
        type: 'button', title: 'Sort by ' + label,
        onclick: function () {
          if (S.sort === key) S.dir = -S.dir; else { S.sort = key; S.dir = SORTS[key][1]; }
          writeHash(); drawBoard();
        },
      }, [label]),
    ]);
  }

  function tableOf(rows) {
    var max = Math.log(ROWS[0].v);
    var min = Math.log(ROWS[ROWS.length - 1].v);
    var body = rows.map(function (r) {
      var w = Math.max(3, ((Math.log(r.v) - min) / (max - min || 1)) * 100);
      var tr = h('tr', { tabindex: 0, 'aria-selected': S.sel === r.s, 'data-slug': r.s }, [
        h('td', { class: 'rank', text: String(r.rank) }),
        h('td', {}, [
          h('div', { class: 'pname' }, [r.n, r.w ? h('span', { class: 'badge w', text: 'watchlist' }) : null, r.tags.indexOf('early') >= 0 ? h('span', { class: 'badge e', text: 'early' }) : null]),
          h('div', { class: 'psub', text: r.c + ' · ' + r.ch.slice(0, 3).join(', ') + (r.ch.length > 3 ? ' +' + (r.ch.length - 3) : '') }),
        ]),
        h('td', { class: 'num', text: usd(r.tvl) }),
        h('td', { class: 'num ' + (r.d7 === null ? '' : r.d7 >= 0 ? 'pos' : 'neg'), text: pct(r.d7) }),
        h('td', { class: 'num', text: ageText(r.age) }),
        h('td', { class: 'valcell num' }, [h('div', { text: usd(r.v) }), h('div', { class: 'rng', text: usd(r.lo) + ' to ' + usd(r.hi) }), h('div', { class: 'bar' }, [h('i', { style: 'width:' + w.toFixed(1) + '%' })])]),
        h('td', { class: 'num', text: '$' + upside(r).toFixed(0) }),
      ]);
      function pick() { S.sel = r.s; writeHash(); drawBoard(true); }
      tr.addEventListener('click', pick);
      tr.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      return tr;
    });
    if (!rows.length) return h('div', { class: 'empty', text: 'No protocol matches these filters. Reset them to see the whole board.' });
    return h('div', { class: 'tablewrap' }, [
      h('table', {}, [
        h('caption', { class: 'psub', style: 'text-align:left;padding:8px 10px;caption-side:top', text: 'Protocols with no token recorded, ranked by implied value. Select a row for its model and farm plan.' }),
        h('thead', {}, [h('tr', {}, [th('#', 'rank', false), h('th', { scope: 'col', text: 'Protocol' }), th('TVL', 'tvl', true), th('7d', 'd7', true), th('Age', 'age', true), th('Implied value', 'v', true), th('Per $1k', 'up', true)])]),
        h('tbody', {}, body),
      ]),
    ]);
  }

  function factor(label, value, note) {
    return h('div', {}, [h('small', { text: label }), h('b', { text: value }), h('em', { text: note })]);
  }

  function detailOf(r) {
    if (!r) return h('aside', { class: 'card detail' }, [h('div', { class: 'empty', text: 'Select a protocol to see how it was valued and how to farm it.' })]);
    var peerLabel = r.peers + (r.peers === 1 ? ' peer' : ' peers') + (r.peers < M.shrink_k ? ', shrunk to its family' : '');
    var comps = r.comps.length
      ? h('table', { class: 'comps' }, [h('thead', {}, [h('tr', {}, [h('th', { text: 'Live-token peer' }), h('th', { text: 'Category' }), h('th', { class: 'num', text: 'TVL' }), h('th', { class: 'num', text: 'Market cap' }), h('th', { class: 'num', text: 'Cap / TVL' })])]),
          h('tbody', {}, r.comps.map(function (c) { return h('tr', {}, [h('td', { text: c.name }), h('td', { class: 'psub', text: c.cat }), h('td', { class: 'num', text: usd(c.tvl) }), h('td', { class: 'num', text: usd(c.mcap) }), h('td', { class: 'num', text: c.ratio.toFixed(2) })]); }))])
      : h('p', { class: 'psub', text: 'No live-token peer is close to this protocol, so the ratio comes from the whole universe.' });
    var plan = h('ol', { class: 'steps' }, r.steps.map(function (s) {
      return h('li', {}, [s.text, h('div', { class: 'tags' }, [h('span', { class: 'tag c', text: 'cost: ' + s.cost }), h('span', { class: 'tag', text: 'time: ' + s.time })])]);
    }));
    return h('aside', { class: 'card detail', 'aria-label': 'Detail for ' + r.n }, [
      h('h2', {}, [r.n, r.w ? h('span', { class: 'badge w', text: 'watchlist' }) : h('span', { class: 'badge', text: 'below floor' })]),
      h('div', { class: 'meta', text: '#' + r.rank + ' · ' + r.c + ' · ' + r.ch.slice(0, 4).join(', ') + (r.ch.length > 4 ? ' +' + (r.ch.length - 4) : '') + ' · no token recorded' }),
      h('div', { class: 'big', text: usd(r.v) }),
      h('div', { class: 'bigsub', text: 'implied value if its record stayed as it is. Peer band ' + usd(r.lo) + ' to ' + usd(r.hi) + '.' }),
      h('div', { class: 'fx' }, [
        factor('TVL', usd(r.tvl), 'from the snapshot'),
        factor('x Peer ratio', r.ratio.toFixed(2), peerLabel),
        factor('x Growth', r.gm.toFixed(2), pct(r.d7) + ' TVL in 7 days'),
        factor('x Age', r.am.toFixed(2), (r.ageKnown ? ageText(r.age) : 'age unknown, cohort median') + ' untokened'),
      ]),
      h('div', { class: 'upside' }, ['At ', h('b', { text: Math.round(S.share * 100) + '%' }), ' of supply to users pro rata to TVL, $1,000 deposited is worth about ', h('b', { text: '$' + upside(r).toFixed(0) }), '. A ranking aid, not a promise.']),
      h('h3', { text: 'What the number is read from' }),
      comps,
      h('h3', { text: 'Farm plan: ' + r.steps.length + ' steps' }),
      plan,
    ]);
  }

  function drawBoard(keepScroll, reveal) {
    var rows = filtered();
    var el = document.getElementById('boardgrid');
    if (!el) return;
    var sel = BY[S.sel];
    if (!sel || (rows.length && rows.indexOf(sel) < 0)) { sel = rows[0] || sel; if (sel) S.sel = sel.s; }
    var wrap = el.querySelector('.tablewrap');
    var top = wrap ? wrap.scrollTop : 0;
    el.textContent = '';
    el.appendChild(h('div', { class: 'card' }, [tableOf(rows)]));
    el.appendChild(detailOf(sel));
    var w2 = el.querySelector('.tablewrap');
    if (w2 && keepScroll) w2.scrollTop = top;
    var cur = el.querySelector('tr[aria-selected="true"]');
    if (w2 && cur && reveal) w2.scrollTop = Math.max(0, cur.offsetTop - 150);
    var cnt = document.getElementById('count');
    if (cnt) cnt.textContent = rows.length + ' of ' + ROWS.length + ' rows';
    var cs = document.getElementById('share');
    if (cs && cs.parentNode) cs.parentNode.firstChild.textContent = 'Airdrop share of supply: ' + Math.round(S.share * 100) + '%';
    writeHash();
  }

  function liveView() {
    var q = S.lq.trim().toLowerCase();
    var rows = D.live.filter(function (r) { return !q || (r.n + ' ' + r.c + ' ' + r.sym).toLowerCase().indexOf(q) >= 0; });
    var search = h('input', { type: 'search', placeholder: 'Name, symbol or category', value: S.lq, 'aria-label': 'Search live-token peers' });
    search.addEventListener('input', function () { S.lq = search.value; render(); document.querySelector('input[type=search]').focus(); });
    return h('section', {}, [
      h('div', { class: 'controls' }, [h('label', { class: 'field' }, ['Search', search]), h('span', { class: 'count', text: rows.length + ' of ' + D.live.length + ' live-token protocols' })]),
      h('div', { class: 'card' }, [h('div', { class: 'tablewrap' }, [h('table', {}, [
        h('caption', { class: 'psub', style: 'text-align:left;padding:8px 10px;caption-side:top', text: 'Protocols whose token already trades. Their market cap per dollar of TVL is the yardstick for the board; they are never ranked on it.' }),
        h('thead', {}, [h('tr', {}, [h('th', { text: 'Protocol' }), h('th', { text: 'Category' }), h('th', { class: 'num', text: 'TVL' }), h('th', { class: 'num', text: 'Market cap' }), h('th', { class: 'num', text: 'Cap / TVL' })])]),
        h('tbody', {}, rows.map(function (r) { return h('tr', {}, [h('td', { text: r.n + (r.sym ? ' (' + r.sym + ')' : '') }), h('td', { class: 'psub', text: r.c }), h('td', { class: 'num', text: usd(r.tvl) }), h('td', { class: 'num', text: usd(r.mcap) }), h('td', { class: 'num', text: r.ratio.toFixed(2) })]); })),
      ])])]),
    ]);
  }

  function methodView() {
    var kv = Object.keys(M).filter(function (k) { return k !== 'version'; }).map(function (k) { return [h('dt', { text: k }), h('dd', { text: String(M[k]) })]; });
    var flat = [];
    kv.forEach(function (p) { flat.push(p[0], p[1]); });
    var peers = D.peers.map(function (p) {
      return h('tr', {}, [h('td', { text: p.key }), h('td', { class: 'num', text: String(p.n) }), h('td', { class: 'num', text: p.raw === null ? 'none' : p.raw.toFixed(2) }), h('td', { class: 'num', text: p.ratio.toFixed(2) }), h('td', { class: 'num', text: p.low.toFixed(2) + ' to ' + p.high.toFixed(2) })]);
    });
    return h('section', { class: 'card prose' }, [
      h('h2', { text: 'How the radar values a protocol' }),
      h('p', { text: 'Every number comes from the sealed snapshot of DefiLlama’s protocol index (' + D.as_of + '): TVL, seven-day TVL change, category, chains, the day tracking began and whether a token is recorded. No protocol is named in the code; the same rule runs for all ' + D.universe + '.' }),
      h('div', { class: 'formula', text: 'implied value = TVL x peer ratio(category) x growth(7d change) x age(days with no token)' }),
      h('p', { text: 'Peer ratio: the median market cap per dollar of TVL among protocols of the same category whose token already trades (' + D.live.length + ' usable peers, ' + D.global_ratio + ' across all categories). A category with fewer than ' + M.shrink_k + ' peers is pulled toward its family, then toward the whole universe, so one outlier cannot set a price. The band on each row is the family’s spread around that median.' }),
      h('p', { text: 'Growth: the seven-day TVL change, clamped to ' + M.growth_floor + '% to +' + M.growth_cap + '%, moves the value by ' + M.growth_weight + ' of itself. Age: days since DefiLlama began tracking, with the multiplier rising from ' + M.age_floor + ' to ' + (M.age_floor + M.age_gain).toFixed(1) + ' (time constant ' + M.age_tau_days + ' days); a missing day uses the cohort median and is flagged.' }),
      h('h3', { text: 'Peer ratios by category' }),
      h('table', { class: 'comps' }, [h('thead', {}, [h('tr', {}, [h('th', { text: 'Category' }), h('th', { class: 'num', text: 'Peers' }), h('th', { class: 'num', text: 'Own median' }), h('th', { class: 'num', text: 'Used' }), h('th', { class: 'num', text: 'Band' })])]), h('tbody', {}, peers)]),
      h('h3', { text: 'Farm plans' }),
      h('p', { text: 'Each plan is built from the protocol’s own record: its category picks the action, its TVL the capital ($100 to $500), its chains the gas, its age and growth the holding window (30 to 60 days). Every step carries a cost and a time. The per-$1,000 figure assumes the share of supply on the slider goes to users pro rata to TVL; it ranks plans against each other and promises nothing.' }),
      h('h3', { text: 'What this does not claim' }),
      h('p', { text: 'The radar does not predict whether or when a token is issued, and “no token recorded” is DefiLlama’s record, not proof. Implied value is this entry’s own claim. Circulating market cap understates fully diluted value; the ratio is applied to TVL the same way for every row.' }),
      h('h3', { text: 'Constants' }),
      h('dl', { class: 'kv' }, flat),
    ]);
  }

  function render() {
    drawTabs();
    main.textContent = '';
    if (S.tab === 'live') main.appendChild(liveView());
    else if (S.tab === 'method') main.appendChild(methodView());
    else {
      var rows = filtered();
      main.appendChild(stats());
      main.appendChild(controls(rows));
      main.appendChild(h('div', { class: 'grid', id: 'boardgrid' }));
      drawBoard(false, true);
    }
    main.setAttribute('aria-busy', 'false');
    document.getElementById('foot').textContent = 'Snapshot ' + D.as_of + ' · ' + D.source + ' · model ' + M.version + ' · ' + D.universe + ' protocols read, ' + D.watchlist + ' on the watchlist floor of ' + usd(D.floor_usd) + '.';
  }

  readHash();
  if (!BY[S.sel] && ROWS.length) S.sel = ROWS[0].s;
  render();
})();
