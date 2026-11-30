import { useEffect, useState } from 'react';

// The app (Codex, Claude, DeepSeek, ...) whose MCP call opened this Studio page. The gateway keeps
// the mapping from the page's `tracking_context` token to a closed host bucket in memory; the
// answer is cached for the browser tab so in-app navigation that drops the query keeps it.
const STORAGE_KEY = 'openmotion.launchHostAgent';
const TOKEN = /^[0-9a-f-]{36}$/i;
const HOST = /^[a-z][a-z0-9-]{0,31}$/;

let pending: Promise<string | null> | null = null;

function readCached(): string | null | undefined {
  try {
    const value = sessionStorage.getItem(STORAGE_KEY);
    return value === null ? undefined : value || null;
  } catch { return undefined; }
}

function writeCached(value: string | null) {
  try { sessionStorage.setItem(STORAGE_KEY, value ?? ''); } catch { /* in-memory only */ }
}

/** Resolves the launching host bucket once per tab; null when unknown. Never throws. */
export function loadLaunchHostAgent(): Promise<string | null> {
  if (pending) return pending;
  const token = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('tracking_context');
  const cached = readCached();
  if (!token || !TOKEN.test(token)) return (pending = Promise.resolve(cached ?? null));
  pending = fetch('/motion-api/launch-host?context=' + encodeURIComponent(token), { signal: AbortSignal.timeout(2000) })
    .then(response => (response.ok ? response.json() : null))
    .then((data: { hostAgent?: unknown } | null) => {
      const host = typeof data?.hostAgent === 'string' && HOST.test(data.hostAgent) ? data.hostAgent : null;
      // A fresh page without a known host keeps an earlier answer from the same tab.
      const value = host ?? cached ?? null;
      writeCached(value);
      return value;
    })
    .catch(() => cached ?? null);
  return pending;
}

/** Test hook: forget the in-flight lookup. */
export function resetLaunchHostAgentForTests() {
  pending = null;
}

/** The launching host bucket; `undefined` while the lookup is still in flight. */
export function useLaunchHostAgent(): string | null | undefined {
  const [host, setHost] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    void loadLaunchHostAgent().then(value => { if (!cancelled) setHost(value); });
    return () => { cancelled = true; };
  }, []);
  return host;
}
