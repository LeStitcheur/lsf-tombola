// Règles des tombolas. Aucune règle métier ne vit côté navigateur.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const HOUR = 3_600_000;
const LIMITS = {
  hours: 24,
  prizes: 100,
  title: 80,
  prize: 120,
  name: 40,
  price: 1_000_000_000,
  tickets: 100_000,
  createdPerHour: 20, // par adresse IP
};

export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const bad = (message) => new AppError(400, message);

function text(value, label, max) {
  const clean = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!clean) throw bad(`${label} : ce champ est obligatoire.`);
  if (clean.length > max) throw bad(`${label} : ${max} caractères au maximum.`);
  return clean;
}

function integer(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw bad(`${label} : indiquez un nombre entier entre ${min} et ${max.toLocaleString('fr-FR')}.`);
  }
  return value;
}

const hash = (value) => createHash('sha256').update(value).digest('hex');
// « Léa  DUPONT » et « lea dupont » désignent la même personne.
const fold = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const plural = (n) => `${n.toLocaleString('fr-FR')} ticket${n > 1 ? 's' : ''}`;
const fullName = (p) => `${p.firstName} ${p.lastName}`;
const samePerson = (a, b) => fold(a.firstName) === fold(b.firstName) && fold(a.lastName) === fold(b.lastName);

export function createStore(backend, { now = Date.now } = {}) {
  const path = (id) => `raffle:${id}`;

  async function load(id) {
    const raw = await backend.get(path(id));
    const raffle = raw && JSON.parse(raw);
    if (!raffle || raffle.expiresAt <= now()) {
      throw new AppError(404, 'Cette tombola n’existe pas ou son lien a expiré.');
    }
    return { raw, raffle };
  }

  function isAdmin(raffle, key) {
    return Boolean(key) && timingSafeEqual(Buffer.from(hash(key)), Buffer.from(raffle.keyHash));
  }
  function checkAdmin(raffle, key) {
    if (!isAdmin(raffle, key)) throw new AppError(403, 'Seul l’organisateur peut modifier cette tombola.');
  }

  const publicState = ({ keyHash, nextId, ...raffle }) => ({ ...raffle, serverNow: now() });

  // Lecture, modification, écriture conditionnelle : si quelqu'un a écrit entre-temps, on
  // recommence sur la version à jour. Deux tirages simultanés ne peuvent pas se marcher dessus.
  async function update(id, key, change) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const { raw, raffle } = await load(id);
      checkAdmin(raffle, key);
      const message = change(raffle);
      raffle.version++;
      if (await backend.replace(path(id), raw, JSON.stringify(raffle))) {
        return { message, state: publicState(raffle) };
      }
    }
    throw new AppError(503, 'La tombola est très sollicitée. Réessayez.');
  }

  // « participants » ne contient que les personnes en jeu : un gagnant en sort dès son tirage.
  function findInPlay(raffle, participantId) {
    const participant = raffle.participants.find((p) => p.id === participantId);
    if (!participant) throw new AppError(404, 'Ce participant n’est plus en jeu.');
    return participant;
  }

  return {
    async create(input, visitor = 'local') {
      const title = text(input.title, 'Nom de la tombola', LIMITS.title);
      if (!Array.isArray(input.prizes) || !input.prizes.length) throw bad('Ajoutez au moins un lot.');
      if (input.prizes.length > LIMITS.prizes) throw bad(`${LIMITS.prizes} lots au maximum.`);
      const prizes = input.prizes.map((prize, i) => ({
        id: i + 1,
        label: text(prize, `Lot ${i + 1}`, LIMITS.prize),
        winner: null,
      }));
      const price = integer(input.price, 'Prix du ticket', 0, LIMITS.price);
      const maxTickets = input.maxTickets === null
        ? null
        : integer(input.maxTickets, 'Tickets par personne', 1, LIMITS.tickets);
      const hours = integer(input.hours, 'Durée du lien (heures)', 1, LIMITS.hours);

      if (await backend.hit(`rate:${hash(visitor)}`, HOUR / 1000) > LIMITS.createdPerHour) {
        throw new AppError(429, 'Trop de tombolas créées en peu de temps. Réessayez dans une heure.');
      }
      const id = randomBytes(9).toString('base64url');
      const key = randomBytes(24).toString('base64url');
      const expiresAt = now() + hours * HOUR;
      const raffle = {
        id, keyHash: hash(key), version: 1, nextId: 1,
        title, price, maxTickets, expiresAt, prizes, participants: [],
      };
      await backend.create(path(id), JSON.stringify(raffle), expiresAt);
      return { id, key };
    },

    async read(id, key) {
      const { raffle } = await load(id);
      return { ...publicState(raffle), admin: isAdmin(raffle, key) };
    },

    addParticipant: (id, key, input) => update(id, key, (raffle) => {
      const person = {
        firstName: text(input.firstName, 'Prénom', LIMITS.name),
        lastName: text(input.lastName, 'Nom', LIMITS.name),
      };
      const max = raffle.maxTickets ?? LIMITS.tickets;
      const tickets = integer(input.tickets, 'Nombre de tickets', 1, max);

      const winner = raffle.prizes.find((prize) => prize.winner && samePerson(prize.winner, person))?.winner;
      if (winner) throw new AppError(409, `${fullName(winner)} a déjà gagné un lot et ne participe plus.`);

      // Même personne inscrite deux fois : on cumule, sinon la limite serait contournable.
      const known = raffle.participants.find((p) => samePerson(p, person));
      if (known) {
        const total = known.tickets + tickets;
        if (total > max) {
          throw bad(`${fullName(known)} a déjà ${plural(known.tickets)}. La limite est de ${max.toLocaleString('fr-FR')} par personne.`);
        }
        known.tickets = total;
        return `${plural(tickets)} en plus pour ${fullName(known)}, ${total.toLocaleString('fr-FR')} au total.`;
      }
      raffle.participants.push({ id: raffle.nextId++, ...person, tickets });
      return `${fullName(person)} participe avec ${plural(tickets)}.`;
    }),

    setTickets: (id, key, participantId, input) => update(id, key, (raffle) => {
      const participant = findInPlay(raffle, participantId);
      participant.tickets = integer(input.tickets, 'Nombre de tickets', 1, raffle.maxTickets ?? LIMITS.tickets);
      return `${fullName(participant)} a maintenant ${plural(participant.tickets)}.`;
    }),

    removeParticipant: (id, key, participantId) => update(id, key, (raffle) => {
      const participant = findInPlay(raffle, participantId);
      raffle.participants = raffle.participants.filter((p) => p !== participant);
      return `${fullName(participant)} ne participe plus.`;
    }),

    draw: (id, key, input) => update(id, key, (raffle) => {
      const prize = raffle.prizes.find((p) => p.id === input.prizeId);
      if (!prize) throw new AppError(404, 'Ce lot n’existe pas.');
      if (prize.winner) throw new AppError(409, 'Ce lot a déjà été tiré.');
      const pool = raffle.participants;
      if (!pool.length) throw new AppError(409, 'Aucun participant en jeu. Ajoutez-en avant de lancer le tirage.');

      // On tire un ticket, pas une personne : chaque ticket a exactement la même chance.
      let ticket = randomInt(pool.reduce((sum, p) => sum + p.tickets, 0));
      const winner = pool.find((p) => (ticket -= p.tickets) < 0);
      prize.winner = { ...winner, drawnAt: now() };
      raffle.participants = pool.filter((p) => p !== winner);
    }),

    async remove(id, key) {
      checkAdmin((await load(id)).raffle, key);
      await backend.remove(path(id));
    },
  };
}
