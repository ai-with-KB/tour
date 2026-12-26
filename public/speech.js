// Voice in and out, using what the browser provides.
import { language } from './languages.js';

const Recognition = globalThis.SpeechRecognition ?? globalThis.webkitSpeechRecognition;
const synth = globalThis.speechSynthesis;

export const canListen = Boolean(Recognition);

const base = (tag) => tag.toLowerCase().replace('_', '-').split('-')[0];

/** The person's own regional variant if their browser lists one (es-MX over es-ES). */
function locale(code) {
  const fallback = language(code).speech;
  if (base(fallback) === 'zh') return fallback; // the region changes the language here
  return navigator.languages.find((tag) => tag.includes('-') && base(tag) === base(fallback)) ?? fallback;
}

// ---- Out loud ----

function voiceFor(code) {
  const wanted = locale(code).toLowerCase();
  const voices = synth.getVoices().map((voice) => ({ voice, tag: voice.lang.toLowerCase().replace('_', '-') }));
  const exact = voices.find((v) => v.tag === wanted);
  if (exact || base(wanted) === 'zh') return exact?.voice;
  return voices.find((v) => base(v.tag) === base(wanted))?.voice;
}

/** Whether this device can read the language aloud. Voices load late in some browsers, so wait a little. */
export async function hasVoice(code) {
  if (!synth) return false;
  for (let tries = 0; tries < 8; tries++) {
    if (voiceFor(code)) return true;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

/** Phones only allow speech after a tap, so call this from one. */
export function unlockVoice() {
  if (synth) synth.speak(new SpeechSynthesisUtterance(''));
}

// Chrome goes silent partway through long utterances, so speak a sentence or so at a time.
function pieces(text) {
  const out = [];
  let piece = '';
  for (const part of text.match(/[^.!?。！？।؟\n]+[.!?。！？।؟\n]*|[.!?。！？।؟\n]+/gu) ?? []) {
    if (piece && piece.length + part.length > 180) {
      out.push(piece);
      piece = '';
    }
    piece += part;
  }
  return piece.trim() ? [...out, piece] : out;
}

const queue = [];
const speaking = new Set(); // keeps utterances alive: Chrome drops events for collected ones
let held = false;

export function readAloud(text, code) {
  if (!synth) return;
  queue.push({ text, code });
  flush();
}

function flush() {
  if (held) return;
  for (const { text, code } of queue.splice(0)) {
    const voice = voiceFor(code);
    if (!voice) continue;
    for (const piece of pieces(text)) {
      const utterance = new SpeechSynthesisUtterance(piece);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onend = utterance.onerror = () => speaking.delete(utterance);
      speaking.add(utterance);
      synth.speak(utterance);
    }
  }
}

export function hush() {
  queue.length = 0;
  speaking.clear();
  synth?.cancel();
}

// ---- Listening ----

/**
 * Listen for one turn of speech.
 * @param {string} code
 * @param {{ onText(text: string): void, onEnd(text: string, problem?: 'blocked' | 'nothing'): void }} handlers
 * @returns {{ stop(): void, cancel(): void }}
 */
export function listen(code, { onText, onEnd }) {
  hush();
  held = true; // or the microphone would pick up messages being read aloud
  const recognition = new Recognition();
  recognition.lang = locale(code);
  recognition.interimResults = true;
  let text = '';
  let problem;
  let cancelled = false;

  recognition.onresult = (event) => {
    text = Array.from(event.results, (result) => result[0].transcript).join('').trim();
    if (!cancelled) onText(text);
  };
  recognition.onerror = (event) => {
    if (event.error === 'not-allowed' || event.error === 'service-not-allowed') problem = 'blocked';
  };
  recognition.onend = () => {
    held = false;
    if (!cancelled) onEnd(text, text ? undefined : (problem ?? 'nothing'));
    flush();
  };

  void start();
  return {
    stop: () => recognition.stop(),
    cancel() {
      cancelled = true;
      recognition.abort();
    },
  };

  async function start() {
    // Newer Chrome can recognise some languages without sending audio anywhere. Prefer that when it's ready.
    try {
      const local = await Recognition.available?.({ langs: [recognition.lang], processLocally: true });
      if (local === 'available') recognition.processLocally = true;
    } catch { /* not supported */ }
    if (cancelled) return recognition.onend(undefined);
    try {
      recognition.start();
    } catch {
      recognition.onend(undefined);
    }
  }
}
