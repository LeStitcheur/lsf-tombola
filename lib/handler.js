import { AppError } from './store.js';

const reply = (status, body, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

async function readJson(request) {
  const raw = await request.text();
  if (raw.length > 64 * 1024) throw new AppError(413, 'Requête trop volumineuse.');
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* même réponse qu'un JSON d'un mauvais type */ }
  throw new AppError(400, 'Requête illisible.');
}

/** API des tombolas au format web standard : Request -> Response. */
export function createHandler(getStore) {
  return async function handle(request) {
    try {
      const store = getStore();
      const url = new URL(request.url);
      // Vercel réécrit /api/raffles/a/b vers /api/raffles?route=a/b.
      const path = url.pathname.split('/').slice(3).join('/') || (url.searchParams.get('route') ?? '');
      const [id, section, item, ...rest] = path.split('/').filter(Boolean);
      const key = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
      const route = `${request.method} ${[id && ':id', section, item && ':item', ...rest].filter(Boolean).join('/')}`;

      switch (route) {
        case 'POST ': {
          const visitor = request.headers.get('x-forwarded-for')?.split(',')[0].trim();
          return reply(201, await store.create(await readJson(request), visitor));
        }
        case 'GET :id':
          // Sans clé, la réponse est la même pour tous : le cache de Vercel la partage 2 secondes,
          // ce qui évite une lecture de la base par visiteur.
          return reply(200, await store.read(id, key), key ? {} : {
            'Cache-Control': 'public, max-age=0, must-revalidate',
            'Vercel-CDN-Cache-Control': 'max-age=2',
          });
        case 'DELETE :id':
          await store.remove(id, key);
          return reply(200, {});
        case 'POST :id/participants':
          return reply(201, await store.addParticipant(id, key, await readJson(request)));
        case 'PATCH :id/participants/:item':
          return reply(200, await store.setTickets(id, key, Number(item), await readJson(request)));
        case 'DELETE :id/participants/:item':
          return reply(200, await store.removeParticipant(id, key, Number(item)));
        case 'POST :id/draw':
          return reply(200, await store.draw(id, key, await readJson(request)));
        default:
          throw new AppError(404, 'Adresse inconnue.');
      }
    } catch (error) {
      if (error instanceof AppError) return reply(error.status, { error: error.message });
      console.error(error);
      return reply(500, { error: 'Erreur du serveur. Réessayez.' });
    }
  };
}
