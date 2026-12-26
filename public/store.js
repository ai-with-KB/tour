// What stays on this device:
//  - preferences and chats the person chose to save, in localStorage
//  - the open chat, in sessionStorage, so a page refresh doesn't lose it (gone when the tab closes)

function read(storage, key, fallback) {
  try {
    return JSON.parse(storage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

export const prefs = { name: '', lang: '', autoRead: true, autoSend: true, ...read(localStorage, 'tolk.prefs', {}) };

export function setPrefs(changes) {
  Object.assign(prefs, changes);
  try {
    localStorage.setItem('tolk.prefs', JSON.stringify(prefs));
  } catch { /* private browsing: preferences last until the tab closes */ }
}

export const loadSession = () => read(sessionStorage, 'tolk.session', null);

export function storeSession(session) {
  try {
    if (session) sessionStorage.setItem('tolk.session', JSON.stringify(session));
    else sessionStorage.removeItem('tolk.session');
  } catch { /* storage full or blocked: only a page refresh would notice */ }
}

export const savedChats = () => read(localStorage, 'tolk.saved', []);

/** Throws if the device has no room left. */
export function saveChat(chat) {
  localStorage.setItem('tolk.saved', JSON.stringify([chat, ...savedChats().filter((c) => c.id !== chat.id)]));
}

export function deleteChat(id) {
  localStorage.setItem('tolk.saved', JSON.stringify(savedChats().filter((c) => c.id !== id)));
}
