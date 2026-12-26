import qrcode from '/vendor/qrcode.mjs';
import { ask, Connection } from './connection.js';
import { h, icon, qrImage } from './dom.js';
import { formatDate, formatTime, languageName, setInterfaceLanguage, t } from './i18n.js';
import { detectLanguage, LANGUAGES, language } from './languages.js';
import { canListen, hasVoice, hush, listen, readAloud, unlockVoice } from './speech.js';
import { deleteChat, loadSession, prefs, saveChat, savedChats, setPrefs, storeSession } from './store.js';

const app = document.getElementById('app');

/**
 * The chat in this tab, or null.
 * items: { kind: 'message', id, mine, name, lang, text, at, pending, translation, failed } or { kind: 'note', key, name, at }
 * unsent: { cid, text }, kept until the server echoes them back
 */
let session = loadSession();
let connection = null;

if (!language(prefs.lang)) prefs.lang = detectLanguage(navigator.languages);
setInterfaceLanguage(prefs.lang);

function route() {
  if (session?.over) return showOver();
  if (session) return openChat(resume);
  const code = location.hash.match(/^#\/r\/([\w-]{10,64})$/)?.[1];
  if (code) void showInvite(code);
  else showHome();
}

function show(view, ...children) {
  document.querySelectorAll('dialog').forEach((d) => d.remove());
  app.className = view;
  app.replaceChildren(...children);
  scrollTo(0, 0);
}

let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.className = 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = ''), 4500);
}

// ---- Home and invite ----

const GREETING = {
  en: 'See you at six?', es: '¿Nos vemos a las seis?', fr: 'On se voit à six heures ?', de: 'Sehen wir uns um sechs?',
  pt: 'A gente se vê às seis?', ru: 'Увидимся в шесть?', hi: 'छह बजे मिलते हैं?', ar: 'نلتقي في السادسة؟',
  'zh-Hans': '六点见？', ja: '六時に会おう？',
};

function picture(other = prefs.lang === 'ja' ? 'es' : 'ja') {
  const mine = GREETING[prefs.lang] ? prefs.lang : 'en';
  if (!GREETING[other] || other === mine) other = mine === 'ja' ? 'es' : 'ja';
  return h('div', { cls: 'picture', 'aria-hidden': 'true' },
    h('div', { cls: 'big-bubble' },
      h('p', { lang: mine }, h('bdi', {}, GREETING[mine])),
      h('p', { lang: other }, h('bdi', {}, GREETING[other]))));
}

function languageSelect(onchange) {
  return h('select', { id: 'lang', onchange },
    LANGUAGES.map((l) => h('option', { value: l.code, selected: l.code === prefs.lang }, l.name)));
}

/** Name and language fields shared by both forms. Changing the language redraws the page in it. */
function identityFields(redraw) {
  const name = h('input', { id: 'name', required: true, maxlength: '40', autocomplete: 'given-name', value: prefs.name, dir: 'auto' });
  name.addEventListener('input', () => setPrefs({ name: name.value }));
  const lang = languageSelect(() => {
    setPrefs({ lang: lang.value });
    setInterfaceLanguage(prefs.lang);
    redraw();
    document.getElementById('lang').focus();
  });
  return [
    h('label', { for: 'lang' }, t('yourLanguage')), lang,
    h('label', { for: 'name' }, t('yourName')), name,
  ];
}

const logo = () => h('a', { cls: 'logo', href: '#' }, h('img', { src: '/icon.svg', alt: '', width: '28', height: '28' }), 'Tolk');

let seats = 2;
function showHome() {
  const seatChoice = (count, label) => h('label', {},
    h('input', { type: 'radio', name: 'seats', checked: seats === count, onchange: () => (seats = count) }), h('span', {}, label));
  const saved = savedChats();

  show('home',
    picture(),
    h('main', {},
      logo(),
      h('h1', {}, t('title')),
      h('p', { cls: 'lead' }, t('intro')),
      h('form', {
        onsubmit: (event) => {
          event.preventDefault();
          enter({ t: 'create', name: prefs.name, lang: prefs.lang, seats });
        },
      },
        identityFields(showHome),
        h('fieldset', {}, h('legend', {}, t('roomFor')), h('div', { cls: 'choice' }, seatChoice(2, t('two')), seatChoice(6, t('group')))),
        h('button', { cls: 'primary' }, t('start'))),
      h('p', { cls: 'small' }, t('privacy')),
      saved.length > 0 && h('section', {},
        h('h2', {}, t('saved')),
        h('ul', { cls: 'saved' }, saved.map((chat) => h('li', {},
          h('button', { onclick: () => showSaved(chat) },
            h('strong', { dir: 'auto' }, chat.people.map((p) => p.name).join(', ')),
            h('span', {}, formatDate(chat.at)))))))));
}

async function showInvite(code) {
  let info;
  try {
    info = await ask({ t: 'peek', code });
  } catch {
    info = { t: 'refused', why: 'error' };
  }
  if (session) return;
  if (info.t === 'refused') return showRefused(info.why);

  const draw = () => {
    show('home',
      picture(info.hostLang),
      h('main', {},
        logo(),
        h('h1', {}, t('invitedBy', { name: info.host })),
        h('p', { cls: 'lead' }, t('invitedLead', { name: info.host, lang: languageName(info.hostLang) })),
        h('form', {
          onsubmit: (event) => {
            event.preventDefault();
            enter({ t: 'join', code, name: prefs.name, lang: prefs.lang });
          },
        }, identityFields(draw), h('button', { cls: 'primary' }, t('join'))),
        h('p', { cls: 'small' }, t('keepNote'), ' ', t('privacy'))));
  };
  draw();
}

function showRefused(why) {
  const [title, lead] = why === 'gone' ? [t('gone'), t('goneLead')] : why === 'full' ? [t('full'), t('fullLead')] : [t('error'), ''];
  show('home', picture(), h('main', {}, logo(), h('h1', {}, title), h('p', { cls: 'lead' }, lead),
    h('div', { cls: 'actions' },
      why === 'error' && h('button', { cls: 'primary', onclick: route }, t('retry')),
      h('button', { cls: why === 'error' ? 'quiet' : 'primary', onclick: goHome }, t('newRoom')))));
}

function goHome() {
  history.replaceState(null, '', '/');
  route();
}

// ---- The room ----

const resume = () => ({ t: 'resume', code: session.code, token: session.token, ack: session.ack });

function enter(command) {
  if (!command.name.trim() || connection) return;
  unlockVoice();
  const button = app.querySelector('button.primary');
  button.disabled = true;
  connection = new Connection(() => (session ? resume() : command), {
    onEvent(event) {
      if (session) return onEvent(event);
      if (event.t === 'welcome') {
        history.replaceState(null, '', '/');
        session = { code: event.code, token: event.token, you: event.you, lang: command.lang, startedAt: Date.now(), ack: 0, items: [], unsent: [], met: {} };
        drawChat();
        onEvent(event);
      } else if (event.t === 'refused') {
        hangUp();
        if (event.why === 'busy') {
          button.disabled = false;
          toast(t('busy'));
        } else showRefused(event.why);
      }
    },
    onDown() {
      if (session) return setOnline(false);
      hangUp();
      button.disabled = false;
      toast(t('error'));
    },
    onReplaced: showElsewhere,
  });
}

function openChat(hello) {
  setInterfaceLanguage(session.lang);
  drawChat();
  setOnline(false);
  connection = new Connection(hello, { onEvent, onDown: () => setOnline(false), onReplaced: showElsewhere });
}

function hangUp() {
  connection?.close();
  connection = null;
}

function showElsewhere() {
  connection = null;
  session = null;
  storeSession(null);
  show('home', picture(), h('main', {}, logo(), h('h1', {}, t('elsewhere')),
    h('div', { cls: 'actions' }, h('button', { cls: 'primary', onclick: goHome }, t('newRoom')))));
}

function onEvent(event) {
  if (event.seq) {
    if (event.seq <= session.ack) return; // already have it
    session.ack = event.seq;
    connection.send({ t: 'ack', seq: event.seq });
  }
  switch (event.t) {
    case 'welcome':
      session.demo = event.translator === 'demo';
      setRoom(event.room);
      setOnline(true);
      for (const { cid, text } of session.unsent) connection.send({ t: 'say', cid, text });
      break;
    case 'room':
      setRoom(event.room);
      break;
    case 'message': {
      const { id, name, lang, text, at, pending, cid } = event;
      const mine = event.from === session.you;
      if (cid) session.unsent = session.unsent.filter((u) => u.cid !== cid);
      addItem({ kind: 'message', id, mine, name, lang, text, at, pending: pending && !mine });
      break;
    }
    case 'translation': {
      const item = session.items.find((i) => i.id === event.id);
      if (!item) break;
      Object.assign(item, { pending: false, translation: event.text, failed: event.failed });
      drawItem(item);
      break;
    }
    case 'joined':
    case 'left':
      addItem({ kind: 'note', key: event.t, name: event.name, at: event.at });
      break;
    case 'slow': {
      const unsent = session.unsent.find((u) => u.cid === event.cid);
      session.unsent = session.unsent.filter((u) => u !== unsent);
      drawUnsent();
      if (unsent && !chat.input.value) setInput(unsent.text);
      toast(t('slow'));
      break;
    }
    case 'ended':
      return finish();
    case 'refused':
      if (event.why === 'gone') return finish();
      toast(t('error'));
  }
  storeSession(session);
  readNew();
}

function finish() {
  hangUp();
  chat?.listening?.cancel();
  hush();
  session.over = true;
  for (const item of session.items) item.pending = false;
  storeSession(session);
  showOver();
}

function send(text) {
  const cid = Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, '0')).join('');
  session.unsent.push({ cid, text });
  storeSession(session);
  drawUnsent();
  connection.send({ t: 'say', cid, text });
}

// Read messages aloud in the order they were sent, waiting for slower translations.
function readNew() {
  while (chat.read < session.items.length) {
    const item = session.items[chat.read];
    if (item.pending) return;
    chat.read++;
    if (item.kind === 'message' && !item.mine && !item.failed && prefs.autoRead) readAloud(item.translation ?? item.text, session.lang);
  }
}

// ---- Chat view ----

let chat = null;

function drawChat() {
  const log = h('ol', { cls: 'log', role: 'log', 'aria-label': 'Tolk' });
  const unsent = h('ol', { cls: 'log unsent' });
  const invite = h('div', { cls: 'waiting' });
  const people = h('ul', { cls: 'people' });
  const status = h('p', { cls: 'status', role: 'status' });
  const inviteButton = h('button', { cls: 'round', title: t('invite'), 'aria-label': t('invite'), onclick: () => dialog(inviteCard()) }, icon('invite'));
  const endButton = h('button', { cls: 'quiet', onclick: confirmEnd });
  const scroller = h('div', { cls: 'scroller' }, h('div', { cls: 'column' }, invite, log, unsent));

  const input = h('textarea', {
    id: 'message', rows: 1, maxlength: '2000', dir: 'auto', lang: session.lang, enterkeyhint: 'send',
    placeholder: t('write', { lang: languageName(session.lang) }), 'aria-label': t('write', { lang: languageName(session.lang) }),
    oninput: () => setInput(input.value),
    onkeydown: (event) => {
      // isComposing: Enter confirms a word in Japanese, Chinese and Korean keyboards
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    },
  });
  const cancelButton = h('button', { type: 'button', cls: 'round cancel', title: t('cancel'), 'aria-label': t('cancel'), onclick: () => stopListening(true) }, icon('close'));
  const micButton = h('button', { type: 'button', cls: 'round mic', title: t('speak'), 'aria-label': t('speak'), onclick: toggleMic }, icon('mic'));
  const sendButton = h('button', { cls: 'round send', title: t('send'), 'aria-label': t('send') }, icon('send'));
  const composer = h('form', {
    cls: 'composer',
    onsubmit: (event) => {
      event.preventDefault();
      submit();
    },
  }, cancelButton, input, canListen && micButton, sendButton);

  chat = { log, unsent, invite, people, status, inviteButton, endButton, scroller, input, micButton, composer, rows: new Map(), read: session.items.length, listening: null };
  show('chat',
    h('header', {}, people, inviteButton,
      h('button', { cls: 'round', title: t('settings'), 'aria-label': t('settings'), onclick: () => dialog(settingsCard()) }, icon('settings')),
      endButton),
    status, scroller, composer);

  for (const item of session.items) drawItem(item);
  drawUnsent();
  if (session.room) setRoom(session.room);
  setInput('');
  void hasVoice(session.lang).then((ok) => {
    if (!ok && session && !session.over && prefs.autoRead) toast(t('noVoice', { lang: languageName(session.lang) }));
  });
}

function setOnline(online) {
  chat.status.textContent = online ? (session.demo ? t('demo') : '') : t('reconnecting');
}

function setRoom(room) {
  session.room = room;
  for (const p of room.people) session.met[p.id] = { name: p.name, lang: p.lang };
  const others = room.people.filter((p) => p.id !== session.you);
  const full = room.people.length >= room.seats;
  const alone = others.length === 0;

  chat.people.replaceChildren(...others.map((p) => h('li', { cls: p.online ? '' : 'offline', title: p.online ? '' : t('offline') },
    h('strong', { dir: 'auto' }, p.name), h('span', {}, p.online ? languageName(p.lang) : t('offline')))));
  if (alone) chat.people.append(h('li', {}, h('strong', {}, 'Tolk')));

  chat.inviteButton.hidden = full || alone;
  chat.endButton.textContent = room.host === session.you ? t('end') : t('leave');
  if (alone !== chat.alone) {
    chat.alone = alone;
    chat.invite.replaceChildren(...(alone ? inviteCard(true) : []));
    // Nobody to talk to yet, so nothing to type.
    chat.composer.hidden = alone;
    if (full) document.querySelector('dialog')?.close();
  }
}

function addItem(item) {
  session.items.push(item);
  drawItem(item);
  drawUnsent();
}

function drawItem(item) {
  const atBottom = chat.scroller.scrollHeight - chat.scroller.scrollTop - chat.scroller.clientHeight < 120;
  const row = messageRow(item, true);
  const existing = item.id && chat.rows.get(item.id);
  if (existing) existing.replaceWith(row);
  else chat.log.append(row);
  if (item.id) chat.rows.set(item.id, row);
  if (atBottom || item.mine) scrollDown();
}

function drawUnsent() {
  chat.unsent.replaceChildren(...session.unsent.map(({ text }) => messageRow({ kind: 'message', mine: true, text }, true)));
  if (session.unsent.length) scrollDown();
}

const scrollDown = () => requestAnimationFrame(() => chat && (chat.scroller.scrollTop = chat.scroller.scrollHeight));

/** One line of the chat. `live` adds the controls that only work while the room is open. */
function messageRow(item, live) {
  if (item.kind === 'note') return h('li', { cls: 'note' }, t(item.key, { name: item.name }));
  const time = item.at && h('time', {}, formatTime(item.at));
  const speech = (cls, text, lang) => h('p', { cls, lang, dir: 'auto' }, text);
  if (item.mine) return h('li', { cls: 'mine' }, h('div', { cls: 'bubble' }, speech('said', item.text)), h('footer', {}, time));

  const heard = item.translation ?? item.text;
  const problem = item.failed && h('p', { cls: 'problem' },
    item.failed === 'setup' ? t('setup') : t('failed'), ' ',
    live && item.failed !== 'setup' && h('button', { cls: 'link', onclick: () => retry(item) }, t('retry')));
  return h('li', { cls: 'theirs' },
    h('div', { cls: 'bubble' },
      speech('said', heard, item.translation ? session?.lang : item.lang),
      item.translation && speech('original', item.text, item.lang),
      item.pending && h('p', { cls: 'pending' }, t('translating')),
      problem),
    h('footer', {}, h('span', { dir: 'auto' }, item.name), time,
      live && !item.pending && !item.failed && h('button', { cls: 'play', title: t('play'), 'aria-label': t('play'), onclick: () => { hush(); readAloud(heard, session.lang); } }, icon('sound'))));
}

function retry(item) {
  if (!connection.send({ t: 'retry', id: item.id })) return;
  Object.assign(item, { failed: undefined, pending: true });
  drawItem(item);
}

// ---- Composer ----

function setInput(text) {
  const { input, composer } = chat;
  if (input.value !== text) input.value = text;
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  composer.classList.toggle('has-text', text.trim() !== '');
}

function submit() {
  if (chat.listening) return stopListening(false);
  const text = chat.input.value.trim();
  if (!text) return;
  send(text);
  setInput('');
  chat.input.focus();
}

function toggleMic() {
  if (chat.listening) return stopListening(false);
  const before = chat.input.value.trim();
  const withBefore = (text) => (before ? `${before} ${text}` : text);
  const here = chat;
  const done = (text) => {
    here.listening = null;
    here.composer.classList.remove('listening');
    here.input.readOnly = false;
    here.input.placeholder = t('write', { lang: languageName(session.lang) });
    here.micButton.replaceChildren(icon('mic'));
    here.micButton.setAttribute('aria-label', t('speak'));
    setInput(text);
  };
  const turn = listen(session.lang, {
    onText: (text) => setInput(withBefore(text)),
    onEnd(text, problem) {
      if (here !== chat || !session || session.over) return;
      done(text ? withBefore(text) : before);
      if (problem) toast(t(problem === 'blocked' ? 'micDenied' : 'noSpeech'));
      else if (prefs.autoSend) submit();
    },
  });
  chat.listening = { stop: turn.stop, cancel() { turn.cancel(); done(before); } };
  chat.composer.classList.add('listening');
  chat.input.readOnly = true;
  chat.input.placeholder = t('listening');
  chat.micButton.replaceChildren(icon('stop'));
  chat.micButton.setAttribute('aria-label', t('send'));
}

function stopListening(cancel) {
  if (cancel) chat.listening?.cancel();
  else chat.listening?.stop();
}

// ---- Dialogs ----

function dialog(children) {
  const el = h('dialog', { onclose: () => el.remove(), onclick: (event) => event.target === el && el.close() },
    h('div', {}, h('button', { cls: 'round shut', title: t('close'), 'aria-label': t('close'), onclick: () => el.close() }, icon('close')), children));
  document.body.append(el);
  el.showModal();
  return el;
}

function inviteCard(waiting = false) {
  const link = `${location.origin}/#/r/${session.code}`;
  const code = qrcode(0, 'M');
  code.addData(link);
  code.make();
  const field = h('input', { cls: 'link-field', readonly: true, value: link, dir: 'ltr', 'aria-label': t('copy'), onfocus: (event) => event.target.select() });
  return [
    h('h2', {}, t(waiting ? 'waiting' : 'invite')),
    h('p', {}, t('inviteLead')),
    qrImage(code, link),
    field,
    h('div', { cls: 'actions' },
      h('button', {
        cls: 'primary',
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(link);
            toast(t('copied'));
          } catch {
            field.focus();
          }
        },
      }, t('copy')),
      navigator.share && h('button', { cls: 'quiet', onclick: () => navigator.share({ url: link }).catch(() => {}) }, t('share'))),
  ];
}

function settingsCard() {
  const toggle = (key, after) => h('label', { cls: 'switch' }, h('span', {}, t(key)),
    h('input', { type: 'checkbox', role: 'switch', checked: prefs[key], onchange: (event) => { setPrefs({ [key]: event.target.checked }); after?.(); } }));
  return [
    h('h2', {}, t('settings')),
    toggle('autoRead', () => prefs.autoRead || hush()),
    canListen ? toggle('autoSend') : h('p', {}, t('noMic')),
    h('p', { cls: 'small' }, t('keepNote'), ' ', t('privacy')),
  ];
}

function confirmEnd() {
  const everyone = session.room.host === session.you;
  const box = dialog([
    h('h2', {}, t(everyone ? 'endAsk' : 'leaveAsk')),
    h('p', {}, t('endLead')),
    h('div', { cls: 'actions' },
      h('button', { cls: 'primary', onclick: () => { box.close(); if (!connection.send({ t: everyone ? 'end' : 'leave' })) toast(t('reconnecting')); } }, t(everyone ? 'end' : 'leave')),
      h('button', { cls: 'quiet', onclick: () => box.close() }, t('stay'))),
  ]);
}

// ---- After the chat ----

const transcript = (items) => h('ol', { cls: 'log' }, items.map((item) => messageRow(item, false)));

function asText(record) {
  const lines = record.items.map((item) => {
    if (item.kind === 'note') return `[${formatTime(item.at)}] ${t(item.key, { name: item.name })}`;
    const original = item.translation ? `\n    (${language(item.lang).name}) ${item.text}` : '';
    return `[${formatTime(item.at)}] ${item.name}: ${item.translation ?? item.text}${original}`;
  });
  return `Tolk, ${formatDate(record.at)}\n${record.people.map((p) => `${p.name} (${language(p.lang).name})`).join(', ')}\n\n${lines.join('\n')}\n`;
}

function download(record) {
  const url = URL.createObjectURL(new Blob([asText(record)], { type: 'text/plain;charset=utf-8' }));
  const day = new Date(record.at);
  const stamp = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  h('a', { href: url, download: `tolk-${stamp}.txt` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function showOver() {
  const hasMessages = session.items.some((item) => item.kind === 'message');
  const record = {
    id: `${session.startedAt}-${session.you}`,
    at: session.startedAt,
    lang: session.lang,
    people: Object.values(session.met),
    items: session.items,
  };
  const forget = () => {
    session = null;
    storeSession(null);
    goHome();
  };
  const save = h('button', {
    cls: 'primary',
    onclick: () => {
      try {
        saveChat(record);
        save.textContent = t('isSaved');
        save.disabled = true;
        leave.textContent = t('newRoom');
      } catch {
        toast(t('error'));
      }
    },
  }, t('save'));
  const leave = h('button', { cls: 'quiet', onclick: forget }, t(hasMessages ? 'discard' : 'newRoom'));
  show('after', h('main', {},
    logo(),
    h('h1', {}, t('over')),
    h('p', { cls: 'lead' }, t(hasMessages ? 'overLead' : 'overEmpty')),
    h('div', { cls: 'actions' }, hasMessages && [save, h('button', { cls: 'quiet', onclick: () => download(record) }, t('download'))], leave),
    hasMessages && transcript(record.items)));
  app.querySelector('.logo').removeAttribute('href'); // a stray tap must not lose the only copy
}

function showSaved(record) {
  show('after', h('main', {},
    logo(),
    h('h1', { dir: 'auto' }, record.people.map((p) => p.name).join(', ')),
    h('p', { cls: 'lead' }, formatDate(record.at)),
    h('div', { cls: 'actions' },
      h('button', { cls: 'primary', onclick: showHome }, t('back')),
      h('button', { cls: 'quiet', onclick: () => download(record) }, t('download')),
      h('button', { cls: 'quiet', onclick: () => { deleteChat(record.id); showHome(); } }, t('delete'))),
    transcript(record.items)));
  app.querySelector('.logo').addEventListener('click', (event) => { event.preventDefault(); showHome(); });
}

addEventListener('hashchange', () => session || route());
route();
