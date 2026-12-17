import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backendFromEnv, memoryBackend } from '../lib/backends.js';
import { createHandler } from '../lib/handler.js';
import { createStore } from '../lib/store.js';

const HOUR = 3_600_000;
let clock = Date.UTC(2030, 0, 1);
const now = () => clock;
const store = createStore(memoryBackend({ now }), { now });
const handle = createHandler(() => store);

let visitor = 0;
async function call(method, path, body, key, from = `10.0.0.${visitor++}`) {
  const res = await handle(new Request(`http://test/api/raffles${path}`, {
    method,
    headers: { 'x-forwarded-for': from, ...(key && { Authorization: `Bearer ${key}` }) },
    body: body && JSON.stringify(body),
  }));
  return { status: res.status, headers: res.headers, body: await res.json() };
}
const valid = { title: 'Soirée', prizes: ['Vélo', 'Panier'], price: 500, maxTickets: 5, hours: 24 };
const make = async (extra) => (await call('POST', '', { ...valid, ...extra })).body;
const add = (r, firstName, lastName, tickets) =>
  call('POST', `/${r.id}/participants`, { firstName, lastName, tickets }, r.key);
const state = async (r) => (await call('GET', `/${r.id}`, null, r.key)).body;

test('la création refuse les données invalides et les durées de plus de 24 h', async () => {
  for (const extra of [
    { title: ' ' }, { prizes: [] }, { prizes: ['Vélo', ''] }, { price: -1 }, { price: 1.5 }, { price: '5' },
    { maxTickets: 0 }, { maxTickets: undefined }, { hours: 25 }, { hours: 0 },
  ]) {
    assert.equal((await call('POST', '', { ...valid, ...extra })).status, 400, JSON.stringify(extra));
  }
});

test('le lien expire à la durée choisie et les données sont effacées', async () => {
  const r = await make({ hours: 24 });
  clock += 24 * HOUR - 1;
  assert.equal((await call('GET', `/${r.id}`)).status, 200);
  clock += 1;
  assert.equal((await call('GET', `/${r.id}`)).status, 404);
  assert.equal((await add(r, 'Léa', 'Martin', 1)).status, 404);
});

test('seul l’organisateur peut modifier, et la clé n’est jamais renvoyée', async () => {
  const r = await make();
  const body = { firstName: 'Léa', lastName: 'Martin', tickets: 1 };
  assert.equal((await call('POST', `/${r.id}/participants`, body)).status, 403);
  assert.equal((await call('POST', `/${r.id}/participants`, body, 'faux')).status, 403);
  const other = await make();
  assert.equal((await call('DELETE', `/${r.id}`, null, other.key)).status, 403);
  const seen = await call('GET', `/${r.id}`);
  assert.equal(seen.body.admin, false);
  assert.equal('keyHash' in seen.body, false);
  assert.equal(JSON.stringify(seen.body).includes(r.key), false);
  assert.equal((await state(r)).admin, true);
});

test('la limite de tickets s’applique aussi aux inscriptions répétées', async () => {
  const r = await make({ maxTickets: 5 });
  assert.equal((await add(r, 'Léa', 'Martin', 6)).status, 400);
  assert.equal((await add(r, 'Léa', 'Martin', 3)).status, 201);
  assert.equal((await add(r, 'lea', ' MARTIN ', 2)).status, 201);
  assert.equal((await add(r, 'Léa', 'Martin', 1)).status, 400);
  const [p, ...others] = (await state(r)).participants;
  assert.equal(others.length, 0);
  assert.equal(p.tickets, 5);
  assert.equal((await call('PATCH', `/${r.id}/participants/${p.id}`, { tickets: 6 }, r.key)).status, 400);
  assert.equal((await call('PATCH', `/${r.id}/participants/${p.id}`, { tickets: 2 }, r.key)).status, 200);
  assert.equal((await state(r)).participants[0].tickets, 2);
});

test('sans limite, un participant peut prendre beaucoup de tickets', async () => {
  const r = await make({ maxTickets: null });
  assert.equal((await add(r, 'Léa', 'Martin', 5000)).status, 201);
});

test('le tirage se fait lot par lot et retire chaque gagnant', async () => {
  const r = await make({ prizes: ['A', 'B', 'C'] });
  await add(r, 'Léa', 'Martin', 5);
  await add(r, 'Hugo', 'Petit', 1);
  const { prizes } = await state(r);
  const draw = (prizeId) => call('POST', `/${r.id}/draw`, { prizeId }, r.key);

  assert.equal((await draw(prizes[1].id)).status, 200); // n'importe quel lot, dans n'importe quel ordre
  let s = await state(r);
  assert.equal(s.participants.length, 1);
  assert.equal(s.participants.some((p) => p.id === s.prizes[1].winner.id), false);
  assert.equal((await draw(prizes[1].id)).status, 409);

  const { firstName, lastName, id } = s.prizes[1].winner;
  assert.equal((await add(r, firstName, lastName, 1)).status, 409);
  assert.equal((await call('DELETE', `/${r.id}/participants/${id}`, null, r.key)).status, 404);

  assert.equal((await draw(prizes[0].id)).status, 200);
  s = await state(r);
  assert.notEqual(s.prizes[0].winner.id, s.prizes[1].winner.id);
  assert.equal((await draw(prizes[2].id)).status, 409); // plus personne en jeu
  assert.equal((await add(r, 'Zoé', 'Roux', 1)).status, 201); // on peut encore inscrire
  assert.equal((await draw(prizes[2].id)).status, 200);
  assert.equal((await call('DELETE', `/${r.id}`, null, r.key)).status, 200); // même avec des gagnants
});

test('les chances sont proportionnelles au nombre de tickets', async () => {
  let wins = 0;
  const total = 900;
  for (let i = 0; i < total; i++) {
    const r = await make({ maxTickets: null, prizes: ['A'] });
    await add(r, 'A', 'A', 3);
    await add(r, 'B', 'B', 1);
    const { body } = await call('POST', `/${r.id}/draw`, { prizeId: 1 }, r.key);
    if (body.state.prizes[0].winner.firstName === 'A') wins++;
  }
  // 75 % attendus ; la marge vaut environ 5 écarts types.
  assert.ok(Math.abs(wins / total - 0.75) < 0.075, `${wins}/${total}`);
});

test('des actions simultanées ne s’écrasent pas', async () => {
  const r = await make({ prizes: ['A'] });
  const added = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((n) => add(r, n, n, 1)));
  assert.deepEqual(added.map((a) => a.status), [201, 201, 201, 201, 201]);
  assert.equal((await state(r)).participants.length, 5);

  const draws = await Promise.all([1, 2, 3].map(() => call('POST', `/${r.id}/draw`, { prizeId: 1 }, r.key)));
  assert.deepEqual(draws.map((d) => d.status).sort(), [200, 409, 409]);
  const s = await state(r);
  assert.equal(s.participants.length, 4);
  assert.equal(s.version, 7);
});

test('seule la lecture publique est mise en cache', async () => {
  const r = await make();
  const cache = 'vercel-cdn-cache-control';
  assert.equal((await call('GET', `/${r.id}`)).headers.get(cache), 'max-age=2');
  assert.equal((await call('GET', `/${r.id}`, null, r.key)).headers.get(cache), null);
  assert.equal((await call('GET', '/inconnu')).headers.get(cache), null);
});

test('les créations sont limitées par visiteur', async () => {
  const create = () => call('POST', '', valid, null, '203.0.113.9');
  for (let i = 0; i < 20; i++) assert.equal((await create()).status, 201);
  assert.equal((await create()).status, 429);
  clock += HOUR;
  assert.equal((await create()).status, 201);
});

test('la route réécrite par Vercel est comprise', async () => {
  const r = await make();
  const res = await handle(new Request(`http://test/api/raffles?route=${r.id}`));
  assert.equal((await res.json()).id, r.id);
});

test('en ligne, l’absence de base est une erreur et non un stockage temporaire', () => {
  assert.throws(() => backendFromEnv({ VERCEL: '1' }), /Upstash Redis/);
});
