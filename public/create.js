import { $, api, count, duration, h, mine, money, number } from './common.js';

const MAX_PRIZES = 100;
const list = $('prizes');
const newPrize = $('new-prize');

const prizeInputs = () => [...list.querySelectorAll('input')];
const toInt = (input) => (input.value.trim() === '' ? NaN : Number(input.value));

/* ---------- Liste des lots ---------- */
function addPrize(label) {
  const input = h('input', { value: label, maxLength: 120, autocomplete: 'off', 'aria-label': 'Nom du lot' });
  const remove = h('button', { type: 'button', className: 'icon-button', title: 'Retirer ce lot', 'aria-label': `Retirer ${label}` }, '×');
  const item = h('li', {}, input, remove);
  remove.addEventListener('click', () => {
    item.remove();
    newPrize.focus();
    preview();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    newPrize.focus();
  });
  list.append(item);
}

function commitPrizes(text) {
  // Coller plusieurs lignes ajoute un lot par ligne.
  const labels = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const label of labels.slice(0, MAX_PRIZES - list.children.length)) addPrize(label.slice(0, 120));
  preview();
}

function takeNewPrize() {
  commitPrizes(newPrize.value);
  newPrize.value = '';
}

$('add-prize').addEventListener('click', () => { takeNewPrize(); newPrize.focus(); });
newPrize.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  takeNewPrize();
});
newPrize.addEventListener('paste', (event) => {
  const text = event.clipboardData.getData('text');
  if (!/\n/.test(text.trim())) return;
  event.preventDefault();
  commitPrizes(text);
});

/* ---------- Aperçu du ticket ---------- */
function preview() {
  const prizes = prizeInputs().filter((input) => input.value.trim()).length;
  const price = toInt($('price'));
  const max = toInt($('max'));
  $('pv-title').textContent = $('title').value.trim() || 'Votre tombola';
  $('pv-prizes').textContent = prizes ? `${count(prizes, 'lot')} à gagner` : 'Aucun lot pour l’instant';
  $('pv-price').textContent = price >= 0 ? money(price) : '—';
  $('pv-max').textContent = $('unlimited').checked
    ? 'Sans limite'
    : max > 0 ? `${number(max)} max par personne` : '';
}

$('unlimited').addEventListener('change', () => { $('max').disabled = $('unlimited').checked; });
$('form').addEventListener('input', preview);

/* ---------- Création ---------- */
function fail(message, field) {
  $('error').textContent = message;
  $('error').hidden = false;
  field?.focus();
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('error').hidden = true;
  takeNewPrize(); // un lot tapé mais pas encore ajouté compte aussi

  const unlimited = $('unlimited').checked;
  const body = {
    title: $('title').value.trim(),
    prizes: prizeInputs().map((input) => input.value.trim()).filter(Boolean),
    price: toInt($('price')),
    maxTickets: unlimited ? null : toInt($('max')),
    hours: Number(new FormData($('form')).get('hours')),
  };
  if (!body.title) return fail('Donnez un nom à la tombola.', $('title'));
  if (!body.prizes.length) return fail('Ajoutez au moins un lot.', newPrize);
  if (!Number.isInteger(body.price) || body.price < 0) return fail('Indiquez un prix de ticket entier, 0 si c’est gratuit.', $('price'));
  if (!unlimited && !(Number.isInteger(body.maxTickets) && body.maxTickets > 0)) {
    return fail('Indiquez un nombre de tickets par personne, ou cochez « Illimité ».', $('max'));
  }

  $('submit').disabled = true;
  try {
    const { id, key } = await api('POST', '', { body });
    mine.save(id, { key, title: body.title, expiresAt: Date.now() + body.hours * 3_600_000 });
    // La clé reste dans le fragment : elle n'est jamais envoyée dans une adresse au serveur.
    location.href = `/t/${id}#cle=${key}`;
  } catch (error) {
    fail(error.message);
    $('submit').disabled = false;
  }
});
// Retour arrière : le navigateur peut restaurer la page avec le bouton bloqué.
addEventListener('pageshow', () => { $('submit').disabled = false; showMine(); });

let mineShown = '';
function showMine() {
  const entries = Object.entries(mine.all()).sort(([, a], [, b]) => b.expiresAt - a.expiresAt);
  const ids = entries.map(([id]) => id).join();
  $('mine').hidden = !entries.length;
  if (ids !== mineShown) {
    mineShown = ids;
    $('mine-list').replaceChildren(...entries.map(([id, raffle]) =>
      h('li', {}, h('a', { href: `/t/${id}` }, h('span', {}, raffle.title), h('time')))));
  }
  $('mine-list').querySelectorAll('time').forEach((time, i) => {
    time.textContent = duration(entries[i][1].expiresAt - Date.now());
  });
}
setInterval(showMine, 1000);

$('max').disabled = $('unlimited').checked;
preview();
