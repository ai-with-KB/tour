import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { createApp, type AppOptions } from '../server/app.ts';
import type { TranslateRequest, Translator } from '../server/translate.ts';

export const fakeTranslator = (translate?: (r: TranslateRequest) => Promise<string>): Translator => ({
  kind: 'demo',
  translate: translate ?? (async (r) => `${r.to}:${r.message.text}`),
});

export async function startApp(options: Partial<AppOptions> = {}) {
  const app = createApp({ translator: fakeTranslator(), ...options });
  await new Promise<void>((resolve) => app.http.listen(0, '127.0.0.1', resolve));
  return { ...app, host: `127.0.0.1:${(app.http.address() as AddressInfo).port}` };
}

export class Client {
  readonly events: any[] = [];
  readonly socket: WebSocket;
  #waiting: (() => void)[] = [];

  constructor(host: string, origin?: string) {
    this.socket = new WebSocket(`ws://${host}/ws`, { origin });
    this.socket.on('message', (data) => {
      this.events.push(JSON.parse(String(data)));
      this.#waiting.splice(0).forEach((wake) => wake());
    });
  }

  static async open(host: string, first: object) {
    const client = new Client(host);
    await new Promise((resolve, reject) => client.socket.once('open', resolve).once('error', reject));
    client.send(first);
    return client;
  }

  send(command: object) {
    this.socket.send(JSON.stringify(command));
  }

  /** The first event matching the given fields, waiting for it if needed. */
  async next(match: Record<string, unknown>): Promise<any> {
    const deadline = AbortSignal.timeout(2000);
    for (;;) {
      const found = this.events.find((e) => Object.entries(match).every(([k, v]) => e[k] === v));
      if (found) return found;
      await new Promise<void>((resolve, reject) => {
        this.#waiting.push(resolve);
        deadline.addEventListener('abort', () => reject(new Error(`no ${JSON.stringify(match)} in ${JSON.stringify(this.events)}`)), { once: true });
      });
    }
  }

  close() {
    return new Promise((resolve) => {
      this.socket.once('close', resolve);
      this.socket.close();
    });
  }
}

/** Ann (English, host) and Bea (Spanish) in one room. */
export async function pair(host: string, seats = 2) {
  const ann = await Client.open(host, { t: 'create', name: 'Ann', lang: 'en', seats });
  const { code, token } = await ann.next({ t: 'welcome' });
  const bea = await Client.open(host, { t: 'join', code, name: 'Bea', lang: 'es' });
  const beaWelcome = await bea.next({ t: 'welcome' });
  await ann.next({ t: 'joined' });
  return { ann, bea, code: code as string, annToken: token as string, beaToken: beaWelcome.token as string };
}
