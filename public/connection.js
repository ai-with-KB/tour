// A WebSocket to a room that reconnects by itself and resumes where it left off.

export class Connection {
  #socket = null;
  #timer = 0;
  #attempt = 0;
  #closed = false;
  #hiddenAt = 0;

  /**
   * @param {() => object} hello the first command on every new socket: create or join, then resume
   * @param {{ onEvent(event: any): void, onDown(): void, onReplaced(): void }} handlers
   */
  constructor(hello, handlers) {
    this.hello = hello;
    this.handlers = handlers;
    this.wake = () => {
      if (document.hidden) this.#hiddenAt = Date.now();
      // A phone waking up can hold a socket that looks open but is dead, so start a fresh one.
      else if (this.#socket?.readyState !== WebSocket.OPEN || Date.now() - this.#hiddenAt > 10_000) this.#open();
    };
    document.addEventListener('visibilitychange', this.wake);
    addEventListener('online', this.wake);
    this.#open();
  }

  send(command) {
    if (this.#socket?.readyState !== WebSocket.OPEN) return false;
    this.#socket.send(JSON.stringify(command));
    return true;
  }

  close() {
    this.#closed = true;
    clearTimeout(this.#timer);
    document.removeEventListener('visibilitychange', this.wake);
    removeEventListener('online', this.wake);
    this.#socket?.close();
  }

  #open() {
    if (this.#closed) return;
    clearTimeout(this.#timer);
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    const previous = this.#socket;
    this.#socket = socket;
    previous?.close();
    socket.onopen = () => socket.send(JSON.stringify(this.hello()));
    socket.onmessage = ({ data }) => {
      if (socket !== this.#socket || this.#closed) return;
      this.#attempt = 0;
      this.handlers.onEvent(JSON.parse(data));
    };
    socket.onclose = ({ code }) => {
      if (socket !== this.#socket || this.#closed) return;
      if (code === 4000) {
        this.close();
        this.handlers.onReplaced();
        return;
      }
      this.handlers.onDown();
      this.#timer = setTimeout(() => this.#open(), Math.min(500 * 2 ** this.#attempt++, 8000));
    };
  }
}

/** Ask the server one question and hang up. */
export function ask(command) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    socket.onopen = () => socket.send(JSON.stringify(command));
    socket.onmessage = ({ data }) => {
      resolve(JSON.parse(data));
      socket.close();
    };
    socket.onclose = () => reject(new Error('disconnected'));
  });
}
