import { randomBytes } from 'node:crypto';
import { TranslationError, type Line, type Translator } from './translate.ts';

/** What a participant's connection looks like to a room. */
export interface Link {
  send(event: object): void;
  close(code: number, reason: string): void;
}

export interface Limits {
  /** Nobody connected for this long: the room dissolves. */
  emptyMs: number;
  /** One person unreachable for this long: they count as having left. */
  absentMs: number;
  /** No messages for this long: the room dissolves. */
  idleMs: number;
  /** Hard cap on a room's life. */
  lifeMs: number;
  maxRooms: number;
  /** Messages one person can send per `sendWindowMs`. */
  sendMax: number;
  sendWindowMs: number;
}

export const DEFAULT_LIMITS: Limits = {
  emptyMs: 10 * 60_000,
  absentMs: 15 * 60_000,
  idleMs: 60 * 60_000,
  lifeMs: 12 * 60 * 60_000,
  maxRooms: 2000,
  sendMax: 15,
  sendWindowMs: 20_000,
};

const CONTEXT_LINES = 6;
const OUTBOX_MAX = 500;
const FAILED_MAX = 20;
const TRANSLATE_TIMEOUT_MS = 45_000;

export type EndReason = 'ended' | 'idle' | 'expired' | 'shutdown';

interface Participant {
  id: string;
  token: string;
  name: string;
  lang: string;
  link: Link | null;
  absentSince: number;
  seq: number;
  /** Events not yet confirmed received. Emptied as the client acknowledges them. */
  outbox: { seq: number; event: object }[];
  recentSends: number[];
  seenCids: Set<string>;
}

interface Untranslated {
  id: string;
  from: string;
  message: Line;
  earlier: Line[];
}

interface Room {
  code: string;
  seats: number;
  hostId: string;
  participants: Map<string, Participant>;
  hadCompany: boolean;
  context: Line[];
  failed: Map<string, Untranslated>;
  createdAt: number;
  activeAt: number;
  emptySince: number;
  messageCount: number;
  /** Cancels translations still running when the room dissolves. */
  gone: AbortController;
}

export interface Seat {
  room: Room;
  me: Participant;
}

export class Refused extends Error {}

const secret = () => randomBytes(16).toString('base64url');

/** All rooms, held in memory only. Dissolving a room drops the last reference to its contents. */
export class Rooms {
  readonly #rooms = new Map<string, Room>();
  readonly #translator: Translator;
  readonly #limits: Limits;

  constructor(translator: Translator, limits: Limits = DEFAULT_LIMITS) {
    this.#translator = translator;
    this.#limits = limits;
  }

  get size() {
    return this.#rooms.size;
  }

  create(name: string, lang: string, seats: number, link: Link): Seat {
    if (this.#rooms.size >= this.#limits.maxRooms) throw new Refused('busy');
    const now = Date.now();
    const room: Room = {
      code: secret(),
      seats,
      hostId: '',
      participants: new Map(),
      hadCompany: false,
      context: [],
      failed: new Map(),
      createdAt: now,
      activeAt: now,
      emptySince: 0,
      messageCount: 0,
      gone: new AbortController(),
    };
    this.#rooms.set(room.code, room);
    const seat = this.#seat(room, name, lang, link);
    room.hostId = seat.me.id;
    this.#welcome(seat);
    return seat;
  }

  /** What someone holding the invite link sees before deciding to join. */
  peek(code: string) {
    const room = this.#open(code);
    const host = room.participants.get(room.hostId)!;
    return { host: host.name, hostLang: host.lang };
  }

  join(code: string, name: string, lang: string, link: Link): Seat {
    const room = this.#open(code);
    const seat = this.#seat(room, name, lang, link);
    room.hadCompany = true;
    room.activeAt = Date.now();
    this.#welcome(seat);
    for (const other of room.participants.values()) {
      if (other !== seat.me) this.#deliver(other, { t: 'joined', name, lang, at: Date.now() });
    }
    this.#announce(room);
    return seat;
  }

  /** Pick up where a dropped connection left off. `ack` is the last event the client received. */
  resume(code: string, token: string, ack: number, link: Link): Seat {
    const room = this.#rooms.get(code);
    const me = room && [...room.participants.values()].find((p) => p.token === token);
    if (!room || !me) throw new Refused('gone');
    me.link?.close(4000, 'opened elsewhere');
    me.link = link;
    room.emptySince = 0;
    this.ack({ room, me }, ack);
    this.#welcome({ room, me });
    for (const { seq, event } of me.outbox) link.send({ ...event, seq });
    this.#announce(room);
    return { room, me };
  }

  ack({ me }: Seat, seq: number) {
    me.outbox = me.outbox.filter((entry) => entry.seq > seq);
  }

  say({ room, me }: Seat, cid: string, text: string) {
    if (!this.#seated(room, me)) return;
    if (me.seenCids.has(cid)) return; // a resend after a reconnect
    const now = Date.now();
    me.recentSends = me.recentSends.filter((at) => at > now - this.#limits.sendWindowMs);
    if (me.recentSends.length >= this.#limits.sendMax) {
      me.link?.send({ t: 'slow', cid });
      return;
    }
    me.recentSends.push(now);
    me.seenCids.add(cid);
    room.activeAt = now;

    const message: Line = { speaker: me.name, text };
    const item: Untranslated = {
      id: String(++room.messageCount),
      from: me.lang,
      message,
      earlier: [...room.context],
    };
    room.context = [...room.context, message].slice(-CONTEXT_LINES);

    const targets = new Set<string>();
    for (const p of room.participants.values()) {
      const pending = p.lang !== me.lang;
      if (pending) targets.add(p.lang);
      this.#deliver(p, {
        t: 'message',
        id: item.id,
        from: me.id,
        name: me.name,
        lang: me.lang,
        text,
        at: now,
        pending,
        ...(p === me && { cid }),
      });
    }
    for (const lang of targets) void this.#translate(room, item, lang);
  }

  /** Try again after a failed translation, for one reader's language. */
  retry({ room, me }: Seat, id: string) {
    const key = `${id}:${me.lang}`;
    const item = room.failed.get(key);
    if (!item) return;
    room.failed.delete(key);
    void this.#translate(room, item, me.lang);
  }

  disconnect({ room, me }: Seat, link: Link) {
    if (me.link !== link || !this.#seated(room, me)) return;
    me.link = null;
    me.absentSince = Date.now();
    if (![...room.participants.values()].some((p) => p.link)) room.emptySince = Date.now();
    this.#announce(room);
  }

  leave({ room, me }: Seat) {
    if (!this.#seated(room, me)) return;
    room.participants.delete(me.id);
    me.link?.send({ t: 'ended', reason: 'ended' });
    me.outbox = [];
    // A conversation needs two: when one person remains, it's over.
    if (room.participants.size === 0 || (room.hadCompany && room.participants.size === 1)) {
      this.#dissolve(room, 'ended');
      return;
    }
    if (room.hostId === me.id) room.hostId = room.participants.keys().next().value!;
    for (const p of room.participants.values()) this.#deliver(p, { t: 'left', name: me.name, at: Date.now() });
    this.#announce(room);
  }

  /** End the conversation for everyone. Only the host can. */
  end({ room, me }: Seat) {
    if (this.#seated(room, me) && room.hostId === me.id) this.#dissolve(room, 'ended');
  }

  /** Dissolve rooms that have run out of time. Called on a timer. */
  sweep(now = Date.now()) {
    const { emptyMs, absentMs, idleMs, lifeMs } = this.#limits;
    for (const room of [...this.#rooms.values()]) {
      if (now - room.createdAt >= lifeMs) this.#dissolve(room, 'expired');
      else if (now - room.activeAt >= idleMs) this.#dissolve(room, 'idle');
      else if (room.emptySince && now - room.emptySince >= emptyMs) this.#dissolve(room, 'idle');
      else {
        for (const me of [...room.participants.values()]) {
          if (!me.link && now - me.absentSince >= absentMs) this.leave({ room, me });
        }
      }
    }
  }

  shutdown() {
    for (const room of [...this.#rooms.values()]) this.#dissolve(room, 'shutdown');
  }

  #open(code: string): Room {
    const room = this.#rooms.get(code);
    if (!room) throw new Refused('gone');
    if (room.participants.size >= room.seats) throw new Refused('full');
    return room;
  }

  #seated(room: Room, me: Participant) {
    return this.#rooms.get(room.code) === room && room.participants.has(me.id);
  }

  #seat(room: Room, name: string, lang: string, link: Link): Seat {
    const me: Participant = {
      id: randomBytes(6).toString('base64url'),
      token: secret(),
      name,
      lang,
      link,
      absentSince: 0,
      seq: 0,
      outbox: [],
      recentSends: [],
      seenCids: new Set(),
    };
    room.participants.set(me.id, me);
    room.emptySince = 0;
    return { room, me };
  }

  #snapshot(room: Room) {
    return {
      seats: room.seats,
      host: room.hostId,
      people: [...room.participants.values()].map((p) => ({
        id: p.id,
        name: p.name,
        lang: p.lang,
        online: p.link !== null,
      })),
    };
  }

  #welcome({ room, me }: Seat) {
    me.link?.send({
      t: 'welcome',
      code: room.code,
      token: me.token,
      you: me.id,
      translator: this.#translator.kind,
      room: this.#snapshot(room),
    });
  }

  #announce(room: Room) {
    for (const p of room.participants.values()) p.link?.send({ t: 'room', room: this.#snapshot(room) });
  }

  #deliver(to: Participant, event: object) {
    const entry = { seq: ++to.seq, event };
    to.outbox.push(entry);
    if (to.outbox.length > OUTBOX_MAX) to.outbox.shift();
    to.link?.send({ ...event, seq: entry.seq });
  }

  async #translate(room: Room, item: Untranslated, lang: string) {
    let result: object;
    try {
      const text = await this.#translator.translate({
        from: item.from,
        to: lang,
        message: item.message,
        earlier: item.earlier,
        signal: AbortSignal.any([room.gone.signal, AbortSignal.timeout(TRANSLATE_TIMEOUT_MS)]),
      });
      result = { text };
    } catch (error) {
      if (room.gone.signal.aborted) return;
      const known = error instanceof TranslationError ? error : new TranslationError('failed', 'unexpected error');
      // Never log message text, names or room codes.
      console.error(`Translation ${item.from} -> ${lang} failed: ${known.message}`);
      room.failed.set(`${item.id}:${lang}`, item);
      if (room.failed.size > FAILED_MAX) room.failed.delete(room.failed.keys().next().value!);
      result = { failed: known.reason };
    }
    if (room.gone.signal.aborted) return;
    for (const p of room.participants.values()) {
      if (p.lang === lang) this.#deliver(p, { t: 'translation', id: item.id, ...result });
    }
  }

  #dissolve(room: Room, reason: EndReason) {
    this.#rooms.delete(room.code);
    room.gone.abort();
    for (const p of room.participants.values()) {
      p.link?.send({ t: 'ended', reason });
      p.outbox = [];
    }
    room.participants.clear();
    room.context = [];
    room.failed.clear();
  }
}
