// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aiThemesFor, allParams, baseSkinId, buildRemixStateInput, changedParams, defaultSelection, flushPendingRemixSaves, gamePlayFileUrl, getRemixState, heroPreviewUrl, hydrateGameCopyFromServer, isOriginalSelection, lookFor, persistGameCopy, playQuery, readRemixSpec,
  finishAgentEdit, recordGameCopy, remixTemplateFor, resetGameSkinsForTest, saveAiTheme, setAiThemeThumb, setSkinSelection, startAgentEdit, updateGameCopy, type AiTheme,
} from './gameSkins';
import { gameApi } from './gameCatalog';

const card = {
  id: 'demo', orientation: 'landscape' as const,
  remix: {
    skins: [
      { id: 'original', name: 'Classic', thumb: 'assets/a.png' },
      { id: 'sea', name: 'Sea', thumb: 'skins/sea/assets/a.png', hero: 'skins/sea/assets/car.png', heroes: [{ id: 'h1', name: 'Boat', src: 'heroes/h1.png' }, { id: 'h9', name: 'Escapes', src: '/etc/passwd' }] },
      { id: 'bad', name: 'Escapes', thumb: '../secret.png' },
    ],
    params: [
      { id: 'time', label: 'Time', unit: 's', min: 20, max: 180, step: 5, default: 60 },
      { id: 'gold', label: 'Value', unit: '×', min: 0.5, max: 5, step: 0.1, default: 1 },
      { id: 'broken', label: 'Broken', min: 5, max: 1, step: 1, default: 1 },
    ],
    heroAsset: 'car',
    heroAi: { enabled: true },
  },
};

describe('game remix spec', () => {
  beforeEach(() => { sessionStorage.clear(); localStorage.clear(); resetGameSkinsForTest(); });

  it('keeps well-formed looks and numbers and drops the rest', () => {
    const template = readRemixSpec(card)!;
    expect(template.skins.map(skin => skin.id)).toEqual(['original', 'sea']);
    expect(template.params.map(param => param.id)).toEqual(['time', 'gold']);
    expect(template.heroAsset).toBe('car');
    expect(template.skins[1].heroes).toEqual([{ id: 'h1', name: 'Boat', src: 'heroes/h1.png' }]);
    expect(template.heroAi).toEqual({ enabled: true });
    expect(heroPreviewUrl('copy-1', 'heroes/h1.png')).toBe('/motion-api/games/copy-1/play/heroes/h1.png');
    expect(heroPreviewUrl('copy-1', 'data:image/png;base64,AA')).toBe('data:image/png;base64,AA');
    expect(readRemixSpec({ id: 'plain', orientation: 'portrait' })).toBeNull();
    expect(readRemixSpec({ id: 'empty', orientation: 'portrait', remix: { skins: [card.remix.skins[0]], params: [] } })).toBeNull();
  });

  it('turns the pick into the query the game reads and the numbers it is sent live', () => {
    const template = readRemixSpec(card)!;
    const selection = { skinId: 'sea', params: { time: 120, gold: 1, unknown: 9 } };
    expect(changedParams(template, selection)).toEqual({ time: 120 });
    expect(allParams(template, selection)).toEqual({ time: 120, gold: 1 });
    expect(playQuery(template, selection)).toBe('skin=sea&time=120');
    expect(playQuery(template, defaultSelection(template))).toBe('');
    expect(playQuery(template, { skinId: 'missing', params: { time: 999 } })).toBe('time=180');
    expect(isOriginalSelection(template, defaultSelection(template))).toBe(true);
    expect(isOriginalSelection(template, { ...defaultSelection(template), hero: 'data:image/png;base64,AA' })).toBe(false);
    expect(gamePlayFileUrl('copy 1', 'skins/sea/assets/a.png')).toBe('/motion-api/games/copy%201/play/skins/sea/assets/a.png');
  });

  it('reads the looks the gold miner template declares in its card', () => {
    const template = remixTemplateFor('gold-miner')!;
    expect(template.skins.map(skin => skin.id)).toEqual(['original', 'sea', 'space', 'candy']);
    expect(template.params.map(param => param.id)).toEqual(['time', 'hook', 'swing', 'gold', 'goal', 'bombs']);
    expect(template.heroAsset).toBe('car');
    expect(template.skins.every(skin => skin.heroes?.length === 2 && skin.hero)).toBe(true);
    // A theme's thumbnail is a picture of a round in that theme: its scene with its own hero.
    expect(template.skins.every(skin => skin.thumb === `themes/${skin.id}.webp`)).toBe(true);
    expect(template.heroAi?.enabled).toBe(true);
    expect(remixTemplateFor('haunted-dorm-clash')).toBeNull();
  });

  it('remembers the pick per template and what each copy was made with', () => {
    setSkinSelection('demo', { skinId: 'sea', params: {} });
    recordGameCopy('copy-1', { templateId: 'demo', skinId: 'sea', params: {}, hero: 'data:image/png;base64,AA' });
    updateGameCopy('copy-1', { skinId: 'original', params: { time: 90 } });
    expect(getRemixState().selections.demo.skinId).toBe('sea');
    expect(getRemixState().copies['copy-1']).toMatchObject({ templateId: 'demo', skinId: 'original', params: { time: 90 } });
    expect(getRemixState().copies['copy-1'].hero).toBeUndefined();
    expect(JSON.parse(localStorage.getItem('og.remix-flow.copies.v2')!)['copy-1'].skinId).toBe('original');
  });

  it('reads the parts a drawn theme replaces and drops malformed ones', () => {
    const template = readRemixSpec({ ...card, remix: { ...card.remix, themeAi: { enabled: true, parts: [
      { asset: 'bg', role: 'scene', width: 1136, height: 640, clearTop: 0.11 },
      { asset: '../x', role: 'sky' },
      { asset: 'car', role: 'boss' as never },
      { asset: 'car', role: 'hero', clearTop: 0.9 },
    ] } } })!;
    expect(template.themeAi).toEqual({ enabled: true, parts: [{ asset: 'bg', role: 'scene', width: 1136, height: 640, clearTop: 0.11 }, { asset: 'car', role: 'hero' }] });
    expect(readRemixSpec(card)!.themeAi).toBeUndefined();
    expect(remixTemplateFor('gold-miner')!.themeAi?.parts.map(part => part.asset)).toEqual(['bg', 'sky', 'car']);
  });

  it('reads every picture of a drawn theme from the card, and the hero part follows heroAi unless it says otherwise', () => {
    const template = readRemixSpec({ ...card, remix: { ...card.remix, heroAi: { enabled: true, view: 'top-down', subject: 'vehicle' }, themeAi: { enabled: true, parts: [
      { asset: 'village', role: 'scene', file: 'assets/village.webp', width: 800, height: 450, describe: '  A moonlit village skyline  ' },
      { asset: 'roof', role: 'prop', file: '../x.webp', width: 360, height: 331, transparent: true, view: 'sideways' as never },
      { asset: 'car', role: 'hero', file: 'assets/car.webp' },
      { asset: 'fox', role: 'hero', view: 'side', subject: 'character' },
    ] } } })!;
    expect(template.themeAi!.parts).toEqual([
      { asset: 'village', role: 'scene', file: 'assets/village.webp', width: 800, height: 450, describe: 'A moonlit village skyline' },
      { asset: 'roof', role: 'prop', width: 360, height: 331, transparent: true },
      { asset: 'car', role: 'hero', file: 'assets/car.webp', view: 'top-down', subject: 'vehicle' },
      { asset: 'fox', role: 'hero', view: 'side', subject: 'character' },
    ]);
  });

  it('offers the remix panel to a template that only declares an AI theme', () => {
    const template = readRemixSpec({ id: 'only-theme', orientation: 'landscape', remix: { skins: [], params: [], themeAi: { enabled: true, parts: [{ asset: 'bg', role: 'scene' }] } } });
    expect(template?.themeAi?.parts).toHaveLength(1);
  });

  it('plays a drawn theme on the original files and shows it like any other look', () => {
    const template = readRemixSpec({ ...card, remix: { ...card.remix, themeAi: { enabled: true, parts: [{ asset: 'car', role: 'hero' }] } } })!;
    const theme: AiTheme = { id: 'ai-1', templateId: 'demo', name: 'Night market', prompt: 'Cyberpunk night market', assets: { bg: 'data:image/webp;base64,BG', car: 'data:image/png;base64,CAR' }, thumb: 'data:image/webp;base64,T', thumbFrom: 'pictures', createdAt: 1 };
    saveAiTheme(theme);
    expect(baseSkinId(template, 'ai-1')).toBe('original');
    expect(baseSkinId(template, 'sea')).toBe('sea');
    expect(baseSkinId(template, 'gone')).toBe('original');
    expect(lookFor(template, 'ai-1')).toMatchObject({ id: 'ai-1', name: 'Night market', thumbUrl: 'data:image/webp;base64,T', hero: 'data:image/png;base64,CAR' });
    expect(lookFor(template, 'sea')).toMatchObject({ id: 'sea', thumbUrl: '/motion-api/games/demo/play/skins/sea/assets/a.png', hero: 'skins/sea/assets/car.png' });
    // Another template's theme, or one that is gone, plays the original.
    expect(lookFor({ ...template, id: 'other' }, 'ai-1').id).toBe('original');
    expect(playQuery(template, { skinId: 'ai-1', params: {} })).toBe('');
    expect(isOriginalSelection(template, { skinId: 'ai-1', params: {} })).toBe(false);
    // A frame from the game replaces the stand-in thumbnail once, and survives a reload.
    setAiThemeThumb('ai-1', 'data:image/webp;base64,SHOT');
    setAiThemeThumb('ai-1', 'data:image/webp;base64,LATER');
    const stored = JSON.parse(localStorage.getItem('og.remix-flow.ai-themes.v1')!);
    expect(stored['ai-1']).toMatchObject({ thumb: 'data:image/webp;base64,SHOT', thumbFrom: 'game' });
  });

  it('keeps an Agent-redrawn hero in a copy made with a drawn theme until another theme is picked', () => {
    saveAiTheme({ id: 'ai-1', templateId: 'demo', name: 'N', prompt: 'N', assets: { car: 'data:,' }, createdAt: 1 });
    recordGameCopy('copy-1', { templateId: 'demo', skinId: 'ai-1', params: {} });
    startAgentEdit('copy-1', { prompt: 'swap', kind: 'swap' });
    finishAgentEdit('copy-1');
    expect(getRemixState().copies['copy-1'].agentHero).toBe(true);
    updateGameCopy('copy-1', { skinId: 'ai-1', params: { time: 90 } });
    expect(getRemixState().copies['copy-1'].agentHero).toBe(true);
    updateGameCopy('copy-1', { skinId: 'sea', params: {} });
    expect(getRemixState().copies['copy-1'].agentHero).toBeUndefined();
  });

  it('never drops a theme another tab stored meanwhile', () => {
    saveAiTheme({ id: 'ai-1', templateId: 'demo', name: 'N', prompt: 'N', assets: { bg: 'data:,' }, createdAt: 1 });
    const stored = JSON.parse(localStorage.getItem('og.remix-flow.ai-themes.v1')!);
    stored['ai-other'] = { id: 'ai-other', templateId: 'demo', name: 'O', prompt: 'O', assets: { bg: 'data:,' }, createdAt: 2 };
    localStorage.setItem('og.remix-flow.ai-themes.v1', JSON.stringify(stored));
    saveAiTheme({ id: 'ai-2', templateId: 'demo', name: 'M', prompt: 'M', assets: { bg: 'data:,' }, createdAt: 3 });
    expect(Object.keys(JSON.parse(localStorage.getItem('og.remix-flow.ai-themes.v1')!)).sort()).toEqual(['ai-1', 'ai-2', 'ai-other']);
  });

  it('follows another tab: a theme it evicted leaves this tab too', () => {
    saveAiTheme({ id: 'ai-1', templateId: 'demo', name: 'N', prompt: 'N', assets: { bg: 'data:,' }, createdAt: 1 });
    saveAiTheme({ id: 'ai-2', templateId: 'demo', name: 'M', prompt: 'M', assets: { bg: 'data:,' }, createdAt: 2 });
    const stored = JSON.parse(localStorage.getItem('og.remix-flow.ai-themes.v1')!);
    delete stored['ai-1'];
    localStorage.setItem('og.remix-flow.ai-themes.v1', JSON.stringify(stored));
    window.dispatchEvent(new StorageEvent('storage', { key: 'og.remix-flow.ai-themes.v1' }));
    expect(Object.keys(getRemixState().aiThemes)).toEqual(['ai-2']);
  });

  it('says when the browser could not keep a drawn theme', () => {
    expect(saveAiTheme({ id: 'ai-1', templateId: 'demo', name: 'N', prompt: 'N', assets: { bg: 'data:,' }, createdAt: 1 })).toBe(true);
    const setItem = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key === 'og.remix-flow.ai-themes.v1' && value.includes('ai-2')) throw new DOMException('full', 'QuotaExceededError');
      setItem(key, value);
    });
    try {
      expect(saveAiTheme({ id: 'ai-2', templateId: 'demo', name: 'M', prompt: 'M', assets: { bg: 'data:,' }, createdAt: 2 })).toBe(false);
    } finally { spy.mockRestore(); }
    expect(getRemixState().aiThemes['ai-2']).toBeTruthy();
    // A theme left out of storage for room leaves the list too, so it cannot be picked and lost on reload.
    expect(getRemixState().aiThemes['ai-1']).toBeUndefined();
  });

  it('drops a theme from the list when saving a thumbnail pushes it out of storage', () => {
    saveAiTheme({ id: 'ai-1', templateId: 'demo', name: 'N', prompt: 'N', assets: { bg: 'data:,' }, createdAt: 1 });
    saveAiTheme({ id: 'ai-2', templateId: 'demo', name: 'M', prompt: 'M', assets: { bg: 'data:,' }, createdAt: 2 });
    const setItem = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key === 'og.remix-flow.ai-themes.v1' && value.includes('ai-1') && value.includes('SHOT')) throw new DOMException('full', 'QuotaExceededError');
      setItem(key, value);
    });
    try { setAiThemeThumb('ai-2', 'data:image/webp;base64,SHOT'); } finally { spy.mockRestore(); }
    expect(getRemixState().aiThemes['ai-1']).toBeUndefined();
    expect(getRemixState().aiThemes['ai-2'].thumbFrom).toBe('game');
  });

  it('keeps the newest drawn themes per template, and always the ones a copy or the current pick uses', () => {
    const make = (n: number): AiTheme => ({ id: `ai-${n}`, templateId: 'demo', name: `T${n}`, prompt: `T${n}`, assets: { bg: 'data:,' }, createdAt: n });
    saveAiTheme(make(1));
    recordGameCopy('copy-1', { templateId: 'demo', skinId: 'ai-1', params: {} });
    for (let n = 2; n <= 9; n++) saveAiTheme(make(n));
    const ids = aiThemesFor('demo').map(theme => theme.id);
    expect(ids).toContain('ai-1');
    expect(ids.slice(0, 6)).toEqual(['ai-9', 'ai-8', 'ai-7', 'ai-6', 'ai-5', 'ai-4']);
    expect(ids).toHaveLength(7);
  });

  it('builds server-persistable remix payloads for built-in skins, heroes, and AI themes', () => {
    const template = remixTemplateFor('gold-miner')!;
    expect(buildRemixStateInput(template, { skinId: 'candy', params: { time: 120, hook: 1 }, hero: 'heroes/h6.png' })).toEqual({
      skinId: 'candy',
      params: { time: 120 },
      hero: 'heroes/h6.png',
      heroAsset: 'car',
    });

    saveAiTheme({
      id: 'ai-candy',
      templateId: 'gold-miner',
      name: 'Candy',
      prompt: 'Candy world',
      assets: { bg: 'data:image/webp;base64,BG', sky: 'data:image/webp;base64,SKY', car: 'data:image/png;base64,CAR' },
      createdAt: 1,
    });
    expect(buildRemixStateInput(template, { skinId: 'ai-candy', params: { hook: 2 } })).toEqual({
      skinId: 'ai-candy',
      params: { hook: 2 },
      heroAsset: 'car',
      assets: {
        bg: { src: 'data:image/webp;base64,BG', fit: 'cover' },
        sky: { src: 'data:image/webp;base64,SKY', fit: 'cover' },
        car: { src: 'data:image/png;base64,CAR', fit: 'contain' },
      },
    });
    expect(buildRemixStateInput(template, { skinId: 'ai-candy', params: {} }, { agentHero: true })).toEqual({
      skinId: 'ai-candy',
      heroAsset: 'car',
      agentHero: true,
      assets: {
        bg: { src: 'data:image/webp;base64,BG', fit: 'cover' },
        sky: { src: 'data:image/webp;base64,SKY', fit: 'cover' },
      },
    });
  });

  it('serializes rapid copy persistence calls and hydrates copies from server remixState', async () => {
    const sent: Array<{ id: string; skinId?: string }> = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });
    const spy = vi.spyOn(gameApi, 'saveRemixState').mockImplementation(async (id, payload) => {
      sent.push({ id, skinId: payload.skinId });
      if (sent.length === 1) await firstGate;
      return { id, updatedAt: `2026-12-04T00:00:0${sent.length}.000Z` } as never;
    });
    try {
      const p1 = persistGameCopy('copy-sync', { skinId: 'sea', params: {} });
      void persistGameCopy('copy-sync', { skinId: 'space', params: {} });
      void persistGameCopy('copy-sync', { skinId: 'candy', params: { time: 120 } });
      releaseFirst();
      await flushPendingRemixSaves('copy-sync');
      await p1;
      // First save ran immediately; the two intermediate updates coalesced to the latest ('candy').
      expect(sent).toEqual([
        { id: 'copy-sync', skinId: 'sea' },
        { id: 'copy-sync', skinId: 'candy' },
      ]);
      expect(getRemixState().syncedVersions['copy-sync']).toContain('2026-12-04T00:00:02.000Z');
    } finally {
      spy.mockRestore();
    }

    hydrateGameCopyFromServer({
      id: 'copy-hydrated',
      remixOf: 'gold-miner',
      remixState: {
        skinId: 'ai-remote',
        params: { time: 90 },
        hero: 'remix-assets/hero-abc123.png',
        heroAsset: 'car',
        assets: { bg: { src: 'remix-assets/theme-bg-abc123.webp', fit: 'cover' } },
      },
    });
    expect(getRemixState().copies['copy-hydrated']).toMatchObject({
      templateId: 'gold-miner',
      skinId: 'ai-remote',
      params: { time: 90 },
      hero: 'remix-assets/hero-abc123.png',
    });
    expect(getRemixState().aiThemes['ai-remote']?.assets.bg).toBe('remix-assets/theme-bg-abc123.webp');
    // Copy-local hydrated AI themes stay scoped to their copy and are never leaked to localStorage or other games.
    expect(aiThemesFor('gold-miner', getRemixState().aiThemes, 'copy-hydrated').map(t => t.id)).toEqual(['ai-remote']);
    expect(aiThemesFor('gold-miner', getRemixState().aiThemes, 'other-copy')).toEqual([]);
    expect(aiThemesFor('gold-miner', getRemixState().aiThemes)).toEqual([]);
    expect(JSON.parse(localStorage.getItem('og.remix-flow.ai-themes.v1') || '{}')['ai-remote']).toBeUndefined();
    // Switching away drops the copy-local hydrated entry so deleted disk files are never re-selected.
    updateGameCopy('copy-hydrated', { skinId: 'candy', params: {} });
    expect(getRemixState().aiThemes['ai-remote']).toBeUndefined();
  });
});
