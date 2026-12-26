import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { TranslationError } from '../server/translate.ts';
import { Client, fakeTranslator, pair, startApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp({ roomsPerHour: 1000 }); });
after(() => app.close());

test('each person gets the message in their own language', async () => {
  const { ann, bea } = await pair(app.host);
  ann.send({ t: 'say', cid: 'a', text: 'hello' });
  const heard = await bea.next({ t: 'message' });
  assert.equal(heard.text, 'hello');
  assert.equal(heard.pending, true);
  assert.equal(heard.cid, undefined);
  assert.equal((await bea.next({ t: 'translation', id: heard.id })).text, 'es:hello');
  assert.equal((await ann.next({ t: 'message' })).cid, 'a');
  assert.ok(!ann.events.some((e) => e.t === 'translation'));
});

test('people who share a language are not translated for', async () => {
  const { ann, code } = await pair(app.host, 3);
  const cat = await Client.open(app.host, { t: 'join', code, name: 'Cat', lang: 'en' });
  await cat.next({ t: 'welcome' });
  ann.send({ t: 'say', cid: 'a', text: 'hello' });
  assert.equal((await cat.next({ t: 'message' })).pending, false);
});

test('a full room turns people away, and so does an unknown code', async () => {
  const { code } = await pair(app.host);
  const eve = await Client.open(app.host, { t: 'join', code, name: 'Eve', lang: 'fr' });
  assert.equal((await eve.next({ t: 'refused' })).why, 'full');
  const lost = await Client.open(app.host, { t: 'peek', code: 'nope' });
  assert.equal((await lost.next({ t: 'refused' })).why, 'gone');
});

test('ending the chat removes the room and nobody can come back', async () => {
  const { ann, bea, code, beaToken } = await pair(app.host);
  const size = app.rooms.size;
  ann.send({ t: 'end' });
  await bea.next({ t: 'ended' });
  assert.equal(app.rooms.size, size - 1);
  const back = await Client.open(app.host, { t: 'resume', code, token: beaToken, ack: 0 });
  assert.equal((await back.next({ t: 'refused' })).why, 'gone');
});

test('a guest cannot end the room for a group, but the last one standing closes it', async () => {
  const { ann, bea, code } = await pair(app.host, 3);
  const cat = await Client.open(app.host, { t: 'join', code, name: 'Cat', lang: 'fr' });
  await cat.next({ t: 'welcome' });
  bea.send({ t: 'end' });
  ann.send({ t: 'leave' });
  await bea.next({ t: 'left', name: 'Ann' });
  assert.ok(!bea.events.some((e) => e.t === 'ended'));
  cat.send({ t: 'leave' });
  await bea.next({ t: 'ended' });
});

test('messages sent while someone is disconnected arrive when they return, once', async () => {
  const { ann, bea, code, beaToken } = await pair(app.host);
  ann.send({ t: 'say', cid: '1', text: 'first' });
  const seen = await bea.next({ t: 'translation' });
  await bea.close();
  ann.send({ t: 'say', cid: '2', text: 'second' });
  await ann.next({ t: 'message', text: 'second' });
  const back = await Client.open(app.host, { t: 'resume', code, token: beaToken, ack: seen.seq });
  await back.next({ t: 'translation', text: 'es:second' });
  assert.ok(!back.events.some((e) => e.text === 'first'));
});

test('a resent message is not repeated', async () => {
  const { ann, bea } = await pair(app.host);
  ann.send({ t: 'say', cid: 'x', text: 'once' });
  ann.send({ t: 'say', cid: 'x', text: 'once' });
  ann.send({ t: 'say', cid: 'y', text: 'after' });
  await bea.next({ t: 'message', text: 'after' });
  assert.equal(bea.events.filter((e) => e.t === 'message' && e.text === 'once').length, 1);
});

test('flooding is refused', async () => {
  const { ann } = await pair(app.host);
  for (let i = 0; i < 16; i++) ann.send({ t: 'say', cid: `c${i}`, text: 'hey' });
  assert.equal((await ann.next({ t: 'slow' })).cid, 'c15');
});

test('a failed translation can be retried, with the same context', async (t) => {
  let fail = true;
  const requests: any[] = [];
  const own = await startApp({
    translator: fakeTranslator(async (r) => {
      requests.push(r);
      if (fail) throw new TranslationError('failed', 'test');
      return 'hola';
    }),
  });
  t.after(() => own.close());
  t.mock.method(console, 'error', () => {});
  const { ann, bea } = await pair(own.host);
  ann.send({ t: 'say', cid: '1', text: 'hello' });
  const { id } = await bea.next({ t: 'translation', failed: 'failed' });
  fail = false;
  bea.send({ t: 'retry', id });
  await bea.next({ t: 'translation', text: 'hola' });
  assert.deepEqual(requests[1].message, { speaker: 'Ann', text: 'hello' });
  ann.send({ t: 'say', cid: '2', text: 'again' });
  await bea.next({ t: 'message', text: 'again' });
  assert.deepEqual(requests[2].earlier, [{ speaker: 'Ann', text: 'hello' }]);
});

test('ending the chat cancels translations in progress', async (t) => {
  let signal: AbortSignal | undefined;
  const own = await startApp({ translator: fakeTranslator((r) => { signal = r.signal; return new Promise(() => {}); }) });
  t.after(() => own.close());
  const { ann, bea } = await pair(own.host);
  ann.send({ t: 'say', cid: '1', text: 'hello' });
  await bea.next({ t: 'message' });
  ann.send({ t: 'end' });
  await bea.next({ t: 'ended' });
  assert.equal(signal?.aborted, true);
});

test('abandoned, idle and old rooms dissolve', async (t) => {
  const minutes = 60_000;
  const own = await startApp();
  t.after(() => own.close());
  const { ann, bea } = await pair(own.host);
  own.rooms.sweep(Date.now() + 9 * minutes);
  assert.equal(own.rooms.size, 1);
  own.rooms.sweep(Date.now() + 61 * minutes);
  assert.equal((await ann.next({ t: 'ended' })).reason, 'idle');

  const second = await pair(own.host);
  await second.bea.close();
  await second.ann.next({ t: 'room', room: second.ann.events.at(-1).room });
  own.rooms.sweep(Date.now() + 16 * minutes);
  await second.ann.next({ t: 'ended' });

  const third = await pair(own.host);
  await Promise.all([third.ann.close(), third.bea.close()]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  own.rooms.sweep(Date.now() + 11 * minutes);
  assert.equal(own.rooms.size, 0);
  void bea;
});

test('one address can only open so many rooms', async (t) => {
  const own = await startApp({ roomsPerHour: 1 });
  t.after(() => own.close());
  await pair(own.host);
  const more = await Client.open(own.host, { t: 'create', name: 'Ann', lang: 'en', seats: 2 });
  assert.equal((await more.next({ t: 'refused' })).why, 'busy');
});

test('other websites cannot connect, and bad input is refused', async () => {
  const foreign = new Client(app.host, 'https://evil.example');
  await assert.rejects(new Promise((resolve, reject) => foreign.socket.once('open', resolve).once('error', reject)), /401/);
  for (const bad of [{ t: 'create', name: ' \u200b ', lang: 'en', seats: 2 }, { t: 'create', name: 'A', lang: 'xx', seats: 2 }, { t: 'create', name: 'A', lang: 'en', seats: 99 }]) {
    const client = await Client.open(app.host, bad);
    assert.equal((await client.next({ t: 'refused' })).why, 'invalid');
  }
});

test('only public files are served', async () => {
  assert.equal((await fetch(`http://${app.host}/`)).status, 200);
  assert.equal((await fetch(`http://${app.host}/vendor/qrcode.mjs`)).status, 200);
  for (const path of ['/..%2fpackage.json', '/%2e%2e/server/main.ts', '/package.json', '/%00', '/%']) {
    assert.ok((await fetch(`http://${app.host}${path}`)).status >= 400, path);
  }
});
