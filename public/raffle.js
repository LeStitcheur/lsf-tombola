import { $, api, count, duration, h, mine, money, number } from './common.js';

const id = location.pathname.split('/')[2];
const name = (p) => `${p.firstName} ${p.lastName}`;

let key = new URLSearchParams(location.hash.slice(1)).get('cle') ?? mine.all()[id]?.key ?? null;
// On retire la clé de la barre d'adresse : copier l'adresse donne ainsi le lien public.
if (location.hash) history.replaceState(null, '', location.pathname);
// Lien d'organisateur collé dans un onglet déjà ouvert sur la tombola.
addEventListener('hashchange', () => location.reload());

let state = null;        // dernier état affiché
let pending = null;      // état reçu pendant une animation
let busy = false;
let over = false;        // lien expiré ou tombola supprimée
let drawing = false;
let selected = null;     // lot choisi par l'organisateur
let lastWin = null;      // dernier tirage montré sur la scène
let clockOffset = -Infinity;
let version = 0;
const shown = new Set(); // lots dont le tirage a déjà été montré

/* ---------- Réception des données ---------- */
const POLL = 3000;

async function start() {
  let first;
  try {
    first = await api('GET', `/${id}`, { key });
  } catch (error) {
    if (error.status === 404) return gone();
    $('offline').hidden = false;
    return setTimeout(start, POLL);
  }
  $('offline').hidden = true;
  if (first.admin) mine.save(id, { key, title: first.title, expiresAt: first.expiresAt });
  else key = null;
  for (const prize of first.prizes) if (prize.winner) shown.add(prize.id);
  setupRole();
  receive(first);
  setTimeout(poll, POLL);
}

// Le direct : on relit la tombola toutes les 3 secondes, sauf si l'onglet est masqué.
async function poll() {
  if (over) return;
  if (!document.hidden) {
    try {
      receive(await api('GET', `/${id}`));
      $('offline').hidden = true;
    } catch (error) {
      if (error.status === 404) return gone();
      $('offline').hidden = false;
    }
  }
  setTimeout(poll, POLL);
}

function receive(next) {
  // Une réponse mise en cache a pu vieillir : l'écart le plus grand est le plus juste.
  clockOffset = Math.max(clockOffset, next.serverNow - Date.now());
  if (next.version <= version) return; // déjà affiché, ou plus ancien que notre dernière action
  version = next.version;
  pending = next;
  pump();
}

// Les états sont affichés un par un : un gagnant n'apparaît jamais avant la fin de son animation.
async function pump() {
  if (busy) return;
  busy = true;
  while (pending && !over) {
    const next = pending;
    pending = null;
    const fresh = next.prizes
      .filter((prize) => prize.winner && !shown.has(prize.id))
      .sort((a, b) => a.winner.drawnAt - b.winner.drawnAt);
    for (const prize of fresh) shown.add(prize.id);
    // Au retour sur un onglet masqué, on ne rejoue que le dernier des tirages manqués.
    if (fresh.length) await play(fresh.at(-1), state.participants);
    if (over) return;
    state = next;
    render();
  }
  busy = false;
}

function gone() {
  over = true;
  mine.forget(id);
  $('raffle').hidden = true;
  $('offline').hidden = true;
  $('confirm').close();
  $('gone').hidden = false;
  document.title = 'Lien expiré · LSF Tombola';
}

/* ---------- Scène du tirage ---------- */
const tile = (p) => h('div', { className: 'stub' }, h('strong', {}, p.firstName), h('span', {}, p.lastName));

// Le défilé est décoratif (le serveur a déjà tiré), mais il respecte le poids des tickets.
function sample(pool, size) {
  const total = pool.reduce((sum, p) => sum + p.tickets, 0);
  const picks = [];
  while (pool.length && picks.length < size) {
    let ticket = Math.random() * total;
    let pick = pool.find((p) => (ticket -= p.tickets) < 0) ?? pool[0];
    if (pick === picks.at(-1) && pool.length > 1) pick = pool[(pool.indexOf(pick) + 1) % pool.length];
    picks.push(pick);
  }
  return picks;
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const center = (el) => el.offsetLeft + el.offsetWidth / 2;

async function play(prize, participants) {
  const { winner } = prize;
  const pool = participants.some((p) => p.id === winner.id) ? participants : [...participants, winner];
  const track = $('track');
  const landing = 42;

  $('stage').className = 'stage rolling';
  $('stage-label').textContent = 'Tirage en cours';
  $('stage-prize').textContent = prize.label;
  $('result').textContent = '';
  $('draw').disabled = true;

  const picks = sample(pool, landing + 8);
  picks[landing] = winner;
  track.replaceChildren(...picks.map(tile));
  const target = track.children[landing];

  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const time = 6000;
    const stop = center(target) + (Math.random() - 0.5) * target.offsetWidth * 0.7;
    const slide = (from, to, options) => track.animate(
      [{ transform: `translateX(${-from}px)` }, { transform: `translateX(${-to}px)` }],
      { fill: 'forwards', ...options });
    // Dans un onglet masqué, l'animation peut se figer : le minuteur garantit la suite.
    const roll = slide(center(track.children[3]), stop, { duration: time, easing: 'cubic-bezier(.1, .7, .1, 1)' });
    await Promise.race([roll.finished, wait(time + 300)]);
    await wait(250);
    const settle = slide(stop, center(target), { duration: 250, easing: 'ease-out' });
    await Promise.race([settle.finished, wait(400)]);
    track.style.transform = `translateX(${-center(target)}px)`;
    roll.cancel();
    settle.cancel();
  }
  track.style.transform = `translateX(${-center(target)}px)`;
  target.classList.add('winner');
  lastWin = prize;
  showWin();
  await wait(700);
}

function showWin() {
  $('stage').className = 'stage won';
  $('stage-label').textContent = 'Lot remporté';
  $('stage-prize').textContent = lastWin.label;
  if ($('result').textContent !== name(lastWin.winner)) $('result').textContent = name(lastWin.winner);
}

let idlePool = '';
function showIdle() {
  const left = state.prizes.filter((prize) => !prize.winner);
  $('stage').className = 'stage';
  $('result').textContent = '';
  if (!left.length) {
    $('stage-label').textContent = 'Tirage terminé';
    $('stage-prize').textContent = 'Tous les lots ont été remportés';
  } else if (key) {
    $('stage-label').textContent = 'Prochain lot à tirer';
    $('stage-prize').textContent = selected.label;
  } else {
    $('stage-label').textContent = 'Prochain tirage';
    $('stage-prize').textContent = `${count(left.length, 'lot')} à gagner`;
  }
  const signature = JSON.stringify(state.participants);
  if (signature === idlePool && !$('track').querySelector('.winner')) return;
  idlePool = signature;
  const tiles = sample(state.participants, 15).map(tile);
  if (!tiles.length) tiles.push(...Array.from({ length: 15 }, () => h('div', { className: 'stub' })));
  $('track').replaceChildren(...tiles);
  $('track').style.transform = `translateX(${-center(tiles[7])}px)`;
}

/* ---------- Affichage ---------- */
function setupRole() {
  const admin = Boolean(key);
  for (const part of ['links', 'stage-admin', 'add', 'danger']) $(part).hidden = !admin;
  if (!admin) return;
  const link = location.origin + location.pathname;
  $('public-link').value = link;
  $('admin-link').value = `${link}#cle=${key}`;
}

function render() {
  $('raffle').hidden = false;
  document.title = `${state.title} · LSF Tombola`;
  $('title').textContent = state.title;
  const price = state.price ? `${money(state.price)} le ticket` : 'Ticket gratuit';
  const max = state.maxTickets
    ? `${count(state.maxTickets, 'ticket')} au maximum par personne`
    : 'nombre de tickets illimité';
  $('rules').textContent = `${price}, ${max}`;

  const left = state.prizes.filter((prize) => !prize.winner);
  const winners = state.prizes.filter((prize) => prize.winner).map((prize) => prize.winner);
  const inPlay = state.participants.reduce((sum, p) => sum + p.tickets, 0);
  // Les tickets des gagnants restent vendus, même s'ils ne sont plus en jeu.
  const sold = inPlay + winners.reduce((sum, p) => sum + p.tickets, 0);
  $('s-people').textContent = number(state.participants.length);
  $('s-tickets').textContent = number(sold);
  $('s-pot').textContent = money(sold * state.price);
  $('s-prizes').textContent = `${left.length} / ${state.prizes.length}`;

  selected = left.find((prize) => prize.id === selected?.id) ?? left[0] ?? null;
  if (lastWin) showWin(); else showIdle();
  renderDraw();
  renderPrizes();
  renderPeople(inPlay);
  $('copy-results').hidden = !winners.length;
  tick();
}

function renderDraw() {
  const empty = !state.participants.length;
  $('draw').hidden = !selected;
  $('draw').disabled = drawing || empty;
  $('draw').textContent = lastWin ? 'Tirer le lot suivant' : 'Lancer le tirage';
  if (!selected) $('draw-help').textContent = 'Tous les lots ont été tirés.';
  else if (empty) $('draw-help').textContent = 'Ajoutez des participants pour lancer le tirage.';
  else if (lastWin) $('draw-help').textContent = `Lot suivant : ${selected.label}`;
  else $('draw-help').textContent = 'Vous pouvez choisir un autre lot dans la liste.';
}

function renderPrizes() {
  const list = $('prizes');
  const focused = list.contains(document.activeElement);
  list.replaceChildren(...state.prizes.map((prize) => {
    const label = h('span', { className: 'prize-name' }, prize.label);
    if (prize.winner) {
      return h('li', { className: 'drawn' }, label, h('span', { className: 'prize-winner' }, name(prize.winner)));
    }
    if (!key) return h('li', {}, label);
    const radio = h('input', { type: 'radio', name: 'prize', checked: prize.id === selected?.id });
    radio.addEventListener('change', () => {
      selected = prize;
      if (busy) return; // la scène sera mise à jour à la fin de l'animation
      lastWin = null;
      showIdle();
      renderDraw();
    });
    return h('li', {}, h('label', {}, radio, label));
  }));
  if (focused) list.querySelector('input:checked')?.focus();
}

// Les lignes sont conservées d'un affichage à l'autre pour ne pas interrompre une saisie en cours.
const rows = new Map();
function makeRow(p) {
  const label = h('span', { className: 'person' }, name(p));
  const chance = h('span', { className: 'chance', title: 'Chances au prochain tirage' });
  if (!key) {
    const tickets = h('span', { className: 'ticket-count' });
    return {
      el: h('li', {}, label, chance, tickets),
      chance,
      update(next) { tickets.textContent = count(next.tickets, 'ticket'); },
    };
  }
  let current = p.tickets;
  const input = h('input', { type: 'number', inputMode: 'numeric', min: 1, step: 1, 'aria-label': `Tickets de ${name(p)}` });
  if (state.maxTickets) input.max = state.maxTickets;
  const remove = h('button', { type: 'button', className: 'icon-button', title: 'Retirer ce participant', 'aria-label': `Retirer ${name(p)}` }, '×');
  input.addEventListener('change', async () => {
    const ok = await act('PATCH', `/participants/${p.id}`, { tickets: Number(input.value) });
    if (!ok) input.value = current;
  });
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.blur(); });
  remove.addEventListener('click', () => act('DELETE', `/participants/${p.id}`));
  return {
    el: h('li', {}, label, chance, input, remove),
    chance,
    update(next) {
      current = next.tickets;
      if (document.activeElement !== input) input.value = current;
    },
  };
}

function renderPeople(inPlay) {
  const ids = new Set(state.participants.map((p) => p.id));
  for (const [pid, row] of rows) {
    if (ids.has(pid)) continue;
    row.el.remove();
    rows.delete(pid);
  }
  for (const p of state.participants) {
    if (!rows.has(p.id)) {
      rows.set(p.id, makeRow(p));
      $('people').prepend(rows.get(p.id).el); // les derniers inscrits en premier
    }
    const row = rows.get(p.id);
    row.update(p);
    row.chance.textContent = `${((p.tickets / inPlay) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
  }
  $('search').hidden = rows.size < 8;
  if ($('search').hidden) $('search').value = '';
  filterPeople();
}

const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
function filterPeople() {
  const query = fold($('search').value.trim());
  let visible = 0;
  for (const { el } of rows.values()) {
    el.hidden = !fold(el.querySelector('.person').textContent).includes(query);
    if (!el.hidden) visible++;
  }
  $('people-empty').hidden = visible > 0;
  if (rows.size) $('people-empty').textContent = 'Aucun participant ne correspond.';
  else $('people-empty').textContent = key ? 'Ajoutez un participant avec le formulaire.' : 'Aucun participant en jeu pour l’instant.';
}
$('search').addEventListener('input', filterPeople);

function tick() {
  if (!state || over) return;
  const left = state.expiresAt - (Date.now() + clockOffset);
  $('countdown').textContent = duration(left);
  if (left <= 0 && !busy) gone();
}
setInterval(tick, 1000);

/* ---------- Actions de l'organisateur ---------- */
function notify(message, isError = false) {
  $('notice').textContent = message;
  $('notice').className = isError ? 'notice error' : 'notice';
  $('notice').hidden = false;
}

async function act(method, path, body) {
  try {
    const { message, state: next } = await api(method, `/${id}${path}`, { key, body });
    if (message) notify(message);
    if (next) receive(next);
    return true;
  } catch (error) {
    notify(error.message, true);
    return false;
  }
}

$('add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const [first, last, tickets] = [$('first'), $('last'), $('tickets')];
  const missing = [first, last].find((input) => !input.value.trim());
  if (missing) {
    notify('Indiquez le prénom et le nom du participant.', true);
    return missing.focus();
  }
  const ok = await act('POST', '/participants', {
    firstName: first.value, lastName: last.value, tickets: Number(tickets.value),
  });
  if (!ok) return;
  first.value = last.value = '';
  tickets.value = 1;
  first.focus(); // prêt pour le participant suivant
});

$('draw').addEventListener('click', async () => {
  if (drawing || busy || !selected) return;
  drawing = true;
  $('draw').disabled = true;
  await act('POST', '/draw', { prizeId: selected.id });
  drawing = false;
  if (!busy) renderDraw();
});

async function copy(button, text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Presse-papiers moderne indisponible sans HTTPS.
    const area = h('textarea', { value: text, className: 'offscreen' });
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  button.dataset.label ??= button.textContent;
  button.textContent = 'Copié';
  setTimeout(() => { button.textContent = button.dataset.label; }, 1800);
}
for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', () => copy(button, $(button.dataset.copy).value));
}
$('copy-results').addEventListener('click', () => {
  const lines = state.prizes.filter((p) => p.winner).map((p) => `${p.label} : ${name(p.winner)}`);
  copy($('copy-results'), [state.title, ...lines].join('\n'));
});

$('delete').addEventListener('click', () => {
  $('confirm').returnValue = '';
  $('confirm').showModal();
});
$('confirm').addEventListener('close', async () => {
  if ($('confirm').returnValue !== 'yes' || over) return;
  if (await act('DELETE', '')) {
    mine.forget(id);
    location.href = '/';
  }
});

start();
