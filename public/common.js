export const $ = (id) => document.getElementById(id);

/** Crée un élément. Le texte passe toujours par des nœuds texte, jamais par du HTML. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name in el) el[name] = value;
    else el.setAttribute(name, value);
  }
  el.append(...children.filter((child) => child !== null));
  return el;
}

export const number = (n) => n.toLocaleString('fr-FR');
export const money = (n) => `${number(n)} $`;
export const count = (n, word) => `${number(n)} ${word}${n > 1 ? 's' : ''}`;

export async function api(method, path = '', { body, key } = {}) {
  let res;
  try {
    res = await fetch(`/api/raffles${path}`, {
      method,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(key && { Authorization: `Bearer ${key}` }),
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error('Serveur injoignable. Vérifiez votre connexion puis réessayez.'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Erreur du serveur. Réessayez.'), { status: res.status });
  return data;
}

// Tombolas créées depuis ce navigateur : { id: { key, title, expiresAt } }
const STORAGE = 'lsf-tombolas';
export const mine = {
  all() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORAGE)) ?? {}; } catch { /* stockage indisponible */ }
    return Object.fromEntries(Object.entries(saved).filter(([, r]) => r.expiresAt > Date.now()));
  },
  save(id, entry) { this.write({ ...this.all(), [id]: entry }); },
  forget(id) {
    const all = this.all();
    delete all[id];
    this.write(all);
  },
  write(all) {
    try { localStorage.setItem(STORAGE, JSON.stringify(all)); } catch { /* le lien d'organisateur reste utilisable */ }
  },
};

export function duration(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const two = (n) => String(n).padStart(2, '0');
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
