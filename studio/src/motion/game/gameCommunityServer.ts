// The Community tab's link to the Studio server: the post list, and the likes, reactions and follows recorded there.
// A desktop install keeps its own server; a cloud deployment shares one among its readers.
//
// Shown counts are always a post's preset (`shared/game-community-presets.ts`, the same function the server uses) plus
// the recorded marks. The tab never waits for the server: the bundled list and this browser's own marks show at once;
// when the server answers, its list, recorded counts and this reader's marks take over. A server that cannot be
// reached (offline, or older than this feature) leaves the tab working on this browser alone.
//
// Order is kept on purpose:
// - Every change is applied in the page first and then saved; saves go out one at a time, in the order they were made,
//   so a later answer never comes from an earlier change.
// - Changes made while the list is loading wait, and are replayed on top of the server's state once it arrives.
// - The server is the record. This browser's copy is only a cache, overwritten on each load; marks kept here by builds
//   from before the server existed are uploaded once (`MIGRATED_KEY`), never again, so an undo made elsewhere sticks.
import { useSyncExternalStore } from 'react';
import {
  COMMUNITY_FOLLOW_KEY,
  COMMUNITY_REACTIONS,
  readCommunityReactions,
  readFollowedCommunities,
  readFollowedTopics,
  readLikedCommunityItems,
  replaceCommunityItems,
  writeCommunityReactions,
  writeFollowedCommunities,
  writeFollowedTopics,
  writeLikedCommunityItems,
  type CommunityFeedItem,
  type CommunityReactionId,
} from './gameCommunityFeedData';

export const COMMUNITY_FEED_ENDPOINT = '/motion-api/games/community-feed';
export const COMMUNITY_FOLLOWS_ENDPOINT = '/motion-api/games/community-follows';
const MIGRATED_KEY = 'openmotion.game.community.migrated';
const CLIENT_FEED_TTL_MS = 5 * 60 * 1000;
const CLIENT_BUNDLED_RETRY_TTL_MS = 60 * 1000;

type Totals = Record<string, { likes: number; reactions: Partial<Record<CommunityReactionId, number>> }>;

export type CommunityFeedResponse = {
  items: CommunityFeedItem[];
  source?: 'remote' | 'bundled';
  generatedAt?: string;
  /** Shown counts: preset + recorded (for clients that do not compute presets themselves). */
  totals?: Totals;
  /** Marks recorded on this server, without presets. */
  recorded?: Totals;
  viewer?: {
    liked?: string[];
    reactions?: Record<string, string[]>;
    follows?: { communities?: string[]; topics?: string[] };
  };
};

/** One change by this reader, kept so it can be sent in order (and replayed after a load). */
type Change =
  | { kind: 'like'; itemId: string; on: boolean }
  | { kind: 'reaction'; itemId: string; reaction: CommunityReactionId; on: boolean }
  | { kind: 'follow'; list: 'communities' | 'topics'; id: string; on: boolean };

type State = { status: 'idle' | 'loading' | 'ready' | 'unavailable'; totals: Totals; version: number };

let state: State = { status: 'idle', totals: {}, version: 0 };
let freshUntil = 0;
let inflight: Promise<void> | null = null;
let loadGeneration = 0;
let deferred: Change[] = [];
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
const reactionIds: ReadonlySet<string> = new Set(COMMUNITY_REACTIONS.map(reaction => reaction.id));

function publish(next: Partial<State>) {
  state = { ...state, ...next, version: state.version + 1 };
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Re-renders when the server's list, totals or this reader's marks arrive or change. */
export function useCommunityServer(): { version: number; status: State['status'] } {
  const version = useSyncExternalStore(subscribe, () => state.version, () => state.version);
  return { version, status: state.status };
}

/** Whether totals come from the server (true) or only this browser's own marks count (false). */
export function communityServerReady(): boolean {
  return state.status === 'ready';
}

/** Likes recorded on the server for a post (no preset), or null while only this browser's mark is known. */
export function communityServerLikes(itemId: string): number | null {
  return state.status === 'ready' ? state.totals[itemId]?.likes ?? 0 : null;
}

/** Reactions recorded on the server for a post (no preset), or null while only this browser's marks are known. */
export function communityServerReactions(itemId: string): Partial<Record<CommunityReactionId, number>> | null {
  return state.status === 'ready' ? state.totals[itemId]?.reactions ?? {} : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function parseReactions(raw: unknown): Partial<Record<CommunityReactionId, number>> {
  const reactions: Partial<Record<CommunityReactionId, number>> = {};
  if (!raw || typeof raw !== 'object') return reactions;
  for (const [reaction, count] of Object.entries(raw as Record<string, unknown>)) {
    if (reactionIds.has(reaction) && typeof count === 'number' && count > 0) reactions[reaction as CommunityReactionId] = count;
  }
  return reactions;
}

function parseTotals(raw: unknown): Totals {
  const totals: Totals = {};
  if (!raw || typeof raw !== 'object') return totals;
  for (const [id, entry] of Object.entries(raw as Record<string, any>)) {
    totals[id] = { likes: typeof entry?.likes === 'number' && entry.likes > 0 ? entry.likes : 0, reactions: parseReactions(entry?.reactions) };
  }
  return totals;
}

function readMigrated(): boolean {
  try { return globalThis.localStorage?.getItem(MIGRATED_KEY) === '1'; } catch { return true; }
}

function writeMigrated(): void {
  try { globalThis.localStorage?.setItem(MIGRATED_KEY, '1'); } catch { /* Without storage there is nothing kept to migrate. */ }
}

/** Apply one change to this browser's copy (the server is told separately). */
function applyLocally(change: Change) {
  if (change.kind === 'like') {
    const liked = readLikedCommunityItems();
    if (change.on) liked.add(change.itemId); else liked.delete(change.itemId);
    writeLikedCommunityItems(liked);
  } else if (change.kind === 'reaction') {
    const all = readCommunityReactions();
    const mine = new Set(all[change.itemId] ?? []);
    if (change.on) mine.add(change.reaction); else mine.delete(change.reaction);
    writeCommunityReactions({ ...all, [change.itemId]: [...mine] });
  } else {
    const read = change.list === 'communities' ? readFollowedCommunities : readFollowedTopics;
    const write = change.list === 'communities' ? writeFollowedCommunities : writeFollowedTopics;
    const ids = read();
    if (change.on) ids.add(change.id); else ids.delete(change.id);
    write(ids);
  }
}

function adjustTotals(itemId: string, change: (entry: Totals[string]) => void) {
  const entry = { likes: state.totals[itemId]?.likes ?? 0, reactions: { ...(state.totals[itemId]?.reactions ?? {}) } };
  change(entry);
  publish({ totals: { ...state.totals, [itemId]: entry } });
}

class HttpStatusError extends Error {
  status: number;
  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

async function put(url: string, body: unknown): Promise<any> {
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new HttpStatusError(response.status);
  return response.json();
}

/** Send one change; called only through the queue, so answers arrive in the order changes were made. */
async function send(change: Change): Promise<void> {
  const generation = loadGeneration;
  try {
    if (change.kind === 'like') {
      const result = await put(`${COMMUNITY_FEED_ENDPOINT}/${encodeURIComponent(change.itemId)}/like`, { liked: change.on });
      if (generation === loadGeneration && typeof result?.recordedLikes === 'number') adjustTotals(change.itemId, entry => { entry.likes = result.recordedLikes; });
    } else if (change.kind === 'reaction') {
      const result = await put(`${COMMUNITY_FEED_ENDPOINT}/${encodeURIComponent(change.itemId)}/reactions`, { reaction: change.reaction, on: change.on });
      if (generation === loadGeneration && result?.recordedReactions && typeof result.recordedReactions === 'object') {
        adjustTotals(change.itemId, entry => { entry.reactions = parseReactions(result.recordedReactions); });
      }
    } else {
      // The whole list as this browser has it now, which already includes every earlier change.
      await put(COMMUNITY_FOLLOWS_ENDPOINT, { communities: [...readFollowedCommunities()], topics: [...readFollowedTopics()] });
    }
  } catch (error) {
    if (generation === loadGeneration && error instanceof HttpStatusError && error.status >= 400 && error.status < 500) {
      if (change.kind === 'like') {
        applyLocally({ ...change, on: !change.on });
        adjustTotals(change.itemId, entry => { entry.likes = Math.max(0, entry.likes + (change.on ? -1 : 1)); });
      } else if (change.kind === 'reaction') {
        applyLocally({ ...change, on: !change.on });
        adjustTotals(change.itemId, entry => {
          const next = Math.max(0, (entry.reactions[change.reaction] ?? 0) + (change.on ? -1 : 1));
          if (next > 0) entry.reactions[change.reaction] = next;
          else delete entry.reactions[change.reaction];
        });
      }
      if (error.status === 404) {
        freshUntil = 0;
        // Reconcile once the queue finishes so retired posts leave the client cache.
        void loadCommunityServer({ force: true });
      }
    }
    /* Network / 5xx failures leave the mark in this browser until the next load brings the server's record back. */
  }
}

function enqueue(change: Change): Promise<void> {
  const next = queue.then(() => send(change));
  queue = next.catch(() => {});
  return next;
}

/**
 * Record one change by this reader. The page has already applied it to this browser's copy. While the list is loading
 * the change waits and is replayed on top of the server's state; with the server ready it is counted at once and sent.
 */
function record(change: Change): Promise<void> {
  if (state.status === 'loading') { deferred.push(change); return Promise.resolve(); }
  if (state.status !== 'ready') return Promise.resolve();
  if (change.kind === 'like') adjustTotals(change.itemId, entry => { entry.likes = Math.max(0, entry.likes + (change.on ? 1 : -1)); });
  if (change.kind === 'reaction') {
    adjustTotals(change.itemId, entry => { entry.reactions[change.reaction] = Math.max(0, (entry.reactions[change.reaction] ?? 0) + (change.on ? 1 : -1)); });
  }
  return enqueue(change);
}

export function saveLike(itemId: string, liked: boolean): Promise<void> {
  return record({ kind: 'like', itemId, on: liked });
}

export function saveReaction(itemId: string, reaction: CommunityReactionId, on: boolean): Promise<void> {
  return record({ kind: 'reaction', itemId, reaction, on });
}

export function saveFollow(list: 'communities' | 'topics', id: string, on: boolean): Promise<void> {
  return record({ kind: 'follow', list, id, on });
}

/** Marks this browser kept before the server existed, as changes to send once. */
function legacyChanges(viewer: NonNullable<CommunityFeedResponse['viewer']>, knownIds: ReadonlySet<string>): Change[] {
  const changes: Change[] = [];
  const serverLiked = new Set(strings(viewer.liked));
  for (const id of readLikedCommunityItems()) if (knownIds.has(id) && !serverLiked.has(id)) changes.push({ kind: 'like', itemId: id, on: true });
  for (const [id, list] of Object.entries(readCommunityReactions())) {
    if (!knownIds.has(id)) continue;
    const serverMine = strings(viewer.reactions?.[id]);
    for (const reaction of list) if (!serverMine.includes(reaction)) changes.push({ kind: 'reaction', itemId: id, reaction, on: true });
  }
  const communities = strings(viewer.follows?.communities), topics = strings(viewer.follows?.topics);
  for (const id of readFollowedCommunities()) if (!communities.includes(id)) changes.push({ kind: 'follow', list: 'communities', id, on: true });
  for (const id of readFollowedTopics()) if (!topics.includes(id)) changes.push({ kind: 'follow', list: 'topics', id, on: true });
  return changes;
}

/** Make this browser's copy the server's record for this reader. */
function adoptServerMarks(viewer: NonNullable<CommunityFeedResponse['viewer']>) {
  writeLikedCommunityItems(new Set(strings(viewer.liked)));
  const reactions: Record<string, CommunityReactionId[]> = {};
  for (const [id, list] of Object.entries(viewer.reactions ?? {})) {
    reactions[id] = strings(list).filter((entry): entry is CommunityReactionId => reactionIds.has(entry));
  }
  writeCommunityReactions(reactions);
  writeFollowedCommunities(new Set(strings(viewer.follows?.communities)));
  writeFollowedTopics(new Set(strings(viewer.follows?.topics)));
}

/**
 * Load the list, recorded counts and this reader's marks. Later calls share the request; `force` loads again (after
 * sign-in changes who the reader is). A failure leaves the bundled list and this browser's marks.
 */
export function loadCommunityServer({ force = false }: { force?: boolean } = {}): Promise<void> {
  if (!force && (inflight || (state.status === 'ready' && Date.now() < freshUntil))) return inflight ?? Promise.resolve();
  const generation = ++loadGeneration;
  publish({ status: 'loading' });
  const task = (async () => {
    try {
      // Changes already queued finish first, so the snapshot includes them.
      await queue;
      const response = await fetch(COMMUNITY_FEED_ENDPOINT, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as CommunityFeedResponse;
      if (!data || !Array.isArray(data.items)) throw new Error('Invalid community feed');
      if (generation !== loadGeneration) return;
      const viewer = data.viewer ?? {};
      const knownIds = new Set(data.items.map(item => item.id));
      const legacy = readMigrated() ? [] : legacyChanges(viewer, knownIds);
      writeMigrated();
      replaceCommunityItems(data.items);
      adoptServerMarks(viewer);
      // Legacy marks, then changes made during the load, on top of the server's record, sent in order.
      const replay = [...legacy, ...deferred];
      deferred = [];
      replay.forEach(applyLocally);
      freshUntil = Date.now() + (data.source === 'bundled' ? CLIENT_BUNDLED_RETRY_TTL_MS : CLIENT_FEED_TTL_MS);
      state = { ...state, totals: parseTotals(data.recorded) };
      publish({ status: 'ready' });
      for (const change of replay) void record(change);
      // Open feeds re-read follows on a storage event, as they do for changes made in another tab.
      try { globalThis.dispatchEvent?.(new StorageEvent('storage', { key: COMMUNITY_FOLLOW_KEY })); } catch { /* No window outside the browser. */ }
    } catch {
      if (generation !== loadGeneration) return;
      freshUntil = 0;
      deferred = [];
      publish({ status: 'unavailable' });
    }
  })().finally(() => { if (inflight === task) inflight = null; });
  inflight = task;
  return task;
}

/** Wait until every change sent so far has been answered. */
export function communityServerSettled(): Promise<unknown> {
  return queue;
}

/** Tests: forget what was loaded. */
export function resetCommunityServerForTests(): void {
  state = { status: 'idle', totals: {}, version: state.version + 1 };
  freshUntil = 0;
  inflight = null;
  deferred = [];
  queue = Promise.resolve();
  loadGeneration++;
}
