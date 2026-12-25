'use strict';
const $ = s => document.querySelector(s);
const app = $('#app');
const KEY = 'land-auction-key';
let memKey = null;
const getKey = () => { try { return localStorage.getItem(KEY) || memKey; } catch { return memKey; } };
const setKey = k => { memKey = k; try { k ? localStorage.setItem(KEY, k) : localStorage.removeItem(KEY); } catch {} };

/** Build an element. Text always goes in as text, so names can't inject HTML. */
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
}
const coins = n => `${n} coin${n === 1 ? '' : 's'}`;
const say = t => { $('#say').textContent = t; };

// ---------- connection ----------
let ws, me = null, retry = 0, screen = 'boot', want = null, invite = null, g = null, picked = null, top20 = null, stopped = false, opened = false, notice = '';
const roomFromUrl = () => (/^#join-([0-9a-f]{10})$/.exec(location.hash) || [])[1] || null;
let joining = roomFromUrl();
const send = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

function connect() {
  ws = new WebSocket(window.LAND_SERVER || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/play`);
  const mine = ws;
  ws.onopen = () => {
    opened = true; retry = 0; $('#net').hidden = true;
    const k = getKey();
    if (k) send({ t: 'hello', key: k }); else show('home');
    send({ t: 'top' });
  };
  ws.onmessage = e => receive(JSON.parse(e.data));
  ws.onclose = () => {
    if (mine !== ws || stopped || asleep) return;
    net(opened ? 'Connection lost. Reconnecting…' : 'Waking the server up. This can take a minute…');
    setTimeout(connect, Math.min(8000, 700 * 2 ** retry++));
  };
}
function net(t) { const n = $('#net'); n.textContent = t; n.hidden = false; }

function receive(m) {
  switch (m.t) {
    case 'beat': return send({ t: 'beat' });
    case 'welcome':
      if (m.key) setKey(m.key);
      welcomed = true;
      break;
    case 'unknown': setKey(null); me = null; show('home'); break;
    case 'me':
      me = m.me;
      if (welcomed) { welcomed = false; setTimeout(afterSignIn, 60); }
      else if (screen === 'home') show('home');
      else if (screen === 'match' && g) drawMatch();
      break;
    case 'top': top20 = m.rows; if (screen === 'home') drawTop(); break;
    case 'queue': if (screen === 'wait' && !invite) { const q = $('#others'); if (q) q.textContent = m.online === 1 ? 'You are the only player online right now.' : `${m.online} players online.`; } break;
    case 'room': invite = m.code; show('wait'); break;
    case 'noroom': notice = 'That invite has expired. Ask your friend for a new link.'; show('home'); break;
    case 'match': onMatch(m); break;
    case 'replaced': stopped = true; app.replaceChildren(h('div', { class: 'wait' }, h('h1', null, 'Opened somewhere else'), h('p', null, 'This player is now active in another tab or device.'), h('button', { class: 'btn go', onclick: () => location.reload() }, 'Play here'))); break;
    case 'error': { const e = $('#account').open ? $('#acc-msg') : $('#err'); if (e) e.textContent = m.text; break; }
  }
}
let welcomed = false;
/** Signed in or back online: pick up what the player was doing. */
function afterSignIn() {
  if (g && g.fresh) return; // the server has just sent the match we are in
  if (g && g.phase !== 'over') { g = null; notice = 'That match ended while you were disconnected.'; }
  if (joining) { send({ t: 'join', code: joining }); joining = null; history.replaceState(null, '', location.pathname); show('home'); return; }
  if (want) { const w = want; want = null; go(w); return; }
  if (screen !== 'match') show('home');
}

function go(what) {
  if (!me) {
    const input = $('#name'), name = input ? input.value.trim() : '';
    if (name.length < 2) { $('#err').textContent = 'Enter a name first, 2 to 16 characters.'; input.focus(); return; }
    want = what === 'joinlater' ? null : what;
    return send({ t: 'register', name });
  }
  notice = ''; invite = null; g = null;
  if (what === 'find') { want = 'find'; sound(0); show('wait'); }
  send({ t: what });
}

// ---------- screens ----------
let waitTick;
function show(s) {
  screen = s;
  clearInterval(waitTick);
  if (s !== 'match') document.title = 'Land Auction';
  if (s === 'home') home(); else if (s === 'wait') wait();
}

const DEMO = [0, 0, null, 1, 1, null, 0, 0, 1, null, 'x', 0, null, 1, 1, null, 0, 'x', null, 1, 0, 0, null, null, null];

function home() {
  const typed = $('#name') ? $('#name').value : '';
  const board = h('div', { class: 'board demo', 'aria-hidden': 'true' });
  board.append(drawBoard(DEMO, 0, [[0, 1, 6, 7, 11, 16, 21, 20], [3, 4, 8, 13, 14, 19]], null));
  const left = h('section', null,
    h('h1', null, 'Land Auction'),
    h('p', { class: 'lead' }, 'Say what you’ll bid. Mean it, or don’t. The biggest connected territory wins.'),
    h('div', { class: 'play' },
      !me && h('div', null, h('label', { for: 'name' }, 'Your name'), h('input', { id: 'name', maxlength: 16, autocomplete: 'nickname', value: typed })),
      h('p', { id: 'err', class: 'err', role: 'alert', hidden: false }, notice),
      joining
        ? h('button', { class: 'btn go', onclick: () => go('joinlater') }, 'Join your friend')
        : h('button', { class: 'btn go', onclick: () => go('find') }, 'Find a match'),
      h('div', { class: 'two' },
        h('button', { class: 'btn', onclick: () => go('invite') }, 'Invite a friend'),
        h('button', { class: 'btn', onclick: () => go('practice') }, 'Play the computer')),
      h('p', { class: 'soft' }, 'Only matches from Find a match change your score.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn quiet', onclick: () => $('#rules').showModal() }, 'How to play'),
        me && h('button', { class: 'btn quiet', onclick: openAccount }, 'Your player'))));
  const right = h('section', null, me ? standing() : board, h('div', { id: 'top' }));
  app.replaceChildren(h('div', { class: 'home' }, left, right));
  const n = $('#name');
  if (n) n.addEventListener('keydown', e => { if (e.key === 'Enter') go(joining ? 'joinlater' : 'find'); });
  drawTop();
}

function meter(rating, info) {
  const pct = info.next ? Math.max(3, Math.min(100, ((rating - info.from) / (info.next.at - info.from)) * 100)) : 100;
  return h('div', { class: 'meter', 'aria-hidden': 'true' }, h('i', { style: `width:${pct}%` }));
}
function standing() {
  const t = me.tierInfo;
  return h('div', { class: 'standing' },
    h('div', { class: 'head' },
      h('div', null, h('b', null, me.name), h('div', { class: 'big' }, t.name)),
      h('div', { class: 'stat' }, h('strong', { class: 'big' }, String(me.rating)), h('span', null, me.rank ? `score, rank ${me.rank}` : 'score'))),
    meter(me.rating, t),
    h('p', null, t.next ? `${t.next.at - me.rating} more to reach ${t.next.name}.` : 'You hold the highest title.'),
    h('p', { class: 'soft' }, me.games
      ? `${me.wins} won, ${me.losses} lost${me.draws ? `, ${me.draws} drawn` : ''}. Best streak ${me.bestStreak}. Highest score ${me.peak}.`
      : 'Win your first match to get on the leaderboard.'));
}
function drawTop() {
  const box = $('#top');
  if (!box) return;
  if (!top20 || !top20.length) return box.replaceChildren();
  box.replaceChildren(h('h2', { style: 'font-size:1.3rem;margin-top:28px' }, 'Leaderboard'),
    h('table', null,
      h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Player'), h('th', { class: 'n' }, 'Wins'), h('th', { class: 'n' }, 'Score'))),
      h('tbody', null, top20.slice(0, 10).map((p, i) => h('tr', { class: p.you ? 'me' : null },
        h('td', null, String(i + 1)), h('td', null, p.name + ' ', h('span', { class: 'soft' }, p.tier)),
        h('td', { class: 'n' }, String(p.wins)), h('td', { class: 'n' }, String(p.rating)))))));
}

function wait() {
  const began = Date.now(), clock = h('span', null, '0:00');
  waitTick = setInterval(() => { const s = Math.floor((Date.now() - began) / 1000); clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 500);
  const sweep = h('div', { class: 'sweep', 'aria-hidden': 'true' }, Array.from({ length: 10 }, (_, i) => h('i', { style: `--d:${(i % 5) + Math.floor(i / 5)}` })));
  const cancel = h('button', { class: 'btn', onclick: () => { want = null; invite = null; send({ t: 'cancel' }); show('home'); } }, 'Cancel');
  if (invite) {
    const url = `${location.origin}${location.pathname}#join-${invite}`;
    const field = h('input', { class: 'link', readonly: true, value: url, 'aria-label': 'Invite link', onfocus: e => e.target.select() });
    const copy = h('button', { class: 'btn go', onclick: async () => { try { await navigator.clipboard.writeText(url); copy.textContent = 'Copied'; } catch { field.focus(); } } }, 'Copy link');
    app.replaceChildren(h('div', { class: 'wait' }, h('h1', null, 'Invite a friend'), h('p', null, 'Send this link. The match starts when they open it. Keep this page open.'), field, h('div', { class: 'row' }, copy, cancel)));
  } else {
    app.replaceChildren(h('div', { class: 'wait' }, sweep, h('h1', null, 'Finding a match'),
      h('p', null, clock, ` waiting. Looking for someone near your score of ${me ? me.rating : 1000}, then wider.`),
      h('p', { id: 'others', class: 'soft' }, ''),
      h('div', { class: 'row' }, cancel, h('button', { class: 'btn quiet', onclick: () => { want = null; go('practice'); } }, 'Play the computer instead'))));
  }
}

// ---------- board ----------
const NS = 'http://www.w3.org/2000/svg';
let pid = 0;
/** Draws the land as a survey map: joined plots lose the line between them. */
function drawBoard(b, you, big, focus) {
  const id = 'p' + pid++, S = 100, out = [];
  const col = o => (o === you ? 'you' : 'them');
  const at = (r, c) => (r < 0 || c < 0 || r > 4 || c > 4 ? undefined : b[r * 5 + c]);
  out.push(`<defs>${[['you', 45], ['them', -45]].map(([n, a]) => `<pattern id="${id}${n}" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(${a})"><rect width="14" height="14" style="fill:var(--${n})"/><rect width="4" height="14" style="fill:var(--${n}-2)"/></pattern>`).join('')}</defs>`);
  b.forEach((o, i) => {
    const x = (i % 5) * S, y = Math.floor(i / 5) * S;
    const fill = o === null ? 'var(--land)' : o === 'x' ? 'var(--void)' : `url(#${id}${col(o)})`;
    out.push(`<rect x="${x}" y="${y}" width="100.5" height="100.5" style="fill:${fill}"/>`);
    if (o === 'x') out.push(`<path d="M${x + 34} ${y + 34}l32 32m0-32l-32 32" style="stroke:var(--soft);stroke-width:5;fill:none"/>`);
  });
  for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) {
    const o = at(r, c), owned = v => v === 0 || v === 1;
    for (const [n, d] of [[at(r, c + 1), `M${(c + 1) * S} ${r * S}v100`], [at(r + 1, c), `M${c * S} ${(r + 1) * S}h100`]]) {
      if (n === undefined || (owned(o) && n === o)) continue;
      const hard = owned(o) || owned(n);
      out.push(`<path d="${d}" style="stroke:var(--${hard ? 'ink' : 'landline'});stroke-width:${hard ? 4 : 2};${hard ? '' : 'stroke-dasharray:8 6;'}fill:none;stroke-linecap:square"/>`);
    }
  }
  big.forEach((cells, seat) => {
    if (!cells.length) return;
    const top = Math.min(...cells), x = (top % 5) * S + 50, y = Math.floor(top / 5) * S + 50;
    out.push(`<text x="${x}" y="${y + 17}" text-anchor="middle" style="font:800 48px Archivo,sans-serif;fill:var(--on-${col(seat)})">${cells.length}</text>`);
  });
  if (focus !== null && focus !== undefined) out.push(`<rect x="${(focus % 5) * S + 7}" y="${Math.floor(focus / 5) * S + 7}" width="86" height="86" rx="5" style="fill:none;stroke:var(--ink);stroke-width:8"/>`);
  out.push('<rect x="0" y="0" width="500" height="500" rx="6" style="fill:none;stroke:var(--ink);stroke-width:6"/>');
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-6 -6 512 512');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = out.join(''); // numbers and fixed names only, never player text
  return svg;
}

// ---------- match ----------
let panelKey = '', ends = 0, total = 1, raf;
function onMatch(m) {
  const isNew = screen !== 'match' || !g;
  g = m; g.fresh = true; want = null; invite = null;
  setTimeout(() => { if (g === m) g.fresh = false; }, 300);
  ends = Date.now() + m.left; total = m.total || 1;
  if (isNew) {
    screen = 'match'; clearInterval(waitTick); panelKey = ''; picked = null;
    app.replaceChildren(h('div', { class: 'match' },
      h('div', { class: 'seat them', id: 'them' }), h('div', { class: 'board', id: 'board' }), h('div', { class: 'seat you', id: 'you' }),
      h('div', { class: 'panel', id: 'panel' }),
      h('div', null, h('div', { class: 'foot' }, h('button', { class: 'btn quiet', onclick: () => $('#rules').showModal() }, 'How to play'), leaveButton()),
        h('details', null, h('summary', null, 'Past rounds'), h('ol', { class: 'log', id: 'log' })))));
    scrollTo(0, 0);
    if (m.phase !== 'over') { sound(1); say(`Match found. You are playing ${m.them.name}.`); }
    cancelAnimationFrame(raf); tick();
  }
  drawMatch();
}

function leaveButton() {
  let armed = false;
  const b = h('button', { class: 'btn quiet', id: 'leave', onclick: () => {
    if (g.phase === 'over') return show('home');
    if (!armed) { armed = true; b.textContent = 'Leave and lose the match?'; setTimeout(() => { armed = false; b.textContent = 'Leave match'; }, 4000); return; }
    send({ t: 'resign' });
  } }, 'Leave match');
  return b;
}

function tick() {
  if (screen !== 'match') return;
  const c = $('#clock');
  if (c && g.phase !== 'over') {
    const left = Math.max(0, ends - Date.now());
    c.firstChild.style.transform = `scaleX(${left / total})`;
    c.classList.toggle('low', left < 6000 && g.phase !== 'reveal');
  }
  raf = requestAnimationFrame(tick);
}

const myTurn = () => g.chooser === g.you;
function drawMatch() {
  const you = g.you, op = 1 - you;
  if (g.phase !== 'choose') picked = null;
  const seat = (el, name, sub, i) => $(el).replaceChildren(
    h('div', { style: 'min-width:0' }, h('b', null, name), h('small', null, sub)),
    h('div', { class: 'stat' }, h('strong', null, String(g.groups[i].length)), h('span', null, 'largest land')),
    h('div', { class: 'stat' }, h('strong', null, String(g.coins[i])), h('span', null, 'coins')));
  const t = g.them;
  const habit = t.claims >= 10 ? `bluffs ${Math.round((100 * t.bluffs) / t.claims)}%` : null;
  seat('#them', t.name, t.away ? 'Disconnected, waiting 30 seconds' : t.rating == null ? 'Practice opponent' : [`${t.tier} ${t.rating}`, habit].filter(Boolean).join(', '), op);
  seat('#you', `${me ? me.name : 'You'} (you)`, me ? `${me.tier} ${me.rating}` : '', you);

  // Keep the board buttons between updates so keyboard focus survives.
  const pick = g.phase === 'choose' && myTurn(), box = $('#board');
  if (!box.querySelector('.cells')) box.append(h('div', { class: 'cells' }, Array.from({ length: 25 }, (_, i) => h('button', { type: 'button', onclick: () => { if (g.phase === 'choose' && myTurn() && g.board[i] === null) { picked = i; paintBoard(); drawPanel(); } } }))));
  box.classList.toggle('pick', pick);
  paintBoard();
  drawPanel();
  $('#log').replaceChildren(...g.log.slice().reverse().map(r => h('li', null, `${r.round}. ${describe(r)}`)));
  const lv = $('#leave');
  if (g.phase === 'over') lv.hidden = true;
  document.title = g.phase === 'over' ? 'Land Auction' : needsMe() ? 'Your move | Land Auction' : 'Land Auction';
}
const needsMe = () => (g.phase === 'choose' && myTurn()) || (g.phase === 'offer' && !myTurn()) || (g.phase === 'bid' && !g.locked[g.you]);

function paintBoard() {
  const box = $('#board'), old = box.querySelector('svg');
  const focus = g.phase === 'over' ? null : picked ?? g.cell;
  const svg = drawBoard(g.board, g.you, g.groups, focus);
  old ? old.replaceWith(svg) : box.prepend(svg);
  const pick = g.phase === 'choose' && myTurn();
  box.querySelectorAll('.cells button').forEach((b, i) => {
    const o = g.board[i];
    b.disabled = !pick || o !== null;
    b.setAttribute('aria-label', `Row ${Math.floor(i / 5) + 1}, column ${(i % 5) + 1}, ${o === null ? 'open' : o === 'x' ? 'crossed out' : o === g.you ? 'yours' : 'theirs'}${i === focus ? ', selected' : ''}`);
  });
}

function describe(r) {
  const n = r.chooser === g.you ? 'You' : g.them.name, them = g.them.name;
  if (r.kind === 'deal') return `${n} bought the plot for an offer of ${r.offer}.`;
  const who = r.winner === null ? 'Tie, plot lost' : r.winner === g.you ? 'You won it' : `${them} won it`;
  return `${n} claimed ${r.claim}, bid ${r.bids[r.chooser]}. ${r.chooser === g.you ? them : 'You'} bid ${r.bids[1 - r.chooser]}. ${who}.`;
}

/** A coin picker: minus, number, plus, and a slider. */
function picker(label, max, value, onchange, min = 0) {
  let v = Math.max(min, Math.min(max, value));
  const out = h('output', null, String(v));
  const range = h('input', { type: 'range', min, max, value: v, 'aria-label': label });
  const set = n => { v = Math.max(min, Math.min(max, n)); out.textContent = v; range.value = v; less.disabled = v <= min; more.disabled = v >= max; onchange(v); };
  const less = h('button', { type: 'button', class: 'btn', 'aria-label': `${label}: one less`, onclick: () => set(v - 1) }, '−');
  const more = h('button', { type: 'button', class: 'btn', 'aria-label': `${label}: one more`, onclick: () => set(v + 1) }, '+');
  range.addEventListener('input', () => set(+range.value));
  const box = h('div', null, h('div', { class: 'num-l' }, label), h('div', { class: 'num' }, less, out, more, range));
  set(v);
  return box;
}

const draft = { claim: 2, offer: 0 };
function drawPanel() {
  // Redraw only when the situation changes, so a half-set bid is not wiped.
  const key = [g.round, g.phase, g.locked[g.you], g.phase === 'choose' && picked !== null, g.phase === 'over' && !!g.score].join();
  if (key === panelKey) return;
  const newRound = panelKey.split(',')[0] !== String(g.round);
  panelKey = key;
  const p = $('#panel'), them = g.them.name, mine = g.coins[g.you];
  const clock = h('div', { class: 'clock', id: 'clock', 'aria-hidden': 'true' }, h('i'));
  const put = (...k) => { p.replaceChildren(...k.flat().filter(Boolean)); const t = p.querySelector('h2'); if (t) say(t.textContent); };

  if (g.phase === 'over') return put(result());
  if (g.phase === 'reveal') return put(clock, reveal());

  if (g.phase === 'choose') {
    if (!myTurn()) return put(clock, h('h2', null, `${them} is choosing a plot`), h('p', { class: 'soft' }, 'They will announce a bid. Decide whether you believe it.'));
    if (newRound) { draft.claim = Math.min(2, mine); draft.offer = 0; }
    if (picked === null) return put(clock, h('h2', null, 'Pick a plot to auction'), h('p', { class: 'soft' }, 'Tap any open plot on the map.'));
    const offerBox = h('div');
    const drawOffer = () => offerBox.replaceChildren(draft.offer
      ? picker(`Offer ${them} coins to skip the auction`, mine, draft.offer, v => { draft.offer = v; }, 1)
      : h('button', { type: 'button', class: 'btn quiet', onclick: () => { draft.offer = Math.min(3, mine); drawOffer(); } }, 'Add an offer to skip the auction'));
    drawOffer();
    return put(clock, h('h2', null, 'What will you claim to bid?'),
      picker('Your claim, true or not', mine, draft.claim, v => { draft.claim = v; }),
      mine > 0 && offerBox,
      h('button', { class: 'btn go', onclick: e => { if (picked === null) return; e.target.disabled = true; send({ t: 'choose', cell: picked, claim: draft.claim, offer: draft.offer }); } }, 'Announce it'));
  }

  if (g.phase === 'offer') {
    if (myTurn()) return put(clock, h('h2', null, `You offered ${coins(g.offer)}`), h('p', { class: 'soft' }, `Waiting for ${them} to accept or refuse.`));
    const ans = accept => () => { p.querySelectorAll('.btn').forEach(b => { b.disabled = true; }); send({ t: 'answer', accept }); };
    return put(clock, h('h2', null, `${them} offers you ${coins(g.offer)}`),
      h('p', null, `Take the coins and they get the marked plot. Refuse and it goes to auction, where they claim they will bid ${g.claim}.`),
      h('div', { class: 'pair' }, h('button', { class: 'btn', onclick: ans(false) }, 'Refuse'), h('button', { class: 'btn', onclick: ans(true) }, `Take ${g.offer}`)));
  }

  // bidding
  const claimLine = myTurn() ? `You claimed ${g.claim}` : `${them} claims they will bid ${g.claim}`;
  if (g.locked[g.you]) return put(clock, h('h2', null, 'Bid sealed'), h('p', null, `You bid ${g.myBid}${g.myRead ? ` and called ${g.myRead}` : ''}. Waiting for ${them}.`));
  let amount = Math.min(myTurn() ? g.claim : 1, mine), read = null;
  const seal = h('button', { class: 'btn go', disabled: !myTurn(), onclick: () => { seal.disabled = true; send({ t: 'bid', amount, read }); } }, myTurn() ? 'Seal bid' : 'Choose truth or bluff first');
  const calls = ['truth', 'bluff'].map(r => h('button', { type: 'button', class: 'btn toggle', 'aria-pressed': 'false', onclick: () => {
    read = r; calls.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.r === r))); seal.disabled = false; seal.textContent = 'Seal bid';
  }, 'data-r': r }, r === 'truth' ? 'Truth' : 'Bluff'));
  put(clock, h('h2', null, claimLine),
    !myTurn() && h('div', { class: 'pair', role: 'group', 'aria-label': 'Is the claim true?' }, calls),
    picker(myTurn() ? 'Your real bid' : 'Your bid', mine, amount, v => { amount = v; }), seal);
}

function reveal() {
  const r = g.last, them = g.them.name, iChose = r.chooser === g.you;
  const next = h('button', { class: 'btn', onclick: () => { next.disabled = true; next.textContent = g.them.rating == null ? 'Next round' : `Waiting for ${them}`; send({ t: 'next' }); } }, 'Next round');
  if (r.kind === 'deal') return [h('h2', null, iChose ? `${them} took the deal` : 'You took the deal'), h('p', null, iChose ? `The plot is yours for ${coins(r.offer)}.` : `You gain ${coins(r.offer)}. ${them} gets the plot.`), next];
  const head = r.winner === null ? 'Tied. The plot is lost' : r.winner === g.you ? 'You win the plot' : `${them} wins the plot`;
  const truth = r.honest ? 'told the truth' : 'bluffed';
  const chooser = iChose ? 'You' : them, reader = iChose ? them : 'You';
  const call = `${chooser} claimed ${r.claim} and ${truth}. ${reader} called ${r.read}: `;
  const gain = r.readRight !== iChose; // did the side bet go my way?
  return [h('h2', null, head),
    h('div', { class: 'vs' }, h('div', { class: 'y' }, h('span', null, 'You bid'), h('strong', null, String(r.bids[g.you]))), h('div', { class: 't' }, h('span', null, `${them} bid`), h('strong', null, String(r.bids[1 - g.you])))),
    h('p', null, call, h('b', { class: gain ? 'up' : 'down' }, r.paid ? `${gain ? 'you gain' : 'you pay'} ${coins(r.paid)}.` : 'no coins left to pay.')), next];
}

function result() {
  const { winner, reason, sizes } = g.result, them = g.them.name, won = winner === g.you;
  const a = sizes[g.you], b = sizes[1 - g.you];
  const why = {
    land: `Your largest land is ${a}. Theirs is ${b}.`,
    second: `Largest lands are level at ${a}, so the second largest decided it.`,
    coins: `The land is level, so leftover coins decided it: ${g.coins[g.you]} to ${g.coins[1 - g.you]}.`,
    draw: 'Land and coins are exactly level.',
    resigned: won ? `${them} left the match.` : 'You left the match.',
    left: won ? `${them} did not reconnect.` : 'You were disconnected too long.',
    idle: won ? `${them} stopped playing.` : 'You missed three moves in a row.',
    abandoned: 'Both players stopped playing. Scores are unchanged.',
  }[reason];
  const s = g.score, d = s ? s.to - s.from : 0, num = s && h('span', { class: 'big' }, String(s.from));
  if (s) countUp(num, s.from, s.to);
  const again = g.mode === 'practice' ? ['practice', 'Play again'] : g.mode === 'friend' ? ['invite', 'New invite link'] : ['find', 'Find another match'];
  return [h('h2', { style: 'font-size:2.1rem' }, winner === null ? 'Draw' : won ? 'You win' : `${them} wins`), h('p', null, why),
    s && h('div', { class: 'scorechange' }, num, h('span', { class: d >= 0 ? 'up' : 'down' }, `${d >= 0 ? '+' : '−'}${Math.abs(d)} score`)),
    s && s.tierFrom !== s.tierTo && h('p', null, h('b', null, d > 0 ? `Promoted to ${s.tierTo}.` : `Dropped to ${s.tierTo}.`)),
    !s && g.mode !== 'ranked' && h('p', { class: 'soft' }, 'This match does not change your score.'),
    h('button', { class: 'btn go', onclick: () => go(again[0]) }, again[1]),
    h('button', { class: 'btn', onclick: () => { g = null; send({ t: 'top' }); show('home'); } }, 'Home')];
}
function countUp(el, a, b) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = b; return; }
  const t0 = performance.now(), f = t => { const k = Math.max(0, Math.min(1, (t - t0) / 900)); el.textContent = Math.round(a + (b - a) * k); if (k < 1) requestAnimationFrame(f); };
  requestAnimationFrame(f);
  setTimeout(() => { el.textContent = b; }, 1000); // background tabs don't animate
}

// Two short notes when a match is found, for people waiting in another tab.
let audio;
function sound(play) {
  try {
    audio = audio || new AudioContext();
    if (!play) return void audio.resume();
    [523, 784].forEach((f, i) => { const o = audio.createOscillator(), v = audio.createGain(), t = audio.currentTime + i * 0.14; o.frequency.value = f; v.gain.setValueAtTime(0.08, t); v.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o.connect(v).connect(audio.destination); o.start(t); o.stop(t + 0.3); });
  } catch {}
}

// ---------- account ----------
function openAccount() { $('#newname').value = me.name; $('#acc-msg').textContent = ''; $('#account').showModal(); }
$('#rename').addEventListener('submit', e => { e.preventDefault(); $('#acc-msg').textContent = ''; send({ t: 'rename', name: $('#newname').value }); });
$('#copykey').addEventListener('click', async () => { try { await navigator.clipboard.writeText(getKey()); $('#acc-msg').textContent = 'Key copied.'; } catch { $('#acc-msg').textContent = 'Your browser blocked copying.'; } });
$('#usekey').addEventListener('submit', e => {
  e.preventDefault();
  const k = $('#otherkey').value.trim();
  if (k.length !== 32) { $('#acc-msg').textContent = 'That is not a valid key.'; return; }
  setKey(k); location.reload();
});
addEventListener('hashchange', () => { joining = roomFromUrl(); if (joining && me && screen !== 'match') afterSignIn(); });

// A forgotten tab on the home screen lets go of the server after two minutes.
let asleep = false, dozing;
document.addEventListener('visibilitychange', () => {
  clearTimeout(dozing);
  if (document.hidden) dozing = setTimeout(() => { if (screen === 'home') { asleep = true; ws.close(); } }, 120000);
  else if (asleep) { asleep = false; connect(); }
});

connect();
