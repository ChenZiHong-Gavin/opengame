import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mediaDigest } from '../shared/repository-media.ts';
import { prismCatalogUrl, prismPublicOrigin } from '../shared/prism-publication.ts';
import { GameProjects } from '../game-projects.ts';
import { syncPrismGameTemplates } from '../shared/prism-game-templates.ts';
import { zip } from '../scripts/zip.mjs';

test('a Prism refresh pins internal source bytes and atomically replaces visible cards by publication', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-games-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bytes = zip([
    { name: 'game.json', data: Buffer.from('{"id":"demo","title":"Original","genre":"casual"}') },
    { name: 'index.html', data: Buffer.from('<canvas></canvas>') },
  ]);
  const digest = mediaDigest(bytes);
  const savedOrigin = process.env.OPENGAME_PRISM_INTERNAL_ORIGIN;
  process.env.OPENGAME_PRISM_INTERNAL_ORIGIN = 'https://files.example.test';
  t.after(() => {
    if (savedOrigin === undefined) delete process.env.OPENGAME_PRISM_INTERNAL_ORIGIN;
    else process.env.OPENGAME_PRISM_INTERNAL_ORIGIN = savedOrigin;
  });
  const card = { id: 'demo', name: 'Published title', controls: 'Click', summary: 'Demo game',
    isVisible: true, source: 'https://files.example.test/files/' + digest, genreId: 'puzzle' };
  const page = { pageId: 'templates.game', games: [card] };
  const pub = { resourceId: 'b298833a-6acd-4353-8244-1b9353648f67', environment: 'dev', channel: 'default',
    publicationId: '00000000-0000-4000-8000-000000000001', defaultLocale: 'fr', content: { fr: page } };
  let corrupt = true;
  let downloads = 0;
  let offline = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (offline) throw new Error('offline');
    if (url === prismCatalogUrl('dev', pub.resourceId)) return Response.json(pub);
    assert.equal(url, 'https://files.example.test/files/' + digest);
    downloads++;
    return new Response(new Uint8Array(corrupt ? Buffer.from('corrupt') : bytes));
  });
  const damaged = await syncPrismGameTemplates('dev', root);
  assert.match(damaged.issues[0].message, /integrity/);
  assert.deepEqual(await readdir(damaged.templates), []);
  page.games.push({ ...card, id: 'broken', source: '' });
  corrupt = false;
  const first = await syncPrismGameTemplates('dev', root);
  const materialized = path.join(first.templates, 'demo/game.json');
  const { genreId, ...legacyMetadata } = JSON.parse(await readFile(materialized, 'utf8'));
  assert.equal(legacyMetadata.title, 'Published title');
  assert.equal(legacyMetadata.genre, 'casual');
  assert.equal(genreId, 'puzzle');
  assert.deepEqual(first.issues.map(issue => issue.id), ['broken']);
  await writeFile(materialized, JSON.stringify(legacyMetadata));
  offline = true;
  const cached = await syncPrismGameTemplates('dev', root);
  assert.equal(cached.templates, first.templates);
  assert.equal(JSON.parse(await readFile(materialized, 'utf8')).genreId, 'puzzle');
  assert.match(cached.issues[0].message, /offline/);
  offline = false;
  card.isVisible = false;
  pub.publicationId = '00000000-0000-4000-8000-000000000002';
  const second = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(await readdir(second.templates), []);
  assert.equal(await readFile(path.join(first.templates, 'demo/index.html'), 'utf8'), '<canvas></canvas>');
  // Both environments share the archive cache. Keep the other environment's pin.
  const prod = { ...pub, environment: 'prod', content: { fr: { ...page, games: [{ ...card, isVisible: true }] } } };
  await mkdir(path.join(root, 'prod'));
  await writeFile(path.join(root, 'prod/publication.json'), JSON.stringify(prod));
  const objects = path.join(root, 'objects');
  await writeFile(path.join(objects, digest + '.zip'), bytes);
  const obsolete = 'a'.repeat(64) + '.zip';
  await writeFile(path.join(objects, obsolete), 'obsolete');
  const old = new Date(Date.now() - 2 * 60 * 60_000);
  await utimes(path.dirname(first.templates), old, old);
  pub.publicationId = '00000000-0000-4000-8000-000000000003';
  page.games.length = 0;
  const third = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(third.issues, []);
  await assert.rejects(readFile(path.join(first.templates, 'demo/index.html')), { code: 'ENOENT' });
  assert.deepEqual(await readdir(second.templates), []);
  assert.deepEqual(await readdir(objects), [digest + '.zip']);
  assert.equal(downloads, 2);
});

test('cached Prism cards expose Brazilian Portuguese under the Studio locale', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-game-locale-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const templates = path.join(root, 'templates');
  await mkdir(path.join(templates, 'demo'), { recursive: true });
  const copy = { title: 'Jogo', description: 'Uma aventura', controls: 'Toque para jogar' };
  await writeFile(path.join(templates, 'demo/game.json'), JSON.stringify({ id: 'demo', i18n: { 'pt-br': copy } }));
  const { games } = await new GameProjects(root, templates).catalog();
  assert.deepEqual(games[0].i18n?.['pt-BR'], copy);
  assert.deepEqual(games[0].i18n?.['pt-br'], copy);
});

test('a cold catalog outage preserves workspace games, falls back to built-in templates, routes detail/staticFile through the fallback hosted index, and backs off retries', async t => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'prism-workspace-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const previous = process.env.OPENGAME_PRISM_ENV;
  process.env.OPENGAME_PRISM_ENV = 'dev';
  t.after(() => {
    if (previous === undefined) delete process.env.OPENGAME_PRISM_ENV;
    else process.env.OPENGAME_PRISM_ENV = previous;
  });
  const downloadsIndex = JSON.parse(await readFile(new URL('../templates/game-downloads.json', import.meta.url), 'utf8'));
  const cardOnlyId = 'gold-miner';
  const cardOnlyLock = downloadsIndex.games[cardOnlyId];
  assert.ok(cardOnlyLock?.sha256, `expected ${cardOnlyId} in templates/game-downloads.json`);
  // Seed the local hosted cache directory for this card-only built-in template so offline playback and inspection can resolve it.
  const cachedDir = path.join(workspace, 'game-template-cache', cardOnlyLock.sha256);
  await mkdir(cachedDir, { recursive: true });
  await writeFile(path.join(cachedDir, 'index.html'), '<!doctype html><canvas id="gold-miner"></canvas>');
  await writeFile(path.join(cachedDir, 'main.js'), 'window.__goldMiner = true;');

  let fetchCalls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    fetchCalls += 1;
    throw new Error('offline');
  });
  const service = new GameProjects(workspace);
  const { game } = await service.create({ prompt: 'A space race', genre: 'racing', setting: 'space', style: 'pixel', multiplayer: false });
  const catalog = await service.catalog();
  const ids = catalog.games.map(item => item.id);
  assert.ok(ids.includes(game.id), 'workspace game must remain visible during cold Prism outage');
  assert.ok(ids.includes('tidebreaker'), 'built-in starter template must remain available as offline fallback');
  assert.ok(ids.includes(cardOnlyId), 'card-only built-in template must remain listed during fallback');
  assert.equal(catalog.templateSource, undefined, 'fallback catalog must not advertise Prism as active source');
  assert.match(catalog.issues![0].message, /offline/);

  // Opening detail() and serving staticFile() for a card-only template must use fallbackHosted rather than throwing ENOENT.
  const inspected = await service.detail(cardOnlyId);
  assert.ok(inspected.files.some(file => file.path === 'index.html'), 'detail() must resolve cached fallback bundle files');
  assert.ok(inspected.files.some(file => file.path === 'main.js'), 'detail() must include scripts from cached fallback bundle');
  const html = await service.staticFile(cardOnlyId, 'index.html');
  assert.match(html.data.toString('utf8'), /gold-miner/);
  const script = await service.staticFile(cardOnlyId, 'main.js');
  assert.match(script.data.toString('utf8'), /__goldMiner/);

  // Subsequent catalog reads during backoff window should not immediately hammer fetch again.
  await service.catalog();
  assert.equal(fetchCalls, 1);
});

test('Prism loader accepts dev cover origins and legacy public archives without OPENGAME_PRISM_INTERNAL_ORIGIN', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'prism-dev-cover-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const oldCover = Buffer.from('old-cover-bytes');
  const newCover = Buffer.from('new-dev-cover-bytes');
  const newCoverHash = mediaDigest(newCover);
  const archiveBytes = zip([
    { name: 'game.json', data: Buffer.from(JSON.stringify({ id: 'demo', title: 'Original', cover: 'cover.webp' })) },
    { name: 'index.html', data: Buffer.from('<canvas></canvas>') },
    { name: 'cover.webp', data: oldCover },
  ]);
  const archiveHash = mediaDigest(archiveBytes);
  const savedOrigin = process.env.OPENGAME_PRISM_INTERNAL_ORIGIN;
  delete process.env.OPENGAME_PRISM_INTERNAL_ORIGIN;
  t.after(() => {
    if (savedOrigin === undefined) delete process.env.OPENGAME_PRISM_INTERNAL_ORIGIN;
    else process.env.OPENGAME_PRISM_INTERNAL_ORIGIN = savedOrigin;
  });
  const devOrigin = prismPublicOrigin('dev');
  const prodOrigin = prismPublicOrigin('prod');
  const devCoverUrl = `${devOrigin}/files/${newCoverHash}`;
  const legacyArchiveUrl = `${devOrigin}/files/${archiveHash}`;
  const pub = {
    resourceId: 'b298833a-6acd-4353-8244-1b9353648f67',
    environment: 'dev',
    channel: 'default',
    publicationId: '00000000-0000-4000-8000-000000000010',
    defaultLocale: 'en',
    content: {
      en: {
        pageId: 'templates.game',
        games: [{
          id: 'demo',
          name: 'Dev Cover Game',
          summary: 'Dev environment cover sync test',
          controls: 'Click',
          isVisible: true,
          creationPrompt: `Archive pinned at ${legacyArchiveUrl}`,
          coverImageUrl: devCoverUrl,
        }],
      },
    },
  };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === prismCatalogUrl('dev', pub.resourceId)) return Response.json(pub);
    if (url === legacyArchiveUrl) return new Response(new Uint8Array(archiveBytes));
    if (url === devCoverUrl) return new Response(new Uint8Array(newCover));
    throw new Error(`Unexpected fetch URL: ${url}`);
  });
  const synced = await syncPrismGameTemplates('dev', root);
  assert.deepEqual(synced.issues, []);
  assert.deepEqual(await readFile(path.join(synced.templates, 'demo/cover.webp')), newCover);

  // Prod environment must still reject dev cover origins.
  const prodPub = { ...pub, environment: 'prod', publicationId: '00000000-0000-4000-8000-000000000011' };
  const prodArchiveUrl = `${prodOrigin}/files/${archiveHash}`;
  prodPub.content = {
    en: {
      pageId: 'templates.game',
      games: [{
        ...pub.content.en.games[0],
        creationPrompt: `Archive pinned at ${prodArchiveUrl}`,
        coverImageUrl: devCoverUrl,
      }],
    },
  };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === prismCatalogUrl('prod', prodPub.resourceId)) return Response.json(prodPub);
    if (url === prodArchiveUrl) return new Response(new Uint8Array(archiveBytes));
    throw new Error(`Unexpected fetch URL: ${url}`);
  });
  const prodSynced = await syncPrismGameTemplates('prod', root);
  assert.equal(prodSynced.issues.length, 1);
  assert.match(prodSynced.issues[0].message, /Invalid game cover/);
});
