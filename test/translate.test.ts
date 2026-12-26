import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { claudeTranslator, TranslationError } from '../server/translate.ts';

/** Stands in for the Claude API, so these check our request and error handling, not translation quality. */
async function fakeClaude(t: TestContext, status: number, body: object) {
  const requests: any[] = [];
  const server = createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    requests.push({ headers: req.headers, body: JSON.parse(data) });
    res.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const before = { ...process.env };
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = 'test';
  t.after(() => {
    process.env = before;
    server.closeAllConnections();
    server.close();
  });
  return requests;
}

const reply = (text: string, stop_reason = 'end_turn') => ({
  id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason, stop_sequence: null,
  content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 },
});
const request = () => ({
  from: 'en', to: 'es', message: { speaker: 'Ann', text: 'Is she coming?' },
  earlier: [{ speaker: 'Bea', text: 'Mi hermana llega hoy' }], signal: AbortSignal.timeout(5000),
});
const reason = (expected: string) => (error: unknown) => error instanceof TranslationError && error.reason === expected;

test('sends the message as data and returns the translation', async (t) => {
  const requests = await fakeClaude(t, 200, reply('{"translation":"¿Viene ella?"}'));
  assert.equal(await claudeTranslator('claude-opus-5-6').translate(request()), '¿Viene ella?');
  const { body, headers } = requests[0];
  assert.match(body.system, /from English into Spanish/);
  assert.ok(!body.system.includes('Is she coming'));
  assert.deepEqual(JSON.parse(body.messages[0].content).message, { speaker: 'Ann', text: 'Is she coming?' });
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.equal(body.fallbacks, 'default');
  assert.match(String(headers['anthropic-beta']), /server-side-fallback-2026-07-01/);
});

test('leaves fallbacks out for models that do not support them', async (t) => {
  const requests = await fakeClaude(t, 200, reply('{"translation":"x"}'));
  await claudeTranslator('claude-haiku-5-5').translate(request());
  assert.equal(requests[0].body.fallbacks, undefined);
});

test('refusals and malformed replies count as failures', async (t) => {
  await fakeClaude(t, 200, reply('', 'refusal'));
  await assert.rejects(claudeTranslator('claude-opus-5-6').translate(request()), reason('failed'));
  await fakeClaude(t, 200, reply('{"transl', 'max_tokens'));
  await assert.rejects(claudeTranslator('claude-opus-5-6').translate(request()), reason('failed'));
});

test('a rejected key is reported as a setup problem', async (t) => {
  await fakeClaude(t, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
  await assert.rejects(claudeTranslator('claude-opus-5-6').translate(request()), reason('setup'));
});

test('missing credentials are reported as a setup problem', async (t) => {
  const requests = await fakeClaude(t, 200, reply('{"translation":"x"}'));
  delete process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_CONFIG_DIR = '/nonexistent';
  process.env.HOME = '/nonexistent';
  await assert.rejects(claudeTranslator('claude-opus-5-6').translate(request()), reason('setup'));
  assert.equal(requests.length, 0);
});
