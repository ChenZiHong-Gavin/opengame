// Materialize the selected Prism release for the local Game Studio and its MCP tools.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isListedGameTemplate, type GameCatalogIssue } from './game-contract.ts';
import { gameGenreTag } from './game-tags.ts';
import { maxGameBundleBytes } from './hosted-game-templates.ts';
import { matchesPrismPublication, optionalPrismInternalOrigin, prismCatalogUrl, prismInternalOrigin, prismPublicOrigin } from './prism-publication.ts';
import { withProcessLock } from './process-lock.ts';
import { readProjectZip } from './project-zip.ts';
import { boundedMediaBody, mediaDigest } from './repository-media.ts';
import { catalogLocale } from './template-locale.ts';

const publicationIdPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const retirementGraceMs = 60 * 60 * 1000;
const catalogTimeoutMs = 15_000;
const archiveTimeoutMs = 60_000;
const resourceId = 'b298833a-6acd-4353-8244-1b9353648f67';
type Card = {
  id: string; name: string; summary: string; controls: string; isVisible?: boolean;
  source?: string; coverImageUrl?: string; creationPrompt?: string; genreId?: string;
};
type Publication = {
  resourceId: string; environment: string; channel: string; publicationId: string;
  defaultLocale: string; content: Record<string, { pageId: string; games: Card[] }>;
};
async function download(url: string, limit: number, timeoutMs = archiveTimeoutMs) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  return boundedMediaBody(response, limit);
}

function allowedPublicFileOrigins(environment: string): Set<string> {
  const origins = new Set<string>([prismPublicOrigin('prod')]);
  if (environment === 'dev') origins.add(prismPublicOrigin('dev'));
  return origins;
}

function parseFileDigest(rawUrl: string, allowedOrigins: Set<string>): string | undefined {
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { return undefined; }
  if (!allowedOrigins.has(parsed.origin) || parsed.search || parsed.hash) return undefined;
  return /^\/files\/([a-f0-9]{64})$/.exec(parsed.pathname)?.[1];
}

function legacyFileMatches(text: string, environment: string): Array<{ url: string; digest: string }> {
  const allowed = allowedPublicFileOrigins(environment);
  const matches: Array<{ url: string; digest: string }> = [];
  for (const match of text.matchAll(/https:\/\/[^\s"'<>)]+\/files\/([a-f0-9]{64})\b/g)) {
    const digest = parseFileDigest(match[0], allowed);
    if (digest) matches.push({ url: match[0], digest });
  }
  return matches;
}

function parsePublication(body: Buffer, environment: string) {
  const pub: Publication = JSON.parse(body.toString());
  assert(matchesPrismPublication(pub, environment, resourceId) && publicationIdPattern.test(pub.publicationId), 'Invalid game publication');
  const locale = catalogLocale(Object.keys(pub.content), 'en', pub.defaultLocale);
  assert(pub.content[locale], 'Missing game catalog locale');
  for (const page of Object.values(pub.content)) {
    assert(page.pageId === 'templates.game' && Array.isArray(page.games), 'Invalid game catalog page');
  }
  return { pub, locale };
}

function publishedGenreId(card: Card): string | undefined {
  return typeof card.genreId === 'string' && gameGenreTag(card.genreId) ? card.genreId : undefined;
}

async function materialize(card: Card, translations: Map<string, Card>, archiveCache: string, stage: string, environment: string) {
  const hashes = new Set<string>();
  const legacyHashes = new Set<string>();
  const legacyUrls = new Map<string, string>();
  const i18n: Record<string, { title: string; description: string; controls: string }> = Object.create(null);
  const origin = optionalPrismInternalOrigin();
  let hasSourceUrl = false;
  for (const [locale, row] of translations) {
    if (row.isVisible !== false) {
      for (const text of [row.name, row.summary, row.controls]) assert(typeof text === 'string' && text.trim(), 'Missing game card text');
      i18n[locale] = { title: row.name, description: row.summary, controls: row.controls };
    }
    if (row.source) hasSourceUrl = true;
    if (origin) {
      const prefix = origin + '/files/';
      if (row.source?.startsWith(prefix)) {
        const digest = row.source.slice(prefix.length);
        assert(/^[a-f0-9]{64}$/.test(digest), 'Invalid source archive digest');
        hashes.add(digest);
      }
    }
    // Older publications pin their source archive in the creation prompt.
    for (const { url, digest } of legacyFileMatches(row.creationPrompt ?? '', environment)) {
      legacyHashes.add(digest);
      legacyUrls.set(digest, url);
    }
  }
  if (!origin && !legacyHashes.size && hasSourceUrl) {
    prismInternalOrigin();
  }
  const pins = hashes.size ? hashes : legacyHashes;
  assert.equal(pins.size, 1, 'Expected one published source archive');
  const [hash] = pins;
  const file = path.join(archiveCache, hash + '.zip');
  let bytes = await readFile(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  const cacheHit = Boolean(bytes && mediaDigest(bytes) === hash);
  if (!bytes || !cacheHit) {
    const archiveUrl = hashes.size
      ? `${prismInternalOrigin()}/files/${hash}`
      : (origin ? `${origin}/files/${hash}` : legacyUrls.get(hash)!);
    bytes = await download(archiveUrl, maxGameBundleBytes, archiveTimeoutMs);
    assert.equal(mediaDigest(bytes), hash, 'Internal archive integrity: ' + card.id);
    const temp = path.join(stage, 'object.zip');
    await writeFile(temp, bytes);
    await rename(temp, file);
  }
  const files = readProjectZip(bytes);
  const game = JSON.parse(files.get('game.json')?.toString() ?? 'null');
  assert(game?.id === card.id && files.has('index.html'), 'Invalid game archive');
  const genreId = publishedGenreId(card);
  files.set('game.json', Buffer.from(JSON.stringify({
    ...game,
    title: card.name,
    description: card.summary,
    controls: card.controls,
    ...(genreId ? { genreId } : {}),
    i18n,
  })));
  if (card.coverImageUrl) {
    const coverOrigins = allowedPublicFileOrigins(environment);
    if (origin) coverOrigins.add(origin);
    const coverHash = parseFileDigest(card.coverImageUrl, coverOrigins);
    assert(coverHash && typeof game.cover === 'string' && files.has(game.cover), 'Invalid game cover');
    if (mediaDigest(files.get(game.cover)!) !== coverHash) {
      const cover = await download(card.coverImageUrl, 20 * 1024 * 1024, archiveTimeoutMs);
      assert.equal(mediaDigest(cover), coverHash, 'Game cover integrity');
      files.set(game.cover, cover);
    }
  }
  for (const [name, data] of files) {
    const target = path.join(stage, 'card', name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data);
  }
  return cacheHit;
}

async function retireCachedGames(root: string, current: Publication) {
  const releases = path.join(root, current.environment);
  const now = new Date();
  await utimes(path.join(releases, current.publicationId), now, now);
  const cutoff = now.getTime() - retirementGraceMs;
  for (const entry of await readdir(releases, { withFileTypes: true })) {
    if (!entry.isDirectory() || !publicationIdPattern.test(entry.name) || entry.name === current.publicationId) continue;
    const dir = path.join(releases, entry.name);
    if ((await stat(dir)).mtimeMs < cutoff) await rm(dir, { recursive: true, force: true });
  }

  // Objects are shared between environments. An unreadable snapshot must prevent object eviction.
  const other = current.environment === 'dev' ? 'prod' : 'dev';
  const otherSnapshot = await readFile(path.join(root, other, 'publication.json')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  const publications = [current];
  if (otherSnapshot) publications.push(parsePublication(otherSnapshot, other).pub);
  const retained = new Set<string>();
  for (const pub of publications) {
    for (const page of Object.values(pub.content)) {
      for (const row of page.games) {
        if (!row || row.isVisible === false || !isListedGameTemplate(row.id)) continue;
        const digest = /\/files\/([a-f0-9]{64})$/.exec(row.source ?? '')?.[1];
        if (digest) retained.add(digest);
        for (const match of legacyFileMatches(String(row.creationPrompt ?? ''), pub.environment)) retained.add(match.digest);
      }
    }
  }
  const objects = path.join(root, 'objects');
  for (const entry of await readdir(objects, { withFileTypes: true })) {
    const digest = /^([a-f0-9]{64})\.zip$/.exec(entry.name)?.[1];
    if (entry.isFile() && digest && !retained.has(digest)) await rm(path.join(objects, entry.name));
  }
}

export function syncPrismGameTemplates(environment: string, root: string) {
  return withProcessLock(path.join(root, '.sync.lock'), () => syncPublication(environment, root), 10 * 60_000);
}

async function syncPublication(environment: string, root: string) {
  assert(environment === 'dev' || environment === 'prod', 'Invalid OPENGAME_PRISM_ENV');
  const releases = path.join(root, environment);
  const snapshot = path.join(releases, 'publication.json');
  const issues: GameCatalogIssue[] = [];
  let publication: ReturnType<typeof parsePublication>;
  let online = true;
  try {
    publication = parsePublication(await download(prismCatalogUrl(environment, resourceId), 16 * 1024 * 1024, catalogTimeoutMs), environment);
  } catch (error) {
    online = false;
    const saved = await readFile(snapshot).catch(() => undefined);
    if (!saved) throw error;
    publication = parsePublication(saved, environment);
    issues.push({ id: 'templates', message: String(error) });
  }
  const { pub, locale } = publication;
  const translations = new Map<string, Map<string, Card>>();
  const duplicates = new Set<string>();
  for (const [language, page] of Object.entries(pub.content)) {
    for (const card of page.games) {
      if (typeof card?.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(card.id)) {
        issues.push({ id: 'templates', message: 'Invalid game ID in ' + language });
        continue;
      }
      const rows = translations.get(card.id) ?? new Map<string, Card>();
      if (rows.has(language)) duplicates.add(card.id);
      rows.set(language, card);
      translations.set(card.id, rows);
    }
  }
  const templates = path.join(releases, pub.publicationId, 'games');
  const archiveCache = path.join(root, 'objects');
  await mkdir(templates, { recursive: true });
  await mkdir(archiveCache, { recursive: true });
  const existing = new Set((await readdir(templates, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name));
  const stage = await mkdtemp(path.join(releases, '.sync-'));
  let cacheHits = 0, internalDownloads = 0;
  try {
    for (const [id, rows] of translations) {
      const card = rows.get(locale);
      if (!card || card.isVisible === false || !isListedGameTemplate(id)) continue;
      const staged = path.join(stage, 'card');
      try {
        assert(!duplicates.has(id), 'Duplicate game card');
        if (existing.has(id)) {
          const genreId = publishedGenreId(card);
          if (genreId) {
            const metadataPath = path.join(templates, id, 'game.json');
            const game = JSON.parse(await readFile(metadataPath, 'utf8'));
            if (game.genreId !== genreId) {
              const nextMetadata = path.join(stage, 'game.json');
              await writeFile(nextMetadata, JSON.stringify({ ...game, genreId }));
              await rename(nextMetadata, metadataPath);
            }
          }
          continue;
        }
        const hit = await materialize(card, rows, archiveCache, stage, environment);
        if (hit) cacheHits++;
        else internalDownloads++;
        await rename(staged, path.join(templates, id)).catch(error => {
          if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
        });
      } catch (error) {
        issues.push({ id, message: (error as Error).message });
      } finally {
        await rm(staged, { recursive: true, force: true });
      }
    }
    if (online && (!issues.length || existing.size || cacheHits || internalDownloads)) {
      const temp = path.join(stage, 'publication.json');
      await writeFile(temp, JSON.stringify(pub));
      await rename(temp, snapshot);
      try { await retireCachedGames(root, pub); }
      catch (error) { issues.push({ id: 'templates', message: 'Prism cache cleanup: ' + (error as Error).message }); }
    }
    return { environment, publicationId: pub.publicationId, templates, cacheHits, internalDownloads, issues };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
