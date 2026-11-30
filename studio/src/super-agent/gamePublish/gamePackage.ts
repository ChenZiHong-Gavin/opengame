/**
 * Builds real packages in the browser from the game's own files:
 *  - reads /motion-api/games/:id/play/index.html and inlines the local files it references;
 *  - single-file zips for itch.io and Douyin Interactive Space;
 *  - a TapTap H5 zip: the full game directory inside one top-level folder (TapTap rejects index.html at the root);
 *  - a Xiaohongshu zip with inline scripts moved into files;
 *  - playable ads per network (store button rewritten to the network CTA, network files added).
 * Every check result is measured on the file the user downloads.
 */
import { parse, type Literal, type Node } from 'acorn';
import { playableNetwork, type PlayableNetwork } from './playableNetworks';

export type GamePackageTarget = 'itch' | 'douyin' | 'xiaohongshu' | 'taptap' | 'taptap-store' | 'playable';

export interface GamePackageCheck {
  /** English source key. */
  label: string;
  /** English source key, translated with `vars`. */
  value: string;
  vars?: Record<string, string | number>;
  /** Actionable recovery hint shown when this check fails (English source key). */
  fix?: string;
  fixVars?: Record<string, string | number>;
  tone: 'ok' | 'warn' | 'fail';
  /** Shown under a ready package as something the user must act on when uploading (failures are always shown). */
  notice?: boolean;
}

export interface GamePackageResult {
  fileName: string;
  bytes: number;
  limitBytes?: number;
  checks: GamePackageCheck[];
  blob: Blob;
}

export interface LoadedGameHtml {
  html: string;
  /** Local files that were inlined. */
  inlined: number;
  /** Local references that could not be read. */
  missing: string[];
}

// ---- Zip (store, no compression) ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Zip archive with stored (uncompressed) entries and UTF-8 names. */
export function zipStore(files: Array<{ name: string; data: Uint8Array | string }>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const entries = files.map(file => {
    const name = encoder.encode(file.name);
    const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    return { name, data, crc: crc32(data) };
  });
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  for (const entry of entries) {
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, 0, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, entry.crc, true);
    local.setUint32(18, entry.data.length, true);
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, entry.name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), entry.name, entry.data);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, 0, true);
    dir.setUint16(14, DOS_DATE, true);
    dir.setUint32(16, entry.crc, true);
    dir.setUint32(20, entry.data.length, true);
    dir.setUint32(24, entry.data.length, true);
    dir.setUint16(28, entry.name.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), entry.name);
    offset += 30 + entry.name.length + entry.data.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((sum, part) => sum + part.length, 0)));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const ALREADY_COMPRESSED_EXT = /\.(?:png|jpe?g|webp|gif|avif|mp3|ogg|m4a|aac|mp4|webm|woff2|zip|gz|br)$/i;
const DEFLATE_MIN_BYTES = 128;

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new CompressionStream('deflate-raw');
    const writer = stream.writable.getWriter();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    void writer.write(copy).then(() => writer.close(), () => {});
    const chunks: Uint8Array[] = [];
    const reader = stream.readable.getReader();
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    return out;
  } catch {
    return null;
  }
}

/** Zip archive using Deflate (method 8) when CompressionStream is available and shrinks the file, falling back to store (method 0). */
export async function zipDeflate(files: Array<{ name: string; data: Uint8Array | string }>): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder();
  const prepared: Array<{ name: Uint8Array; method: number; crc: number; compressed: Uint8Array; rawSize: number }> = [];
  for (const file of files) {
    const name = encoder.encode(file.name);
    const raw = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    const crc = crc32(raw);
    let method = 0;
    let payload = raw;
    if (!ALREADY_COMPRESSED_EXT.test(file.name) && raw.byteLength > DEFLATE_MIN_BYTES) {
      const deflated = await deflateRaw(raw);
      if (deflated && deflated.byteLength < raw.byteLength) {
        method = 8;
        payload = deflated;
      }
    }
    prepared.push({ name, method, crc, compressed: payload, rawSize: raw.byteLength });
  }
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  for (const entry of prepared) {
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, entry.method, true);
    local.setUint16(10, 0, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, entry.crc, true);
    local.setUint32(18, entry.compressed.byteLength, true);
    local.setUint32(22, entry.rawSize, true);
    local.setUint16(26, entry.name.byteLength, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), entry.name, entry.compressed);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, entry.method, true);
    dir.setUint16(12, 0, true);
    dir.setUint16(14, DOS_DATE, true);
    dir.setUint32(16, entry.crc, true);
    dir.setUint32(20, entry.compressed.byteLength, true);
    dir.setUint32(24, entry.rawSize, true);
    dir.setUint16(28, entry.name.byteLength, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), entry.name);
    offset += 30 + entry.name.byteLength + entry.compressed.byteLength;
  }
  const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, prepared.length, true);
  end.setUint16(10, prepared.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const parts = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(new ArrayBuffer(parts.reduce((sum, part) => sum + part.byteLength, 0)));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.byteLength; }
  return out;
}

// ---- Reading the game ----

const ASSET_REF = /(["'`(])((?:\.{1,2}\/)*[\w\-.]+(?:\/[\w\-.]+)*\.(?:png|jpe?g|gif|webp|svg|mp3|ogg|wav|m4a|json|woff2?|ttf|otf)(?:\?[^"'`()\s]*)?)(["'`)])/gi;
const MODULE_DATA_PREFIX = 'data:text/javascript;base64,';

/** Parse syntax, not text: comments, strings, regexes and template text are not imports. */
function moduleReferences(source: string): Array<{ start: number; end: number; ref: string }> {
  let program: Node;
  // A file that is not JavaScript (or uses syntax acorn does not know) keeps its text; it has no imports to follow.
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return []; }
  const pending: Node[] = [program];
  const refs: Array<{ start: number; end: number; ref: string }> = [];
  while (pending.length) {
    const node = pending.pop()!;
    if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type)) {
      const literal = (node as Node & { source?: Literal }).source;
      if (literal?.type === 'Literal' && typeof literal.value === 'string') refs.push({ start: literal.start, end: literal.end, ref: literal.value });
    }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
    }
  }
  return refs.sort((a, b) => b.start - a.start);
}

/** Where `import.meta.url` appears; `new URL('./x.png', import.meta.url)` also names a file next to the module. */
function importMetaUrlUses(source: string): Array<{ start: number; end: number; asset?: string }> {
  let program: Node;
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return []; }
  type Loose = Node & { object?: Loose; meta?: { name?: string }; property?: { name?: string }; computed?: boolean; callee?: Loose & { name?: string }; arguments?: Loose[]; value?: unknown };
  const isMetaUrl = (node?: Loose) => node?.type === 'MemberExpression' && !node.computed && node.object?.type === 'MetaProperty'
    && node.object.meta?.name === 'import' && node.property?.name === 'url';
  const uses: Array<{ start: number; end: number; asset?: string }> = [];
  const pending: Loose[] = [program as Loose];
  while (pending.length) {
    const node = pending.pop()!;
    const [first, second] = node.arguments ?? [];
    if (node.type === 'NewExpression' && node.callee?.type === 'Identifier' && node.callee.name === 'URL'
      && first?.type === 'Literal' && typeof first.value === 'string' && isMetaUrl(second) && node.arguments!.length === 2) {
      uses.push({ start: node.start, end: node.end, asset: first.value });
      continue;
    }
    if (isMetaUrl(node)) { uses.push({ start: node.start, end: node.end }); continue; }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Loose);
    }
  }
  return uses.sort((a, b) => b.start - a.start);
}

const JSON_MODULE_DATA_PREFIX = 'data:application/json;base64,';

/** Where string and template text sit in a module, so paths written in comments are not treated as files. */
function stringRanges(source: string): Array<[number, number]> | null {
  let program: Node;
  try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return null; }
  const ranges: Array<[number, number]> = [];
  const pending: Node[] = [program];
  while (pending.length) {
    const node = pending.pop()!;
    if ((node.type === 'Literal' && typeof (node as Literal).value === 'string') || node.type === 'TemplateElement') ranges.push([node.start, node.end]);
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
    }
  }
  return ranges;
}

function encodeModule(source: string, id: string, json = false): string {
  // Distinct source URLs remain distinct modules even when their contents are identical.
  return (json ? JSON_MODULE_DATA_PREFIX : MODULE_DATA_PREFIX) + bytesToBase64(new TextEncoder().encode(source)) + `#${encodeURIComponent(id)}`;
}

function isJsonModuleUri(uri: string) { return uri.startsWith(JSON_MODULE_DATA_PREFIX); }

function decodeModule(uri: string): string {
  const prefix = isJsonModuleUri(uri) ? JSON_MODULE_DATA_PREFIX : MODULE_DATA_PREFIX;
  return new TextDecoder().decode(Uint8Array.from(atob(uri.slice(prefix.length).split('#')[0]), char => char.charCodeAt(0)));
}

/** Keep playable rewrites/checks aware of code that now lives inside data URLs. */
function mapEmbeddedModules(html: string, transform: (source: string) => string): string {
  return html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (tag, attrs: string, content: string) => {
    if (!/\bdata-game-package-modules(?:\s|=|$)/.test(attrs)) return tag;
    const map = JSON.parse(content) as { imports: Record<string, string> };
    for (const [id, uri] of Object.entries(map.imports)) if (!isJsonModuleUri(uri)) map.imports[id] = encodeModule(transform(decodeModule(uri)), id);
    return `<script${attrs}>${JSON.stringify(map)}</script>`;
  });
}

const EXCLUDED_GAME_PATH = /^(?:publish|trailer|design|wechat-minigame|assets\/playtests|assets-raw)(?:\/|$)|^game\.json$/i;
const PART_FILE_RE = /^(.*)\.part(\d+)$/;
const CHUNK_MAP_RE = /\bvar\s+MAP\s*=\s*(\{[^;\n]*\})\s*;/;

function parseChunkMap(html: string): Record<string, string[]> {
  const match = CHUNK_MAP_RE.exec(html);
  if (!match) return {};
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(value) && value.every(item => typeof item === 'string')) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function clearChunkMapInHtml(html: string): string {
  return html.replace(CHUNK_MAP_RE, 'var MAP={};');
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
  return out;
}

/** Reassembles split `.part0` / `.part1` template files back into their real file paths. */
export function reassemblePartFiles(entries: Map<string, Uint8Array>): number {
  const groups = new Map<string, Array<{ index: number; key: string; bytes: Uint8Array }>>();
  for (const [key, bytes] of entries) {
    const match = PART_FILE_RE.exec(key);
    if (!match) continue;
    const base = match[1];
    const index = Number(match[2]);
    const list = groups.get(base) ?? [];
    list.push({ index, key, bytes });
    groups.set(base, list);
  }
  let reassembled = 0;
  for (const [base, parts] of groups) {
    parts.sort((a, b) => a.index - b.index);
    entries.set(base, concatBytes(parts.map(part => part.bytes)));
    for (const part of parts) entries.delete(part.key);
    reassembled += 1;
  }
  if (reassembled > 0 && entries.has('index.html')) {
    const html = new TextDecoder('utf-8').decode(entries.get('index.html')!);
    entries.set('index.html', new TextEncoder().encode(clearChunkMapInHtml(html)));
  }
  return reassembled;
}

function encodeGameRelPath(relative: string): string {
  return relative.split('/').map(segment => encodeURIComponent(segment)).join('/');
}

function isLocal(ref: string | null): ref is string {
  return Boolean(ref) && !/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref!);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Reads the game's index.html and inlines the local files it references (including stitched `.partN` chunks). */
export async function loadGameHtml(gameId: string, fetchImpl: typeof fetch = fetch): Promise<LoadedGameHtml> {
  const base = `/motion-api/games/${encodeURIComponent(gameId)}/play/`;
  const res = await fetchImpl(`${base}index.html`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Could not read the game (${res.status})`);
  const source = await res.text();
  const chunkMap = parseChunkMap(source);
  const pageUrl = new URL(`${base}index.html`, location.origin);
  const directoryUrl = new URL('.', pageUrl).href;
  const missing = new Set<string>();
  let inlined = 0;

  const readChunkedBytes = async (ref: string): Promise<{ bytes: Uint8Array; type: string } | null> => {
    const normalized = ref.replace(/^\.\//, '');
    const parts = chunkMap[ref] ?? chunkMap[normalized] ?? chunkMap[`./${normalized}`];
    if (!parts?.length) return null;
    const dir = normalized.includes('/') ? normalized.slice(0, normalized.lastIndexOf('/') + 1) : '';
    const buffers: Uint8Array[] = [];
    for (const part of parts) {
      const partRes = await fetchImpl(new URL(`${dir}${part}`, new URL(base, location.origin)).toString());
      if (!partRes.ok) return null;
      buffers.push(new Uint8Array(await partRes.arrayBuffer()));
    }
    const type = normalized.endsWith('.json')
      ? 'application/json'
      : normalized.endsWith('.svg')
        ? 'image/svg+xml'
        : normalized.endsWith('.mp3')
          ? 'audio/mpeg'
          : normalized.endsWith('.wav')
            ? 'audio/wav'
            : 'application/octet-stream';
    return { bytes: concatBytes(buffers), type };
  };

  const fileName = (url: URL) => url.href.startsWith(directoryUrl) ? url.href.slice(directoryUrl.length) : url.href;
  const reads = new Map<string, Promise<Response | null>>();
  const read = (url: URL) => {
    // Fragments do not participate in HTTP requests; queries do.
    const request = new URL(url);
    request.hash = '';
    let result = reads.get(request.href);
    if (!result) {
      result = (async () => {
        try {
          const chunked = await readChunkedBytes(fileName(request));
          let file: Response;
          if (chunked) {
            file = new Response(new Uint8Array(chunked.bytes), { headers: { 'content-type': chunked.type } });
          } else {
            const response = await fetchImpl(request.href);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            // Buffer once so modules and assets shared by multiple references can reuse the response.
            file = new Response(await response.arrayBuffer(), { headers: response.headers });
          }
          inlined += 1;
          return file;
        } catch {
          missing.add(fileName(request));
          return null;
        }
      })();
      reads.set(request.href, result);
    }
    return result;
  };
  const readText = async (ref: string) => (await read(new URL(ref, pageUrl)))?.clone().text() ?? null;
  const readDataUri = async (ref: string) => {
    const file = (await read(new URL(ref, pageUrl)))?.clone();
    if (!file) return null;
    const type = file.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
    return `data:${type};base64,${bytesToBase64(new Uint8Array(await file.arrayBuffer()))}`;
  };
  const inlineAssets = async (text: string, context: 'module' | 'html' | 'text' = 'text') => {
    // Only string literals count in JavaScript; an unparseable file keeps the plain-text fallback.
    const ranges = context === 'module' ? stringRanges(text) : null;
    // Script bodies are handled before serialization, so their comments must not be scanned again.
    const scripts = context === 'html' ? [...text.matchAll(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi)].filter(script => {
      const type = /\btype\s*=\s*["']([^"']*)["']/i.exec(script[1])?.[1];
      return !type || /^(?:module|(?:text|application)\/javascript)$/i.test(type);
    }) : [];
    const matches = [...text.matchAll(ASSET_REF)].filter(match => (!ranges
      || ranges.some(([start, end]) => match.index! >= start - 1 && match.index! + match[0].length <= end + 1))
      && !scripts.some(script => match.index! >= script.index! && match.index! < script.index! + script[0].length));
    for (const match of matches.reverse()) {
      const uri = await readDataUri(match[2]);
      if (uri) text = text.slice(0, match.index) + match[1] + uri + match[3] + text.slice(match.index! + match[0].length);
    }
    return text;
  };

  const doc = new DOMParser().parseFromString(source, 'text/html');
  // Reserve identities before walking dependencies so cycles and shared imports keep native ESM semantics.
  let prefix = '@openmotion/game-package/';
  while (source.includes(prefix)) prefix += '_';
  const modules = new Map<string, { id: string; source: string; json: boolean }>();
  // The game's own import maps decide what a specifier means before any file is read.
  const gameMaps = Array.from(doc.querySelectorAll('script[type="importmap"]')).flatMap(script => {
    try { return [JSON.parse(script.textContent || '{}') as { imports?: Record<string, string>; scopes?: Record<string, Record<string, string>> }]; } catch { return []; }
  });
  const mapKey = (key: string) => /^(?:\.{1,2}\/|\/)/.test(key) ? new URL(key, pageUrl).href : key;
  const lookup = (table: Record<string, string> | undefined, specifiers: string[]) => {
    if (!table) return null;
    let prefix: [number, string] | null = null;
    for (const [rawKey, target] of Object.entries(table)) {
      const key = mapKey(rawKey);
      for (const specifier of specifiers) {
        if (specifier === key) return target;
        if (key.endsWith('/') && specifier.startsWith(key) && (!prefix || key.length > prefix[0])) prefix = [key.length, target + specifier.slice(key.length)];
      }
    }
    return prefix?.[1] ?? null;
  };
  const resolveMapped = (ref: string, parent: URL) => {
    const specifiers = /^(?:\.{1,2}\/|\/)/.test(ref) ? [ref, new URL(ref, parent).href] : [ref];
    for (const map of gameMaps) {
      const scopes = Object.entries(map.scopes ?? {}).map(([scope, table]) => [new URL(scope, pageUrl).href, table] as const).sort((a, b) => b[0].length - a[0].length);
      for (const [scope, table] of scopes) if (parent.href.startsWith(scope)) { const target = lookup(table, specifiers); if (target != null) return target; }
      const target = lookup(map.imports, specifiers);
      if (target != null) return target;
    }
    return null;
  };
  const rewriteModule = async (text: string, parent: URL): Promise<string> => {
    for (const { start, end, ref } of moduleReferences(text)) {
      // Map first: a name such as '#logic' is only meaningful through the game's import map.
      const relative = isLocal(ref) && /^(?:\.{1,2}\/|\/)/.test(ref);
      const mapped = resolveMapped(ref, parent);
      // An unmapped bare name still resolves through the game's top-level imports at runtime.
      if (!relative && mapped == null) continue;
      // A mapped data: or remote target is already loadable as is; a local one is bundled like any module.
      const replacement = mapped != null && !isLocal(mapped) ? mapped : await addModule(new URL(mapped ?? ref, mapped != null ? pageUrl : parent));
      text = text.slice(0, start) + JSON.stringify(replacement) + text.slice(end);
    }
    // Keep import.meta.url a valid base that points where the file sat relative to the page.
    const metaUrl = `new URL(${JSON.stringify(fileName(parent))}, document.baseURI).href`;
    for (const { start, end, asset } of importMetaUrlUses(text)) {
      // A file named next to the module is read from the module's directory, not the page's.
      // Directories ('.', './levels/') only need a base; scripts are not resources to embed.
      const file = asset != null && isLocal(asset) && /[^/.]\.[a-z0-9]+(?:[?#].*)?$/i.test(asset) && !/\.m?js(?:[?#].*)?$/i.test(asset);
      const target = asset != null ? new URL(asset, parent) : null;
      const uri = file && target ? await readDataUri(target.href).then(data => data && data + target.hash) : null;
      const replacement = uri ? `new URL(${JSON.stringify(uri)})` : asset != null ? `new URL(${JSON.stringify(asset)}, ${metaUrl})` : `(${metaUrl})`;
      text = text.slice(0, start) + replacement + text.slice(end);
    }
    // Resource strings such as image.src load against the page, not the module file.
    return inlineAssets(text, 'module');
  };
  const addModule = async (url: URL): Promise<string> => {
    const existing = modules.get(url.href);
    if (existing) return existing.id;
    const module = { id: `${prefix}${modules.size + 1}`, source: '', json: /\.json$/i.test(url.pathname) };
    modules.set(url.href, module);
    const text = await readText(url.href);
    // Missing files still get an identity so failed exports remain structurally inspectable.
    module.source = text == null ? '' : module.json ? text : await rewriteModule(text, url);
    return module.id;
  };
  for (const script of Array.from(doc.querySelectorAll('script'))) {
    const src = script.getAttribute('src');
    const type = script.getAttribute('type')?.toLowerCase();
    if (type === 'module') {
      if (src && !isLocal(src)) continue;
      script.textContent = src
        ? `import ${JSON.stringify(await addModule(new URL(src, pageUrl)))};`
        : (await rewriteModule(script.textContent ?? '', pageUrl)).replace(/<\/script/gi, '<\\/script');
      script.removeAttribute('src');
      continue;
    }
    if (src && !isLocal(src)) continue;
    if (!src && type && !/^(?:text|application)\/javascript$/.test(type)) continue;
    const text = src ? await readText(src) : script.textContent ?? '';
    if (text == null) continue;
    script.removeAttribute('src');
    script.textContent = (await inlineAssets(text, 'module')).replace(/<\/script/gi, '<\\/script');
  }
  for (const link of Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    const href = link.getAttribute('href');
    if (!isLocal(href)) continue;
    const css = await readText(href);
    if (css == null) continue;
    const style = doc.createElement('style');
    style.textContent = css;
    link.replaceWith(style);
  }
  for (const element of Array.from(doc.querySelectorAll('img[src], audio[src], video[src], source[src], link[rel~="icon"][href]'))) {
    const attr = element.hasAttribute('src') ? 'src' : 'href';
    const ref = element.getAttribute(attr);
    if (!isLocal(ref)) continue;
    const uri = await readDataUri(ref);
    if (uri) element.setAttribute(attr, uri);
  }
  if (modules.size) {
    const map = doc.createElement('script');
    map.type = 'importmap';
    map.setAttribute('data-game-package-modules', '');
    map.textContent = JSON.stringify({ imports: Object.fromEntries([...modules.values()].map(module => [module.id, encodeModule(module.source, module.id, module.json)])) });
    // Import maps must precede every module entry, including entries in <head>.
    doc.head.prepend(map);
  }
  const html = await inlineAssets(`<!DOCTYPE html>\n${doc.documentElement.outerHTML}`, 'html');
  return { html, inlined, missing: [...missing] };
}

export interface LoadedGameDirectory {
  files: Map<string, Uint8Array>;
  html: string;
  fileCount: number;
  missing: string[];
}

/**
 * Loads the complete playable directory via `/motion-api/games/:id/files` + `/play/:path`,
 * reassembling `.partN` chunks so multi-file Cocos / Three.js games package completely intact.
 * Returns `null` when the file-inventory endpoint is unavailable so callers can fall back to `loadGameHtml`.
 */
export async function loadGameDirectory(gameId: string, fetchImpl: typeof fetch = fetch): Promise<LoadedGameDirectory | null> {
  const listRes = await fetchImpl(`/motion-api/games/${encodeURIComponent(gameId)}/files`, { cache: 'no-store' }).catch(() => null);
  if (!listRes?.ok) return null;
  let payload: unknown;
  try { payload = await listRes.json(); } catch { return null; }
  const listed = (payload as { files?: unknown })?.files;
  if (!Array.isArray(listed)) return null;
  const paths = listed
    .map(item => (typeof item === 'object' && item && typeof (item as { path?: unknown }).path === 'string' ? (item as { path: string }).path : ''))
    .filter(rel => Boolean(rel) && !EXCLUDED_GAME_PATH.test(rel));
  if (!paths.includes('index.html')) return null;

  const base = `/motion-api/games/${encodeURIComponent(gameId)}/play/`;
  const files = new Map<string, Uint8Array>();
  const missing: string[] = [];
  const CONCURRENCY = 16;
  let cursor = 0;

  const worker = async () => {
    while (cursor < paths.length) {
      const rel = paths[cursor++];
      try {
        const res = await fetchImpl(`${base}${encodeGameRelPath(rel)}`, { cache: 'no-store' });
        if (!res.ok) { missing.push(rel); continue; }
        files.set(rel, new Uint8Array(await res.arrayBuffer()));
      } catch {
        missing.push(rel);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, paths.length) }, () => worker()));
  if (!files.has('index.html')) return null;

  reassemblePartFiles(files);
  const html = new TextDecoder('utf-8').decode(files.get('index.html')!);
  return { files, html, fileCount: files.size, missing };
}

// ---- Playable ads ----

export interface PlayableBuildInput {
  html: string;
  network: PlayableNetwork;
  ios?: string;
  android?: string;
  orientation?: 'portrait' | 'landscape';
  /** Text of the download button added when the game has no store button of its own. */
  buttonText: string;
}

export interface PlayableRewrite {
  html: string;
  /** openStore / window.open calls routed to the network CTA. */
  rewrites: number;
  injectedButton: boolean;
}

const MRAID_REQUIRED = new Set(['mraid', 'applovin', 'liftoff']);
const GOOGLE_EXIT_API = 'https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js';

function escapeHtml(text: string) {
  return text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]!));
}

/** Routes the game's store button to the network CTA and adds the files the network asks for. */
export function rewritePlayableHtml(input: PlayableBuildInput): PlayableRewrite {
  const { network } = input;
  let rewrites = 0;
  const rewriteCalls = (source: string) => source
    .replace(/\bfunction\s+openStore\s*\(/g, () => { rewrites += 1; return 'function __omGameOpenStore('; })
    .replace(/\bwindow\.open\s*\(/g, () => { rewrites += 1; return 'window.__omCta('; });
  const rewriteModuleCalls = (source: string) => {
    let program: Node;
    try { program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return source; }
    const bodies: Node[] = [];
    const pending: Node[] = [program];
    while (pending.length) {
      const node = pending.pop()!;
      if (node.type === 'FunctionDeclaration' && (node as Node & { id?: { name: string } }).id?.name === 'openStore') {
        bodies.push((node as Node & { body: Node }).body);
        continue;
      }
      for (const value of Object.values(node)) {
        for (const child of Array.isArray(value) ? value : [value]) {
          if (child && typeof child === 'object' && typeof child.type === 'string') pending.push(child as Node);
        }
      }
    }
    // Keep the binding, export and async modifier intact for callers in other modules.
    for (const body of bodies.sort((a, b) => b.start - a.start)) {
      rewrites += 1;
      source = source.slice(0, body.start) + '{return window.__omCta();}' + source.slice(body.end);
    }
    return source.replace(/\bwindow\.open\s*\(/g, () => { rewrites += 1; return 'window.__omCta('; });
  };
  let html = mapEmbeddedModules(input.html, rewriteModuleCalls)
    .split(/(<script\b[^>]*>[\s\S]*?<\/script\s*>)/gi)
    .map(fragment => {
      const script = /^<script\b([^>]*)>([\s\S]*?)<\/script\s*>$/i.exec(fragment);
      if (!script) return rewriteCalls(fragment);
      const [, attrs, content] = script;
      if (/\btype\s*=\s*["']module["']/i.test(attrs)) return `<script${attrs}>${rewriteModuleCalls(content)}</script>`;
      if (/\btype\s*=\s*["']importmap["']/i.test(attrs)) return fragment;
      return `<script${attrs}>${rewriteCalls(content)}</script>`;
    }).join('');

  const store = JSON.stringify({ ios: input.ios ?? '', android: input.android ?? '' }).replace(/</g, '\\u003c');
  const shim = `<script>(function(){var s=${store};window.__omStoreUrl=function(){return /android/i.test(navigator.userAgent)?(s.android||s.ios):(s.ios||s.android)};window.__omCta=function(){var url=window.__omStoreUrl();try{${network.ctaCode}}catch(e){}window.__omCtaCount=(window.__omCtaCount||0)+1;};window.openStore=function(){window.__omCta();};})();</script>`;
  const headParts: string[] = [];
  if (MRAID_REQUIRED.has(network.id)) headParts.push('<script src="mraid.js"></script>');
  if (network.id === 'google') {
    headParts.push(`<meta name="ad.orientation" content="${input.orientation ?? 'portrait'}">`);
    headParts.push(`<script type="text/javascript" src="${GOOGLE_EXIT_API}"></script>`);
  }
  headParts.push(shim);
  html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, match => `${match}${headParts.join('')}`) : `${headParts.join('')}${html}`;

  const injectedButton = rewrites === 0;
  if (injectedButton) {
    const button = `<button id="om-cta" type="button" style="position:fixed;left:50%;transform:translateX(-50%);bottom:max(48px,calc(env(safe-area-inset-bottom) + 36px));z-index:2147483647;min-height:44px;padding:12px 28px;border:0;border-radius:24px;font-weight:700" onclick="window.__omCta()">${escapeHtml(input.buttonText)}</button>`;
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${button}</body>`) : `${html}${button}`;
  }
  return { html, rewrites, injectedButton };
}

function externalHosts(html: string, allowed: string[]): string[] {
  const hosts = new Set<string>();
  for (const match of html.matchAll(/\b(?:src|href)\s*=\s*["'](https?:\/\/[^"']+)["']/gi)) {
    if (allowed.includes(match[1])) continue;
    try { hosts.add(new URL(match[1]).host); } catch { hosts.add(match[1]); }
  }
  return [...hosts];
}

export function buildPlayable(loaded: LoadedGameHtml, input: Omit<PlayableBuildInput, 'html' | 'network'> & { networkName: string; slug: string }): GamePackageResult {
  const network = playableNetwork(input.networkName);
  if (!network) throw new Error('Unknown ad network');
  const rewrite = rewritePlayableHtml({ ...input, html: loaded.html, network });
  const html = rewrite.html;
  let inspectedSource = html;
  mapEmbeddedModules(html, source => { inspectedSource += `\n${source}`; return source; });
  const zipped = network.id === 'google' || network.id === 'tiktok';
  const files: Array<{ name: string; data: string }> = [{ name: 'index.html', data: html }];
  if (network.id === 'tiktok') files.push({ name: 'config.json', data: JSON.stringify({ playable_orientation: input.orientation === 'landscape' ? 2 : 1, playable_languages: ['zh', 'en'] }) });
  const data = zipped ? zipStore(files) : new TextEncoder().encode(html);
  const limitBytes = network.limitMb * 1024 * 1024;
  const hasMraidScript = /<script[^>]+src=["'][^"']*mraid\.js["']/i.test(html);
  const checks: GamePackageCheck[] = [
    {
      label: 'Package size',
      value: '{size} of {limit} MB',
      vars: { size: formatBytes(data.length), limit: network.limitMb },
      ...(data.length > limitBytes
        ? {
          fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
          fixVars: { limit: network.limitMb },
        }
        : {}),
      tone: data.length <= limitBytes ? 'ok' : 'fail',
    },
    rewrite.injectedButton
      ? { label: 'Store button', value: 'The game had no store button; added one that calls {cta}', vars: { cta: network.cta }, tone: 'ok' }
      : { label: 'Store button', value: 'Routed {count} store call(s) to {cta}', vars: { count: rewrite.rewrites, cta: network.cta }, tone: 'ok' },
    { label: 'Store links', value: 'iOS: {ios} · Android: {android}', vars: { ios: input.ios || '—', android: input.android || '—' }, tone: input.ios && input.android ? 'ok' : 'warn' },
    loaded.missing.length
      ? {
        label: 'Local files',
        value: '{count} file(s) could not be read: {files}',
        vars: { count: loaded.missing.length, files: loaded.missing.join(', ') },
        fix: 'Restore the missing file(s) or fix broken relative paths in index.html, then rebuild.',
        tone: 'fail',
      }
      : { label: 'Local files', value: 'Inlined {count} file(s) into the package', vars: { count: loaded.inlined }, tone: 'ok' },
  ];
  const external = externalHosts(html, network.id === 'google' ? [GOOGLE_EXIT_API] : []);
  checks.push(external.length
    ? {
      label: 'External resources',
      value: 'Still loads from {hosts}',
      vars: { hosts: external.join(', ') },
      fix: 'Move external scripts, fonts, or images into local game files so the package runs offline.',
      tone: 'fail',
    }
    : { label: 'External resources', value: network.id === 'google' ? 'None besides exitapi.js' : 'None', tone: 'ok' });
  if (MRAID_REQUIRED.has(network.id)) {
    checks.push({
      label: 'mraid.js',
      value: hasMraidScript ? 'Added as the first script' : 'Missing',
      ...(!hasMraidScript ? { fix: 'Ensure index.html has a valid <head> tag and rebuild so mraid.js can be injected.' } : {}),
      tone: hasMraidScript ? 'ok' : 'fail',
    });
  } else {
    checks.push({
      label: 'mraid.js',
      value: hasMraidScript ? 'Present, but this network does not allow it' : 'Not included',
      ...(hasMraidScript ? { fix: 'Remove references to mraid.js from the game HTML so {network} accepts the package.', fixVars: { network: network.name } } : {}),
      tone: hasMraidScript ? 'fail' : 'ok',
    });
  }
  if (network.id === 'google') checks.push({ label: 'Google tags', value: 'Added ad.orientation and exitapi.js', tone: 'ok' });
  if (network.id === 'tiktok') {
    checks.push({ label: 'config.json', value: 'Included in the zip', tone: 'ok' });
    checks.push({ label: 'TikTok SDK', value: 'Not added; add it as the TikTok console asks', tone: 'warn' });
  }
  if (network.id === 'mintegral') {
    const hooks = ['gameReady', 'gameEnd', 'gameRetry'].filter(hook => !inspectedSource.includes(hook));
    checks.push(hooks.length
      ? { label: 'Mintegral hooks', value: 'Not called by the game: {hooks}', vars: { hooks: hooks.join(', ') }, tone: 'warn' }
      : { label: 'Mintegral hooks', value: 'gameReady, gameEnd and gameRetry are called', tone: 'ok' });
  }
  if (network.id === 'moloco') {
    const xhr = inspectedSource.includes('XMLHttpRequest');
    checks.push({
      label: 'XMLHttpRequest',
      value: xhr ? 'Found; Moloco does not allow it' : 'Not used',
      ...(xhr ? { fix: 'Remove XMLHttpRequest calls from the game code so Moloco accepts the package.' } : {}),
      tone: xhr ? 'fail' : 'ok',
    });
  }
  if (network.extra) checks.push({ label: 'Extra assets', value: '{asset} (upload it in the ad console)', vars: { asset: network.extra }, tone: 'warn' });
  const fileName = `${input.slug}-${network.id}.${zipped ? 'zip' : 'html'}`;
  return { fileName, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: zipped ? 'application/zip' : 'text/html' }) };
}

// ---- Platform zips ----

/** Moves inline scripts into files, as Xiaohongshu Mini Tools require. */
export function splitInlineScripts(
  html: string,
  takenNames: ReadonlySet<string> = new Set(),
): { html: string; scripts: Array<{ name: string; data: string }>; inlineHandlers: number } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const scripts: Array<{ name: string; data: string }> = [];
  const used = new Set(takenNames);
  let seq = 1;
  for (const script of Array.from(doc.querySelectorAll('script:not([src])'))) {
    const type = script.getAttribute('type');
    if (type && !/^(?:text\/javascript|module|application\/javascript)$/i.test(type)) continue;
    let name = `script-${seq++}.js`;
    while (used.has(name)) name = `script-${seq++}.js`;
    used.add(name);
    scripts.push({ name, data: script.textContent ?? '' });
    script.textContent = '';
    script.setAttribute('src', name);
  }
  const inlineHandlers = Array.from(doc.querySelectorAll('*')).reduce((sum, element) => sum + element.getAttributeNames().filter(name => /^on/i.test(name)).length, 0);
  return { html: `<!DOCTYPE html>\n${doc.documentElement.outerHTML}`, scripts, inlineHandlers };
}

const PLATFORM_LIMIT_MB: Partial<Record<GamePackageTarget, number>> = { douyin: 8, xiaohongshu: 8 };

function platformZipChecks(
  target: Exclude<GamePackageTarget, 'playable' | 'taptap-store'>,
  bytes: number,
  html: string,
  fileCount: number,
  missing: string[],
  splitInfo?: { scripts: number; inlineHandlers: number },
  options: PlatformPackageOptions & { folder?: string } = {},
): { checks: GamePackageCheck[]; limitBytes?: number } {
  const checks: GamePackageCheck[] = [];
  const limitMb = PLATFORM_LIMIT_MB[target];
  checks.push(limitMb
    ? {
      label: 'Package size',
      value: '{size} of {limit} MB',
      vars: { size: formatBytes(bytes), limit: limitMb },
      ...(bytes > limitMb * 1024 * 1024
        ? {
          fix: 'Compress or remove large images, audio, or assets so the package stays under {limit} MB.',
          fixVars: { limit: limitMb },
        }
        : {}),
      tone: bytes <= limitMb * 1024 * 1024 ? 'ok' : 'fail',
    }
    : { label: 'Package size', value: '{size}', vars: { size: formatBytes(bytes) }, tone: 'ok' });
  if (target === 'taptap') {
    checks.push({ label: 'Entry', value: '{folder}/index.html: one game folder at the root of the zip', vars: { folder: options.folder ?? '' }, tone: 'ok' });
    checks.push(options.orientation
      ? { label: 'Screen orientation', value: options.orientation === 'portrait' ? 'Portrait: choose portrait when uploading' : 'Landscape: choose landscape when uploading', tone: 'ok', notice: true }
      : { label: 'Screen orientation', value: 'Unknown: choose the one the game is built for when uploading', tone: 'warn', notice: true });
  } else {
    checks.push({ label: 'Entry', value: 'index.html at the root of the zip', tone: 'ok' });
  }
  if (splitInfo) {
    checks.push({ label: 'Inline scripts', value: 'Moved {count} script(s) into files', vars: { count: splitInfo.scripts }, tone: 'ok' });
    if (splitInfo.inlineHandlers) {
      checks.push({ label: 'Inline event handlers', value: '{count} onclick-style attribute(s) left; Builder Hub may reject them', vars: { count: splitInfo.inlineHandlers }, tone: 'warn' });
    }
    checks.push({ label: 'ES2017', value: 'Not converted; Builder Hub checks it on upload', tone: 'warn' });
  }
  checks.push(missing.length
    ? {
      label: 'Local files',
      value: '{count} file(s) could not be read: {files}',
      vars: { count: missing.length, files: missing.slice(0, 3).join(', ') },
      fix: 'Restore the missing file(s) or fix broken relative paths in index.html, then rebuild.',
      tone: 'fail',
    }
    : { label: 'Local files', value: 'Inlined {count} file(s) into the package', vars: { count: fileCount }, tone: 'ok' });
  const external = externalHosts(html, []);
  checks.push(external.length
    ? {
      label: 'External resources',
      value: 'Still loads from {hosts}',
      vars: { hosts: external.join(', ') },
      ...(target === 'itch' || target === 'taptap' ? {} : { fix: 'Move external scripts, fonts, or images into local game files so the package runs offline.' }),
      tone: target === 'itch' || target === 'taptap' ? 'warn' : 'fail',
    }
    : { label: 'External resources', value: 'None', tone: 'ok' });
  return { checks, limitBytes: limitMb ? limitMb * 1024 * 1024 : undefined };
}

export function buildPlatformZip(loaded: LoadedGameHtml, target: Exclude<GamePackageTarget, 'playable' | 'taptap' | 'taptap-store'>, slug: string): GamePackageResult {
  let files: Array<{ name: string; data: string }> = [{ name: 'index.html', data: loaded.html }];
  let splitInfo: { scripts: number; inlineHandlers: number } | undefined;
  if (target === 'xiaohongshu') {
    const split = splitInlineScripts(loaded.html);
    files = [{ name: 'index.html', data: split.html }, ...split.scripts];
    splitInfo = { scripts: split.scripts.length, inlineHandlers: split.inlineHandlers };
  }
  const data = zipStore(files);
  const { checks, limitBytes } = platformZipChecks(target, data.length, loaded.html, loaded.inlined, loaded.missing, splitInfo);
  return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
}

/**
 * Builds a complete, Deflate-compressed platform zip directly from the game directory (supporting
 * multi-file Cocos/Three.js projects and `.partN` chunk reassembly), with automatic fallback to
 * single-HTML inlining when `/files` inventory is unavailable.
 */
export interface PlatformPackageOptions {
  orientation?: 'portrait' | 'landscape';
}

/** Folder name inside the TapTap zip: ASCII, as the upload preflight lists it. */
export function taptapFolderName(slug: string): string {
  return slug.replace(/[^a-z0-9-]/gi, '-').replace(/^-+|-+$/g, '') || 'game';
}

/**
 * TapTap H5 (`taptap-cli upload-h5-package`, https://developer.taptap.cn/v3/cli/command-reference/): the zip root holds
 * exactly one game folder with index.html directly inside it; index.html at the root fails parsing with
 * INVALID_ROOT_DIRECTORY. TapTap publishes no H5 size limit (checked 2026-11-30); its upload preflight reports problems.
 */
function inTaptapFolder(entries: Array<{ name: string; data: Uint8Array | string }>, folder: string) {
  return [{ name: `${folder}/`, data: new Uint8Array() }, ...entries.map(entry => ({ name: `${folder}/${entry.name}`, data: entry.data }))];
}

export async function buildPlatformPackage(
  gameId: string,
  target: Exclude<GamePackageTarget, 'playable' | 'taptap-store'>,
  slug: string,
  fetchImpl: typeof fetch = fetch,
  options: PlatformPackageOptions = {},
): Promise<GamePackageResult> {
  const folder = target === 'taptap' ? taptapFolderName(slug) : undefined;
  const checkOptions = { ...options, folder };
  const directory = await loadGameDirectory(gameId, fetchImpl);
  if (directory) {
    const entries: Array<{ name: string; data: Uint8Array | string }> = [];
    let html = directory.html;
    let splitInfo: { scripts: number; inlineHandlers: number } | undefined;
    if (target === 'xiaohongshu') {
      const taken = new Set(directory.files.keys());
      const split = splitInlineScripts(html, taken);
      html = split.html;
      entries.push({ name: 'index.html', data: html });
      for (const script of split.scripts) entries.push({ name: script.name, data: script.data });
      splitInfo = { scripts: split.scripts.length, inlineHandlers: split.inlineHandlers };
    } else {
      entries.push({ name: 'index.html', data: html });
    }
    for (const [rel, bytes] of directory.files) {
      if (rel === 'index.html') continue;
      entries.push({ name: rel, data: bytes });
    }
    const data = await zipDeflate(folder ? inTaptapFolder(entries, folder) : entries);
    const { checks, limitBytes } = platformZipChecks(target, data.length, directory.html, directory.fileCount, directory.missing, splitInfo, checkOptions);
    return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
  }

  const loaded = await loadGameHtml(gameId, fetchImpl);
  let files: Array<{ name: string; data: string }> = [{ name: 'index.html', data: loaded.html }];
  let splitInfo: { scripts: number; inlineHandlers: number } | undefined;
  if (target === 'xiaohongshu') {
    const split = splitInlineScripts(loaded.html);
    files = [{ name: 'index.html', data: split.html }, ...split.scripts];
    splitInfo = { scripts: split.scripts.length, inlineHandlers: split.inlineHandlers };
  }
  const data = await zipDeflate(folder ? inTaptapFolder(files, folder) : files);
  const { checks, limitBytes } = platformZipChecks(target, data.length, loaded.html, loaded.inlined, loaded.missing, splitInfo, checkOptions);
  return { fileName: `${slug}-${target}.zip`, bytes: data.length, limitBytes, checks, blob: new Blob([data], { type: 'application/zip' }) };
}

/** Async playable ad builder using Deflate compression for zipped networks (Google Ads / TikTok). */
export async function buildPlayablePackage(
  gameId: string,
  input: Omit<PlayableBuildInput, 'html' | 'network'> & { networkName: string; slug: string },
  fetchImpl: typeof fetch = fetch,
): Promise<GamePackageResult> {
  const loaded = await loadGameHtml(gameId, fetchImpl);
  const network = playableNetwork(input.networkName);
  if (!network) throw new Error('Unknown ad network');
  const zipped = network.id === 'google' || network.id === 'tiktok';
  const result = buildPlayable(loaded, input);
  if (!zipped) return result;
  const rewrite = rewritePlayableHtml({ ...input, html: loaded.html, network });
  const files: Array<{ name: string; data: string }> = [{ name: 'index.html', data: rewrite.html }];
  if (network.id === 'tiktok') {
    files.push({ name: 'config.json', data: JSON.stringify({ playable_orientation: input.orientation === 'landscape' ? 2 : 1, playable_languages: ['zh', 'en'] }) });
  }
  const data = await zipDeflate(files);
  const limitBytes = network.limitMb * 1024 * 1024;
  const checks = result.checks.map(check => (
    check.label === 'Package size'
      ? {
        ...check,
        vars: { size: formatBytes(data.length), limit: network.limitMb },
        tone: (data.length <= limitBytes ? 'ok' : 'fail') as GamePackageCheck['tone'],
        ...(data.length <= limitBytes ? { fix: undefined, fixVars: undefined } : {}),
      }
      : check
  ));
  return { ...result, bytes: data.length, checks, blob: new Blob([data], { type: 'application/zip' }) };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function gameSlug(title: string, gameId: string): string {
  const ascii = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return ascii || `game-${gameId.slice(0, 8)}`;
}

/** Saves the package with the browser's download. */
export function downloadPackage(result: Pick<GamePackageResult, 'blob' | 'fileName'>) {
  const url = URL.createObjectURL(result.blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = result.fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
