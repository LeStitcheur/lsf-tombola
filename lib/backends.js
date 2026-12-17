// Deux stockages interchangeables : Redis en ligne, mémoire pour le développement et les tests.
import { createHash } from 'node:crypto';

const sha1 = (value) => createHash('sha1').update(value).digest('hex');

// N'écrit que si le document n'a pas changé depuis sa lecture, et garde son expiration.
const REPLACE = `
local current = redis.call('GET', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if not current or ttl < 1 or redis.sha1hex(current) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ttl)
return 1`;
const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return n`;

/** Redis via l'API REST d'Upstash. */
export function redisBackend({ url, token }) {
  async function run(...command) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    });
    const { result, error } = await res.json();
    if (!res.ok || error) throw new Error(`Redis : ${error ?? res.status}`);
    return result;
  }
  return {
    get: (key) => run('GET', key),
    create: (key, value, expiresAt) => run('SET', key, value, 'PX', expiresAt - Date.now()),
    replace: async (key, before, after) => (await run('EVAL', REPLACE, 1, key, sha1(before), after)) === 1,
    remove: (key) => run('DEL', key),
    hit: (key, seconds) => run('EVAL', HIT, 1, key, seconds),
  };
}

export function memoryBackend({ now = Date.now } = {}) {
  const entries = new Map();
  const read = (key) => {
    const entry = entries.get(key);
    if (entry && entry.expiresAt <= now()) entries.delete(key);
    return entries.get(key);
  };
  return {
    get: async (key) => read(key)?.value ?? null,
    create: async (key, value, expiresAt) => { entries.set(key, { value, expiresAt }); },
    replace: async (key, before, after) => {
      const entry = read(key);
      if (entry?.value !== before) return false;
      entry.value = after;
      return true;
    },
    remove: async (key) => { entries.delete(key); },
    hit: async (key, seconds) => {
      const entry = read(key) ?? { value: 0, expiresAt: now() + seconds * 1000 };
      entries.set(key, entry);
      return ++entry.value;
    },
  };
}

export function backendFromEnv(env = process.env) {
  // L'intégration Vercel fournit les noms KV_*, Upstash en direct fournit les autres.
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return redisBackend({ url, token });
  if (env.VERCEL) throw new Error('Base Redis absente : ajoutez Upstash Redis au projet dans Vercel (onglet Storage).');
  return memoryBackend();
}
