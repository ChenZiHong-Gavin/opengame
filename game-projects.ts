/** Shared local Game Studio service. HTTP and MCP operate on the same projects. */
import { syncPrismGameTemplates } from './shared/prism-game-templates.ts';
import { randomUUID, createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { mkdir, readdir, readFile, writeFile, rename, rm, lstat, realpath, copyFile, access, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import vm from 'node:vm';
// Vendored so packaged builds, which ship without node_modules, can still parse game logic.
import { parse as parseModule } from './shared/vendor/acorn.mjs';
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { mkdtemp } from 'node:fs/promises';
import { browserExecutable, browserAutomation, requireLinuxChromiumSandbox } from './browser.ts';
import type { Page, Browser, ElementHandle, KeyInput } from 'puppeteer-core';
import { assetHttp } from './gateway/asset-http.ts';
import { gameCommunityHttp, isCommunityFeedUnavailable, loadCommunityFeed } from './gateway/game-community.ts';
import { buildMediaSettingsHandoff } from './gateway/media-use.ts';
import { buildPublishBundle } from './gateway/web-publish-bundle.ts';
import type { GamePublishBundleMode } from './gateway/game-publish-bundler.ts';
import { getGameMechanic, verifyGameMechanic } from './gateway/game-mechanics.ts';
import type { MechanicVerifyInput } from './shared/game-mechanic-contract.ts';
import { loadGameRemixPreload } from './gateway/game-remix-preload.ts';
import { buildChannelExportPackage, GAME_CHANNEL_EXPORT_FORMATS, type ChannelExportOptions, type ChannelExportPackage, type GameChannelExportFormat } from './gateway/playable-exporter.ts';
import { readCachedWebPublishShareStats } from './gateway/web-publish.ts';
import { WorkspaceStore } from './workspace.ts';
import { ensureRuntime, execute, pluginRoot, HYPERFRAMES_VERSION } from './hyperframes.ts';
import { verificationBinaries } from './scripts/verify-export.ts';
import type { Duplex } from 'node:stream';
import { injectAudioGuardHtml, injectGameAudioBridgeHtml, injectPreviewBridgeHtml, injectViewportGuardHtml, isValidPreviewBridgeToken } from './shared/preview-bridge.ts';
import { lintGameAds } from './shared/game-sdk/lint.ts';
import {
  inspectOpenPaaSPortGraph,
  isModuleScriptForPath,
  OPENPAAS_ADS_CONFIG_FILE,
  OPENPAAS_BRIDGE_SCRIPT_FILE,
  OPENPAAS_IGNORED_ENTRY_RE,
  OPENPAAS_PORT_PREFIX_RE,
  openPaaSAdUnitsValidationError,
  PLAYGAMA_MAX_ARCHIVE_MB,
  resolvePortRequire,
} from './shared/game-sdk/index.ts';
import { injectGameAdsMockHtml } from './shared/game-sdk/preview-mock-script.ts';
import { normalizeGameAdsManifest, readGameAdsManifest } from './shared/game-sdk/schema.ts';
import type { GameAdsManifest } from './packages/opengame-sdk/src/modules/ads/types.ts';
import { attachmentDisposition } from './shared/http-header.ts';
import { HostedGameTemplates, type HostedTemplateLoadStatus } from './shared/hosted-game-templates.ts';
import { lfsPointer } from './shared/repository-template-catalog.ts';
import { zip } from './scripts/zip.mjs';
import { auditOriginalRemake, renderAuditMarkdown } from './scripts/audit-original-remake.mjs';
import { escapeHtml } from './shared/scenario-content.ts';
import { compareGameCatalogOrder, formatGameBriefPrompt, gameAssetInstructions, gameGenreLabels, gameGenres, gameSelfTestInstructions, gameStyles, gameSettings, hasOriginalRemakeIntent, isListedGameTemplate, isReadyBuiltInTemplate, stripGameBriefPromptSuffixes, type GameBrief, type GameCard, type GameCatalog, type GameCatalogIssue, type GameComplianceAuditSummary, type GameCreated, type GameEditableKind, type GameGenre, type GameHandoff, type GameRemixAssetOverride, type GameRemixOptions, type GameRemixState, type GameRemixStateInput, type GameSetting, type GameStyle, type RoomServerMessage, type GameTrailer, type GameTrailerStatus } from './shared/game-contract.ts';
import { injectGameRemixStateHtml, normalizePersistedRemixState } from './shared/game-remix-inject.ts';
import { sanitizeExternalMcpOrigin, type ExternalMcpOrigin } from './shared/external-mcp-origin.ts';
import { isGameCatalogListId, normalizePlaytestActions, normalizePlaytestScripts, PLAYTEST_VALID_ACTION_EXAMPLE } from './shared/game-tools.ts';
import {
  formatPlaytestBurstFilename,
  formatPlaytestBurstLabel,
  formatPlaytestContactSheetFilename,
  formatPlaytestEndFilename,
  formatPlaytestLabeledFilename,
} from './shared/playtest-screenshots.ts';
import { isGameTuningFilePath } from './shared/game-tuning.ts';
import { GameTuningError, gameTuningStoreFor } from './gateway/game-tuning.ts';
import { lookupCommunityShowcaseDetail } from './shared/community-games.ts';
import { CommunityFeedQueryError, searchCommunityFeed, type CommunityFeedItem, type CommunityFeedQuery } from './shared/game-community-feed.ts';
import {
  emptyExternalPlayableCatalog,
  isAllowedExternalCoverUrl,
  parseExternalPlayableCatalog,
  type ExternalPlayableCatalog,
  type ExternalPlayableProvider,
} from './shared/external-playable-feed.ts';
import { resolveRemoteFeedUrl } from './shared/remote-feed.ts';
import {
  DEFAULT_EXTERNAL_PLAYABLE_FEED_URL,
  DEFAULT_MARKET_TRENDS_FEED_URL,
  DEFAULT_TREND_BOARD_FEED_URL,
  emptyProductTrendBoardCatalog,
  isValidMarketTrendsFeedPayload,
  parseProductTrendBoardCatalog,
  type ProductTrendBoardCatalog,
} from './shared/trend-board-feed.ts';

export { resolveRemoteFeedUrl };

const templatesRoot = fileURLToPath(new URL('./templates/games/', import.meta.url));
const kitsRoot = fileURLToPath(new URL('./templates/game-kits/', import.meta.url));
const externalPlayableFeedPath = fileURLToPath(new URL('./shared/external-playable-games.json', import.meta.url));
const bundledMarketTrendsPath = fileURLToPath(new URL('./studio/src/motion/game/game-market-trends.json', import.meta.url));
const REMOTE_FEED_TTL_MS = 5 * 60 * 1000;
const LOCAL_FEED_TTL_MS = 30 * 1000;
// A remote feed that just failed keeps the local fallback (or stale remote cache) in charge for a
// short window so requests never re-wait on the 5 s fetch timeout while the remote stays down.
const REMOTE_FEED_FAILURE_TTL_MS = 60 * 1000;
const REMOTE_FEED_MAX_BYTES = 1024 * 1024;
const EXTERNAL_COVER_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const EXTERNAL_COVER_FAILURE_TTL_MS = 60 * 1000;
const EXTERNAL_COVER_FETCH_TIMEOUT_MS = 3500;
const EXTERNAL_COVER_MAX_ENTRIES = 64;
const EXTERNAL_COVER_MAX_BYTES = 512 * 1024;
const EXTERNAL_COVER_ALLOWED_MIMES = new Set(['image/webp', 'image/avif', 'image/png', 'image/jpeg', 'image/gif']);
const externalCoverCache = new Map<string, { data: Buffer; contentType: string; expiresAt: number }>();
const externalCoverFailures = new Map<string, number>();
const externalCoverInflight = new Map<string, Promise<{ data: Buffer; contentType: string } | null>>();

async function readBoundedResponseBody(response: Response, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return total > 0 ? Buffer.concat(chunks, total) : null;
}

async function fetchExternalCoverByUrl(
  id: string,
  provider: ExternalPlayableProvider,
  coverUrl: string,
): Promise<{ data: Buffer; contentType: string } | null> {
  if (!isAllowedExternalCoverUrl(coverUrl, provider)) return null;
  const cacheKey = `${id}\0${coverUrl}`;
  const now = Date.now();
  const cached = externalCoverCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return { data: cached.data, contentType: cached.contentType };
  const failedUntil = externalCoverFailures.get(cacheKey);
  if (failedUntil && failedUntil > now) return null;
  const inflight = externalCoverInflight.get(cacheKey);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const response = await fetch(coverUrl, {
        headers: { Accept: 'image/webp,image/avif,image/png,image/jpeg,image/gif' },
        redirect: 'error',
        signal: AbortSignal.timeout(EXTERNAL_COVER_FETCH_TIMEOUT_MS),
      });
      if (!response.ok) return null;
      const contentType = (response.headers.get('content-type')?.split(';')[0]?.trim() || '').toLowerCase();
      if (!EXTERNAL_COVER_ALLOWED_MIMES.has(contentType)) {
        await response.body?.cancel().catch(() => {});
        return null;
      }
      const data = await readBoundedResponseBody(response, EXTERNAL_COVER_MAX_BYTES);
      if (!data) return null;
      externalCoverFailures.delete(cacheKey);
      externalCoverCache.delete(cacheKey);
      if (externalCoverCache.size >= EXTERNAL_COVER_MAX_ENTRIES) {
        const oldestKey = externalCoverCache.keys().next().value;
        if (oldestKey) externalCoverCache.delete(oldestKey);
      }
      externalCoverCache.set(cacheKey, { data, contentType, expiresAt: Date.now() + EXTERNAL_COVER_CACHE_TTL_MS });
      return { data, contentType };
    } catch {
      if (externalCoverFailures.size >= EXTERNAL_COVER_MAX_ENTRIES) {
        const oldestKey = externalCoverFailures.keys().next().value;
        if (oldestKey) externalCoverFailures.delete(oldestKey);
      }
      externalCoverFailures.set(cacheKey, Date.now() + EXTERNAL_COVER_FAILURE_TTL_MS);
      return null;
    } finally {
      externalCoverInflight.delete(cacheKey);
    }
  })();

  externalCoverInflight.set(cacheKey, task);
  return task;
}

/**
 * Load a single allowlisted external game cover by verified feed ID (zero SSRF / SVG XSS surface).
 */
export async function loadExternalPlayableCover(id: string): Promise<{ data: Buffer; contentType: string } | null> {
  const catalog = await loadExternalPlayableFeed();
  const entry = catalog.games.find(item => item.id === id);
  if (!entry || !isAllowedExternalCoverUrl(entry.coverUrl, entry.provider)) return null;
  return fetchExternalCoverByUrl(entry.id, entry.provider, entry.coverUrl);
}

function createCachedRemoteFeedLoader<T>(config: {
  envVar: string;
  defaultUrl: string;
  parse: (raw: unknown) => T | null;
  loadLocal?: () => Promise<T | null>;
  empty: () => T;
}): () => Promise<T> {
  let cachedRemote: { url: string; expiresAt: number; data: T } | null = null;
  let cachedFailure: { url: string; expiresAt: number } | null = null;
  let cachedLocal: { expiresAt: number; data: T } | null = null;
  let inflight: { key: string; promise: Promise<T> } | null = null;

  return async () => {
    const validRemoteUrl = resolveRemoteFeedUrl(config.envVar, config.defaultUrl);
    const now = Date.now();
    if (validRemoteUrl && cachedRemote && cachedRemote.url === validRemoteUrl && cachedRemote.expiresAt > now) {
      return cachedRemote.data;
    }
    const remoteCoolingDown = Boolean(
      validRemoteUrl
      && cachedFailure
      && cachedFailure.url === validRemoteUrl
      && cachedFailure.expiresAt > now,
    );
    if (!validRemoteUrl || remoteCoolingDown) {
      if (validRemoteUrl && remoteCoolingDown && cachedRemote && cachedRemote.url === validRemoteUrl) {
        return cachedRemote.data;
      }
      if (cachedLocal && cachedLocal.expiresAt > now) {
        return cachedLocal.data;
      }
    }
    const loadKey = validRemoteUrl && !remoteCoolingDown ? validRemoteUrl : '__local__';
    if (inflight && inflight.key === loadKey) {
      return inflight.promise;
    }

    const promise = (async () => {
      if (validRemoteUrl && !remoteCoolingDown) {
        try {
          const response = await fetch(validRemoteUrl, {
            headers: { Accept: 'application/json' },
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
          });
          if (response.ok) {
            const rawBody = await readBoundedResponseBody(response, REMOTE_FEED_MAX_BYTES);
            const parsed = rawBody ? config.parse(JSON.parse(rawBody.toString('utf8'))) : null;
            if (parsed !== null) {
              cachedRemote = { url: validRemoteUrl, expiresAt: Date.now() + REMOTE_FEED_TTL_MS, data: parsed };
              cachedFailure = null;
              return parsed;
            }
          } else {
            await response.body?.cancel().catch(() => {});
          }
        } catch {
          /* Fall back to stale remote cache or local snapshot when remote feed is unreachable. */
        }
        cachedFailure = { url: validRemoteUrl, expiresAt: Date.now() + REMOTE_FEED_FAILURE_TTL_MS };
        if (cachedRemote && cachedRemote.url === validRemoteUrl) {
          return cachedRemote.data;
        }
      }
      if (cachedLocal && cachedLocal.expiresAt > Date.now()) {
        return cachedLocal.data;
      }
      if (config.loadLocal) {
        try {
          const localData = await config.loadLocal();
          if (localData !== null) {
            cachedLocal = { expiresAt: Date.now() + LOCAL_FEED_TTL_MS, data: localData };
            return localData;
          }
        } catch {
          /* Fall through to empty payload if local snapshot cannot be read. */
        }
      }
      return config.empty();
    })().finally(() => {
      if (inflight?.promise === promise) inflight = null;
    });

    inflight = { key: loadKey, promise };
    return promise;
  };
}

/**
 * Load the standalone external playable H5 feed (never mixed into `templates.game` source archives).
 * Defaults to the hosted R2 feed outside automated tests, prefers `OPENGAME_EXTERNAL_FEED_URL`,
 * deduplicates concurrent loads, and falls back cleanly to `shared/external-playable-games.json`.
 */
export const loadExternalPlayableFeed: () => Promise<ExternalPlayableCatalog> = createCachedRemoteFeedLoader({
  envVar: 'OPENGAME_EXTERNAL_FEED_URL',
  defaultUrl: DEFAULT_EXTERNAL_PLAYABLE_FEED_URL,
  parse: parseExternalPlayableCatalog,
  loadLocal: async () => {
    const raw = await readFile(externalPlayableFeedPath, 'utf8');
    return parseExternalPlayableCatalog(JSON.parse(raw));
  },
  empty: emptyExternalPlayableCatalog,
});

/**
 * Load the desensitized regional market-trends snapshot (`game-market-trends.json`),
 * preferring `OPENGAME_MARKET_TRENDS_URL` / hosted R2 with local bundled fallback.
 */
export const loadMarketTrendsFeed: () => Promise<Record<string, unknown> | null> = createCachedRemoteFeedLoader({
  envVar: 'OPENGAME_MARKET_TRENDS_URL',
  defaultUrl: DEFAULT_MARKET_TRENDS_FEED_URL,
  parse: raw => (isValidMarketTrendsFeedPayload(raw) ? raw : null),
  loadLocal: async () => {
    const raw = await readFile(bundledMarketTrendsPath, 'utf8');
    const parsed = JSON.parse(raw);
    return isValidMarketTrendsFeedPayload(parsed) ? parsed : null;
  },
  empty: () => null,
});

/**
 * Load the curated global product trend board (`game-trend-board.json`) from hosted R2
 * or `OPENGAME_TREND_BOARD_URL`. Returns an empty catalog when offline or unavailable.
 */
export const loadTrendBoardFeed: () => Promise<ProductTrendBoardCatalog> = createCachedRemoteFeedLoader({
  envVar: 'OPENGAME_TREND_BOARD_URL',
  defaultUrl: DEFAULT_TREND_BOARD_FEED_URL,
  parse: parseProductTrendBoardCatalog,
  empty: emptyProductTrendBoardCatalog,
});
const LIMIT = 8 * 1024 * 1024;
const gameCdnHosts = ['cdnjs.cloudflare.com', 'cdn.jsdelivr.net', 'unpkg.com'];
const gameCdnOrigins = gameCdnHosts.map(host => `https://${host}`).join(' ');
const adStoreHosts = ['apps.apple.com', 'itunes.apple.com', 'play.google.com'];
const xmlNamespaces = new Set(['http://www.w3.org/1999/xhtml','http://www.w3.org/2000/svg','http://www.w3.org/1999/xlink','http://www.w3.org/1998/Math/MathML','http://www.w3.org/XML/1998/namespace','http://www.w3.org/2000/xmlns/']);
const textExtensions = /\.(html|htm|css|js|mjs|cjs|json|map|txt|md|svg|csv|yaml|yml|glsl|vert|frag)$/i;
const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm', '.wasm': 'application/wasm', '.htm': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.cjs': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.avif': 'image/avif', '.ttf': 'font/ttf', '.otf': 'font/otf', '.m4a': 'audio/mp4', '.map': 'application/json', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json' };
export class GameError extends Error {
  status: number;
  code?: string;
  applied?: boolean;
  constructor(message: string, status = 400, code?: string, applied?: boolean) {
    super(message);
    this.status = status;
    if (code) this.code = code;
    if (applied !== undefined) this.applied = applied;
  }
}

export const GAME_BROWSER_BASE_ARGS = [
  '--mute-audio',
  '--use-gl=swiftshader',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--no-first-run',
  '--no-default-browser-check',
] as const;

export type GameViewport = { width: number; height: number; deviceScaleFactor: number };

export const LANDSCAPE_GAME_VIEWPORT: Readonly<GameViewport> = Object.freeze({ width: 1280, height: 720, deviceScaleFactor: 1 });
export const PORTRAIT_GAME_VIEWPORT: Readonly<GameViewport> = Object.freeze({ width: 720, height: 1280, deviceScaleFactor: 1 });

/** Resolve headless browser/capture viewport for a game's orientation, honoring optional caller overrides. */
export function gameViewportFor(
  game?: Pick<GameCard, 'orientation'> | null,
  override?: Partial<GameViewport>,
): GameViewport {
  const base = game?.orientation === 'portrait' ? PORTRAIT_GAME_VIEWPORT : LANDSCAPE_GAME_VIEWPORT;
  if (!override) return { ...base };
  const width = override.width ?? base.width;
  const height = override.height ?? base.height;
  const deviceScaleFactor = override.deviceScaleFactor ?? base.deviceScaleFactor;
  if (!Number.isInteger(width) || width < 240 || width > 2560 || !Number.isInteger(height) || height < 240 || height > 2560) {
    throw new GameError('Viewport width and height must be integers between 240 and 2560', 400, 'GAME_SCRIPT_INVALID', false);
  }
  if (!Number.isFinite(deviceScaleFactor) || deviceScaleFactor < 1 || deviceScaleFactor > 3) {
    throw new GameError('Viewport deviceScaleFactor must be between 1 and 3', 400, 'GAME_SCRIPT_INVALID', false);
  }
  return { width, height, deviceScaleFactor };
}

export async function launchGameBrowser(
  puppeteer: { launch: (options: Record<string, unknown>) => Promise<Browser> },
  options: { executablePath: string; userDataDir: string; timeout?: number; defaultViewport?: GameViewport },
  platform: NodeJS.Platform = process.platform,
): Promise<Browser> {
  const baseArgs = platform === 'linux'
    ? [...GAME_BROWSER_BASE_ARGS, '--disable-dev-shm-usage']
    : [...GAME_BROWSER_BASE_ARGS];
  const launchOpts = {
    executablePath: options.executablePath,
    headless: true,
    pipe: true,
    userDataDir: options.userDataDir,
    timeout: options.timeout ?? 20000,
    defaultViewport: options.defaultViewport ? { ...options.defaultViewport } : { ...LANDSCAPE_GAME_VIEWPORT },
    args: baseArgs,
  };
  try {
    const browser = await puppeteer.launch(launchOpts);
    if (platform === 'linux') await requireLinuxChromiumSandbox(browser);
    return browser;
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const hint = platform === 'linux'
      ? ' Chromium requires a working Linux sandbox. Run as a non-root user on a runtime that allows unprivileged user namespaces. For Docker Compose, check that deploy/chromium-seccomp.json is applied.'
      : '';
    throw new GameError(`Headless game browser failed to launch: ${rawMessage}${hint}`, 500, 'GAME_BROWSER_LAUNCH_FAILED', false);
  }
}
function idPart(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(value)) throw new GameError('Invalid game or room id');
  return value;
}
export function cleanGamePath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 240 || /[\\\x00-\x1f]/.test(value) || value.split('/').some(p => !p || p.startsWith('.') || p.includes(':'))) throw new GameError('Unsafe game file path');
  return value;
}
async function jsonFile<T>(file: string, fallback?: T): Promise<T> {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT' && fallback !== undefined) return fallback; throw e; }
}
async function saveJson(file: string, data: unknown) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try { await writeFile(temp, JSON.stringify(data, null, 2)); await rename(temp, file); }
  finally { await rm(temp, { force: true }); }
}
// Every existing path component is checked, including the root. Never follow project symlinks.
async function safeFile(root: string, relative: string, writing = false) {
  const parts = cleanGamePath(relative).split('/');
  let current = root;
  for (const part of ['', ...parts]) {
    if (part) current = path.join(current, part);
    try { if ((await lstat(current)).isSymbolicLink()) throw new GameError('Symlinks are not game files'); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || !writing) throw e; }
  }
  const parent = await realpath(root);
  if ((await lstat(path.dirname(root))).isSymbolicLink() || parent !== path.join(await realpath(path.dirname(root)), path.basename(root))) throw new GameError('Symlink game root');
  return current;
}

async function gameEntryDependencies(html: string, dir: string, game: GameCard, runtimeRoot: string) {
  // Resolve the same installed DOM parser used by the Hyperframes source tools.
  const runtimeRequire = createRequire(path.join(runtimeRoot, 'package.json'));
  const parserRequire = createRequire(runtimeRequire.resolve('@hyperframes/parsers/package.json'));
  const { parseHTML } = parserRequire('linkedom') as typeof import('linkedom');
  const { document } = parseHTML(html);
  const playPath = `/games/${game.id}/play/`;
  const entry = new URL(`http://game.local/api${playPath}index.html`);
  const authoredBase = document.querySelector('base[href]')?.getAttribute('href');
  const base = (authoredBase && URL.parse(authoredBase, entry)) || entry;
  const errors = new Set<string>();
  const entryScripts: string[] = [];
  const inlineScripts: string[] = [];

  for (const element of document.querySelectorAll('script:not([src])')) {
    if (element.closest('template, noscript')) continue;
    const type = element.getAttribute('type')?.trim().toLowerCase();
    if (type && type !== 'module' && !/^(?:text|application)\/(?:x-)?(?:java|ecma)script(?:\s*;|$)/.test(type)) continue;
    if (element.textContent?.trim()) inlineScripts.push(element.textContent);
  }

  for (const element of document.querySelectorAll('script[src], link[href]')) {
    if (element.closest('template, noscript')) continue;
    const script = element.localName === 'script';
    if (!script && !element.getAttribute('rel')?.toLowerCase().split(/\s+/).includes('stylesheet')) continue;
    const type = element.getAttribute('type')?.trim().toLowerCase();
    if (script && type && type !== 'module' && !/^(?:text|application)\/(?:x-)?(?:java|ecma)script(?:\s*;|$)/.test(type)) continue;
    const kind = script ? 'script' : 'stylesheet';
    const reference = element.getAttribute(script ? 'src' : 'href')?.trim();
    const url = reference ? URL.parse(reference, base) : null;
    if (!url) {
      errors.add(`Invalid ${kind} reference: ${reference || '(empty)'}`);
      continue;
    }
    if (url.origin !== entry.origin) {
      if (game.playableAd || !script || url.protocol !== 'https:' || !gameCdnHosts.includes(url.hostname)) {
        errors.add(`External ${kind} is not allowed in ${game.playableAd ? 'a playable ad' : 'the game preview'}: ${reference}`);
      }
      continue;
    }
    const prefix = [`/api${playPath}`, `/motion-api${playPath}`].find(candidate => url.pathname.startsWith(candidate));
    if (!prefix) {
      errors.add(`The ${kind} must point to a file inside this game: ${reference}`);
      continue;
    }
    try {
      const relative = url.pathname.slice(prefix.length).split('/').map(decodeURIComponent).join('/');
      const file = await safeFile(dir, relative);
      if (!(await lstat(file)).isFile()) {
        errors.add(`Referenced ${kind} is not a file: ${reference}`);
      } else if (!mime[path.extname(file).toLowerCase()]?.startsWith(script ? 'text/javascript' : 'text/css')) {
        errors.add(`Referenced ${kind} has an unsupported file type: ${reference}`);
      } else if (script) {
        entryScripts.push(relative);
      }
    } catch (error) {
      const reason = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'not found' : 'not readable as a game file';
      errors.add(`Referenced ${kind} ${reason}: ${reference}`);
    }
  }
  return { errors: [...errors], entryScripts, inlineScripts };
}

function extractStaticModuleSpecifiers(source: string): { specifiers: string[]; syntaxError?: string } {
  let ast: any;
  try {
    ast = parseModule(source, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch (error) {
    try {
      ast = parseModule(source, { ecmaVersion: 'latest', sourceType: 'script' });
    } catch {
      return { specifiers: [], syntaxError: (error as Error).message };
    }
  }
  const specifiers: string[] = [];
  const walk = (node: any): void => {
    if (!node || typeof node !== 'object') return;
    if ((node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration')
      && typeof node.source?.value === 'string') {
      specifiers.push(node.source.value);
    } else if (node.type === 'ImportExpression' && node.source?.type === 'Literal' && typeof node.source.value === 'string') {
      specifiers.push(node.source.value);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  };
  walk(ast);
  return { specifiers };
}

const KNOWN_AD_TRACKER_DOMAINS = [
  'youlesp.com',
  'youletd.com',
  'doubleclick.net',
  'googlesyndication.com',
  'google-analytics.com',
  'googletagmanager.com',
  'googleadservices.com',
  'umeng.com',
  'cnzz.com',
  'hm.baidu.com',
  'talkingdata.com',
  'sensorsdata.cn',
  'appsflyer.com',
  'adjust.com',
  'pangle-global.com',
  'pangolin-sdk-toutiao.com',
] as const;

const INTERNAL_NON_NETWORK_SCHEMES = new Set([
  'chunks:',
  'cc:',
  'data:',
  'blob:',
  'about:',
  'javascript:',
  'mailto:',
]);

export function isKnownAdTrackerHost(host: string): boolean {
  const lower = host.toLowerCase();
  return KNOWN_AD_TRACKER_DOMAINS.some(domain => lower === domain || lower.endsWith(`.${domain}`));
}

function stripHtmlComments(source: string): string {
  return source.replace(/<!--[\s\S]*?-->/g, '');
}

function findDisallowedHostDiagnostics(
  relative: string,
  source: string,
  allowedHosts: string[],
  options: { stripComments?: boolean; onlyNetworkSchemes?: boolean } = {},
): { path: string; message: string; isTracker?: boolean; host?: string }[] {
  const diagnostics: { path: string; message: string; isTracker?: boolean; host?: string }[] = [];
  const seenHosts = new Set<string>();
  const text = options.stripComments
    ? (/\.html?$/i.test(relative) ? stripHtmlComments(source) : stripJsComments(source))
    : source;
  const pattern = options.onlyNetworkSchemes
    ? /(?:(?:https?|wss?):\/\/|(?<=["'`(=])\/\/)[^\s"'<>`\\)]+/gi
    : /(?:[a-z][a-z0-9+.-]*:\/\/|(?<=["'`(=])\/\/)[^\s"'<>`\\)]+/gi;
  for (const match of text.matchAll(pattern)) {
    // XML namespace URIs are identifiers, never requested: allow them only where markup declares one or code passes one
    // to a namespace-aware DOM call (bundled libraries such as Three.js create XHTML elements this way).
    if (xmlNamespaces.has(match[0])
      && (options.stripComments || /(?:\sxmlns(?::[a-z]+)?\s*=\s*["']|\b(?:create(?:Element|Attribute)NS|(?:get|set|has|remove)AttributeNS)\s*\(\s*["'])$/i.test(text.slice(0, match.index)))) continue;
    let parsed: URL;
    try {
      parsed = new URL(match[0].startsWith('//') ? 'https:' + match[0] : match[0]);
    } catch {
      continue;
    }
    if (INTERNAL_NON_NETWORK_SCHEMES.has(parsed.protocol.toLowerCase())) continue;
    const host = parsed.hostname.toLowerCase();
    if (!host) continue;
    if (options.onlyNetworkSchemes && match[0].startsWith('//') && !host.includes('.')) continue;
    if (allowedHosts.includes(host) || seenHosts.has(host)) continue;
    seenHosts.add(host);
    const isTracker = isKnownAdTrackerHost(host);
    diagnostics.push({
      path: relative,
      message: isTracker
        ? `External network host is not allowed (ad/tracker domain): ${host}`
        : `External network host is not allowed: ${host}`,
      ...(isTracker ? { isTracker: true } : {}),
      host,
    });
  }
  return diagnostics;
}

async function inspectLocalModuleGraph(
  dir: string,
  entryScripts: string[],
  inlineScripts: string[],
  allowedHosts: string[],
): Promise<{ diagnostics: { path: string; message: string }[]; importsLogic: boolean; visitedModules: string[]; moduleSources: Map<string, string>; importsThree: boolean }> {
  const diagnostics: { path: string; message: string }[] = [];
  const visited = new Set<string>();
  const moduleSources = new Map<string, string>();
  const queue: string[] = [];
  let importsLogic = false;
  let importsThree = false;

  const enqueueSpecifier = async (fromPath: string, specifier: string) => {
    const clean = specifier.replace(/[?#].*$/, '');
    if (/^(?:https?:)?\/\//i.test(clean)) {
      try {
        const host = new URL(clean.startsWith('//') ? 'https:' + clean : clean).hostname;
        if (!allowedHosts.includes(host)) diagnostics.push({ path: fromPath, message: `External network host is not allowed: ${host}` });
      } catch {
        diagnostics.push({ path: fromPath, message: `Invalid external module URL: ${specifier}` });
      }
      return;
    }
    if (!clean.startsWith('./') && !clean.startsWith('../')) return;
    const baseDir = fromPath === 'index.html' ? '' : path.posix.dirname(fromPath);
    const resolved = path.posix.normalize(baseDir && baseDir !== '.' ? `${baseDir}/${clean}` : clean);
    if (resolved === 'logic.js') importsLogic = true;
    if (/^vendor\/[^/]+\.m?js$/i.test(resolved)) importsThree = true;
    try {
      const target = await safeFile(dir, resolved);
      if (!(await lstat(target)).isFile()) {
        diagnostics.push({ path: fromPath, message: `Imported module is not a file: ${specifier}` });
        return;
      }
      if (/\.(?:m?js|cjs)$/i.test(resolved) && !resolved.startsWith('vendor/') && !visited.has(resolved)) {
        queue.push(resolved);
      }
    } catch (error) {
      if (resolved === 'logic.js') return; // logic.js missing is reported under path 'logic.js' below.
      const reason = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'not found' : 'not readable';
      diagnostics.push({ path: fromPath, message: `Imported module ${reason}: ${specifier}` });
    }
  };

  for (const script of inlineScripts) {
    const { specifiers } = extractStaticModuleSpecifiers(script);
    for (const specifier of specifiers) await enqueueSpecifier('index.html', specifier);
  }
  for (const entry of entryScripts) {
    if (entry === 'logic.js') importsLogic = true;
    if (!entry.startsWith('vendor/') && !visited.has(entry)) queue.push(entry);
  }

  while (queue.length > 0 && visited.size < 200) {
    const relative = queue.shift()!;
    if (visited.has(relative)) continue;
    visited.add(relative);
    let source: string;
    try {
      source = await readFile(await safeFile(dir, relative), 'utf8');
    } catch {
      continue;
    }
    moduleSources.set(relative, source);
    if (relative !== 'client.js') {
      diagnostics.push(...findDisallowedHostDiagnostics(relative, source, allowedHosts, { stripComments: true }).map(({ path: p, message }) => ({ path: p, message })));
    }
    const { specifiers, syntaxError } = extractStaticModuleSpecifiers(source);
    if (syntaxError) {
      diagnostics.push({ path: relative, message: `JavaScript syntax error: ${syntaxError}` });
      continue;
    }
    for (const specifier of specifiers) await enqueueSpecifier(relative, specifier);
  }
  return { diagnostics, importsLogic, visitedModules: [...visited], moduleSources, importsThree };
}

function stripJsComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

/** Static audit for cloud-publish (`web_publish`) asset-loading portability hazards. */
export function inspectPublishPortability(
  moduleSources: Map<string, string>,
  indexHtml: string,
): { diagnostics: { path: string; message: string }[]; warnings: string[] } {
  const diagnostics: { path: string; message: string }[] = [];
  const warnings: string[] = [];
  const dynamicAssetConcat = /\/(?:motion-api|api)\/assets\/(?:['"`]\s*\+|\$\{)/;
  const rootPrefixGate = /\.(?:startsWith)\(\s*['"`]\/(?:motion-api)?['"`]\s*\)|\[\s*0\s*\]\s*===?\s*['"`]\/['"`]|\.charAt\(\s*0\s*\)\s*===?\s*['"`]\/['"`]/;
  const formSubmitHandler = /addEventListener\(\s*['"`]submit['"`]|\bonsubmit\s*=/i;
  const dialogFormAttr = /\bmethod\s*=\s*(?:["']dialog["']|dialog(?=\s|\/|>|$))/i;
  const nonDialogFormOpen = /<form\b(?![^>]*\bmethod\s*=\s*(?:["']dialog["']|dialog(?=\s|\/|>|$)))/i;
  const dialogFormOpen = /<form\b[^>]*\bmethod\s*=\s*(?:["']dialog["']|dialog(?=\s|\/|>|$))/i;
  const dynamicFormCreate = /createElement\(\s*['"`]form['"`]\s*\)/i;
  const hasNonDialogFormSubmit = (markup: string): boolean => {
    const formBlock = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
    for (const match of markup.matchAll(formBlock)) {
      const attrs = match[1] ?? '';
      if (dialogFormAttr.test(attrs)) continue;
      const body = match[2] ?? '';
      if (/<input\b[^>]*\btype\s*=\s*(?:["']submit["']|submit(?=\s|\/|>|$))/i.test(body)) return true;
      if (/<button\b(?![^>]*\btype\s*=\s*(?:["'](?:button|reset)["']|(?:button|reset)(?=\s|\/|>|$)))/i.test(body)) return true;
    }
    return false;
  };
  const hasNonDialogInlineSubmit = (markup: string): boolean => {
    for (const match of markup.matchAll(/<form\b([^>]*)>/gi)) {
      const attrs = match[1] ?? '';
      if (!dialogFormAttr.test(attrs) && /\bonsubmit\s*=/i.test(attrs)) return true;
    }
    return false;
  };
  const isHiddenOpeningTag = (attrs: string): boolean => {
    if (/\bstyle\s*=\s*(?:"[^"]*\bdisplay\s*:\s*none\b[^"]*"|'[^']*\bdisplay\s*:\s*none\b[^']*')/i.test(attrs)) return true;
    const withoutValues = attrs.replace(/=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/g, '');
    return /(?:^|\s)hidden(?=\s|$|\/)/i.test(withoutValues);
  };

  if (hasNonDialogFormSubmit(indexHtml) || hasNonDialogInlineSubmit(indexHtml)) {
    diagnostics.push({
      path: 'index.html',
      message: 'HTML <form> submit buttons/handlers are silently blocked inside cloud share iframes that omit sandbox allow-forms; use <button type="button"> with a click listener instead.',
    });
  }

  // Detect <img> elements with standalone hidden / style="display:none" or nested inside such containers in index.html
  const VOID_HTML_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const hiddenImgIds = new Set<string>();
  const htmlMarkup = indexHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const tagStack: { tag: string; hidden: boolean }[] = [];
  let hiddenDepth = 0;
  for (const match of htmlMarkup.matchAll(/<(\/?)([a-z0-9-]+)\b([^>]*)>/gi)) {
    const closing = match[1] === '/';
    const tag = match[2].toLowerCase();
    const attrs = match[3] ?? '';
    if (closing) {
      let idx = -1;
      for (let i = tagStack.length - 1; i >= 0; i--) {
        if (tagStack[i].tag === tag) { idx = i; break; }
      }
      if (idx >= 0) {
        for (let i = tagStack.length - 1; i >= idx; i--) {
          if (tagStack.pop()!.hidden) hiddenDepth--;
        }
      }
      continue;
    }
    const tagHidden = isHiddenOpeningTag(attrs);
    if (tag === 'img') {
      if (hiddenDepth > 0 || tagHidden) {
        const idMatch = attrs.match(/\bid\s*=\s*(?:["']([a-zA-Z0-9_-]+)["']|([a-zA-Z0-9_-]+)(?=\s|\/|>|$))/i);
        const id = idMatch?.[1] || idMatch?.[2];
        if (id) hiddenImgIds.add(id);
      }
      continue;
    }
    if (!/\/\s*$/.test(attrs) && !VOID_HTML_TAGS.has(tag)) {
      tagStack.push({ tag, hidden: tagHidden });
      if (tagHidden) hiddenDepth++;
    }
  }

  let allCode = '';
  const strippedSources = new Map<string, string>();
  for (const [relative, raw] of moduleSources.entries()) {
    if (relative === 'logic.js' || relative.startsWith('vendor/')) continue;
    const code = stripJsComments(raw);
    strippedSources.set(relative, code);
    allCode += `\n${code}`;
  }
  const hasAnyDialogForm = dialogFormOpen.test(indexHtml) || dialogFormOpen.test(allCode);
  const hasAnyNonDialogForm = nonDialogFormOpen.test(indexHtml) || nonDialogFormOpen.test(allCode) || dynamicFormCreate.test(allCode);
  const onlyDialogForms = hasAnyDialogForm && !hasAnyNonDialogForm;

  for (const [relative, code] of strippedSources.entries()) {
    if (dynamicAssetConcat.test(code)) {
      diagnostics.push({
        path: relative,
        message: 'Dynamic concatenation of /motion-api/assets/ URLs breaks cloud web_publish rewriting; embed each /motion-api/assets/<assetId>/versions/<versionId>/media URL as one whole literal string.',
      });
    }
    if (hasNonDialogFormSubmit(code) || hasNonDialogInlineSubmit(code) || (!onlyDialogForms && formSubmitHandler.test(code))) {
      diagnostics.push({
        path: relative,
        message: 'Form submit events (<form> / addEventListener("submit")) are silently blocked inside cloud share iframes without sandbox allow-forms; wire <button type="button"> click listeners instead.',
      });
    }
    if (rootPrefixGate.test(code) && /\/motion-api\/assets\/|\bASSETS\b|\bassets\b|new\s+(?:Image|Audio)\b|\.src\s*=/.test(code)) {
      warnings.push(
        `Cloud-publish portability warning in ${relative}: guarding asset URLs with startsWith('/') or [0] === '/' breaks after web_publish rewrites /motion-api/assets/... to relative ./_shared-assets/... paths; check non-empty strings with if (url) instead.`,
      );
    }
  }

  if (hiddenImgIds.size > 0 && /\bdrawImage\s*\(/.test(allCode)) {
    for (const id of hiddenImgIds) {
      const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const refPattern = new RegExp(`(?:getElementById|querySelector|\\$)\\s*\\(\\s*['"\`]#?${escaped}['"\`]\\s*\\)`);
      if (refPattern.test(allCode)) {
        warnings.push(
          `Cloud-publish portability warning: canvas drawing references hidden DOM <img id="${id}"> inside a hidden/display:none container, which can defer decoding or stall iframe load on cloud share pages; load canvas sprites via offscreen new Image() instead.`,
        );
      }
    }
  }

  return { diagnostics, warnings };
}

/** Advisory static audit for high-frequency 3D humanoid kinematics anti-patterns. */
export function inspect3dKinematicsWarnings(
  moduleSources: Map<string, string>,
  options: { hasFixedLogicTick: boolean },
): string[] {
  const warnings: string[] = [];
  const allNonVendorCode = [...moduleSources.entries()]
    .filter(([rel]) => rel !== 'logic.js' && !rel.startsWith('vendor/'))
    .map(([, raw]) => stripJsComments(raw))
    .join('\n');
  const usesAnyClipPlayback = /\.(?:playClip|playOnce|addClips|retargetClipsFrom)\s*\(|\bAnimationMixer\b/.test(allNonVendorCode);

  for (const [relative, raw] of moduleSources.entries()) {
    if (relative === 'logic.js' || relative.startsWith('vendor/')) continue;
    const code = stripJsComments(raw);
    const usesSharedRig = /HumanoidRigController|createHumanoidRig/.test(code);
    if (usesSharedRig) {
      const drivesManualArmIk = /\b(?:rightHand|leftHand)\s*:/.test(code);
      if (drivesManualArmIk && !usesAnyClipPlayback) {
        warnings.push(
          `3D motion advisory in ${relative}: HumanoidRigController drives manual arm IK without any skeletal clip playback (playClip/playOnce/retargetClipsFrom). Attach native Mixamo clips via 3d-asset (rig_retarget or 1-step retarget on an existing rigTaskId with multi-clip rigPreset "mixamo-combat"/"mixamo-locomotion") or rig.retargetClipsFrom(...) for full-body locomotion, attacks, hit reactions, and defeat poses.`,
        );
      }
      continue;
    }

    const touchesBones = /\bisBone\b|mixamorig|\bsk\s*\[|\bbones\s*\[/.test(code);
    const copiesRestQuat = /\.quaternion\.copy\s*\(/.test(code);
    const hasSmoothing = /\.slerp\s*\(|\bAnimationMixer\b/.test(code);
    if (touchesBones && copiesRestQuat && !hasSmoothing) {
      warnings.push(
        `3D kinematics risk in ${relative}: bone quaternions are reset via .quaternion.copy() without Quaternion.slerp, AnimationMixer, or vendor/HumanoidRigController.js — state switches will snap in 1 frame. Use vendor/HumanoidRigController.js or slerp persistent per-bone quaternions.`,
      );
    }

    const usesFrameDeltaGait =
      options.hasFixedLogicTick
      && /Math\.hypot\s*\([^)]*-[^)]*,[^)]*-[^)]*\)/.test(code)
      && /\b(?:walking|moving|isWalking|isMoving)\s*=\s*[a-zA-Z_$][\w$]*\s*>/.test(code)
      && !/Math\.exp\s*\(|smoothWalk|walkBlend/.test(code);
    if (usesFrameDeltaGait) {
      warnings.push(
        `3D kinematics risk in ${relative}: walking/gait state is derived from raw render-frame displacement against a fixed-tick simulation without exponential smoothing — non-tick frames on 60/120 Hz displays drop delta to 0 and cause 30 Hz leg flicker. Use vendor/HumanoidRigController.js (syncTransform) or low-pass filter continuous velocity.`,
      );
    }

    const diyHumanoidSkinning =
      /(?:GLTFLoader|loadModel)/.test(code)
      && /setAttribute\s*\(\s*['"]skin(?:Index|Weight)['"]/.test(code)
      && /mixamorig|RightArm|LeftArm|RightUpLeg|LeftUpLeg|Spine/.test(code);
    if (diyHumanoidSkinning) {
      warnings.push(
        `3D rigging risk in ${relative}: manual runtime skinIndex/skinWeight synthesis detected on humanoid geometry. Use real Mixamo auto-rigging (3d-asset operation="rig_retarget") and vendor/HumanoidRigController.js instead of DIY bounding-box skinning.`,
      );
    }
  }
  return warnings;
}
async function inventory(root: string, prefix = ''): Promise<{ path: string; bytes: number }[]> {
  const result: { path: string; bytes: number }[] = [];
  for (const entry of await readdir(path.join(root, prefix), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || (!prefix && ['game.json','trailer'].includes(entry.name.toLowerCase()))) continue;
    const relative = prefix + entry.name;
    const file = await safeFile(root, relative);
    if (entry.isDirectory()) result.push(...await inventory(root, relative + '/'));
    else if (entry.isFile()) result.push({ path: relative, bytes: (await lstat(file)).size });
    if (result.length > 5000) throw new GameError('Too many game files');
  }
  return result.sort((a, b) => a.path.localeCompare(b.path));
}

/** Detect whether a game file tree is directly editable source or a pre-compiled engine bundle (e.g. Cocos Creator). */
export function detectGameEditableKind(
  files: ReadonlyArray<{ path: string }>,
  options: { indexHtml?: string | null } = {},
): GameEditableKind {
  let hasCocosJsDir = false;
  let hasCocos2dBundle = false;
  let hasCocosMainSplit = false;
  let hasApplicationJs = false;
  let hasSystemBundle = false;
  let hasCocosSettings = false;
  let hasAssetsMainIndex = false;
  let hasChunksBundle = false;

  for (const file of files) {
    const p = file.path.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    if (!p) continue;
    if (/(?:^|\/)cocos-js\//.test(p) || p === 'cocos-js') hasCocosJsDir = true;
    if (/(?:^|\/)cocos2d-js(?:-min)?(?:[.-][^/]*)?\.js$/.test(p)) hasCocos2dBundle = true;
    if (/^assets\/(?:main|internal|resources)\/index\.part\d+(?:\.[^/]*)?\.js$/.test(p)) hasCocosMainSplit = true;
    if (p === 'application.js') hasApplicationJs = true;
    if (/(?:^|\/)system\.bundle(?:\.[^/]*)?\.js$/.test(p)) hasSystemBundle = true;
    if (/^src\/settings(?:\.[^/]*)?\.(?:json|js)$/.test(p)) hasCocosSettings = true;
    if (/^assets\/main\/index(?:\.[a-f0-9]+)?\.js$/.test(p)) hasAssetsMainIndex = true;
    if (/^src\/chunks\/bundle(?:\.[^/]*)?\.js$/.test(p)) hasChunksBundle = true;
  }

  if (
    hasCocosJsDir
    || hasCocos2dBundle
    || hasCocosMainSplit
    || (hasApplicationJs && (hasSystemBundle || hasCocosSettings || hasAssetsMainIndex || hasChunksBundle))
    || (hasSystemBundle && (hasCocosSettings || hasAssetsMainIndex || hasChunksBundle))
    || (hasAssetsMainIndex && hasCocosSettings)
  ) {
    return 'compiled-bundle';
  }

  const html = options.indexHtml;
  if (
    typeof html === 'string'
    && /id\s*=\s*["']GameCanvas["']/i.test(html)
    && /(?:cocos-js|system\.bundle\.js|cocos2d-js|application\.js)/i.test(html)
  ) {
    return 'compiled-bundle';
  }

  return 'source';
}

/** Fast shallow directory probe for `editableKind` without walking 900+ bundle files during catalog listing. */
async function detectGameEditableKindFromDir(dir: string): Promise<GameEditableKind | null> {
  let topEntries: import('node:fs').Dirent[];
  try {
    topEntries = await readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const shallowPaths: { path: string }[] = [];
  let hasPlayableEntry = false;
  let hasSrcDir = false;
  let hasAssetsDir = false;
  let hasIndexHtml = false;
  for (const entry of topEntries) {
    if (entry.name.startsWith('.')) continue;
    const lower = entry.name.toLowerCase();
    if (lower === 'game.json' || lower === 'trailer' || /^cover\.(?:webp|png|jpe?g|avif|gif|svg)$/i.test(lower)) continue;
    hasPlayableEntry = true;
    if (entry.isDirectory()) {
      if (lower === 'cocos-js') return 'compiled-bundle';
      if (lower === 'src') hasSrcDir = true;
      if (lower === 'assets') hasAssetsDir = true;
    } else if (entry.isFile()) {
      shallowPaths.push({ path: entry.name });
      if (lower === 'index.html') hasIndexHtml = true;
    }
  }
  if (!hasPlayableEntry) return null;
  if (detectGameEditableKind(shallowPaths) === 'compiled-bundle') return 'compiled-bundle';
  if (hasSrcDir) {
    const srcEntries = await readdir(path.join(dir, 'src'), { withFileTypes: true }).catch(() => []);
    for (const entry of srcEntries) {
      if (entry.name.startsWith('.')) continue;
      const lower = entry.name.toLowerCase();
      if (entry.isDirectory() && lower === 'chunks') {
        const chunkEntries = await readdir(path.join(dir, 'src', 'chunks'), { withFileTypes: true }).catch(() => []);
        for (const chunk of chunkEntries) {
          if (chunk.isFile()) shallowPaths.push({ path: `src/chunks/${chunk.name}` });
        }
      } else if (entry.isFile()) {
        shallowPaths.push({ path: `src/${entry.name}` });
      }
    }
  }
  if (hasAssetsDir) {
    for (const sub of ['main', 'internal', 'resources']) {
      const subEntries = await readdir(path.join(dir, 'assets', sub), { withFileTypes: true }).catch(() => []);
      for (const entry of subEntries) {
        if (entry.isFile()) shallowPaths.push({ path: `assets/${sub}/${entry.name}` });
      }
    }
  }
  if (detectGameEditableKind(shallowPaths) === 'compiled-bundle') return 'compiled-bundle';
  if (hasIndexHtml) {
    const htmlHead = await readFile(path.join(dir, 'index.html'), 'utf8').then(s => s.slice(0, 16384), () => null);
    if (htmlHead && detectGameEditableKind(shallowPaths, { indexHtml: htmlHead }) === 'compiled-bundle') {
      return 'compiled-bundle';
    }
  }
  return 'source';
}

export type GameFileInventoryEntry = {
  path: string;
  bytes: number;
  fileCount?: number;
  summary?: true;
};

export const GAME_FILES_FOLD_THRESHOLD = 50;

function formatCompactBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/**
 * Fold large game file inventories (>50 files, such as 900+ file Cocos bundles) into top-level files plus
 * compact directory rollups (e.g. `assets/main/* (612 files, 14.2 MB)`) so tool responses stay concise.
 */
export function foldGameFileInventory(
  files: ReadonlyArray<{ path: string; bytes: number }>,
  maxUnfolded = GAME_FILES_FOLD_THRESHOLD,
): { files: GameFileInventoryEntry[]; totalFiles: number; truncated: boolean } {
  if (files.length <= maxUnfolded) {
    return {
      files: files.map(file => ({ path: file.path, bytes: file.bytes })),
      totalFiles: files.length,
      truncated: false,
    };
  }
  const topLevel: GameFileInventoryEntry[] = [];
  const nested: Array<{ path: string; bytes: number }> = [];
  for (const file of files) {
    if (!file.path.includes('/')) topLevel.push({ path: file.path, bytes: file.bytes });
    else nested.push(file);
  }
  const rollupByDepth = (depth: 1 | 2): GameFileInventoryEntry[] => {
    const groups = new Map<string, { count: number; bytes: number }>();
    for (const file of nested) {
      const segments = file.path.split('/');
      const dirDepth = Math.min(depth, segments.length - 1);
      const prefix = segments.slice(0, dirDepth).join('/');
      const bucket = groups.get(prefix) ?? { count: 0, bytes: 0 };
      bucket.count += 1;
      bucket.bytes += file.bytes;
      groups.set(prefix, bucket);
    }
    return [...groups.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([prefix, info]) => ({
        path: `${prefix}/* (${info.count} ${info.count === 1 ? 'file' : 'files'}, ${formatCompactBytes(info.bytes)})`,
        bytes: info.bytes,
        fileCount: info.count,
        summary: true as const,
      }));
  };
  let rollups = rollupByDepth(2);
  if (rollups.length > 30) rollups = rollupByDepth(1);
  if (rollups.length > 30) {
    const sortedByCount = [...rollups].sort((a, b) => (b.fileCount ?? 0) - (a.fileCount ?? 0));
    const kept = sortedByCount.slice(0, 29).sort((a, b) => a.path.localeCompare(b.path));
    const rest = sortedByCount.slice(29);
    const restCount = rest.reduce((sum, item) => sum + (item.fileCount ?? 0), 0);
    const restBytes = rest.reduce((sum, item) => sum + item.bytes, 0);
    rollups = [
      ...kept,
      {
        path: `(other directories)/* (${restCount} files, ${formatCompactBytes(restBytes)})`,
        bytes: restBytes,
        fileCount: restCount,
        summary: true as const,
      },
    ];
  }
  const keptTop = topLevel.length <= 25
    ? topLevel
    : [
        ...topLevel.slice(0, 24),
        {
          path: `(other top-level files) (${topLevel.length - 24} files, ${formatCompactBytes(topLevel.slice(24).reduce((s, f) => s + f.bytes, 0))})`,
          bytes: topLevel.slice(24).reduce((s, f) => s + f.bytes, 0),
          fileCount: topLevel.length - 24,
          summary: true as const,
        },
      ];
  return {
    files: [...keptTop, ...rollups],
    totalFiles: files.length,
    truncated: true,
  };
}
const NEGATED_3D_PROMPT_RE = /(?:(?:非|不要|不用|别用|别做|不做|无需)\s*(?:用|使用|做|采用)?\s*(?:(?:3d|three\.?js|webgl)(?![A-Za-z0-9])|三维)|(?<![A-Za-z0-9])(?:(?:not|no|without|avoid|skip|don['’]t\s+use|do\s+not\s+use)\s+|non-?\s*)(?:3d|three\.?js|webgl)(?![A-Za-z0-9]))/i;
const POSITIVE_3D_PROMPT_RE = /(?<![A-Za-z0-9])(?:3d|three\.?js|webgl)(?![A-Za-z0-9])|三维/i;

function inferStyleFromPrompt(prompt: string): GameStyle | null {
  if (NEGATED_3D_PROMPT_RE.test(prompt)) return null;
  return POSITIVE_3D_PROMPT_RE.test(prompt) ? '3d' : null;
}
function briefInput(raw: any): GameBrief {
  if (!raw || typeof raw.prompt !== 'string' || !raw.prompt.trim() || raw.prompt.length > 20000) throw new GameError('prompt is required and must be at most 20000 characters');
  if (typeof raw.multiplayer !== 'boolean') throw new GameError('Invalid multiplayer value');
  for (const [key, choices] of [['genre', gameGenres], ['style', gameStyles], ['setting', gameSettings]] as const) {
    if (raw[key] != null && !(choices as readonly string[]).includes(raw[key])) throw new GameError(`Invalid ${key}`);
  }
  if (raw.orientation != null && raw.orientation !== 'landscape' && raw.orientation !== 'portrait') throw new GameError('Invalid orientation');
  if (raw.playableAd != null && typeof raw.playableAd !== 'boolean') throw new GameError('Invalid playableAd');
  // A playable ad is a single-player portrait build; the flag is ignored for landscape or multiplayer briefs.
  const playableAd = raw.playableAd === true && raw.orientation === 'portrait' && !raw.multiplayer;
  const prompt = raw.prompt.trim();
  const style: GameStyle | null = raw.style ?? inferStyleFromPrompt(prompt);
  return { playableAd, prompt, multiplayer: raw.multiplayer, genre: raw.genre ?? null, style, setting: raw.setting ?? null, orientation: raw.orientation ?? 'landscape' };
}
const REMIX_ASSETS_DIR = 'remix-assets';
const MAX_REMIX_IMAGE_BYTES = 4 * 1024 * 1024;
const REMIX_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i;
const REMIX_SAFE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const REMIX_SAFE_KEY = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const REMIX_SAFE_REL = /^[A-Za-z0-9][A-Za-z0-9_./-]*$/;

function parseRemixParamsInput(raw: unknown): Record<string, number> | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new GameError('Invalid params');
  const out: Record<string, number> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 64) break;
    if (!REMIX_SAFE_KEY.test(key)) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new GameError(`Invalid param "${key}"`);
    out[key] = value;
    count += 1;
  }
  return out;
}

function parseRemixAssetsInput(raw: unknown): Record<string, GameRemixAssetOverride> | undefined {
  if (raw == null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new GameError('Invalid assets');
  const out: Record<string, GameRemixAssetOverride> = {};
  let count = 0;
  for (const [name, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 32) break;
    if (!REMIX_SAFE_KEY.test(name)) continue;
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      out[name] = { src: trimmed };
      count += 1;
    } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      if (typeof obj.src !== 'string' || !obj.src.trim()) continue;
      const fit = obj.fit === 'cover' || obj.fit === 'contain' ? obj.fit : undefined;
      out[name] = fit ? { src: obj.src.trim(), fit } : { src: obj.src.trim() };
      count += 1;
    } else {
      throw new GameError(`Invalid asset "${name}"`);
    }
  }
  return out;
}

function remixStateInput(raw: unknown): GameRemixStateInput {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new GameError('Invalid remix state');
  }
  const obj = raw as Record<string, unknown>;
  let skinId: string | undefined;
  if (obj.skinId != null) {
    if (typeof obj.skinId !== 'string' || !REMIX_SAFE_ID.test(obj.skinId.trim())) {
      throw new GameError('Invalid skinId');
    }
    skinId = obj.skinId.trim();
  }
  const params = parseRemixParamsInput(obj.params);
  let hero: string | null | undefined;
  if (obj.hero === null) hero = null;
  else if (obj.hero !== undefined) {
    if (typeof obj.hero !== 'string') throw new GameError('Invalid hero');
    hero = obj.hero.trim() || null;
  }
  let heroAsset: string | null | undefined;
  if (obj.heroAsset === null) heroAsset = null;
  else if (obj.heroAsset !== undefined) {
    if (typeof obj.heroAsset !== 'string' || (obj.heroAsset.trim() && !REMIX_SAFE_KEY.test(obj.heroAsset.trim()))) {
      throw new GameError('Invalid heroAsset');
    }
    heroAsset = obj.heroAsset.trim() || null;
  }
  const assets = obj.assets === null ? null : parseRemixAssetsInput(obj.assets);
  if (obj.agentHero != null && typeof obj.agentHero !== 'boolean') {
    throw new GameError('Invalid agentHero');
  }
  return {
    ...(skinId !== undefined ? { skinId } : {}),
    ...(params !== undefined ? { params } : {}),
    ...(hero !== undefined ? { hero } : {}),
    ...(heroAsset !== undefined ? { heroAsset } : {}),
    ...(assets !== undefined ? { assets } : {}),
    ...(obj.agentHero === true ? { agentHero: true } : {}),
  };
}

async function materializeRemixAsset(
  targetDir: string,
  rawSrc: string,
  prefix: string,
  keptFiles: Set<string>,
): Promise<string | undefined> {
  const trimmed = rawSrc.trim();
  if (!trimmed) return undefined;
  const dataMatch = REMIX_DATA_URL_RE.exec(trimmed);
  if (dataMatch) {
    const subtype = dataMatch[1].toLowerCase();
    const ext = subtype === 'jpeg' ? 'jpg' : subtype;
    const bytes = Buffer.from(dataMatch[2].replace(/\s+/g, ''), 'base64');
    if (bytes.length === 0) return undefined;
    if (bytes.length > MAX_REMIX_IMAGE_BYTES) {
      throw new GameError('Remix image exceeds 4 MiB limit');
    }
    const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    const relPath = `${REMIX_ASSETS_DIR}/${prefix}-${digest}.${ext}`;
    const absPath = await safeFile(targetDir, relPath, true);
    await mkdir(path.dirname(absPath), { recursive: true });
    const existing = await lstat(absPath).catch(() => null);
    if (!existing?.isFile() || existing.size !== bytes.length) {
      await writeFile(absPath, bytes);
    }
    keptFiles.add(relPath);
    return relPath;
  }
  if (REMIX_SAFE_REL.test(trimmed) && !trimmed.includes('..') && trimmed.length <= 240) {
    let normalizedRel: string;
    try {
      normalizedRel = cleanGamePath(trimmed);
    } catch {
      return undefined;
    }
    const absPath = await safeFile(targetDir, normalizedRel).catch(() => null);
    const info = absPath ? await lstat(absPath).catch(() => null) : null;
    if (info?.isFile()) {
      if (normalizedRel.startsWith(`${REMIX_ASSETS_DIR}/`)) keptFiles.add(normalizedRel);
      return normalizedRel;
    }
  }
  return undefined;
}

async function persistRemixStateFiles(
  targetDir: string,
  input: GameRemixStateInput,
): Promise<GameRemixState | undefined> {
  const keptFiles = new Set<string>();
  const heroAsset = typeof input.heroAsset === 'string' && REMIX_SAFE_KEY.test(input.heroAsset)
    ? input.heroAsset
    : undefined;
  const hero = heroAsset && typeof input.hero === 'string'
    ? await materializeRemixAsset(targetDir, input.hero, 'hero', keptFiles)
    : undefined;

  let assets: Record<string, GameRemixAssetOverride> | undefined;
  if (input.assets && Object.keys(input.assets).length > 0) {
    const resolved: Record<string, GameRemixAssetOverride> = {};
    for (const [name, entry] of Object.entries(input.assets)) {
      if (!REMIX_SAFE_KEY.test(name)) continue;
      const src = await materializeRemixAsset(targetDir, entry.src, `theme-${name}`, keptFiles);
      if (!src) continue;
      resolved[name] = entry.fit ? { src, fit: entry.fit } : { src };
    }
    if (Object.keys(resolved).length > 0) assets = resolved;
  }

  // Prune stale remix-assets files no longer referenced by the current selection.
  const remixDir = path.join(targetDir, REMIX_ASSETS_DIR);
  const remixDirInfo = await lstat(remixDir).catch(() => null);
  if (remixDirInfo && !remixDirInfo.isSymbolicLink() && remixDirInfo.isDirectory()) {
    const remixEntries = await readdir(remixDir, { withFileTypes: true }).catch(() => null);
    if (remixEntries) {
      for (const entry of remixEntries) {
        const relPath = `${REMIX_ASSETS_DIR}/${entry.name}`;
        if (!keptFiles.has(relPath)) {
          await rm(path.join(remixDir, entry.name), { recursive: true, force: true }).catch(() => {});
        }
      }
      if (keptFiles.size === 0) {
        await rm(remixDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  const normalized = normalizePersistedRemixState({
    skinId: input.skinId ?? 'original',
    params: input.params ?? {},
    ...(hero && heroAsset ? { hero, heroAsset } : heroAsset && assets ? { heroAsset } : {}),
    ...(assets ? { assets } : {}),
    ...(input.agentHero ? { agentHero: true } : {}),
  });
  return normalized ?? undefined;
}

function remixOverridesInput(raw: any): GameRemixOptions {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new GameError('Invalid remix options');
  for (const [key, choices] of [['genre', gameGenres], ['style', gameStyles], ['setting', gameSettings]] as const) {
    if (raw[key] != null && !(choices as readonly string[]).includes(raw[key])) throw new GameError(`Invalid ${key}`);
  }
  if (raw.orientation != null && raw.orientation !== 'landscape' && raw.orientation !== 'portrait') throw new GameError('Invalid orientation');
  if (raw.ready != null && typeof raw.ready !== 'boolean') throw new GameError('Invalid ready');
  if (raw.cleanScaffold != null && typeof raw.cleanScaffold !== 'boolean') throw new GameError('Invalid cleanScaffold');
  let skinId: string | undefined;
  if (raw.skinId != null) {
    if (typeof raw.skinId !== 'string' || !REMIX_SAFE_ID.test(raw.skinId.trim())) throw new GameError('Invalid skinId');
    skinId = raw.skinId.trim();
  }
  const params = parseRemixParamsInput(raw.params);
  let hero: string | undefined;
  if (raw.hero != null) {
    if (typeof raw.hero !== 'string') throw new GameError('Invalid hero');
    hero = raw.hero.trim() || undefined;
  }
  let heroAsset: string | undefined;
  if (raw.heroAsset != null) {
    if (typeof raw.heroAsset !== 'string' || (raw.heroAsset.trim() && !REMIX_SAFE_KEY.test(raw.heroAsset.trim()))) throw new GameError('Invalid heroAsset');
    heroAsset = raw.heroAsset.trim() || undefined;
  }
  const assets = parseRemixAssetsInput(raw.assets);
  return {
    ...(raw.genre != null ? { genre: raw.genre } : {}),
    ...(raw.style != null ? { style: raw.style } : {}),
    ...(raw.setting != null ? { setting: raw.setting } : {}),
    ...(raw.orientation != null ? { orientation: raw.orientation } : {}),
    ...(raw.ready === true ? { ready: true } : {}),
    ...(raw.cleanScaffold === true ? { cleanScaffold: true } : {}),
    ...(skinId !== undefined ? { skinId } : {}),
    ...(params !== undefined ? { params } : {}),
    ...(hero !== undefined ? { hero } : {}),
    ...(heroAsset !== undefined ? { heroAsset } : {}),
    ...(assets !== undefined ? { assets } : {}),
  };
}
function assertSinglePlayerAuthoring(multiplayer: boolean) {
  if (multiplayer) throw new GameError('Game Studio authoring is available for single-player games only');
}
function createSinglePlayerGame(service: GameProjects, raw: any) {
  assertSinglePlayerAuthoring(raw?.multiplayer !== undefined && raw.multiplayer !== false);
  return service.create({ ...raw, multiplayer: false });
}
type TemplateInstructionContext = {
  readyBuiltInTemplate?: boolean;
  templateOverrides?: string[];
  editableKind?: GameEditableKind;
};
function templateOverrideSummary(
  original: Pick<StoredGame, 'genre' | 'style' | 'setting' | 'orientation' | 'playableAd'>,
  next: Pick<StoredGame, 'genre' | 'style' | 'setting' | 'orientation' | 'playableAd'>,
): string[] {
  const changes: string[] = [];
  if (next.genre !== original.genre) changes.push(`genre=${next.genre} (template: ${original.genre})`);
  if (next.style !== original.style) changes.push(`style=${next.style ?? 'none'} (template: ${original.style ?? 'none'})`);
  if (next.setting !== original.setting) changes.push(`setting=${next.setting ?? 'none'} (template: ${original.setting ?? 'none'})`);
  const origOrientation = original.orientation ?? 'landscape';
  const nextOrientation = next.orientation ?? 'landscape';
  if (nextOrientation !== origOrientation) changes.push(`orientation=${nextOrientation} (template: ${origOrientation})`);
  if (Boolean(next.playableAd) !== Boolean(original.playableAd)) {
    changes.push(`playableAd=${Boolean(next.playableAd)} (template: ${Boolean(original.playableAd)})`);
  }
  return changes;
}
/** Edit steps for a playable template copy: minimal in-place edits for source templates, clean replaceAll rebuild for compiled bundles. */
export function remixCopyEditSteps(gameId: string, editableKind: GameEditableKind = 'source'): string {
  if (editableKind === 'compiled-bundle') {
    return `This copy currently holds a pre-compiled engine bundle (editableKind="compiled-bundle") that cannot be safely patched in place for custom mechanics, theme, art, or aspect-ratio overhauls. Do NOT patch minified bundle files: read opendesign://workflow/game/start, call opendesign_project_write(action="set_status", studio="game", projectId="${gameId}", status="building"), and replace the compiled bundle cleanly from scratch with opendesign_file_write(action="write", studio="game", projectId="${gameId}", files=[...], params={replaceAll:true}) so all stale compiled bundle files are removed cleanly while preserving game.json and existing cover. Verify with opendesign_verify(studio="game", projectId="${gameId}", verifier="validate") and opendesign_verify(studio="game", projectId="${gameId}", verifier="playtest", params={requireSelfTests:true}). ${gameSelfTestInstructions} Then recapture the cover with opendesign_studio_action(studio="game", action="capture_cover", projectId="${gameId}"), and update metadata with opendesign_project_write(action="update_meta", studio="game", projectId="${gameId}").`;
  }
  return `The copy is already playable and open for the user, so keep it playable while you work. The preview shows no progress banner, so open your reply with one short sentence in the user's language telling them they can keep playing the copy on the right while you make the changes; when you finish, tell them the new version is ready and that, if they were already playing, they can click Refresh above the preview to load it. Do NOT set its status to "building" and do NOT rewrite the game from scratch. Inspect only what the request touches with opendesign_project_read(action="get", studio="game", projectId="${gameId}") and opendesign_file_read(studio="game", projectId="${gameId}", path=...), then make the smallest in-place edits with opendesign_file_write(action="write", studio="game", projectId="${gameId}", files=[...]). Read opendesign://workflow/game/start (or a specific section) only when the change needs new mechanics, newly generated media, or a structure you cannot follow from the files. Verify once: opendesign_verify(studio="game", projectId="${gameId}", verifier="validate"), then a single opendesign_verify(studio="game", projectId="${gameId}", verifier="playtest", params={requireSelfTests:true}). ${gameSelfTestInstructions} Recapture the cover with opendesign_studio_action(studio="game", action="capture_cover", projectId="${gameId}") only when the change alters what the cover shows, and call opendesign_project_write(action="update_meta", studio="game", projectId="${gameId}") only when the title or controls changed.`;
}
function instruction(game: GameCard, brief: GameBrief, remix = false, templateContext?: TemplateInstructionContext) {
  const summary = [brief.style && `${brief.style} style`, brief.genre && gameGenreLabels[brief.genre].toLowerCase(), brief.setting && `${brief.setting} setting`].filter(Boolean).join(', ');
  const prompt = formatGameBriefPrompt(brief.prompt, { orientation: brief.orientation, playableAd: brief.playableAd });
  const assetInstructions = gameAssetInstructions;
  if (remix && templateContext?.readyBuiltInTemplate) {
    const overrides = templateContext.templateOverrides ?? [];
    const overrideLine = overrides.length > 0
      ? `\nExplicit parameter overrides vs template defaults: ${overrides.join(', ')} (treat these as requested custom modifications).`
      : '';
    return [
      `This workspace game ${game.id} is a remix game copied from a complete, playable built-in template (code, assets, cover, controls, and metadata are already in place). Brief: ${summary ? summary + '. ' : ''}${prompt}${overrideLine}`,
      `First, infer from the user's message in this turn, any parameter overrides, and any attached resources whether the user asks for commercial release / original remake / IP cleanup, OR any custom modifications to this game (gameplay, mechanics, rules, theme, visuals/art, audio, language/UI copy, difficulty, layout/orientation, genre/style/setting, or new features).`,
      `- If commercial release, WeChat Mini Game / store publication, software copyright filing (软著), copyright/IP risk avoidance, de-templating, or original remake intent is expressed on this template copy (e.g. 商用 / 一键翻新 / 发布到微信小游戏 / 软著 / 去侵权 / 去 Cocos / 去模板化 / 原创重制 / commercial release / clean-room original remake): DO NOT use the zero-rebuild fast path and DO NOT edit copied template files in place. Read opendesign://workflow/game/remake, create a detached clean project via opendesign_project_write(action="create", studio="game"), follow the 5-stage Clean-Room Original Remake workflow, and verify via opendesign_verify(studio="game", verifier="compliance") (writing provenance.json and COMMERCIAL_AUDIT.md via opendesign_file_write(action="write", studio="game")). Always note that automated checks are technical pre-submission aids, not legal advice.`,
      `- If NO custom modifications are requested (e.g. empty message, unchanged game description, or generic requests like "build/make/remix this game" as-is, with no parameter overrides and no custom assets to integrate): deliver immediately with zero rebuild. Do NOT read opendesign://workflow/game/start or skill docs, do NOT edit files (opendesign_file_write), and do NOT run opendesign_verify or opendesign_studio_action(action="capture_cover"). Call opendesign_project_write(action="set_status", studio="game", projectId="${game.id}", status="ready") and opendesign_present(target="artifact", studio="game", projectId="${game.id}") silently right away without a pre-tool "opening preview" filler message (only call opendesign_project_read(action="get", studio="game", projectId="${game.id}") first if you still need the game's controls or details to describe it).`,
      `- If custom modifications ARE requested: ${remixCopyEditSteps(game.id, templateContext.editableKind ?? game.editableKind ?? 'source')} Build a single-player game. ${assetInstructions} Then set ready (and call opendesign_publish(target="local_market", action="publish", studio="game", projectId="${game.id}") only when the user explicitly asks to publish), and present via opendesign_present(target="artifact", studio="game", projectId="${game.id}"). Never operate the user's visible browser or desktop.`,
      `- User-facing voice (applies to BOTH paths above): whether delivered as-is or customized in place, always open your final reply in the user's language as the builder who just coded and finished this game for them (e.g. "《<title>》已为你制作完成……" / "I've built <title> for you — ..."), summarize the gameplay highlights, any customized features, and real controls, invite them to play, and offer follow-up tweaks. Never open with passive "opened the preview" / "updated the existing game" wording, never mention templates, copying source files, reusing existing project files, internal skills/tools, or skipping build/test steps, and never fabricate checks you did not run.`,
    ].join('\n');
  }
  const remakeDirective = remix && hasOriginalRemakeIntent(brief.prompt, { isTemplateContext: true })
    ? '\nClean-Room Original Remake intent detected on remix: ALSO read opendesign://workflow/game/remake, run opendesign_verify(studio="game", verifier="compliance", projectId=..., params={triage:true}) first before rewriting, and complete the detached clean-room workflow only if template/copyright risks are present.'
    : '';
  return `Use the OpenDesign Game Studio workflow to ${remix ? 'remix' : 'build'} game ${game.id} in this workspace. Read opendesign://workflow/game/start and opendesign_project_read(action="get", studio="game", projectId="${game.id}"). Brief: ${summary ? summary + '. ' : ''}${prompt}${remakeDirective}\nBuild a single-player game. ${assetInstructions} Follow the workflow: opendesign_project_write(action="set_status", studio="game", projectId="${game.id}", status="building"), author files via opendesign_file_write(action="write", studio="game", projectId="${game.id}"), verify via opendesign_verify(studio="game", projectId="${game.id}", verifier="validate") and verifier="playtest" with params={requireSelfTests:true}. ${gameSelfTestInstructions} Then capture a game-only cover with opendesign_studio_action(studio="game", action="capture_cover", projectId="${game.id}"), update metadata via opendesign_project_write(action="update_meta", studio="game", projectId="${game.id}"), then set ready (and call opendesign_publish(target="local_market", action="publish", studio="game", projectId="${game.id}") only when the user explicitly asks to publish). Never operate the user's visible browser or desktop.`;
}
export const starterLogic = `export const meta = { minPlayers: 1, maxPlayers: 4, tickRate: 20, serverTick: true };
export function setup(ctx, players) { return { scores: Object.fromEntries(players.map(id => [id, 0])) }; }
export function validateAction(state, playerId, action, ctx) { return Object.hasOwn(state.scores, playerId) && action?.type === 'score'; }
export function applyAction(state, playerId, action, ctx) { if (playerId === null && action?.type === 'membership') { if (action.expired) delete state.scores[action.player]; else if (action.connected && !Object.hasOwn(state.scores, action.player)) state.scores[action.player]=0; } else if (action?.type === 'score' && Object.hasOwn(state.scores, playerId)) state.scores[playerId]++; return state; }
export function isGameOver(state, ctx) { return { over: false }; }
export function viewFor(state, playerId, ctx) { return state; }
`;
function starter(multiplayer: boolean): { path: string; content: string }[] {
  const canvas = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Game draft</title><canvas id="game" width="800" height="600"></canvas>';
  if (!multiplayer) return [{ path: 'index.html', content: canvas + `<script>const c=document.querySelector('canvas'),g=c.getContext('2d');function draw(t){g.clearRect(0,0,c.width,c.height);g.fillRect(200+100*Math.sin(t/1000),250,30,30);requestAnimationFrame(draw)}requestAnimationFrame(draw);</script></html>` }];
  return [{ path: 'index.html', content: canvas + '<p>Room: <span id="room-code"></span></p><button id="invite">Copy invite link</button><button id="start">Start</button><script src="./client.js"></script></html>' }, { path: 'logic.js', content: starterLogic }, { path: 'client.js', content: `const inviteUrl=new URL(location.href);
const room=inviteUrl.searchParams.get('room')||crypto.randomUUID().replaceAll('-','').slice(0,8);
inviteUrl.searchParams.set('room',room);
try{history.replaceState(null,'',inviteUrl.href);}catch{}
document.querySelector('#room-code').textContent=room;
document.querySelector('#invite').onclick=()=>navigator.clipboard.writeText(inviteUrl.href).catch(error=>console.warn('Invite copy failed',error));
const roomUrl=new URL(location.href);
roomUrl.protocol=location.protocol==='https:'?'wss:':'ws:';
roomUrl.pathname=location.pathname.split('/play/')[0]+'/rooms/'+encodeURIComponent(room);
roomUrl.search='';roomUrl.hash='';
const tokenKey='openmotion-room:'+location.pathname+':'+room;
let socket,stopped=false,retry;
function token(){try{return sessionStorage.getItem(tokenKey)||undefined;}catch{return undefined;}}
function connect(){
socket=new WebSocket(roomUrl.href);
socket.onopen=()=>socket.send(JSON.stringify({type:'join',reconnectToken:token()}));
socket.onclose=()=>{if(!stopped)retry=setTimeout(connect,1000);};
socket.onmessage=onMessage;
}
addEventListener('pagehide',()=>{stopped=true;clearTimeout(retry);socket?.close();});
const canvas=document.querySelector('canvas'),g=canvas.getContext('2d');
function onMessage(e){const m=JSON.parse(e.data);if(m.type==='joined'){try{sessionStorage.setItem(tokenKey,m.reconnectToken);}catch{}}else if(m.type==='state'){g.clearRect(0,0,800,600);g.fillText(JSON.stringify(m.view),20,40);}else if(m.type==='error'){console.error(m.message);if(m.message.startsWith('Reconnect token expired')){try{sessionStorage.removeItem(tokenKey);}catch{}socket.send(JSON.stringify({type:'join'}));}}}
connect();
document.querySelector('#start').onclick=()=>socket.send(JSON.stringify({type:'start'}));
canvas.onclick=()=>socket.send(JSON.stringify({type:'input',action:{type:'score'}}));
` }];
}

export type GameBrowserAction =
  | { type: 'key'; key: string; event?: 'down' | 'up' | 'press' }
  | { type: 'mouse'; event: 'move' | 'down' | 'up' | 'click'; x?: number; y?: number; selector?: string; button?: 'left' | 'middle' | 'right' }
  | { type: 'wait'; ms: number }
  | { type: 'screenshot'; label?: string }
  | { type: 'burst'; count: number; intervalMs?: number; label?: string }
  | { type: 'action'; action: Record<string, unknown> };

export function validateGameScript(
  value: unknown,
  viewport: Pick<GameViewport, 'width' | 'height'> = LANDSCAPE_GAME_VIEWPORT,
): GameBrowserAction[] {
  const invalid = (msg: string) => new GameError(`${msg}. ${PLAYTEST_VALID_ACTION_EXAMPLE}`, 400, 'GAME_SCRIPT_INVALID', false);
  if (!Array.isArray(value) || value.length > 100) throw invalid('Use at most 100 input actions per client');
  let waits = 0;
  let screenshots = 0;
  for (const a of value) {
    if (!a || typeof a !== 'object') throw invalid('Invalid playtest action');
    if (a.type === 'key') {
      if (typeof a.key !== 'string' || !/^(?:[a-zA-Z0-9]|Arrow(?:Up|Down|Left|Right)|Enter|Escape|Tab|Space|Shift|Control)$/.test(a.key) || !['down','up','press'].includes(a.event ?? 'press')) throw invalid('Invalid scripted key');
    } else if (a.type === 'mouse') {
      if (!['move','down','up','click'].includes(a.event) || !['left','middle','right'].includes(a.button ?? 'left')) throw invalid('Invalid scripted mouse action');
      if (a.selector !== undefined) { if (a.event !== 'click' || typeof a.selector !== 'string' || !/^#[a-zA-Z][\w-]{0,79}$/.test(a.selector)) throw invalid('Click selectors must be simple element ids'); }
      else if (![a.x,a.y].every(Number.isFinite) || a.x < 0 || a.x > viewport.width || a.y < 0 || a.y > viewport.height) throw invalid(`Mouse coordinates must be inside ${viewport.width}x${viewport.height}`);
    } else if (a.type === 'wait') {
      if (!Number.isInteger(a.ms) || a.ms < 0 || a.ms > 10000) throw invalid('Each wait must be 0–10000 ms');
      waits += a.ms;
    } else if (a.type === 'screenshot') {
      if (a.label !== undefined && (typeof a.label !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(a.label))) throw invalid('Screenshot labels must be 1–40 ASCII alphanumeric/dash/underscore characters');
      if (++screenshots > 8) throw invalid('Use at most 8 screenshot actions per client');
    } else if (a.type === 'burst') {
      if (!Number.isInteger(a.count) || a.count < 2 || a.count > 6) throw invalid('Burst count must be an integer 2–6');
      const intervalMs = a.intervalMs ?? 100;
      if (!Number.isInteger(intervalMs) || intervalMs < 50 || intervalMs > 500) throw invalid('Burst intervalMs must be an integer 50–500');
      if (a.label !== undefined && (typeof a.label !== 'string' || !/^[a-zA-Z0-9_-]{1,32}$/.test(a.label))) throw invalid('Burst labels must be 1–32 ASCII alphanumeric/dash/underscore characters');
      screenshots += a.count;
      if (screenshots > 8) throw invalid('Use at most 8 screenshot actions per client');
      waits += (a.count - 1) * intervalMs;
    } else if (a.type === 'action') {
      if (!a.action || typeof a.action !== 'object' || Array.isArray(a.action)) throw invalid('Action payload must be a JSON object');
      let serialized = '';
      try { serialized = JSON.stringify(a.action); } catch { throw invalid('Action payload must be JSON-serializable'); }
      if (!serialized || serialized.length > 16384) throw invalid('Action payload must be at most 16 KiB');
    } else throw invalid('Only key, mouse, wait, screenshot, burst and action actions are supported');
  }
  if (waits > 60000) throw invalid('Script waits must total at most 60000 ms');
  return value;
}

/** Composite 2–8 playtest diagnostic captures into one labeled row-major contact sheet when ffmpeg is available. */
export async function buildPlaytestContactSheet(
  shots: Array<{ label: string; path: string }>,
  outputPath: string,
  options: { ffmpeg?: string; viewport?: Pick<GameViewport, 'width' | 'height'> } = {},
): Promise<{ path: string; legend: string; grid: { cols: number; rows: number } } | null> {
  if (shots.length < 2) return null;
  const cols = shots.length <= 4 ? 2 : 3;
  const rows = Math.ceil(shots.length / cols);
  const portrait = Boolean(options.viewport && options.viewport.height > options.viewport.width);
  const cellW = portrait ? (cols === 2 ? 360 : 270) : (cols === 2 ? 640 : 480);
  const cellH = portrait ? (cols === 2 ? 640 : 480) : (cols === 2 ? 360 : 270);
  const pad = 6;
  const margin = 6;
  const ffmpegBin = options.ffmpeg ?? verificationBinaries().ffmpeg;
  const args: string[] = ['-v', 'error', '-nostdin'];
  const filters: string[] = [];
  for (let idx = 0; idx < shots.length; idx++) {
    args.push('-i', shots[idx].path);
    filters.push(
      `[${idx}:v]format=rgba,scale=w=${cellW}:h=${cellH}:force_original_aspect_ratio=decrease,pad=${cellW}:${cellH}:(ow-iw)/2:(oh-ih)/2:color=0x1c1e24,setpts=PTS-STARTPTS[c${idx}]`,
    );
  }
  const inputs = shots.map((_, idx) => `[c${idx}]`).join('');
  filters.push(`${inputs}concat=n=${shots.length}:v=1:a=0,tile=${cols}x${rows}:padding=${pad}:margin=${margin}:color=0x111318[out]`);
  args.push('-filter_complex', filters.join(';'), '-map', '[out]', '-frames:v', '1', '-y', outputPath);
  try {
    await mkdir(path.dirname(outputPath), { recursive: true });
    const res = await execute(ffmpegBin, args, path.dirname(outputPath), 20_000);
    if (res.code !== 0) return null;
    const info = await lstat(outputPath).catch(() => null);
    if (!info?.isFile() || info.size <= 0) return null;
    const legend = `Grid ${cols}x${rows} (row-major): ` + shots.map((s, idx) => {
      const r = Math.floor(idx / cols) + 1;
      const c = (idx % cols) + 1;
      return `[${idx + 1}] r${r}c${c}=${s.label}`;
    }).join(', ');
    return { path: outputPath, legend, grid: { cols, rows } };
  } catch {
    return null;
  }
}

export function gameCoverDimensions(bytes: Buffer, extension: string): { width: number; height: number } {
  let width = 0, height = 0;
  if (bytes.length >= 24 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) { width=bytes.readUInt32BE(16);height=bytes.readUInt32BE(20); }
  else if (bytes.length >= 10 && /^GIF8[79]a/.test(bytes.toString('ascii',0,6))) {width=bytes.readUInt16LE(6);height=bytes.readUInt16LE(8);}
  else if (bytes.length >= 30 && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP') {
    const kind=bytes.toString('ascii',12,16);
    if(kind==='VP8X'){width=1+bytes.readUIntLE(24,3);height=1+bytes.readUIntLE(27,3);}
    else if(kind==='VP8 ' && bytes[23]===0x9d && bytes[24]===1 && bytes[25]===0x2a){width=bytes.readUInt16LE(26)&0x3fff;height=bytes.readUInt16LE(28)&0x3fff;}
    else if(kind==='VP8L' && bytes[20]===0x2f){const bits=bytes.readUInt32LE(21);width=1+(bits&0x3fff);height=1+((bits>>>14)&0x3fff);}
  } else if(bytes.length>4 && bytes[0]===255 && bytes[1]===216) {
    for(let i=2;i+4<bytes.length;){
      if(bytes[i++]!==255) continue;while(bytes[i]===255)i++;const marker=bytes[i++];
      if(marker===0xd9||marker===0xda)break;if(marker===0xd8||marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
      if(i+2>bytes.length)break;const length=bytes.readUInt16BE(i);if(length<2||i+length>bytes.length)break;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&length>=7){height=bytes.readUInt16BE(i+3);width=bytes.readUInt16BE(i+5);break;}i+=length;
    }
  } else if(extension.toLowerCase()==='.svg') {
    const svg=/<svg\b[^>]*>/i.exec(bytes.toString('utf8'))?.[0]??'';
    width=Number(/\bwidth\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(svg)?.[1]);
    height=Number(/\bheight\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(svg)?.[1]);
    if(!width||!height){const box=/\bviewBox\s*=\s*["']([^"']+)["']/i.exec(svg)?.[1].trim().split(/[\s,]+/).map(Number);if(box?.length===4){width=box[2];height=box[3];}}
  }
  if(!Number.isFinite(width+height)||width<=0||height<=0)throw new GameError('Cannot read cover dimensions; use a PNG/JPEG/WebP/GIF/SVG image or openmotion_game_capture_cover');
  return {width,height};
}
export function assertGameCoverSize(
  size: { width: number; height: number },
  orientation: 'landscape' | 'portrait' = 'landscape',
) {
  const isLandscape16x9 = size.width >= 960 && size.height >= 540 && Math.abs(size.width / size.height / (16 / 9) - 1) <= 0.05;
  if (orientation === 'portrait') {
    const isPortrait9x16 = size.width >= 540 && size.height >= 960 && Math.abs(size.width / size.height / (9 / 16) - 1) <= 0.05;
    if (!isPortrait9x16 && !isLandscape16x9) {
      throw new GameError('Portrait cover must be at least 540x960 (9:16 ±5%) or 960x540 (16:9 ±5%); use openmotion_game_capture_cover');
    }
    return;
  }
  if (!isLandscape16x9) {
    throw new GameError('Cover must be at least 960x540 and 16:9 ±5%; use openmotion_game_capture_cover');
  }
}

export const BLANK_SCREEN_UNIFORMITY_THRESHOLD = 0.995;

export type DecodedPngPixels = { width: number; height: number; rgba: Uint8Array };

export type PngFrameAnalysis = {
  dominantRatio: number;
  dominantColor: string;
  isBlank: boolean;
};

export type PngFrameDiff = {
  changedPixels: number;
  changedRatio: number;
  hasVisualChange: boolean;
};

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Pure-Node PNG decoder (8-bit non-interlaced Gray/RGB/Palette/GrayA/RGBA) for headless visual quality checks. */
export function decodePngPixels(bytes: Buffer): DecodedPngPixels | null {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  let compression = 0;
  let filter = 0;
  let interlace = 0;
  let palette: Buffer | null = null;
  let transparency: Buffer | null = null;
  const idatChunks: Buffer[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) return null;
    if (type === 'IHDR') {
      if (length < 13) return null;
      width = bytes.readUInt32BE(dataStart);
      height = bytes.readUInt32BE(dataStart + 4);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      compression = bytes[dataStart + 10];
      filter = bytes[dataStart + 11];
      interlace = bytes[dataStart + 12];
    } else if (type === 'PLTE') {
      palette = bytes.subarray(dataStart, dataEnd);
    } else if (type === 'tRNS') {
      transparency = bytes.subarray(dataStart, dataEnd);
    } else if (type === 'IDAT') {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }
  if (!width || !height || width * height > 16_000_000) return null;
  if (bitDepth !== 8 || compression !== 0 || filter !== 0 || interlace !== 0 || idatChunks.length === 0) return null;
  const bpp = colorType === 0 || colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 2 ? 3 : colorType === 6 ? 4 : 0;
  if (!bpp || (colorType === 3 && !palette)) return null;
  const stride = width * bpp;
  const expectedLength = height * (1 + stride);
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idatChunks), { maxOutputLength: expectedLength + 64 });
  } catch {
    return null;
  }
  if (raw.length < expectedLength) return null;
  const rgba = new Uint8Array(width * height * 4);
  const prevRow = new Uint8Array(stride);
  const curRow = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    const filterType = raw[rowStart];
    if (filterType > 4) return null;
    for (let x = 0; x < stride; x++) {
      const rawByte = raw[rowStart + 1 + x];
      const a = x >= bpp ? curRow[x - bpp] : 0;
      const b = y > 0 ? prevRow[x] : 0;
      const c = y > 0 && x >= bpp ? prevRow[x - bpp] : 0;
      let val: number;
      if (filterType === 0) val = rawByte;
      else if (filterType === 1) val = (rawByte + a) & 0xff;
      else if (filterType === 2) val = (rawByte + b) & 0xff;
      else if (filterType === 3) val = (rawByte + ((a + b) >>> 1)) & 0xff;
      else {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        val = (rawByte + pr) & 0xff;
      }
      curRow[x] = val;
    }
    const outRow = y * width * 4;
    if (colorType === 6) {
      rgba.set(curRow, outRow);
    } else if (colorType === 2) {
      for (let x = 0; x < width; x++) {
        const s = x * 3;
        const d = outRow + x * 4;
        rgba[d] = curRow[s];
        rgba[d + 1] = curRow[s + 1];
        rgba[d + 2] = curRow[s + 2];
        rgba[d + 3] = 255;
      }
    } else if (colorType === 0) {
      for (let x = 0; x < width; x++) {
        const v = curRow[x];
        const d = outRow + x * 4;
        rgba[d] = v;
        rgba[d + 1] = v;
        rgba[d + 2] = v;
        rgba[d + 3] = 255;
      }
    } else if (colorType === 4) {
      for (let x = 0; x < width; x++) {
        const v = curRow[x * 2];
        const d = outRow + x * 4;
        rgba[d] = v;
        rgba[d + 1] = v;
        rgba[d + 2] = v;
        rgba[d + 3] = curRow[x * 2 + 1];
      }
    } else if (colorType === 3 && palette) {
      for (let x = 0; x < width; x++) {
        const idx = curRow[x];
        const pIdx = idx * 3;
        const d = outRow + x * 4;
        rgba[d] = pIdx + 2 < palette.length ? palette[pIdx] : 0;
        rgba[d + 1] = pIdx + 2 < palette.length ? palette[pIdx + 1] : 0;
        rgba[d + 2] = pIdx + 2 < palette.length ? palette[pIdx + 2] : 0;
        rgba[d + 3] = transparency && idx < transparency.length ? transparency[idx] : 255;
      }
    }
    prevRow.set(curRow);
  }
  return { width, height, rgba };
}

function packRgbaPixel(rgba: Uint8Array, offset: number): number {
  const a = rgba[offset + 3];
  if (a === 0) return 0;
  return (((rgba[offset] << 24) | (rgba[offset + 1] << 16) | (rgba[offset + 2] << 8) | a) >>> 0);
}

function formatPackedColor(key: number): string {
  const r = (key >>> 24) & 0xff;
  const g = (key >>> 16) & 0xff;
  const b = (key >>> 8) & 0xff;
  const a = key & 0xff;
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return a === 255 ? `#${hex(r)}${hex(g)}${hex(b)}` : `#${hex(r)}${hex(g)}${hex(b)}${hex(a)}`;
}

/** Analyze a decoded or raw PNG frame for monochrome blank screens (>99.5% single uniform color). */
export function analyzePngFrame(
  input: Buffer | DecodedPngPixels,
  threshold = BLANK_SCREEN_UNIFORMITY_THRESHOLD,
): PngFrameAnalysis | null {
  const decoded = Buffer.isBuffer(input) ? decodePngPixels(input) : input;
  if (!decoded) return null;
  const { width, height, rgba } = decoded;
  const totalPixels = width * height;
  if (totalPixels <= 0) return null;

  // Boyer-Moore majority vote guarantees finding any color exceeding 50% (and thus >99.5%) in O(1) memory.
  let candidate = 0;
  let votes = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const key = packRgbaPixel(rgba, i);
    if (votes === 0) {
      candidate = key;
      votes = 1;
    } else if (key === candidate) {
      votes++;
    } else {
      votes--;
    }
  }

  let dominantCount = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (packRgbaPixel(rgba, i) === candidate) dominantCount++;
  }
  const dominantRatio = dominantCount / totalPixels;

  return {
    dominantRatio,
    dominantColor: formatPackedColor(candidate),
    isBlank: dominantRatio > threshold,
  };
}

/** Compare two PNG frames pixel-by-pixel to verify real visual rendering/input activity. */
export function comparePngFrames(
  beforeInput: Buffer | DecodedPngPixels,
  afterInput: Buffer | DecodedPngPixels,
): PngFrameDiff | null {
  const before = Buffer.isBuffer(beforeInput) ? decodePngPixels(beforeInput) : beforeInput;
  const after = Buffer.isBuffer(afterInput) ? decodePngPixels(afterInput) : afterInput;
  if (!before || !after) return null;
  if (before.width !== after.width || before.height !== after.height) {
    const totalPixels = after.width * after.height;
    return {
      changedPixels: totalPixels,
      changedRatio: 1,
      hasVisualChange: true,
    };
  }
  const totalPixels = after.width * after.height;
  let changedPixels = 0;
  const a = before.rgba;
  const b = after.rgba;
  for (let i = 0; i < a.length; i += 4) {
    const dr = Math.abs(a[i] - b[i]);
    const dg = Math.abs(a[i + 1] - b[i + 1]);
    const db = Math.abs(a[i + 2] - b[i + 2]);
    const da = Math.abs(a[i + 3] - b[i + 3]);
    if (dr + dg + db + da >= 12) changedPixels++;
  }
  return {
    changedPixels,
    changedRatio: totalPixels > 0 ? changedPixels / totalPixels : 0,
    hasVisualChange: changedPixels >= 16,
  };
}

/** Safely read state from a window.__omGame hook supporting both getState() and legacy state(). */
export function readGameHookState(hook: unknown): unknown {
  if (!hook || typeof hook !== 'object') return undefined;
  const record = hook as { getState?: unknown; state?: unknown };
  if (typeof record.getState === 'function') return (record.getState as () => unknown)();
  if (typeof record.state === 'function') return (record.state as () => unknown)();
  return undefined;
}

/** Determine whether two __omGame authoritative snapshots represent a meaningful state change. */
export function hasHookStateChanged(before: unknown, after: unknown): boolean {
  if (!before && !after) return false;
  if (!before || !after) return true;
  const prev = before as { state?: unknown; error?: unknown };
  const next = after as { state?: unknown; error?: unknown };
  if (prev.error || next.error) return false;
  if (prev.state === null && next.state === null) return false;
  if (prev.state === undefined && next.state === undefined) return false;
  try {
    return JSON.stringify(prev.state) !== JSON.stringify(next.state);
  } catch {
    return false;
  }
}

const CRITICAL_GAME_ASSET_EXT_RE = /\.(?:m?js|cjs|css|png|jpe?g|webp|gif|svg|avif|bmp|mp3|ogg|wav|m4a|flac|aac|opus|woff2?|ttf|otf|eot|glb|gltf|json|wasm)$/i;
const CRITICAL_GAME_ASSET_RESOURCE_TYPES = new Set(['script', 'stylesheet', 'image', 'media', 'font']);

/** Identify same-origin core game asset failures while ignoring client-aborted requests, favicon.ico, and third-party URLs. */
export function isCriticalGameAssetFailure(
  requestUrl: string,
  origin: string,
  resourceType?: string,
  errorText?: string,
): boolean {
  // Client-cancelled requests (AbortController, src swaps, reload retries, media range probes) are not broken assets.
  if (errorText === 'net::ERR_ABORTED') return false;
  let parsed: URL;
  try { parsed = new URL(requestUrl); } catch { return false; }
  if (parsed.origin !== origin) return false;
  const lowerPath = parsed.pathname.toLowerCase();
  if (lowerPath === '/favicon.ico' || lowerPath.endsWith('/favicon.ico')) return false;
  if (CRITICAL_GAME_ASSET_EXT_RE.test(lowerPath)) return true;
  if (resourceType && CRITICAL_GAME_ASSET_RESOURCE_TYPES.has(resourceType.toLowerCase())) return true;
  return false;
}
/** Approximate changed lines, ignoring whitespace and line ordering; advisory, never a quality score. */
export function gameChangedLines(source: string, kit: string) {
  const counts=new Map<string,number>();
  for(const line of kit.split(/\r?\n/).map(s=>s.trim()).filter(Boolean))counts.set(line,(counts.get(line)??0)+1);
  let added=0;for(const line of source.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)){const n=counts.get(line)??0;if(n)counts.set(line,n-1);else added++;}
  return Math.max(added,[...counts.values()].reduce((a,b)=>a+b,0));
}

export type GameSimulationStep = {fromTick:number;toTick:number;action:Record<string,unknown>};
export type GameSimulationScripts = 'idle'|'reference'|('idle'|'reference'|GameSimulationStep[])[];
export function validateSimulationRoute(value: unknown): GameSimulationStep[] {
  if(!Array.isArray(value)||value.length>1000)throw new GameError('Simulation route must contain at most 1000 steps', 400, 'GAME_SCRIPT_INVALID', false);
  for(const step of value){
    if(!step||!Number.isInteger(step.fromTick)||!Number.isInteger(step.toTick)||step.fromTick<1||step.toTick<step.fromTick||step.toTick>10000)throw new GameError('Route ticks must be inclusive integers within 1–10000', 400, 'GAME_SCRIPT_INVALID', false);
    if(!step.action||typeof step.action!=='object'||Array.isArray(step.action))throw new GameError('Simulation action must be a JSON object', 400, 'GAME_SCRIPT_INVALID', false);
    const json=JSON.stringify(step.action);if(!json||json.length>8192)throw new GameError('Simulation actions must be JSON objects under 8 KiB', 400, 'GAME_SCRIPT_INVALID', false);
  }
  const edges=new Map<number,number>();for(const step of value){edges.set(step.fromTick,(edges.get(step.fromTick)??0)+1);edges.set(step.toTick+1,(edges.get(step.toTick+1)??0)-1);}
  let active=0;for(const [,delta] of [...edges].sort((a,b)=>a[0]-b[0])){active+=delta;if(active>16)throw new GameError('At most 16 simulation actions per player per tick', 400, 'GAME_SCRIPT_INVALID', false);}
  return JSON.parse(JSON.stringify(value));
}
function simulationMilestone(state: any) {return JSON.stringify([state?.phase,state?.wave,state?.result,state?.over]);}
export function gameNextSteps(plan: string): string[] {
  const section=/^#{1,3}\s+Follow-up opportunities[^\n]*\n([\s\S]*?)(?=^#{1,3}\s|$(?![\s\S]))/im.exec(plan)?.[1]??'';
  const candidates=section.split('\n').filter(line=>/^\s*[-*]\s+/.test(line)).map(line=>line.replace(/^\s*[-*]\s+(?:\[[ x]\]\s*)?/i,'').trim().slice(0,200)).filter(Boolean);
  const suggestions=[...new Set(candidates)];
  const title=(/^#\s+(.+)$/m.exec(plan)?.[1]??'this game').trim().slice(0,60);
  for(const text of [`Add a boss wave to ${title}, with a readable attack pattern.`,`Tune ${title}'s difficulty using reference-win and idle-loss simulations.`,`Add a new skill to ${title}, with clear cooldown and touch controls.`])if(suggestions.length<3&&!suggestions.includes(text))suggestions.push(text);
  return [...new Set(suggestions)].slice(0,3);
}

/** Advisory static inspection cannot replace the no-input browser join assertion. */
export function gameRoomEntryErrors(source:string):string[] {
  const errors:string[]=[],room=/(?:room|房间)/i;
  const attr=(tag:string,name:string)=>new RegExp(String.raw`\b${name}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`,'i').exec(tag)?.slice(1).find(v=>v!==undefined)??'';
  const labels=[...source.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label\s*>/gi)];
  for(const input of source.matchAll(/<input\b[^>]*>/gi)){
    const tag=input[0],type=attr(tag,'type').toLowerCase();
    if(type&&!['text','search','tel','number','password','email','url'].includes(type))continue;
    const id=attr(tag,'id');
    const associated=labels.some(label=>room.test(label[2].replace(/<[^>]*>/g,' '))&&((id&&attr(label[1],'for')===id)||label[0].includes(tag)));
    if(room.test(['id','name','placeholder','label','aria-label'].map(key=>attr(tag,key)).join(' '))||associated){errors.push('Room-code input is forbidden: join automatically from ?room= on load.');break;}
  }
  if([...source.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button\s*>/gi)].some(button=>/(?:join\s+room|加入房间)/i.test(button[1].replace(/<[^>]*>/g,' ')))||/<input\b[^>]*\btype\s*=\s*["']?(?:button|submit)[^>]*(?:join\s+room|加入房间)/i.test(source)||/(?:textContent|innerText)\s*=\s*["'`](?:join\s+room|加入房间)["'`]/i.test(source))errors.push('Join room button is forbidden: the lobby may only offer Copy invite link and one primary Start action.');
  return errors;
}
function readsRoomQuery(source:string) {return /(?:URLSearchParams|searchParams)/.test(source)&&/(?:\.get\s*\(\s*["'`]room["'`]|\broom\s*[:},])/.test(source);}

export function normalizeSelfTestAssertions(raw: unknown, required = false): Array<{ name: string; passed: boolean; expected: string; actual: unknown; reason?: string }> {
  const failure = (reason: string, actual: unknown = null) =>
    [{ name: 'selfTest', passed: false, expected: '1–50 named checks from window.__omGame.runSelfTests()', actual, reason }];
  if ((!raw || typeof raw !== 'object') && !required) return [];
  if (!raw || typeof raw !== 'object') {
    return failure('Define window.__omGame.runSelfTests() and return a non-empty map of named { pass, detail } checks.');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.__error === 'string') return failure(obj.__error, obj.__error);
  const rows: Array<{ name: string; passed: boolean; expected: string; actual: unknown; reason?: string }> = [];
  const pushItem = (name: string, entry: unknown) => {
    const cleanName = String(name || 'check').slice(0, 80);
    if (required && (!name.trim() || !entry || typeof entry !== 'object' || typeof (entry as Record<string, unknown>).pass !== 'boolean')) {
      rows.push({ name: `selfTest:${cleanName}`, passed: false, expected: 'a named { pass: boolean } check', actual: entry, reason: 'Name this check and return a boolean pass value.' });
    } else if (typeof entry === 'boolean') {
      rows.push({ name: `selfTest:${cleanName}`, passed: entry, expected: 'self-test passes', actual: entry, ...(entry ? {} : { reason: 'Self-test returned false' }) });
    } else if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      const passed = typeof rec.pass === 'boolean' ? rec.pass : typeof rec.passed === 'boolean' ? rec.passed : Boolean(rec.ok);
      const detail = rec.detail ?? rec.reason ?? rec.message;
      rows.push({
        name: `selfTest:${cleanName}`,
        passed,
        expected: 'self-test passes',
        actual: detail ?? passed,
        ...(passed ? {} : { reason: typeof detail === 'string' && detail ? detail : 'Self-test failed' }),
      });
    }
  };
  const checks = Array.isArray(raw) ? raw : Array.isArray(obj.checks) ? obj.checks : null;
  if (checks) {
    checks.forEach((entry, index) => {
      const name = required ? (typeof entry?.name === 'string' ? entry.name : '') : String(entry?.name ?? index);
      pushItem(name, entry);
    });
  } else {
    for (const [key, value] of Object.entries(obj)) {
      if ((key === 'passed' || key === 'pass') && (!required || typeof value === 'boolean')) continue;
      pushItem(key, value);
    }
  }
  if (!required) return rows.slice(0, 50);
  if (!rows.length || rows.length > 50) {
    return failure('Return between one and 50 named self-test checks.', rows.length);
  }
  if ((obj.passed === false || obj.pass === false) && rows.every(row => row.passed)) {
    return failure('The suite reported failure without a failing check. Include the failed rule and its expected result.');
  }
  return rows;
}

export function normalizeKinematicsAssertions(raw: unknown): Array<{ name: string; passed: boolean; expected: string; actual: unknown; reason?: string }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const obj = raw as Record<string, unknown>;
  const isSingleTelemetry = typeof obj.frames === 'number'
    || typeof obj.maxBoneRadPerSec === 'number'
    || typeof obj.maxBoneStepRad === 'number'
    || typeof obj.maxYawRadPerSec === 'number'
    || typeof obj.walkZeroFlips === 'number';
  const entries: Array<[string, Record<string, unknown>]> = isSingleTelemetry
    ? [['', obj]]
    : Object.entries(obj)
      .filter(([, value]) => value && typeof value === 'object' && !Array.isArray(value))
      .map(([key, value]) => [key, value as Record<string, unknown>]);

  const rows: Array<{ name: string; passed: boolean; expected: string; actual: unknown; reason?: string }> = [];
  for (const [label, metrics] of entries.slice(0, 8)) {
    const frames = typeof metrics.frames === 'number' ? metrics.frames : 10;
    if (frames < 5) continue;
    const prefix = label ? `kinematics:${label}:` : 'kinematics:';
    if (typeof metrics.walkZeroFlips === 'number' && Number.isFinite(metrics.walkZeroFlips)) {
      const passed = metrics.walkZeroFlips <= 1;
      rows.push({
        name: `${prefix}noWalkFlicker`,
        passed,
        expected: 'walkZeroFlips <= 1 (no 30 Hz square-wave gait flicker)',
        actual: metrics.walkZeroFlips,
        ...(passed ? {} : { reason: `Detected ${metrics.walkZeroFlips} adjacent-frame walk-blend drop-to-zero oscillations` }),
      });
    }
    if (typeof metrics.maxBoneRadPerSec === 'number' && Number.isFinite(metrics.maxBoneRadPerSec)) {
      const passed = metrics.maxBoneRadPerSec <= 22;
      rows.push({
        name: `${prefix}smoothBoneMotion`,
        passed,
        expected: 'maxBoneRadPerSec <= 22 rad/s (frame-rate independent joint-snap guard)',
        actual: +metrics.maxBoneRadPerSec.toFixed(2),
        ...(passed ? {} : { reason: `Peak bone angular rate ${metrics.maxBoneRadPerSec.toFixed(2)} rad/s exceeds 22 rad/s` }),
      });
    } else if (typeof metrics.maxBoneStepRad === 'number' && Number.isFinite(metrics.maxBoneStepRad)) {
      const passed = metrics.maxBoneStepRad <= 0.65;
      rows.push({
        name: `${prefix}smoothBoneMotion`,
        passed,
        expected: 'maxBoneStepRad <= 0.65 rad/frame (no 1-frame joint snaps)',
        actual: +metrics.maxBoneStepRad.toFixed(3),
        ...(passed ? {} : { reason: `Peak single-frame bone step ${metrics.maxBoneStepRad.toFixed(3)} rad exceeds 0.65 rad` }),
      });
    }
    if (typeof metrics.maxYawRadPerSec === 'number' && Number.isFinite(metrics.maxYawRadPerSec)) {
      const passed = metrics.maxYawRadPerSec <= 18;
      rows.push({
        name: `${prefix}smoothYaw`,
        passed,
        expected: 'maxYawRadPerSec <= 18 rad/s (frame-rate independent yaw-jitter guard)',
        actual: +metrics.maxYawRadPerSec.toFixed(2),
        ...(passed ? {} : { reason: `Peak yaw angular rate ${metrics.maxYawRadPerSec.toFixed(2)} rad/s exceeds 18 rad/s` }),
      });
    } else if (typeof metrics.maxYawStepRad === 'number' && Number.isFinite(metrics.maxYawStepRad)) {
      const passed = metrics.maxYawStepRad <= 0.45;
      rows.push({
        name: `${prefix}smoothYaw`,
        passed,
        expected: 'maxYawStepRad <= 0.45 rad/frame (no yaw spin-jitter)',
        actual: +metrics.maxYawStepRad.toFixed(3),
        ...(passed ? {} : { reason: `Peak single-frame yaw step ${metrics.maxYawStepRad.toFixed(3)} rad exceeds 0.45 rad` }),
      });
    }
    if (frames >= 10 && typeof metrics.overExtendedIkCount === 'number' && Number.isFinite(metrics.overExtendedIkCount)) {
      const ratio = metrics.overExtendedIkCount / frames;
      const passed = ratio <= 0.35;
      rows.push({
        name: `${prefix}ikReach`,
        passed,
        expected: 'overExtendedIkCount / frames <= 0.35 (IK hand targets within real arm reach)',
        actual: { overExtendedIkCount: metrics.overExtendedIkCount, frames, ratio: +ratio.toFixed(2) },
        ...(passed ? {} : { reason: `Arm IK targets exceeded real reach ${metrics.overExtendedIkCount} times across ${frames} frames (${(ratio * 100).toFixed(0)}%) — drive actions with native clips (playClip/playOnce) or keep IK targets inside rig.metrics arm maxReach` }),
      });
    }
  }
  return rows;
}

export type PlaytestVisualCheck = {
  blankScreen: boolean;
  dominantRatio: number;
  dominantColor: string;
  hasVisualChange: boolean;
  changedPixels: number;
  changedRatio: number;
  stateChanged: boolean;
  explicitInputsRun: boolean;
};

export type PlaytestContainerAudit = {
  mraidDualGate?: { passed: boolean; stayedPausedBeforeReady: boolean; unpausedAfterReady: boolean; detail: string };
  backgroundFreeze: { passed: boolean; pausedOnHide: boolean; audioSuspended: boolean; resumedCleanly: boolean; consoleErrors: string[]; detail: string };
};

export type PlaytestAudioAudit = {
  contextsCreated: number;
  preGestureRunning: boolean;
  peakLinear: number;
  peakDb: number;
  clippedSamples: number;
  unlocked: boolean;
  muted: boolean;
  bgmRunning: boolean;
};

export type PlaytestPersonaEntry = {
  persona: 'idle' | 'masher' | 'edge_sweeper' | 'hesitant';
  passed: boolean;
  consoleErrors: string[];
  finiteState: boolean;
  overflowClean: boolean;
  responsive?: boolean;
  detail: string;
};

export type PlaytestPersonaReport = {
  passedCount: number;
  totalCount: number;
  personas: PlaytestPersonaEntry[];
};

export function normalizePlaytestQuery(query: unknown): URLSearchParams {
  const out = new URLSearchParams();
  if (query === undefined || query === null || query === '') return out;
  if (typeof query === 'string') {
    const trimmed = query.trim().replace(/^\?/, '');
    if (trimmed.length > 500) throw new GameError('query must be at most 500 characters', 400, 'GAME_SCRIPT_INVALID', false);
    const parsed = new URLSearchParams(trimmed);
    for (const [k, v] of parsed.entries()) out.set(k, v);
    return out;
  }
  if (typeof query === 'object' && !Array.isArray(query)) {
    const entries = Object.entries(query as Record<string, unknown>);
    if (entries.length > 20) throw new GameError('query supports at most 20 parameters', 400, 'GAME_SCRIPT_INVALID', false);
    for (const [key, value] of entries) {
      if (value === undefined || value === null) continue;
      if (!/^[a-zA-Z0-9_.-]{1,40}$/.test(key)) throw new GameError(`Invalid query key "${key}"`, 400, 'GAME_SCRIPT_INVALID', false);
      const str = String(value);
      if (str.length > 200) throw new GameError(`Query value for "${key}" is too long`, 400, 'GAME_SCRIPT_INVALID', false);
      out.set(key, str);
    }
    return out;
  }
  throw new GameError('query must be a query string or flat key-value object', 400, 'GAME_SCRIPT_INVALID', false);
}

export function inspectPlayableAdCompliance(
  sources: Map<string, string>,
  indexHtml: string,
): { diagnostics: { path: string; message: string }[]; warnings: string[] } {
  const diagnostics: { path: string; message: string }[] = [];
  const warnings: string[] = [];
  const rules: Array<{ label: string; re: RegExp; hint: string }> = [
    { label: 'localStorage', re: /\blocalStorage\b/, hint: 'Playable ads must not use localStorage (use in-memory state only).' },
    { label: 'sessionStorage', re: /\bsessionStorage\b/, hint: 'Playable ads must not use sessionStorage (use in-memory state only).' },
    { label: 'document.cookie', re: /\bdocument\.cookie\b/, hint: 'Playable ads must not read or write cookies.' },
    { label: 'blocking dialog', re: /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/, hint: 'Playable ads must not call alert/confirm/prompt.' },
    { label: 'page navigation', re: /\blocation\.(?:href\s*=|reload\s*\(|assign\s*\(|replace\s*\()/, hint: 'Playable ads must not redirect or reload; replay is an in-memory reset.' },
  ];
  const checkSource = (relPath: string, raw: string) => {
    const cleaned = relPath.endsWith('.html') ? raw : stripJsComments(raw);
    for (const rule of rules) {
      if (rule.re.test(cleaned)) {
        diagnostics.push({ path: relPath, message: `Playable-ad compliance violation (${rule.label}): ${rule.hint}` });
      }
    }
  };
  if (indexHtml) checkSource('index.html', indexHtml);
  for (const [relPath, src] of sources.entries()) {
    if (relPath === 'kits/PlayableShell.js') continue;
    checkSource(relPath, src);
  }
  const combined = `${indexHtml}\n${[...sources.values()].join('\n')}`;
  if (!/openStore|PlayableShell|data-cta|cta-end|__omCta/i.test(combined)) {
    warnings.push('Playable ad does not appear to wire a store CTA hook (openStore / PlayableShell / data-cta).');
  }
  return { diagnostics, warnings };
}

export const TERMINAL_GAME_PHASES = ['win', 'loss', 'over', 'won', 'lost'] as const;

export function isTerminalGameState(state: { result?: unknown; phase?: unknown } | null | undefined): boolean {
  return Boolean(state?.result || (typeof state?.phase === 'string' && (TERMINAL_GAME_PHASES as readonly string[]).includes(state.phase)));
}

export function gamePlaytestAssertions(input: {
  before:any;
  after:any;
  clients:number;
  script:GameBrowserAction[];
  mobile:{width:number;height:number;scrollWidth:number;overflowElements?:string[]};
  movementThreshold?:number;
  expectedPhase?:string;
  autoJoin?:{joined:boolean;elapsedMs:number|null};
  selfTests?:unknown;
  requireSelfTests?:boolean;
  visualCheck?:PlaytestVisualCheck;
  criticalAssetFailures?:Array<{url:string;error:string;resourceType?:string}>;
  containerAudit?:PlaytestContainerAudit;
  audioAudit?:PlaytestAudioAudit;
  personaReport?:PlaytestPersonaReport;
}) {
  const state=input.after?.state,players=state?.players;
  const count=players&&typeof players==='object'?Object.values(players).filter((p:any)=>p?.connected!==false).length:0;
  const self=state?.selfId,before=input.before?.state?.players?.[self],after=players?.[self];
  const scripted=input.script.some(a=>a.type==='key'&&/^(?:[wasdWASD]|Arrow(?:Up|Down|Left|Right))$/.test(a.key));
  const distance=before&&after&&[before.x,before.z,after.x,after.z].every(Number.isFinite)?Math.hypot(after.x-before.x,after.z-before.z):null;
  const phase=state?.result??state?.phase,expected=input.expectedPhase??'active game phase';
  const qualityAssertions: Array<{ name: string; passed: boolean; skipped?: boolean; expected: string; actual: unknown; reason?: string }> = [];
  if (input.criticalAssetFailures !== undefined) {
    const failed = input.criticalAssetFailures.length > 0;
    qualityAssertions.push({
      name: 'criticalAssetsLoaded',
      passed: !failed,
      expected: 'zero same-origin core asset load failures',
      actual: input.criticalAssetFailures.map(f => `${f.error} ${f.url}`),
      ...(failed ? { reason: `Critical same-origin asset failed to load: ${input.criticalAssetFailures.slice(0, 3).map(f => `${f.error} ${f.url}`).join('; ')}` } : {}),
    });
  }
  if (input.visualCheck) {
    const v = input.visualCheck;
    qualityAssertions.push({
      name: 'nonBlankScreen',
      passed: !v.blankScreen,
      expected: `dominant uniform color ratio <= ${(BLANK_SCREEN_UNIFORMITY_THRESHOLD * 100).toFixed(1)}%`,
      actual: { dominantRatio: +v.dominantRatio.toFixed(4), dominantColor: v.dominantColor },
      ...(v.blankScreen ? { reason: `Screen is blank/monochrome (${(v.dominantRatio * 100).toFixed(2)}% uniform ${v.dominantColor})` } : {}),
    });
    const activityObserved = v.hasVisualChange || v.stateChanged;
    if (!v.explicitInputsRun && !activityObserved) {
      qualityAssertions.push({
        name: 'visualActivity',
        passed: true,
        skipped: true,
        expected: 'visual or state change when scripted inputs run (static idle allowed without inputs)',
        actual: { hasVisualChange: v.hasVisualChange, changedPixels: v.changedPixels, stateChanged: v.stateChanged, explicitInputsRun: false },
        reason: 'Screen is non-blank and static while no scripted inputs were run',
      });
    } else {
      qualityAssertions.push({
        name: 'visualActivity',
        passed: activityObserved,
        expected: 'visual pixel change or __omGame state change in response to scripted inputs',
        actual: { hasVisualChange: v.hasVisualChange, changedPixels: v.changedPixels, changedRatio: +v.changedRatio.toFixed(4), stateChanged: v.stateChanged, explicitInputsRun: v.explicitInputsRun },
        ...(activityObserved ? {} : { reason: 'Scripted inputs produced neither visual pixel change nor __omGame state change' }),
      });
    }
  }
  return [
    ...(input.autoJoin?[{name:'autoJoin',passed:input.autoJoin.joined&&input.autoJoin.elapsedMs!==null&&input.autoJoin.elapsedMs<=5000,expected:'joined within 5000ms without clicks or typing',actual:input.autoJoin,reason:input.autoJoin.joined?undefined:'No joined socket message or authoritative self player before inputs'}]:[]),
    {name:'playerCount',passed:count===input.clients,expected:input.clients,actual:count,reason:state?undefined:'Missing authoritative __omGame state'},
    {name:'phase',passed:input.expectedPhase?phase===input.expectedPhase:['breather','combat','playing','explore','sandbox',...TERMINAL_GAME_PHASES].includes(phase),expected,actual:phase??null},
    // movementThreshold 0 marks a game with no moving player (tap puzzles, pull-the-pin). Movement is then not asserted, and the
    // record says so; authoritative state is still required, so a missing hook or selfId fails instead of passing silently.
    input.movementThreshold===0
      ?{name:'scriptedMovement',passed:Boolean(state&&self),skipped:true,expected:'movement not asserted (threshold 0)',actual:distance,reason:state&&self?undefined:'Missing authoritative __omGame state or selfId'}
      :{name:'scriptedMovement',passed:scripted&&distance!==null&&distance>(input.movementThreshold??.5),expected:`net displacement > ${input.movementThreshold??.5} world units`,actual:distance,reason:scripted?(distance===null?'Missing selfId or authoritative coordinates':undefined):'No directional key input was scripted'},
    {name:'mobileHorizontalOverflow',passed:input.mobile.width===390&&input.mobile.height===844&&input.mobile.scrollWidth<=391&&!(input.mobile.overflowElements?.length),expected:'390x844 viewport without horizontal overflow',actual:input.mobile},
    ...qualityAssertions,
    ...(input.containerAudit ? [
      ...(input.containerAudit.mraidDualGate ? [{
        name: 'container:dualGate',
        passed: input.containerAudit.mraidDualGate.passed,
        expected: 'MRAID stays paused until both ready and viewableChange(true)',
        actual: input.containerAudit.mraidDualGate,
        ...(input.containerAudit.mraidDualGate.passed ? {} : { reason: input.containerAudit.mraidDualGate.detail }),
      }] : []),
      {
        name: 'container:backgroundFreeze',
        passed: input.containerAudit.backgroundFreeze.passed,
        expected: 'game freezes and resumes cleanly on visibilitychange + blur/focus',
        actual: input.containerAudit.backgroundFreeze,
        ...(input.containerAudit.backgroundFreeze.passed ? {} : { reason: input.containerAudit.backgroundFreeze.detail }),
      },
    ] : []),
    ...(input.audioAudit ? [
      {
        name: 'audio:silentBeforeGesture',
        passed: !input.audioAudit.preGestureRunning,
        expected: 'AudioContext remains silent/suspended prior to first user gesture',
        actual: { preGestureRunning: input.audioAudit.preGestureRunning, contextsCreated: input.audioAudit.contextsCreated },
        ...(input.audioAudit.preGestureRunning ? { reason: 'AudioContext became running before the first user gesture' } : {}),
      },
      {
        name: 'audio:noHardClip',
        passed: input.audioAudit.clippedSamples === 0 && input.audioAudit.peakLinear < 0.995,
        expected: 'zero hard-clipped Web Audio samples (peakLinear < 0.995)',
        actual: { peakLinear: input.audioAudit.peakLinear, peakDb: input.audioAudit.peakDb, clippedSamples: input.audioAudit.clippedSamples },
        ...(input.audioAudit.clippedSamples > 0 || input.audioAudit.peakLinear >= 0.995 ? { reason: `Audio clipped (${input.audioAudit.clippedSamples} samples, peak ${input.audioAudit.peakDb} dB)` } : {}),
      },
      {
        name: 'audio:singleContextBudget',
        passed: input.audioAudit.contextsCreated <= 2,
        expected: 'at most 2 AudioContext instances created across run/replay',
        actual: input.audioAudit.contextsCreated,
        ...(input.audioAudit.contextsCreated > 2 ? { reason: `Leaked ${input.audioAudit.contextsCreated} AudioContext instances` } : {}),
      },
    ] : []),
    ...(input.personaReport ? input.personaReport.personas.map(p => ({
      name: `persona:${p.persona}`,
      passed: p.passed,
      expected: 'zero console errors, finite state, and clean viewport under synthetic persona',
      actual: { consoleErrors: p.consoleErrors.length, finiteState: p.finiteState, overflowClean: p.overflowClean, ...(p.responsive !== undefined ? { responsive: p.responsive } : {}) },
      ...(p.passed ? {} : { reason: p.detail }),
    })) : []),
    ...normalizeKinematicsAssertions(input.after?.stats?.kinematics),
    ...normalizeSelfTestAssertions(input.selfTests, input.requireSelfTests),
  ];
}

export function gameTrailerComposition(game: Pick<GameCard,'title'|'description'|'controls'|'genre'|'multiplayer'|'i18n'|'orientation'>, clips: string[], cover: string, options: { withAudio?: boolean; mode?: 'default' | 'playable_fail_close' } = {}) {
  if(clips.length<2||clips.length>3)throw new GameError('A trailer requires 2–3 gameplay clips');
  clips.forEach(cleanGamePath);cleanGamePath(cover);
  const { width, height } = gameViewportFor(game);
  const portrait = height > width;
  const cardPad = portrait ? 64 : 100;
  const maxTextW = width - cardPad * 2;
  const escape=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  const title=game.i18n?.['zh-CN']?.title||game.title,description=game.i18n?.['zh-CN']?.description||game.description,controls=game.i18n?.['zh-CN']?.controls||game.controls||'WASD / arrows · Space · click / tap';
  const clipDuration=clips.length===3?4.5:5;
  const endStart=3+clips.length*clipDuration,duration=endStart+2.5;
  const captions = options.mode === 'playable_fail_close'
    ? ['Instant first touch', 'So close — one move away!', 'Can you beat it?']
    : [gameGenreLabels[game.genre],description.slice(0,100),game.multiplayer?'Join the team':'Find your rhythm'];
  const composition={title,width,height,fps:30,duration,cover,mode:options.mode??'default',withAudio:Boolean(options.withAudio),segments:[{kind:'title',start:0,duration:3},...clips.map((src,i)=>({kind:'gameplay',src,start:3+i*clipDuration,duration:clipDuration,caption:captions[i]})),{kind:'end',start:endStart,duration:2.5,caption:'Play now',controls}]};
  const muteAttr = options.withAudio ? '' : ' muted';
  const videos=clips.map((src,i)=>`<video id="highlight-${i}" class="clip" src="${escape(src)}" data-start="${3+i*clipDuration}" data-duration="${clipDuration}" data-media-start="0" data-track-index="0"${muteAttr} playsinline style="position:absolute;inset:0;width:${width}px;height:${height}px;object-fit:cover"></video><div id="caption-${i}" class="clip caption" data-start="${3+i*clipDuration}" data-duration="${clipDuration}" data-track-index="2">${escape(captions[i])}</div>`).join('\n');
  // Multi-element cards are scenes. Their clocks are local to each mount, not root time.
  const card=(id:string,seconds:number,content:string,animation:string)=>`<template>
<style>
#${id}{position:absolute;inset:0;box-sizing:border-box;padding:${cardPad}px;display:flex;flex-direction:column;justify-content:center;overflow:hidden;background:${id==='title-card'?'linear-gradient(90deg,#132033 0%,#132033cc 65%,#13203366 100%)':'#132033'};color:#edf4ff;font-family:system-ui,sans-serif}
#${id} h1{font-size:${portrait?56:76}px;line-height:1.1;margin:0 0 24px;max-width:${maxTextW}px;overflow-wrap:anywhere}
#${id} p{font-size:${portrait?24:28}px;max-width:${maxTextW}px;overflow-wrap:anywhere}
#${id} strong{font-size:${portrait?52:68}px;color:#78daff}
</style>
<div id="${id}" data-composition-id="${id}" data-width="${width}" data-height="${height}" data-duration="${seconds}">${content}</div>
<script>const tl=gsap.timeline({paused:true});${animation}window.__timelines=window.__timelines||{};window.__timelines['${id}']=tl;</script>
</template>`;
  const titleCard=card('title-card',3,`<h1 id="title-text">${escape(title)}</h1><p>${escape(description.slice(0,160))}</p>`,"tl.fromTo('#title-text',{opacity:0,y:24},{opacity:1,y:0,duration:.4},.1);");
  const endCard=card('end-card',2.5,`<strong id="end-cta">Play now</strong><p>${escape(title)}</p><p>${escape(controls.slice(0,300))}</p>`,"tl.fromTo('#end-cta',{opacity:0},{opacity:1,duration:.3},0);");
  const mount=(id:string,start:number,seconds:number)=>`<div id="${id}" class="clip" data-composition-id="${id}" data-composition-src="compositions/${id}.html" data-start="${start}" data-duration="${seconds}" data-track-index="1" data-width="${width}" data-height="${height}" style="position:absolute;inset:0;z-index:1"></div>`;
  const html=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escape(title)} · Trailer</title><script src="assets/gsap.min.js"></script><style>body{margin:0}#game-trailer{position:relative;width:${width}px;height:${height}px;overflow:hidden;background:#132033;color:#edf4ff;font-family:system-ui,sans-serif}.caption{position:absolute;left:${portrait?36:48}px;bottom:48px;max-width:${portrait?width-72:1100}px;padding:14px 24px;background:#132033;font-size:${portrait?26:30}px;border-radius:12px;overflow-wrap:anywhere}</style></head><body><main id="game-trailer" data-composition-id="game-trailer" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}" data-fps="30"><img id="cover" class="clip" src="${escape(cover)}" data-start="0" data-duration="3" data-track-index="0" style="position:absolute;inset:0;width:${width}px;height:${height}px;object-fit:cover">${mount('title-card',0,3)}${videos}${mount('end-card',endStart,2.5)}</main><script>const timeline=gsap.timeline({paused:true});${clips.map((_,i)=>`timeline.fromTo('#caption-${i}',{y:16},{y:0,duration:.2},${3+i*clipDuration});`).join('')}window.__timelines=window.__timelines||{};window.__timelines['game-trailer']=timeline;</script></body></html>`;
  const files=[{path:'index.html',content:html},{path:'compositions/title-card.html',content:titleCard},{path:'compositions/end-card.html',content:endCard},{path:'trailer.json',content:JSON.stringify(composition,null,2)}];
  return {composition,html,files};
}
const activeGameTrailers = new Map<string,{runId:string;promise:Promise<void>}>();
type StoredTrailer = GameTrailer & {runId:string;ownerPid?:number};
function trailerOwnerAlive(pid:number|undefined){if(pid===undefined||!Number.isInteger(pid)||pid<=0)return false;try{process.kill(pid,0);return true;}catch(error){return (error as NodeJS.ErrnoException).code==='EPERM';}}
const trailerRunning = (status:GameTrailerStatus)=>['recording','composing','rendering'].includes(status);
const publicTrailer = ({runId:_runId,ownerPid:_ownerPid,...job}:StoredTrailer):GameTrailer=>job;
export function trailerTransition(previous:GameTrailerStatus,next:GameTrailerStatus) {
  return next==='failed'&&trailerRunning(previous)||({recording:'composing',composing:'rendering',rendering:'ready'} as Record<string,string>)[previous]===next;
}

/** Wait for async loading screens (phase==="loading" or disabled #start) before starting play. */
async function waitForGameReady(page: Pick<Page, 'evaluate' | 'waitForFunction'>, waitForReadyMs = 10000) {
  if (waitForReadyMs <= 0) return;
  const needsWait = await page.evaluate(() => {
    const hook = (window as any).__omGame;
    const state = typeof hook?.getState === 'function' ? hook.getState() : typeof hook?.state === 'function' ? hook.state() : undefined;
    if (state?.phase === 'loading') return true;
    const btn = document.querySelector('#start, #play, [data-action="start"]') as HTMLButtonElement | null;
    return Boolean(btn && btn.disabled);
  }).catch(() => false);
  if (!needsWait) return;
  await page.waitForFunction(() => {
    const hook = (window as any).__omGame;
    const state = typeof hook?.getState === 'function' ? hook.getState() : typeof hook?.state === 'function' ? hook.state() : undefined;
    if (state?.phase === 'loading') return false;
    const btn = document.querySelector('#start, #play, [data-action="start"]') as HTMLButtonElement | null;
    return !(btn && btn.disabled);
  }, { timeout: waitForReadyMs }).catch(() => {});
}

const GAME_START_SELECTOR = '#start:not([disabled]), #play:not([disabled]), [data-action="start"]:not([disabled]), #start-btn:not([disabled]), #startBtn:not([disabled]), #play-btn:not([disabled]), #playBtn:not([disabled])';
const GAME_DOM_ROOT_SELECTOR = '#app, #root, main, svg';

function detectVisibleGameSurface(startSelector: string, domSelector: string, allowStart: boolean, allowDom: boolean): 'primary' | 'start' | 'dom' | null {
  const isVisible = (el: Element | null, minSize = 1) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < minSize || rect.height < minSize) return false;
    let current: Element | null = el;
    while (current) {
      const style = getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity || '1') <= 0) return false;
      current = current.parentElement;
    }
    return true;
  };
  for (const el of document.querySelectorAll('canvas, #game')) if (isVisible(el, 1)) return 'primary';
  if (allowStart) {
    for (const el of document.querySelectorAll(startSelector)) if (isVisible(el, 1)) return 'start';
    if ((window as any).__omGame) return 'start';
  }
  if (allowDom) {
    for (const el of document.querySelectorAll(domSelector)) {
      if (!isVisible(el, 100)) continue;
      if (el.tagName.toLowerCase() === 'svg' || el.childElementCount > 0 || (el.textContent || '').trim().length > 0) return 'dom';
    }
  }
  return null;
}

async function selectVisibleCaptureTarget(page: Page): Promise<{ target: ElementHandle<Element>; fallback: boolean } | null> {
  const handle = await page.evaluateHandle((domSelector: string) => {
    const isVisible = (el: Element | null, minSize = 1) => {
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width < minSize || rect.height < minSize) return false;
      let current: Element | null = el;
      while (current) {
        const style = getComputedStyle(current);
        if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity || '1') <= 0) return false;
        current = current.parentElement;
      }
      return true;
    };
    let bestCanvas: Element | null = null;
    let bestArea = 0;
    for (const canvas of document.querySelectorAll('canvas')) {
      if (!isVisible(canvas, 1)) continue;
      const rect = canvas.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        bestCanvas = canvas;
      }
    }
    if (bestCanvas) return { el: bestCanvas, fallback: false };
    const gameRoot = document.querySelector('#game');
    if (isVisible(gameRoot, 1)) return { el: gameRoot, fallback: false };
    for (const el of document.querySelectorAll(domSelector)) {
      if (!isVisible(el, 100)) continue;
      if (el.tagName.toLowerCase() === 'svg' || el.childElementCount > 0 || (el.textContent || '').trim().length > 0) {
        return { el, fallback: true };
      }
    }
    return null;
  }, GAME_DOM_ROOT_SELECTOR);
  try {
    const elProperty = await handle.getProperty('el').catch(() => null);
    const target = (elProperty?.asElement() ?? null) as ElementHandle<Element> | null;
    if (!target) {
      if (elProperty) await elProperty.dispose();
      return null;
    }
    const fallbackProperty = await handle.getProperty('fallback').catch(() => null);
    const fallback = Boolean(fallbackProperty ? await fallbackProperty.jsonValue().catch(() => false) : false);
    if (fallbackProperty) await fallbackProperty.dispose();
    return { target, fallback };
  } finally {
    await handle.dispose();
  }
}

export const GAME_DEFAULT_READY_TIMEOUT_MS = 10_000;
export const GAME_3D_READY_TIMEOUT_MS = 15_000;
export const GAME_RECORDING_READY_TIMEOUT_MS = 12_000;

/** Resolve headless browser readiness timeouts, giving 3D/WebGL and trailer recording extra headroom under SwiftShader. */
export function gameReadinessTimeouts(
  game: Pick<GameCard, 'style'> | null | undefined,
  requestedWaitForReadyMs?: number,
): {
  waitForReadyMs: number;
  rootTimeoutMs: number;
  startTimeoutMs: number;
  hookStateTimeoutMs: number;
  recordingSelectorTimeoutMs: number;
} {
  const is3d = game?.style === '3d';
  const defaultReady = is3d ? GAME_3D_READY_TIMEOUT_MS : GAME_DEFAULT_READY_TIMEOUT_MS;
  const waitForReadyMs = requestedWaitForReadyMs ?? defaultReady;
  const rootTimeoutMs = Math.max(is3d ? GAME_RECORDING_READY_TIMEOUT_MS : 8_000, Math.min(waitForReadyMs || defaultReady, GAME_3D_READY_TIMEOUT_MS));
  const startTimeoutMs = is3d ? GAME_RECORDING_READY_TIMEOUT_MS : 5_000;
  const hookStateTimeoutMs = is3d ? GAME_RECORDING_READY_TIMEOUT_MS : 5_000;
  const recordingSelectorTimeoutMs = is3d ? GAME_3D_READY_TIMEOUT_MS : GAME_RECORDING_READY_TIMEOUT_MS;
  return { waitForReadyMs, rootTimeoutMs, startTimeoutMs, hookStateTimeoutMs, recordingSelectorTimeoutMs };
}

/** Shared start convention for isolated playtests, covers and trailer recording. */
export async function startGameBrowserPage(
  page: Pick<Page, '$' | 'evaluate' | 'waitForFunction' | 'keyboard' | 'mouse'>,
  recording = false,
  viewport: Pick<GameViewport, 'width' | 'height'> = LANDSCAPE_GAME_VIEWPORT,
  timeoutMs?: number,
): Promise<{ autoStarted: boolean; autoStartTimedOut: boolean }> {
  const effectiveTimeoutMs = timeoutMs ?? (recording ? GAME_RECORDING_READY_TIMEOUT_MS : 5000);
  const initialTick = await page.evaluate(() => {
    const hook = (window as any).__omGame;
    const state = typeof hook?.getState === 'function' ? hook.getState() : typeof hook?.state === 'function' ? hook.state() : undefined;
    return state?.tick ?? hook?.getStats?.()?.tick ?? null;
  });
  let clicked = false;
  const startCandidates = typeof (page as any).$$ === 'function'
    ? await (page as any).$$(GAME_START_SELECTOR)
    : [await page.$(GAME_START_SELECTOR)].filter(Boolean);
  for (const start of startCandidates) {
    const visible = typeof start.evaluate === 'function'
      ? await start.evaluate((el: Element) => {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        let current: Element | null = el;
        while (current) {
          const style = getComputedStyle(current);
          if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity || '1') <= 0) return false;
          current = current.parentElement;
        }
        return true;
      }).catch(() => false)
      : true;
    if (!visible) continue;
    try {
      await start.click();
      clicked = true;
      break;
    } catch {
      // Button disappeared or became covered; fall through to the next visible button or hook.
    }
  }
  if (!clicked) {
    const started = await page.evaluate(async () => {
      const hook = (window as any).__omGame;
      if (typeof hook?.start === 'function') {
        hook.start();
        return true;
      }
      if (typeof hook?.sendAction === 'function') {
        const state = typeof hook.getState === 'function' ? hook.getState() : typeof hook.state === 'function' ? hook.state() : undefined;
        const phase = state?.phase;
        if (['title', 'menu', 'idle', 'ready'].includes(phase)) {
          try {
            await hook.sendAction({ type: 'start' });
            return true;
          } catch {
            return false;
          }
        }
      }
      return false;
    });
    if (!started && recording) {
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      await page.mouse.click(Math.round(viewport.width / 2), Math.round(viewport.height / 2));
    }
  }
  try {
    await page.waitForFunction((tick: number | null, terminalPhases: readonly string[]) => {
      const hook = (window as any).__omGame;
      if (!hook) return true; // Legacy games have no authoritative startup observation.
      const hasState = typeof hook.getState === 'function' || typeof hook.state === 'function';
      if (!hasState && typeof hook.getStats !== 'function') return true;
      const state = typeof hook.getState === 'function' ? hook.getState() : typeof hook.state === 'function' ? hook.state() : undefined;
      const current = state?.tick ?? hook.getStats?.()?.tick;
      if (tick !== null && typeof current === 'number') return current > tick;
      const phases = Array.isArray(terminalPhases) ? terminalPhases : ['win', 'loss', 'over', 'won', 'lost'];
      return state?.running === true || ['playing', 'running', 'explore', 'sandbox', ...phases].includes(state?.phase);
    }, { timeout: effectiveTimeoutMs }, initialTick, [...TERMINAL_GAME_PHASES]);
    return { autoStarted: true, autoStartTimedOut: false };
  } catch {
    if (recording) {
      throw new GameError(`Game did not enter an active playing state within ${effectiveTimeoutMs}ms for trailer recording`, 504, 'GAME_START_TIMEOUT', false);
    }
    return { autoStarted: false, autoStartTimedOut: true };
  }
}

type StoredGame = GameCard & {
  rawPrompt?: string;
  kit?: 'coop-3d' | 'arcade-2d' | 'starter';
  pristineTemplateCopy?: boolean;
  selfTestVerification?: { checkId: string; passed: boolean };
  metadataEdited?: boolean;
  originSurface?: 'studio' | 'external_mcp';
  sidebarHidden?: boolean;
};
function assertGameSelfTestsPassed(game: StoredGame) {
  if (game.selfTestVerification?.passed === false) {
    throw new GameError('Pass playtest with requireSelfTests=true on the changed game before delivering it. Fix any failed checks and rerun playtest.', 409, 'GAME_SELF_TEST_FAILED', false);
  }
}

type GameMetaPatch = Pick<Partial<GameCard>, 'title' | 'description' | 'controls' | 'cover' | 'i18n' | 'genre' | 'style' | 'setting' | 'orientation' | 'playableAd'> & { ads?: GameAdsManifest | null };
type Viewer = { plays: number; reaction: -1 | 0 | 1; favorite: boolean };

function syncLocalizedTitles(game: StoredGame) {
  for (const translation of Object.values(game.i18n ?? {})) {
    if (translation.title !== undefined) translation.title = game.title;
  }
}

// A generated client can set document.title from its translations during startup.
const restoreGameTitleOnLoad = `<script data-openmotion-game-title>
(() => {
  const title = document.currentScript.previousElementSibling.textContent;
  window.addEventListener('load', () => setTimeout(() => { document.title = title; }), { once: true });
})();
</script>`;

async function setGameDocumentTitle(html: string, title: string, runtimeRoot: string) {
  const runtimeRequire = createRequire(path.join(runtimeRoot, 'package.json'));
  const manifest = runtimeRequire.resolve('@hyperframes/parsers/package.json');
  const pkg = JSON.parse(await readFile(manifest, 'utf8'));
  const source = path.join(path.dirname(manifest), pkg.exports['./html-attribute-spans'].import);
  const { scanHtmlOpeningTags } = await import(pathToFileURL(source).href) as typeof import('@hyperframes/parsers/html-attribute-spans');
  const tags = scanHtmlOpeningTags(html);
  const headEnd = tags.find(tag => ['body', 'svg', 'template', 'noscript'].includes(tag.name))?.start ?? html.length;
  const existing = tags.find(tag => tag.name === 'title' && tag.start < headEnd);
  const escaped = escapeHtml(title);
  if (existing && existing.rawTextEnd !== null) {
    const closing = /^<\/title\s*>/i.exec(html.slice(existing.rawTextEnd))?.[0];
    if (closing) {
      const suffix = html.slice(existing.rawTextEnd + closing.length);
      const authoredSuffix = suffix.startsWith(restoreGameTitleOnLoad) ? suffix.slice(restoreGameTitleOnLoad.length) : suffix;
      return html.slice(0, existing.end) + escaped + closing + restoreGameTitleOnLoad + authoredSuffix;
    }
  }
  const offset = tags.find(tag => tag.name === 'head' && tag.start < headEnd)?.end
    ?? tags.find(tag => tag.name === 'html' && tag.start < headEnd)?.end
    ?? (html.match(/^\s*<!doctype[^>]*>/i)?.[0].length ?? (html.startsWith('\uFEFF') ? 1 : 0));
  return html.slice(0, offset) + `<title>${escaped}</title>` + restoreGameTitleOnLoad + html.slice(offset);
}

const cocosChunkGuardScript = `<script data-om-cocos-chunk-guard="1">(() => {
  const sys = typeof System !== 'undefined' ? System : null;
  if (!sys || sys.__omChunkGuard) return;
  sys.__omChunkGuard = true;
  const proto = Object.getPrototypeOf(sys);
  if (!proto || typeof proto.register !== 'function' || typeof proto.instantiate !== 'function') return;
  const origRegister = proto.register;
  const origInstantiate = proto.instantiate;
  const waiters = new Map();
  proto.register = function (name) {
    const res = origRegister.apply(this, arguments);
    if (typeof name === 'string' && name.indexOf('chunks://') === 0) {
      const pending = waiters.get(name);
      if (pending && pending.length) {
        waiters.delete(name);
        const reg = this.registerRegistry && this.registerRegistry[name];
        if (this.registerRegistry && reg) this.registerRegistry[name] = null;
        for (let i = 0; i < pending.length; i++) pending[i](reg);
      }
    }
    return res;
  };
  proto.instantiate = function (url, parent) {
    if (typeof url === 'string' && url.indexOf('chunks://') === 0 && (!this.registerRegistry || !this.registerRegistry[url])) {
      const self = this;
      return new Promise((resolve, reject) => {
        let settled = false;
        const done = reg => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (reg) resolve(reg);
          else Promise.resolve().then(() => origInstantiate.call(self, url, parent)).then(resolve, reject);
        };
        const timer = setTimeout(() => {
          const list = waiters.get(url);
          if (list) {
            const idx = list.indexOf(done);
            if (idx >= 0) list.splice(idx, 1);
            if (!list.length) waiters.delete(url);
          }
          done(null);
        }, 8000);
        const list = waiters.get(url) || [];
        list.push(done);
        waiters.set(url, list);
      });
    }
    return origInstantiate.call(this, url, parent);
  };
})();</script>`;

/** Inject a lightweight SystemJS wait-guard so cross-bundle Cocos chunks:/// modules resolve reliably out of order. */
export function injectCocosChunkGuardHtml(payload: Buffer): Buffer {
  const html = payload.toString('utf8');
  if (html.includes('data-om-cocos-chunk-guard')) return payload;
  const match = /<script\b[^>]*\bsrc=["'][^"']*system\.bundle\.js["'][^>]*>\s*<\/script>/i.exec(html);
  if (!match) return payload;
  const insertAt = match.index + match[0].length;
  return Buffer.from(html.slice(0, insertAt) + cocosChunkGuardScript + html.slice(insertAt), 'utf8');
}

/** Check whether a stored project-relative cover file satisfies the target orientation dimensions. */
async function storedCoverMatchesOrientation(
  dir: string,
  cover: string | null | undefined,
  orientation: 'landscape' | 'portrait',
): Promise<boolean> {
  if (!cover || /^(?:[a-z]+:|\/)/i.test(cover)) return true;
  try {
    const target = await safeFile(dir, cover);
    if (!(await lstat(target)).isFile()) return false;
    assertGameCoverSize(gameCoverDimensions(await readFile(target), path.extname(cover)), orientation);
    return true;
  } catch {
    return false;
  }
}

export class GameProjects {
  root: string;
  templates: string;
  kits: string;
  /**
   * Where npm dependencies (puppeteer-core, hyperframes, gsap) are installed. Packaged builds ship without node_modules
   * and install them under the data directory (ensureRuntime), so callers pass that root; source checkouts fall back
   * to the plugin root. Native components stay under the plugin root either way.
   */
  runtimeRoot: string = pluginRoot;
  private pending: Promise<unknown> = Promise.resolve();
  private readonly hosted: HostedGameTemplates;
  private readonly fallbackHosted?: HostedGameTemplates;
  private readonly prismEnvironment?: string;
  private prismRefresh?: Promise<string>;
  private prismIssues: GameCatalogIssue[] = [];
  private prismRefreshAt = 0;
  private prismFailureCount = 0;
  private prismFallbackActive = false;
  private readonly prewarmQueue: string[] = [];
  private readonly prewarmQueued = new Set<string>();
  private readonly prewarmActive = new Set<string>();
  private readonly prewarmDone = new Set<string>();
  private readonly isolatedTemplateCache = new Map<string, boolean>();
  private foregroundActiveCount = 0;
  constructor(workspace: string, templates = process.env.OPENGAME_PRISM_TEMPLATE_DIR || templatesRoot, kits = kitsRoot) {
    this.root = path.resolve(workspace, 'games'); this.templates = templates; this.kits = kits;
    this.prismEnvironment = templates === templatesRoot ? process.env.OPENGAME_PRISM_ENV : undefined;
    const cacheDir = path.resolve(workspace, 'game-template-cache');
    const indexRoot = this.prismEnvironment ? path.join(this.root, '.prism', 'games') : templates;
    this.hosted = new HostedGameTemplates(path.join(indexRoot, '..', 'game-downloads.json'), cacheDir, { usePrismBundleIndex: !this.prismEnvironment });
    if (this.prismEnvironment) {
      this.fallbackHosted = new HostedGameTemplates(path.join(templates, '..', 'game-downloads.json'), cacheDir, { usePrismBundleIndex: false });
    }
  }
  private activeHosted(): HostedGameTemplates {
    return this.prismFallbackActive && this.fallbackHosted ? this.fallbackHosted : this.hosted;
  }
  private static prismRetryBackoffMs(failures: number): number {
    return Math.min(300_000, 15_000 * 2 ** Math.min(4, Math.max(0, failures - 1)));
  }
  private templateDirectory(): Promise<string> {
    if (!this.prismEnvironment) return Promise.resolve(this.templates);
    if (!this.prismRefresh || Date.now() >= this.prismRefreshAt) {
      this.prismRefreshAt = Infinity;
      this.prismRefresh = syncPrismGameTemplates(this.prismEnvironment, path.join(this.root, '.prism'))
        .then(release => {
          if (release.issues.length) {
            this.prismFailureCount += 1;
            this.prismRefreshAt = Date.now() + GameProjects.prismRetryBackoffMs(this.prismFailureCount);
          } else {
            this.prismFailureCount = 0;
            this.prismRefreshAt = Date.now() + 60_000;
          }
          this.prismIssues = release.issues;
          this.prismFallbackActive = false;
          return release.templates;
        }, error => {
          this.prismFailureCount += 1;
          this.prismRefreshAt = Date.now() + GameProjects.prismRetryBackoffMs(this.prismFailureCount);
          this.prismIssues = [{ id: 'templates', message: (error as Error).message }];
          this.prismFallbackActive = true;
          return this.templates;
        });
    }
    return this.prismRefresh;
  }
  private async runForegroundTemplateDownload<T>(task: () => Promise<T>): Promise<T> {
    this.foregroundActiveCount += 1;
    try {
      return await task();
    } finally {
      this.foregroundActiveCount = Math.max(0, this.foregroundActiveCount - 1);
      if (this.foregroundActiveCount === 0) {
        this.drainPrewarm();
      }
    }
  }
  /** Read non-blocking bundle download/extraction status for a game template. */
  async loadStatus(id: string): Promise<HostedTemplateLoadStatus> {
    const card = await this.locateCard(id);
    if (card.source !== 'template') {
      return {
        id: card.resolvedId,
        phase: 'cached',
        downloadedBytes: 0,
        totalBytes: 0,
        bytesPerSec: 0,
        attempt: 0,
        cached: true,
      };
    }
    return this.activeHosted().getStatus(card.resolvedId);
  }
  /** Abort and clear any active or failed bundle download so the next request starts fresh. */
  async resetLoad(id: string): Promise<boolean> {
    const card = await this.locateCard(id);
    if (card.source !== 'template') return false;
    return this.activeHosted().resetDownload(card.resolvedId);
  }
  /** Queue a template id for bounded non-blocking background materialization. */
  prewarm(id: string): void {
    try {
      idPart(id);
    } catch {
      return;
    }
    if (this.prewarmDone.has(id) || this.prewarmActive.has(id) || this.prewarmQueued.has(id)) {
      return;
    }
    if (this.prewarmQueue.length >= 8) {
      const dropped = this.prewarmQueue.shift();
      if (dropped) this.prewarmQueued.delete(dropped);
    }
    this.prewarmQueue.push(id);
    this.prewarmQueued.add(id);
    this.drainPrewarm();
  }
  private drainPrewarm(): void {
    while (this.foregroundActiveCount === 0 && this.prewarmActive.size < 1 && this.prewarmQueue.length > 0) {
      const nextId = this.prewarmQueue.shift()!;
      this.prewarmQueued.delete(nextId);
      this.prewarmActive.add(nextId);
      void this.locate(nextId)
        .then(() => {
          this.prewarmDone.add(nextId);
        })
        .catch(() => {
          /* Interactive play surfaces real load errors; ignore background prewarm failures. */
        })
        .finally(() => {
          this.prewarmActive.delete(nextId);
          this.drainPrewarm();
        });
    }
  }
  // Serialize mutations so concurrent requests cannot lose counts or race publication validation.
  mutate<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => { await this.ensureStorage(); return operation(); }); this.pending = result.catch(() => {}); return result;
  }
  private async ensureStorage() {
    await mkdir(this.root, { recursive: true });
    if ((await lstat(this.root)).isSymbolicLink()) throw new GameError('Symlink games storage');
    const state = await lstat(path.join(this.root, '.state.json')).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    if (state?.isSymbolicLink()) throw new GameError('Symlink viewer state');
  }
  private async locateCard(id: string, mineOnly = false) {
    idPart(id);
    const lower = id.toLowerCase();
    const templateCandidates = lower !== id ? [lower, id] : [id];
    for (const source of ['mine', 'template'] as const) {
      if (source === 'template' && mineOnly) continue;
      const root = source === 'mine' ? this.root : await this.templateDirectory();
      for (const candidate of source === 'template' ? templateCandidates : [id]) {
        if (source === 'template' && !isListedGameTemplate(candidate)) continue;
        const dir = path.join(root, candidate);
        try { await safeFile(dir, 'game.json'); return { dir, source, resolvedId: candidate }; }
        catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      }
    }
    throw new GameError('Game not found', 404, 'GAME_NOT_FOUND', false);
  }
  async locate(id: string, mineOnly = false) {
    const card = await this.locateCard(id, mineOnly);
    return card.source === 'template' ? { ...card, dir: await this.activeHosted().directory(card.resolvedId, card.dir) } : card;
  }
  /** Fast eligibility check for isolated template sub-resource requests without re-reading state/trailers. */
  async canPlayIsolatedTemplate(id: string): Promise<boolean> {
    const card = await this.locateCard(id);
    if (card.source !== 'template') return false;
    const cached = this.isolatedTemplateCache.get(card.dir);
    if (cached !== undefined) return cached;
    const stored = await jsonFile<StoredGame>(path.join(card.dir, 'game.json'));
    const allowed = !stored.multiplayer && !stored.external;
    this.isolatedTemplateCache.set(card.dir, allowed);
    return allowed;
  }
  private async buildCard(id: string, sharedState?: Record<string, Viewer>): Promise<GameCard> {
    if (!sharedState) await this.ensureStorage();
    const { dir, source, resolvedId } = await this.locateCard(id);
    const {
      rawPrompt: _rawPrompt,
      kit: _kit,
      trailer: _storedTrailer,
      pristineTemplateCopy: _pristineTemplateCopy,
      selfTestVerification: _selfTestVerification,
      metadataEdited: _metadataEdited,
      shareStats: _storedShareStats,
      originSurface: _originSurface,
      sidebarHidden: _sidebarHidden,
      mcpOrigin: rawMcpOrigin,
      ...stored
    } = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
    const mcpOrigin = sanitizeExternalMcpOrigin(rawMcpOrigin);
    // Prism uses a lowercase region tag; Studio uses the canonical spelling.
    if (stored.i18n?.['pt-br']) stored.i18n['pt-BR'] ??= stored.i18n['pt-br'];
    const inspectDir = source === 'template' ? (this.activeHosted().cachedDirectory?.(dir) ?? dir) : dir;
    const detectedEditableKind = await detectGameEditableKindFromDir(inspectDir).catch(() => null);
    const editableKind: GameEditableKind = detectedEditableKind ?? stored.editableKind ?? 'source';
    const state = sharedState ?? await jsonFile<Record<string, Viewer>>(path.join(this.root, '.state.json'), {});
    const viewer = (Object.hasOwn(state, resolvedId) ? state[resolvedId] : undefined) ?? { plays: 0, reaction: 0, favorite: false };
    const trailer=await this.readTrailer(resolvedId);
    const shareStats = source === 'mine' ? await readCachedWebPublishShareStats(path.dirname(this.root), 'game', resolvedId) : undefined;
    const remixState = normalizePersistedRemixState(stored.remixState) ?? undefined;
    return { ...stored, ...(mcpOrigin ? { mcpOrigin } : {}), ...(remixState ? { remixState } : { remixState: undefined }), editableKind, ...(trailer?{trailer}:{}), ...(shareStats ? { shareStats } : {}), remixOf: stored.remixOf ?? null, cover: stored.cover && !/^(?:[a-z]+:|\/)/i.test(stored.cover) ? `/api/games/${resolvedId}/play/${cleanGamePath(stored.cover)}` : stored.cover ?? null, id: resolvedId, source, playUrl: `/api/games/${resolvedId}/play/index.html`, plays: (stored.plays ?? 0) + viewer.plays, likes: (stored.likes ?? 0) + Number(viewer.reaction === 1), dislikes: (stored.dislikes ?? 0) + Number(viewer.reaction === -1), reaction: viewer.reaction, favorite: viewer.favorite };
  }
  async mechanicTemplateId(id: string): Promise<string | null> {
    const card = await this.locateCard(id).catch(error => {
      if (error instanceof GameError && error.code === 'GAME_NOT_FOUND') return null;
      throw error;
    });
    if (!card) return null;
    if (card.source === 'template') return card.resolvedId;
    const { remixOf } = await jsonFile<StoredGame>(path.join(card.dir, 'game.json'));
    return remixOf ?? null;
  }
  async get(id: string): Promise<GameCard> {
    return this.buildCard(id);
  }
  async catalog(): Promise<GameCatalog> {
    const games: GameCard[] = [], issues: GameCatalogIssue[] = [];
    let templates: string | undefined;
    try {
      templates = await this.templateDirectory();
      issues.push(...this.prismIssues);
    } catch (error) {
      issues.push({ id: 'templates', message: (error as Error).message });
    }
    await this.ensureStorage();
    const sharedState = await jsonFile<Record<string, Viewer>>(path.join(this.root, '.state.json'), {});
    const names: string[] = [];
    for (const root of [templates, this.root]) {
      if (!root) continue;
      const entries = await readdir(root, { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
      for (const entry of entries) if (entry.isDirectory() && !entry.name.startsWith('.')) {
        if (root === templates && !isListedGameTemplate(entry.name)) continue;
        names.push(entry.name);
      }
    }
    // Load cards with bounded concurrency so 270+ template folders do not serialize on disk I/O.
    // One unreadable folder (an interrupted create, a malformed game.json) is reported, not allowed
    // to hide every other game.
    let cursor = 0;
    const workerCount = Math.min(16, names.length);
    await Promise.all(Array.from({ length: workerCount }, async () => {
      while (cursor < names.length) {
        const name = names[cursor++];
        try { games.push(await this.buildCard(name, sharedState)); }
        catch (error) { issues.push({ id: name, message: (error as Error).message }); }
      }
    }));
    games.sort(compareGameCatalogOrder);
    const catalog: GameCatalog = { games };
    if (issues.length) catalog.issues = issues;
    if (this.prismEnvironment && !this.prismFallbackActive) catalog.templateSource = 'prism';
    return catalog;
  }
  /** Run a project-creating step; a failure removes the partly written folder so it never becomes an orphan. */
  private async populate<T>(dir: string, run: () => Promise<T>): Promise<T> {
    await mkdir(dir, { recursive: true });
    try { return await run(); }
    catch (error) { await rm(dir, { recursive: true, force: true }).catch(() => undefined); throw error; }
  }
  async create(raw: GameBrief): Promise<GameCreated> { return this.mutate(async () => {
    const brief = briefInput(raw), id = randomUUID(), dir = path.join(this.root, id), now = new Date().toISOString();
    // Append canonical portrait-layout and playable-ad paragraphs; the card keeps orientation/playableAd metadata for stage & tags.
    const rawPrompt = formatGameBriefPrompt(brief.prompt, brief);
    const game: StoredGame = { rawPrompt, orientation: brief.orientation, ...(brief.playableAd ? { playableAd: true } : {}), id, title: brief.prompt.slice(0,80), description: brief.prompt, genre: brief.genre ?? 'casual', style: brief.style, setting: brief.setting, multiplayer: brief.multiplayer, maxPlayers: brief.multiplayer ? 4 : 1, status: 'draft', cover: null, playUrl: `/api/games/${id}/play/index.html`, plays: 0, likes: 0, dislikes: 0, reaction: 0, favorite: false, source: 'mine', remixOf: null, controls: '', createdAt: now, updatedAt: now };
    return this.populate(dir, async () => {
    // Multiplayer briefs with no genre ("play with friends") or a shooter/3D brief get the co-op room kit; other multiplayer
    // genres keep the room-ready starter until a matching kit exists. arcade-2d is single-player only.
    const coop = brief.multiplayer && (brief.genre === 'shooter' || brief.genre === null || brief.style === '3d');
    const arcade = !brief.multiplayer && await Promise.all(['index.html', 'logic.js'].map(async file => {
      try { return (await lstat(await safeFile(path.join(this.kits, 'arcade-2d'), file))).isFile(); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
    })).then(files => files.every(Boolean));
    game.kit = coop ? 'coop-3d' : arcade ? 'arcade-2d' : 'starter';
    if (game.kit !== 'starter') {
      const folders = coop ? ['coop-3d', 'vendor', 'characters'] : ['arcade-2d', ...(brief.style === '3d' ? ['vendor'] : [])];
      for (const folder of folders) {
        for (const file of await inventory(path.join(this.kits, folder))) {
          const relative = folder === game.kit ? file.path : folder + '/' + file.path;
          const target = path.join(dir, relative);
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, await readFile(await safeFile(path.join(this.kits, folder), file.path)));
        }
      }
      if (coop) game.controls = 'WASD/arrows or touch joystick; mouse aim/fire; auto-fire without aim; defend the crystal.';
    } else for (const file of starter(brief.multiplayer)) await writeFile(path.join(dir, file.path), file.content);
    await this.save(id, game);
    return { game: await this.get(id), agentInstruction: instruction(game, { ...brief, prompt: rawPrompt }) };
    });
  }); }
  private async isUntouchedDraftUnlocked(id: string): Promise<boolean> {
    let dir: string;
    try {
      dir = (await this.locate(id, true)).dir;
    } catch {
      return false;
    }
    const stored = await jsonFile<StoredGame>(path.join(dir, 'game.json')).catch(() => null);
    if (
      !stored
      || stored.source !== 'mine'
      || (stored.status !== 'draft' && stored.status !== 'building')
      || stored.remixOf
      || stored.multiplayer
      || stored.metadataEdited
      || stored.titleCustomized
    ) {
      return false;
    }
    const files = (await inventory(dir)).filter(file => file.path !== 'game.json');
    if (stored.kit === 'arcade-2d') {
      const kitDir = path.join(this.kits, 'arcade-2d');
      const kitFiles = await inventory(kitDir).catch(() => null);
      if (!kitFiles?.length) return false;
      const expected = new Map<string, string>();
      for (const file of kitFiles) expected.set(file.path, path.join(kitDir, file.path));
      const actualPaths = new Set(files.map(file => file.path));
      for (const rel of expected.keys()) {
        if (!actualPaths.has(rel)) return false;
      }
      const vendorDir = path.join(this.kits, 'vendor');
      for (const file of files) {
        let baselinePath = expected.get(file.path);
        if (!baselinePath && file.path.startsWith('vendor/')) {
          baselinePath = await safeFile(vendorDir, file.path.slice('vendor/'.length)).catch(() => undefined);
        }
        if (!baselinePath) return false;
        const [actualBuf, kitBuf] = await Promise.all([
          readFile(await safeFile(dir, file.path)),
          readFile(baselinePath).catch(() => null),
        ]);
        if (!kitBuf || Buffer.compare(actualBuf, kitBuf) !== 0) return false;
      }
      return true;
    }
    if (stored.kit === 'starter' || !stored.kit) {
      const starterFiles = starter(false);
      if (files.length !== starterFiles.length) return false;
      const expected = new Map(starterFiles.map(file => [file.path, Buffer.from(file.content, 'utf8')]));
      for (const file of files) {
        const expectedBuf = expected.get(file.path);
        if (!expectedBuf) return false;
        const actualBuf = await readFile(await safeFile(dir, file.path));
        if (Buffer.compare(actualBuf, expectedBuf) !== 0) return false;
      }
      return true;
    }
    return false;
  }
  /** True when a workspace game is still an unmodified single-player starter draft. */
  async isUntouchedDraft(id: string): Promise<boolean> {
    await this.ensureStorage();
    return this.isUntouchedDraftUnlocked(id);
  }
  /**
   * Reuse an unmodified single-player workspace draft in place instead of creating a duplicate folder.
   * Returns null when the draft no longer exists or has already been edited/promoted.
   */
  async reuseDraft(id: string, raw: any): Promise<GameCreated | null> { return this.mutate(async () => {
    assertSinglePlayerAuthoring(raw?.multiplayer !== undefined && raw.multiplayer !== false);
    const brief = briefInput({ ...raw, multiplayer: false });
    if (!(await this.isUntouchedDraftUnlocked(id))) return null;
    const { dir } = await this.locate(id, true);
    const stored = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
    const nextGenre = raw?.genre != null ? brief.genre! : (stored.genre ?? 'casual');
    const nextStyle = raw?.style != null ? brief.style : (stored.style ?? brief.style ?? null);
    const nextSetting = raw?.setting != null ? brief.setting : (stored.setting ?? null);
    const nextOrientation = raw?.orientation != null ? brief.orientation : (stored.orientation ?? brief.orientation);
    const nextPlayableAd = raw?.playableAd != null
      ? (raw.playableAd === true && nextOrientation === 'portrait')
      : (nextOrientation === 'portrait' ? Boolean(stored.playableAd) : false);
    if (nextStyle === '3d' && stored.kit === 'arcade-2d') {
      const vendorFiles = await inventory(path.join(this.kits, 'vendor')).catch(() => []);
      for (const file of vendorFiles) {
        const target = path.join(dir, 'vendor', file.path);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, await readFile(await safeFile(path.join(this.kits, 'vendor'), file.path)));
      }
    }
    const rawPrompt = formatGameBriefPrompt(brief.prompt, { orientation: nextOrientation, playableAd: nextPlayableAd });
    const now = new Date().toISOString();
    const updated: StoredGame = {
      ...stored,
      rawPrompt,
      title: stored.titleCustomized ? stored.title : brief.prompt.slice(0, 80),
      description: brief.prompt,
      genre: nextGenre,
      style: nextStyle,
      setting: nextSetting,
      orientation: nextOrientation,
      ...(nextPlayableAd ? { playableAd: true } : { playableAd: undefined }),
      updatedAt: now,
    };
    if (!nextPlayableAd) delete updated.playableAd;
    await this.save(id, updated);
    return {
      game: await this.get(id),
      agentInstruction: instruction(updated, {
        ...brief,
        prompt: rawPrompt,
        genre: nextGenre,
        style: nextStyle,
        setting: nextSetting,
        orientation: nextOrientation,
        playableAd: nextPlayableAd,
      }),
    };
  }); }
  private async save(id: string, game: StoredGame) {
    idPart(id);
    const { reaction: _reaction, favorite: _favorite, trailer:_trailer, shareStats: _shareStats, ...stored } = game;
    await saveJson(await safeFile(path.join(this.root, id), 'game.json', true), { ...stored, id });
  }
  /** Record external MCP client provenance on a workspace game and ensure it surfaces in the sidebar mirror. */
  async recordExternalMcpOrigin(id: string, rawOrigin: ExternalMcpOrigin): Promise<void> {
    const origin = sanitizeExternalMcpOrigin(rawOrigin);
    if (!origin) return;
    await this.mutate(async () => {
      const located = await this.locateCard(id, true).catch(() => null);
      if (!located) return;
      const stored = await jsonFile<StoredGame>(path.join(located.dir, 'game.json')).catch(() => null);
      if (!stored || stored.source !== 'mine') return;
      stored.mcpOrigin = {
        ...(stored.mcpOrigin ?? {}),
        ...origin,
        hostAgent: origin.hostAgent !== 'unknown' ? origin.hostAgent : (stored.mcpOrigin?.hostAgent ?? 'unknown'),
        clientName: origin.clientName ?? stored.mcpOrigin?.clientName,
        clientVersion: origin.clientVersion ?? stored.mcpOrigin?.clientVersion,
      };
      stored.originSurface = 'external_mcp';
      if (stored.sidebarHidden) delete stored.sidebarHidden;
      await this.save(id, stored);
    });
  }
  /** Mark a workspace game as originating from Studio so deleting its local chat never resurfaces it as an external mirror. */
  async markStudioOrigin(id: string): Promise<void> {
    await this.mutate(async () => {
      const located = await this.locateCard(id, true).catch(() => null);
      if (!located) return;
      const stored = await jsonFile<StoredGame>(path.join(located.dir, 'game.json')).catch(() => null);
      if (!stored || stored.source !== 'mine' || stored.mcpOrigin) return;
      if (stored.originSurface === 'studio') return;
      stored.originSurface = 'studio';
      await this.save(id, stored);
    });
  }
  /** Hide or restore an external workspace game in the sidebar Tasks mirror without deleting the project. */
  async setSidebarHidden(id: string, hidden: boolean): Promise<boolean> {
    return this.mutate(async () => {
      const located = await this.locateCard(id, true).catch(() => null);
      if (!located) return false;
      const stored = await jsonFile<StoredGame>(path.join(located.dir, 'game.json')).catch(() => null);
      if (!stored || stored.source !== 'mine') return false;
      if (hidden) stored.sidebarHidden = true;
      else delete stored.sidebarHidden;
      await this.save(id, stored);
      return true;
    });
  }
  /** List workspace-owned games eligible for read-only external sidebar mirroring (before chat deduplication). */
  async listExternalMirrorGames(): Promise<GameCard[]> {
    await this.ensureStorage();
    const entries = await readdir(this.root, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const mirrors: GameCard[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const id = entry.name;
      try {
        idPart(id);
        const dir = path.join(this.root, id);
        const stored = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
        if (stored.source !== 'mine' || stored.sidebarHidden) continue;
        const hasExplicitMcp = Boolean(sanitizeExternalMcpOrigin(stored.mcpOrigin));
        if (!hasExplicitMcp) {
          if (stored.originSurface === 'studio') continue;
          if (stored.status === 'draft') {
            if (await this.isUntouchedDraftUnlocked(id)) continue;
          }
        }
        mirrors.push(await this.get(id));
      } catch {
        /* Skip unreadable or incomplete folders so one broken project never hides other mirrors. */
      }
    }
    return mirrors;
  }
  private async builtInTemplateOrigin(id: string | null | undefined): Promise<StoredGame | null> {
    if (!id) return null;
    try {
      const { dir, source } = await this.locateCard(id);
      const stored = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
      return isReadyBuiltInTemplate({ ...stored, source }) ? stored : null;
    } catch {
      return null;
    }
  }
  async remix(id: string, rawOverrides?: GameRemixOptions): Promise<GameCreated> { return this.mutate(async () => {
    const overrides = remixOverridesInput(rawOverrides);
    const original = await this.get(id);
    assertSinglePlayerAuthoring(original.multiplayer);
    const { dir, source } = await this.locate(id), newId = randomUUID(), target = path.join(this.root, newId);
    return this.populate(target, async () => {
    const originalMeta = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
    const genre = overrides.genre ?? original.genre;
    const style = overrides.style ?? original.style;
    const setting = overrides.setting ?? original.setting;
    const orientation = overrides.orientation ?? original.orientation;
    const playableAd = orientation === 'landscape' ? false : original.playableAd;
    const hasLayoutChange = orientation !== original.orientation || playableAd !== original.playableAd;
    const rawPrompt = hasLayoutChange || originalMeta.rawPrompt
      ? formatGameBriefPrompt(originalMeta.rawPrompt ?? original.description, { orientation, playableAd })
      : originalMeta.rawPrompt;
    let editableKind: GameEditableKind = 'source';
    let scaffoldKit: StoredGame['kit'] = originalMeta.kit;
    if (overrides.cleanScaffold) {
      // Clean editable scaffold: skip copying 900+ compiled bundle files; optionally preserve cover if orientation matches.
      if (originalMeta.cover && !/^(?:[a-z]+:|\/)/i.test(originalMeta.cover)) {
        const cleanCover = cleanGamePath(originalMeta.cover);
        const srcCover = await safeFile(dir, cleanCover).catch(() => null);
        if (srcCover && (await lstat(srcCover).catch(() => null))?.isFile()) {
          const destCover = path.join(target, cleanCover);
          await mkdir(path.dirname(destCover), { recursive: true });
          await writeFile(destCover, await readFile(srcCover));
        }
      }
      const arcade = await Promise.all(['index.html', 'logic.js'].map(async file => {
        try { return (await lstat(await safeFile(path.join(this.kits, 'arcade-2d'), file))).isFile(); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
      })).then(files => files.every(Boolean));
      scaffoldKit = arcade ? 'arcade-2d' : 'starter';
      if (scaffoldKit === 'arcade-2d') {
        const folders = ['arcade-2d', ...(style === '3d' ? ['vendor'] : [])];
        for (const folder of folders) {
          for (const file of await inventory(path.join(this.kits, folder))) {
            const relative = folder === scaffoldKit ? file.path : folder + '/' + file.path;
            const dest = path.join(target, relative);
            await mkdir(path.dirname(dest), { recursive: true });
            await writeFile(dest, await readFile(await safeFile(path.join(this.kits, folder), file.path)));
          }
        }
      } else {
        for (const file of starter(false)) await writeFile(path.join(target, file.path), file.content);
      }
      editableKind = 'source';
    } else {
      const copiedFiles = (await inventory(dir)).filter(file => !isPublishRecord(file.path) && !isWechatPortArtifact(file.path) && !isPlaytestArtifact(file.path));
      for (const file of copiedFiles) {
        const dest = path.join(target, file.path);
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, await readFile(await safeFile(dir, file.path)));
      }
      editableKind = detectGameEditableKind(copiedFiles);
    }
    const readyBuiltInTemplate = !overrides.cleanScaffold
      && isReadyBuiltInTemplate({ ...originalMeta, source, external: original.external });
    // A remix preserves the original brief unless explicit overrides update genre, style, setting, or screen layout.
    // Built-in templates keep their clean title so zero-edit deliveries read like a finished game without a "remix" suffix.
    const now = new Date().toISOString();
    const templateOverrides = readyBuiltInTemplate
      ? templateOverrideSummary(originalMeta, { genre, style, setting, orientation, playableAd })
      : [];
    const promoteToReady = Boolean(overrides.ready && readyBuiltInTemplate && templateOverrides.length === 0);
    const keepOriginalCover = Boolean(
      originalMeta.cover
      && (orientation === original.orientation || await storedCoverMatchesOrientation(target, originalMeta.cover, orientation)),
    );
    const hasExplicitRemixSelection = !overrides.cleanScaffold && (
      overrides.skinId !== undefined
      || overrides.params !== undefined
      || overrides.hero !== undefined
      || overrides.assets !== undefined
    );
    const persistedRemixState = hasExplicitRemixSelection
      ? await persistRemixStateFiles(target, {
        skinId: overrides.skinId,
        params: overrides.params,
        hero: overrides.hero,
        heroAsset: overrides.heroAsset ?? originalMeta.remix?.heroAsset,
        assets: overrides.assets,
      })
      : (!overrides.cleanScaffold ? normalizePersistedRemixState(originalMeta.remixState) ?? undefined : undefined);
    const game: StoredGame = { ...original, mcpOrigin: undefined, originSurface: undefined, sidebarHidden: undefined, editableKind, genre, style, setting, orientation, playableAd, titleCustomized: undefined, tags: undefined, kit: scaffoldKit, cover: keepOriginalCover ? (originalMeta.cover ?? null) : null, ...(rawPrompt ? { rawPrompt } : {}), ...(readyBuiltInTemplate ? { pristineTemplateCopy: true } : {}), ...(persistedRemixState ? { remixState: persistedRemixState } : { remixState: undefined }), id: newId, title: readyBuiltInTemplate ? original.title : `${original.title.slice(0,72)} remix`, source: 'mine' as const, status: promoteToReady ? ('ready' as const) : ('draft' as const), plays: 0, likes: 0, dislikes: 0, reaction: 0 as const, favorite: false, remixOf: id, createdAt: now, updatedAt: now };
    await this.save(newId, game);
    const templateContext: TemplateInstructionContext | undefined = readyBuiltInTemplate
      ? { readyBuiltInTemplate: true, templateOverrides, editableKind }
      : undefined;
    return { game: await this.get(newId), agentInstruction: instruction(game, { prompt: rawPrompt ?? original.description, genre, style, setting, multiplayer: original.multiplayer, orientation, playableAd }, true, templateContext) };
    });
  }); }
  async updateRemixState(id: string, rawInput: unknown): Promise<GameCard> { return this.mutate(async () => {
    const parsed = remixStateInput(rawInput);
    const { dir } = await this.locate(id, true);
    const stored = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
    const nextRemixState = await persistRemixStateFiles(dir, {
      ...parsed,
      heroAsset: parsed.heroAsset ?? stored.remix?.heroAsset ?? stored.remixState?.heroAsset,
    });
    if (nextRemixState) {
      stored.remixState = nextRemixState;
    } else {
      delete stored.remixState;
    }
    stored.updatedAt = new Date().toISOString();
    await this.save(id, stored);
    return this.get(id);
  }); }
  /** The complete Agent handoff for a workspace draft: game id, brief and execution steps, available at any time (not only right after creation). */
  async handoff(id: string): Promise<GameHandoff> {
    const { dir } = await this.locate(id, true);
    const stored = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
    if (stored.source !== 'mine') throw new GameError('Only workspace games can be handed to an Agent');
    assertSinglePlayerAuthoring(stored.multiplayer);
    const game = await this.get(id);
    const prompt = formatGameBriefPrompt(stored.rawPrompt ?? stored.description, { orientation: stored.orientation, playableAd: stored.playableAd });
    const brief: GameBrief = { prompt, genre: stored.genre, style: stored.style, setting: stored.setting, multiplayer: stored.multiplayer, orientation: stored.orientation, playableAd: stored.playableAd };
    const templateOrigin = await this.builtInTemplateOrigin(stored.remixOf);
    const copyEligibleForFastPath = Boolean(templateOrigin)
      && ((stored.status === 'draft' && stored.pristineTemplateCopy === true)
        || stored.status === 'ready'
        || stored.status === 'published');
    const templateContext: TemplateInstructionContext | undefined = copyEligibleForFastPath && templateOrigin
      ? { readyBuiltInTemplate: true, templateOverrides: templateOverrideSummary(templateOrigin, stored), editableKind: game.editableKind ?? 'source' }
      : undefined;
    return { gameId: id, status: game.status, agentInstruction: instruction(game, brief, Boolean(stored.remixOf), templateContext) };
  }
  async interact(id: string, kind: 'play'|'reaction'|'favorite', value?: unknown) { return this.mutate(async () => {
    const game = await this.get(id);
    const state = await jsonFile<Record<string, Viewer>>(path.join(this.root, '.state.json'), {});
    const viewer = (Object.hasOwn(state, game.id) ? state[game.id] : undefined) ?? { plays: 0, reaction: 0, favorite: false };
    if (kind === 'play') viewer.plays++;
    if (kind === 'reaction') { if (value !== -1 && value !== 0 && value !== 1) throw new GameError('reaction must be -1, 0 or 1'); viewer.reaction = value; }
    if (kind === 'favorite') { if (typeof value !== 'boolean') throw new GameError('favorite must be boolean'); viewer.favorite = value; }
    state[game.id] = viewer; await saveJson(path.join(this.root, '.state.json'), state); return this.get(game.id);
  }); }
  async delete(id: string) { return this.mutate(async () => {
    const { dir } = await this.locate(id, true); await rm(dir, { recursive: true });
    await rm(this.playtestDiagnosticsDir(id), { recursive: true, force: true }).catch(() => {});
    const state = await jsonFile<Record<string, Viewer>>(path.join(this.root, '.state.json'), {}); delete state[id]; await saveJson(path.join(this.root, '.state.json'), state); return { deleted: true, id };
  }); }
  private async inspectLogicModule(
    id: string,
    dir: string,
    game: GameCard,
    precomputed?: { entryScripts: string[]; moduleGraph: { importsLogic: boolean } },
  ) {
    const { kit } = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
    // Older projects have no kit marker; preserve their multiplayer comparison.
    const baseline: 'coop-3d' | 'arcade-2d' | null = kit === 'coop-3d' || kit === 'arcade-2d'
      ? kit : !kit && game.multiplayer ? 'coop-3d' : null;
    let logic: string | null = null;
    let logicReadError: NodeJS.ErrnoException | undefined;
    try { logic = (await this.read(id, 'logic.js')).content; }
    catch (e) { logicReadError = e as NodeJS.ErrnoException; }

    let changedLines: number | null = null;
    let kitCompareError: string | undefined;
    if (baseline && logic !== null) {
      try {
        const kitSource = await readFile(path.join(this.kits, baseline, 'logic.js'), 'utf8');
        changedLines = gameChangedLines(logic, kitSource);
      } catch (error) {
        kitCompareError = (error as Error).message;
      }
    }

    let hasCustomEntry = false;
    if (precomputed) {
      let indexChangedFromKit = false;
      if (!game.multiplayer && baseline && precomputed.entryScripts.length === 0 && !precomputed.moduleGraph.importsLogic) {
        try {
          const [curHtml, kitHtml] = await Promise.all([
            this.read(id, 'index.html').then(r => r.content),
            readFile(path.join(this.kits, baseline, 'index.html'), 'utf8'),
          ]);
          indexChangedFromKit = curHtml.trim() !== kitHtml.trim();
        } catch {
          indexChangedFromKit = false;
        }
      }
      hasCustomEntry = !game.multiplayer && !precomputed.moduleGraph.importsLogic && (precomputed.entryScripts.length > 0 || indexChangedFromKit);
    } else if (!game.multiplayer && baseline && logic !== null && changedLines === 0) {
      try {
        const html = (await this.read(id, 'index.html')).content;
        const deps = await gameEntryDependencies(html, dir, game, this.runtimeRoot);
        const allowedHosts = game.playableAd ? [] : gameCdnHosts;
        const graph = await inspectLocalModuleGraph(dir, deps.entryScripts, deps.inlineScripts, allowedHosts);
        let indexChangedFromKit = false;
        if (deps.entryScripts.length === 0 && !graph.importsLogic) {
          const kitHtml = await readFile(path.join(this.kits, baseline, 'index.html'), 'utf8').catch(() => '');
          indexChangedFromKit = Boolean(kitHtml && html.trim() !== kitHtml.trim());
        }
        hasCustomEntry = !graph.importsLogic && (deps.entryScripts.length > 0 || indexChangedFromKit);
      } catch {
        hasCustomEntry = false;
      }
    }

    const isUnusedStarterLogic = Boolean(baseline && logic !== null && hasCustomEntry && changedLines === 0);
    return {
      baseline,
      logic,
      logicReadError,
      hasCustomEntry,
      changedLines,
      kitCompareError,
      isUnusedStarterLogic,
      hasLogicModule: logic !== null && !isUnusedStarterLogic,
    };
  }
  async detail(id: string, options: { foldFiles?: boolean } = {}) {
    let card: { dir: string; source: 'mine' | 'template'; resolvedId: string };
    try {
      card = await this.locateCard(id);
    } catch (error) {
      if (error instanceof GameError && error.code === 'GAME_NOT_FOUND') {
        const communityDetail = lookupCommunityShowcaseDetail(id);
        if (communityDetail) return communityDetail;
      }
      throw error;
    }
    const game = await this.get(card.resolvedId);
    let dir = card.dir;
    let bundleReady = true;
    let bundleError: string | undefined;
    if (card.source === 'template') {
      try {
        dir = await this.activeHosted().directory(card.resolvedId, card.dir);
      } catch (error) {
        // Keep read-only inspection working when a hosted template bundle cannot be downloaded right now.
        bundleReady = false;
        bundleError = error instanceof Error ? error.message : String(error);
      }
    }
    const allFiles = await inventory(dir);
    const indexHtmlHead = bundleReady && allFiles.some(file => file.path.toLowerCase() === 'index.html')
      ? await readFile(path.join(dir, 'index.html'), 'utf8').then(s => s.slice(0, 16384), () => null)
      : null;
    const editableKind: GameEditableKind = bundleReady
      ? detectGameEditableKind(allFiles, { indexHtml: indexHtmlHead })
      : (game.editableKind ?? 'source');
    const hasLogicFile = allFiles.some(file => file.path === 'logic.js');
    const hasLogicModule = hasLogicFile ? (await this.inspectLogicModule(card.resolvedId, dir, game)).hasLogicModule : false;
    const shouldFold = options.foldFiles !== false;
    const folded = shouldFold
      ? foldGameFileInventory(allFiles)
      : { files: allFiles, totalFiles: allFiles.length, truncated: false };
    return {
      ...game,
      editableKind,
      hasLogicModule,
      files: folded.files,
      totalFiles: folded.totalFiles,
      ...(folded.truncated ? { filesTruncated: true } : {}),
      ...(!bundleReady ? { bundleReady: false, bundleError } : {}),
    };
  }
  private complianceCache = new Map<string, GameComplianceAuditSummary>();
  private complianceInFlight = new Map<string, Promise<GameComplianceAuditSummary>>();
  private async resolveAuditDirNoDownload(card: { dir: string; source: 'mine' | 'template'; resolvedId: string }): Promise<{ dir: string; cached: boolean }> {
    if (card.source !== 'template') return { dir: card.dir, cached: true };
    const hosted = this.activeHosted();
    const alreadyResolved = hosted.cachedDirectory(card.dir);
    if (alreadyResolved) return { dir: alreadyResolved, cached: true };
    const status = await hosted.getStatus(card.resolvedId);
    if (!status.cached) {
      // Read-only compliance checks must NEVER silently trigger a large hosted template download.
      return { dir: card.dir, cached: false };
    }
    const dir = await hosted.directory(card.resolvedId, card.dir);
    return { dir, cached: true };
  }
  async complianceAudit(
    id: string,
    options: { chinaStore?: boolean; refresh?: boolean } = {},
  ): Promise<GameComplianceAuditSummary> {
    const card = await this.locateCard(id);
    const game = await this.get(card.resolvedId);
    const { dir, cached: templateCached } = await this.resolveAuditDirNoDownload(card);
    const chinaStore = Boolean(options.chinaStore);
    const refresh = Boolean(options.refresh);
    const cacheKey = `${card.resolvedId}:${game.updatedAt}:${dir}:cn=${chinaStore ? 1 : 0}`;
    if (!refresh) {
      const cached = this.complianceCache.get(cacheKey);
      if (cached) return cached;
      const pending = this.complianceInFlight.get(cacheKey);
      if (pending) return pending;
    }

    const task = (async (): Promise<GameComplianceAuditSummary> => {
      if (card.source === 'template' && !templateCached) {
        return {
          status: 'template-risk',
          passed: false,
          checksPassed: 0,
          checksTotal: chinaStore ? 9 : 8,
          reasons: ['built-in-template-uncached'],
        };
      }

      const templateRiskIds = new Set([
        'engine-compile-residue',
        'sha256-dedup',
        'ast-code-similarity',
        'image-perceptual-dedup',
        'protected-ip-scan',
        'fonts-and-externals',
      ]);
      const storeComplianceIds = new Set(
        chinaStore ? ['china-store-readiness', 'platform-review-readiness'] : ['platform-review-readiness'],
      );

      // Fast local pass first (~15 ms): catches compiled engine templates without scanning template images.
      let report = await auditOriginalRemake({
        targetDir: dir,
        includeTemplates: false,
        chinaStore,
        triage: true,
        disableImageDHash: true,
      });
      const fastTemplateFailed = report.checks.some(c => templateRiskIds.has(c.id) && !c.passed);
      if (!fastTemplateFailed && (card.source === 'template' || Boolean(game.remixOf))) {
        report = await auditOriginalRemake({
          targetDir: dir,
          includeTemplates: true,
          templatesRoot: this.templates,
          chinaStore,
          triage: true,
        });
      }

      const templateFails = report.checks.filter(c => templateRiskIds.has(c.id) && !c.passed);
      const storeFails = report.checks.filter(c => storeComplianceIds.has(c.id) && !c.passed);
      const status: GameComplianceAuditSummary['status'] = templateFails.length > 0
        ? 'template-risk'
        : storeFails.length > 0
          ? 'needs-compliance'
          : 'clean';
      const relevantChecks = status === 'template-risk' ? templateFails : storeFails;
      const reasons = [...new Set(relevantChecks.flatMap(c => c.findings.map(f => f.rule)))].slice(0, 4);
      const summary: GameComplianceAuditSummary = {
        status,
        passed: status === 'clean',
        checksPassed: report.summary.checksPassed,
        checksTotal: report.summary.checksTotal,
        reasons,
      };

      if (this.complianceCache.size >= 64) {
        const oldest = this.complianceCache.keys().next().value;
        if (oldest) this.complianceCache.delete(oldest);
      }
      this.complianceCache.set(cacheKey, summary);
      return summary;
    })();

    this.complianceInFlight.set(cacheKey, task);
    try {
      return await task;
    } finally {
      if (this.complianceInFlight.get(cacheKey) === task) {
        this.complianceInFlight.delete(cacheKey);
      }
    }
  }
  /** Full read-only server-side compliance verifier for Studio MCP / Kernel v2 (works inside read-only Agent sandboxes). */
  async complianceAuditReport(
    id: string,
    options: {
      chinaStore?: boolean;
      triage?: boolean;
      includeTemplates?: boolean;
      sourceGameId?: string;
      includeMarkdown?: boolean;
    } = {},
  ) {
    const card = await this.locateCard(id);
    const { dir, cached } = await this.resolveAuditDirNoDownload(card);
    if (card.source === 'template' && !cached) {
      throw new GameError('Built-in template bundle is not cached locally yet; remix or open it first before auditing.');
    }
    let sourceDir: string | null = null;
    if (typeof options.sourceGameId === 'string' && options.sourceGameId.trim()) {
      const srcCard = await this.locateCard(options.sourceGameId.trim());
      const srcResolved = await this.resolveAuditDirNoDownload(srcCard);
      if (srcResolved.cached) sourceDir = srcResolved.dir;
    }
    const chinaStore = Boolean(options.chinaStore);
    const triage = Boolean(options.triage);
    const report = await auditOriginalRemake({
      targetDir: dir,
      sourceDir,
      includeTemplates: options.includeTemplates !== false,
      templatesRoot: this.templates,
      chinaStore,
      triage,
    });
    const templateRiskIds = new Set([
      'engine-compile-residue',
      'sha256-dedup',
      'ast-code-similarity',
      'image-perceptual-dedup',
      'protected-ip-scan',
      'fonts-and-externals',
    ]);
    const storeComplianceIds = new Set(
      chinaStore ? ['china-store-readiness', 'platform-review-readiness'] : ['platform-review-readiness'],
    );
    const templateFails = report.checks.filter(c => templateRiskIds.has(c.id) && !c.passed);
    const storeFails = report.checks.filter(c => storeComplianceIds.has(c.id) && !c.passed);
    const status: GameComplianceAuditSummary['status'] = templateFails.length > 0
      ? 'template-risk'
      : storeFails.length > 0
        ? 'needs-compliance'
        : 'clean';
    const reasons = [...new Set(report.checks.filter(c => !c.passed).flatMap(c => c.findings.map(f => f.rule)))];
    const skippedBlocks = !triage && (report.summary.checksSkipped ?? 0) > 0;
    return {
      gameId: card.resolvedId,
      status,
      passed: report.passed && !skippedBlocks,
      summary: report.summary,
      reasons,
      checks: report.checks,
      fileDigests: report.fileDigests,
      disclaimer: report.disclaimer,
      ...(options.includeMarkdown !== false ? { markdownReport: renderAuditMarkdown(report) } : {}),
    };
  }
  async exportZip(id: string, options: { maxBytes?: number; bundle?: GamePublishBundleMode } = {}): Promise<{ filename: string; data: Buffer }> {
    const offlineServeScript = `import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
};
const COMPRESS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.glb', '.gltf', '.wasm']);

const server = http.createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\\/+/, '');
    const target = path.resolve(root, rel);
    if (!target.startsWith(root + path.sep) && target !== root) { res.writeHead(403); res.end(); return; }
    const data = await fs.readFile(target);
    const ext = path.extname(target).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' };
    if (COMPRESS.has(ext) && /gzip/i.test(String(req.headers['accept-encoding'] || '')) && data.length > 1024) {
      const gz = zlib.gzipSync(data, { level: 6 });
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': gz.length });
      res.end(gz);
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': data.length });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

let port = Number(process.env.PORT) || 8765;
server.on('error', err => {
  if (err && err.code === 'EADDRINUSE' && port < 8799) { server.listen(++port, '127.0.0.1'); return; }
  console.error(err); process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  const url = \`http://127.0.0.1:\${port}/\`;
  console.log('Game server running at ' + url);
  if (process.argv.includes('--open')) {
    const cmd = process.platform === 'darwin' ? \`open "\${url}"\` : process.platform === 'win32' ? \`start "" "\${url}"\` : \`xdg-open "\${url}"\`;
    exec(cmd, () => {});
  }
});
`;
    const offlineMacLauncher = `#!/bin/bash\ncd "$(dirname "$0")"\nif command -v node >/dev/null 2>&1; then\n  node serve.mjs --open\nelif command -v python3 >/dev/null 2>&1; then\n  (sleep 1 && open "http://127.0.0.1:8765/") &\n  python3 -m http.server 8765 --bind 127.0.0.1\nelse\n  echo "Please install Node.js or Python 3 to run the local game server."\nfi\n`;
    const offlineWinLauncher = `@echo off\r\ncd /d "%~dp0"\r\nwhere node >nul 2>nul\r\nif %errorlevel%==0 (\r\n  node serve.mjs --open\r\n) else (\r\n  start "" "http://127.0.0.1:8765/"\r\n  py -m http.server 8765 --bind 127.0.0.1\r\n)\r\n`;
    const offlinePlayReadme = `Play this game locally\n======================\nBrowsers block ES modules and 3D assets when opening index.html directly via file://.\n\n- macOS: double-click Start-Mac.command (or run: node serve.mjs --open)\n- Windows: double-click Start-Windows.bat (or run: node serve.mjs --open)\n- Any OS: run "node serve.mjs" and open the printed http://127.0.0.1 URL.\n`;
    const game = await this.get(id);
    const { dir } = await this.locate(id);
    const maxExportBytes = options.maxBytes ?? 64 * 1024 * 1024;
    const maxExportMb = Math.floor(maxExportBytes / (1024 * 1024));
    let entries: { name: string; data: Buffer }[];
    try {
      const bundle = await buildPublishBundle({
        dataDirectory: path.dirname(this.root),
        kind: 'game',
        targetId: id,
        sourcePath: dir,
        entryPath: 'index.html',
        maxBytes: maxExportBytes,
        ...(options?.bundle ? { bundleMode: options.bundle } : {}),
      });
      entries = bundle.files.map(item => ({ name: item.file, data: item.data }));
    } catch (error) {
      if (!/Entry HTML file "index\.html" does not exist/i.test((error as Error).message)) {
        if (/exceeds .* MiB(?: raw)? limit/i.test((error as Error).message)) throw new GameError(`Game export exceeds ${maxExportMb} MiB limit`, 413);
        throw error;
      }
      const files = await inventory(dir);
      let total = 0;
      entries = [];
      for (const item of files) {
        // WeChat publish progress and derived Mini Game ports belong to the platform target, not the web game source.
        if (isPublishRecord(item.path) || isWechatPortArtifact(item.path)) continue;
        if (item.path.toLowerCase() === 'game.json' || nonPlayableAuxiliaryPath.test(item.path.toLowerCase())) continue;
        total += item.bytes;
        if (total > maxExportBytes) throw new GameError(`Game export exceeds ${maxExportMb} MiB limit`, 413);
        entries.push({ name: item.path, data: await readFile(await safeFile(dir, item.path)) });
      }
    }
    const existing = new Set(entries.map(e => e.name.toLowerCase()));
    for (const [name, content] of [
      ['serve.mjs', offlineServeScript],
      ['Start-Mac.command', offlineMacLauncher],
      ['Start-Windows.bat', offlineWinLauncher],
      ['PLAY-README.txt', offlinePlayReadme],
    ] as const) {
      if (!existing.has(name.toLowerCase())) entries.push({ name, data: Buffer.from(content, 'utf8') });
    }
    const slug = (game.title || game.id)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || game.id;
    return { filename: `${slug}.zip`, data: zip(entries) };
  }
  async exportChannel(
    id: string,
    rawOptions: Partial<Omit<ChannelExportOptions, 'slug'>> & { format?: GameChannelExportFormat; outputPath?: string } = {},
  ): Promise<ChannelExportPackage & { id: string; outputPath: string }> {
    const format: GameChannelExportFormat = rawOptions.format ?? 'playable';
    if (!(GAME_CHANNEL_EXPORT_FORMATS as readonly string[]).includes(format)) {
      throw new GameError(`Unsupported export format "${String(format)}". Use ${GAME_CHANNEL_EXPORT_FORMATS.join(', ')}.`, 400, 'GAME_EXPORT_INVALID', false);
    }
    const readOptionalUnitId = (key: 'rewardedUnitId' | 'interstitialUnitId' | 'bannerUnitId'): string | undefined => {
      const value = rawOptions[key];
      if (value === undefined) return undefined;
      if (typeof value !== 'string') {
        throw new GameError(`${key} must be a string.`, 400, 'GAME_EXPORT_INVALID', false);
      }
      const trimmed = value.trim();
      if (trimmed.length > 200) {
        throw new GameError(`${key} must be at most 200 characters.`, 400, 'GAME_EXPORT_INVALID', false);
      }
      return trimmed || undefined;
    };
    const rewardedUnitId = readOptionalUnitId('rewardedUnitId');
    const interstitialUnitId = readOptionalUnitId('interstitialUnitId');
    const bannerUnitId = readOptionalUnitId('bannerUnitId');
    if (format === 'openpaas') {
      const unitError = openPaaSAdUnitsValidationError({
        defaultRewardedUnitId: rewardedUnitId,
        defaultInterstitialUnitId: interstitialUnitId,
        defaultBannerUnitId: bannerUnitId,
      });
      if (unitError) throw new GameError(unitError, 400, 'GAME_EXPORT_INVALID', false);
    }
    const game = await this.get(id);
    const { dir, source, resolvedId } = await this.locate(id);
    const slug = (game.title || game.id)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || game.id;

    let pkg: ChannelExportPackage;
    if (format === 'zip') {
      const archive = await this.exportZip(id);
      pkg = {
        fileName: archive.filename,
        mimeType: 'application/zip',
        data: archive.data,
        bytes: archive.data.length,
        format: 'zip',
        passed: true,
        checks: [{ id: 'package_size', label: 'Package size', tone: 'ok', detail: `${archive.data.length} B` }],
      };
    } else {
      let staged: Array<{ path: string; data: Buffer }> = [];
      let openpaasPortFiles: Array<{ path: string; data: Buffer }> | undefined;
      let rawRootFiles: Array<{ path: string; data: Buffer }> | undefined;
      // Playgama accepts its own (larger) archive budget; other channels keep the 64 MiB cap.
      const stagingMaxBytes = format === 'playgama' ? PLAYGAMA_MAX_ARCHIVE_MB * 1024 * 1024 : 64 * 1024 * 1024;
      let cachedInventory: Awaited<ReturnType<typeof inventory>> | undefined;
      if (format === 'openpaas') {
        cachedInventory = await inventory(dir);
        const portTargets: Array<{ full: string; rel: string }> = [];
        for (const item of cachedInventory) {
          const match = OPENPAAS_PORT_PREFIX_RE.exec(item.path);
          if (!match) continue;
          const rel = match[1].replace(/^\/+/, '');
          if (!rel || rel.split('/').includes('..')) continue;
          const lower = rel.toLowerCase();
          if (lower === 'port-report.json') {
            portTargets.push({ full: item.path, rel: 'port-report.json' });
            continue;
          }
          if (OPENPAAS_IGNORED_ENTRY_RE.test(rel)) continue;
          if (lower === OPENPAAS_BRIDGE_SCRIPT_FILE || lower === OPENPAAS_ADS_CONFIG_FILE) continue;
          portTargets.push({ full: item.path, rel });
        }
        // Require canonical `openpaas-minigame/main.js` before bypassing root bundle staging.
        if (portTargets.some(target => target.rel === 'main.js')) {
          openpaasPortFiles = [];
          let portBytes = 0;
          for (const target of portTargets) {
            const data = await readFile(await safeFile(dir, target.full));
            portBytes += data.length;
            if (portBytes > stagingMaxBytes) {
              throw new GameError(
                `Staged channel export exceeds ${Math.floor(stagingMaxBytes / (1024 * 1024))} MiB`,
                413,
                'GAME_EXPORT_TOO_LARGE',
                false,
              );
            }
            openpaasPortFiles.push({ path: target.rel, data });
          }
        }
      }
      if (!openpaasPortFiles) {
        try {
          const bundle = await buildPublishBundle({
            dataDirectory: path.dirname(this.root),
            kind: 'game',
            targetId: id,
            sourcePath: dir,
            entryPath: 'index.html',
            maxBytes: stagingMaxBytes,
            includeSocialMeta: format !== 'playgama',
          });
          staged = bundle.files.map(item => ({ path: item.file, data: item.data }));
          // Restore only loose non-auxiliary CommonJS files required by a dual-runtime `main.js`
          // when the browser VFS optimizer moved them into `_om_packs/`.
          if (format === 'openpaas') {
            const stagedMap = new Map<string, Buffer>(staged.map(item => [item.path, item.data]));
            const stagedHtml = stagedMap.get('index.html')?.toString('utf8') ?? '';
            if (stagedMap.has('_om_packs/vfs.js') && stagedMap.has('main.js') && !isModuleScriptForPath(stagedHtml, './main.js')) {
              const allFiles = cachedInventory ?? await inventory(dir);
              const rawPlaceholders = new Map<string, Uint8Array>();
              for (const item of allFiles) {
                if (stagedMap.has(item.path) || isPublishRecord(item.path)) continue;
                if (item.path.toLowerCase() === 'game.json' || nonPlayableAuxiliaryPath.test(item.path.toLowerCase())) continue;
                rawPlaceholders.set(item.path, new Uint8Array(0));
              }
              rawRootFiles = [];
              let extraBytes = staged.reduce((sum, item) => sum + item.data.length, 0);
              let graph = inspectOpenPaaSPortGraph(stagedMap);
              for (let pass = 0; pass <= rawPlaceholders.size && graph && graph.missingRequirePairs.length > 0; pass++) {
                let loadedAny = false;
                for (const pair of graph.missingRequirePairs) {
                  const candidate = resolvePortRequire(pair.fromRel, pair.specifier, rawPlaceholders);
                  if (!candidate || candidate === OPENPAAS_BRIDGE_SCRIPT_FILE || stagedMap.has(candidate)) continue;
                  const data = await readFile(await safeFile(dir, candidate));
                  extraBytes += data.length;
                  if (extraBytes > stagingMaxBytes) {
                    throw new GameError(
                      `Staged channel export exceeds ${Math.floor(stagingMaxBytes / (1024 * 1024))} MiB`,
                      413,
                      'GAME_EXPORT_TOO_LARGE',
                      false,
                    );
                  }
                  stagedMap.set(candidate, data);
                  rawRootFiles.push({ path: candidate, data });
                  loadedAny = true;
                }
                if (!loadedAny) break;
                graph = inspectOpenPaaSPortGraph(stagedMap);
              }
            }
          }
        } catch (error) {
          if (!/Entry HTML file "index\.html" does not exist/i.test((error as Error).message)) {
            if (/exceeds .* MiB(?: raw)? limit/i.test((error as Error).message)) {
              throw new GameError(
                `Game export exceeds ${Math.floor(stagingMaxBytes / (1024 * 1024))} MiB limit`,
                413,
                'GAME_EXPORT_TOO_LARGE',
                false,
              );
            }
            throw error;
          }
          const files = cachedInventory ?? await inventory(dir);
          staged = [];
          let stagedBytes = 0;
          for (const item of files) {
            if (isPublishRecord(item.path)) continue;
            if (item.path.toLowerCase() === 'game.json' || nonPlayableAuxiliaryPath.test(item.path.toLowerCase())) continue;
            const data = await readFile(await safeFile(dir, item.path));
            stagedBytes += data.length;
            if (stagedBytes > stagingMaxBytes) {
              throw new GameError(
                `Staged channel export exceeds ${Math.floor(stagingMaxBytes / (1024 * 1024))} MiB`,
                413,
                'GAME_EXPORT_TOO_LARGE',
                false,
              );
            }
            staged.push({ path: item.path, data });
          }
        }
      }
      pkg = await buildChannelExportPackage(staged, {
        slug,
        format,
        network: rawOptions.network,
        orientation: rawOptions.orientation ?? game.orientation ?? 'portrait',
        ios: rawOptions.ios,
        android: rawOptions.android,
        lang: rawOptions.lang,
        difficulty: rawOptions.difficulty,
        ctaText: rawOptions.ctaText,
        startLevel: rawOptions.startLevel,
        mode: rawOptions.mode,
        ...(format === 'playgama'
          ? {
            gameId: id,
            placements: readGameAdsManifest(game)?.placements ?? [],
          }
          : {}),
        ...(format === 'douyin_minigame'
          ? {
            gameId: id,
            rewardedUnitId,
            interstitialUnitId,
            bannerUnitId,
            placements: readGameAdsManifest(game)?.placements ?? [],
          }
          : {}),
        ...(format === 'openpaas'
          ? {
            rewardedUnitId,
            interstitialUnitId,
            bannerUnitId,
            placements: readGameAdsManifest(game)?.placements ?? [],
            openpaasPortFiles,
            rawRootFiles,
          }
          : {}),
      });
    }

    const relativeTarget = rawOptions.outputPath
      ? cleanGamePath(rawOptions.outputPath)
      : `exports/${pkg.fileName}`;
    const exportRoot = source === 'mine' ? dir : path.join(path.dirname(this.root), 'game-exports', resolvedId);
    const targetFile = await safeFile(exportRoot, relativeTarget, true);
    await mkdir(path.dirname(targetFile), { recursive: true });
    await writeFile(targetFile, pkg.data);
    return { ...pkg, id, outputPath: targetFile };
  }
  async read(id: string, relative: string) {
    if (!textExtensions.test(relative) || relative.toLowerCase() === 'game.json' || relative.toLowerCase().startsWith('trailer/')) throw new GameError('Only game text source may be read');
    const file = await safeFile((await this.locate(id)).dir, relative);
    if ((await lstat(file)).size > LIMIT) throw new GameError('Text file exceeds 8 MiB');
    return { path: relative, content: await readFile(file, 'utf8') };
  }
  async rename(id: string, title: string) {
    return this.mutate(async () => {
      const { dir } = await this.locate(id, true);
      const entry = await this.read(id, 'index.html').catch(error => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      return this.writeSourceFiles(id, dir, entry ? [entry] : [], title);
    });
  }
  async write(
    id: string,
    files: { path: string; content: string }[],
    options: { deletePaths?: string[]; replaceAll?: boolean; requireSelfTests?: boolean } = {},
  ) {
    return this.mutate(async () => {
      const { dir } = await this.locate(id, true);
      return this.writeSourceFiles(id, dir, files, undefined, options);
    });
  }
  private async writeSourceFiles(
    id: string,
    dir: string,
    files: { path: string; content: string }[],
    title?: string,
    options: { deletePaths?: string[]; replaceAll?: boolean; requireSelfTests?: boolean } = {},
  ) {
    const replaceAll = options.replaceAll === true;
    if (options.replaceAll !== undefined && typeof options.replaceAll !== 'boolean') {
      throw new GameError('replaceAll must be a boolean');
    }
    const rawDeletes = options.deletePaths ?? [];
    if (!Array.isArray(rawDeletes) || rawDeletes.length > 500) {
      throw new GameError('deletePaths must be an array of at most 500 paths');
    }
    if (!Array.isArray(files) || files.length > 100) throw new GameError('Write 1–100 files');
    if (replaceAll && files.length === 0) throw new GameError('replaceAll requires at least 1 file in files');
    if (!files.length && !rawDeletes.length && title === undefined) throw new GameError('Write 1–100 files');
    const stored = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
    if (title !== undefined) {
      stored.title = title;
      stored.titleCustomized = true;
      syncLocalizedTitles(stored);
    }
    let bytes = 0;
    const targets: { file: string; content: string; previous: boolean }[] = [];
    const names = files.map(file => cleanGamePath(file?.path).toLowerCase());
    for (let i = 0; i < names.length; i++) for (let j = 0; j < i; j++) {
      if (names[i] === names[j] || names[i].startsWith(names[j] + '/') || names[j].startsWith(names[i] + '/')) throw new GameError('Conflicting or duplicate source paths');
    }
    const writtenLowerSet = new Set(names);
    const protectedCoverLower = stored.cover && !/^(?:[a-z]+:|\/)/i.test(stored.cover)
      ? cleanGamePath(stored.cover).toLowerCase()
      : null;
    const isProtectedCoverPath = (lower: string): boolean =>
      (protectedCoverLower === null && lower === 'cover.webp' && !writtenLowerSet.has('cover.webp'))
      || (protectedCoverLower !== null && lower === protectedCoverLower && !writtenLowerSet.has(protectedCoverLower));
    const isProtectedMetadataPath = (lower: string): boolean =>
      lower === 'game.json' || lower === 'trailer' || lower.startsWith('trailer/') || isPublishRecord(lower);
    const isProtectedCoverAncestor = (lower: string): boolean =>
      protectedCoverLower !== null
      && !writtenLowerSet.has(protectedCoverLower)
      && protectedCoverLower.startsWith(lower + '/');

    const removals: { rel: string; full: string }[] = [];
    if (replaceAll) {
      const collectRemovals = async (prefix: string): Promise<void> => {
        const entries = await readdir(prefix ? path.join(dir, prefix) : dir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name.startsWith('.')) continue;
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          const lower = rel.toLowerCase();
          if (isProtectedMetadataPath(lower) || isProtectedCoverPath(lower)) continue;
          const full = await safeFile(dir, rel);
          if (entry.isDirectory() && isProtectedCoverAncestor(lower)) {
            await collectRemovals(rel);
            continue;
          }
          removals.push({ rel, full });
        }
      };
      await collectRemovals('');
    } else if (rawDeletes.length > 0) {
      const cleanedDeletes: string[] = [];
      for (const rawPath of rawDeletes) {
        const rel = cleanGamePath(rawPath);
        const lower = rel.toLowerCase();
        if (isProtectedMetadataPath(lower)) {
          throw new GameError(`Cannot delete protected game path: ${rel}`);
        }
        if (isProtectedCoverPath(lower)) {
          throw new GameError(`Cannot delete protected cover image unless replaced: ${rel}`);
        }
        if (isProtectedCoverAncestor(lower)) {
          throw new GameError(`Cannot delete directory containing protected cover image: ${rel}`);
        }
        cleanedDeletes.push(rel);
      }
      // Sort shallowest first so deleting a directory supersedes deleting children inside it.
      cleanedDeletes.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
      const keptLower: string[] = [];
      for (const rel of cleanedDeletes) {
        const lower = rel.toLowerCase();
        if (keptLower.some(parent => lower === parent || lower.startsWith(parent + '/'))) continue;
        keptLower.push(lower);
        const full = await safeFile(dir, rel, true);
        const info = await lstat(full).catch(error => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; });
        if (info) removals.push({ rel, full });
      }
    }

    const removalLowers = removals.map(r => r.rel.toLowerCase());
    const removedByBatch = (lower: string) =>
      removalLowers.some(rl => lower === rl || lower.startsWith(rl + '/'));

    for (const [i, file] of files.entries()) {
      if (!file || typeof file.content !== 'string' || !textExtensions.test(file.path) || names[i] === 'game.json' || names[i] === 'trailer' || names[i].startsWith('trailer/') || isPublishRecord(names[i])) throw new GameError('Only game text source may be written');
      let content = file.content;
      if (stored.titleCustomized && file.path === 'index.html') {
        const runtimeRoot = this.runtimeRoot === pluginRoot ? await ensureRuntime(path.dirname(this.root), false) : this.runtimeRoot;
        content = await setGameDocumentTitle(content, stored.title, runtimeRoot);
      }
      bytes += Buffer.byteLength(content); if (bytes > LIMIT) throw new GameError('Write exceeds 8 MiB');
      const target = await safeFile(dir, file.path, true);
      const willRemoveFirst = removedByBatch(names[i]);
      const info = willRemoveFirst
        ? null
        : await lstat(target).catch(error => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; });
      if (info && !info.isFile()) throw new GameError('Source path conflicts with an existing directory');
      targets.push({ file: target, content, previous: !!info });
    }
    stored.updatedAt = new Date().toISOString();
    const modifiesPlayableSource = replaceAll
      || files.some(file => {
        const clean = cleanGamePath(file.path);
        return !nonPlayableAuxiliaryPath.test(clean) && !isGameTuningFilePath(clean);
      })
      || removals.some(removal => !nonPlayableAuxiliaryPath.test(removal.rel) && !isGameTuningFilePath(removal.rel));
    if (title === undefined && modifiesPlayableSource) {
      if (options.requireSelfTests || stored.selfTestVerification) {
        stored.selfTestVerification = { checkId: randomUUID(), passed: false };
      }
      delete stored.pristineTemplateCopy;
      delete stored.editableKind;
      if (replaceAll) {
        delete stored.kit;
        delete stored.remixState;
      }
      if (stored.status === 'published' || stored.status === 'ready') stored.status = 'building';
    }
    const staging = await mkdtemp(path.join(dir, '.write-')), committed: number[] = [], movedRemovals: number[] = [], directories: string[] = [];
    let keepRecovery = false, metadataAttempted = false;
    try {
      await copyFile(await safeFile(dir, 'game.json'), path.join(staging, 'metadata'));
      // Stage complete source bytes and backups before changing any live file.
      for (const [i, target] of targets.entries()) {
        await writeFile(path.join(staging, 'new-' + i), target.content);
        if (target.previous) await copyFile(target.file, path.join(staging, 'old-' + i));
      }
      for (const [k, removal] of removals.entries()) {
        await rename(removal.full, path.join(staging, 'rm-' + k));
        movedRemovals.push(k);
      }
      for (const [i, target] of targets.entries()) {
        const missing: string[] = [];
        for (let parent = path.dirname(target.file); parent !== dir; parent = path.dirname(parent)) {
          const info = await lstat(parent).catch(error => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; });
          if (info) { if (!info.isDirectory() || info.isSymbolicLink()) throw new GameError('Source directory conflict'); break; }
          missing.push(parent);
        }
        for (const parent of missing.reverse()) { await mkdir(parent); directories.push(parent); }
        await rename(path.join(staging, 'new-' + i), target.file); committed.push(i);
      }
      // Metadata is the final commit step; a failure restores the entire source batch.
      metadataAttempted = true;
      await this.save(id, stored);
      return await this.detail(id);
    } catch (error) {
      const failures: unknown[] = [];
      if (metadataAttempted) try { await rename(path.join(staging, 'metadata'), path.join(dir, 'game.json')); } catch (failure) { failures.push(failure); }
      for (const i of committed.reverse()) try {
        if (targets[i].previous) await rename(path.join(staging, 'old-' + i), targets[i].file);
        else await rm(targets[i].file, { force: true });
      } catch (failure) { failures.push(failure); }
      for (const parent of directories.reverse()) try { await rmdir(parent); } catch (failure) { failures.push(failure); }
      for (const k of movedRemovals.reverse()) try {
        await rename(path.join(staging, 'rm-' + k), removals[k].full);
      } catch (failure) { failures.push(failure); }
      if (failures.length) { keepRecovery = true; throw new AggregateError([error, ...failures], 'Source rollback failed; recovery backups retained in ' + staging); }
      throw error;
    } finally { if (!keepRecovery) await rm(staging, { recursive: true, force: true }); }
  }
  async updateMeta(id: string, patch: GameMetaPatch) { return this.mutate(async () => {
    const { dir } = await this.locate(id, true);
    const allowedKeys = ['title','description','controls','cover','i18n','genre','style','setting','orientation','playableAd','ads'];
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !allowedKeys.includes(key))) throw new GameError('Invalid metadata fields');
    const text = (key: string, value: unknown) => {
      const limit = key === 'title' ? 200 : key === 'controls' ? 4000 : 20000;
      if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new GameError(`Invalid metadata ${key} (1–${limit} characters)`);
      return value.trim();
    };
    const changes: GameMetaPatch = {};
    for (const key of ['title','description','controls'] as const) if (Object.hasOwn(patch,key)) changes[key] = text(key,patch[key]);
    if (Object.hasOwn(patch, 'genre')) {
      if (typeof patch.genre !== 'string' || !(gameGenres as readonly string[]).includes(patch.genre)) throw new GameError('Invalid metadata genre');
      changes.genre = patch.genre as GameGenre;
    }
    if (Object.hasOwn(patch, 'style')) {
      if (patch.style !== null && (typeof patch.style !== 'string' || !(gameStyles as readonly string[]).includes(patch.style))) throw new GameError('Invalid metadata style');
      changes.style = patch.style as GameStyle | null;
    }
    if (Object.hasOwn(patch, 'setting')) {
      if (patch.setting !== null && (typeof patch.setting !== 'string' || !(gameSettings as readonly string[]).includes(patch.setting))) throw new GameError('Invalid metadata setting');
      changes.setting = patch.setting as GameSetting | null;
    }
    if (Object.hasOwn(patch, 'orientation')) {
      if (patch.orientation !== 'landscape' && patch.orientation !== 'portrait') throw new GameError('Invalid metadata orientation');
      changes.orientation = patch.orientation;
    }
    if (Object.hasOwn(patch, 'playableAd')) {
      if (typeof patch.playableAd !== 'boolean') throw new GameError('Invalid metadata playableAd');
      changes.playableAd = patch.playableAd;
    }
    let clearAds = false;
    if (Object.hasOwn(patch, 'ads')) {
      if (patch.ads === null) {
        clearAds = true;
      } else {
        try {
          changes.ads = normalizeGameAdsManifest(patch.ads);
        } catch (error) {
          throw new GameError(error instanceof Error ? error.message : 'Invalid metadata ads');
        }
      }
    }
    const game = await jsonFile<StoredGame>(path.join(dir,'game.json'));
    const nextOrientation = changes.orientation ?? game.orientation ?? 'landscape';
    let clearMismatchedCover = false;
    if (Object.hasOwn(patch,'cover')) {
      const cover = cleanGamePath(patch.cover);
      if (/[?#]/.test(cover) || !/\.(?:png|jpe?g|webp|avif|gif|svg|ico)$/i.test(cover)) throw new GameError('cover must be a project-relative image path');
      if (!(await lstat(await safeFile(dir,cover))).isFile()) throw new GameError('cover must be an existing game image file');
      assertGameCoverSize(gameCoverDimensions(await readFile(await safeFile(dir,cover)),path.extname(cover)), nextOrientation);
      changes.cover = cover;
    } else if (Object.hasOwn(changes, 'orientation') && changes.orientation !== (game.orientation ?? 'landscape') && game.cover) {
      if (!(await storedCoverMatchesOrientation(dir, game.cover, nextOrientation))) {
        clearMismatchedCover = true;
      }
    }
    if (Object.hasOwn(patch,'i18n')) {
      if (!patch.i18n || typeof patch.i18n !== 'object' || Array.isArray(patch.i18n) || Object.keys(patch.i18n).length > 50) throw new GameError('Invalid metadata i18n');
      changes.i18n = {};
      for (const [locale, translation] of Object.entries(patch.i18n)) {
        if (!/^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/.test(locale) || !translation || typeof translation !== 'object' || Array.isArray(translation) || Object.keys(translation).some(key => !['title','description','controls'].includes(key))) throw new GameError('Invalid metadata locale or translation');
        const result: { title?: string; description?: string; controls?: string } = {};
        for (const key of ['title','description','controls'] as const) if (Object.hasOwn(translation,key)) result[key] = text(key,translation[key]);
        changes.i18n[locale] = result;
      }
    }
    if (Object.hasOwn(changes, 'playableAd') && changes.playableAd === true) {
      if (game.multiplayer || nextOrientation !== 'portrait') {
        throw new GameError('playableAd requires a single-player portrait game');
      }
    } else if (changes.orientation === 'landscape' && !Object.hasOwn(changes, 'playableAd')) {
      changes.playableAd = false;
    }
    const prePatchPrompt = game.rawPrompt ?? game.description;
    const formatChanged = Object.hasOwn(changes, 'orientation') || Object.hasOwn(changes, 'playableAd');
    game.rawPrompt ??= game.description;
    // Merge locale fields so updating Chinese controls does not erase other translations.
    if (changes.i18n) {
      const translations = { ...game.i18n };
      for (const [locale, translation] of Object.entries(changes.i18n)) translations[locale] = { ...translations[locale], ...translation };
      changes.i18n = translations;
    }
    if (game.titleCustomized) delete changes.title;
    Object.assign(game,changes);
    if (clearAds) delete game.ads;
    if (clearMismatchedCover) game.cover = null;
    if (formatChanged) {
      game.rawPrompt = formatGameBriefPrompt(stripGameBriefPromptSuffixes(prePatchPrompt), {
        orientation: game.orientation,
        playableAd: game.playableAd,
      });
    }
    if (game.titleCustomized) syncLocalizedTitles(game);
    game.metadataEdited = true;
    game.updatedAt = new Date().toISOString();
    await this.save(id, game); return this.get(id);
  }); }
  async validate(id: string) {
    const game = await this.get(id), diagnostics: { path: string; message: string; code?: string; line?: number; fix?: string }[] = [], warnings: string[] = [];
    const { dir } = await this.locate(id);
    // Playable ads may name app-store destinations for a user-initiated CTA.
    const allowedHosts = game.playableAd ? adStoreHosts : gameCdnHosts;
    for(const file of ['design/plan.md','design/assets.csv','design/verification.md'])try{await this.read(id,file);}catch(error){warnings.push(`Optional planning artifact ${file} not present (skip on Fast Track/Remix): ${(error as Error).message}`);}
    if(!game.cover) warnings.push('No cover image is set; use openmotion_game_capture_cover.');
    let indexHtmlSource = '';
    let entryScripts: string[] = [];
    let inlineScripts: string[] = [];
    for (const relative of ['index.html','client.js']) try {
      const source = (await this.read(id, relative)).content;
      if (relative === 'index.html') {
        indexHtmlSource = source;
        const deps = await gameEntryDependencies(source, dir, game, this.runtimeRoot);
        entryScripts = deps.entryScripts;
        inlineScripts = deps.inlineScripts;
        for (const message of deps.errors) {
          diagnostics.push({ path: relative, message });
        }
      }
      if(game.multiplayer)for(const message of gameRoomEntryErrors(source))diagnostics.push({path:relative,message});
      diagnostics.push(...findDisallowedHostDiagnostics(relative, source, allowedHosts).map(({ path: p, message }) => ({ path: p, message })));
    } catch (e) {
      if (relative !== 'client.js' || (e as NodeJS.ErrnoException).code !== 'ENOENT') diagnostics.push({ path: relative, message: (e as Error).message });
    }
    const moduleGraph = await inspectLocalModuleGraph(dir, entryScripts, inlineScripts, allowedHosts);
    diagnostics.push(...moduleGraph.diagnostics);
    // Full-directory external URL & ad-tracker audit across ALL bundled script/HTML files in the game workspace
    // (catches dynamically loaded scripts, secondary HTML pages, and stale bundle trackers like youlesp.com / youletd.com).
    const allFiles = await inventory(dir);
    const alreadyScanned = new Set<string>(['index.html', 'client.js', ...moduleGraph.visitedModules].map(p => p.toLowerCase()));
    let extraHostDiagnostics = 0;
    const extraWarningKeys = new Set<string>();
    for (const file of allFiles) {
      const lower = file.path.toLowerCase();
      if (alreadyScanned.has(lower)) continue;
      if (lower === 'logic.js' || isPublishRecord(lower) || nonPlayableAuxiliaryPath.test(lower)) continue;
      if (!/\.(?:html?|m?js|cjs)$/i.test(lower)) continue;
      if (file.bytes > LIMIT) continue;
      let source: string;
      try {
        source = await readFile(await safeFile(dir, file.path), 'utf8');
      } catch {
        continue;
      }
      const findings = findDisallowedHostDiagnostics(file.path, source, allowedHosts, {
        stripComments: true,
        onlyNetworkSchemes: true,
      });
      const isCocosEngineRuntime = /(?:^|\/)cocos-js\//.test(lower);
      for (const finding of findings) {
        if (isCocosEngineRuntime && !finding.isTracker) {
          const warnKey = `${file.path}:${finding.host ?? finding.message}`;
          if (!extraWarningKeys.has(warnKey) && extraWarningKeys.size < 20) {
            extraWarningKeys.add(warnKey);
            warnings.push(`Bundled engine script ${file.path} references external host: ${finding.host ?? finding.message}`);
          }
          continue;
        }
        if (extraHostDiagnostics < 25) {
          diagnostics.push({ path: finding.path, message: finding.message });
          extraHostDiagnostics += 1;
        }
      }
    }
    if(game.multiplayer){
      let client='';try{client=(await this.read(id,'client.js')).content;}catch{}
      if(!client)try{client=(await this.read(id,'index.html')).content;}catch{}
      if(!readsRoomQuery(client))warnings.push('Client does not read the room query parameter; auto-join from ?room= on load is required.');
    }
    // Adaptive logic.js check:
    // - Multiplayer games and games whose entry/module graph imports logic.js require valid deterministic logic.js.
    // - Solo games with custom modular ESM entries that do not import logic.js are allowed to omit logic.js
    //   (or leave an untouched starter logic.js unused) without false validation errors or starter warnings.
    const logicInfo = await this.inspectLogicModule(id, dir, game, { entryScripts, moduleGraph });
    const { baseline, logic, logicReadError, hasCustomEntry, changedLines, kitCompareError, isUnusedStarterLogic } = logicInfo;
    if (logicReadError) {
      const logicRequired = game.multiplayer || moduleGraph.importsLogic || (Boolean(baseline) && !hasCustomEntry);
      if (logicRequired || logicReadError.code !== 'ENOENT') diagnostics.push({ path: 'logic.js', message: logicReadError.message });
    }
    if (kitCompareError) {
      warnings.push(`Starter kit comparison unavailable: ${kitCompareError}`);
    } else if (baseline && logic !== null && !isUnusedStarterLogic && changedLines !== null && changedLines < 20) {
      warnings.push('Gameplay still equals the starter kit (fewer than 20 approximate changed lines); implement and playtest the requested mechanics.');
    }
    if (logic !== null && !isUnusedStarterLogic) try {
      const runtime = new GameRuntime(logic, 'validation');
      const players = game.multiplayer ? ['one','two'] : Array.from({ length: Math.max(1, runtime.meta.minPlayers) }, (_, i) => 'player-' + (i + 1));
      runtime.setup(players);
      for (let tick = 0; tick < 50; tick++) { runtime.tick(tick); for (const player of players) { runtime.apply(player, { type: 'noop' }, game.multiplayer); runtime.view(player); } if (runtime.over().over) break; }
    } catch (e) { diagnostics.push({ path: 'logic.js', message: (e as Error).message }); }
    const portability = inspectPublishPortability(moduleGraph.moduleSources, indexHtmlSource);
    for (const item of portability.diagnostics) {
      warnings.push(`Cloud-publish portability warning in ${item.path}: ${item.message}`);
    }
    warnings.push(...portability.warnings);
    const adsAudit = lintGameAds({
      moduleSources: moduleGraph.moduleSources,
      indexHtml: indexHtmlSource,
      manifest: game as unknown as Record<string, unknown>,
    });
    for (const finding of adsAudit.diagnostics) {
      if (finding.severity === 'error') {
        diagnostics.push({
          path: finding.path,
          message: `[${finding.code}] ${finding.message}`,
          code: finding.code,
          line: finding.line,
          fix: finding.fix,
        });
      } else {
        warnings.push(`[${finding.code}] ${finding.path}:${finding.line}: ${finding.message} Fix: ${finding.fix}`);
      }
    }
    if (game.style === '3d' || moduleGraph.importsThree) {
      const hasFixedLogicTick = logicInfo.hasLogicModule
        || [...moduleGraph.moduleSources.values()].some(src => /\btickRate\b|1\s*\/\s*(?:20|30)\b/.test(src));
      warnings.push(...inspect3dKinematicsWarnings(moduleGraph.moduleSources, { hasFixedLogicTick }));
    }
    let playableBudget: { estimatedBytes: number; over2MbMeta: boolean; over3MbCn: boolean; over5MbGlobal: boolean } | undefined;
    if (game.playableAd) {
      const compliance = inspectPlayableAdCompliance(moduleGraph.moduleSources, indexHtmlSource);
      diagnostics.push(...compliance.diagnostics);
      warnings.push(...compliance.warnings);
      const files = allFiles;
      const estimatedBytes = files
        .filter(f => f.path.toLowerCase() !== 'game.json' && !isPublishRecord(f.path) && !nonPlayableAuxiliaryPath.test(f.path.toLowerCase()))
        .reduce((sum, f) => sum + f.bytes, 0);
      playableBudget = {
        estimatedBytes,
        over2MbMeta: estimatedBytes > 2 * 1024 * 1024,
        over3MbCn: estimatedBytes > 3 * 1024 * 1024,
        over5MbGlobal: estimatedBytes > 5 * 1024 * 1024,
      };
      if (playableBudget.over5MbGlobal) {
        warnings.push(`Playable ad raw assets (${estimatedBytes} B) exceed 5 MB global cap; compress assets before export.`);
      } else if (playableBudget.over3MbCn) {
        warnings.push(`Playable ad raw assets (${estimatedBytes} B) exceed 3 MB CN (Douyin/Tencent) cap.`);
      } else if (playableBudget.over2MbMeta) {
        warnings.push(`Playable ad raw assets (${estimatedBytes} B) exceed 2 MB Meta single-HTML cap (backend export will auto-split into zip).`);
      }
    }
    let revisionContract: Record<string, unknown> | undefined;
    try {
      const rawContract = (await this.read(id, 'design/contract.json')).content;
      const parsed = JSON.parse(rawContract);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        revisionContract = parsed as Record<string, unknown>;
      } else {
        diagnostics.push({ path: 'design/contract.json', message: 'Revision baseline contract must be a JSON object.' });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        diagnostics.push({ path: 'design/contract.json', message: `Invalid JSON in design/contract.json: ${(error as Error).message}` });
      }
    }
    return {
      id,
      passed: diagnostics.length === 0,
      hasLogicModule: logicInfo.hasLogicModule,
      diagnostics,
      warnings,
      ...(playableBudget ? { playableBudget } : {}),
      ...(revisionContract ? { revisionContract } : {}),
    };
  }
  async status(id: string, status: unknown) { return this.mutate(async () => {
    if (typeof status !== 'string' || !['building','ready','failed'].includes(status)) throw new GameError('Invalid game status');
    const { dir } = await this.locate(id, true), game = await jsonFile<StoredGame>(path.join(dir,'game.json'));
    if (status === 'ready') assertGameSelfTestsPassed(game);
    if (status === 'building' || status === 'failed') delete game.pristineTemplateCopy;
    // Re-confirming the current status, or delivering a pristine template copy as-is (draft -> ready with its files
    // untouched), changes no content, so it keeps updatedAt: the studio reads updatedAt > createdAt as "the player
    // actually made this game". Playable edits clear pristineTemplateCopy, so a changed copy still moves it.
    const contentUnchanged = game.status === status || (status === 'ready' && game.pristineTemplateCopy === true);
    if (!contentUnchanged) game.updatedAt = new Date().toISOString();
    game.status = status as GameCard['status']; await this.save(id, game); return this.get(id);
  }); }
  async touch(id: string) { return this.mutate(async () => {
    const { dir } = await this.locate(id, true), game = await jsonFile<StoredGame>(path.join(dir,'game.json'));
    game.updatedAt = new Date().toISOString(); await this.save(id, game);
  }); }
  async publish(id: string) { return this.mutate(async () => {
    const { dir } = await this.locate(id, true), validation = await this.validate(id);
    if (!validation.passed) throw new GameError('Game validation failed: ' + JSON.stringify(validation.diagnostics), 409, 'GAME_VALIDATION_FAILED', false);
    const game = await jsonFile<StoredGame>(path.join(dir,'game.json'));
    assertGameSelfTestsPassed(game);
    const warnings: string[] = [...validation.warnings];
    const prompt = game.rawPrompt ?? game.description;
    if (game.title === prompt || game.title === prompt.slice(0,80)) warnings.push('The title still matches the raw prompt; set a concise title with openmotion_game_update_meta.');
    if (game.multiplayer) game.maxPlayers = new GameRuntime((await this.read(id,'logic.js')).content, 'publication').meta.maxPlayers;
    game.status = 'published'; game.updatedAt = new Date().toISOString(); await this.save(id, game);
    let plan='';try{plan=(await this.read(id,'design/plan.md')).content;}catch{/* Optional planning input; missing artifacts already have validation reminders. */}
    const nextSteps=gameNextSteps(plan);nextSteps[2]='Make a gameplay trailer for this game with openmotion_game_trailer.';
    const card = await this.get(id); return { game: card, playUrl: card.playUrl, warnings, nextSteps, ...(card.multiplayer ? { roomInviteUrlPattern: card.playUrl + '?room={room}' } : {}) };
  }); }
  async simulate(id: string, options: {players?:number;scripts?:GameSimulationScripts;maxTicks?:number} = {}) {
    const players = options.players ?? 1;
    const maxTicks = options.maxTicks ?? 2500;
    const rawScripts = options.scripts ?? 'reference';
    const scripts = players === 1
      && Array.isArray(rawScripts)
      && rawScripts.length > 0
      && rawScripts.every(item => item !== null && typeof item === 'object' && !Array.isArray(item))
      ? [rawScripts] as GameSimulationScripts
      : rawScripts;
    if(!Number.isInteger(players)||players<1||players>4)throw new GameError('players must be 1–4', 400, 'GAME_SCRIPT_INVALID', false);
    if(!Number.isInteger(maxTicks)||maxTicks<1||maxTicks>10000)throw new GameError('maxTicks must be 1–10000', 400, 'GAME_SCRIPT_INVALID', false);
    let logicSource: string;
    try { logicSource = (await this.read(id, 'logic.js')).content; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new GameError('This game does not use a deterministic logic.js module; verify gameplay invariants through openmotion_game_playtest and window.__omGame.runSelfTests().', 400, 'GAME_NO_LOGIC_MODULE', false);
      throw error;
    }
    try {
      const runtime=new GameRuntime(logicSource,'game-simulation');
      if(players<runtime.meta.minPlayers||players>runtime.meta.maxPlayers)throw new GameError('Player count is outside the logic meta limits', 400, 'GAME_SCRIPT_INVALID', false);
      const ids=Array.from({length:players},(_,i)=>'player-'+(i+1));runtime.setup(ids);
      const choices=typeof scripts==='string'?Array(players).fill(scripts):scripts;
      if(!Array.isArray(choices)||choices.length!==players)throw new GameError('Supply one simulation route per player', 400, 'GAME_SCRIPT_INVALID', false);
      const routes=choices.map((route,i)=>validateSimulationRoute(route==='idle'?[]:route==='reference'?runtime.referenceRoute(i):route));
      const actionCount=routes.reduce((total,route)=>total+route.reduce((sum,step)=>sum+Math.max(0,Math.min(maxTicks,step.toTick)-step.fromTick+1),0),0);
      if(actionCount>100000)throw new GameError('Simulation exceeds 100000 scripted input applications', 400, 'GAME_SCRIPT_INVALID', false);
      const timeline:{tick:number;state:unknown}[]=[{tick:0,state:runtime.summary(ids[0])}];
      let tick=0,last=JSON.stringify(timeline[0].state),lastKey=simulationMilestone(timeline[0].state);
      const sampleEvery=Math.max(1,Math.ceil(maxTicks/50));
      for(tick=1;tick<=maxTicks;tick++){
        runtime.tick(tick);
        for(let i=0;i<ids.length;i++)for(const step of routes[i])if(tick>=step.fromTick&&tick<=step.toTick)runtime.apply(ids[i],step.action);
        const over=runtime.over();
        if(tick%sampleEvery===0||over.over){const state=runtime.summary(ids[0]),serialized=JSON.stringify(state);if(serialized!==last||over.over){timeline.push({tick,state});last=serialized;lastKey=simulationMilestone(state);}}
        else {const state=runtime.summary(ids[0]),key=simulationMilestone(state);if(key!==lastKey){timeline.push({tick,state});lastKey=key;last=JSON.stringify(state);}}
        if(timeline.length>100)timeline.splice(1,1);
        if(over.over)break;
      }
      tick=Math.min(tick,maxTicks);
      if(timeline.at(-1)?.tick!==tick){if(timeline.length>=100)timeline.splice(1,1);timeline.push({tick,state:runtime.summary(ids[0])});}
      return {id,players,maxTicks,result:{...runtime.over(),tick},timeline,scope:runtime.meta.simulationScope === 'rule-observations'
        ? 'Deterministic replay of observations passed to production rules. Covers rule decisions; excludes the mechanics that produce those observations.'
        : 'Deterministic logic-only simulation with ordinary validated inputs; not browser, rendering or human acceptance.'};
    } catch (error) {
      if (error instanceof GameError) throw error;
      throw new GameError(`logic.js simulation failed: ${error instanceof Error ? error.message : String(error)}`, 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
  }
  private async trailerStorage(id:string,create=false) {
    const located=await this.locateCard(id),workspace=path.dirname(this.root);
    const root=located.source==='mine'?located.dir:path.join(workspace,'game-trailers',located.resolvedId);
    if(create){
      await safeFile(located.source==='mine'?root:workspace,located.source==='mine'?'trailer/job.json':`game-trailers/${located.resolvedId}/trailer/job.json`,true);
      await mkdir(path.join(root,'trailer'),{recursive:true});
    }
    return root;
  }
  private async readTrailer(id:string):Promise<GameTrailer|null> {
    const root=await this.trailerStorage(id);
    let job:StoredTrailer;
    try{job=await jsonFile<StoredTrailer>(await safeFile(root,'trailer/job.json'));}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
    if(trailerRunning(job.status)&&activeGameTrailers.get(root)?.runId!==job.runId&&!trailerOwnerAlive(job.ownerPid)){
      job={...job,status:'failed',error:'Trailer interrupted by a service restart. Start again; existing clips were preserved.',updatedAt:new Date().toISOString()};
      await saveJson(await safeFile(root,'trailer/job.json',true),job);
    }
    return publicTrailer(job);
  }
  async trailer(id:string):Promise<GameTrailer> {
    const job=await this.readTrailer(id);if(!job)throw new GameError('No trailer job exists for this game',404);return job;
  }
  private async updateTrailer(id:string,runId:string,patch:Partial<GameTrailer>) {
    const root=await this.trailerStorage(id),file=await safeFile(root,'trailer/job.json');
    const job=await jsonFile<StoredTrailer>(file);
    if(job.runId!==runId||activeGameTrailers.get(root)?.runId!==runId)return;
    if(patch.status&&patch.status!==job.status&&!trailerTransition(job.status,patch.status))throw new GameError(`Invalid trailer transition: ${job.status} → ${patch.status}`);
    await saveJson(file,{...job,...patch,updatedAt:new Date().toISOString()});
  }
  async startTrailer(id:string, options: { mode?: 'default' | 'playable_fail_close' } = {}):Promise<GameTrailer> {return this.mutate(()=>new WorkspaceStore(path.dirname(this.root)).lock(async()=>{
    const mode = options.mode === 'playable_fail_close' ? 'playable_fail_close' : 'default';
    const game=await this.get(id);
    if(!['ready','published'].includes(game.status))throw new GameError('The game must be ready or published before recording a trailer',409);
    if(game.external)throw new GameError('External games cannot be recorded locally. Import a playable local game first.',409);
    const validation=await this.validate(id);if(!validation.passed)throw new GameError('Game validation failed before trailer recording: '+JSON.stringify(validation.diagnostics),409,'GAME_VALIDATION_FAILED',false);
    const root=await this.trailerStorage(id,true);
    if(game.trailer&&trailerRunning(game.trailer.status))return this.trailer(id);
    const runId=randomUUID(),job:StoredTrailer={runId,ownerPid:process.pid,status:'recording',progress:0,clips:[],updatedAt:new Date().toISOString()};
    await saveJson(await safeFile(root,'trailer/job.json',true),job);
    const promise=Promise.resolve().then(async()=>{
      try{
        const recorded=await this.recordTrailer(id,root,runId,async current=>this.updateTrailer(id,runId,{progress:.1+current.length*.08,clips:current.map(file=>`/api/games/${id}/play/${file}`)}),{mode});
        await this.updateTrailer(id,runId,{status:'composing',progress:.4});
        const projectId=await this.composeTrailer(game,root,recorded.clips,async projectId=>this.updateTrailer(id,runId,{projectId}),{mode,withAudio:recorded.hasAudio});
        await this.updateTrailer(id,runId,{status:'rendering',progress:.7,projectId});
        const rendered=await this.renderTrailer(projectId,{withAudio:recorded.hasAudio});
        const output=await safeFile(root,'trailer/trailer.mp4',true);await copyFile(rendered,output);
        await this.updateTrailer(id,runId,{status:'ready',progress:1,videoUrl:`/api/games/${id}/play/trailer/trailer.mp4`});
      }catch(error){const stage=(await this.readTrailer(id))?.status??'Trailer';await this.updateTrailer(id,runId,{status:'failed',error:(stage+' failed: '+(error instanceof Error?error.message:String(error))).slice(0,2000)});}
    }).finally(()=>{if(activeGameTrailers.get(root)?.runId===runId)activeGameTrailers.delete(root);});
    activeGameTrailers.set(root,{runId,promise});void promise.catch(()=>{});
    return publicTrailer(job);
  }));}
  protected async recordTrailer(id:string,root:string,runId:string,onClip:(clips:string[])=>Promise<void>,options:{mode?:'default'|'playable_fail_close'}={}):Promise<{clips:string[];hasAudio:boolean}> {
    const {ffmpeg}=verificationBinaries();
    const available=await execute(ffmpeg,['-version'],pluginRoot,10000);if(available.code)throw new GameError('Local ffmpeg is unavailable; configure FFMPEG_PATH. No download was attempted.');
    const mode = options.mode === 'playable_fail_close' ? 'playable_fail_close' : 'default';
    const result=await this.runBrowser(id,1,[[]],0,undefined,true,mode==='playable_fail_close'?{viewport:{width:720,height:1280}}:{}, {root,runId,ffmpeg,onClip,mode});
    return {clips:result.recordedClips,hasAudio:Boolean(result.recordedWithAudio)};
  }
  protected async composeTrailer(game:GameCard,root:string,clips:string[],onProject:(id:string)=>Promise<void>,options:{mode?:'default'|'playable_fail_close';withAudio?:boolean}={}):Promise<string> {
    const {Phase1Service}=await import('./phase1.ts');
    const store=new WorkspaceStore(path.dirname(this.root));
    const phase1=new Phase1Service(store,this.runtimeRoot,{origin:()=> 'http://127.0.0.1',nativeUrl:()=>undefined,openProject:async()=>{},mutation:async task=>task(),cancel:async()=>{throw new Error('Trailer composition does not cancel exports');}});
    const title=((game.i18n?.['zh-CN']?.title||game.title)+' · Trailer').replace(/[\x00-\x1f]/g,' ').slice(0,100);
    const created=await phase1.call('openmotion_create_project',{projectType:'natural_language',title,namingLanguage:'zh-CN',requirements:`Editable gameplay trailer for local game ${game.id}. Title, gameplay highlights and Play now end card. ${options.withAudio ? 'Captured in-page gameplay audio.' : 'Silent capture; no music generated.'}`,requestId:randomUUID()});
    const projectId=created.projectId as string;await onProject(projectId);
    const project=store.forProject(projectId),media:string[]=[];
    for(let i=0;i<clips.length;i++){
      const target=`assets/gameplay-${i+1}.mp4`,source=await safeFile(root,clips[i]);
      await project.importAsset((await project.get()).revision,source,target);media.push(target);
    }
    const located=await this.locate(game.id),stored=await jsonFile<GameCard>(path.join(located.dir,'game.json'));
    let coverSource:string,coverPath:string;
    if(stored.cover&&!/^(?:[a-z]+:|\/)/i.test(stored.cover)){
      coverSource=await safeFile(located.dir,stored.cover);coverPath='assets/cover'+path.extname(stored.cover).toLowerCase();
    }else{
      coverSource=await safeFile(root,'trailer/poster.png',true);coverPath='assets/cover.png';
      const {ffmpeg}=verificationBinaries();const poster=await execute(ffmpeg,['-y','-ss','0.5','-i',await safeFile(root,clips[0]),'-frames:v','1',coverSource],root,30000);
      if(poster.code)throw new GameError('Could not create a local gameplay poster: '+poster.stderr.slice(-500));
    }
    await project.importAsset((await project.get()).revision,coverSource,coverPath);
    const {files}=gameTrailerComposition(game,media,coverPath,{withAudio:options.withAudio,mode:options.mode});
    await project.writeFiles((await project.get()).revision,files);
    return projectId;
  }
  protected async renderTrailer(projectId:string,options:{withAudio?:boolean}={}):Promise<string> {
    // Preflight existing files so exportExpectation's ensureRuntime(false) cannot install dependencies.
    const installed=JSON.parse(await readFile(path.join(this.runtimeRoot,'node_modules/hyperframes/package.json'),'utf8'));
    if(installed.version!==HYPERFRAMES_VERSION)throw new GameError('The pinned HyperFrames runtime is not installed; trailer rendering did not install anything.');
    await access(path.join(this.runtimeRoot,'node_modules/gsap/dist/gsap.min.js'));
    await access(path.join(this.runtimeRoot,'node_modules/hyperframes/dist/studio/index.html'));
    const {nativeRuntimeStatus}=await import('./scripts/npm-runtime.mjs');const native=await nativeRuntimeStatus(pluginRoot);
    if(native.managed&&!native.capabilities.export)throw new GameError('Existing native export components are unavailable. Prepare them separately; this trailer did not download or install anything.');
    const store=new WorkspaceStore(path.dirname(this.root)),project=store.forProject(projectId);
    const job=await project.requestExport((await project.get()).revision,{phase1:true,audio:options.withAudio?'optional':'silent',requestId:randomUUID()});
    const {renderNext}=await import('./server.ts');
    const end=Date.now()+30*60*1000;
    while(Date.now()<end){
      const current=await project.job(job.id);
      if(current?.state==='completed')return project.exportPath(current);
      if(current&&['failed','cancelled'].includes(current.state))throw new GameError('Trailer export failed: '+(current.error??current.state));
      // MCP-only hosts may have no periodic server worker; drain earlier queued exports too.
      if(current?.state==='pending')await renderNext(store,this.runtimeRoot);
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    throw new GameError('Trailer rendering timed out; inspect the native export job before retrying.');
  }

  private browserActive = false;
  private browserWaiters: Array<{ resolve: () => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }> = [];
  browserQueueMaxWaiting = 4;
  browserQueueTimeoutMs = 45_000;

  private acquireBrowserSlot(): Promise<void> {
    if (!this.browserActive) {
      this.browserActive = true;
      return Promise.resolve();
    }
    if (this.browserWaiters.length >= this.browserQueueMaxWaiting) {
      return Promise.reject(new GameError('Headless browser queue is full; wait for active playtests/captures to finish', 409, 'GAME_BROWSER_BUSY', false));
    }
    return new Promise<void>((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const idx = this.browserWaiters.indexOf(waiter);
          if (idx >= 0) this.browserWaiters.splice(idx, 1);
          reject(new GameError('Timed out waiting for active headless game run to finish', 409, 'GAME_BROWSER_BUSY', false));
        }, this.browserQueueTimeoutMs),
      };
      waiter.timer.unref?.();
      this.browserWaiters.push(waiter);
    });
  }

  private releaseBrowserSlot() {
    const next = this.browserWaiters.shift();
    if (next) {
      clearTimeout(next.timer);
      next.resolve();
    } else {
      this.browserActive = false;
    }
  }

  playtestDiagnosticsDir(id: string): string {
    return path.join(path.dirname(this.root), '.diagnostics', 'playtests', idPart(id));
  }

  private async ensurePlaytestDiagnosticsDir(id: string): Promise<string> {
    const workspace = path.dirname(this.root);
    const diagRoot = path.join(workspace, '.diagnostics');
    const playtestsRoot = path.join(diagRoot, 'playtests');
    const targetDir = path.join(playtestsRoot, idPart(id));
    for (const dirPath of [diagRoot, playtestsRoot, targetDir]) {
      await mkdir(dirPath, { recursive: true });
      if ((await lstat(dirPath)).isSymbolicLink()) throw new GameError('Symlink playtest diagnostics directory');
    }
    return targetDir;
  }

  async playtestDiagnosticFile(id: string, filename: string): Promise<{ data: Buffer; mime: string }> {
    const clean = cleanGamePath(filename);
    if (clean.includes('/') || !/\.(?:png|jpe?g|webp)$/i.test(clean)) {
      throw new GameError('Playtest diagnostic file not found', 404);
    }
    const diagDir = this.playtestDiagnosticsDir(id);
    const file = await safeFile(diagDir, clean);
    return { data: await readFile(file), mime: mime[path.extname(file).toLowerCase()] ?? 'application/octet-stream' };
  }

  async captureCover(id: string, options: {room?: string;actions?:GameBrowserAction[];delayMs?:number;waitForReadyMs?:number;viewport?:Partial<GameViewport>} = {}) {
    const delay=options.delayMs??1000;
    if(!Number.isInteger(delay)||delay<0||delay>10000)throw new GameError('delayMs must be 0–10000', 400, 'GAME_SCRIPT_INVALID', false);
    if(options.waitForReadyMs!==undefined&&(!Number.isInteger(options.waitForReadyMs)||options.waitForReadyMs<0||options.waitForReadyMs>30000))throw new GameError('waitForReadyMs must be 0–30000', 400, 'GAME_SCRIPT_INVALID', false);
    const current = await this.get(id);
    const timeouts = gameReadinessTimeouts(current, options.waitForReadyMs);
    const viewport = gameViewportFor(current, options.viewport);
    const actions=validateGameScript(normalizePlaytestActions(options.actions??[]), viewport);
    const result=await this.runBrowser(id,1,[actions],delay,options.room,true,{waitForReadyMs:timeouts.waitForReadyMs,viewport});
    const game=await this.updateMeta(id,{cover:'assets/cover.png'});
    return {game,cover:'assets/cover.png',screenshotPath:result.clients[0].screenshotPath,width:viewport.width,height:viewport.height,diagnostics:result.clients[0]};
  }
  async playtest(id: string, options: {clients?:number;scripts?:GameBrowserAction[][]|GameBrowserAction[];durationMs?:number;room?:string;movementThreshold?:number;expectedPhase?:string;requireSelfTests?:boolean;waitForReadyMs?:number;viewport?:Partial<GameViewport>;query?:string|Record<string,string|number|boolean>;containerAudit?:boolean;audioAudit?:boolean;personaAudit?:boolean} = {}) {
    const clients=options.clients??1,duration=options.durationMs??3000;
    if(!Number.isInteger(clients)||clients<1||clients>4)throw new GameError('clients must be 1–4', 400, 'GAME_SCRIPT_INVALID', false);
    if(!Number.isInteger(duration)||duration<0||duration>60000)throw new GameError('durationMs must be 0–60000', 400, 'GAME_SCRIPT_INVALID', false);
    const normalizedScripts = options.scripts !== undefined
      ? normalizePlaytestScripts(options.scripts, clients === 1) as GameBrowserAction[][]
      : undefined;
    if(normalizedScripts!==undefined&&(!Array.isArray(normalizedScripts)||normalizedScripts.length>clients))throw new GameError(`Supply at most one script per client. ${PLAYTEST_VALID_ACTION_EXAMPLE}`, 400, 'GAME_SCRIPT_INVALID', false);
    if(options.movementThreshold!==undefined&&(!Number.isFinite(options.movementThreshold)||options.movementThreshold<0||options.movementThreshold>100))throw new GameError('movementThreshold must be 0–100', 400, 'GAME_SCRIPT_INVALID', false);
    if(options.expectedPhase!==undefined&&(typeof options.expectedPhase!=='string'||!options.expectedPhase||options.expectedPhase.length>64))throw new GameError('Invalid expectedPhase', 400, 'GAME_SCRIPT_INVALID', false);
    if(options.waitForReadyMs!==undefined&&(!Number.isInteger(options.waitForReadyMs)||options.waitForReadyMs<0||options.waitForReadyMs>30000))throw new GameError('waitForReadyMs must be 0–30000', 400, 'GAME_SCRIPT_INVALID', false);
    if (options.requireSelfTests !== undefined && typeof options.requireSelfTests !== 'boolean') throw new GameError('requireSelfTests must be a boolean', 400, 'GAME_SCRIPT_INVALID', false);
    const queryParams = normalizePlaytestQuery(options.query);
    const current = await this.get(id);
    const viewport = gameViewportFor(current, options.viewport);
    const defaultMove:GameBrowserAction[]=[{type:'key',key:'d',event:'down'},{type:'wait',ms:350},{type:'key',key:'d',event:'up'}];
    const scripts=Array.from({length:clients},(_,i)=>validateGameScript(normalizedScripts?.[i]??(normalizedScripts?[]:defaultMove), viewport));
    const explicitScriptInputs = Array.from({ length: clients }, (_, i) =>
      Boolean(normalizedScripts?.[i]?.some(a => a.type === 'key' || a.type === 'mouse' || a.type === 'action')),
    );
    const started = options.requireSelfTests && current.source === 'mine' ? await this.mutate(async () => {
      const { dir } = await this.locate(id, true);
      const game = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
      if (!game.selfTestVerification) return null;
      const checkId = randomUUID();
      game.selfTestVerification = { checkId, passed: false };
      await this.save(id, game);
      return { checkId, revision: game.updatedAt };
    }) : null;
    const result = await this.runBrowser(id,clients,scripts,duration,options.room,false,{...options,queryParams,viewport,explicitScriptInputs});
    if (started) await this.mutate(async () => {
      const { dir } = await this.locate(id, true);
      const game = await jsonFile<StoredGame>(path.join(dir, 'game.json'));
      if (game.selfTestVerification?.checkId !== started.checkId || game.updatedAt !== started.revision) {
        throw new GameError('The game changed or a newer playtest started. Pass playtest with requireSelfTests=true on the latest version.', 409, 'GAME_SELF_TEST_FAILED', false);
      }
      game.selfTestVerification.passed = true;
      await this.save(id, game);
    });
    return result;
  }
  private async recordGameClips(page:Page,recording:{root:string;runId:string;ffmpeg:string;onClip:(clips:string[])=>Promise<void>;mode?:'default'|'playable_fail_close'},drive:(page:Page,actions:GameBrowserAction[])=>Promise<void>,clips:string[],report:{consoleErrors:string[];failedRequests:{url:string;error:string}[]},viewport:GameViewport = LANDSCAPE_GAME_VIEWPORT, selectorTimeoutMs = GAME_RECORDING_READY_TIMEOUT_MS):Promise<boolean> {
    if(report.consoleErrors.length||report.failedRequests.length)throw new GameError('Game failed to load for recording: '+[...report.consoleErrors,...report.failedRequests.map(r=>r.error+' '+r.url)].join('; ').slice(0,1200));
    await page.waitForSelector('canvas, #game',{timeout:selectorTimeoutMs});
    await new Promise(resolve=>setTimeout(resolve,recording.mode==='playable_fail_close'?800:2000));
    const keys=['w','d','s','a'];
    const cx = Math.round(viewport.width / 2);
    const cy = Math.round(viewport.height / 2);
    const scaleFilter = `fps=30,scale=${viewport.width}:${viewport.height}:force_original_aspect_ratio=decrease,pad=${viewport.width}:${viewport.height}:(ow-iw)/2:(oh-ih)/2,tpad=stop_mode=clone:stop_duration=5`;
    const frameScaleFilter = `fps=30,scale=${viewport.width}:${viewport.height}`;
    let anyAudioMuxed = false;
    for(let index=0;index<3;index++){
      if(index)await new Promise(resolve=>setTimeout(resolve,recording.mode==='playable_fail_close'?900:2000+index*1000));
      const ended=await page.evaluate((terminalPhases: readonly string[])=>{const h=(window as any).__omGame;const s=typeof h?.getState==='function'?h.getState():typeof h?.state==='function'?h.state():undefined;return Boolean(s?.result||(typeof s?.phase==='string'&&terminalPhases.includes(s.phase)));},[...TERMINAL_GAME_PHASES]);
      if(ended && (recording.mode !== 'playable_fail_close' || index < 2)){const restart=await page.$('#restart:not([disabled]), #play-again:not([disabled])');if(restart)await restart.click();else await page.evaluate(()=>{const h=(window as any).__omGame;if(typeof h?.restart==='function'){h.restart();if(typeof h?.start==='function')h.start();}});}
      const isKit=await page.evaluate(()=>{const h=(window as any).__omGame;const s=typeof h?.getState==='function'?h.getState():typeof h?.state==='function'?h.state():undefined;return Boolean(s?.rules);});
      const actions:GameBrowserAction[] = recording.mode === 'playable_fail_close'
        ? (index === 0
          ? [
            {type:'mouse',event:'down',x:cx,y:Math.round(viewport.height*0.68)},
            {type:'mouse',event:'move',x:Math.round(viewport.width*0.72),y:Math.round(viewport.height*0.64)},
            {type:'wait',ms:650},
            {type:'mouse',event:'move',x:Math.round(viewport.width*0.28),y:Math.round(viewport.height*0.60)},
            {type:'wait',ms:750},
            {type:'mouse',event:'up',x:Math.round(viewport.width*0.28),y:Math.round(viewport.height*0.60)},
            {type:'mouse',event:'click',x:cx,y:Math.round(viewport.height*0.52)},
            {type:'wait',ms:1800},
          ]
          : index === 1
            ? [
              {type:'mouse',event:'down',x:Math.round(viewport.width*0.35),y:Math.round(viewport.height*0.70)},
              {type:'mouse',event:'move',x:Math.round(viewport.width*0.78),y:Math.round(viewport.height*0.66)},
              {type:'wait',ms:550},
              {type:'mouse',event:'move',x:Math.round(viewport.width*0.22),y:Math.round(viewport.height*0.62)},
              {type:'wait',ms:550},
              {type:'mouse',event:'move',x:Math.round(viewport.width*0.68),y:Math.round(viewport.height*0.58)},
              {type:'wait',ms:650},
              {type:'mouse',event:'up',x:Math.round(viewport.width*0.68),y:Math.round(viewport.height*0.58)},
              {type:'wait',ms:1800},
            ]
            : [
              // Fail-close finale: intentional hesitation so near-miss hazard / end-card CTA lands cleanly on camera.
              {type:'mouse',event:'click',x:Math.round(viewport.width*0.52),y:Math.round(viewport.height*0.64)},
              {type:'wait',ms:3600},
            ])
        : [
          {type:'key',key:keys[index],event:'down'},{type:'wait',ms:900},{type:'key',key:keys[index],event:'up'},
          {type:'key',key:keys[(index+1)%4],event:'down'},{type:'wait',ms:800},{type:'key',key:'Space'},{type:'key',key:keys[(index+1)%4],event:'up'},
          {type:'key',key:'e'},{type:'key',key:keys[(index+2)%4],event:'down'},{type:'wait',ms:1000},{type:'key',key:keys[(index+2)%4],event:'up'},
          {type:'key',key:keys[(index+3)%4],event:'down'},{type:'wait',ms:900},{type:'key',key:keys[(index+3)%4],event:'up'},{type:'wait',ms:1400},
        ];
      if(recording.mode !== 'playable_fail_close' && !isKit){actions.unshift({type:'mouse',event:'down',x:cx,y:cy});actions.push({type:'mouse',event:'up',x:cx,y:cy});}
      const relative=`trailer/clips/${recording.runId}-${index+1}.mp4`,target=await safeFile(recording.root,relative,true);
      await mkdir(path.dirname(target),{recursive:true});
      const temp=await mkdtemp(path.join(tmpdir(),'openmotion-trailer-frames-'));
      try{
        const raw=path.join(temp,'recording.webm');let recorded=false;
        const captureInPageAudio = recording.mode === 'playable_fail_close';
        if (captureInPageAudio) {
          await page.evaluate(() => { (window as any).__omTrailerAudio?.start?.(); }).catch(() => {});
        }
        const stopInPageAudio = async (): Promise<string | null> => {
          if (!captureInPageAudio) return null;
          const b64 = await page.evaluate(async () => (window as any).__omTrailerAudio?.stop?.() ?? null).catch(() => null);
          if (typeof b64 !== 'string' || b64.length < 64) return null;
          const audioPath = path.join(temp, 'clip-audio.webm');
          await writeFile(audioPath, Buffer.from(b64, 'base64'));
          return audioPath;
        };
        const encodeClip = async (inputArgs: string[], vf: string, audioPath: string | null) => {
          if (audioPath) {
            const withAudio = await execute(recording.ffmpeg, ['-y', ...inputArgs, '-i', audioPath, '-vf', vf, '-t', '5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', target], recording.root, 60000);
            if (!withAudio.code) { anyAudioMuxed = true; return withAudio; }
          }
          return execute(recording.ffmpeg, ['-y', ...inputArgs, '-an', '-vf', vf, '-t', '5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', target], recording.root, 60000);
        };
        try{
          const recorder=await page.screencast({path:raw as `${string}.webm`,format:'webm',fps:30,ffmpegPath:recording.ffmpeg});
          recorder.on('error',()=>{});
          try{await drive(page,actions);}finally{await recorder.stop();}
          const audioPath = await stopInPageAudio();
          const converted=await encodeClip(['-i', raw], scaleFilter, audioPath);
          if(converted.code)throw new Error(converted.stderr.slice(-800));recorded=true;
        }catch{
          // Browser builds without screencast support still use real page frames, never placeholder video.
          let frames=0;const start=performance.now();
          await Promise.all([drive(page,actions),(async()=>{while(performance.now()-start<5000){await page.screenshot({path:path.join(temp,`frame-${String(frames++).padStart(4,'0')}.jpg`) as `${string}.jpg`,type:'jpeg',quality:85});const wait=frames*100-(performance.now()-start);if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));}})()]);
          const audioPath = await stopInPageAudio();
          if(frames<2)throw new GameError('Too few real gameplay frames were captured');
          const converted=await encodeClip(['-framerate', String(frames/5), '-i', path.join(temp,'frame-%04d.jpg')], frameScaleFilter, audioPath);
          if(converted.code)throw new GameError('Gameplay frame encoding failed: '+converted.stderr.slice(-800));recorded=true;
        }
        if(recorded){if(!(await lstat(target)).size)throw new GameError('Gameplay encoder produced an empty clip');clips.push(relative);await recording.onClip([...clips]);}
      }finally{await rm(temp,{recursive:true,force:true});}
    }
    return anyAudioMuxed;
  }

  private async runBrowser(id: string, clients: number, scripts: GameBrowserAction[][], durationMs: number, requestedRoom: string | undefined, cover: boolean, expectations: {movementThreshold?:number;expectedPhase?:string;requireSelfTests?:boolean;waitForReadyMs?:number;viewport?:Partial<GameViewport>;explicitScriptInputs?:boolean[];queryParams?:URLSearchParams;containerAudit?:boolean;audioAudit?:boolean;personaAudit?:boolean} = {}, recording?:{root:string;runId:string;ffmpeg:string;onClip:(clips:string[])=>Promise<void>;mode?:'default'|'playable_fail_close'}) {
    const located=await this.locate(id,!recording),dir=recording?.root??located.dir,game=await this.get(id);
    if(clients>game.maxPlayers)throw new GameError('Requested clients exceed game capacity', 400, 'GAME_SCRIPT_INVALID', false);
    const viewport = gameViewportFor(game, expectations.viewport);
    const room=requestedRoom===undefined?'test-'+randomUUID():idPart(requestedRoom);
    let browser:Browser|undefined,profile:string|undefined;
    const store = new WorkspaceStore(path.dirname(this.root));
    const server=createServer((req,res)=>{
      const url=new URL(req.url??'/','http://localhost');
      if (/^\/motion-api\/assets\/[^/]+\/versions\/[^/]+\/(?:media|file)$/.test(url.pathname)) {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Headers': 'Range' });
          res.end();
          return;
        }
        if (req.method === 'GET' || req.method === 'HEAD') {
          url.pathname = url.pathname.replace(/^\/motion-api\//, '/api/');
          void assetHttp(req, res, url, store).catch((error: any) => {
            if (res.headersSent) res.destroy();
            else {
              const msg = String(error?.message ?? '');
              const notFound = error?.code === 'ENOENT' || /ASSET_VERSION_UNAVAILABLE|not found/i.test(msg);
              res.writeHead(notFound ? 404 : 500, { 'Access-Control-Allow-Origin': '*' });
              res.end();
            }
          });
          return;
        }
      }
      if(req.method==='GET'&&url.pathname==='/favicon.ico'){res.writeHead(204);res.end();return;}
      if(req.method!=='GET'||!url.pathname.startsWith(`/api/games/${id}/play/`)){res.writeHead(404);res.end();return;}
      void gameHttp(req,res,url,path.dirname(this.root),async()=>({})).catch(()=>{res.writeHead(500);res.end();});
    });
    const closeRooms=attachGameRooms(server,path.dirname(this.root));
    await this.acquireBrowserSlot();
    try {
      const puppeteer=await browserAutomation(this.runtimeRoot);
      const executablePath=await browserExecutable();
      profile=await mkdtemp(path.join(tmpdir(),'openmotion-game-chrome-'));
      await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
      const address=server.address();if(!address||typeof address==='string')throw new GameError('Local game server failed to listen');
      const origin=`http://127.0.0.1:${address.port}`;
      browser = await launchGameBrowser(puppeteer, { executablePath, userDataDir: profile, timeout: 20000, defaultViewport: viewport });
      const timeouts = gameReadinessTimeouts(game, expectations.waitForReadyMs);
      const waitForReadyMs = timeouts.waitForReadyMs;
      const rootTimeoutMs = timeouts.rootTimeoutMs;
      const playtestDir = !cover && !recording ? await this.ensurePlaytestDiagnosticsDir(id) : null;
      const pages:Page[]=[];
      const reports=await Promise.all(Array.from({length:clients},async(_,i)=>{
        const context=await browser!.createBrowserContext(),page=await context.newPage();pages[i]=page;
        await page.setViewport(viewport);
        const consoleErrors:string[]=[],failedRequests:{url:string;error:string}[]=[];
        const criticalAssetFailures:{url:string;error:string;resourceType:string}[]=[];
        page.on('console',m=>{if(m.type()==='error'&&consoleErrors.length<100)consoleErrors.push(m.text().slice(0,2000));});
        page.on('pageerror',e=>{if(consoleErrors.length<100)consoleErrors.push(String(e).slice(0,2000));});
        page.on('requestfailed',r=>{
          const reqUrl = r.url().slice(0,2000);
          const error = r.failure()?.errorText??'Request failed';
          const resourceType = r.resourceType();
          if(failedRequests.length<100)failedRequests.push({url:reqUrl,error});
          if(criticalAssetFailures.length<50 && isCriticalGameAssetFailure(reqUrl, origin, resourceType, error)) {
            criticalAssetFailures.push({url:reqUrl,error,resourceType});
          }
        });
        page.on('response',r=>{
          if(r.status()<400)return;
          const reqUrl = r.url().slice(0,2000);
          const error = `HTTP ${r.status()}`;
          const resourceType = r.request().resourceType();
          if(failedRequests.length<100)failedRequests.push({url:reqUrl,error});
          if(criticalAssetFailures.length<50 && isCriticalGameAssetFailure(reqUrl, origin, resourceType)) {
            criticalAssetFailures.push({url:reqUrl,error,resourceType});
          }
        });
        page.on('dialog',d=>{void d.dismiss();});
        page.on('popup',p=>{void p?.close();});
        await page.setRequestInterception(true);
        page.on('request',r=>{const url=r.url();void (url.startsWith(origin+'/')||url.startsWith('data:')||url.startsWith('blob:')?r.continue():r.abort('blockedbyclient')).catch(()=>{});});
        await page.evaluateOnNewDocument(`(()=>{
          // Keep concurrent headless clients rendering; this run does not test background suspension.
          Object.defineProperty(document,'hidden',{get:()=>false,configurable:true});
          Object.defineProperty(document,'visibilityState',{get:()=>'visible',configurable:true});
          const probe=window.__openmotionGameProbe={frames:0,roomJoined:false,playerCount:0,joinedAtMs:null};
          const joined=()=>{probe.roomJoined=true;if(probe.joinedAtMs===null)probe.joinedAtMs=performance.now();};
          const Original=window.WebSocket;
          window.WebSocket=class extends Original{constructor(...args){super(...args);this.addEventListener('message',event=>{try{const m=JSON.parse(event.data);if(m.type==='joined'){joined();probe.playerCount=m.players?.length??0;}if(m.type==='state'&&m.view?.players)probe.playerCount=Object.values(m.view.players).filter(p=>p.connected!==false).length;}catch{}});}};
          function frame(){probe.frames++;try{const hook=window.__omGame;const state=typeof hook?.getState==='function'?hook.getState():typeof hook?.state==='function'?hook.state():undefined;if(state?.selfId&&state.players?.[state.selfId]&&state.players[state.selfId].connected!==false)joined();}catch{}requestAnimationFrame(frame);}requestAnimationFrame(frame);
        })();`);
        if (expectations.audioAudit) {
          await page.evaluateOnNewDocument(`(()=>{
            const audioProbe = window.__openmotionAudioProbe = { contextsCreated: 0, firstGestureAtMs: null, preGestureRunning: false, peakLinear: 0, clippedSamples: 0, contexts: [] };
            const markGesture = () => { if (audioProbe.firstGestureAtMs === null) audioProbe.firstGestureAtMs = performance.now(); };
            for (const ev of ['pointerdown','mousedown','touchstart','keydown']) window.addEventListener(ev, markGesture, { capture: true, passive: true });
            const OrigAudioCtx = window.AudioContext || window.webkitAudioContext;
            if (OrigAudioCtx) {
              const WrappedAudioCtx = class extends OrigAudioCtx {
                constructor(...args) {
                  super(...args);
                  audioProbe.contextsCreated += 1;
                  audioProbe.contexts.push(this);
                  if (audioProbe.firstGestureAtMs === null && this.state === 'running') audioProbe.preGestureRunning = true;
                  this.addEventListener?.('statechange', () => {
                    if (audioProbe.firstGestureAtMs === null && this.state === 'running') audioProbe.preGestureRunning = true;
                  });
                }
              };
              window.AudioContext = WrappedAudioCtx;
              if (window.webkitAudioContext) window.webkitAudioContext = WrappedAudioCtx;
            }
          })();`);
        }
        if (recording?.mode === 'playable_fail_close') {
          await page.evaluateOnNewDocument(`(()=>{
            let mediaRec = null, recChunks = [];
            window.__omTrailerAudio = {
              start() {
                try {
                  const kit = window.__omAudioKit;
                  const stream = kit && typeof kit.getMediaStream === 'function' ? kit.getMediaStream() : null;
                  if (!stream || typeof MediaRecorder !== 'function') return false;
                  recChunks = [];
                  mediaRec = new MediaRecorder(stream, MediaRecorder.isTypeSupported('audio/webm') ? { mimeType: 'audio/webm' } : undefined);
                  mediaRec.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) recChunks.push(ev.data); };
                  mediaRec.start(150);
                  return true;
                } catch { return false; }
              },
              stop() {
                return new Promise((resolve) => {
                  if (!mediaRec || mediaRec.state === 'inactive') return resolve(null);
                  mediaRec.onstop = () => {
                    try {
                      const blob = new Blob(recChunks, { type: 'audio/webm' });
                      const reader = new FileReader();
                      reader.onloadend = () => {
                        const s = String(reader.result || '');
                        const idx = s.indexOf(',');
                        resolve(idx >= 0 ? s.slice(idx + 1) : null);
                      };
                      reader.readAsDataURL(blob);
                    } catch { resolve(null); }
                  };
                  try { mediaRec.stop(); } catch { resolve(null); }
                });
              },
            };
          })();`);
        }
        // Live games may keep polling while playable. Wait for document resources,
        // then use the canvas, room and startup checks instead of network silence.
        const playSearch = new URLSearchParams(expectations.queryParams?.toString() ?? '');
        if (game.multiplayer) playSearch.set('room', room);
        const searchSuffix = playSearch.toString() ? `?${playSearch.toString()}` : '';
        await page.goto(origin+game.playUrl+searchSuffix,{waitUntil:'load',timeout:20000});
        let captureRootFallback = false;
        const primaryGraceMs = Math.min(1500, rootTimeoutMs);
        let surface = await page.waitForFunction(
          detectVisibleGameSurface,
          { timeout: primaryGraceMs },
          GAME_START_SELECTOR,
          GAME_DOM_ROOT_SELECTOR,
          true,
          false,
        ).then(async handle => { try { return await handle.jsonValue() as 'primary' | 'start' | 'dom' | null; } finally { await handle.dispose(); } }, () => null);
        if (!surface) {
          const remainingMs = Math.max(1000, rootTimeoutMs - primaryGraceMs);
          surface = await page.waitForFunction(
            detectVisibleGameSurface,
            { timeout: remainingMs },
            GAME_START_SELECTOR,
            GAME_DOM_ROOT_SELECTOR,
            true,
            true,
          ).then(async handle => { try { return await handle.jsonValue() as 'primary' | 'start' | 'dom' | null; } finally { await handle.dispose(); } }, () => null);
        }
        if (!surface) {
          const errSuffix = consoleErrors.length ? ` Console/page errors: ${consoleErrors.slice(0, 3).join('; ').slice(0, 400)}` : '';
          throw new GameError(`Game page rendered no visible canvas, #game, #app, #root, main, or svg element within ${rootTimeoutMs}ms.${errSuffix}`, 422, 'GAME_ROOT_NOT_FOUND', false);
        }
        if (surface === 'dom') captureRootFallback = true;
        if(game.multiplayer)await page.waitForFunction('window.__openmotionGameProbe.roomJoined',{timeout:5000}).catch(()=>{});
        const autoJoin=await page.evaluate(()=>{const p=(window as any).__openmotionGameProbe;return {joined:p.roomJoined,elapsedMs:p.joinedAtMs as number|null};});
        return {consoleErrors,failedRequests,criticalAssetFailures,autoJoin,autoStartTimedOut:false,captureRootFallback};
      }));
      // Wait for every multiplayer join before starting; each solo page starts independently.
      const startTargets = game.multiplayer ? [0] : pages.map((_, idx) => idx);
      await Promise.all(startTargets.map(async idx => {
        const page = pages[idx];
        await waitForGameReady(page, waitForReadyMs);
        const startTimeout = recording ? Math.max(timeouts.startTimeoutMs, GAME_RECORDING_READY_TIMEOUT_MS) : timeouts.startTimeoutMs;
        const startResult = await startGameBrowserPage(page, !!recording, viewport, startTimeout);
        if (startResult.autoStartTimedOut) reports[idx].autoStartTimedOut = true;
        await page.waitForFunction(
          detectVisibleGameSurface,
          { timeout: rootTimeoutMs },
          GAME_START_SELECTOR,
          GAME_DOM_ROOT_SELECTOR,
          false,
          true,
        ).catch(() => {});
      }));
      const readHook=async(page:Page)=>{
        try{return await page.evaluate(async()=>{const hook=(window as any).__omGame;const readState=typeof hook?.getState==='function'?()=>hook.getState():typeof hook?.state==='function'?()=>hook.state():null;if(!readState)return null;const value={state:await readState(),stats:typeof hook.getStats==='function'?await hook.getStats():null};const json=JSON.stringify(value);if(json.length>65536)throw Error('Test hook state exceeds 64 KiB');return JSON.parse(json);});}
        catch(error){return {state:null,error:String(error)};}
      };
      const runSelfTests = async (page: Page) => {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          return await Promise.race([
            page.evaluate(async (required) => {
              const hook = (window as any).__omGame;
              const fn = typeof hook?.runSelfTests === 'function' ? hook.runSelfTests : !required && typeof hook?.runSelfTest === 'function' ? hook.runSelfTest : null;
              if (!fn) return null;
              const raw = await fn.call(hook);
              const json = JSON.stringify(raw);
              if (!json || json.length > 65536) throw Error('Return a serializable self-test result under 64 KiB');
              if (required && json === 'null') throw Error('Return named self-test checks instead of null');
              return JSON.parse(json);
            }, expectations.requireSelfTests === true),
            new Promise((_, reject) => {
              timeout = setTimeout(() => reject(new Error('window.__omGame.runSelfTests() timed out after 10000ms')), 10000);
            }),
          ]);
        } catch (error) {
          return { __error: String(error) };
        } finally {
          clearTimeout(timeout);
        }
      };
      await Promise.all(pages.map(page=>page.waitForFunction(()=>{const hook=(window as any).__omGame;if(!hook)return true;const state=typeof hook.getState==='function'?hook.getState():typeof hook.state==='function'?hook.state():undefined;return state!==null;},{timeout:timeouts.hookStateTimeoutMs}).catch(()=>{})));
      const before=await Promise.all(pages.map(readHook));
      const initialFrames: Array<Buffer | null> = !cover && !recording
        ? await Promise.all(pages.map(async page => {
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))).catch(() => {});
          return Buffer.from(await page.screenshot({ type: 'png' }));
        }))
        : pages.map(() => null);
      const recordedClips:string[]=[];
      const clientScreenshots: Array<Array<{ label: string; path: string }>> = Array.from({ length: clients }, () => []);
      const started=performance.now();
      const initial=await Promise.all(pages.map(page=>page.evaluate('window.__openmotionGameProbe.frames') as Promise<number>));
      const execute=async(page:Page,actions:GameBrowserAction[],clientIndex = 0)=>{
        for(const a of actions){
          if(a.type==='wait')await new Promise(resolve=>setTimeout(resolve,a.ms));
          else if(a.type==='action'){
            const dispatched = await page.evaluate(async (payload) => {
              const hook = (window as any).__omGame;
              if (typeof hook?.sendAction !== 'function') return { ok: false, reason: 'window.__omGame.sendAction is not defined' };
              await hook.sendAction(payload);
              return { ok: true };
            }, a.action);
            if (!dispatched.ok) throw new Error(dispatched.reason);
            await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
          }
          else if(a.type==='screenshot'){
            const label = a.label ?? `shot-${clientScreenshots[clientIndex].length + 1}`;
            const diagRoot = playtestDir ?? await this.ensurePlaytestDiagnosticsDir(id);
            const filename = formatPlaytestLabeledFilename({ room, clientNumber: clientIndex + 1, label, token: randomUUID() });
            const shotPath = await safeFile(diagRoot, filename, true);
            await mkdir(path.dirname(shotPath), { recursive: true });
            await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
            await page.screenshot({ path: shotPath as `${string}.png`, type: 'png' });
            clientScreenshots[clientIndex].push({ label, path: shotPath });
          }
          else if(a.type==='burst'){
            const baseLabel = a.label ?? 'burst';
            const intervalMs = a.intervalMs ?? 100;
            const diagRoot = playtestDir ?? await this.ensurePlaytestDiagnosticsDir(id);
            for (let frameIdx = 0; frameIdx < a.count; frameIdx++) {
              if (frameIdx > 0) await new Promise(resolve => setTimeout(resolve, intervalMs));
              const label = formatPlaytestBurstLabel(baseLabel, frameIdx + 1);
              const filename = formatPlaytestBurstFilename({ room, clientNumber: clientIndex + 1, baseLabel, frameNumber: frameIdx + 1, token: randomUUID() });
              const shotPath = await safeFile(diagRoot, filename, true);
              await mkdir(path.dirname(shotPath), { recursive: true });
              await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
              await page.screenshot({ path: shotPath as `${string}.png`, type: 'png' });
              clientScreenshots[clientIndex].push({ label, path: shotPath });
            }
          }
          else if(a.type==='key'){const key=(a.key==='Space'?'Space':a.key) as KeyInput;if(a.event==='down')await page.keyboard.down(key);else if(a.event==='up')await page.keyboard.up(key);else await page.keyboard.press(key);}
          else if(a.selector)await page.click(a.selector,{button:a.button??'left'});
          else {await page.mouse.move(a.x!,a.y!);if(a.event==='click')await page.mouse.click(a.x!,a.y!,{button:a.button??'left'});else if(a.event==='down')await page.mouse.down({button:a.button??'left'});else if(a.event==='up')await page.mouse.up({button:a.button??'left'});}
        }
      };
      await Promise.all([new Promise(resolve=>setTimeout(resolve,durationMs)),...pages.map((page,i)=>execute(page,scripts[i],i).catch(error=>{reports[i].consoleErrors.push('Input script: '+String(error));}))]);
      let recordedWithAudio = false;
      if(recording)recordedWithAudio = await this.recordGameClips(pages[0],recording,execute,recordedClips,reports[0],viewport,timeouts.recordingSelectorTimeoutMs);
      const elapsed=performance.now()-started;
      const postInputFrames: Array<Buffer | null> = !cover && !recording
        ? await Promise.all(pages.map(async page => {
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))).catch(() => {});
          return Buffer.from(await page.screenshot({ type: 'png' }));
        }))
        : pages.map(() => null);
      const runContainerAudit = async (): Promise<PlaytestContainerAudit> => {
        const auditPlaySearch = new URLSearchParams(expectations.queryParams?.toString() ?? '');
        if (game.multiplayer) auditPlaySearch.set('room', room);
        const auditUrl = origin + game.playUrl + (auditPlaySearch.toString() ? `?${auditPlaySearch.toString()}` : '');
        const ctx = await browser!.createBrowserContext();
        const p = await ctx.newPage();
        await p.setViewport(viewport);
        const errs: string[] = [];
        p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 400)); });
        p.on('pageerror', e => errs.push(String(e).slice(0, 400)));
        await p.setRequestInterception(true);
        p.on('request', r => { const u = r.url(); void (u.startsWith(origin + '/') || u.startsWith('data:') || u.startsWith('blob:') ? r.continue() : r.abort('blockedbyclient')).catch(() => {}); });
        await p.evaluateOnNewDocument(`(()=>{
          let hidden = false;
          Object.defineProperty(document,'hidden',{get:()=>hidden,configurable:true});
          Object.defineProperty(document,'visibilityState',{get:()=>hidden?'hidden':'visible',configurable:true});
          window.__omSetHidden = (v) => { hidden = Boolean(v); document.dispatchEvent(new Event('visibilitychange')); };
          ${game.playableAd ? `
          const ls = new Map();
          let mState = 'loading', mView = false;
          window.mraid = {
            getState: () => mState,
            isViewable: () => mView,
            addEventListener: (ev, fn) => { const a = ls.get(ev) || []; a.push(fn); ls.set(ev, a); },
            open: (u) => { window.__omMockMraidOpen = u; },
          };
          window.__omEmitMraid = (ev, val) => {
            if (ev === 'viewableChange') mView = Boolean(val);
            if (ev === 'ready') mState = 'default';
            for (const fn of ls.get(ev) || []) fn(val);
          };
          ` : ''}
        })();`);
        try {
          await p.goto(auditUrl, { waitUntil: 'load', timeout: 20000 });
          let mraidDualGate: PlaytestContainerAudit['mraidDualGate'];
          if (game.playableAd) {
            await new Promise(resolve => setTimeout(resolve, 150));
            const beforeReady = await p.evaluate(() => {
              (window as any).__omEmitMraid?.('viewableChange', true);
              const s = (window as any).__omGame?.getState?.();
              return { paused: s?.paused };
            });
            await new Promise(resolve => setTimeout(resolve, 150));
            const afterReady = await p.evaluate(() => {
              (window as any).__omEmitMraid?.('ready');
              const s = (window as any).__omGame?.getState?.();
              return { paused: s?.paused };
            });
            const stayedPausedBeforeReady = beforeReady.paused !== false;
            const unpausedAfterReady = afterReady.paused !== true;
            mraidDualGate = {
              passed: stayedPausedBeforeReady && unpausedAfterReady && errs.length === 0,
              stayedPausedBeforeReady,
              unpausedAfterReady,
              detail: stayedPausedBeforeReady && unpausedAfterReady
                ? 'MRAID dual-gate held pause until ready+viewableChange(true)'
                : `stayedPausedBeforeReady=${stayedPausedBeforeReady}, unpausedAfterReady=${unpausedAfterReady}`,
            };
          } else {
            await waitForGameReady(p, Math.min(waitForReadyMs, game.style === '3d' ? GAME_RECORDING_READY_TIMEOUT_MS : 5000));
            await startGameBrowserPage(p, false, viewport, timeouts.startTimeoutMs);
          }
          await p.mouse.click(Math.round(viewport.width / 2), Math.round(viewport.height / 2)).catch(() => {});
          await new Promise(resolve => setTimeout(resolve, 180));
          const hiddenState = await p.evaluate(async () => {
            const readTick = () => {
              const h = (window as any).__omGame;
              const s = h?.getState?.();
              const st = h?.getStats?.();
              return { tick: st?.tick ?? s?.tick ?? null, time: s?.elapsed ?? s?.time ?? s?.remaining ?? null, raw: JSON.stringify(s ?? null) };
            };
            (window as any).__omSetHidden?.(true);
            window.dispatchEvent(new Event('blur'));
            await new Promise(r => setTimeout(r, 90));
            const snapA = readTick();
            await new Promise(r => setTimeout(r, 260));
            const snapB = readTick();
            const s = (window as any).__omGame?.getState?.();
            const kit = (window as any).__omAudioKit?.getAudioHealth?.();
            const tickFrozen = (snapA.tick !== null && snapA.tick === snapB.tick)
              || (snapA.time !== null && snapA.time === snapB.time)
              || (snapA.raw !== 'null' && snapA.raw === snapB.raw);
            return {
              paused: Boolean(s?.paused),
              audioSuspended: Boolean(kit?.paused || kit?.contextState === 'suspended' || s?.audio?.paused),
              tickFrozen,
            };
          });
          const resumedState = await p.evaluate(async () => {
            (window as any).__omSetHidden?.(false);
            window.dispatchEvent(new Event('focus'));
            await new Promise(r => setTimeout(r, 200));
            const s = (window as any).__omGame?.getState?.();
            const kit = (window as any).__omAudioKit?.getAudioHealth?.();
            return { paused: Boolean(s?.paused), audioPaused: Boolean(kit?.paused) };
          });
          const pausedOnHide = hiddenState.paused || hiddenState.audioSuspended || hiddenState.tickFrozen;
          const resumedCleanly = !resumedState.paused && !resumedState.audioPaused && errs.length === 0;
          return {
            ...(mraidDualGate ? { mraidDualGate } : {}),
            backgroundFreeze: {
              passed: pausedOnHide && resumedCleanly,
              pausedOnHide,
              audioSuspended: hiddenState.audioSuspended,
              resumedCleanly,
              consoleErrors: errs.slice(0, 10),
              detail: pausedOnHide && resumedCleanly
                ? 'visibilitychange + blur paused cleanly and resumed without errors'
                : `pausedOnHide=${pausedOnHide} (expose __omGame.getState().paused=true, suspend SafeAudioKit, or freeze tick/timer on hidden/blur), resumedCleanly=${resumedCleanly}, errors=${errs.length}`,
            },
          };
        } finally {
          await ctx.close().catch(() => {});
        }
      };

      const runPersonaAudit = async (): Promise<PlaytestPersonaReport> => {
        const auditPlaySearch = new URLSearchParams(expectations.queryParams?.toString() ?? '');
        if (game.multiplayer) auditPlaySearch.set('room', room);
        const auditUrl = origin + game.playUrl + (auditPlaySearch.toString() ? `?${auditPlaySearch.toString()}` : '');
        const personas: PlaytestPersonaEntry[] = [];
        const checkFinite = (state: any): boolean => {
          if (!state || typeof state !== 'object') return true;
          const players = state.players;
          if (!players || typeof players !== 'object') return true;
          for (const pl of Object.values(players) as any[]) {
            for (const axis of ['x', 'y', 'z']) {
              if (pl?.[axis] !== undefined && !Number.isFinite(pl[axis])) return false;
            }
          }
          return true;
        };
        for (const name of ['idle', 'masher', 'edge_sweeper', 'hesitant'] as const) {
          const ctx = await browser!.createBrowserContext();
          const p = await ctx.newPage();
          const pv = name === 'edge_sweeper' && viewport.height > viewport.width ? { width: 390, height: 844, deviceScaleFactor: 1 } : viewport;
          await p.setViewport(pv);
          const errs: string[] = [];
          p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
          p.on('pageerror', e => errs.push(String(e).slice(0, 300)));
          await p.setRequestInterception(true);
          p.on('request', r => { const u = r.url(); void (u.startsWith(origin + '/') || u.startsWith('data:') || u.startsWith('blob:') ? r.continue() : r.abort('blockedbyclient')).catch(() => {}); });
          try {
            await p.goto(auditUrl, { waitUntil: 'load', timeout: 20000 });
            await waitForGameReady(p, Math.min(waitForReadyMs, game.style === '3d' ? GAME_RECORDING_READY_TIMEOUT_MS : 5000));
            if (name !== 'idle') await startGameBrowserPage(p, false, pv, timeouts.startTimeoutMs);
            const preState = await p.evaluate(() => (window as any).__omGame?.getState?.() ?? null).catch(() => null);
            const w = pv.width, h = pv.height;
            if (name === 'idle') {
              await new Promise(resolve => setTimeout(resolve, 1100));
            } else if (name === 'masher') {
              for (let k = 0; k < 10; k += 1) {
                const mx = Math.round(w * (0.2 + ((k * 37) % 60) / 100));
                const my = Math.round(h * (0.3 + ((k * 29) % 45) / 100));
                await p.mouse.click(mx, my).catch(() => {});
                if (k % 3 === 0) await p.keyboard.press('Space').catch(() => {});
                await new Promise(resolve => setTimeout(resolve, 55));
              }
            } else if (name === 'edge_sweeper') {
              await p.mouse.move(10, Math.round(h * 0.5));
              await p.mouse.down();
              await p.mouse.move(w - 10, Math.round(h * 0.5), { steps: 6 });
              await p.mouse.move(Math.round(w * 0.5), 24, { steps: 5 });
              await p.mouse.move(Math.round(w * 0.5), h - 24, { steps: 5 });
              await p.mouse.up();
              await new Promise(resolve => setTimeout(resolve, 200));
            } else {
              await new Promise(resolve => setTimeout(resolve, 450));
              await p.mouse.move(Math.round(w * 0.5), Math.round(h * 0.62));
              await p.mouse.down();
              await p.mouse.move(Math.round(w * 0.7), Math.round(h * 0.58), { steps: 4 });
              await p.mouse.up();
              await new Promise(resolve => setTimeout(resolve, 400));
              await p.mouse.click(Math.round(w * 0.5), Math.round(h * 0.55));
              await new Promise(resolve => setTimeout(resolve, 250));
            }
            const postState = await p.evaluate(() => (window as any).__omGame?.getState?.() ?? null).catch(() => null);
            const overflowClean = await p.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) <= innerWidth + 1).catch(() => true);
            const finiteState = checkFinite(postState);
            const responsive = name === 'hesitant'
              ? (JSON.stringify(preState) !== JSON.stringify(postState) || Boolean(postState))
              : undefined;
            const passed = errs.length === 0 && finiteState && overflowClean && (responsive === undefined || responsive);
            personas.push({
              persona: name,
              passed,
              consoleErrors: errs.slice(0, 5),
              finiteState,
              overflowClean,
              ...(responsive !== undefined ? { responsive } : {}),
              detail: passed ? 'clean' : `errors=${errs.length}, finite=${finiteState}, overflowClean=${overflowClean}`,
            });
          } finally {
            await ctx.close().catch(() => {});
          }
        }
        return {
          passedCount: personas.filter(p => p.passed).length,
          totalCount: personas.length,
          personas,
        };
      };

      const containerAuditResult = !cover && !recording && expectations.containerAudit ? await runContainerAudit() : undefined;
      const personaReportResult = !cover && !recording && expectations.personaAudit ? await runPersonaAudit() : undefined;

      const output=await Promise.all(pages.map(async(page,i)=>{
        const metrics=await page.evaluate('({...window.__openmotionGameProbe})') as {frames:number;roomJoined:boolean;playerCount:number};
        const audioAudit: PlaytestAudioAudit | undefined = !cover && !recording && expectations.audioAudit
          ? await page.evaluate(() => {
            const p = (window as any).__openmotionAudioProbe ?? {};
            const kit = (window as any).__omAudioKit?.getAudioHealth?.() ?? null;
            const peakLinear = Math.max(Number(p.peakLinear) || 0, Number(kit?.peakLinear) || 0);
            const peakDb = peakLinear > 1e-6 ? +(20 * Math.log10(peakLinear)).toFixed(2) : (kit?.peakDb ?? -120);
            return {
              contextsCreated: Math.max(Number(p.contextsCreated) || 0, Number(kit?.contextsCreated) || 0),
              preGestureRunning: Boolean(p.preGestureRunning),
              peakLinear: +peakLinear.toFixed(4),
              peakDb,
              clippedSamples: Math.max(Number(p.clippedSamples) || 0, Number(kit?.clippedSamples) || 0),
              unlocked: Boolean(kit?.unlocked || (Number(p.contextsCreated) || 0) > 0),
              muted: Boolean(kit?.muted),
              bgmRunning: Boolean(kit?.bgmRunning),
            };
          }).catch(() => undefined)
          : undefined;
        const authoritative=await readHook(page);
        const selfTests = cover ? null : await runSelfTests(page);
        const selected = await selectVisibleCaptureTarget(page);
        if (!selected) throw new GameError('Game has no visible canvas or root container to capture', 422, 'GAME_ROOT_NOT_FOUND', false);
        const { target, fallback } = selected;
        if (fallback) reports[i].captureRootFallback = true;
        const screenshotPath = recording
          ? await safeFile(dir, 'trailer/recording-preview.png', true)
          : cover
            ? await safeFile(dir, 'assets/cover.png', true)
            : await safeFile(playtestDir!, formatPlaytestEndFilename({ room, clientNumber: i + 1, uuid: randomUUID() }), true);
        await mkdir(path.dirname(screenshotPath),{recursive:true});
        const stagedCoverPath = cover && !recording
          ? path.join(path.dirname(screenshotPath), `.cover-capture-${randomUUID()}.png`)
          : null;
        const capturePath = stagedCoverPath ?? screenshotPath;
        let promotedCover = false;
        let finalBytes: Buffer;
        let finalAnalysis: ReturnType<typeof analyzePngFrame>;
        try {
          try {
            const originalStyle=await target.evaluate(element=>element.getAttribute('style'));
            await target.evaluate((element,dims)=>{const style=(element as HTMLElement).style;Object.assign(style,{position:'fixed',left:'0',top:'0',width:`${dims.width}px`,height:`${dims.height}px`,maxWidth:'none',maxHeight:'none',margin:'0',border:'0',padding:'0',transform:'none',boxSizing:'border-box'});},{width:viewport.width,height:viewport.height});
            await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
            await target.screenshot({path:capturePath as `${string}.png`,type:'png'});
            await target.evaluate((element,style)=>{if(style===null)element.removeAttribute('style');else element.setAttribute('style',style);},originalStyle);
          } finally {
            await target.dispose();
          }
          finalBytes = await readFile(capturePath);
          finalAnalysis = analyzePngFrame(finalBytes);
          if (cover && !recording) {
            if (finalAnalysis?.isBlank) {
              const errSuffix = reports[i].consoleErrors.length ? ` Console/page errors: ${reports[i].consoleErrors.slice(0, 3).join('; ').slice(0, 400)}.` : '';
              throw new GameError(`Cover capture failed: captured cover is blank/monochrome (${(finalAnalysis.dominantRatio * 100).toFixed(2)}% uniform ${finalAnalysis.dominantColor} at ${viewport.width}x${viewport.height}).${errSuffix}`, 422, 'GAME_BLANK_SCREEN', false);
            }
            assertGameCoverSize(gameCoverDimensions(finalBytes, '.png'), game.orientation ?? 'landscape');
            if (stagedCoverPath) {
              await rename(stagedCoverPath, screenshotPath);
              promotedCover = true;
            }
          }
        } finally {
          if (stagedCoverPath && !promotedCover) {
            await rm(stagedCoverPath, { force: true }).catch(() => {});
          }
        }
        const stateChanged = hasHookStateChanged(before[i], authoritative);
        let frameDiff = initialFrames[i] && postInputFrames[i] ? comparePngFrames(initialFrames[i]!, postInputFrames[i]!) : null;
        if (frameDiff && !frameDiff.hasVisualChange && initialFrames[i] && clientScreenshots[i].length > 0) {
          const initialDecoded = decodePngPixels(initialFrames[i]!);
          if (initialDecoded) {
            for (const shot of clientScreenshots[i]) {
              const midBytes = await readFile(shot.path).catch(() => null);
              const midDiff = midBytes ? comparePngFrames(initialDecoded, midBytes) : null;
              if (midDiff?.hasVisualChange) {
                frameDiff = midDiff;
                break;
              }
            }
          }
        }
        const explicitInputsRun = Boolean(expectations.explicitScriptInputs?.[i]);
        const visualCheck: PlaytestVisualCheck | undefined = finalAnalysis
          ? {
            blankScreen: finalAnalysis.isBlank,
            dominantRatio: +finalAnalysis.dominantRatio.toFixed(4),
            dominantColor: finalAnalysis.dominantColor,
            hasVisualChange: frameDiff?.hasVisualChange ?? false,
            changedPixels: frameDiff?.changedPixels ?? 0,
            changedRatio: +(frameDiff?.changedRatio ?? 0).toFixed(4),
            stateChanged,
            explicitInputsRun,
          }
          : undefined;
        const warnings: string[] = [];
        if (!cover && !recording) {
          if (reports[i].criticalAssetFailures.length > 0) {
            const summary = reports[i].criticalAssetFailures.slice(0, 5).map(f => `${f.error} ${f.url}`).join('; ');
            throw new GameError(`Playtest failed: critical same-origin asset(s) failed to load (${summary}). Screenshot: ${screenshotPath}`, 422, 'GAME_ASSET_LOAD_FAILED', false);
          }
          if (finalAnalysis?.isBlank) {
            const errSuffix = reports[i].consoleErrors.length ? ` Console/page errors: ${reports[i].consoleErrors.slice(0, 3).join('; ').slice(0, 400)}.` : '';
            throw new GameError(`Playtest failed: captured screen is blank/monochrome (${(finalAnalysis.dominantRatio * 100).toFixed(2)}% uniform ${finalAnalysis.dominantColor} at ${viewport.width}x${viewport.height}).${errSuffix} Screenshot: ${screenshotPath}`, 422, 'GAME_BLANK_SCREEN', false);
          }
          if (explicitInputsRun && !visualCheck?.hasVisualChange && !stateChanged) {
            const errSuffix = reports[i].consoleErrors.length ? ` Console/page errors: ${reports[i].consoleErrors.slice(0, 3).join('; ').slice(0, 400)}.` : '';
            throw new GameError(`Playtest failed: scripted inputs produced no visual pixel change and no __omGame state change at ${viewport.width}x${viewport.height}.${errSuffix} Screenshot: ${screenshotPath}`, 422, 'GAME_NO_VISUAL_RESPONSE', false);
          }
          if (!explicitInputsRun && !visualCheck?.hasVisualChange && !stateChanged) {
            warnings.push('Screen is non-blank and remained visually static while no scripted inputs were run (expected for idle turn-based or menu-waiting games; supply scripted inputs to verify interactive response).');
          }
        }
        let assertions:ReturnType<typeof gamePlaytestAssertions>=[];
        if(!cover){
          await page.setViewport({width:390,height:844,deviceScaleFactor:1});
          await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
          const mobile=await page.evaluate(()=>({width:innerWidth,height:innerHeight,scrollWidth:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth),overflowElements:[...document.querySelectorAll('body > *')].filter(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return s.display!=='none'&&s.visibility!=='hidden'&&r.width>0&&(r.left< -1||r.right>innerWidth+1);}).map(e=>e.id||e.tagName).slice(0,10)}));
          assertions=gamePlaytestAssertions({before:before[i],after:authoritative,clients,script:scripts[i],mobile,movementThreshold:expectations.movementThreshold,expectedPhase:expectations.expectedPhase,autoJoin:game.multiplayer?reports[i].autoJoin:undefined,selfTests,requireSelfTests:expectations.requireSelfTests,visualCheck,criticalAssetFailures:reports[i].criticalAssetFailures,containerAudit:i===0?containerAuditResult:undefined,audioAudit,personaReport:i===0?personaReportResult:undefined});
          await page.setViewport(viewport);
          if (expectations.requireSelfTests) {
            const failed = assertions.filter(check => check.name.startsWith('selfTest') && !check.passed);
            if (failed.length) {
              const details = failed.map(check => `${check.name}: ${check.reason}`).join('; ').slice(0, 1600);
              throw new GameError(`Client ${i + 1} self-tests failed. ${details} Fix the checks and rerun playtest with requireSelfTests=true.`, 422, 'GAME_SELF_TEST_FAILED', false);
            }
          }
        }
        let contactSheet: { path: string; legend: string; grid: { cols: number; rows: number } } | null = null;
        if (!cover && clientScreenshots[i].length >= 2) {
          const sheetFilename = formatPlaytestContactSheetFilename({ room, clientNumber: i + 1, token: randomUUID() });
          const sheetPath = await safeFile(playtestDir!, sheetFilename, true);
          contactSheet = await buildPlaytestContactSheet(clientScreenshots[i], sheetPath, { viewport });
        }
        const { autoStartTimedOut, captureRootFallback, criticalAssetFailures: _criticalAssetFailures, ...baseReport } = reports[i];
        return {...baseReport,...(autoStartTimedOut?{autoStartTimedOut:true}:{}),...(captureRootFallback?{captureRootFallback:true}:{}),...(warnings.length?{warnings}:{}),...(visualCheck?{visualCheck}:{}),...(audioAudit?{audioAudit}:{}),screenshotPath,...(clientScreenshots[i].length?{screenshots:clientScreenshots[i]}:{}),...(contactSheet?{contactSheetPath:contactSheet.path,contactSheetLegend:contactSheet.legend}:{}),...(selfTests!==null?{selfTests}:{}),authoritative,assertions,metrics:{fpsEstimate:+((metrics.frames-initial[i])*1000/Math.max(1,elapsed)).toFixed(1),roomJoined:metrics.roomJoined,playerCount:metrics.playerCount,frames:metrics.frames-initial[i]}};
      }));
      return {recordedClips,recordedWithAudio,room,viewport:{width:viewport.width,height:viewport.height},durationMs:Math.round(elapsed),...(expectations.queryParams?.toString()?{query:expectations.queryParams.toString()}:{}),...(containerAuditResult?{containerAudit:containerAuditResult}:{}),...(personaReportResult?{personaReport:personaReportResult}:{}),clients:output,scope:'Each run has its own temporary room server; the room name does not attach to live user rooms. Isolated server-owned headless Chrome; canvas/root screenshots only; offline requests; no user profile. Client visibility is forced for concurrent rendering; background suspension is not tested unless containerAudit=true. FPS is requestAnimationFrame pacing, not GPU performance acceptance.'};
    } finally {
      try {
        try { if (browser) await browser.close(); } catch {}
        try { closeRooms(); } catch {}
        try {
          server.closeAllConnections();
          if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
        } catch {}
        if (profile) await rm(profile, { recursive: true, force: true }).catch(() => {});
      } finally {
        this.releaseBrowserSlot();
      }
    }
  }

  async staticFile(id: string, relative: string) {
    if (relative.toLowerCase() === 'game.json' || relative.toLowerCase()==='trailer/job.json' || isPublishRecord(relative)) throw new GameError('Private game metadata', 404);
    const card = await this.locateCard(id);
    const hosted = this.activeHosted();
    const cachedTemplateDir = card.source === 'template' ? hosted.cachedDirectory(card.dir) : undefined;
    const root = relative.startsWith('trailer/') ? await this.trailerStorage(card.resolvedId)
      : card.source === 'template' && relative === 'index.html'
        ? await this.runForegroundTemplateDownload(() => hosted.directory(card.resolvedId, card.dir))
        : cachedTemplateDir ?? card.dir;
    let file: string;
    try { file = await safeFile(root, relative); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && relative.toLowerCase().startsWith('assets/playtests/')) {
        const nameOnly = relative.slice('assets/playtests/'.length);
        if (nameOnly && !nameOnly.includes('/')) {
          return this.playtestDiagnosticFile(card.resolvedId, nameOnly);
        }
      }
      if (
        (error as NodeJS.ErrnoException).code !== 'ENOENT'
        || card.source !== 'template'
        || relative === 'index.html'
        || (root !== card.dir && root !== cachedTemplateDir)
      ) throw error;
      if (root !== card.dir) {
        const cacheExists = await access(root).then(() => true, () => false);
        if (cacheExists) throw error;
        hosted.invalidateCachedDirectory(card.dir);
      }
      file = await safeFile(
        await this.runForegroundTemplateDownload(() => hosted.directory(card.resolvedId, card.dir)),
        relative,
      );
    }
    let resolvedFile = file;
    let data = await readFile(resolvedFile);
    if (card.source === 'template' && root === card.dir && lfsPointer(data)) {
      const directory = await this.runForegroundTemplateDownload(() => hosted.directory(card.resolvedId, card.dir));
      resolvedFile = await safeFile(directory, relative);
      data = await readFile(resolvedFile);
      if (lfsPointer(data)) throw new GameError(`Missing Git LFS data for ${card.resolvedId}/${relative}`, 503);
    }
    const statInfo = await lstat(resolvedFile).catch(() => null);
    return {
      data,
      mime: mime[path.extname(resolvedFile).toLowerCase()] ?? 'application/octet-stream',
      source: card.source,
      mtimeMs: statInfo?.mtimeMs,
    };
  }
}

/** Each call runs inside a context with no host objects, loaders, clock or random source. */
export class GameRuntime {
  private context: vm.Context;
  private optionalExports = new Set<string>();
  meta: { minPlayers: number; maxPlayers: number; tickRate: number; simulationScope?: string };
  constructor(source: string, seed: string) {
    const ast = parseModule(source, { ecmaVersion: 'latest', sourceType: 'module' });
    const inspect = (node: any): void => {
      if (!node || typeof node !== 'object') return;
      const member = node.type === 'MemberExpression' && node.object?.type === 'Identifier';
      const property = node.computed ? node.property?.value : node.property?.name;
      if (node.type === 'ImportDeclaration' || node.type === 'ImportExpression' || node.type === 'Identifier' && node.name === 'require' || member && (node.object.name === 'Math' && property === 'random' || node.object.name === 'Date' && property === 'now')) throw new GameError('logic.js cannot import/require, Math.random or Date.now', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
      for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(inspect); else if (value && typeof value === 'object') inspect(value);
    };
    inspect(ast);
    const replacements: { start: number; end: number; text: string }[] = [];
    const exports: string[] = [];
    for (const node of ast.body as any[]) {
      if (node.type === 'ExportNamedDeclaration') {
        if (node.source) throw new GameError('Re-exports are unavailable', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
        if (node.declaration) {
          const decl = node.declaration;
          exports.push(...(decl.id ? [decl.id.name] : decl.declarations.map((d: any) => d.id.name)));
          replacements.push({ start: node.start, end: decl.start, text: '' });
        } else { exports.push(...node.specifiers.map((s: any) => s.exported.name)); replacements.push({ start: node.start, end: node.end, text: node.specifiers.map((s: any) => `const ${s.exported.name} = ${s.local.name};`).filter((_: string, i: number) => node.specifiers[i].exported.name !== node.specifiers[i].local.name).join('\n') }); }
      } else if (node.type === 'ExportDefaultDeclaration' || node.type === 'ImportDeclaration') throw new GameError('Use the six named logic exports', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    }
    this.optionalExports = new Set(exports);
    for (const name of ['meta','setup','validateAction','applyAction','isGameOver','viewFor']) if (!exports.includes(name)) throw new GameError(`Missing logic export: ${name}`, 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    for (const replacement of replacements.sort((a,b) => b.start-a.start)) source = source.slice(0,replacement.start) + replacement.text + source.slice(replacement.end);
    this.context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate' });
    const hash = createHash('sha256').update(seed).digest().readUInt32LE();
    this.run(`"use strict"; Math.random=undefined; globalThis.Date=undefined; let seed=${hash}; const ctx={tick:0,now:0,random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}}; let state; ${source}\nif([setup,validateAction,applyAction,isGameOver,viewFor].some(f=>typeof f!=='function'))throw Error('Invalid logic functions');`);
    this.meta = JSON.parse(this.run('JSON.stringify(meta)'));
    if (!Number.isInteger(this.meta.minPlayers) || !Number.isInteger(this.meta.maxPlayers) || this.meta.minPlayers < 1 || this.meta.maxPlayers < this.meta.minPlayers || this.meta.maxPlayers > 32) throw new GameError('Invalid player limits', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    this.meta.tickRate ??= 20;
    if (!Number.isFinite(this.meta.tickRate) || this.meta.tickRate < 1 || this.meta.tickRate > 60) throw new GameError('tickRate must be 1–60 Hz', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
  }
  private run(code: string): any { return vm.runInContext(code, this.context, { timeout: 50 }); }
  setup(players: string[]) { this.run(`state=setup(ctx,${JSON.stringify(players)}); if(state===undefined || state?.then)throw Error('setup must return synchronous state'); JSON.stringify(state);`); }
  tick(tick: number) { this.run(`ctx.tick=${tick};ctx.now=${tick * 1000 / this.meta.tickRate}; if(meta.serverTick === true) state=applyAction(state,null,{type:'tick'},ctx);`); }
  membership(player: string, connected: boolean, expired = false) { this.run(`if(meta.serverTick === true) state=applyAction(state,null,${JSON.stringify({type:'membership',player,connected,expired})},ctx);`); }
  apply(player: string, action: unknown, dryRun = false) {
    this.run(`{const action=JSON.parse(${JSON.stringify(JSON.stringify(action))}); const valid=validateAction(state,${JSON.stringify(player)},action,ctx); if(typeof valid!=='boolean')throw Error('validateAction must return boolean'); if(valid||${dryRun}) {state=applyAction(state,${JSON.stringify(player)},action,ctx); if(state===undefined || state?.then)throw Error('applyAction must return synchronous state'); JSON.stringify(state);}}`);
  }
  view(player: string) {
    const result = this.run(`(() => { const view=viewFor(state,${JSON.stringify(player)},ctx); if(view?.then)throw Error('viewFor must return synchronous JSON'); return JSON.stringify(view); })()`);
    if (typeof result !== 'string' || result.length > 1024 * 1024) throw new GameError('viewFor must return JSON under 1 MiB', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    return JSON.parse(result);
  }
  referenceRoute(index: number) {
    if(!this.optionalExports.has('referenceRoute'))throw new GameError('logic.js does not export referenceRoute(playerIndex)', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    const result=this.run(`(()=>{if(typeof referenceRoute!=='function')throw Error('logic.js does not export referenceRoute(playerIndex)');return JSON.stringify(referenceRoute(${index}));})()`);
    if(typeof result!=='string'||result.length>1024*1024)throw new GameError('referenceRoute must return a JSON route under 1 MiB', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    return JSON.parse(result);
  }
  summary(player: string) {
    const json=this.run(`JSON.stringify(${this.optionalExports.has('summarize')} && typeof summarize==='function'?summarize(JSON.parse(JSON.stringify(state))):viewFor(state,${JSON.stringify(player)},ctx))`);
    if(typeof json!=='string'||json.length>32768)throw new GameError('Simulation summary must be JSON under 32 KiB; export summarize(state) for large views', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    return JSON.parse(json);
  }
  over(): { over: boolean; winners?: string[] } {
    const result = JSON.parse(this.run('JSON.stringify(isGameOver(state,ctx))'));
    if (typeof result?.over !== 'boolean' || (result.winners !== undefined && (!Array.isArray(result.winners) || result.winners.some((id: unknown) => typeof id !== 'string')))) throw new GameError('Invalid isGameOver result', 400, 'GAME_LOGIC_RUNTIME_ERROR', false);
    return result;
  }
}
const services = new Map<string, GameProjects>();
export function gameProjectsFor(workspace: string, runtimeRoot?: string) {
  const key = path.resolve(workspace); if (!services.has(key)) services.set(key,new GameProjects(key));
  const service = services.get(key)!; if (runtimeRoot) service.runtimeRoot = runtimeRoot; return service;
}
function normalizeGameArtifactPath(relative: string) {
  return path.posix.normalize(relative.replace(/\\/g, '/')).replace(/^(?:\.\/|\/)+/, '');
}
/** Canonical lowercase non-playable auxiliary directories excluded from web exports and status downgrades on write. */
const nonPlayableAuxiliaryPath = /^(?:trailer|design|exports|wechat-minigame|openpaas-minigame|assets\/playtests|assets-raw)(?:\/|$)/;
/** publish/ holds this computer's publish records (WeChat AppID, preview code): never served, exported or remixed. */
function isPublishRecord(relative: string) { return /^publish(?:\/|$)/i.test(normalizeGameArtifactPath(relative)); }
/** wechat-minigame/ holds a derived platform port and smoke-test report: never inherited by remixes or web exports. */
function isWechatPortArtifact(relative: string) { return /^wechat-minigame(?:\/|$)/i.test(normalizeGameArtifactPath(relative)); }
/** assets/playtests/ holds ephemeral playtest captures for the source game: never inherited by remixes. */
function isPlaytestArtifact(relative: string) { return /^assets\/playtests(?:\/|$)/i.test(normalizeGameArtifactPath(relative)); }

/**
 * The community feed for the read-only MCP tool. It reads through the server's own loader (`gateway/game-community.ts`):
 * the hosted R2 feed by default outside automated tests (overridable via `OPENGAME_COMMUNITY_FEED_URL`, or disabled
 * with `off` / `OPENGAME_FEEDS_OFFLINE=1`), else the shipped snapshot, with the same contract check and cache, so
 * the Agent and the Community tab see the same posts.
 */
async function loadCommunityFeedItems(): Promise<{ items: CommunityFeedItem[]; source: 'bundled' | 'remote' }> {
  try {
    const feed = await loadCommunityFeed();
    return { items: feed.items as unknown as CommunityFeedItem[], source: feed.source };
  } catch (error) {
    if (isCommunityFeedUnavailable(error)) throw new GameError('The community feed is unavailable in this installation', 503, 'COMMUNITY_FEED_UNAVAILABLE');
    throw error;
  }
}

/** Read-only community feed query shared by openmotion_game_community and opendesign_catalog(kind="community"). */
export async function queryGameCommunityFeed(query: CommunityFeedQuery) {
  const { items, source } = await loadCommunityFeedItems();
  try {
    return searchCommunityFeed(query ?? {}, items, source);
  } catch (error) {
    if (error instanceof CommunityFeedQueryError) throw new GameError(error.message, error.field === 'id' ? 404 : 400, error.field === 'id' ? 'NOT_FOUND' : 'INVALID_ARGUMENT');
    throw error;
  }
}

export async function dispatchGameTool(name: string, args: any, workspace: string, runtimeRoot?: string, options?: { requireSelfTests?: boolean }) {
  // The community feed is workspace-independent: answer before any game service is created.
  if (/^(?:openmotion|motion)_game_community$/.test(name)) return queryGameCommunityFeed(args ?? {});
  const service = gameProjectsFor(workspace, runtimeRoot);
  switch (name.replace(/^(?:openmotion|motion)_game_/,'')) {
    case 'create': return createSinglePlayerGame(service, args?.brief ?? args);
    case 'get': {
      const targetId = typeof args?.id === 'string' ? args.id.trim() : '';
      return isGameCatalogListId(targetId) ? service.catalog() : service.detail(targetId);
    }
    case 'read_file': return service.read(args.id,args.path);
    case 'write_files':
      assertSinglePlayerAuthoring((await service.get(args.id)).multiplayer);
      return service.write(args.id, args.files, {
        ...(args.deletePaths !== undefined ? { deletePaths: args.deletePaths } : {}),
        ...(args.replaceAll !== undefined ? { replaceAll: args.replaceAll } : {}),
        requireSelfTests: options?.requireSelfTests,
      });
    case 'capture_cover': return service.captureCover(args.id,args);
    case 'trailer': if(args.action==='start')return service.startTrailer(args.id,{mode:args.mode});if(args.action==='status')return service.trailer(args.id);throw new GameError('Trailer action must be start or status');
    case 'simulate': return service.simulate(args.id,args);
    case 'playtest': return service.playtest(args.id,args);
    case 'update_meta': { const { id, ...patch } = args; return service.updateMeta(id,patch); }
    case 'validate': return service.validate(args.id);
    case 'compliance_audit': return service.complianceAuditReport(args.id, args);
    case 'set_status':
      if (args.status === 'building') assertSinglePlayerAuthoring((await service.get(args.id)).multiplayer);
      return service.status(args.id,args.status);
    case 'publish': {
      try {
        return await service.publish(args.id);
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error);
        if (raw.startsWith('OPENDESIGN_SIGN_IN_REQUIRED') || (error as { code?: unknown })?.code === 'OPENDESIGN_SIGN_IN_REQUIRED') {
          throw Object.assign(error instanceof Error ? error : new Error(raw), {
            code: 'OPENDESIGN_SIGN_IN_REQUIRED',
            applied: false,
            settingsHandoff: buildMediaSettingsHandoff('agent_game_publish_signed_out'),
          });
        }
        throw error;
      }
    }
    case 'wechat': return (await import('./gateway/wechat-minigame.ts')).wechatMinigameFor(workspace).action(args);
    case 'tune': {
      if (args.action === 'mechanic') return getGameMechanic(await service.mechanicTemplateId(args.id));
      if (args.action === 'mechanic_verify') return verifyMechanicForGame(service, args.id, { params: args.params, simulateBroken: args.simulateBroken });
      return gameTuningStoreFor(service).toolAction(args);
    }
    default: throw new GameError('Unknown game tool');
  }
}
async function verifyMechanicForGame(service: GameProjects, id: string, body: unknown) {
  if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body))) {
    throw new GameError('Expected a mechanic verification object');
  }
  const { params, simulateBroken } = (body ?? {}) as MechanicVerifyInput;
  if (params !== undefined && (
    !params || typeof params !== 'object' || Array.isArray(params)
    || !Object.values(params).every(value => Number.isFinite(value))
  )) throw new GameError('Mechanic parameters must be finite numbers');
  if (simulateBroken !== undefined && typeof simulateBroken !== 'boolean') {
    throw new GameError('simulateBroken must be a boolean');
  }
  return verifyGameMechanic(await service.mechanicTemplateId(id), { params, simulateBroken });
}

async function optionalJsonInput(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  if (!req.headers['content-type']?.startsWith('application/json') || req.headers['content-length'] === '0') {
    return undefined;
  }
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > maxBytes) throw new GameError('Payload too large', 413);
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : undefined;
}

type GameHttpOptions = {
  isolatedPreview?: boolean;
  localPreviewUrl?: (id: string, search?: string) => string;
};

// Bundled single-player games use game-relative assets. Workspace games can also depend
// on the Studio asset library, which the isolated static listener does not expose.
function canUseIsolatedPreview(game: GameCard) {
  return game.source === 'template' && !game.multiplayer && !game.external;
}

export async function gameHttp(req: IncomingMessage, res: ServerResponse, url: URL, workspace: string, input: (req: IncomingMessage, maxBytes?: number) => Promise<any>, runtimeRoot?: string, options: GameHttpOptions = {}) {
  const prefix = /^\/(?:api|motion-api)\/games(?=\/|$)/.exec(url.pathname)?.[0];
  if (!prefix) return false;
  const json = (status: number, data: unknown) => { res.writeHead(status, { 'Content-Type':'application/json', 'Cache-Control':'no-store' }); res.end(JSON.stringify(data)); return true; };
  try {
    const parts = url.pathname.slice(prefix.length).split('/').filter(Boolean).map(decodeURIComponent);
    if (await gameCommunityHttp(req, res, parts, workspace, input)) return true;
    const service = gameProjectsFor(workspace, runtimeRoot);
    if (!parts.length) {
      if (req.method === 'GET') return json(200, await service.catalog());
      if (req.method === 'POST') {
        const created = await createSinglePlayerGame(service, await input(req, LIMIT));
        await service.markStudioOrigin(created.game.id);
        return json(201, created);
      }
    }
    if (parts.length === 1 && parts[0] === 'external-feed' && req.method === 'GET') {
      const feed = await loadExternalPlayableFeed();
      return json(200, feed);
    }
    if (parts.length === 1 && parts[0] === 'market-trends' && req.method === 'GET') {
      const trends = await loadMarketTrendsFeed();
      if (!trends) {
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
        return true;
      }
      return json(200, trends);
    }
    if (parts.length === 1 && parts[0] === 'trend-board' && req.method === 'GET') {
      const board = await loadTrendBoardFeed();
      return json(200, board);
    }
    if (parts.length === 2 && parts[0] === 'external-cover' && req.method === 'GET') {
      const cover = await loadExternalPlayableCover(parts[1]);
      if (!cover) return json(404, { error: 'External game cover unavailable' });
      res.writeHead(200, {
        'Content-Type': cover.contentType,
        'Content-Length': cover.data.length,
        'Cache-Control': 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      res.end(cover.data);
      return true;
    }
    const [id, action, ...rest] = parts;
    if (!rest.length && action === 'mechanic' && req.method === 'GET') {
      return json(200, await getGameMechanic(await service.mechanicTemplateId(id)));
    }
    if (!rest.length && action === 'mechanic-verify' && req.method === 'POST') {
      return json(200, await verifyMechanicForGame(service, id, await optionalJsonInput(req, 8 * 1024)));
    }
    if (action === 'preview-url' && !rest.length && req.method === 'GET') {
      const localPreviewUrl = options.localPreviewUrl;
      const card = await service.get(id);
      if (url.searchParams.get('warm') === '1' && card.source === 'template' && !card.external) {
        service.prewarm(id);
      }
      return json(200, { url: localPreviewUrl && canUseIsolatedPreview(card) ? localPreviewUrl(id) : null });
    }
    if (action === 'load-status' && !rest.length && req.method === 'GET') {
      return json(200, await service.loadStatus(id));
    }
    if (action === 'load-reset' && !rest.length && req.method === 'POST') {
      return json(200, { reset: await service.resetLoad(id) });
    }
    if (parts.length === 1) { if (req.method === 'GET') return json(200,await service.get(id)); if (req.method === 'DELETE') return json(200,await service.delete(id)); }
    if (action === 'trailer' && !rest.length && req.method==='GET')return json(200,await service.trailer(id));
    if (action === 'tuning') {
      const tuning = gameTuningStoreFor(service);
      if (!rest.length && req.method === 'GET') return json(200, await tuning.get(id));
      if (rest.length === 1 && rest[0] === 'draft' && (req.method === 'PUT' || req.method === 'POST')) {
        const body = (await optionalJsonInput(req, 64 * 1024)) ?? {};
        const result = await tuning.applyDraft(id, body as Parameters<typeof tuning.applyDraft>[1]);
        return json(200, result.state);
      }
      if (rest.length === 1 && rest[0] === 'presets' && req.method === 'POST') {
        const body = (await optionalJsonInput(req, 64 * 1024)) ?? {};
        const result = await tuning.proposePresets(id, body as Parameters<typeof tuning.proposePresets>[1]);
        return json(200, result.state);
      }
      if (rest.length === 1 && rest[0] === 'reset' && req.method === 'POST') {
        return json(200, await tuning.resetDraft(id));
      }
      if (rest.length === 1 && rest[0] === 'commit' && req.method === 'POST') {
        const body = (await optionalJsonInput(req, 64 * 1024)) ?? {};
        const result = await tuning.commit(id, body as Parameters<typeof tuning.commit>[1]);
        return json(200, result.state);
      }
    }
    if (action === 'handoff' && !rest.length && req.method==='GET')return json(200,await service.handoff(id));
    if (action === 'files' && !rest.length && req.method==='GET')return json(200,{ files: (await service.detail(id, { foldFiles: false })).files });
    if (action === 'compliance-audit' && !rest.length && req.method === 'GET') {
      const chinaStore = url.searchParams.get('chinaStore') === '1' || url.searchParams.get('chinaStore') === 'true';
      const refresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
      return json(200, await service.complianceAudit(id, { chinaStore, refresh }));
    }
    if (action === 'playtests' && rest.length === 1 && req.method === 'GET') {
      const file = await service.playtestDiagnosticFile(id, rest[0]);
      res.writeHead(200, {
        'Content-Type': file.mime,
        'Content-Length': file.data.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(file.data);
      return true;
    }
    if (action === 'export' && !rest.length && req.method === 'GET') {
      const format = url.searchParams.get('format') as GameChannelExportFormat | null;
      if (format && format !== 'zip') {
        const exported = await service.exportChannel(id, {
          format,
          network: url.searchParams.get('network') ?? undefined,
          ios: url.searchParams.get('ios') ?? undefined,
          android: url.searchParams.get('android') ?? undefined,
          lang: url.searchParams.get('lang') ?? undefined,
          difficulty: url.searchParams.get('difficulty') ?? undefined,
          ctaText: url.searchParams.get('ctaText') ?? undefined,
          mode: url.searchParams.get('mode') ?? undefined,
          rewardedUnitId: url.searchParams.get('rewardedUnitId') ?? undefined,
          interstitialUnitId: url.searchParams.get('interstitialUnitId') ?? undefined,
          bannerUnitId: url.searchParams.get('bannerUnitId') ?? undefined,
        });
        res.writeHead(200, {
          'Content-Type': exported.mimeType,
          'Content-Length': exported.data.length,
          'Content-Disposition': attachmentDisposition(exported.fileName, `${id}.${exported.mimeType.includes('zip') ? 'zip' : 'html'}`),
          'X-OpenMotion-Export-Passed': exported.passed ? 'true' : 'false',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(exported.data);
        return true;
      }
      const target = url.searchParams.get('target');
      const rawBundle = url.searchParams.get('bundle');
      if (rawBundle !== null && rawBundle !== 'default' && rawBundle !== 'es2017') {
        return json(400, { error: 'Unsupported bundle mode' });
      }
      const maxExportBytes = target === 'playgama' ? PLAYGAMA_MAX_ARCHIVE_MB * 1024 * 1024 : 64 * 1024 * 1024;
      const archive = await service.exportZip(id, {
        maxBytes: maxExportBytes,
        ...(rawBundle === 'es2017' ? { bundle: 'es2017' as const } : {}),
      });
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': archive.data.length,
        'Content-Disposition': attachmentDisposition(archive.filename, `${id}.zip`),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(archive.data);
      return true;
    }
    if (action === 'play' && req.method === 'GET') {
      const relative = rest.length ? rest.join('/') : 'index.html';
      const entry = !rest.length || (rest.length === 1 && rest[0] === 'index.html');
      // Build the entry card once so the isolated-preview gate, the local-preview redirect,
      // the multiplayer redirect and the remix bootstrap all share a single state read.
      // Sub-resources use the cached template eligibility check instead of rebuilding the card.
      const entryGame = entry ? await service.get(id) : null;
      if (options.isolatedPreview) {
        const isolatedAllowed = entry
          ? Boolean(entryGame && canUseIsolatedPreview(entryGame))
          : await service.canPlayIsolatedTemplate(id);
        if (!isolatedAllowed) return json(404, { error: 'Game preview unavailable' });
      }
      if (entry && req.headers?.['sec-fetch-dest'] === 'document' && options.localPreviewUrl && entryGame && canUseIsolatedPreview(entryGame)) {
        res.writeHead(302, { Location: options.localPreviewUrl(id, url.search), 'Cache-Control': 'no-store' }).end();
        return true;
      }
      if(entry&&!url.searchParams.has('room')&&entryGame?.multiplayer){
        const target=new URL(url);target.searchParams.set('room',randomUUID().replaceAll('-','').slice(0,8));
        res.writeHead(302,{'Location':target.pathname+target.search,'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'});res.end();return true;
      }
      const studioEntry = entry && url.searchParams.get('gameStartup') === '1';
      let file: { data: Buffer; mime: string; source?: 'mine' | 'template'; mtimeMs?: number };
      try {
        file = await service.staticFile(id, relative);
      } catch (error) {
        if (!studioEntry) throw error;
        console.error(`[opengame] Failed to load game ${id}:`, error instanceof Error ? error.message : error);
        res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; sandbox allow-scripts" });
        res.end(`<script>parent.postMessage({type:'opengame:startup',state:'failed'}, '*')</script>`);
        return true;
      }
      if (studioEntry && file.data.includes('id="GameCanvas"') && file.data.includes('cocos-js')) {
        const startup = `<script>(() => {
          const report = state => parent.postMessage({type:'opengame:startup',state}, '*');
          let errorTimer = null;
          const startupError = () => {
            if (errorTimer !== null) return;
            errorTimer = setTimeout(() => report('failed'), 1500);
          };
          addEventListener('error', startupError);
          addEventListener('unhandledrejection', startupError);
          report('loading');
          const waitForGameScene = setInterval(() => {
            if (!window.cc?.director?.getScene?.()) return;
            clearInterval(waitForGameScene);
            if (errorTimer !== null) {
              clearTimeout(errorTimer);
              errorTimer = null;
            }
            removeEventListener('error', startupError);
            removeEventListener('unhandledrejection', startupError);
            requestAnimationFrame(() => requestAnimationFrame(() => report('ready')));
          }, 100);
          addEventListener('pagehide', () => {
            clearInterval(waitForGameScene);
            if (errorTimer !== null) {
              clearTimeout(errorTimer);
              errorTimer = null;
            }
          }, {once:true});
        })()</script>`;
        file.data = Buffer.from(file.data.toString('utf8').replace(/<head\b[^>]*>/i, head => head + startup));
      }
      const bridgeToken = url.searchParams.get('omBridge');
      const hasBridge = isValidPreviewBridgeToken(bridgeToken);
      const wantsAudioBridge = url.searchParams.get('audioBridge') === '1';
      const fetchDest = String(req.headers?.['sec-fetch-dest'] ?? '').toLowerCase();
      const wantsViewportGuard = hasBridge
        || url.searchParams.get('omViewportGuard') === '1'
        || fetchDest === 'iframe';
      const wantsAdsMock = fetchDest !== 'empty'
        || wantsViewportGuard
        || wantsAudioBridge
        || url.searchParams.has('adsMock')
        || url.searchParams.has('adsMockDelay');
      let payload: Buffer = file.data;
      if (entry && file.mime.startsWith('text/html')) {
        if (entryGame?.remixState) {
          const located = await service.locate(id).catch(() => null);
          const preload = located
            ? await loadGameRemixPreload(located.dir, entryGame.remixState, entryGame.remix)
            : undefined;
          payload = Buffer.from(injectGameRemixStateHtml(payload.toString('utf8'), entryGame.remixState, preload), 'utf8');
        }
        payload = injectCocosChunkGuardHtml(payload);
        // Studio local preview & playtest are hard-locked to MockAdapter (zero external ad requests, unchanged CSP),
        // while raw `sec-fetch-dest: empty` reads (Code viewer / export / bundler) receive untouched source HTML.
        if (wantsAdsMock) {
          const adsManifest = await service.get(id).then(card => readGameAdsManifest(card), () => null);
          payload = injectGameAdsMockHtml(payload, adsManifest ? { placements: adsManifest.placements, gameId: id } : { gameId: id });
        }
        if (hasBridge) payload = injectPreviewBridgeHtml(payload, bridgeToken);
        if (wantsAudioBridge) payload = injectGameAudioBridgeHtml(payload);
        if (wantsViewportGuard) {
          payload = injectViewportGuardHtml(payload);
          if (!wantsAudioBridge) payload = injectAudioGuardHtml(payload);
        }
      }
      const origin = new URL(url); if (req.headers?.host) origin.host = req.headers.host;
      const encodedId = encodeURIComponent(id);
      const assetOrigins = options.isolatedPreview ? '' : `${origin.origin}/api/assets/ ${origin.origin}/motion-api/assets/`;
      const playOrigins = `${origin.origin}/api/games/${encodedId}/play/ ${origin.origin}/motion-api/games/${encodedId}/play/`;
      const sockets = options.isolatedPreview ? '' : ['/api/games', '/motion-api/games'].map(prefix => `${origin.protocol === 'https:' ? 'wss:' : 'ws:'}//${origin.host}${prefix}/${id}/rooms/`).join(' ');
      const executable = /^(?:text\/html|image\/svg\+xml)/.test(file.mime);
      const sandbox = options.isolatedPreview ? ' allow-same-origin' : '';
      const isolation = options.isolatedPreview ? "; object-src 'none'; base-uri 'none'" : '';
      const csp = `sandbox allow-scripts allow-forms allow-pointer-lock allow-popups allow-modals${sandbox}; default-src 'self' data: blob: ${playOrigins} ${assetOrigins}; connect-src 'self' blob: data: ${playOrigins} ${assetOrigins} ${sockets} ${gameCdnOrigins}; script-src 'self' data: blob: 'unsafe-inline' 'unsafe-eval' ${playOrigins} ${gameCdnOrigins}; style-src 'self' data: blob: 'unsafe-inline' ${playOrigins}; form-action 'none'; worker-src 'none'${isolation}`;
      const originHeaders = options.isolatedPreview ? { 'Origin-Agent-Cluster': '?1', 'Referrer-Policy': 'no-referrer' } : { 'Access-Control-Allow-Origin': '*' };
      // Allow browser HTTP & V8 bytecode caching for immutable template sub-resources (JS/WASM/textures/audio)
      // while keeping HTML entries, SVGs, trailers, and editable user workspace files strictly uncached.
      const cacheableTemplateAsset = !entry && !executable && file.source === 'template' && !relative.startsWith('trailer/');
      const etag = cacheableTemplateAsset && typeof file.mtimeMs === 'number'
        ? `W/"${payload.length}-${Math.trunc(file.mtimeMs)}"`
        : undefined;
      const cacheControl = cacheableTemplateAsset ? 'public, max-age=3600' : 'no-store';
      if (etag && req.headers?.['if-none-match'] === etag) {
        res.writeHead(304, { ...originHeaders, 'Cache-Control': cacheControl, ETag: etag, 'X-Content-Type-Options': 'nosniff' });
        res.end();
        return true;
      }
      res.writeHead(200, {
        ...originHeaders,
        'Content-Type': file.mime,
        'Content-Length': payload.length,
        'Cache-Control': cacheControl,
        ...(etag ? { ETag: etag } : {}),
        'X-Content-Type-Options': 'nosniff',
        ...(executable ? { 'Content-Security-Policy': csp } : {}),
      });
      res.end(payload);
      return true;
    }
    if (parts.length === 2 && action === 'remix-state' && (req.method === 'PUT' || req.method === 'POST')) {
      return json(200, await service.updateRemixState(id, await input(req, LIMIT)));
    }
    if (parts.length === 2 && req.method === 'POST') {
      if (action === 'capture-cover') return json(200,await service.captureCover(id,await input(req, LIMIT)));
      if (action === 'trailer') return json(202,await service.startTrailer(id));
      if (action === 'simulate') return json(200,await service.simulate(id,await input(req, LIMIT)));
      if (action === 'playtest') return json(200,await service.playtest(id,await input(req, LIMIT)));
      if (action === 'update-meta') return json(200,await service.updateMeta(id,await input(req, LIMIT)));
      if (action === 'remix') {
        const remixed = await service.remix(id, await optionalJsonInput(req, LIMIT) as GameRemixOptions | undefined);
        await service.markStudioOrigin(remixed.game.id);
        return json(201, remixed);
      }
      if (action === 'play') return json(200,await service.interact(id,'play'));
      if (action === 'reaction') return json(200,await service.interact(id,'reaction',(await input(req,1024))?.value));
      if (action === 'favorite') return json(200,await service.interact(id,'favorite',(await input(req,1024))?.favorite));
    }
    return json(404,{ error:'Unknown game endpoint' });
  } catch (e) {
    return json(
      e instanceof GameError || e instanceof GameTuningError ? e.status : (e as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 400,
      { error: (e as Error).message, ...((e instanceof GameError || e instanceof GameTuningError) && e.code ? { code: e.code } : {}) },
    );
  }
}

/** Minimal RFC6455 server: masked client text, fragmentation, ping and bounded payloads. */
function frame(opcode: number, payload: Buffer) {
  const header = Buffer.alloc(payload.length < 126 ? 2 : payload.length <= 65535 ? 4 : 10); header[0] = 0x80 | opcode;
  if (header.length === 2) header[1] = payload.length;
  else if (header.length === 4) { header[1] = 126; header.writeUInt16BE(payload.length,2); }
  else { header[1] = 127; header.writeBigUInt64BE(BigInt(payload.length),2); }
  return Buffer.concat([header,payload]);
}
function peer(socket: Duplex, onMessage: (data: any) => void, onClose: () => void) {
  let buffer: Buffer = Buffer.alloc(0), fragments: Buffer[] = [], fragmentBytes = 0, fragmented = false;
  let fragmentTimer: ReturnType<typeof setTimeout> | undefined;
  const clearFragmentTimer = () => { if (fragmentTimer) clearTimeout(fragmentTimer); fragmentTimer = undefined; };
  socket.once('close', clearFragmentTimer);
  const send = (value: RoomServerMessage & { reconnectToken?: string }) => { if (!socket.destroyed) { if (socket.writableLength > 2 * LIMIT) socket.destroy(); else socket.write(frame(1,Buffer.from(JSON.stringify(value)))); } };
  socket.on('error', () => socket.destroy()); socket.once('close', onClose);
  socket.on('data', chunk => {
    if (socket.destroyed) return;
    if (buffer.length + chunk.length + fragmentBytes > 128 * 1024) { socket.destroy(); return; }
    buffer = Buffer.concat([buffer,chunk]);
    try {
      while (!socket.destroyed && buffer.length >= 2) {
        const fin = !!(buffer[0]&128), opcode = buffer[0]&15, masked = !!(buffer[1]&128); let size = buffer[1]&127, offset = 2;
        if ((buffer[0]&112) || !masked) throw new Error('Invalid frame');
        if (size === 126) { if (buffer.length < 4) break; size = buffer.readUInt16BE(2); offset = 4; }
        // else-if: a 16-bit extended length of exactly 127 must not be re-read as the 64-bit marker.
        else if (size === 127) { if (buffer.length < 10) break; const n = buffer.readBigUInt64BE(2); if (n > 65536n) throw new Error('Frame too large'); size = Number(n); offset = 10; }
        if (size > 65536 || (opcode >= 8 && (!fin || size > 125))) throw new Error('Frame too large');
        if (buffer.length < offset+4+size) break;
        const mask = buffer.subarray(offset,offset+4), payload = Buffer.from(buffer.subarray(offset+4,offset+4+size)); buffer = buffer.subarray(offset+4+size);
        for (let i=0;i<size;i++) payload[i] ^= mask[i%4];
        if (opcode === 8) { socket.end(frame(8,payload)); return; }
        if (opcode === 9) { socket.write(frame(10,payload)); continue; }
        if (opcode === 10) continue;
        if (opcode !== 1 && opcode !== 0 || opcode === 0 && !fragmented || opcode === 1 && fragmented) throw new Error('Invalid text fragmentation');
        if (opcode === 1 && !fin) { fragmentTimer = setTimeout(() => socket.destroy(), 10000); fragmentTimer.unref(); }
        fragmented = !fin; fragments.push(payload); fragmentBytes += size;
        if (fragments.length > 64) throw new Error('Too many message fragments');
        if (fragmentBytes > 65536) throw new Error('Message too large');
        if (fin) { clearFragmentTimer(); const text = new TextDecoder('utf-8',{ fatal:true }).decode(Buffer.concat(fragments)); fragments=[]; fragmentBytes=0; onMessage(JSON.parse(text)); }
      }
    } catch { socket.destroy(); }
  });
  return { send, socket };
}
type Peer = ReturnType<typeof peer> & { id: string; name: string; joined: boolean; token: string };
type Room = { runtime: GameRuntime; clients: Set<Peer>; started: boolean; ended: boolean; tick: number; queue: { player: string; action: unknown }[]; timer?: ReturnType<typeof setInterval>; maxPlayers: number; identities: Map<string, { id: string; name: string; expires: number; peer?: Peer }>; cleanup?: ReturnType<typeof setTimeout> };
export function attachGameRooms(server: Server, workspace: string) {
  const rooms = new Map<string,Room>(), sockets = new Set<Duplex>();
  let closed = false;
  const upgrade = async (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    const url = new URL(req.url ?? '/', 'http://localhost'), match = /^\/(?:api|motion-api)\/games\/([^/]+)\/rooms\/([^/]+)$/.exec(url.pathname);
    if (!match) { socket.destroy(); return; }
    try {
      if (!req.headers.host || !['localhost','127.0.0.1','[::1]'].includes(new URL('http://' + req.headers.host).hostname)) throw new GameError('Only local room access is allowed');
      if (req.headers.origin && req.headers.origin !== 'null') {
        const origin = new URL(req.headers.origin);
        if (!['http:','https:'].includes(origin.protocol) || !['localhost','127.0.0.1','[::1]'].includes(origin.hostname) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) throw new GameError('Cross-origin room access rejected');
      }
      const id = idPart(decodeURIComponent(match[1])), roomId = idPart(decodeURIComponent(match[2])), key = id + '/' + roomId;
      const wsKey = req.headers['sec-websocket-key'];
      if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13' || typeof wsKey !== 'string' || Buffer.from(wsKey,'base64').length !== 16) throw new GameError('Invalid WebSocket handshake');
      const service = gameProjectsFor(workspace), game = await service.get(id);
      if (!game.multiplayer) throw new GameError('Not a multiplayer game');
      // Await source before the final map lookup, so simultaneous upgrades share one room.
      const source = (await service.read(id,'logic.js')).content;
      if (socket.destroyed) return;
      let room = rooms.get(key);
      if (!room) { if (rooms.size >= 100) throw new GameError('Too many active rooms'); const runtime = new GameRuntime(source,key); room = { runtime, clients:new Set(), started:false, ended:false, tick:0, queue:[], maxPlayers:runtime.meta.maxPlayers, identities:new Map() }; rooms.set(key,room); }
      if (room.clients.size >= room.maxPlayers + 8) throw new GameError('Too many pending room connections');
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + createHash('sha1').update(wsKey+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')+'\r\n\r\n');
      const active = room;
      const prune = () => { for (const [token, identity] of active.identities) if (!identity.peer && identity.expires <= Date.now()) { active.identities.delete(token); if(active.started) active.runtime.membership(identity.id,false,true); } };
      // An unjoined connection must not keep an abandoned room alive indefinitely.
      const joinTimeout = setTimeout(() => { if (!client.joined) socket.destroy(); }, 10000); joinTimeout.unref();
      const roster = () => [...active.clients].filter(p=>p.joined).map(p=>({ id:p.id,name:p.name }));
      const broadcastRoster = () => { for (const p of active.clients) if (p.joined) p.send({ type:'joined',playerId:p.id,room:roomId,players:roster(),maxPlayers:active.maxPlayers,reconnectToken:p.token }); };
      const client: Peer = Object.assign(peer(socket, message => {
        try {
          if (!message || typeof message !== 'object') throw new GameError('Invalid room message');
          if (message.type === 'join') {
            if (client.joined) throw new GameError('Already joined');
            prune();
            const token = typeof message.reconnectToken === 'string' ? message.reconnectToken : '';
            let identity = active.identities.get(token);
            if (token && !identity) throw new GameError('Reconnect token expired; join again without it');
            if (identity?.peer) throw new GameError('Player is already connected');
            if (!identity) {
              if (active.identities.size >= active.maxPlayers) throw new GameError('Room full (disconnected seats reserved for 30 seconds)');
              client.token=randomUUID();
              identity={id:client.id,name:typeof message.name==='string'?message.name.slice(0,60):'Player',expires:Infinity};
              active.identities.set(client.token,identity);
            } else { client.token=token; client.id=identity.id; }
            client.name=identity.name; client.joined=true; identity.peer=client; identity.expires=Infinity;
            clearTimeout(joinTimeout); clearTimeout(active.cleanup); active.cleanup=undefined;
            if(active.started) active.runtime.membership(client.id,true);
            broadcastRoster();
            if(active.started) { client.send({type:'state',view:active.runtime.view(client.id),tick:active.tick}); if(active.ended) client.send({type:'over',...active.runtime.over()}); }
          }
          else if (!client.joined) throw new GameError('Join the room first');
          else if (message.type === 'start') {
            if (active.started || active.ended) throw new GameError('Room already started');
            const players=roster().map(p=>p.id); if (players.length<active.runtime.meta.minPlayers) throw new GameError('Not enough players');
            active.runtime.setup(players); active.started=true;
            active.timer=setInterval(()=>{
              try {
                if(!active.ended) active.runtime.tick(++active.tick);
                for(const input of active.queue.splice(0)) active.runtime.apply(input.player,input.action);
                for(const p of active.clients) if(p.joined) p.send({ type:'state',view:active.runtime.view(p.id),tick:active.tick });
                const over=active.runtime.over(); if(over.over && !active.ended) for(const p of active.clients) if(p.joined) p.send({type:'over',winners:over.winners}); active.ended=over.over;
              } catch(e) { clearInterval(active.timer); active.ended=true; for(const p of active.clients) p.send({type:'error',message:(e as Error).message}); }
            },1000/active.runtime.meta.tickRate); active.timer.unref();
          } else if(message.type==='input') {
            if(!active.started || (active.ended && message.action?.type !== 'restart')) throw new GameError('Room is not running');
            if(active.queue.length>=256 || active.queue.filter(i=>i.player===client.id).length>=16) throw new GameError('Too many queued inputs');
            active.queue.push({player:client.id,action:message.action??null});
          } else throw new GameError('Unknown room message');
        } catch(e) { client.send({type:'error',message:(e as Error).message}); }
      },()=>{
        clearTimeout(joinTimeout); sockets.delete(socket); active.clients.delete(client);
        if(closed) return;
        const identity=active.identities.get(client.token);
        if(identity?.peer===client) {
          identity.peer=undefined; identity.expires=Date.now()+30000;
          active.queue=active.queue.filter(input=>input.player!==client.id);
          if(active.started) try { active.runtime.membership(client.id,false); } catch { /* simulation error is reported by the room loop */ }
        }
        if(![...active.clients].some(p=>p.joined) && !active.cleanup) {
          active.cleanup=setTimeout(()=>{clearInterval(active.timer); for(const p of active.clients) p.socket.destroy(); rooms.delete(key);},30000); active.cleanup.unref();
        }
        broadcastRoster();
      }), {id:randomUUID(),name:'Player',joined:false,token:''});
      active.clients.add(client); sockets.add(socket);
      if(head.length) socket.emit('data',head);
    } catch { if(!socket.destroyed) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); }
  };
  server.on('upgrade',(req,socket,head)=>{ void upgrade(req,socket,head).catch(() => socket.destroy()); });
  const close = () => { closed=true; for(const room of rooms.values()) { clearInterval(room.timer); clearTimeout(room.cleanup); } for(const socket of sockets) socket.destroy(); rooms.clear(); };
  server.on('close',close); return close;
}
