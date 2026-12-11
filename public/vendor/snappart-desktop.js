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

  // node_modules/@tauri-apps/plugin-http/dist-js/index.js
  var ERROR_REQUEST_CANCELLED = "Request cancelled";
  var bodyFinalizer = typeof FinalizationRegistry !== "undefined" && typeof WeakRef !== "undefined" ? new FinalizationRegistry((dropBody) => {
    void dropBody();
  }) : void 0;
  async function readRequestBody(request) {
    const signal = request.signal;
    if (signal.aborted) {
      throw new Error(ERROR_REQUEST_CANCELLED);
    }
    if (request.body === null) {
      return new ArrayBuffer(0);
    }
    const reader = request.body.getReader();
    const abort = () => {
      void reader.cancel().catch(() => {
      });
    };
    signal.addEventListener("abort", abort, { once: true });
    try {
      const body = new ReadableStream({
        async pull(controller) {
          const { done, value } = await reader.read();
          if (done)
            controller.close();
          else
            controller.enqueue(value);
        }
      });
      return await new Response(body).arrayBuffer();
    } catch (error) {
      abort();
      throw error;
    } finally {
      signal.removeEventListener("abort", abort);
      reader.releaseLock();
    }
  }
  function patchResponse(response, url, headers) {
    Object.defineProperty(response, "url", { value: url, writable: false });
    Object.defineProperty(response, "headers", {
      value: new Headers(headers),
      writable: false
    });
    Object.defineProperty(response, "clone", {
      value: function() {
        return patchResponse(Response.prototype.clone.call(this), url, headers);
      }
    });
    return response;
  }
  async function fetch2(input, init) {
    const maxRedirections = init?.maxRedirections;
    const connectTimeout = init?.connectTimeout;
    const proxy = init?.proxy;
    const danger = init?.danger;
    if (init) {
      delete init.maxRedirections;
      delete init.connectTimeout;
      delete init.proxy;
      delete init.danger;
    }
    const headers = init?.headers ? init.headers instanceof Headers ? init.headers : new Headers(init.headers) : new Headers();
    const req = new Request(input, init);
    const signal = req.signal;
    const buffer = await readRequestBody(req);
    for (const [key, value] of req.headers) {
      if (!headers.get(key)) {
        headers.set(key, value);
      }
    }
    const headersArray = headers instanceof Headers ? Array.from(headers.entries()) : Array.isArray(headers) ? headers : Object.entries(headers);
    const mappedHeaders = headersArray.map(([name, val]) => [
      name,
      // we need to ensure we have all header values as strings
      // eslint-disable-next-line
      typeof val === "string" ? val : val.toString()
    ]);
    if (signal.aborted) {
      throw new Error(ERROR_REQUEST_CANCELLED);
    }
    const clientConfig = {
      method: req.method,
      url: req.url,
      headers: mappedHeaders,
      maxRedirections,
      connectTimeout,
      proxy,
      danger
    };
    const rid = await invoke("plugin:http|fetch", new Uint8Array(buffer), {
      headers: {
        "client-config": encodeURIComponent(JSON.stringify(clientConfig))
      }
    });
    let requestCancelled = false;
    const abortRequest = () => {
      if (requestCancelled)
        return;
      requestCancelled = true;
      void invoke("plugin:http|fetch_cancel", { rid }).catch(() => {
      });
    };
    if (signal.aborted) {
      abortRequest();
      throw new Error(ERROR_REQUEST_CANCELLED);
    }
    let response;
    try {
      signal.addEventListener("abort", abortRequest, { once: true });
      response = await invoke("plugin:http|fetch_send", {
        rid
      });
    } catch (error) {
      if (signal.aborted) {
        throw Object.assign(new Error(ERROR_REQUEST_CANCELLED), { cause: error });
      }
      throw error;
    } finally {
      signal.removeEventListener("abort", abortRequest);
    }
    if (signal.aborted) {
      abortRequest();
      throw new Error(ERROR_REQUEST_CANCELLED);
    }
    const { status, statusText, url, headers: responseHeaders, rid: responseRid } = response;
    let bodyController;
    const finalizerToken = {};
    let bodyClosed = false;
    const finishBody = () => {
      bodyClosed = true;
      bodyFinalizer?.unregister(finalizerToken);
      signal.removeEventListener("abort", abortBody);
      bodyController = void 0;
    };
    const dropBody = () => {
      if (bodyClosed)
        return Promise.resolve();
      finishBody();
      return invoke("plugin:http|fetch_cancel_body", {
        rid: responseRid
      }).catch(() => {
      });
    };
    const abortBody = () => {
      bodyController?.deref()?.error(ERROR_REQUEST_CANCELLED);
      void dropBody();
    };
    const readChunk = async (controller) => {
      try {
        const data = await invoke("plugin:http|fetch_read_body", {
          rid: responseRid
        });
        if (bodyClosed)
          return;
        const dataUint8 = new Uint8Array(data);
        const lastByte = dataUint8[dataUint8.byteLength - 1];
        const actualData = dataUint8.slice(0, dataUint8.byteLength - 1);
        if (lastByte === 1) {
          finishBody();
          controller.close();
          return;
        }
        controller.enqueue(actualData);
      } catch (error) {
        if (bodyClosed)
          return;
        controller.error(error);
        void dropBody();
      }
    };
    const source = {
      start: (controller) => {
        bodyController = bodyFinalizer ? new WeakRef(controller) : { deref: () => controller };
        signal.addEventListener("abort", abortBody, { once: true });
      },
      pull: (controller) => readChunk(controller),
      cancel: () => dropBody()
    };
    try {
      const body = req.method === "HEAD" || [101, 103, 204, 205, 304].includes(status) ? null : new ReadableStream(source);
      if (body !== null) {
        bodyFinalizer?.register(source, dropBody, finalizerToken);
      }
      return patchResponse(new Response(body, { status, statusText }), url, responseHeaders);
    } catch (error) {
      void dropBody();
      throw error;
    }
  }

  // node_modules/@tauri-apps/plugin-dialog/dist-js/index.js
  async function open(options = {}) {
    if (typeof options === "object") {
      Object.freeze(options);
    }
    return await invoke("plugin:dialog|open", { options });
  }
  async function save(options = {}) {
    if (typeof options === "object") {
      Object.freeze(options);
    }
    return await invoke("plugin:dialog|save", { options });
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
  function parseFileInfo(r) {
    return {
      isFile: r.isFile,
      isDirectory: r.isDirectory,
      isSymlink: r.isSymlink,
      size: r.size,
      mtime: r.mtime !== null ? new Date(r.mtime) : null,
      atime: r.atime !== null ? new Date(r.atime) : null,
      birthtime: r.birthtime !== null ? new Date(r.birthtime) : null,
      readonly: r.readonly,
      fileAttributes: r.fileAttributes,
      dev: r.dev,
      ino: r.ino,
      mode: r.mode,
      nlink: r.nlink,
      uid: r.uid,
      gid: r.gid,
      rdev: r.rdev,
      blksize: r.blksize,
      blocks: r.blocks
    };
  }
  function fromBytes(buffer) {
    const bytes = new Uint8ClampedArray(buffer);
    const size = bytes.byteLength;
    let x = 0;
    for (let i = 0; i < size; i++) {
      const byte = bytes[i];
      x *= 256;
      x += byte;
    }
    return x;
  }
  var FileHandle = class extends Resource {
    /**
     * Reads up to `p.byteLength` bytes into `p`. It resolves to the number of
     * bytes read (`0` < `n` <= `p.byteLength`) and rejects if any error
     * encountered. Even if `read()` resolves to `n` < `p.byteLength`, it may
     * use all of `p` as scratch space during the call. If some data is
     * available but not `p.byteLength` bytes, `read()` conventionally resolves
     * to what is available instead of waiting for more.
     *
     * When `read()` encounters end-of-file condition, it resolves to EOF
     * (`null`).
     *
     * When `read()` encounters an error, it rejects with an error.
     *
     * Callers should always process the `n` > `0` bytes returned before
     * considering the EOF (`null`). Doing so correctly handles I/O errors that
     * happen after reading some bytes and also both of the allowed EOF
     * behaviors.
     *
     * @example
     * ```typescript
     * import { open, BaseDirectory } from "@tauri-apps/plugin-fs"
     * // if "$APPCONFIG/foo/bar.txt" contains the text "hello world":
     * const file = await open("foo/bar.txt", { baseDir: BaseDirectory.AppConfig });
     * const buf = new Uint8Array(100);
     * const numberOfBytesRead = await file.read(buf); // 11 bytes
     * const text = new TextDecoder().decode(buf);  // "hello world"
     * await file.close();
     * ```
     *
     * @param buffer The buffer the file contents are read into.
     * @returns A promise resolving to the number of bytes read, or `null` when the end of the file was reached.
     * @since 2.0.0
     */
    async read(buffer) {
      if (buffer.byteLength === 0) {
        return 0;
      }
      const data = await invoke("plugin:fs|read", {
        rid: this.rid,
        len: buffer.byteLength
      });
      const nread = fromBytes(data.slice(-8));
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
      buffer.set(bytes.slice(0, bytes.length - 8));
      return nread === 0 ? null : nread;
    }
    /**
     * Seek sets the offset for the next `read()` or `write()` to offset,
     * interpreted according to `whence`: `Start` means relative to the
     * start of the file, `Current` means relative to the current offset,
     * and `End` means relative to the end. Seek resolves to the new offset
     * relative to the start of the file.
     *
     * Seeking to an offset before the start of the file is an error. Seeking to
     * any positive offset is legal, but the behavior of subsequent I/O
     * operations on the underlying object is implementation-dependent.
     * It returns the number of cursor position.
     *
     * @example
     * ```typescript
     * import { open, SeekMode, BaseDirectory } from '@tauri-apps/plugin-fs';
     *
     * // Given hello.txt pointing to file with "Hello world", which is 11 bytes long:
     * const file = await open('hello.txt', { read: true, write: true, truncate: true, create: true, baseDir: BaseDirectory.AppLocalData });
     * await file.write(new TextEncoder().encode("Hello world"));
     *
     * // Seek 6 bytes from the start of the file
     * console.log(await file.seek(6, SeekMode.Start)); // "6"
     * // Seek 2 more bytes from the current position
     * console.log(await file.seek(2, SeekMode.Current)); // "8"
     * // Seek backwards 2 bytes from the end of the file
     * console.log(await file.seek(-2, SeekMode.End)); // "9" (e.g. 11-2)
     *
     * await file.close();
     * ```
     *
     * @param offset The number of bytes the cursor is moved by.
     * @param whence Defines the position the `offset` is relative to.
     * @returns A promise resolving to the new cursor position, relative to the start of the file.
     * @since 2.0.0
     */
    async seek(offset, whence) {
      return await invoke("plugin:fs|seek", {
        rid: this.rid,
        offset,
        whence
      });
    }
    /**
     * Returns a {@linkcode FileInfo } for this file.
     *
     * @example
     * ```typescript
     * import { open, BaseDirectory } from '@tauri-apps/plugin-fs';
     * const file = await open("file.txt", { read: true, baseDir: BaseDirectory.AppLocalData });
     * const fileInfo = await file.stat();
     * console.log(fileInfo.isFile); // true
     * await file.close();
     * ```
     *
     * @returns A promise resolving to the metadata of this file.
     * @since 2.0.0
     */
    async stat() {
      const res = await invoke("plugin:fs|fstat", {
        rid: this.rid
      });
      return parseFileInfo(res);
    }
    /**
     * Truncates or extends this file, to reach the specified `len`.
     * If `len` is not specified then the entire file contents are truncated.
     *
     * @example
     * ```typescript
     * import { open, BaseDirectory } from '@tauri-apps/plugin-fs';
     *
     * // truncate the entire file
     * const file = await open("my_file.txt", { read: true, write: true, create: true, baseDir: BaseDirectory.AppLocalData });
     * await file.truncate();
     *
     * // truncate part of the file
     * const file = await open("my_file.txt", { read: true, write: true, create: true, baseDir: BaseDirectory.AppLocalData });
     * await file.write(new TextEncoder().encode("Hello World"));
     * await file.truncate(7);
     * const data = new Uint8Array(32);
     * await file.read(data);
     * console.log(new TextDecoder().decode(data)); // Hello W
     * await file.close();
     * ```
     *
     * @param len The length the file is truncated or extended to, in bytes. When not provided the entire file contents are truncated.
     * @since 2.0.0
     */
    async truncate(len) {
      await invoke("plugin:fs|ftruncate", {
        rid: this.rid,
        len
      });
    }
    /**
     * Writes `data.byteLength` bytes from `data` to the underlying data stream. It
     * resolves to the number of bytes written from `data` (`0` <= `n` <=
     * `data.byteLength`) or reject with the error encountered that caused the
     * write to stop early. `write()` must reject with a non-null error if
     * would resolve to `n` < `data.byteLength`. `write()` must not modify the
     * slice data, even temporarily.
     *
     * @example
     * ```typescript
     * import { open, BaseDirectory } from '@tauri-apps/plugin-fs';
     * const encoder = new TextEncoder();
     * const data = encoder.encode("Hello world");
     * const file = await open("bar.txt", { write: true, baseDir: BaseDirectory.AppLocalData });
     * const bytesWritten = await file.write(data); // 11
     * await file.close();
     * ```
     *
     * @param data The bytes written to the file.
     * @returns A promise resolving to the number of bytes written.
     * @since 2.0.0
     */
    async write(data) {
      return await invoke("plugin:fs|write", {
        rid: this.rid,
        data
      });
    }
  };
  async function open2(path, options) {
    if (path instanceof URL && path.protocol !== "file:") {
      throw new TypeError("Must be a file URL.");
    }
    const rid = await invoke("plugin:fs|open", {
      path: path instanceof URL ? path.toString() : path,
      options
    });
    return new FileHandle(rid);
  }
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
  async function writeFile(path, data, options) {
    if (path instanceof URL && path.protocol !== "file:") {
      throw new TypeError("Must be a file URL.");
    }
    if (data instanceof ReadableStream) {
      const file = await open2(path, {
        read: false,
        create: true,
        write: true,
        ...options,
        // overwrite the previous contents, like when writing a buffer
        truncate: !options?.append
      });
      const reader = data.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done)
            break;
          await file.write(value);
        }
      } finally {
        reader.releaseLock();
        await file.close();
      }
    } else {
      await invoke("plugin:fs|write_file", data, {
        headers: {
          path: encodeURIComponent(path instanceof URL ? path.toString() : path),
          options: JSON.stringify(options)
        }
      });
    }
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
      return { ok: false, status: 0, text: "", error: aborted ? "timeout" : "network" };
    } finally {
      clearTimeout(timer);
    }
  }
  async function http(url, opts) {
    const options = opts || {};
    if (!isTauri()) return browserHttp(url, options);
    const timeoutMs = options.timeoutMs || 2e4;
    try {
      const res = await fetch2(url, {
        method: options.method || "GET",
        headers: options.headers || {},
        body: options.body,
        connectTimeout: timeoutMs
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text };
    } catch (err) {
      const message = err && err.message ? String(err.message) : "";
      const timedOut = /timeout|timed out/i.test(message);
      return { ok: false, status: 0, text: "", error: timedOut ? "timeout" : "network" };
    }
  }
  async function saveBytes(defaultName, bytes, filters) {
    if (!isTauri()) return null;
    const path = await save({
      defaultPath: defaultName,
      filters: filters || []
    });
    if (!path) return null;
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    await writeFile(path, data);
    return path;
  }
  async function openFile() {
    if (!isTauri()) return null;
    const path = await open({
      multiple: false,
      filters: [{ name: "3D model", extensions: ["stl", "3mf", "obj"] }]
    });
    if (!path || Array.isArray(path)) return null;
    const bytes = await readFile(path);
    return { name: fileName(path), bytes };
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
    saveBytes,
    openFile,
    keySet,
    keyGet,
    keyClear
  };
})();
