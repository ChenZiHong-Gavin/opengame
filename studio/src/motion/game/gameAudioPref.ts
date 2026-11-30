import { buildGameAudioBridgeScript } from '../../../../shared/preview-bridge';

const AUDIO_PREF_KEY = 'om.game-feed.audio.v1';

export interface GameAudioPref {
  muted: boolean;
  volume: number;
}

export const DEFAULT_GAME_AUDIO_PREF: GameAudioPref = {
  muted: false,
  volume: 0.7,
};

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_GAME_AUDIO_PREF.volume;
  return Math.max(0, Math.min(1, Math.round(value * 100) / 100));
}

export function readGameAudioPref(): GameAudioPref {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_GAME_AUDIO_PREF;
    const raw = localStorage.getItem(AUDIO_PREF_KEY);
    if (!raw) return DEFAULT_GAME_AUDIO_PREF;
    const parsed = JSON.parse(raw) as Partial<GameAudioPref> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_GAME_AUDIO_PREF;
    return {
      muted: Boolean(parsed.muted),
      volume:
        typeof parsed.volume === 'number'
          ? clampVolume(parsed.volume)
          : DEFAULT_GAME_AUDIO_PREF.volume,
    };
  } catch {
    return DEFAULT_GAME_AUDIO_PREF;
  }
}

export function writeGameAudioPref(pref: GameAudioPref): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      AUDIO_PREF_KEY,
      JSON.stringify({
        muted: Boolean(pref.muted),
        volume: clampVolume(pref.volume),
      }),
    );
  } catch {
    /* Preference persistence is optional. */
  }
}

export function postGameAudioState(
  frame: HTMLIFrameElement | null,
  pref: GameAudioPref,
): void {
  const win = frame?.contentWindow;
  if (!win) return;
  const muted = Boolean(pref.muted) || pref.volume <= 0;
  const volume = clampVolume(pref.volume);
  try {
    win.postMessage({ type: 'vela:game-audio', muted, volume }, '*');
  } catch {
    /* Cross-origin or unloading frames may reject postMessage. */
  }
}

/** Browser-safe inline audio bridge injection for offline bundled blob URLs. */
export function injectGameAudioBridgeText(html: string): string {
  const script = buildGameAudioBridgeScript();
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, match => `${match}\n${script}`);
  }
  if (/<body\b[^>]*>/i.test(html)) {
    return html.replace(/<body\b[^>]*>/i, match => `${match}\n${script}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, match => `${match}\n${script}`);
  }
  return `${script}\n${html}`;
}
