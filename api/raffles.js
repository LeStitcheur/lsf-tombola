// Fonction Vercel : toutes les routes /api/raffles/* arrivent ici (voir vercel.json).
import { backendFromEnv } from '../lib/backends.js';
import { createHandler } from '../lib/handler.js';
import { createStore } from '../lib/store.js';

let store;
export default { fetch: createHandler(() => (store ??= createStore(backendFromEnv()))) };
