// The one game build a player left to play community games. Kept in localStorage so the
// "your game is ready" notice survives route changes, reloads and closed tabs.
import { useSyncExternalStore } from 'react';
import type { GameBuildWaitPhase } from './GameBuildWait';

export interface BuildWaitRecord {
  chatId: string;
  artifactId: string;
  title: string;
  startedAt: number | null;
  phase: GameBuildWaitPhase;
  /** A system notification was already shown for the finished build. */
  notified?: boolean;
  /** The player already left this build to play community games (the tap hint is not shown again). */
  playedWhileWaiting?: boolean;
  /** The player asked to open the game; Super Agent focuses its tab once the chat loads. */
  focusRequested?: boolean;
  updatedAt: number;
}

const STORAGE_KEY = 'opengame.build-wait.v1';
/** A build left untouched this long is stale (the run surely ended or was abandoned). */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const listeners = new Set<() => void>();
let cachedRaw: string | null | undefined;
let cachedRecord: BuildWaitRecord | null = null;
/** Used instead of localStorage once a write to it failed (private mode, full quota). */
let memoryOnly = false;

function parse(raw: string | null): BuildWaitRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<BuildWaitRecord>;
    if (typeof value.chatId !== 'string' || !value.chatId) return null;
    if (typeof value.artifactId !== 'string' || !value.artifactId) return null;
    if (value.phase !== 'building' && value.phase !== 'ready' && value.phase !== 'stopped') return null;
    const updatedAt = typeof value.updatedAt === 'number' ? value.updatedAt : 0;
    if (Date.now() - updatedAt > MAX_AGE_MS) return null;
    return {
      chatId: value.chatId,
      artifactId: value.artifactId,
      title: typeof value.title === 'string' ? value.title : '',
      startedAt: typeof value.startedAt === 'number' ? value.startedAt : null,
      phase: value.phase,
      notified: value.notified === true,
      playedWhileWaiting: value.playedWhileWaiting === true,
      focusRequested: value.focusRequested === true,
      updatedAt,
    };
  } catch {
    return null;
  }
}

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function readBuildWait(): BuildWaitRecord | null {
  if (typeof window === 'undefined') return null;
  if (memoryOnly) return cachedRecord;
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedRecord = parse(raw);
  }
  return cachedRecord;
}

export function writeBuildWait(next: BuildWaitRecord | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (next) window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...next, updatedAt: Date.now() }));
    else window.localStorage.removeItem(STORAGE_KEY);
    memoryOnly = false;
  } catch {
    // Storage can be unavailable (private mode); the in-memory copy still drives this tab.
    memoryOnly = true;
    cachedRecord = next ? { ...next, updatedAt: Date.now() } : null;
  }
  for (const listener of listeners) listener();
}

export function updateBuildWait(patch: Partial<BuildWaitRecord>): void {
  const current = readBuildWait();
  if (current) writeBuildWait({ ...current, ...patch });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useBuildWait(): BuildWaitRecord | null {
  return useSyncExternalStore(subscribe, readBuildWait, () => null);
}

/**
 * The name to show for the followed build: the game artifact's current title, the same one the game
 * preview's top bar shows. The agent renames the game while it builds (at first the title is the prompt),
 * so callers refresh the record whenever this changes.
 */
export function buildWaitTitleFrom(artifact: { title?: string | null } | null | undefined): string | null {
  const title = typeof artifact?.title === 'string' ? artifact.title.trim() : '';
  return title || null;
}

/**
 * How a finished run ended for the game it was building. A run can fail or time out after the game
 * already became playable, or end normally without a playable game; the game's own build phase wins
 * over the chat state whenever the artifact reports one.
 */
export function finishedBuildPhase(
  chatState: string | undefined,
  artifact: { buildPhase?: string; playableRevision?: unknown } | undefined,
): 'ready' | 'stopped' {
  if (artifact?.buildPhase === 'ready' || artifact?.buildPhase === 'playable_preview' || artifact?.playableRevision) return 'ready';
  // The run ended but the game never became playable (a tool failed and the reply still finished).
  if (artifact?.buildPhase === 'building') return 'stopped';
  return chatState === 'failed' || chatState === 'cancelled' ? 'stopped' : 'ready';
}
