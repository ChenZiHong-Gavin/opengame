// @vitest-environment node
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { gameHttp, GameProjects } from '../../../../game-projects.ts';
import { AssetLibrary } from '../../../../gateway/asset-library.ts';
import { clearPublishBundleCache } from '../../../../gateway/web-publish-bundle.ts';
import { WorkspaceStore } from '../../../../workspace.ts';
import { buildPlatformPackage, unzipArchive } from './gamePackage';

/** Entry names from a zip's central directory, including directory entries. */
async function zipEntryNames(blob: Blob): Promise<string[]> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const names: string[] = [];
  const decoder = new TextDecoder('utf-8');
  for (let i = 0; i < count; i += 1) {
    const nameLength = view.getUint16(at + 28, true);
    names.push(decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return names;
}

describe('TapTap /export end-to-end packaging', () => {
  it('bundles real AssetLibrary media through live HTTP /motion-api/games/:id/export into a runnable TapTap zip', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-taptap-e2e-'));
    const store = new WorkspaceStore(workspace);
    const library = new AssetLibrary(store);
    const games = new GameProjects(workspace);
    const server = createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const handled = await gameHttp(req, res, url, workspace, async () => ({}));
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;
    clearPublishBundleCache();

    try {
      // Minimal valid 1x1 PNG representing a generated AI sprite in the workspace AssetLibrary.
      const pngBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      const sourcePng = path.join(workspace, 'ai-hero.png');
      await writeFile(sourcePng, pngBytes);
      const prepared = await library.prepare(sourcePng);
      const asset = await store.lock(() => library.addLocked(prepared, {
        name: 'AI Hero Sprite',
        version: { source: 'generated', name: 'AI Hero Sprite' },
      }));
      const version = asset.versions[0];
      const mediaUrl = `/motion-api/assets/${asset.id}/versions/${version.id}/media`;

      const { game } = await games.create({
        prompt: 'Neon Castle',
        genre: 'casual',
        multiplayer: false,
      });
      await games.write(game.id, [
        {
          path: 'index.html',
          content: `<!DOCTYPE html><html><head><title>Neon Castle</title></head><body><img id="hero" src="${mediaUrl}"><script src="./game.js"></script></body></html>`,
        },
        {
          path: 'game.js',
          content: `window.HERO_SPRITE = "${mediaUrl}"; window.SFX_PATH = "/motion-api/games/${game.id}/play/assets/sfx.json";`,
        },
        {
          path: 'assets/sfx.json',
          content: '{"jump":1}',
        },
      ]);

      const requests: string[] = [];
      const realHttpFetch: typeof fetch = (input, init) => {
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        requests.push(raw);
        return fetch(raw.startsWith('/') ? `${origin}${raw}` : raw, init);
      };

      const pkg = await buildPlatformPackage(game.id, 'taptap', 'neon-castle', realHttpFetch, { orientation: 'portrait' });
      expect(pkg.fileName).toBe('neon-castle-taptap.zip');
      expect(pkg.checks.some(check => check.tone === 'fail')).toBe(false);
      expect(requests).toEqual([
        `/motion-api/games/${encodeURIComponent(game.id)}/export`,
        `/motion-api/games/${encodeURIComponent(game.id)}/files`,
      ]);

      const names = await zipEntryNames(pkg.blob);
      expect(names[0]).toBe('neon-castle/');
      const extracted = await unzipArchive(new Uint8Array(await pkg.blob.arrayBuffer()));
      const expectedAssetPath = `neon-castle/_shared-assets/${asset.id}-${version.id}.png`;
      expect(extracted.has('neon-castle/index.html')).toBe(true);
      expect(extracted.has('neon-castle/game.js')).toBe(true);
      expect(extracted.has('neon-castle/assets/sfx.json')).toBe(true);
      expect(extracted.has(expectedAssetPath)).toBe(true);
      expect(Buffer.from(extracted.get(expectedAssetPath)!)).toEqual(pngBytes);

      // Export-injected offline launchers and game.json must not leak into the TapTap zip.
      for (const excluded of ['serve.mjs', 'Start-Mac.command', 'Start-Windows.bat', 'PLAY-README.txt', 'game.json']) {
        expect(extracted.has(`neon-castle/${excluded}`)).toBe(false);
      }

      const decoder = new TextDecoder('utf-8');
      const html = decoder.decode(extracted.get('neon-castle/index.html')!);
      const js = decoder.decode(extracted.get('neon-castle/game.js')!);
      expect(html).not.toContain('/motion-api/assets/');
      expect(html).toContain(`./_shared-assets/${asset.id}-${version.id}.png`);
      expect(js).not.toContain('/motion-api/assets/');
      expect(js).not.toContain('/motion-api/games/');
      expect(js).toContain(`./_shared-assets/${asset.id}-${version.id}.png`);
      expect(js).toContain('./assets/sfx.json');

      // If the game ships its own serve.mjs, it stays while the other 3 generated launchers are stripped.
      await games.write(game.id, [{ path: 'serve.mjs', content: '// custom game script\n' }]);
      clearPublishBundleCache();
      const withCustomServe = await buildPlatformPackage(game.id, 'taptap', 'neon-castle', realHttpFetch, { orientation: 'portrait' });
      const customExtracted = await unzipArchive(new Uint8Array(await withCustomServe.blob.arrayBuffer()));
      expect(decoder.decode(customExtracted.get('neon-castle/serve.mjs')!)).toBe('// custom game script\n');
      expect(customExtracted.has('neon-castle/Start-Mac.command')).toBe(false);
      expect(customExtracted.has('neon-castle/Start-Windows.bat')).toBe(false);
      expect(customExtracted.has('neon-castle/PLAY-README.txt')).toBe(false);

      // If a referenced AI asset does not exist in AssetLibrary, preflight catches the leftover Studio URL.
      const missingMediaUrl = '/motion-api/assets/missing_asset/versions/v999/media';
      await games.write(game.id, [
        {
          path: 'game.js',
          content: `window.HERO_SPRITE = "${mediaUrl}"; window.BROKEN = "${missingMediaUrl}";`,
        },
      ]);
      clearPublishBundleCache();
      const brokenPkg = await buildPlatformPackage(game.id, 'taptap', 'neon-castle', realHttpFetch, { orientation: 'portrait' });
      expect(brokenPkg.checks.find(check => check.label === 'Local files')).toMatchObject({
        tone: 'fail',
        vars: { count: 1, files: missingMediaUrl },
      });

      // Crossing the 40-file VFS threshold triggers real optimizeGamePublishBundle packing into
      // `_om_packs/vfs.js` + `p*.ompack`; verify the real VFS scanner catches unresolved Studio
      // URLs inside packed JSON files and passes once every asset resolves.
      const vfsMissingUrl = '/motion-api/assets/vfs_missing/versions/v7/media';
      const vfsFiles = Array.from({ length: 42 }, (_, idx) => ({
        path: `levels/level-${String(idx + 1).padStart(2, '0')}.json`,
        content: idx === 41
          ? JSON.stringify({ id: idx + 1, sprite: vfsMissingUrl })
          : JSON.stringify({ id: idx + 1, sprite: mediaUrl }),
      }));
      await games.write(game.id, [
        { path: 'game.js', content: `window.HERO_SPRITE = "${mediaUrl}";` },
        ...vfsFiles,
      ]);
      clearPublishBundleCache();
      const vfsBrokenPkg = await buildPlatformPackage(game.id, 'taptap', 'neon-castle', realHttpFetch, { orientation: 'portrait' });
      const vfsExtracted = await unzipArchive(new Uint8Array(await vfsBrokenPkg.blob.arrayBuffer()));
      expect(vfsExtracted.has('neon-castle/_om_packs/vfs.js')).toBe(true);
      expect([...vfsExtracted.keys()].some(key => key.startsWith('neon-castle/_om_packs/') && key.endsWith('.ompack'))).toBe(true);
      expect(vfsExtracted.has('neon-castle/levels/level-42.json')).toBe(false);
      expect(vfsBrokenPkg.checks.find(check => check.label === 'Local files')).toMatchObject({
        tone: 'fail',
        vars: { count: 1, files: vfsMissingUrl },
      });

      await games.write(game.id, [
        { path: 'levels/level-42.json', content: JSON.stringify({ id: 42, sprite: mediaUrl }) },
      ]);
      clearPublishBundleCache();
      const vfsCleanPkg = await buildPlatformPackage(game.id, 'taptap', 'neon-castle', realHttpFetch, { orientation: 'portrait' });
      expect(vfsCleanPkg.checks.some(check => check.tone === 'fail')).toBe(false);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(workspace, { recursive: true, force: true });
    }
  });
});
