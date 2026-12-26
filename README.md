# Tolk

Private, temporary chat rooms where everyone types or speaks their own language.

One person opens a room and shares its link or QR code. Everyone picks their language. Each message arrives translated, as text and read aloud. When the chat ends, the room is deleted, and each person can save or download their own copy.

## Run it

Needs Node 22.18 or newer.

```bash
npm install
cp .env.example .env    # add your ANTHROPIC_API_KEY
npm start               # http://localhost:3000
```

Instead of a key in `.env`, you can sign in on your own machine: `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`

`npm run demo` runs without credentials. It tags messages (`[Español] hello`) instead of translating them.

`npm test` runs the tests and `npm run typecheck` checks types. There is no build step.

## Put it online

Host it anywhere that runs one long-lived Node process and supports WebSockets. A `Dockerfile` is included.

- **Use HTTPS.** Browsers only allow the microphone on HTTPS (or localhost).
- **Run a single instance.** Rooms live in that process's memory, so a restart closes every room, and a second instance wouldn't know about them.
- **Set `TRUST_PROXY=1`** if a proxy sits in front. The limit of 30 new rooms per address per hour depends on it.
- **There are no accounts.** Anyone who can reach the site can open rooms, and you pay for the translations. Set a spend limit in the Claude Console.

## What is private, and what isn't

- Room links carry a random 128-bit code after the `#`, so it isn't sent in page requests or logged by web servers. A link stops working once the room is full.
- The server has no database and never logs messages, names or room codes. It holds a message until everyone has received it, plus the last six as context for translation and any that failed to translate, so they can be retried.
- A room is deleted when the host ends it, one person is left, everyone has been disconnected for 10 minutes, nobody has written for an hour, or after 12 hours.
- **It is not end-to-end encrypted.** The server has to read messages to have them translated.
- **Messages go to Anthropic for translation.** The default model, Claude Opus 5.6, requires 30-day data retention at Anthropic. That is separate from the room being deleted.
- **Speech goes through the browser.** Chrome and Safari may send audio to Google or Apple to turn it into text. Where Chrome can do this on the device, the app asks for that.
- Anyone in a room can save a copy. "Save on this device" stores it unencrypted in that browser.

## Voice support

Chrome, Edge and Safari can turn speech into text. Firefox can't, so the microphone button is hidden and people type. Reading aloud works in all of them for the languages the device has voices for. The app says so when a voice is missing.

## Where things are

| | |
|---|---|
| `server/rooms.ts` | Rooms: joining, delivery, reconnecting, dissolving |
| `server/translate.ts` | The Claude prompt and request |
| `server/app.ts` | HTTP, WebSocket and input checks |
| `public/app.js` | The screens |
| `public/speech.js` | Listening and reading aloud |
| `public/languages.js` | Chat languages (52) |
| `public/i18n.js` | Interface text (10 languages, others see English) |
