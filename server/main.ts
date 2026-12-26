import { createApp } from './app.ts';
import { claudeTranslator, demoTranslator } from './translate.ts';

const env = process.env;
const port = Number(env.PORT ?? 3000);
const demo = env.TRANSLATOR === 'demo';
const model = env.TRANSLATION_MODEL || 'claude-opus-5-6';

const app = createApp({
  translator: demo ? demoTranslator() : claudeTranslator(model),
  origins: env.ALLOWED_ORIGINS?.split(',').map((s) => s.trim()).filter(Boolean),
  trustProxy: env.TRUST_PROXY === '1',
});

app.http.listen(port, () => {
  console.log(`Tolk is running at http://localhost:${port}`);
  console.log(demo ? 'Demo mode: messages are tagged, not translated.' : `Translating with ${model}.`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
