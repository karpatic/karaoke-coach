/** Password-unlocked static library. Keys and decoded data are never persisted. */
const FORMAT = 'karaoke-coach-vault';
const ITERATIONS = 600000;
const MAGIC = new TextEncoder().encode('KCVLT001');
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal:true});
const ID = /^[a-f0-9]{32}$/;
const ASSET = /^vault:([a-f0-9]{32})$/;
const MAX_ASSET_BYTES = 100 * 1024 * 1024;
const aborted = () => new DOMException('Library locked or request cancelled.', 'AbortError');

function saltBytes(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error('Invalid encrypted library salt.');
  const bytes = Uint8Array.from(atob(value), character => character.charCodeAt(0));
  if (bytes.length !== 32) throw new Error('Invalid encrypted library salt.');
  return bytes;
}

function validateManifest(raw) {
  if (!raw || raw.format !== FORMAT || raw.version !== 1 || !ID.test(raw.libraryId || '') ||
      raw.kdf?.name !== 'PBKDF2' || raw.kdf.hash !== 'SHA-256' || raw.kdf.iterations !== ITERATIONS) {
    throw new Error('This encrypted library format is not supported.');
  }
  return {libraryId:raw.libraryId, salt:saltBytes(raw.kdf.salt)};
}

function validateLibrary(raw) {
  if (!raw || raw.schemaVersion !== 1 || !Array.isArray(raw.songs) || raw.songs.length > 1000) {
    throw new Error('The unlocked song library is invalid.');
  }
  const assets = new Set();
  const songs = new Set();
  for (const song of raw.songs) {
    if (!song || typeof song.id !== 'string' || songs.has(song.id) || typeof song.title !== 'string' ||
        !Number.isFinite(song.duration) || song.duration <= 0) throw new Error('The unlocked song library is invalid.');
    songs.add(song.id);
    for (const asset of [song.audio?.instrumental, song.audio?.vocals, song.pitchContourUrl].filter(value => value !== undefined)) {
      const match = typeof asset === 'string' && asset.match(ASSET);
      if (!match) throw new Error('The unlocked song library contains an invalid asset.');
      assets.add(match[1]);
    }
    if (!song.audio?.instrumental || !song.audio?.vocals) throw new Error('The unlocked song is missing its audio.');
  }
  return {songs:raw.songs, assets};
}

export class EncryptedLibrary {
  #key = null;
  #manifest = null;
  #assets = new Set();
  #generation = 0;
  #controller = new AbortController();

  constructor({manifestUrl = './vault.json', fetcher = globalThis.fetch, crypto = globalThis.crypto} = {}) {
    const base = globalThis.document?.baseURI || globalThis.location?.href || 'http://localhost/';
    this.manifestUrl = new URL(manifestUrl, base);
    // Native browser fetch rejects a custom object as its receiver.
    this.fetcher = fetcher.bind(globalThis);
    this.crypto = crypto;
  }

  get unlocked() { return this.#key !== null; }

  lock() {
    this.#generation++;
    this.#controller.abort();
    this.#controller = new AbortController();
    this.#key = null;
    this.#assets.clear();
  }

  async #fetch(url, {signal, cache = 'default', maxBytes = MAX_ASSET_BYTES} = {}) {
    const controller = new AbortController();
    const signals = [this.#controller.signal, signal].filter(Boolean);
    const cancel = () => controller.abort();
    for (const current of signals) {
      if (current.aborted) controller.abort();
      else current.addEventListener('abort', cancel, {once:true});
    }
    try {
      const response = await this.fetcher(String(url), {signal:controller.signal, cache, referrerPolicy:'no-referrer'});
      if (!response.ok) throw new Error('An encrypted library file could not be downloaded. Please retry.');
      const length = Number(response.headers?.get('content-length'));
      if (length > maxBytes) {
        await response.body?.cancel();
        throw new Error('This encrypted file is too large for the player.');
      }
      // Enforce limits while reading, including hosts without Content-Length.
      let buffer;
      if (response.body?.getReader) {
        const reader = response.body.getReader(), chunks = [];
        let size = 0;
        try {
          while (true) {
            if (controller.signal.aborted) { await reader.cancel(); throw aborted(); }
            const {value,done} = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) {
              await reader.cancel();
              throw new Error('This encrypted file is too large for the player.');
            }
            chunks.push(value);
          }
        } finally { reader.releaseLock(); }
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength; }
        buffer = bytes.buffer;
      } else buffer = await response.arrayBuffer();
      if (controller.signal.aborted) throw aborted();
      if (buffer.byteLength > maxBytes) throw new Error('This encrypted file is too large for the player.');
      return buffer;
    } finally {
      for (const current of signals) current.removeEventListener('abort', cancel);
    }
  }

  async load() {
    this.lock();
    this.#manifest = null;
    const generation = this.#generation;
    const buffer = await this.#fetch(this.manifestUrl, {cache:'no-cache',maxBytes:65536});
    if (generation !== this.#generation) throw aborted();
    if (buffer.byteLength > 65536) throw new Error('The encrypted library manifest is invalid.');
    let raw;
    try { raw = JSON.parse(decoder.decode(buffer)); }
    catch { throw new Error('The encrypted library could not be read.'); }
    this.#manifest = validateManifest(raw);
    return this;
  }

  async #decrypt(id, key, generation, {signal} = {}) {
    if (!ID.test(id)) throw new Error('Invalid encrypted asset.');
    const url = new URL(`encrypted/${id}.bin`, this.manifestUrl);
    const bytes = new Uint8Array(await this.#fetch(url, {signal}));
    if (generation !== this.#generation || signal?.aborted) throw aborted();
    if (bytes.length < MAGIC.length + 12 + 16 || !MAGIC.every((byte,index) => bytes[index] === byte)) {
      throw new Error('This encrypted file is damaged.');
    }
    const iv = bytes.subarray(8,20);
    let plain;
    try {
      plain = await this.crypto.subtle.decrypt({name:'AES-GCM', iv, tagLength:128,
        additionalData:encoder.encode(`karaoke-coach-vault:v1:${id}`)}, key, bytes.subarray(20));
    } catch { throw new Error('That password did not unlock the library, or the encrypted file is damaged.'); }
    if (generation !== this.#generation || signal?.aborted) throw aborted();
    return plain;
  }

  async unlock(password) {
    if (!this.crypto?.subtle) throw new Error('Unlocking needs HTTPS or localhost in a supported browser.');
    if (!this.#manifest) await this.load();
    this.lock();
    const generation = this.#generation;
    const passwordBytes = encoder.encode(String(password));
    let imported;
    try { imported = await this.crypto.subtle.importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveKey']); }
    finally { passwordBytes.fill(0); }
    const key = await this.crypto.subtle.deriveKey({name:'PBKDF2', hash:'SHA-256',
      iterations:ITERATIONS, salt:this.#manifest.salt}, imported, {name:'AES-GCM',length:256}, false, ['decrypt']);
    if (generation !== this.#generation) throw aborted();
    const buffer = await this.#decrypt(this.#manifest.libraryId, key, generation);
    let raw;
    try { raw = JSON.parse(decoder.decode(buffer)); }
    catch { throw new Error('The unlocked song library is invalid.'); }
    const library = validateLibrary(raw);
    if (generation !== this.#generation) throw aborted();
    this.#assets = library.assets;
    this.#key = key;
    return library.songs;
  }

  async readAudio(url, options = {}) {
    if (!this.#key) throw new Error('Unlock your song library first.');
    const match = typeof url === 'string' && url.match(ASSET);
    if (!match || !this.#assets.has(match[1])) throw new Error('This encrypted asset is not part of the library.');
    return this.#decrypt(match[1], this.#key, this.#generation, options);
  }

  async readJSON(url, options = {}) {
    const buffer = await this.readAudio(url, options);
    try { return JSON.parse(decoder.decode(buffer)); }
    catch { throw new Error('The encrypted pitch guide is invalid.'); }
  }
}
