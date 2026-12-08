/** Community feed delivery and server-recorded viewer interactions. */
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { accountDirectory } from './account-directory.ts';
import { isValidCommunityItem, sanitizeCommunityItem } from '../shared/game-community-contract.ts';
import { communityPresetLikes, communityPresetReactions, type CommunityPresetItem } from '../shared/game-community-presets.ts';
import { resolveRemoteFeedUrl, type RemoteFeedResolveOptions } from '../shared/remote-feed.ts';
import { DEFAULT_COMMUNITY_FEED_URL } from '../shared/trend-board-feed.ts';

const FEED_TTL = 5 * 60 * 1000;
const FAILURE_TTL = 60 * 1000;
const FEED_MAX_BYTES = 8 * 1024 * 1024;
const MAX_REMOTE_CACHE_ENTRIES = 8;
const WRITE_MAX_BYTES = 4 * 1024;
const STATE_LIMIT = 2000;
const reactionIds = new Set(['love', 'unicorn', 'mindblown', 'hands', 'fire', 'money']);
const bundledFeedPath = fileURLToPath(new URL('../shared/game-community-feed.json', import.meta.url));

type JsonObject = Record<string, unknown>;
export type CommunityItem = JsonObject & { id: string; publishedAt: string };
type Feed = { items: CommunityItem[]; source: 'remote' | 'bundled'; generatedAt: string };
type Follows = { communities: string[]; topics: string[] };
type Viewer = { liked: string[]; reactions: Record<string, string[]>; follows: Follows; updatedAt: string };
type State = { version: 1; viewers: Record<string, Viewer> };
type Totals = Record<string, { likes: number; reactions: Record<string, number> }>;

class CommunityError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const object = (value: unknown): value is JsonObject => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const dictionary = <T>(): Record<string, T> => Object.create(null);
const emptyState = (): State => ({ version: 1, viewers: dictionary<Viewer>() });
const emptyViewer = (): Viewer => ({ liked: [], reactions: dictionary<string[]>(), follows: { communities: [], topics: [] }, updatedAt: new Date().toISOString() });

function isoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return false;
  const day = Date.parse(value.slice(0, 10));
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value.slice(0, 10) && Number.isFinite(Date.parse(value));
}

/** The shipped snapshot is a top-level array; preserve all authored fields. Items must pass the shared contract. */
export function parseCommunityFeed(payload: unknown): CommunityItem[] | null {
  if (!Array.isArray(payload)) return null;
  const seen = new Set<string>();
  const items: CommunityItem[] = [];
  for (const item of payload) {
    if (!isValidCommunityItem(item) || seen.has((item as CommunityItem).id)) continue;
    seen.add((item as CommunityItem).id);
    items.push(sanitizeCommunityItem(item as CommunityItem));
  }
  // Treat a non-empty payload with zero valid entries as invalid so a broken schema cannot wipe stale cache.
  if (payload.length > 0 && items.length === 0) return null;
  return items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

function setBoundedEntry<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key);
  if (map.size >= MAX_REMOTE_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

async function boundedBody(response: Response): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > FEED_MAX_BYTES) {
    await response.body?.cancel();
    throw new Error('Community feed exceeds 8 MB');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Community feed has no body');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > FEED_MAX_BYTES) {
        await reader.cancel();
        throw new Error('Community feed exceeds 8 MB');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } finally { reader.releaseLock(); }
}

/**
 * Resolve the community feed URL: `OPENGAME_COMMUNITY_FEED_URL` when explicitly set, or the hosted
 * R2 feed (`DEFAULT_COMMUNITY_FEED_URL`) outside automated tests. Returns `''` when disabled via
 * `OPENGAME_FEEDS_OFFLINE=1`, `<ENV>=off|none|local|false|0`, or an unsafe/non-public HTTPS URL.
 */
export function resolveCommunityFeedUrl(options?: RemoteFeedResolveOptions): string {
  return resolveRemoteFeedUrl('OPENGAME_COMMUNITY_FEED_URL', DEFAULT_COMMUNITY_FEED_URL, options);
}

export class CommunityFeedLoader {
  private snapshotPath: string;
  private resolveUrl: () => string;
  private bundled?: { expiresAt: number; feed: Feed };
  private remote = new Map<string, { expiresAt: number; feed: Feed }>();
  private failures = new Map<string, number>();
  private inflight = new Map<string, Promise<Feed>>();
  constructor(snapshotPath = bundledFeedPath, resolveUrl: () => string = () => resolveCommunityFeedUrl()) {
    this.snapshotPath = snapshotPath;
    this.resolveUrl = resolveUrl;
  }

  async load(): Promise<Feed> {
    const url = this.resolveUrl();
    const now = Date.now();
    const cached = url ? this.remote.get(url) : undefined;
    if (cached && cached.expiresAt > now) return cached.feed;
    const failedUntil = url ? this.failures.get(url) : undefined;
    const cooling = Boolean(url && failedUntil !== undefined && failedUntil > now);
    if (cooling && cached) return cached.feed;
    const key = url && !cooling ? url : '__bundled__';
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const task = (async (): Promise<Feed> => {
      if (url && !cooling) {
        try {
          const response = await fetch(url, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(5000) });
          if (!response.ok) {
            await response.body?.cancel();
            throw new Error('Community feed unavailable');
          }
          const items = parseCommunityFeed(JSON.parse((await boundedBody(response)).toString('utf8')));
          if (!items) throw new Error('Invalid community feed');
          const feed: Feed = { items, source: 'remote', generatedAt: new Date().toISOString() };
          setBoundedEntry(this.remote, url, { expiresAt: Date.now() + FEED_TTL, feed });
          this.failures.delete(url);
          return feed;
        } catch {
          setBoundedEntry(this.failures, url, Date.now() + FAILURE_TTL);
          // Keep serving the stale remote cache for this exact URL on transient refresh errors.
          const stale = this.remote.get(url);
          if (stale) return stale.feed;
        }
      }
      if (this.bundled && this.bundled.expiresAt > Date.now()) return this.bundled.feed;
      try {
        const items = parseCommunityFeed(JSON.parse(await readFile(this.snapshotPath, 'utf8')));
        if (!items) throw new Error('Invalid bundled community feed');
        const feed: Feed = { items, source: 'bundled', generatedAt: new Date().toISOString() };
        this.bundled = { expiresAt: Date.now() + FEED_TTL, feed };
        return feed;
      } catch {
        // Missing packaging data is a server error, not a successful empty feed.
        throw new CommunityError('Bundled community feed unavailable', 503);
      }
    })().finally(() => { this.inflight.delete(key); });
    this.inflight.set(key, task);
    return task;
  }
}
const feedLoader = new CommunityFeedLoader();

/**
 * The Community feed as the server serves it: the hosted R2 feed (`DEFAULT_COMMUNITY_FEED_URL` outside automated
 * tests, overridable via `OPENGAME_COMMUNITY_FEED_URL`, cached five minutes with stale-while-error fallback)
 * or the shipped snapshot when disabled (`off` / `OPENGAME_FEEDS_OFFLINE=1`) or unreachable. The read-only
 * `openmotion_game_community` MCP tool reads through this same loader, so an Agent sees the posts the Community tab shows.
 */
export function loadCommunityFeed(): Promise<Feed> {
  return feedLoader.load();
}

/** Whether an error is the loader's own "no feed available" failure (missing or invalid shipped snapshot). */
export function isCommunityFeedUnavailable(error: unknown): boolean {
  return error instanceof CommunityError && error.status === 503;
}

function followsInput(value: unknown): Follows {
  if (!object(value)) throw new CommunityError('Expected communities and topics arrays');
  const list = (entries: unknown) => {
    if (!Array.isArray(entries) || entries.length > 200 || entries.some(entry => typeof entry !== 'string' || entry.length > 64 || !/^[a-z0-9][a-z0-9._-]*$/i.test(entry))) {
      throw new CommunityError('Follows must contain at most 200 valid identifiers per list');
    }
    return [...new Set(entries)] as string[];
  };
  return { communities: list(value.communities), topics: list(value.topics) };
}

function parseState(value: unknown): State {
  if (!object(value) || value.version !== 1 || !object(value.viewers)) throw new Error('Invalid community state');
  const state = emptyState();
  for (const [id, raw] of Object.entries(value.viewers)) {
    if (!object(raw) || !Array.isArray(raw.liked) || raw.liked.some(id => typeof id !== 'string') || !object(raw.reactions) || !isoDate(raw.updatedAt)) throw new Error('Invalid viewer state');
    const reactions = dictionary<string[]>();
    for (const [itemId, entries] of Object.entries(raw.reactions)) {
      if (!Array.isArray(entries) || entries.some(id => typeof id !== 'string' || !reactionIds.has(id))) throw new Error('Invalid reaction state');
      if (entries.length) reactions[itemId] = [...new Set(entries)] as string[];
    }
    const viewer: Viewer = { liked: [...new Set(raw.liked)] as string[], reactions, follows: followsInput(raw.follows), updatedAt: raw.updatedAt };
    checkCapacity(viewer);
    state.viewers[id] = viewer;
  }
  return state;
}

function checkCapacity(viewer: Viewer) {
  if (viewer.liked.length > STATE_LIMIT || Object.values(viewer.reactions).reduce((count, entries) => count + entries.length, 0) > STATE_LIMIT) {
    throw new CommunityError('Community viewer state is full', 409, 'COMMUNITY_STATE_FULL');
  }
}

// One in-process queue protects read/modify/rename operations, including corrupt-file recovery.
let stateQueue: Promise<unknown> = Promise.resolve();
function serialized<T>(operation: () => Promise<T>): Promise<T> {
  const result = stateQueue.then(operation);
  stateQueue = result.catch(() => {});
  return result;
}

/**
 * State belongs to this workspace on one desktop machine. In cloud mode
 * (MOTION_DEPLOYMENT_MODE=cloud), readers of this server/workspace share totals.
 * Without a signed-in account they also share the writable `local` viewer.
 * Multiple processes/servers do not share this in-process queue or totals cache.
 */
export class CommunityStore {
  private root: string;
  private file: string;
  private state?: State;
  private totalsCache?: Totals;
  constructor(workspace: string) {
    this.root = path.resolve(workspace);
    this.file = path.join(this.root, '.community-state.json');
  }

  private async safeStorage() {
    // Check ancestors too, allowing the OS-owned /var -> /private/var alias on macOS.
    const resolvedRoot = path.resolve(this.root);
    let current = path.parse(resolvedRoot).root;
    for (const part of resolvedRoot.slice(current.length).split(path.sep).filter(Boolean)) {
      current = path.join(current, part);
      const stat = await lstat(current).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (stat?.isSymbolicLink() && !(process.platform === 'darwin' && ['/var', '/tmp'].includes(current))) throw new CommunityError('Symlink community storage');
    }
    const stat = await lstat(this.file).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (stat?.isSymbolicLink()) throw new CommunityError('Symlink community state');
  }

  private async load(): Promise<State> {
    await this.safeStorage();
    if (this.state) return this.state;
    let text: string;
    try {
      const file = await open(this.file, constants.O_RDONLY | constants.O_NOFOLLOW);
      try { text = await file.readFile('utf8'); } finally { await file.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return this.state = emptyState();
      throw error;
    }
    try { this.state = parseState(JSON.parse(text)); }
    catch {
      await this.safeStorage();
      await rename(this.file, `${this.file}.corrupt-${Date.now()}-${randomUUID()}`);
      this.state = emptyState();
    }
    return this.state;
  }

  private totals(state: State): Totals {
    if (this.totalsCache) return this.totalsCache;
    const totals = dictionary<Totals[string]>();
    const item = (id: string) => totals[id] ??= { likes: 0, reactions: dictionary<number>() };
    for (const viewer of Object.values(state.viewers)) {
      for (const id of viewer.liked) item(id).likes++;
      for (const [id, entries] of Object.entries(viewer.reactions)) {
        for (const reaction of entries) item(id).reactions[reaction] = (item(id).reactions[reaction] || 0) + 1;
      }
    }
    return this.totalsCache = totals;
  }

  async snapshot(viewerId: string) {
    return serialized(async () => {
      const state = await this.load();
      const { liked, reactions, follows } = state.viewers[viewerId] ?? emptyViewer();
      return structuredClone({ totals: this.totals(state), viewer: { liked, reactions, follows } });
    });
  }

  private async update<T>(viewerId: string, change: (viewer: Viewer) => void, result: (viewer: Viewer, totals: Totals) => T): Promise<T> {
    return serialized(async () => {
      const current = await this.load();
      const viewer = structuredClone(current.viewers[viewerId] ?? emptyViewer());
      // structuredClone restores Object.prototype; use a dictionary for arbitrary feed IDs.
      viewer.reactions = Object.assign(dictionary<string[]>(), viewer.reactions);
      change(viewer);
      checkCapacity(viewer);
      viewer.updatedAt = new Date().toISOString();
      const state: State = { version: 1, viewers: { ...current.viewers, [viewerId]: viewer } };
      await mkdir(this.root, { recursive: true });
      await this.safeStorage();
      const temp = `${this.file}.${randomUUID()}.tmp`;
      try {
        const file = await open(temp, 'wx', 0o600);
        try { await file.writeFile(JSON.stringify(state, null, 2)); } finally { await file.close(); }
        await this.safeStorage();
        await rename(temp, this.file);
      } finally { await rm(temp, { force: true }); }
      this.state = state;
      this.totalsCache = undefined;
      return structuredClone(result(viewer, this.totals(state)));
    });
  }

  like(viewerId: string, itemId: string, liked: boolean) {
    return this.update(viewerId, viewer => {
      const ids = new Set(viewer.liked);
      if (liked) ids.add(itemId); else ids.delete(itemId);
      viewer.liked = [...ids];
    }, (viewer, totals) => ({ itemId, liked: viewer.liked.includes(itemId), likes: totals[itemId]?.likes ?? 0 }));
  }

  react(viewerId: string, itemId: string, reaction: string, on: boolean) {
    if (!reactionIds.has(reaction) || typeof on !== 'boolean') throw new CommunityError('Invalid community reaction');
    return this.update(viewerId, viewer => {
      const mine = new Set(viewer.reactions[itemId] ?? []);
      if (on) mine.add(reaction); else mine.delete(reaction);
      if (mine.size) viewer.reactions[itemId] = [...mine]; else delete viewer.reactions[itemId];
    }, (viewer, totals) => ({ itemId, mine: viewer.reactions[itemId] ?? [], reactions: totals[itemId]?.reactions ?? {} }));
  }

  follow(viewerId: string, value: unknown) {
    const follows = followsInput(value);
    return this.update(viewerId, viewer => { viewer.follows = follows; }, viewer => viewer.follows);
  }
}
const stores = new Map<string, CommunityStore>();
function storeFor(workspace: string) {
  const key = path.resolve(workspace);
  let store = stores.get(key);
  if (!store) { store = new CommunityStore(key); stores.set(key, store); }
  return store;
}

/** Read the same connector profile/session used by OpenDesignAccount.summary, without refreshing or migrating credentials. */
export async function communityViewerId(workspace: string): Promise<string> {
  try {
    const root = accountDirectory(workspace);
    const [credentials, session] = await Promise.all([
      readFile(path.join(root, 'credentials', 'config.json'), 'utf8').then(JSON.parse),
      readFile(path.join(root, 'session.json'), 'utf8').then(JSON.parse),
    ]);
    const profile = credentials?.profiles?.prod;
    // session.id is regenerated on login; user.id is the stable account identifier.
    if (typeof session?.id === 'string' && session.id && !profile?.pendingLogin
      && profile?.controlKey && profile.controlKeyId && profile.runtimeKey
      && typeof profile.user?.id === 'string' && profile.user.id) {
      return 'account-' + createHash('sha256').update('opengame-community\0' + profile.user.id).digest('hex');
    }
  } catch { /* Anonymous and unavailable local credentials use the same local viewer. */ }
  return 'local';
}

/** A post's shown counts: its preset (see `shared/game-community-presets.ts`) plus the marks recorded here. */
export function shownTotals(item: CommunityItem, recorded?: { likes: number; reactions: Record<string, number> }) {
  const preset = item as unknown as CommunityPresetItem;
  const reactions = dictionary<number>();
  for (const [id, value] of Object.entries(communityPresetReactions(preset))) reactions[id] = value ?? 0;
  for (const [id, value] of Object.entries(recorded?.reactions ?? {})) reactions[id] = (reactions[id] ?? 0) + value;
  return { likes: communityPresetLikes(preset) + (recorded?.likes ?? 0), reactions };
}

/** Reserve both community namespaces before the generic game ID routes. */
export async function gameCommunityHttp(req: IncomingMessage, res: ServerResponse, parts: string[], workspace: string, input: (req: IncomingMessage, maxBytes?: number) => Promise<unknown>): Promise<boolean> {
  if (parts[0] !== 'community-feed' && parts[0] !== 'community-follows') return false;
  const json = (status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
    return true;
  };
  try {
    const follows = parts[0] === 'community-follows' && parts.length === 1;
    const feed = parts[0] === 'community-feed' && parts.length === 1;
    const action = parts[0] === 'community-feed' && parts.length === 3 && ['like', 'reactions'].includes(parts[2]);
    if (!follows && !feed && !action) return json(404, { error: 'Unknown community endpoint' });
    const allowed = follows ? ['GET', 'PUT'] : feed ? ['GET'] : ['PUT'];
    if (!allowed.includes(req.method ?? '')) {
      res.setHeader('Allow', allowed.join(', '));
      return json(405, { error: 'Method not allowed' });
    }
    const store = storeFor(workspace);
    const viewerId = await communityViewerId(workspace);
    if (feed) {
      const loaded = await feedLoader.load();
      const { totals: recorded, viewer } = await store.snapshot(viewerId);
      // Shown totals: every post's preset (product rule) plus the marks recorded on this server.
      const totals = dictionary<{ likes: number; reactions: Record<string, number> }>();
      for (const item of loaded.items) totals[item.id] = shownTotals(item, recorded[item.id]);
      return json(200, { ...loaded, totals, recorded, viewer });
    }
    if (follows && req.method === 'GET') return json(200, (await store.snapshot(viewerId)).viewer.follows);
    const target = action ? (await feedLoader.load()).items.find(item => item.id === parts[1]) : undefined;
    if (action && !target) return json(404, { error: 'Unknown community item' });
    let body: unknown;
    try { body = await input(req, WRITE_MAX_BYTES); }
    catch { throw new CommunityError('Invalid JSON body or body exceeds 4 KB'); }
    if (follows) return json(200, await store.follow(viewerId, body));
    if (!object(body)) throw new CommunityError('Expected a JSON object');
    if (parts[2] === 'like') {
      if (typeof body.liked !== 'boolean') throw new CommunityError('liked must be a boolean');
      const result = await store.like(viewerId, parts[1], body.liked);
      return json(200, { ...result, recordedLikes: result.likes, likes: shownTotals(target!, { likes: result.likes, reactions: {} }).likes });
    }
    if (typeof body.reaction !== 'string' || !reactionIds.has(body.reaction) || typeof body.on !== 'boolean') throw new CommunityError('Invalid community reaction');
    const result = await store.react(viewerId, parts[1], body.reaction, body.on);
    return json(200, { ...result, recordedReactions: result.reactions, reactions: shownTotals(target!, { likes: 0, reactions: result.reactions }).reactions });
  } catch (error) {
    return json(error instanceof CommunityError ? error.status : 500, {
      error: error instanceof CommunityError ? error.message : 'Community state unavailable',
      ...(error instanceof CommunityError && error.code ? { code: error.code } : {}),
    });
  }
}
