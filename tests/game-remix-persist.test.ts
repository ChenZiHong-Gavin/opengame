import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { GameProjects, gameHttp } from '../game-projects.ts';
import { buildPublishBundle, clearPublishBundleCache } from '../gateway/web-publish-bundle.ts';
import {
  injectGameRemixStateHtml,
  normalizePersistedRemixState,
  resolveRemixRuntimeOverrides,
} from '../shared/game-remix-inject.ts';

const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const SECOND_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACcRAwV7cT3PAAAAAElFTkSuQmCC';

function extractInjectedScript(html: string): string {
  const match = html.match(/<script data-om-remix-defaults>([\s\S]*?)<\/script>/);
  assert.ok(match, 'expected data-om-remix-defaults script tag');
  return match[1];
}

function runInjectedScriptInSandbox(
  script: string,
  options: { search?: string; allowReplaceState?: boolean; externalAssetBeforeLoad?: string } = {},
) {
  const location = {
    pathname: '/artifact/proj/slug/index.html',
    search: options.search ?? '',
    hash: '',
  };
  const postedMessages: Array<Record<string, unknown>> = [];
  const docListeners = new Map<string, Array<() => void>>();
  const winListeners = new Map<string, Array<(ev: unknown) => void>>();
  const win: Record<string, unknown> = {
    location,
    URLSearchParams,
    history: {
      state: null,
      replaceState: (_state: unknown, _title: string, url: string) => {
        if (options.allowReplaceState === false) throw new Error('SecurityError');
        const qIndex = url.indexOf('?');
        const hIndex = url.indexOf('#');
        location.search = qIndex >= 0 ? url.slice(qIndex, hIndex >= 0 ? hIndex : undefined) : '';
      },
    },
    addEventListener: (type: string, fn: (ev: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(fn);
      winListeners.set(type, list);
    },
    postMessage: (data: Record<string, unknown>) => {
      postedMessages.push(JSON.parse(JSON.stringify(data)) as Record<string, unknown>);
      for (const fn of winListeners.get('message') ?? []) fn({ data });
    },
  };
  win.window = win;
  const document = {
    readyState: 'loading',
    addEventListener: (type: string, fn: () => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(fn);
      docListeners.set(type, list);
    },
  };
  const context = vm.createContext({ window: win, document, URLSearchParams });
  vm.runInContext(script, context);
  if (options.externalAssetBeforeLoad) {
    for (const fn of winListeners.get('message') ?? []) {
      fn({ data: { type: 'og-asset', name: options.externalAssetBeforeLoad, src: 'external.png' } });
    }
  }
  const readSearch = () => vm.runInContext('new window.URLSearchParams(window.location.search)', context) as URLSearchParams;
  const triggerDomReady = () => {
    for (const fn of docListeners.get('DOMContentLoaded') ?? []) fn();
  };
  return { location, postedMessages, readSearch, triggerDomReady };
}

test('injectGameRemixStateHtml applies default query and og-asset overrides standalone, and yields to omRemixHost=1', () => {
  const baseHtml = '<!doctype html><html><head><title>Demo</title></head><body><script>/* game */</script></body></html>';
  assert.equal(injectGameRemixStateHtml(baseHtml, { skinId: 'original', params: {} }), baseHtml);

  const injected = injectGameRemixStateHtml(baseHtml, {
    skinId: 'candy',
    params: { time: 120, hook: 1.8 },
    hero: 'heroes/h6.png',
    heroAsset: 'car',
  });
  assert.ok(injected.includes('data-om-remix-defaults'));
  assert.equal(injectGameRemixStateHtml(injected, { skinId: 'sea', params: {} }), injected);

  // 1. Normal browser / cloud share where history.replaceState succeeds
  const normal = runInjectedScriptInSandbox(extractInjectedScript(injected), { allowReplaceState: true });
  const normalParams = normal.readSearch();
  assert.equal(normalParams.get('skin'), 'candy');
  assert.equal(normalParams.get('time'), '120');
  assert.equal(normalParams.get('hook'), '1.8');
  normal.triggerDomReady();
  assert.deepEqual(normal.postedMessages, [{ type: 'og-asset', name: 'car', src: 'heroes/h6.png', __omDefault: 1 }]);

  // 2. Opaque sandbox iframe where history.replaceState throws SecurityError
  const sandboxed = runInjectedScriptInSandbox(extractInjectedScript(injected), { allowReplaceState: false });
  const sandboxedParams = sandboxed.readSearch();
  assert.equal(sandboxedParams.get('skin'), 'candy');
  assert.equal(sandboxedParams.get('time'), '120');
  assert.equal(sandboxedParams.get('hook'), '1.8');
  sandboxed.triggerDomReady();
  assert.deepEqual(sandboxed.postedMessages, [{ type: 'og-asset', name: 'car', src: 'heroes/h6.png', __omDefault: 1 }]);

  // 3. Studio GameRemixFrame passes ?omRemixHost=1 so live preview / Original comparison stays in Studio control
  const studio = runInjectedScriptInSandbox(extractInjectedScript(injected), { search: '?omRemixHost=1' });
  assert.equal(studio.readSearch().get('skin'), null);
  studio.triggerDomReady();
  assert.deepEqual(studio.postedMessages, []);

  // 4. Respects external og-asset override if parent already sent one
  const external = runInjectedScriptInSandbox(extractInjectedScript(injected), { externalAssetBeforeLoad: 'car' });
  external.triggerDomReady();
  assert.deepEqual(external.postedMessages, []);
});

test('resolveRemixRuntimeOverrides skips AI theme hero when hero or agentHero is active', () => {
  const overridesWithHero = resolveRemixRuntimeOverrides({
    skinId: 'ai-abc123',
    params: { time: 90 },
    hero: 'remix-assets/hero-1.png',
    heroAsset: 'car',
    assets: {
      bg: { src: 'remix-assets/theme-bg-1.webp', fit: 'cover' },
      car: { src: 'remix-assets/theme-car-1.png', fit: 'contain' },
    },
  });
  assert.deepEqual(overridesWithHero, {
    query: { time: '90' },
    assets: [
      { name: 'bg', src: 'remix-assets/theme-bg-1.webp', fit: 'cover' },
      { name: 'car', src: 'remix-assets/hero-1.png' },
    ],
  });

  const overridesWithAgentHero = resolveRemixRuntimeOverrides({
    skinId: 'ai-abc123',
    params: {},
    heroAsset: 'car',
    agentHero: true,
    assets: {
      bg: { src: 'remix-assets/theme-bg-1.webp', fit: 'cover' },
      car: { src: 'remix-assets/theme-car-1.png', fit: 'contain' },
    },
  });
  assert.deepEqual(overridesWithAgentHero, {
    query: {},
    assets: [{ name: 'bg', src: 'remix-assets/theme-bg-1.webp', fit: 'cover' }],
  });

  assert.equal(normalizePersistedRemixState({ skinId: 'original', params: {} }), null);
});

test('GameProjects persists remix selection on create & update, serves injected play HTML, and updates publish bundle fingerprint', async () => {
  clearPublishBundleCache();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'og-remix-persist-'));
  const workspaceDir = path.join(tempRoot, 'workspace');
  const templatesDir = path.join(tempRoot, 'templates');
  const templateDir = path.join(templatesDir, 'gold-miner-mini');
  await mkdir(path.join(templateDir, 'heroes'), { recursive: true });
  await mkdir(path.join(templateDir, 'skins', 'candy', 'assets'), { recursive: true });
  await writeFile(path.join(templateDir, 'heroes', 'h6.png'), Buffer.from('hero-h6'));
  await writeFile(path.join(templateDir, 'skins', 'candy', 'assets', 'car.png'), Buffer.from('candy-car'));
  await writeFile(
    path.join(templateDir, 'index.html'),
    '<!doctype html><html><head><title>Gold Miner Mini</title></head><body><script>console.log("game");</script></body></html>',
  );
  await writeFile(
    path.join(templateDir, 'game.json'),
    JSON.stringify({
      id: 'gold-miner-mini',
      title: 'Gold Miner Mini',
      description: 'Mini test template',
      genre: 'casual',
      style: 'anime',
      setting: 'retro',
      multiplayer: false,
      maxPlayers: 1,
      status: 'published',
      orientation: 'landscape',
      cover: null,
      entry: 'index.html',
      controls: 'Click',
      plays: 0,
      likes: 0,
      dislikes: 0,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      remix: {
        heroAsset: 'car',
        skins: [
          { id: 'original', name: 'Classic', thumb: 'heroes/h6.png' },
          { id: 'candy', name: 'Candy land', thumb: 'heroes/h6.png', heroes: [{ id: 'h6', name: 'Cupcake truck', src: 'heroes/h6.png' }] },
        ],
        params: [{ id: 'time', label: 'Time', min: 20, max: 180, step: 5, default: 60 }],
      },
    }),
  );

  try {
    const games = new GameProjects(workspaceDir, templatesDir);

    // 1. Create remix copy with built-in skin + preset hero + params
    const created = await games.remix('gold-miner-mini', {
      ready: true,
      skinId: 'candy',
      params: { time: 120 },
      hero: 'heroes/h6.png',
      heroAsset: 'car',
    });
    assert.equal(created.game.status, 'ready');
    assert.deepEqual(created.game.remixState, {
      skinId: 'candy',
      params: { time: 120 },
      hero: 'heroes/h6.png',
      heroAsset: 'car',
    });

    const { dir: copyDir } = await games.locate(created.game.id, true);

    // 2. Build publish bundle -> entry HTML includes injected remix defaults for candy + time=120 + heroes/h6.png
    const bundle1 = await buildPublishBundle({
      dataDirectory: workspaceDir,
      kind: 'game',
      targetId: created.game.id,
      sourcePath: copyDir,
      entryPath: 'index.html',
    });
    const entry1 = bundle1.files.find(f => f.file === 'index.html')!.data.toString('utf8');
    assert.ok(entry1.includes('data-om-remix-defaults'));
    assert.ok(entry1.includes('"skin":"candy"'));
    assert.ok(entry1.includes('"time":"120"'));
    assert.ok(entry1.includes('"src":"heroes/h6.png"'));

    // 3. Update copy with uploaded data-URL hero + AI theme assets via HTTP PUT /api/games/:id/remix-state
    const readJsonBody = async (req: import('node:http').IncomingMessage) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    };
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (await gameHttp(req, res, url, workspaceDir, readJsonBody)) return;
      res.writeHead(404).end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const putRes = await fetch(`http://127.0.0.1:${port}/api/games/${created.game.id}/remix-state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          skinId: 'ai-neon1',
          params: { time: 95 },
          hero: TINY_PNG_DATA_URL,
          heroAsset: 'car',
          assets: {
            bg: { src: SECOND_PNG_DATA_URL, fit: 'cover' },
          },
        }),
      });
      assert.equal(putRes.status, 200);
      const updated = (await putRes.json()) as { remixState?: { skinId: string; hero?: string; assets?: Record<string, { src: string; fit?: string }> } };
      assert.equal(updated.remixState?.skinId, 'ai-neon1');
      assert.match(updated.remixState?.hero ?? '', /^remix-assets\/hero-[a-f0-9]{12}\.png$/);
      assert.match(updated.remixState?.assets?.bg?.src ?? '', /^remix-assets\/theme-bg-[a-f0-9]{12}\.png$/);
      assert.equal(updated.remixState?.assets?.bg?.fit, 'cover');

      // Direct /play/index.html serving includes the persisted remix defaults
      const playRes = await fetch(`http://127.0.0.1:${port}/api/games/${created.game.id}/play/index.html`);
      assert.equal(playRes.status, 200);
      const playHtml = await playRes.text();
      assert.ok(playHtml.includes('data-om-remix-defaults'));
      assert.ok(playHtml.includes(updated.remixState!.hero!));
      assert.ok(playHtml.includes(updated.remixState!.assets!.bg.src));

      // Publish bundle now includes materialized remix-assets/* files and a different fingerprint
      const bundle2 = await buildPublishBundle({
        dataDirectory: workspaceDir,
        kind: 'game',
        targetId: created.game.id,
        sourcePath: copyDir,
        entryPath: 'index.html',
      });
      assert.notEqual(bundle2.contentFingerprint, bundle1.contentFingerprint);
      assert.ok(bundle2.files.some(f => f.file === updated.remixState!.hero));
      assert.ok(bundle2.files.some(f => f.file === updated.remixState!.assets!.bg.src));

      // Unnormalized remix-assets path (e.g. double slash) is rejected cleanly by cleanGamePath without corrupting game.json.
      const unnormHero = updated.remixState!.hero!.replace('remix-assets/', 'remix-assets//');
      const unnormRes = await fetch(`http://127.0.0.1:${port}/api/games/${created.game.id}/remix-state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          skinId: 'candy',
          params: { time: 95 },
          hero: unnormHero,
          heroAsset: 'car',
        }),
      });
      assert.equal(unnormRes.status, 200);
      const unnormCard = (await unnormRes.json()) as { remixState?: { hero?: string; skinId?: string } };
      assert.equal(unnormCard.remixState?.skinId, 'candy');
      assert.equal(unnormCard.remixState?.hero, undefined);

      // write with replaceAll: true clears stale remixState so rewritten games do not inject old defaults.
      await games.write(
        created.game.id,
        [{ path: 'index.html', content: '<!doctype html><html><head><title>Rewritten</title></head><body></body></html>' }],
        { replaceAll: true },
      );
      const afterRewrite = await games.get(created.game.id);
      assert.equal(afterRewrite.remixState, undefined);

      // Re-apply and reset back to original removes remixState and prunes remix-assets/
      await games.updateRemixState(created.game.id, { skinId: 'original', params: {}, hero: TINY_PNG_DATA_URL, heroAsset: 'car' });
      const resetRes = await fetch(`http://127.0.0.1:${port}/api/games/${created.game.id}/remix-state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skinId: 'original', params: {} }),
      });
      assert.equal(resetRes.status, 200);
      const resetCard = (await resetRes.json()) as { remixState?: unknown };
      assert.equal(resetCard.remixState, undefined);
      const rootEntries = await readdir(copyDir);
      assert.equal(rootEntries.includes('remix-assets'), false);

      const storedRaw = JSON.parse(await readFile(path.join(copyDir, 'game.json'), 'utf8')) as Record<string, unknown>;
      assert.equal('remixState' in storedRaw, false);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('VFS-packed game publish bundles place _om_packs/vfs.js before data-om-remix-defaults and pack remix-assets', async () => {
  clearPublishBundleCache();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'og-remix-vfs-'));
  const gameDir = path.join(tempRoot, 'games', 'gold-copy');
  await mkdir(path.join(gameDir, 'assets'), { recursive: true });
  await mkdir(path.join(gameDir, 'remix-assets'), { recursive: true });
  for (let i = 0; i < 45; i++) {
    await writeFile(path.join(gameDir, 'assets', `item-${i}.png`), Buffer.from(`png-bytes-${i}`));
  }
  await writeFile(path.join(gameDir, 'remix-assets', 'hero-abc123def456.png'), Buffer.from('custom-hero-bytes'));
  await writeFile(
    path.join(gameDir, 'index.html'),
    '<!doctype html><html><head><script>/* head-game-script */</script></head><body><script>/* body-game-script */</script></body></html>',
  );
  await writeFile(
    path.join(gameDir, 'game.json'),
    JSON.stringify({
      id: 'gold-copy',
      title: 'Gold Copy',
      remixState: {
        skinId: 'candy',
        params: { time: 100 },
        hero: 'remix-assets/hero-abc123def456.png',
        heroAsset: 'car',
      },
    }),
  );

  try {
    const bundle = await buildPublishBundle({
      dataDirectory: tempRoot,
      kind: 'game',
      targetId: 'gold-copy',
      sourcePath: gameDir,
      entryPath: 'index.html',
    });
    const entry = bundle.files.find(f => f.file === 'index.html')!.data.toString('utf8');
    const vfsIdx = entry.indexOf('_om_packs/vfs.js');
    const remixIdx = entry.indexOf('data-om-remix-defaults');
    const headGameIdx = entry.indexOf('/* head-game-script */');
    assert.ok(vfsIdx >= 0, 'expected VFS script in packed bundle');
    assert.ok(remixIdx > vfsIdx, 'expected VFS script to run before remix defaults');
    assert.ok(headGameIdx > remixIdx, 'expected remix defaults to run before game scripts');

    const vfsJs = bundle.files.find(f => f.file === '_om_packs/vfs.js')!.data.toString('utf8');
    assert.ok(vfsJs.includes('remix-assets'), 'expected remix-assets dir to be indexed in VFS');
    assert.ok(vfsJs.includes('hero-abc123def456.png'), 'expected materialized hero file to be packed in VFS');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('zero-flash preload applies skin CSS vars synchronously, resolves skin.json immediately, and chains Image.src safely', async () => {
  const baseHtml = '<!doctype html><html><head><title>Gold Miner</title></head><body></body></html>';
  const skinJson = {
    text: { title: 'Candy Land', start: 'Sweet Start' },
    css: { page: '#2a0f24', accent: '#ff7ac6', badVar: 'red; background:url(x)' },
  };
  const injected = injectGameRemixStateHtml(
    baseHtml,
    { skinId: 'candy', params: { time: 120 }, hero: 'heroes/h6.png', heroAsset: 'car' },
    {
      skinJsonPath: 'skins/candy/skin.json',
      skinJsonText: JSON.stringify(skinJson),
      skinCss: skinJson.css,
    },
  );
  const script = extractInjectedScript(injected);

  const cssVars: Record<string, string> = {};
  const vfsReceivedSrcs: string[] = [];
  const networkFetchCalls: string[] = [];

  class FakeHTMLImageElement {
    private _src = '';
    get src() { return this._src; }
    set src(v: string) {
      vfsReceivedSrcs.push(v);
      this._src = `vfs-blob:${v}`;
    }
  }

  const location = {
    href: 'https://open-design.app/artifact/p/s/index.html',
    pathname: '/artifact/p/s/index.html',
    search: '',
    hash: '',
  };
  const win: Record<string, unknown> = {
    location,
    URLSearchParams,
    HTMLImageElement: FakeHTMLImageElement,
    Response,
    fetch: async (input: string) => {
      networkFetchCalls.push(input);
      return new Response('fallback', { status: 200 });
    },
    history: {
      state: null,
      replaceState: (_s: unknown, _t: string, url: string) => {
        const qIdx = url.indexOf('?');
        location.search = qIdx >= 0 ? url.slice(qIdx) : '';
      },
    },
    addEventListener: () => {},
    postMessage: () => {},
  };
  win.window = win;
  const document = {
    readyState: 'loading',
    baseURI: location.href,
    documentElement: {
      style: {
        setProperty: (k: string, v: string) => { cssVars[k] = v; },
      },
    },
    addEventListener: () => {},
  };
  const context = vm.createContext({
    window: win,
    document,
    URLSearchParams,
    HTMLImageElement: FakeHTMLImageElement,
    Response,
  });
  vm.runInContext(script, context);

  // 1. Safe skin.json CSS variables applied synchronously; unsafe semicolon value dropped
  assert.deepEqual(cssVars, { '--page': '#2a0f24', '--accent': '#ff7ac6' });

  // 2. fetch('skins/candy/skin.json') resolves instantly from inline payload; unrelated URLs hit network
  const fetchFn = win.fetch as (u: string) => Promise<Response>;
  const skinRes = await fetchFn('skins/candy/skin.json');
  assert.equal(skinRes.status, 200);
  assert.deepEqual(await skinRes.json(), skinJson);
  assert.equal(networkFetchCalls.length, 0);

  const otherRes = await fetchFn('skins/other/skin.json');
  assert.equal(await otherRes.text(), 'fallback');
  assert.deepEqual(networkFetchCalls, ['skins/other/skin.json']);

  // 3. Image.prototype.src rewrites exact hero source through VFS setter once, ignores unrelated paths,
  //    and allows onerror fallback back to assets/car.png without looping
  const heroImg = new FakeHTMLImageElement();
  heroImg.src = 'skins/candy/assets/car.png';
  assert.equal(heroImg.src, 'vfs-blob:heroes/h6.png');

  // Simulate onerror fallback on the same Image instance -> must pass through without rewriting again
  heroImg.src = 'assets/car.png';
  assert.equal(heroImg.src, 'vfs-blob:assets/car.png');

  // Unrelated path sharing basename must NOT be rewritten
  const uiImg = new FakeHTMLImageElement();
  uiImg.src = 'ui/car.png';
  assert.equal(uiImg.src, 'vfs-blob:ui/car.png');
  assert.deepEqual(vfsReceivedSrcs, ['heroes/h6.png', 'assets/car.png', 'ui/car.png']);

  // 4. End-to-end buildPublishBundle loads skins/candy/skin.json into the published entry HTML
  clearPublishBundleCache();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'og-remix-preload-'));
  const gameDir = path.join(tempRoot, 'games', 'gm-preload');
  await mkdir(path.join(gameDir, 'skins', 'candy'), { recursive: true });
  await writeFile(path.join(gameDir, 'skins', 'candy', 'skin.json'), JSON.stringify(skinJson));
  await writeFile(path.join(gameDir, 'index.html'), baseHtml);
  await writeFile(
    path.join(gameDir, 'game.json'),
    JSON.stringify({
      id: 'gm-preload',
      title: 'Gold Miner Preload',
      remixState: { skinId: 'candy', params: { time: 120 } },
    }),
  );
  try {
    const bundle = await buildPublishBundle({
      dataDirectory: tempRoot,
      kind: 'game',
      targetId: 'gm-preload',
      sourcePath: gameDir,
      entryPath: 'index.html',
    });
    const entry = bundle.files.find(f => f.file === 'index.html')!.data.toString('utf8');
    assert.ok(entry.includes('"skinJsonPath":"skins/candy/skin.json"'));
    assert.ok(entry.includes('"page":"#2a0f24"'));
    assert.ok(entry.includes('Candy Land'));
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
