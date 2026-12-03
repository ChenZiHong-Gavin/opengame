/**
 * Backend unified multi-channel game exporter.
 *
 * Single source of truth for zero-rebuild single-master playable ad packaging
 * (9 overseas networks + CN OceanEngine/Douyin & Tencent/YLH <= 3 MB) and
 * platform distribution zips (Douyin mini-game, TapTap H5).
 *
 * Keeps all bundling, classic IIFE conversion, top-slot config injection,
 * asset inlining / Meta 2-5 MB auto-split zipping, and post-package compliance
 * checks strictly deterministic on Node (esbuild + zlib).
 */
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';

export type PlayableExportNetworkId =
  | 'douyin_playable'
  | 'tencent_playable'
  | 'mraid'
  | 'applovin'
  | 'google'
  | 'unity'
  | 'meta'
  | 'tiktok'
  | 'mintegral'
  | 'moloco'
  | 'liftoff';

export type GameChannelExportFormat = 'playable' | 'douyin_minigame' | 'taptap' | 'zip';

export interface PlayableNetworkSpec {
  id: PlayableExportNetworkId;
  name: string;
  region: 'cn' | 'global';
  format: 'html' | 'zip' | 'meta_auto';
  limitMb: number;
  /** Optional upper cap when Meta auto-splits into a zip (> 2 MB up to 5 MB). */
  splitZipLimitMb?: number;
  ctaLabel: string;
  ctaCode: string;
  requiresMraidScript: boolean;
  forbidsMraidScript: boolean;
  requiresConfigJson?: boolean;
  requiresAsciiPaths?: boolean;
  forbidsCrossOriginTags?: boolean;
  forbidsXhr?: boolean;
  checksMintegralHooks?: boolean;
  extraNotice?: string;
}

export const PLAYABLE_NETWORK_SPECS: readonly PlayableNetworkSpec[] = Object.freeze([
  {
    id: 'douyin_playable',
    name: 'Douyin / OceanEngine (Pangle CN)',
    region: 'cn',
    format: 'zip',
    limitMb: 3,
    ctaLabel: 'window.playableSDK.openAppStore()',
    ctaCode: 'if(window.playableSDK&&window.playableSDK.openAppStore){window.playableSDK.openAppStore();}else if(typeof window.openAppStore==="function"){window.openAppStore();}',
    requiresMraidScript: false,
    forbidsMraidScript: true,
    requiresConfigJson: true,
    extraNotice: 'Verify the package in OceanEngine Playable Preview before ad launch.',
  },
  {
    id: 'tencent_playable',
    name: 'Tencent Ads / YLH',
    region: 'cn',
    format: 'zip',
    limitMb: 3,
    ctaLabel: 'window.TencentGDT.NATIVE.doClick()',
    ctaCode: 'if(window.TencentGDT&&window.TencentGDT.NATIVE&&window.TencentGDT.NATIVE.doClick){window.TencentGDT.NATIVE.doClick();}else if(typeof window.openAppStore==="function"){window.openAppStore();}',
    requiresMraidScript: false,
    forbidsMraidScript: true,
    requiresAsciiPaths: true,
    forbidsCrossOriginTags: true,
    extraNotice: 'Upload the pure-ASCII zip in Tencent Ads Playable Studio with zero cross-origin tags.',
  },
  {
    id: 'mraid',
    name: 'MRAID',
    region: 'global',
    format: 'html',
    limitMb: 5,
    ctaLabel: 'mraid.open(url)',
    ctaCode: 'if(window.mraid&&window.mraid.open){window.mraid.open(url);}',
    requiresMraidScript: true,
    forbidsMraidScript: false,
  },
  {
    id: 'applovin',
    name: 'AppLovin',
    region: 'global',
    format: 'html',
    limitMb: 5,
    ctaLabel: 'mraid.open(url)',
    ctaCode: 'if(window.mraid&&window.mraid.open){window.mraid.open(url);}',
    requiresMraidScript: true,
    forbidsMraidScript: false,
  },
  {
    id: 'google',
    name: 'Google Ads',
    region: 'global',
    format: 'zip',
    limitMb: 5,
    ctaLabel: 'ExitApi.exit()',
    ctaCode: 'if(window.ExitApi&&window.ExitApi.exit){window.ExitApi.exit();}',
    requiresMraidScript: false,
    forbidsMraidScript: true,
  },
  {
    id: 'unity',
    name: 'Unity',
    region: 'global',
    format: 'html',
    limitMb: 5,
    ctaLabel: 'mraid.open(url)',
    ctaCode: 'if(window.mraid&&window.mraid.open){window.mraid.open(url);}',
    requiresMraidScript: false,
    forbidsMraidScript: true,
  },
  {
    id: 'meta',
    name: 'Meta',
    region: 'global',
    format: 'meta_auto',
    limitMb: 2,
    splitZipLimitMb: 5,
    ctaLabel: 'FbPlayableAd.onCTAClick()',
    ctaCode: 'if(window.FbPlayableAd&&window.FbPlayableAd.onCTAClick){window.FbPlayableAd.onCTAClick();}',
    requiresMraidScript: false,
    forbidsMraidScript: true,
    extraNotice: 'Lead-in video required in Meta Ads Manager.',
  },
  {
    id: 'tiktok',
    name: 'TikTok / Pangle Global',
    region: 'global',
    format: 'zip',
    limitMb: 5,
    ctaLabel: 'window.openAppStore()',
    ctaCode: 'if(typeof window.openAppStore==="function"){window.openAppStore();}',
    requiresMraidScript: false,
    forbidsMraidScript: true,
    requiresConfigJson: true,
    extraNotice: 'Attach the TikTok playable SDK script in TikTok Ads Manager if prompted.',
  },
  {
    id: 'mintegral',
    name: 'Mintegral',
    region: 'global',
    format: 'html',
    limitMb: 5,
    ctaLabel: 'window.install()',
    ctaCode: 'if(typeof window.install==="function"){window.install();}',
    requiresMraidScript: false,
    forbidsMraidScript: true,
    checksMintegralHooks: true,
    extraNotice: 'Upload 1200x627 image and 512px icon in Mintegral console.',
  },
  {
    id: 'moloco',
    name: 'Moloco',
    region: 'global',
    format: 'html',
    limitMb: 5,
    ctaLabel: 'FbPlayableAd.onCTAClick()',
    ctaCode: 'if(window.FbPlayableAd&&window.FbPlayableAd.onCTAClick){window.FbPlayableAd.onCTAClick();}',
    requiresMraidScript: false,
    forbidsMraidScript: true,
    forbidsXhr: true,
  },
  {
    id: 'liftoff',
    name: 'Liftoff',
    region: 'global',
    format: 'html',
    limitMb: 5,
    ctaLabel: 'mraid.open(url)',
    ctaCode: 'if(window.mraid&&window.mraid.open){window.mraid.open(url);}',
    requiresMraidScript: true,
    forbidsMraidScript: false,
  },
]);

const NETWORK_BY_ID = new Map<string, PlayableNetworkSpec>(PLAYABLE_NETWORK_SPECS.map(s => [s.id, s]));

export function getPlayableNetworkSpec(network: string | undefined): PlayableNetworkSpec | undefined {
  if (!network) return undefined;
  const key = network.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (key === 'douyin' || key === 'oceanengine' || key === 'pangle_cn') return NETWORK_BY_ID.get('douyin_playable');
  if (key === 'tencent' || key === 'ylh' || key === 'gdt') return NETWORK_BY_ID.get('tencent_playable');
  return NETWORK_BY_ID.get(key);
}

export interface ExportFileEntry {
  path: string;
  data: Buffer;
}

export interface ExportCheck {
  id: string;
  label: string;
  tone: 'ok' | 'warn' | 'fail';
  detail: string;
}

export interface ChannelExportOptions {
  slug: string;
  format: GameChannelExportFormat;
  network?: string;
  orientation?: 'portrait' | 'landscape';
  ios?: string;
  android?: string;
  lang?: string;
  difficulty?: string;
  ctaText?: string;
  startLevel?: number;
  mode?: string;
}

export interface ChannelExportPackage {
  fileName: string;
  mimeType: string;
  data: Buffer;
  bytes: number;
  limitBytes?: number;
  format: GameChannelExportFormat;
  network?: PlayableExportNetworkId;
  splitZip?: boolean;
  passed: boolean;
  checks: ExportCheck[];
}

const GOOGLE_EXIT_API = 'https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js';

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

function mimeFor(relPath: string): string {
  return MIME_MAP[path.posix.extname(relPath).toLowerCase()] ?? 'application/octet-stream';
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
}

function safeAsciiSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'game';
}

function isPureAscii(text: string): boolean {
  return /^[\x20-\x7e]+$/.test(text);
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Build a standard Deflate-compressed ZIP buffer with UTF-8 entry names (zero dependencies). */
export function buildDeflatedZip(entries: Array<{ name: string; data: Buffer | string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/').replace(/^\/+/, ''), 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const deflated = deflateRawSync(rawBuf, { level: 9 });
    const useDeflate = deflated.length < rawBuf.length;
    const payload = useDeflate ? deflated : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(rawBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + payload.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function readAttr(attrs: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
}

function resolveLocalPath(fromFile: string, rawRef: string): string | null {
  const clean = rawRef.split(/[?#]/)[0]?.trim() ?? '';
  if (!clean || /^(?:https?:|data:|blob:|mailto:|javascript:|\/\/|#)/i.test(clean)) return null;
  const trimmed = clean.replace(/^\/+/, '');
  const dir = path.posix.dirname(fromFile);
  const joined = clean.startsWith('/') ? trimmed : dir === '.' ? trimmed : path.posix.join(dir, trimmed);
  const norm = path.posix.normalize(joined);
  if (!norm || norm.startsWith('..')) return null;
  return norm;
}

type EsbuildModule = typeof import('esbuild');
let cachedEsbuild: Promise<EsbuildModule | null> | null = null;
async function loadEsbuild(): Promise<EsbuildModule | null> {
  if (!cachedEsbuild) cachedEsbuild = import('esbuild').catch(() => null);
  return cachedEsbuild;
}

async function bundleScriptToClassicIife(
  entryRel: string,
  inlineCode: string | null,
  fileMap: Map<string, Buffer>,
  esbuild: EsbuildModule | null,
): Promise<string> {
  const source = inlineCode ?? fileMap.get(entryRel)?.toString('utf8') ?? '';
  if (!esbuild) {
    return source
      .replace(/^\s*import\s+[^;\n]+;?\s*$/gm, '')
      .replace(/\bexport\s+(?=(?:const|let|var|function|class|async)\b)/g, '');
  }
  const virtualEntry = inlineCode !== null ? '__om_inline_entry__.js' : entryRel;
  const vfsPlugin = {
    name: 'om-playable-vfs',
    setup(build: import('esbuild').PluginBuild) {
      build.onResolve({ filter: /.*/ }, args => {
        if (args.kind === 'entry-point') return { path: virtualEntry, namespace: 'om-playable' };
        if (/^(?:https?:|data:|blob:|mailto:)/i.test(args.path)) return { path: args.path, external: true };
        const baseDir = args.resolveDir.replace(/^\/+/, '');
        const clean = args.path.startsWith('/')
          ? path.posix.normalize(args.path.replace(/^\/+/, ''))
          : path.posix.normalize(baseDir && baseDir !== '.' ? `${baseDir}/${args.path}` : args.path);
        for (const candidate of [clean, `${clean}.js`, `${clean}.mjs`, `${clean}/index.js`]) {
          if (fileMap.has(candidate)) return { path: candidate, namespace: 'om-playable' };
        }
        return { path: args.path, external: true };
      });
      build.onLoad({ filter: /.*/, namespace: 'om-playable' }, args => {
        if (args.path === '__om_inline_entry__.js' && inlineCode !== null) {
          return { contents: inlineCode, loader: 'js', resolveDir: '/' };
        }
        const buf = fileMap.get(args.path);
        if (!buf) return null;
        const dir = path.posix.dirname(args.path);
        return {
          contents: buf.toString('utf8'),
          loader: args.path.endsWith('.json') ? 'json' : 'js',
          resolveDir: dir === '.' ? '/' : `/${dir}`,
        };
      });
    },
  };

  const res = await esbuild.build({
    entryPoints: [virtualEntry],
    absWorkingDir: '/',
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2020'],
    write: false,
    logLevel: 'silent',
    plugins: [vfsPlugin],
  });
  return res.outputFiles?.[0]?.text ?? source;
}

function inlineBinaryReferences(
  text: string,
  fileMap: Map<string, Buffer>,
  options: { inlineAssets: boolean; referencedOut: Set<string>; asciiMap?: Map<string, string> },
): string {
  let out = text;
  for (const [relPath, buf] of fileMap.entries()) {
    if (/\.(?:html?|css|m?js|cjs)$/i.test(relPath)) continue;
    const candidates = [`./${relPath}`, relPath, `/${relPath}`];
    if (!candidates.some(c => out.includes(c))) continue;
    options.referencedOut.add(relPath);
    const replacement = options.inlineAssets
      ? `data:${mimeFor(relPath)};base64,${buf.toString('base64')}`
      : `./${options.asciiMap?.get(relPath) ?? relPath}`;
    for (const candidate of candidates) {
      if (out.includes(candidate)) {
        out = out.split(candidate).join(replacement);
      }
    }
  }
  return out;
}

function stripWindowOpen(source: string): { code: string; rewrites: number } {
  let rewrites = 0;
  const code = source.replace(/\bwindow\.open\s*\(/g, () => {
    rewrites += 1;
    return 'window.__omCta(';
  });
  return { code, rewrites };
}

function scanExternalUrls(html: string, allowedExact: readonly string[]): string[] {
  const hosts = new Set<string>();
  for (const match of html.matchAll(/\b(?:src|href)\s*=\s*["'](https?:\/\/[^"']+)["']/gi)) {
    const raw = match[1];
    if (allowedExact.includes(raw)) continue;
    try { hosts.add(new URL(raw).host); } catch { hosts.add(raw); }
  }
  return [...hosts];
}

function scanCrossOriginTags(html: string): string[] {
  const hits: string[] = [];
  for (const match of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["']((?:https?:)?\/\/[^"']+)["'][^>]*>/gi)) {
    hits.push(match[1]);
  }
  return hits;
}

function scanForbiddenPlayableApis(source: string): string[] {
  const found: string[] = [];
  const rules: Array<[string, RegExp]> = [
    ['localStorage', /\blocalStorage\b/],
    ['sessionStorage', /\bsessionStorage\b/],
    ['document.cookie', /\bdocument\.cookie\b/],
    ['window.open', /\bwindow\.open\s*\(/],
    ['location.reload', /\blocation\.reload\s*\(/],
  ];
  for (const [label, re] of rules) {
    if (re.test(source)) found.push(label);
  }
  return found;
}

function makeAsciiAssetMap(fileMap: Map<string, Buffer>): Map<string, string> {
  const map = new Map<string, string>();
  const used = new Set<string>();
  let seq = 1;
  for (const relPath of fileMap.keys()) {
    if (isPureAscii(relPath)) {
      map.set(relPath, relPath);
      used.add(relPath);
      continue;
    }
    const ext = path.posix.extname(relPath).replace(/[^a-zA-Z0-9.]/g, '') || '.bin';
    let candidate = `assets/file_${seq++}${ext}`;
    while (used.has(candidate)) candidate = `assets/file_${seq++}${ext}`;
    used.add(candidate);
    map.set(relPath, candidate);
  }
  return map;
}

async function compilePlayableHtml(
  fileMap: Map<string, Buffer>,
  spec: PlayableNetworkSpec,
  options: ChannelExportOptions,
  inlineAssets: boolean,
  asciiMap?: Map<string, string>,
): Promise<{ html: string; referencedAssets: Set<string>; rewrittenOpenCalls: number }> {
  const rawHtml = fileMap.get('index.html')?.toString('utf8');
  if (!rawHtml) throw new Error('Game is missing index.html');
  const esbuild = await loadEsbuild();
  const referencedAssets = new Set<string>();

  // 1. Inline local stylesheets
  let html = rawHtml;
  const linkMatches = [...html.matchAll(/<link\b([^>]*)>/gi)];
  for (const match of linkMatches.reverse()) {
    const attrs = match[1] ?? '';
    const rel = (readAttr(attrs, 'rel') ?? '').toLowerCase();
    const href = readAttr(attrs, 'href');
    if (!rel.includes('stylesheet') || !href) continue;
    const local = resolveLocalPath('index.html', href);
    if (!local || !fileMap.has(local)) continue;
    let css = fileMap.get(local)!.toString('utf8');
    if (esbuild) {
      try {
        const res = await esbuild.transform(css, { loader: 'css', minify: true, logLevel: 'silent' });
        if (res.code) css = res.code;
      } catch {}
    }
    css = inlineBinaryReferences(css, fileMap, { inlineAssets, referencedOut: referencedAssets, asciiMap });
    const start = match.index ?? 0;
    html = html.slice(0, start) + `<style>${css}</style>` + html.slice(start + match[0].length);
  }

  // 2. Bundle all script tags into classic IIFE scripts (zero type="module")
  const scriptMatches = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)];
  let rewrittenOpenCalls = 0;
  for (const match of scriptMatches.reverse()) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    const type = (readAttr(attrs, 'type') ?? '').trim().toLowerCase();
    if (type === 'importmap' || type === 'application/json') continue;
    const src = readAttr(attrs, 'src');
    let bundled = '';
    if (src) {
      const local = resolveLocalPath('index.html', src);
      if (!local || !fileMap.has(local)) continue;
      bundled = await bundleScriptToClassicIife(local, null, fileMap, esbuild);
    } else if (type === 'module') {
      bundled = await bundleScriptToClassicIife('index.html', body, fileMap, esbuild);
    } else {
      bundled = body;
    }
    bundled = inlineBinaryReferences(bundled, fileMap, { inlineAssets, referencedOut: referencedAssets, asciiMap });
    const stripped = stripWindowOpen(bundled);
    rewrittenOpenCalls += stripped.rewrites;
    const safeScript = stripped.code.replace(/<\/script/gi, '<\\/script');
    const start = match.index ?? 0;
    const headCloseIdx = html.search(/<\/head\s*>/i);
    const shouldDeferInHead = headCloseIdx !== -1 && start < headCloseIdx && (type === 'module' || /\bdefer\b/i.test(attrs));
    const finalScript = shouldDeferInHead
      ? `if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",function(){${safeScript}},{once:true});}else{${safeScript}}`
      : safeScript;
    html = html.slice(0, start) + `<script>${finalScript}</script>` + html.slice(start + match[0].length);
  }

  // 3. Inline remaining binary refs inside HTML attributes (img src, link icon, etc.)
  html = inlineBinaryReferences(html, fileMap, { inlineAssets, referencedOut: referencedAssets, asciiMap });

  // 4. Strip pre-existing mraid.js, cloud-share og:/twitter: meta tags, and modulepreload hints left by ESM bundlers
  html = html
    .replace(/<script\b[^>]*\bsrc\s*=\s*["'][^"']*mraid\.js["'][^>]*>\s*<\/script\s*>/gi, '')
    .replace(/<link\b[^>]*\brel\s*=\s*["'][^"']*modulepreload[^"']*["'][^>]*>/gi, '')
    .replace(/<meta\b[^>]*\b(?:property|name)\s*=\s*["'](?:og:|twitter:)[^"']*["'][^>]*>/gi, '');

  // 5. Inject top-slot config override + exact channel CTA shim
  const topSlotConfig: Record<string, unknown> = { allowWindowOpen: false };
  if (options.difficulty) topSlotConfig.difficulty = options.difficulty;
  if (options.lang) topSlotConfig.lang = options.lang;
  if (options.ctaText) topSlotConfig.cta = options.ctaText;
  if (options.startLevel !== undefined) topSlotConfig.startLevel = options.startLevel;
  if (options.mode) topSlotConfig.mode = options.mode;
  if (options.ios || options.android) {
    topSlotConfig.store = {
      ...(options.ios ? { ios: options.ios } : {}),
      ...(options.android ? { android: options.android } : {}),
    };
  }
  const safeJson = (val: unknown) => JSON.stringify(val).replace(/</g, '\\u003c');
  const storePayload = safeJson({ ios: options.ios ?? '', android: options.android ?? '' });
  const configPayload = safeJson(topSlotConfig);
  const shim = `<script>(function(){window.__OM_PLAYABLE_CONFIG__=Object.assign({},window.__OM_PLAYABLE_CONFIG__||{},${configPayload});var s=${storePayload};window.__omStoreUrl=function(){return /android/i.test(navigator.userAgent||"")?(s.android||s.ios):(s.ios||s.android);};window.__omCta=function(overrideUrl){var url=window.__omStoreUrl()||overrideUrl||"";try{${spec.ctaCode}}catch(e){}window.__omCtaCount=(window.__omCtaCount||0)+1;return true;};window.openStore=function(){return window.__omCta();};})();</script>`;

  const headParts: string[] = [];
  if (spec.requiresMraidScript) headParts.push('<script src="mraid.js"></script>');
  if (spec.id === 'google') {
    headParts.push(`<meta name="ad.orientation" content="${options.orientation ?? 'portrait'}">`);
    headParts.push(`<script type="text/javascript" src="${GOOGLE_EXIT_API}"></script>`);
  }
  headParts.push(shim);

  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, m => `${m}${headParts.join('')}`);
  } else {
    html = `${headParts.join('')}${html}`;
  }

  // Ensure explicit CTA fallback button if game had neither openStore nor PlayableShell CTA markers
  const hasCtaMarker = /openStore|data-cta|__omCta|PlayableShell|cta-end/i.test(html);
  if (!hasCtaMarker) {
    const label = escapeHtml(options.ctaText || 'Download');
    const btn = `<button id="om-cta" data-cta="1" type="button" style="position:fixed;left:50%;transform:translateX(-50%);bottom:max(24px,env(safe-area-inset-bottom));z-index:2147483647;min-height:44px;padding:10px 26px;border:0;border-radius:22px;font-weight:700" onclick="window.__omCta()">${label}</button>`;
    html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${btn}</body>`) : `${html}${btn}`;
  }

  return { html, referencedAssets, rewrittenOpenCalls };
}

/**
 * Deterministically build and verify a channel-ready package from staged game files.
 */
export async function buildChannelExportPackage(
  entries: readonly ExportFileEntry[],
  options: ChannelExportOptions,
): Promise<ChannelExportPackage> {
  const slug = safeAsciiSlug(options.slug);
  const fileMap = new Map<string, Buffer>(entries.map(e => [e.path.replace(/\\/g, '/').replace(/^\/+/, ''), e.data]));

  if (options.format === 'taptap' || options.format === 'douyin_minigame') {
    const html = fileMap.get('index.html')?.toString('utf8') ?? '';
    const external = scanExternalUrls(html, []);
    const zipEntries = options.format === 'taptap'
      ? [...fileMap.entries()].map(([rel, data]) => ({ name: `${slug}/${rel}`, data }))
      : [...fileMap.entries()].map(([rel, data]) => ({ name: rel, data }));
    const data = buildDeflatedZip(zipEntries);
    const limitBytes = options.format === 'douyin_minigame' ? 8 * 1024 * 1024 : undefined;
    const checks: ExportCheck[] = [
      {
        id: 'package_size',
        label: 'Package size',
        tone: !limitBytes || data.length <= limitBytes ? 'ok' : 'fail',
        detail: limitBytes
          ? `${data.length} B / ${limitBytes} B (${(limitBytes / (1024 * 1024)).toFixed(0)} MB cap)`
          : `${data.length} B`,
      },
      {
        id: 'entry_layout',
        label: 'Zip entry layout',
        tone: fileMap.has('index.html') ? 'ok' : 'fail',
        detail: options.format === 'taptap' ? `${slug}/index.html (single ASCII folder)` : 'index.html at zip root',
      },
      {
        id: 'external_resources',
        label: 'External resources',
        tone: external.length === 0 ? 'ok' : options.format === 'taptap' ? 'warn' : 'fail',
        detail: external.length === 0 ? 'None' : `Found external hosts: ${external.join(', ')}`,
      },
    ];
    return {
      fileName: `${slug}-${options.format}.zip`,
      mimeType: 'application/zip',
      data,
      bytes: data.length,
      limitBytes,
      format: options.format,
      passed: checks.every(c => c.tone !== 'fail'),
      checks,
    };
  }

  // format === 'playable'
  const spec = getPlayableNetworkSpec(options.network ?? 'applovin');
  if (!spec) {
    throw new Error(`Unknown playable ad network "${options.network}". Supported: ${PLAYABLE_NETWORK_SPECS.map(s => s.id).join(', ')}`);
  }

  const asciiMap = spec.requiresAsciiPaths ? makeAsciiAssetMap(fileMap) : undefined;
  let compiled = await compilePlayableHtml(fileMap, spec, options, true, asciiMap);
  let splitZip = false;
  let zipEntries: Array<{ name: string; data: Buffer | string }> | null = null;
  let data: Buffer;
  let limitBytes = spec.limitMb * 1024 * 1024;
  let ext: 'html' | 'zip' = 'html';

  if (spec.format === 'meta_auto' && Buffer.byteLength(compiled.html, 'utf8') > limitBytes) {
    // Auto-split Meta > 2 MB into a zip (up to 5 MB cap) with externalized binary assets.
    splitZip = true;
    compiled = await compilePlayableHtml(fileMap, spec, options, false, asciiMap);
    zipEntries = [{ name: 'index.html', data: compiled.html }];
    for (const rel of compiled.referencedAssets) {
      const buf = fileMap.get(rel);
      if (buf) zipEntries.push({ name: asciiMap?.get(rel) ?? rel, data: buf });
    }
    data = buildDeflatedZip(zipEntries);
    limitBytes = (spec.splitZipLimitMb ?? 5) * 1024 * 1024;
    ext = 'zip';
  } else if (spec.format === 'zip') {
    ext = 'zip';
    // Keep assets inside the zip cleanly for zip-based networks (or inline if small; inlining already keeps zero fetches).
    zipEntries = [{ name: 'index.html', data: compiled.html }];
    if (spec.requiresConfigJson) {
      const orientation = options.orientation === 'landscape' ? 2 : 1;
      const languages = options.lang ? [options.lang, 'en', 'zh'] : ['zh', 'en'];
      zipEntries.push({
        name: 'config.json',
        data: JSON.stringify({ playable_orientation: orientation, playable_languages: [...new Set(languages)] }),
      });
    }
    data = buildDeflatedZip(zipEntries);
  } else {
    data = Buffer.from(compiled.html, 'utf8');
  }

  const checks: ExportCheck[] = [];
  checks.push({
    id: 'package_size',
    label: 'Package size',
    tone: data.length <= limitBytes ? 'ok' : 'fail',
    detail: `${data.length} B / ${limitBytes} B (${(limitBytes / (1024 * 1024)).toFixed(0)} MB cap${splitZip ? ', Meta auto-split zip' : ''})`,
  });

  const hasModuleScript = /<script\b[^>]*\btype\s*=\s*["']module["']/i.test(compiled.html)
    || /<link\b[^>]*\brel\s*=\s*["'][^"']*modulepreload[^"']*["']/i.test(compiled.html);
  checks.push({
    id: 'classic_script',
    label: 'Classic script bundle',
    tone: hasModuleScript ? 'fail' : 'ok',
    detail: hasModuleScript ? 'Residual <script type="module"> or modulepreload found' : 'All local modules bundled into classic IIFE <script>',
  });

  const allowedUrls = spec.id === 'google' ? [GOOGLE_EXIT_API] : [];
  const external = scanExternalUrls(compiled.html, allowedUrls);
  checks.push({
    id: 'external_resources',
    label: 'External resources',
    tone: external.length === 0 ? 'ok' : 'fail',
    detail: external.length === 0
      ? (spec.id === 'google' ? 'None besides Google exitapi.js' : 'None (100% self-contained)')
      : `Disallowed external hosts: ${external.join(', ')}`,
  });

  if (spec.forbidsCrossOriginTags) {
    const crossTags = scanCrossOriginTags(compiled.html);
    checks.push({
      id: 'no_cross_origin_tags',
      label: 'Zero cross-origin tags',
      tone: crossTags.length === 0 ? 'ok' : 'fail',
      detail: crossTags.length === 0 ? 'Zero cross-origin <script>/<link> tags' : `Cross-origin tags found: ${crossTags.join(', ')}`,
    });
  }

  const hasMraid = /<script\b[^>]*\bsrc\s*=\s*["'][^"']*mraid\.js["']/i.test(compiled.html);
  if (spec.requiresMraidScript) {
    checks.push({
      id: 'mraid_policy',
      label: 'mraid.js',
      tone: hasMraid ? 'ok' : 'fail',
      detail: hasMraid ? 'Injected in <head>' : 'Missing required mraid.js',
    });
  } else if (spec.forbidsMraidScript) {
    checks.push({
      id: 'mraid_policy',
      label: 'mraid.js',
      tone: hasMraid ? 'fail' : 'ok',
      detail: hasMraid ? `Forbidden mraid.js present for ${spec.name}` : 'Not included (compliant)',
    });
  }

  const forbiddenApis = scanForbiddenPlayableApis(compiled.html);
  checks.push({
    id: 'forbidden_apis',
    label: 'Playable-ad API compliance',
    tone: forbiddenApis.length === 0 ? 'ok' : 'fail',
    detail: forbiddenApis.length === 0 ? 'No storage, cookie, reload, or window.open calls' : `Forbidden APIs detected: ${forbiddenApis.join(', ')}`,
  });

  if (spec.forbidsXhr) {
    const hasXhr = /\bXMLHttpRequest\b/.test(compiled.html);
    checks.push({
      id: 'no_xhr',
      label: 'XMLHttpRequest ban',
      tone: hasXhr ? 'fail' : 'ok',
      detail: hasXhr ? 'XMLHttpRequest detected (forbidden by Moloco)' : 'Not used',
    });
  }

  if (spec.requiresAsciiPaths && zipEntries) {
    const nonAscii = zipEntries.map(e => e.name).filter(name => !isPureAscii(name));
    checks.push({
      id: 'ascii_filenames',
      label: 'Pure-ASCII filenames',
      tone: nonAscii.length === 0 ? 'ok' : 'fail',
      detail: nonAscii.length === 0 ? 'All zip entry paths are pure ASCII' : `Non-ASCII paths: ${nonAscii.join(', ')}`,
    });
  }

  if (spec.requiresConfigJson && zipEntries) {
    const hasCfg = zipEntries.some(e => e.name === 'config.json');
    checks.push({
      id: 'config_json',
      label: 'config.json',
      tone: hasCfg ? 'ok' : 'fail',
      detail: hasCfg ? 'Included in zip with orientation & languages' : 'Missing config.json',
    });
  }

  if (spec.checksMintegralHooks) {
    const missingHooks = ['gameReady', 'gameEnd', 'gameRetry'].filter(h => !compiled.html.includes(h));
    checks.push({
      id: 'mintegral_hooks',
      label: 'Mintegral lifecycle hooks',
      tone: missingHooks.length === 0 ? 'ok' : 'warn',
      detail: missingHooks.length === 0 ? 'gameReady, gameEnd, and gameRetry detected' : `Missing hooks: ${missingHooks.join(', ')}`,
    });
  }

  if (spec.extraNotice) {
    checks.push({ id: 'channel_notice', label: 'Channel upload note', tone: 'warn', detail: spec.extraNotice });
  }

  return {
    fileName: `${slug}-${spec.id}.${ext}`,
    mimeType: ext === 'zip' ? 'application/zip' : 'text/html; charset=utf-8',
    data,
    bytes: data.length,
    limitBytes,
    format: 'playable',
    network: spec.id,
    splitZip,
    passed: checks.every(c => c.tone !== 'fail'),
    checks,
  };
}
