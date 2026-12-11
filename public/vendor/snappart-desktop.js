(() => {
  // node_modules/@tauri-apps/api/external/tslib/tslib.es6.js
  function __classPrivateFieldGet(receiver, state, kind, f) {
    if (kind === "a" && !f) throw new TypeError("Private accessor was defined without a getter");
    if (typeof state === "function" ? receiver !== state || !f : !state.has(receiver)) throw new TypeError("Cannot read private member from an object whose class did not declare it");
    return kind === "m" ? f : kind === "a" ? f.call(receiver) : f ? f.value : state.get(receiver);
  }
  function __classPrivateFieldSet(receiver, state, value, kind, f) {
    if (kind === "m") throw new TypeError("Private method is not writable");
    if (kind === "a" && !f) throw new TypeError("Private accessor was defined without a setter");
    if (typeof state === "function" ? receiver !== state || !f : !state.has(receiver)) throw new TypeError("Cannot write private member to an object whose class did not declare it");
    return kind === "a" ? f.call(receiver, value) : f ? f.value = value : state.set(receiver, value), value;
  }

  // node_modules/@tauri-apps/api/core.js
  var _Channel_instances;
  var _Channel_onmessage;
  var _Channel_nextMessageIndex;
  var _Channel_pendingMessages;
  var _Channel_messageEndIndex;
  var _Channel_deliver;
  var _Resource_rid;
  var SERIALIZE_TO_IPC_FN = "__TAURI_TO_IPC_KEY__";
  function transformCallback(callback, once = false) {
    return window.__TAURI_INTERNALS__.transformCallback(callback, once);
  }
  var Channel = class {
    constructor(onmessage) {
      _Channel_instances.add(this);
      _Channel_onmessage.set(this, void 0);
      _Channel_nextMessageIndex.set(this, 0);
      _Channel_pendingMessages.set(this, []);
      _Channel_messageEndIndex.set(this, void 0);
      __classPrivateFieldSet(this, _Channel_onmessage, onmessage || (() => {
      }), "f");
      this.id = transformCallback((rawMessage) => {
        const index = rawMessage.index;
        if ("end" in rawMessage) {
          if (index == __classPrivateFieldGet(this, _Channel_nextMessageIndex, "f")) {
            this.cleanupCallback();
          } else {
            __classPrivateFieldSet(this, _Channel_messageEndIndex, index, "f");
          }
          return;
        }
        const message = rawMessage.message;
        if (index == __classPrivateFieldGet(this, _Channel_nextMessageIndex, "f")) {
          __classPrivateFieldGet(this, _Channel_instances, "m", _Channel_deliver).call(this, message);
          __classPrivateFieldSet(this, _Channel_nextMessageIndex, __classPrivateFieldGet(this, _Channel_nextMessageIndex, "f") + 1, "f");
          while (__classPrivateFieldGet(this, _Channel_nextMessageIndex, "f") in __classPrivateFieldGet(this, _Channel_pendingMessages, "f")) {
            const message2 = __classPrivateFieldGet(this, _Channel_pendingMessages, "f")[__classPrivateFieldGet(this, _Channel_nextMessageIndex, "f")];
            __classPrivateFieldGet(this, _Channel_instances, "m", _Channel_deliver).call(this, message2);
            delete __classPrivateFieldGet(this, _Channel_pendingMessages, "f")[__classPrivateFieldGet(this, _Channel_nextMessageIndex, "f")];
            __classPrivateFieldSet(this, _Channel_nextMessageIndex, __classPrivateFieldGet(this, _Channel_nextMessageIndex, "f") + 1, "f");
          }
          if (__classPrivateFieldGet(this, _Channel_nextMessageIndex, "f") === __classPrivateFieldGet(this, _Channel_messageEndIndex, "f")) {
            this.cleanupCallback();
          }
        } else {
          __classPrivateFieldGet(this, _Channel_pendingMessages, "f")[index] = message;
        }
      });
    }
    cleanupCallback() {
      window.__TAURI_INTERNALS__.unregisterCallback(this.id);
    }
    /**
     * The handler called for every message sent by the Rust side of this channel.
     *
     * Assigning a new handler replaces the previous one; messages that arrived
     * before a handler was set are not replayed, so set it (or pass it to the
     * constructor) before sending the channel to the backend.
     */
    set onmessage(handler) {
      __classPrivateFieldSet(this, _Channel_onmessage, handler, "f");
    }
    get onmessage() {
      return __classPrivateFieldGet(this, _Channel_onmessage, "f");
    }
    [(_Channel_onmessage = /* @__PURE__ */ new WeakMap(), _Channel_nextMessageIndex = /* @__PURE__ */ new WeakMap(), _Channel_pendingMessages = /* @__PURE__ */ new WeakMap(), _Channel_messageEndIndex = /* @__PURE__ */ new WeakMap(), _Channel_instances = /* @__PURE__ */ new WeakSet(), _Channel_deliver = function _Channel_deliver2(message) {
      try {
        __classPrivateFieldGet(this, _Channel_onmessage, "f").call(this, message);
      } catch (error) {
        queueMicrotask(() => {
          throw error;
        });
      }
    }, SERIALIZE_TO_IPC_FN)]() {
      return `__CHANNEL__:${this.id}`;
    }
    toJSON() {
      return this[SERIALIZE_TO_IPC_FN]();
    }
  };
  async function invoke(cmd, args = {}, options) {
    return window.__TAURI_INTERNALS__.invoke(cmd, args, options);
  }
  var Resource = class {
    get rid() {
      return __classPrivateFieldGet(this, _Resource_rid, "f");
    }
    constructor(rid) {
      _Resource_rid.set(this, void 0);
      __classPrivateFieldSet(this, _Resource_rid, rid, "f");
    }
    /**
     * Destroys and cleans up this resource from memory.
     * **You should not call any method on this object anymore and should drop any reference to it.**
     *
     * @remarks Uses the `core:resources:allow-close` permission, which is part of
     * the `core:resources:default` permission set enabled by default.
     */
    async close() {
      return invoke("plugin:resources|close", {
        rid: this.rid
      });
    }
    async [(_Resource_rid = /* @__PURE__ */ new WeakMap(), Symbol.asyncDispose)]() {
      await this.close();
    }
  };

  // node_modules/@tauri-apps/plugin-dialog/dist-js/index.js
  async function open(options = {}) {
    if (typeof options === "object") {
      Object.freeze(options);
    }
    return await invoke("plugin:dialog|open", { options });
  }

  // node_modules/@tauri-apps/api/path.js
  var BaseDirectory;
  (function(BaseDirectory2) {
    BaseDirectory2[BaseDirectory2["Audio"] = 1] = "Audio";
    BaseDirectory2[BaseDirectory2["Cache"] = 2] = "Cache";
    BaseDirectory2[BaseDirectory2["Config"] = 3] = "Config";
    BaseDirectory2[BaseDirectory2["Data"] = 4] = "Data";
    BaseDirectory2[BaseDirectory2["LocalData"] = 5] = "LocalData";
    BaseDirectory2[BaseDirectory2["Document"] = 6] = "Document";
    BaseDirectory2[BaseDirectory2["Download"] = 7] = "Download";
    BaseDirectory2[BaseDirectory2["Picture"] = 8] = "Picture";
    BaseDirectory2[BaseDirectory2["Public"] = 9] = "Public";
    BaseDirectory2[BaseDirectory2["Video"] = 10] = "Video";
    BaseDirectory2[BaseDirectory2["Resource"] = 11] = "Resource";
    BaseDirectory2[BaseDirectory2["Temp"] = 12] = "Temp";
    BaseDirectory2[BaseDirectory2["AppConfig"] = 13] = "AppConfig";
    BaseDirectory2[BaseDirectory2["AppData"] = 14] = "AppData";
    BaseDirectory2[BaseDirectory2["AppLocalData"] = 15] = "AppLocalData";
    BaseDirectory2[BaseDirectory2["AppCache"] = 16] = "AppCache";
    BaseDirectory2[BaseDirectory2["AppLog"] = 17] = "AppLog";
    BaseDirectory2[BaseDirectory2["Desktop"] = 18] = "Desktop";
    BaseDirectory2[BaseDirectory2["Executable"] = 19] = "Executable";
    BaseDirectory2[BaseDirectory2["Font"] = 20] = "Font";
    BaseDirectory2[BaseDirectory2["Home"] = 21] = "Home";
    BaseDirectory2[BaseDirectory2["Runtime"] = 22] = "Runtime";
    BaseDirectory2[BaseDirectory2["Template"] = 23] = "Template";
  })(BaseDirectory || (BaseDirectory = {}));

  // node_modules/@tauri-apps/plugin-fs/dist-js/index.js
  var SeekMode;
  (function(SeekMode2) {
    SeekMode2[SeekMode2["Start"] = 0] = "Start";
    SeekMode2[SeekMode2["Current"] = 1] = "Current";
    SeekMode2[SeekMode2["End"] = 2] = "End";
  })(SeekMode || (SeekMode = {}));
  async function readFile(path, options) {
    if (path instanceof URL && path.protocol !== "file:") {
      throw new TypeError("Must be a file URL.");
    }
    const arr = await invoke("plugin:fs|read_file", {
      path: path instanceof URL ? path.toString() : path,
      options
    });
    return arr instanceof ArrayBuffer ? new Uint8Array(arr) : Uint8Array.from(arr);
  }

  // src/desktop-entry.js
  function isTauri() {
    return typeof globalThis !== "undefined" && !!globalThis.__TAURI_INTERNALS__;
  }
  function fileName(path) {
    const parts = String(path).split(/[/\\]/);
    return parts[parts.length - 1] || "model";
  }
  async function browserHttp(url, opts) {
    const timeoutMs = opts.timeoutMs || 2e4;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: opts.method || "GET",
        headers: opts.headers || {},
        body: opts.body,
        signal: controller.signal
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text };
    } catch (err) {
      const aborted = err && (err.name === "AbortError" || err.name === "TimeoutError");
      return { ok: false, status: 0, text: "", error: aborted ? "timeout" : "network", kind: aborted ? "timeout" : "refused" };
    } finally {
      clearTimeout(timer);
    }
  }
  async function browserStream(url, opts, onChunk) {
    const timeoutMs = opts.timeoutMs || 6e5;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: opts.method || "GET",
        headers: opts.headers || {},
        body: opts.body,
        signal: controller.signal
      });
      if (!res.ok || !res.body || !res.body.getReader) {
        const text = await res.text();
        if (res.ok && text) onChunk(text);
        return { ok: res.ok, status: res.status, text: res.ok ? "" : text };
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (; ; ) {
        const piece = await reader.read();
        if (piece.done) break;
        const text = decoder.decode(piece.value, { stream: true });
        if (text) onChunk(text);
      }
      const rest = decoder.decode();
      if (rest) onChunk(rest);
      return { ok: true, status: res.status, text: "" };
    } catch (err) {
      const aborted = err && (err.name === "AbortError" || err.name === "TimeoutError");
      return { ok: false, status: 0, text: "", error: aborted ? "timeout" : "network", kind: aborted ? "timeout" : "refused" };
    } finally {
      clearTimeout(timer);
    }
  }
  async function http(url, opts) {
    const options = opts || {};
    if (!isTauri()) return browserHttp(url, options);
    try {
      const reply = await invoke("http_request", {
        method: options.method || "GET",
        url: String(url),
        headers: options.headers || {},
        body: options.body == null ? null : String(options.body),
        timeoutSecs: options.timeoutMs ? Math.ceil(options.timeoutMs / 1e3) : null
      });
      return {
        ok: !!(reply && reply.ok),
        status: reply && reply.status ? reply.status : 0,
        text: reply && reply.text ? reply.text : "",
        error: reply && reply.error ? reply.error : "",
        kind: reply && reply.kind ? reply.kind : ""
      };
    } catch (err) {
      const message = err && err.message ? String(err.message) : "network";
      const timedOut = /timeout|timed out/i.test(message);
      return { ok: false, status: 0, text: "", error: timedOut ? "timeout" : message, kind: timedOut ? "timeout" : "other" };
    }
  }
  async function stream(url, opts) {
    const options = opts || {};
    const onChunk = typeof options.onChunk === "function" ? options.onChunk : () => {
    };
    if (!isTauri()) return browserStream(url, options, onChunk);
    try {
      let finished;
      const ended = new Promise((resolve) => {
        finished = resolve;
      });
      const channel = new Channel();
      channel.onmessage = (msg) => {
        if (!msg) return;
        if (msg.chunk) {
          try {
            onChunk(String(msg.chunk));
          } catch (err) {
          }
        }
        if (msg.done) finished();
      };
      const reply = await invoke("http_stream", {
        method: options.method || "GET",
        url: String(url),
        headers: options.headers || {},
        body: options.body == null ? null : String(options.body),
        timeoutSecs: Math.ceil((options.timeoutMs || 6e5) / 1e3),
        onChunk: channel
      });
      await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 3e3))]);
      return {
        ok: !!(reply && reply.ok),
        status: reply && reply.status ? reply.status : 0,
        text: reply && reply.text ? reply.text : "",
        error: reply && reply.error ? reply.error : "",
        kind: reply && reply.kind ? reply.kind : ""
      };
    } catch (err) {
      const message = err && err.message ? String(err.message) : "network";
      const timedOut = /timeout|timed out/i.test(message);
      return { ok: false, status: 0, text: "", error: timedOut ? "timeout" : message, kind: timedOut ? "timeout" : "other" };
    }
  }
  async function readBytes(path) {
    const bytes = await readFile(path);
    return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  }
  async function testConfig() {
    if (!isTauri()) return { fixtures: "", ollama: "" };
    try {
      const cfg = await invoke("packaged_test_config");
      return {
        fixtures: cfg && cfg.fixtures ? cfg.fixtures : "",
        ollama: cfg && cfg.ollama ? cfg.ollama : ""
      };
    } catch (err) {
      return { fixtures: "", ollama: "" };
    }
  }
  function testDialogPath(kind) {
    const hook = globalThis.__snappartTestDialog;
    if (!hook || hook.enabled !== true) return "";
    if (kind === "import") return hook.importPath || "";
    return "";
  }
  async function saveBytes(defaultName, bytes, filters) {
    if (!isTauri()) return null;
    const filter = filters && filters[0] || {};
    const chosen = await invoke("pick_export_path", {
      defaultName: String(defaultName || "SnapPart3D_Export"),
      filterName: String(filter.name || "Files"),
      extensions: Array.isArray(filter.extensions) ? filter.extensions : []
    });
    if (!chosen) return null;
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    await invoke("write_export", data);
    return chosen;
  }
  async function openFile() {
    if (!isTauri()) return null;
    const path = await open({
      title: "SnapPart Import",
      multiple: false,
      filters: [{ name: "3D model", extensions: ["stl", "3mf", "obj"] }]
    });
    const chosen = path && !Array.isArray(path) ? path : testDialogPath("import");
    if (!chosen) return null;
    const bytes = await readFile(chosen);
    return { name: fileName(chosen), bytes };
  }
  async function keySet(account, secret) {
    if (!isTauri()) return { ok: false, error: "keychain-unavailable" };
    try {
      await invoke("key_set", { account, secret });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: "keychain-unavailable" };
    }
  }
  async function keyGet(account) {
    if (!isTauri()) return { ok: false, error: "keychain-unavailable" };
    try {
      const value = await invoke("key_get", { account });
      return { ok: true, value };
    } catch (err) {
      return { ok: false, error: "keychain-unavailable" };
    }
  }
  async function keyClear(account) {
    if (!isTauri()) return { ok: false, error: "keychain-unavailable" };
    try {
      await invoke("key_clear", { account });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: "keychain-unavailable" };
    }
  }
  globalThis.SnapPartDesktop = {
    isTauri,
    http,
    stream,
    readBytes,
    testConfig,
    saveBytes,
    openFile,
    keySet,
    keyGet,
    keyClear
  };
})();
