import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import { language } from '../public/languages.js';
import { DEFAULT_LIMITS, Refused, Rooms, type Limits, type Link, type Seat } from './rooms.ts';
import type { Translator } from './translate.ts';

export interface AppOptions {
  translator: Translator;
  limits?: Partial<Limits>;
  /** Extra origins allowed to connect, for proxies that rewrite the Host header. */
  origins?: string[];
  /** Read the client address from X-Forwarded-For. Only safe behind a proxy that sets it. */
  trustProxy?: boolean;
  /** Rooms one address can open per hour. */
  roomsPerHour?: number;
}

const root = fileURLToPath(new URL('..', import.meta.url));
const publicDir = join(root, 'public');
const fontDir = join(root, 'node_modules/@fontsource-variable/onest/files');
const VENDOR: Record<string, string> = {
  '/vendor/qrcode.mjs': join(root, 'node_modules/qrcode-generator/dist/qrcode.mjs'),
  '/vendor/onest-latin.woff2': join(fontDir, 'onest-latin-wght-normal.woff2'),
  '/vendor/onest-latin-ext.woff2': join(fontDir, 'onest-latin-ext-wght-normal.woff2'),
  '/vendor/onest-cyrillic.woff2': join(fontDir, 'onest-cyrillic-wght-normal.woff2'),
};
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};
const HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; " +
    "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
  'Cache-Control': 'no-cache',
};

const Name = z
  .string()
  .max(200)
  .transform((s) => s.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 40))
  .refine((s) => s.length > 0);
const Lang = z.string().refine((code) => language(code) !== undefined);
const Secret = z.string().max(64);
const Command = z.discriminatedUnion('t', [
  z.object({ t: z.literal('create'), name: Name, lang: Lang, seats: z.number().int().min(2).max(6) }),
  z.object({ t: z.literal('peek'), code: Secret }),
  z.object({ t: z.literal('join'), code: Secret, name: Name, lang: Lang }),
  z.object({ t: z.literal('resume'), code: Secret, token: Secret, ack: z.number().int().min(0) }),
  z.object({ t: z.literal('ack'), seq: z.number().int().min(0) }),
  z.object({ t: z.literal('say'), cid: z.string().min(1).max(64), text: z.string().trim().min(1).max(2000) }),
  z.object({ t: z.literal('retry'), id: z.string().max(12) }),
  z.object({ t: z.literal('leave') }),
  z.object({ t: z.literal('end') }),
]);

export function createApp(options: AppOptions) {
  const rooms = new Rooms(options.translator, { ...DEFAULT_LIMITS, ...options.limits });
  const mayOpenRoom = hourlyLimit(options.roomsPerHour ?? 30);
  const http = createServer((req, res) => void serve(req, res));
  const sockets = new WebSocketServer({
    server: http,
    path: '/ws',
    maxPayload: 16 * 1024,
    perMessageDeflate: false,
    verifyClient: ({ origin, req }: { origin?: string; req: IncomingMessage }) =>
      sameOrigin(origin, req, options.origins ?? []),
  });

  const alive = new WeakSet<WebSocket>();
  sockets.on('connection', (socket, req) => {
    alive.add(socket);
    socket.on('pong', () => alive.add(socket));
    socket.on('error', () => socket.terminate());

    const link: Link = {
      send: (event) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
      },
      close: (code, reason) => socket.close(code, reason),
    };
    let seat: Seat | null = null;
    const loiter = setTimeout(() => seat || socket.close(4001, 'no room'), 30_000);

    socket.on('message', (data) => {
      const command = parse(String(data));
      if (!command) return link.send({ t: 'refused', why: 'invalid' });
      try {
        if (seat) {
          if (command.t === 'say') rooms.say(seat, command.cid, command.text);
          else if (command.t === 'ack') rooms.ack(seat, command.seq);
          else if (command.t === 'retry') rooms.retry(seat, command.id);
          else if (command.t === 'leave') rooms.leave(seat);
          else if (command.t === 'end') rooms.end(seat);
          return;
        }
        if (command.t === 'peek') link.send({ t: 'peek', ...rooms.peek(command.code) });
        else if (command.t === 'join') seat = rooms.join(command.code, command.name, command.lang, link);
        else if (command.t === 'resume') seat = rooms.resume(command.code, command.token, command.ack, link);
        else if (command.t === 'create') {
          if (!mayOpenRoom(address(req, options.trustProxy))) throw new Refused('busy');
          seat = rooms.create(command.name, command.lang, command.seats, link);
        }
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        link.send({ t: 'refused', why: error.message });
      }
    });
    socket.on('close', () => {
      clearTimeout(loiter);
      if (seat) rooms.disconnect(seat, link);
    });
  });

  // Phones drop connections without saying so; a missed pong is how we find out.
  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!alive.has(socket)) socket.terminate();
      else {
        alive.delete(socket);
        socket.ping();
      }
    }
  }, 25_000);
  const sweeper = setInterval(() => rooms.sweep(), 15_000);

  return {
    http,
    rooms,
    close() {
      clearInterval(heartbeat);
      clearInterval(sweeper);
      rooms.shutdown();
      for (const socket of sockets.clients) socket.close(1001);
      sockets.close();
      return new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}

function parse(data: string) {
  try {
    return Command.parse(JSON.parse(data));
  } catch {
    return null;
  }
}

/** Stops other websites from opening rooms through a visitor's browser. */
function sameOrigin(origin: string | undefined, req: IncomingMessage, extra: string[]) {
  if (!origin) return true; // not a browser
  if (extra.includes(origin)) return true;
  return URL.canParse(origin) && new URL(origin).host === req.headers.host;
}

function address(req: IncomingMessage, trustProxy = false) {
  // The last entry is the one our own proxy added; earlier ones can be forged.
  const forwarded = trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() : '';
  return forwarded || req.socket.remoteAddress || 'unknown';
}

function hourlyLimit(max: number) {
  let counts = new Map<string, number>();
  let resetAt = Date.now() + 3_600_000;
  return (key: string) => {
    if (Date.now() > resetAt) {
      counts = new Map();
      resetAt = Date.now() + 3_600_000;
    }
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return count <= max;
  };
}

async function serve(req: IncomingMessage, res: ServerResponse) {
  const respond = (status: number, type: string, body: string | Buffer) =>
    res.writeHead(status, { ...HEADERS, 'Content-Type': type }).end(req.method === 'HEAD' ? undefined : body);

  if (req.method !== 'GET' && req.method !== 'HEAD') return respond(405, 'text/plain', 'Method not allowed');
  let path: string;
  try {
    path = decodeURIComponent((req.url ?? '/').split('?')[0]);
  } catch {
    return respond(400, 'text/plain', 'Bad request');
  }
  if (path === '/healthz') return respond(200, 'text/plain', 'ok');

  const file = VENDOR[path] ?? normalize(join(publicDir, path === '/' ? 'index.html' : path));
  if (!VENDOR[path] && !file.startsWith(publicDir + sep)) return respond(404, 'text/plain', 'Not found');
  try {
    respond(200, TYPES[extname(file)] ?? 'application/octet-stream', await readFile(file));
  } catch {
    respond(404, 'text/plain', 'Not found');
  }
}
