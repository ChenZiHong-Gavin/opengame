// @vitest-environment happy-dom
import { parse } from 'acorn';
import { gzipSync, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildPlatformPackage,
  buildPlatformZip,
  buildPlayable,
  buildPlayablePackage,
  findUnresolvedStudioUrls,
  loadGameDirectory,
  loadGameExport,
  loadGameHtml,
  reassemblePartFiles,
  rewritePlayableHtml,
  splitInlineScripts,
  unzipArchive,
  zipDeflate,
  zipStore,
} from './gamePackage';
import { PLAYABLE_NETWORKS, playableNetwork } from './playableNetworks';

function readZipEntries(zip: Uint8Array): Map<string, { method: number; text: string; bytes: Uint8Array }> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const decoder = new TextDecoder('utf-8');
  const out = new Map<string, { method: number; text: string; bytes: Uint8Array }>();
  let offset = 0;
  while (offset + 30 <= zip.byteLength && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(zip.subarray(offset + 30, offset + 30 + nameLen));
    const raw = zip.subarray(offset + 30 + nameLen + extraLen, offset + 30 + nameLen + extraLen + compSize);
    const bytes = method === 8 ? new Uint8Array(inflateRawSync(raw)) : new Uint8Array(raw);
    out.set(name, { method, text: decoder.decode(bytes), bytes });
    offset += 30 + nameLen + extraLen + compSize;
  }
  return out;
}

const GAME = '<!DOCTYPE html><html><head><title>t</title></head><body><button onclick="openStore(1)">x</button><script>function openStore(s){window.mraid&&mraid.open("a")}</script></body></html>';
const loaded = { html: GAME, inlined: 2, missing: [] };

function moduleFixture(absent?: string) {
  const files: Record<string, string> = {
    'index.html': '<html><head></head><body><script type="module" src="./client.js?v=1"></script></body></html>',
    'client.js?v=1': `import { value } from './logic.js'; import './art.js'; import './logic.js';
      window.moduleResult = value; window.lazyResult = import('./nested/lazy.js').then(m => m.lazy);
      window.open('https://store.example');`,
    'logic.js': `export { value } from './nested/value.js'; export * from './nested/extra.js';`,
    'art.js': `import './nested/value.js'; window.moduleAsset = 'assets/x.png';`,
    'nested/value.js': `import '../logic.js'; export const value = 42;`,
    'nested/extra.js': 'export const extra = 1;',
    'nested/lazy.js': `export { value as lazy } from '../nested/value.js';`,
    'assets/x.png': 'fake image',
  };
  const reads: string[] = [];
  const fetcher: typeof fetch = async input => {
    const path = String(input).split('/play/')[1];
    if (!path) return new Response('', { status: 404 });
    reads.push(path);
    if (path === absent) throw new TypeError('File unavailable');
    return path in files ? new Response(files[path], { headers: { 'content-type': path.endsWith('.png') ? 'image/png' : 'text/javascript' } }) : new Response('', { status: 404 });
  };
  return { files, reads, fetcher };
}

function embeddedModules(html: string): Record<string, string> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const imports = JSON.parse(doc.querySelector('script[data-game-package-modules]')!.textContent!).imports as Record<string, string>;
  return Object.fromEntries(Object.entries(imports).map(([id, url]) => [id, new TextDecoder().decode(Uint8Array.from(atob(url.split(',')[1].split('#')[0]), char => char.charCodeAt(0)))]));
}

describe('gamePackage', () => {
  it('embeds the complete module graph, cycles, re-exports, literal dynamic imports and assets once', async () => {
    const fixture = moduleFixture();
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    const modules = Object.values(embeddedModules(result.html));
    expect(modules).toHaveLength(6);
    expect(modules.join('\n')).toContain('export const value = 42');
    expect(modules.join('\n')).toContain('data:image/png;base64,');
    expect(modules.join('\n')).not.toMatch(/["']\.{1,2}\/[^"']*\.js/);
    expect(result.html).not.toMatch(/src=["'][^"']*\.js/);
    expect(fixture.reads.filter(path => path === 'nested/value.js')).toHaveLength(1);
    expect(fixture.reads.filter(path => path === 'logic.js')).toHaveLength(1);
    expect(result.inlined).toBe(7);
  });

  it('paths written in module comments are not files to read', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `// resource '../textures/texture.png' loads from a CDN
      /* see 'docs/example.png' */ window.icon = 'assets/x.png';`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(fixture.reads).not.toContain('textures/texture.png');
    expect(Object.values(embeddedModules(result.html)).join('\n')).toContain('data:image/png;base64,');
  });

  it('asset strings in a nested module load against the page, as the browser does', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import './nested/main.js';`;
    fixture.files['nested/main.js'] = `window.icon = 'assets/x.png';`;
    fixture.files['nested/assets/x.png'] = 'wrong image';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(fixture.reads).toContain('assets/x.png');
    expect(fixture.reads).not.toContain('nested/assets/x.png');
    expect(result.missing).toEqual([]);
  });

  it('an async openStore in a module stays async after the CTA rewrite', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `export async function openStore() { await Promise.resolve(); window.open('https://store.example'); }`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    const rewrite = rewritePlayableHtml({ html: result.html, network: playableNetwork('applovin')!, ios: 'https://apps.apple.com/app/id1', buttonText: 'Download' });
    const source = Object.values(embeddedModules(rewrite.html)).find(text => text.includes('function openStore'))!;
    expect(source).toContain('export async function openStore() {return window.__omCta();}');
    expect(() => parse(source, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
  });

  it('keeps JSON modules as JSON and does not fail on them', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import config from './config.json' with { type: 'json' }; window.speed = config.speed;`;
    fixture.files['config.json'] = '{"speed":3}';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const imports = JSON.parse(doc.querySelector('script[type="importmap"]')!.textContent!).imports as Record<string, string>;
    const json = Object.values(imports).filter(uri => uri.startsWith('data:application/json;base64,'));
    expect(json).toHaveLength(1);
    expect(Object.values(embeddedModules(result.html))).toContain('{"speed":3}');
  });

  it('a module that exports openStore keeps the export and routes it to the network CTA', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import { openStore } from './store.js'; window.tap = () => openStore();`;
    fixture.files['store.js'] = `export function openStore() { window.open('https://store.example'); }`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    const rewrite = rewritePlayableHtml({ html: result.html, network: playableNetwork('applovin')!, ios: 'https://apps.apple.com/app/id1', buttonText: 'Download' });
    const store = Object.values(embeddedModules(rewrite.html)).find(source => source.includes('function openStore'))!;
    expect(store).toContain('export function openStore() {return window.__omCta();}');
    expect(() => parse(store, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
    expect(store).not.toContain('window.open(');
  });

  it('handles inline entries, URL normalization, queries and identical modules without matching import-like text', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head><script type="module">import './nested/../logic.js'; import './duplicate.js?v=1'; import './duplicate.js?v=2';</script></head>
      <body><script type="module" src="./logic.js"></script><script src="classic.js"></script></body></html>`;
    fixture.files['duplicate.js?v=1'] = fixture.files['duplicate.js?v=2'] = `window.executions = (window.executions || 0) + 1;
      const text = "import './not-a-module.js'"; const template = \`export * from './also-not-a-module.js'\`;
      // import './comment.js';
      /* export { x } from './comment-export.js'; */
      window.unicode = '游戏';`;
    fixture.files['classic.js'] = 'window.classic = true;';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    const doc = new DOMParser().parseFromString(result.html, 'text/html');
    const imports = JSON.parse(doc.querySelector('script[type="importmap"]')!.textContent!).imports;
    expect(new Set(Object.values(imports)).size).toBe(Object.keys(imports).length);
    expect(Object.values(embeddedModules(result.html)).join('\n')).toContain("window.unicode = '游戏'");
    expect(fixture.reads.filter(path => path === 'logic.js')).toHaveLength(1);
    expect(fixture.reads).toContain('duplicate.js?v=1');
    expect(fixture.reads).toContain('duplicate.js?v=2');
    expect(doc.head.firstElementChild?.getAttribute('type')).toBe('importmap');
    expect(result.html).toContain('window.classic = true;');
  });

  it('reports HTTP errors and lists every missing module in playable Local files checks', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import './a.js'; import './b.js'; import './c.js'; import './d.js'; import './a.js';`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing.sort()).toEqual(['a.js', 'b.js', 'c.js', 'd.js']);
    expect(fixture.reads.filter(path => path === 'a.js')).toHaveLength(1);
    for (const pkg of [buildPlayable(result, { networkName: 'meta', slug: 'g', buttonText: 'Download' }), await buildPlayablePackage('modules', { networkName: 'google', slug: 'g', buttonText: 'Download' }, fixture.fetcher)]) {
      const check = pkg.checks.find(check => check.label === 'Local files')!;
      expect(check).toMatchObject({ tone: 'fail', vars: { count: 4 } });
      expect(String(check.vars!.files).split(', ').sort()).toEqual(['a.js', 'b.js', 'c.js', 'd.js']);
    }
  });

  it('inlines resources named in nested modules (page-relative, as the browser loads them) before encoding', async () => {
    const fixture = moduleFixture();
    fixture.files['nested/extra.js'] = `export const image = 'assets/x.png';`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(Object.values(embeddedModules(result.html)).join('\n')).toContain('export const image = \'data:image/png;base64,');
    expect(fixture.reads.filter(path => path === 'assets/x.png')).toHaveLength(1);
  });

  it('reports failed module reads in missing and fails Local files for every playable network', async () => {
    const result = await loadGameHtml('modules', moduleFixture('nested/value.js').fetcher);
    expect(result.missing).toEqual(['nested/value.js']);
    const packages = PLAYABLE_NETWORKS.map(network => buildPlayable(result, { networkName: network.id, slug: 'g', buttonText: 'Download' }));
    for (const pkg of packages) expect(pkg.checks).toContainEqual(expect.objectContaining({ label: 'Local files', tone: 'fail', vars: { count: 1, files: 'nested/value.js' } }));
  });

  it.each(PLAYABLE_NETWORKS.map(network => network.id))('preserves the complete graph and rewrites module CTAs in both %s builders', async networkName => {
    const fixture = moduleFixture();
    const result = await loadGameHtml('modules', fixture.fetcher);
    const input = { networkName, slug: 'g', buttonText: 'Download' };
    for (const pkg of [buildPlayable(result, input), await buildPlayablePackage('modules', input, fixture.fetcher)]) {
      const html = pkg.fileName.endsWith('.zip')
        ? readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer())).get('index.html')!.text
        : await pkg.blob.text();
      const modules = embeddedModules(html);
      expect(Object.keys(modules)).toHaveLength(6);
      expect(Object.values(modules).join('\n')).toContain('window.__omCta(');
      expect(Object.values(modules).join('\n')).not.toContain('window.open(');
      for (const source of Object.values(modules)) {
        const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
        expect(ast).toBeDefined();
        for (const match of source.matchAll(/@openmotion\/game-package\/\d+/g)) expect(modules).toHaveProperty(match[0]);
      }
      expect(pkg.bytes).toBe(pkg.blob.size);
    }
  });

  it('preserves JSON modules through playable CTA rewrites', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import config from './config.json' with { type: 'json' }; window.open(config.store);`;
    fixture.files['config.json'] = '{"store":"https://store.example","note":"window.open("}';
    const pkg = await buildPlayablePackage('modules', { networkName: 'meta', slug: 'g', buttonText: 'Download' }, fixture.fetcher);
    const modules = Object.values(embeddedModules(await pkg.blob.text()));
    expect(modules).toContain(fixture.files['config.json']);
    expect(modules.join('\n')).toContain('window.__omCta(config.store)');
  });

  it('keeps import.meta.url a valid base after modules become data URLs', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = `import './nested/value.js'; window.__base = new URL('.', import.meta.url).href;`;
    fixture.files['nested/value.js'] = `export const at = import.meta.url;`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    const modules = Object.values(embeddedModules(result.html)).join('\n');
    expect(modules).not.toContain('import.meta.url');
    expect(modules).toContain('new URL("client.js?v=1", document.baseURI).href');
    expect(modules).toContain('new URL("nested/value.js", document.baseURI).href');
  });

  it('resolves relative imports through the game import map before reading files', async () => {
    const fixture = moduleFixture();
    const mapped = 'data:text/javascript,export const value = 42;';
    fixture.files['index.html'] = `<html><head><script type="importmap">${JSON.stringify({ imports: { './lib.js': mapped, './alias/': './nested/' } })}</script></head><body><script type="module" src="./client.js?v=1"></script></body></html>`;
    fixture.files['client.js?v=1'] = `import { value } from './lib.js'; import { value as other } from './alias/value.js'; window.__v = value + other;`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    const modules = Object.values(embeddedModules(result.html)).join('\n');
    expect(result.missing).toEqual([]);
    expect(fixture.reads).not.toContain('lib.js');
    expect(fixture.reads).toContain('nested/value.js');
    expect(modules).toContain(JSON.stringify(mapped));
  });

  it('resolves scoped bare names and files named next to a nested module', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head><script type="importmap">${JSON.stringify({ scopes: { './nested/': { logic: './nested/extra.js' } } })}</script></head><body><script type="module" src="./nested/client.js"></script></body></html>`;
    fixture.files['nested/client.js'] = `import 'logic'; window.__icon = new URL('./icon.png', import.meta.url).href;`;
    fixture.files['nested/extra.js'] = `export const extra = 1;`;
    fixture.files['icon.png'] = 'root';
    fixture.files['nested/icon.png'] = 'nested';
    const result = await loadGameHtml('modules', fixture.fetcher);
    const modules = Object.values(embeddedModules(result.html));
    expect(result.missing).toEqual([]);
    expect(modules).toContain(fixture.files['nested/extra.js']);
    expect(modules.join('\n')).not.toContain(`'logic'`);
    expect(fixture.reads).toContain('nested/icon.png');
    expect(fixture.reads).not.toContain('icon.png');
  });

  it('bundles mapped # names, matches scope keys without ./ and leaves directory URLs alone', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head><script type="importmap">${JSON.stringify({ imports: { '#logic': './logic.js' }, scopes: { 'nested/': { extra: './nested/extra.js' } } })}</script></head><body><script type="module" src="./nested/client.js"></script></body></html>`;
    fixture.files['nested/client.js'] = `import '#logic'; import 'extra'; const dir = new URL('.', import.meta.url); const sprite = new URL('./sprite.svg#coin', import.meta.url);`;
    fixture.files['logic.js'] = `export const logic = 1;`;
    fixture.files['nested/extra.js'] = `export const extra = 1;`;
    fixture.files['nested/sprite.svg'] = '<svg/>';
    const result = await loadGameHtml('modules', fixture.fetcher);
    const modules = Object.values(embeddedModules(result.html));
    expect(result.missing).toEqual([]);
    expect(modules).toContain(fixture.files['logic.js']);
    expect(modules).toContain(fixture.files['nested/extra.js']);
    const client = modules.find(source => source.includes('sprite'))!;
    expect(client).toContain('new URL(".", new URL("nested/client.js", document.baseURI).href)');
    expect(client).toMatch(/new URL\("data:[^"]+#coin"\)/);
  });

  it('keeps an unparseable module without rejecting the export', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = 'const unsupported = ;';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(Object.values(embeddedModules(result.html))).toEqual([fixture.files['client.js?v=1']]);
    expect(() => buildPlayable(result, { networkName: 'meta', slug: 'g', buttonText: 'Download' })).not.toThrow();
  });

  it('ignores asset paths in inline module comments and embeds template strings with queries', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head></head><body><script type="module">
      // '../missing.png'
      /* 'docs/missing.svg' */
      window.icon = \`./assets/x.png?v=1\`;
    </script></body></html>`;
    fixture.files['assets/x.png?v=1'] = 'queried image';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(fixture.reads).toEqual(['index.html', 'assets/x.png?v=1']);
    expect(result.html).toContain('base64,cXVlcmllZCBpbWFnZQ==');
  });

  it.each(['export function', 'export async function', 'export default function', 'export default async function'])('preserves inline %s openStore syntax and routes it to the CTA', async declaration => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head></head><body><script type="module">${declaration} openStore() { window.open('https://store.example'); }</script></body></html>`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    const rewrite = rewritePlayableHtml({ html: result.html, network: playableNetwork('meta')!, buttonText: 'Download' });
    const doc = new DOMParser().parseFromString(rewrite.html, 'text/html');
    const source = doc.querySelector('script[type="module"]')!.textContent!;
    expect(source).toBe(`${declaration} openStore() {return window.__omCta();}`);
    expect(() => parse(source, { ecmaVersion: 'latest', sourceType: 'module' })).not.toThrow();
    expect(rewrite.injectedButton).toBe(false);
  });

  it('preserves classic inline-handler CTA rewrites', () => {
    const rewrite = rewritePlayableHtml({ html: '<html><body><button onclick="window.open(\'https://store.example\')">Go</button></body></html>', network: playableNetwork('meta')!, buttonText: 'Download' });
    expect(rewrite.html).toContain('onclick="window.__omCta(');
    expect(rewrite.injectedButton).toBe(false);
  });

  it('keeps Mintegral and Moloco checks aware of embedded JavaScript', async () => {
    const fixture = moduleFixture();
    fixture.files['client.js?v=1'] = 'gameReady(); gameEnd(); gameRetry(); new XMLHttpRequest();';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(buildPlayable(result, { networkName: 'mintegral', slug: 'g', buttonText: 'Download' }).checks)
      .toContainEqual(expect.objectContaining({ label: 'Mintegral hooks', tone: 'ok' }));
    expect(buildPlayable(result, { networkName: 'moloco', slug: 'g', buttonText: 'Download' }).checks)
      .toContainEqual(expect.objectContaining({ label: 'XMLHttpRequest', tone: 'fail' }));
  });

  it('reuses chunked module and resource reads while keeping the current chunk map behavior', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head></head><body><script>var MAP={"./client.js":["client.js.part0","client.js.part1"],"assets/x.png":["x.png.part0","x.png.part1"]};</script><script type="module" src="./client.js"></script></body></html>`;
    fixture.files['client.js.part0'] = `import './logic.js'; window.icon = `;
    fixture.files['client.js.part1'] = `'assets/x.png';`;
    fixture.files['assets/x.png.part0'] = 'chunked ';
    fixture.files['assets/x.png.part1'] = 'image';
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(result.html).toContain('var MAP=');
    expect(Object.values(embeddedModules(result.html)).join('\n')).toContain('base64,Y2h1bmtlZCBpbWFnZQ==');
    expect(fixture.reads.filter(path => path === 'assets/x.png.part0')).toHaveLength(1);
    expect(fixture.reads).not.toContain('client.js');
  });

  it.each(['itch', 'douyin', 'xiaohongshu'] as const)('preserves the %s directory ZIP path and original module imports', async target => {
    const fixture = moduleFixture();
    fixture.files['client.js'] = fixture.files['client.js?v=1'];
    delete fixture.files['client.js?v=1'];
    const fetcher: typeof fetch = async (input, init) => String(input).endsWith('/files')
      ? new Response(JSON.stringify({ files: Object.keys(fixture.files).map(path => ({ path })) }))
      : fixture.fetcher(input, init);
    const pkg = await buildPlatformPackage('modules', target, 'g', fetcher);
    const entries = readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer()));
    expect(entries.get('index.html')!.text).toContain('type="module" src="./client.js?v=1"');
    expect(entries.get('index.html')!.text).not.toContain('data-game-package-modules');
    expect(entries.get('client.js')!.text).toBe(fixture.files['client.js']);
    expect(entries.get('logic.js')!.text).toBe(fixture.files['logic.js']);
    expect([...entries.keys()].some(name => /^module-\d+/.test(name))).toBe(false);
  });

  it('keeps resource inlining in classic scripts, styles and JSON script data', async () => {
    const fixture = moduleFixture();
    fixture.files['index.html'] = `<html><head><style>canvas { background: url(assets/x.png); }</style></head><body>
      <script>window.icon = 'assets/x.png';</script>
      <script type="application/json">{"icon":"assets/x.png"}</script>
    </body></html>`;
    const result = await loadGameHtml('modules', fixture.fetcher);
    expect(result.missing).toEqual([]);
    expect(result.inlined).toBe(1);
    expect(result.html.match(/data:image\/png;base64,/g)).toHaveLength(3);
    expect(fixture.reads.filter(path => path === 'assets/x.png')).toHaveLength(1);
  });

  it('writes a valid stored zip', () => {
    const zip = zipStore([{ name: 'index.html', data: 'hello' }, { name: 'config.json', data: '{}' }]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 12, true)).toBe(2);
    // CRC-32 of "hello"
    expect(view.getUint32(14, true)).toBe(0x3610a686);
  });

  it('routes the store button to each network CTA', () => {
    for (const network of PLAYABLE_NETWORKS) {
      const { html, rewrites, injectedButton } = rewritePlayableHtml({ html: GAME, network, ios: 'https://apps.apple.com/app/id1', buttonText: 'Download' });
      expect(rewrites).toBe(1);
      expect(injectedButton).toBe(false);
      expect(html).toContain(network.ctaCode);
      expect(html).not.toContain('function openStore(');
      const hasMraid = html.includes('<script src="mraid.js"></script>');
      expect(hasMraid).toBe(['mraid', 'applovin', 'liftoff'].includes(network.id));
    }
  });

  it('adds a store button when the game has none', () => {
    const { html, injectedButton } = rewritePlayableHtml({ html: '<html><head></head><body></body></html>', network: playableNetwork('meta')!, buttonText: 'Download' });
    expect(injectedButton).toBe(true);
    expect(html).toContain('id="om-cta"');
  });

  it('measures the real file and flags a package over the limit', () => {
    const big = { ...loaded, html: GAME.replace('<title>t</title>', `<title>${'x'.repeat(2.2 * 1024 * 1024)}</title>`) };
    const meta = buildPlayable(big, { networkName: 'Meta (≤2 MB)', slug: 'g', ios: 'https://a', android: 'https://b', buttonText: 'Download' });
    expect(meta.checks[0]).toMatchObject({ label: 'Package size', tone: 'fail' });
    expect(meta.bytes).toBe(meta.blob.size);
    const tiktok = buildPlayable(loaded, { networkName: 'TikTok / Pangle', slug: 'g', ios: 'https://a', buttonText: 'Download' });
    expect(tiktok.fileName).toBe('g-tiktok.zip');
    expect(tiktok.checks.find(check => check.label === 'config.json')?.tone).toBe('ok');
  });

  it('moves inline scripts into files for Xiaohongshu and counts inline handlers', () => {
    const split = splitInlineScripts(GAME);
    expect(split.scripts).toHaveLength(1);
    expect(split.html).toContain('src="script-1.js"');
    expect(split.inlineHandlers).toBe(1);
    const zip = buildPlatformZip(loaded, 'douyin', 'g');
    expect(zip.limitBytes).toBe(8 * 1024 * 1024);
    expect(zip.checks[0]).toMatchObject({ label: 'Package size', tone: 'ok' });
  });

  it.each(['xiaohongshu', 'douyin'] as const)('flags actual %s archives exceeding 8 MB', target => {
    const normal = buildPlatformZip(loaded, target, 'g');
    expect(normal.limitBytes).toBe(8 * 1024 * 1024);
    // Multi-byte text and ZIP entry headers count towards the downloaded size.
    const oversized = buildPlatformZip({ ...loaded, html: `<html><body>${'月'.repeat(3 * 1024 * 1024)}</body></html>` }, target, 'g');
    expect(oversized.bytes).toBe(oversized.blob.size);
    expect(oversized.bytes).toBeGreaterThan(8 * 1024 * 1024);
    expect(oversized.checks[0]).toMatchObject({ label: 'Package size', tone: 'fail' });
  });

  it('inlines the actual local game scripts, styles and images and reports missing files', async () => {
    const source = '<html><head><link rel="stylesheet" href="style.css"></head><body><img src="assets/icon.svg"><script src="client.js"></script><audio src="missing.mp3"></audio></body></html>';
    const files: Record<string, [string, string]> = {
      'index.html': [source, 'text/html'],
      'style.css': ['canvas { display: block; }', 'text/css'],
      'client.js': ['window.gameLoaded = true;', 'text/javascript'],
      'assets/icon.svg': ['<svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml'],
    };
    const result = await loadGameHtml('game-id', async input => {
      const file = String(input).split('/play/')[1];
      const value = files[file];
      return value ? new Response(value[0], { headers: { 'content-type': value[1] } }) : new Response('', { status: 404 });
    });
    expect(result.inlined).toBe(3);
    expect(result.missing).toEqual(['missing.mp3']);
    expect(result.html).toContain('<style>canvas { display: block; }</style>');
    expect(result.html).toContain('window.gameLoaded = true;');
    expect(result.html).toContain('data:image/svg+xml;base64,');
    expect(result.html).not.toContain('src="client.js"');
    expect(buildPlatformZip(result, 'itch', 'g').checks).toContainEqual(expect.objectContaining({ label: 'Local files', tone: 'fail' }));
  });

  it('compresses compressible assets with Deflate (method 8) and keeps already-compressed binaries stored', async () => {
    const repetitive = JSON.stringify({ level: Array.from({ length: 400 }, (_, i) => ({ id: i, kind: 'tile' })) });
    const fakePng = new Uint8Array(300).fill(0x89);
    const zip = await zipDeflate([
      { name: 'assets/level.json', data: repetitive },
      { name: 'assets/icon.png', data: fakePng },
    ]);
    const entries = readZipEntries(zip);
    expect(entries.get('assets/level.json')?.method).toBe(8);
    expect(entries.get('assets/level.json')?.text).toBe(repetitive);
    expect(entries.get('assets/icon.png')?.method).toBe(0);
    expect(entries.get('assets/icon.png')?.bytes).toEqual(fakePng);
    expect(zip.byteLength).toBeLessThan(repetitive.length);
  });

  it('reassembles split .part0/.part1 files and clears the chunk shim map in index.html', () => {
    const enc = new TextEncoder();
    const map = new Map<string, Uint8Array>([
      ['index.html', enc.encode('<script>var MAP={"assets/big.json":["big.json.part0","big.json.part1"]};</script>')],
      ['assets/big.json.part1', enc.encode(',"ok":true}')],
      ['assets/big.json.part0', enc.encode('{"part":1')],
    ]);
    const count = reassemblePartFiles(map);
    expect(count).toBe(1);
    expect(map.has('assets/big.json.part0')).toBe(false);
    expect(map.has('assets/big.json.part1')).toBe(false);
    expect(new TextDecoder().decode(map.get('assets/big.json'))).toBe('{"part":1,"ok":true}');
    expect(new TextDecoder().decode(map.get('index.html'))).toContain('var MAP={};');
  });

  it('packages multi-file game directories with chunk reassembly and non-colliding Xiaohongshu scripts', async () => {
    const indexHtml = '<!DOCTYPE html><html><head><title>3D</title></head><body><script>var MAP={"assets/internal/0f.json":["0f.json.part0","0f.json.part1"]};window.boot=1;</script><script src="script-1.js"></script></body></html>';
    const disk: Record<string, string> = {
      'index.html': indexHtml,
      'script-1.js': 'console.log("existing");',
      'assets/internal/0f.json.part0': '{"mesh":[',
      'assets/internal/0f.json.part1': '1,2,3]}',
      'game.json': '{"meta":true}',
      'publish/ignore.txt': 'ignored',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) {
        return new Response(JSON.stringify({
          files: Object.keys(disk).map(path => ({ path, bytes: disk[path].length })),
        }), { headers: { 'content-type': 'application/json' } });
      }
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk
        ? new Response(disk[rel], { headers: { 'content-type': 'application/octet-stream' } })
        : new Response('', { status: 404 });
    };

    const dir = await loadGameDirectory('game-3d', fetchMock);
    expect(dir).not.toBeNull();
    expect(dir!.missing).toEqual([]);
    expect(dir!.files.has('game.json')).toBe(false);
    expect(dir!.files.has('publish/ignore.txt')).toBe(false);
    expect(dir!.files.has('assets/internal/0f.json')).toBe(true);

    const pkg = await buildPlatformPackage('game-3d', 'xiaohongshu', 'goose-3d', fetchMock);
    expect(pkg.fileName).toBe('goose-3d-xiaohongshu.zip');
    expect(pkg.checks.some(c => c.tone === 'fail')).toBe(false);
    const entries = readZipEntries(new Uint8Array(await pkg.blob.arrayBuffer()));
    // Existing script-1.js must remain intact; extracted inline script uses script-2.js.
    expect(entries.get('script-1.js')?.text).toBe('console.log("existing");');
    expect(entries.get('script-2.js')?.text).toContain('var MAP={};');
    expect(entries.get('index.html')?.text).toContain('src="script-2.js"');
    expect(entries.get('assets/internal/0f.json')?.text).toBe('{"mesh":[1,2,3]}');
  });

  it('unzips stored and deflated archives with UTF-8 names and rejects corrupt or traversal archives', async () => {
    const repetitive = JSON.stringify({ tiles: Array.from({ length: 120 }, (_, i) => ({ id: i, kind: 'wall' })) });
    const binary = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const deflated = await zipDeflate([
      { name: 'assets/', data: new Uint8Array() },
      { name: 'assets/角色/level.json', data: repetitive },
      { name: 'assets/icon.png', data: binary },
    ]);
    // Append a valid ZIP archive comment to exercise backwards EOCD scanning.
    const comment = new TextEncoder().encode('openmotion export');
    const withComment = new Uint8Array(deflated.byteLength + comment.byteLength);
    withComment.set(deflated, 0);
    withComment.set(comment, deflated.byteLength);
    new DataView(withComment.buffer).setUint16(deflated.byteLength - 2, comment.byteLength, true);

    const extracted = await unzipArchive(withComment);
    expect([...extracted.keys()].sort()).toEqual(['assets/icon.png', 'assets/角色/level.json']);
    expect(new TextDecoder().decode(extracted.get('assets/角色/level.json'))).toBe(repetitive);
    expect(extracted.get('assets/icon.png')).toEqual(binary);

    // Corrupt a payload byte to verify CRC-32 detection.
    const stored = zipStore([{ name: 'index.html', data: 'hello world' }]);
    const corrupted = stored.slice();
    corrupted[30 + 'index.html'.length] ^= 0xff;
    await expect(unzipArchive(corrupted)).rejects.toThrow(/CRC mismatch/i);

    // Reject path traversal entries.
    const traversal = zipStore([{ name: '../escape.txt', data: 'nope' }]);
    await expect(unzipArchive(traversal)).rejects.toThrow(/unsafe entry path/i);
    await expect(unzipArchive(new Uint8Array([1, 2, 3]))).rejects.toThrow(/truncated/i);
  });

  it('loads platform packages from /export with _shared-assets, strips injected offline helpers, and keeps game-owned helpers', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const exportArchive = zipStore([
      { name: 'index.html', data: '<!DOCTYPE html><html><head><title>AI Game</title></head><body><img src="./_shared-assets/a1-v1.png"><script src="./game.js"></script></body></html>' },
      { name: 'game.js', data: 'window.hero = "./_shared-assets/a1-v1.png";' },
      { name: '_shared-assets/a1-v1.png', data: pngBytes },
      { name: 'serve.mjs', data: '// custom game server helper' },
      { name: 'Start-Mac.command', data: '#!/bin/bash\nnode serve.mjs --open\n' },
      { name: 'Start-Windows.bat', data: '@echo off\r\nnode serve.mjs --open\r\n' },
      { name: 'PLAY-README.txt', data: 'Play this game locally\n======================\nBrowsers block ES modules\n' },
    ]);
    const requestedUrls: string[] = [];
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith('/export')) {
        return new Response(exportArchive, { status: 200, headers: { 'content-type': 'application/zip' } });
      }
      if (url.endsWith('/files')) {
        return new Response(JSON.stringify({
          files: [{ path: 'index.html' }, { path: 'game.js' }, { path: 'serve.mjs' }],
        }), { headers: { 'content-type': 'application/json' } });
      }
      throw new Error(`Unexpected raw file read: ${url}`);
    };

    const taptap = await buildPlatformPackage('g-ai', 'taptap', 'ai-hero', fetchMock, { orientation: 'landscape' });
    expect(taptap.checks.some(c => c.tone === 'fail')).toBe(false);
    const taptapEntries = readZipEntries(new Uint8Array(await taptap.blob.arrayBuffer()));
    expect([...taptapEntries.keys()].sort()).toEqual([
      'ai-hero/',
      'ai-hero/_shared-assets/a1-v1.png',
      'ai-hero/game.js',
      'ai-hero/index.html',
      'ai-hero/serve.mjs',
    ]);
    expect(taptapEntries.get('ai-hero/_shared-assets/a1-v1.png')?.bytes).toEqual(pngBytes);
    expect(taptapEntries.get('ai-hero/serve.mjs')?.text).toBe('// custom game server helper');
    expect(requestedUrls.some(url => url.includes('/play/'))).toBe(false);

    // Other platform targets (itch / douyin / xiaohongshu) also consume /export and keep _shared-assets/.
    const itch = await buildPlatformPackage('g-ai', 'itch', 'ai-hero', fetchMock);
    const itchEntries = readZipEntries(new Uint8Array(await itch.blob.arrayBuffer()));
    expect(itchEntries.get('_shared-assets/a1-v1.png')?.bytes).toEqual(pngBytes);
    expect(itchEntries.has('Start-Mac.command')).toBe(false);
    expect(itchEntries.has('PLAY-README.txt')).toBe(false);
  });

  it('strips generated offline helpers by signature when /files is unavailable or when a game-owned path was replaced by the generated helper', async () => {
    const generatedMac = '#!/bin/bash\ncd "$(dirname "$0")"\nnode serve.mjs --open\npython3 -m http.server 8765 --bind 127.0.0.1\n';
    const generatedReadme = 'Play this game locally\n======================\nBrowsers block ES modules\n- macOS: double-click Start-Mac.command\n';
    const exportArchive = zipStore([
      { name: 'index.html', data: '<!DOCTYPE html><html><head><title>T</title></head><body></body></html>' },
      { name: 'serve.mjs', data: 'export const customGameLogic = true;' },
      { name: 'Start-Mac.command', data: generatedMac },
      { name: 'PLAY-README.txt', data: generatedReadme },
    ]);
    const fetchNoFiles: typeof fetch = async input => String(input).endsWith('/export')
      ? new Response(exportArchive, { status: 200, headers: { 'content-type': 'application/zip' } })
      : new Response('', { status: 404 });

    const dir = await loadGameExport('g-sig', fetchNoFiles);
    expect(dir).not.toBeNull();
    expect([...dir!.files.keys()].sort()).toEqual(['index.html', 'serve.mjs']);

    // Even when `/files` lists PLAY-README.txt (e.g. VFS packed the game's own copy and exportZip
    // injected OpenGame's generated one at root), the generated helper is still stripped while
    // the custom serve.mjs stays intact.
    const fetchWithOwned: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/export')) return new Response(exportArchive, { status: 200, headers: { 'content-type': 'application/zip' } });
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: [{ path: 'index.html' }, { path: 'serve.mjs' }, { path: 'PLAY-README.txt' }] }));
      return new Response('', { status: 404 });
    };
    const dirOwned = await loadGameExport('g-sig', fetchWithOwned);
    expect([...dirOwned!.files.keys()].sort()).toEqual(['index.html', 'serve.mjs']);
  });

  it('never falls back to raw /files when /export responds with 413, 500, or a real JSON 404 error', async () => {
    const seen: string[] = [];
    const fetch413: typeof fetch = async input => {
      const url = String(input);
      seen.push(url);
      if (url.endsWith('/export')) {
        return new Response(JSON.stringify({ error: 'Game export exceeds 64 MiB limit' }), {
          status: 413,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('should never be reached', { status: 200 });
    };
    await expect(buildPlatformPackage('g-big', 'taptap', 'big-game', fetch413)).rejects.toThrow(/64 MiB/i);
    expect(seen).toEqual(['/motion-api/games/g-big/export']);

    const seen500: string[] = [];
    const fetch500: typeof fetch = async input => {
      const url = String(input);
      seen500.push(url);
      if (url.endsWith('/export')) {
        return new Response(JSON.stringify({ error: 'Export bundler crashed' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('should never be reached', { status: 200 });
    };
    await expect(buildPlatformPackage('g-err', 'taptap', 'err-game', fetch500)).rejects.toThrow('Export bundler crashed');
    expect(seen500).toEqual(['/motion-api/games/g-err/export']);

    // Real 404 JSON errors (GAME_NOT_FOUND or server-side ENOENT) must throw instead of falling back.
    const seen404: string[] = [];
    const fetchMissingGame: typeof fetch = async input => {
      const url = String(input);
      seen404.push(url);
      if (url.endsWith('/export')) {
        return new Response(JSON.stringify({ error: 'Game not found', code: 'GAME_NOT_FOUND' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('should never be reached', { status: 200 });
    };
    await expect(buildPlatformPackage('g-gone', 'taptap', 'gone', fetchMissingGame)).rejects.toThrow('Game not found');
    expect(seen404).toEqual(['/motion-api/games/g-gone/export']);

    // Older servers returning `{ error: "Unknown game endpoint" }` still fall back cleanly.
    const fetchOldServer: typeof fetch = async input => String(input).endsWith('/export')
      ? new Response(JSON.stringify({ error: 'Unknown game endpoint' }), { status: 404, headers: { 'content-type': 'application/json' } })
      : new Response('', { status: 404 });
    await expect(loadGameExport('g-old', fetchOldServer)).resolves.toBeNull();
  });

  it('preserves VFS chunk maps when /export contains _om_packs/vfs.js and scans packed text files for unresolved Studio URLs', async () => {
    const html = '<!DOCTYPE html><html><head><script src="./_om_packs/vfs.js"></script></head><body><script>var MAP={"assets/a.json":["a.json.part0"]};</script></body></html>';
    const packedJson = new TextEncoder().encode('{"bg":"/motion-api/assets/packed_missing/versions/v2/media"}');
    const gzPack = new Uint8Array(gzipSync(packedJson));
    const manifest = {
      packs: [['p0.ompack', gzPack.byteLength, 1, 0]],
      mimes: ['application/json'],
      dirs: ['assets'],
      entries: [[0, 'level.json', 0, 0, packedJson.byteLength, 0]],
    };
    const vfsJs = `(function(){\n"use strict";\nvar V=${JSON.stringify(manifest)};\nvar P=V.packs,M=V.mimes,D=V.dirs,E=V.entries;\n})();`;
    const exportArchive = zipStore([
      { name: 'index.html', data: html },
      { name: '_om_packs/vfs.js', data: vfsJs },
      { name: '_om_packs/p0.ompack', data: gzPack },
      { name: 'extra.js.part0', data: 'console.log(1);' },
    ]);
    const fetchMock: typeof fetch = async input => String(input).endsWith('/export')
      ? new Response(exportArchive, { status: 200 })
      : new Response('', { status: 404 });

    const dir = await loadGameExport('g-vfs', fetchMock);
    expect(dir!.html).toContain('var MAP={"assets/a.json":["a.json.part0"]};');
    expect(dir!.files.has('_om_packs/vfs.js')).toBe(true);
    expect(dir!.files.has('extra.js.part0')).toBe(true);
    expect(dir!.missing).toEqual(['/motion-api/assets/packed_missing/versions/v2/media']);

    const pkg = await buildPlatformPackage('g-vfs', 'taptap', 'vfs-game', fetchMock, { orientation: 'landscape' });
    expect(pkg.checks.find(c => c.label === 'Local files')).toMatchObject({
      tone: 'fail',
      vars: { count: 1, files: '/motion-api/assets/packed_missing/versions/v2/media' },
    });
  });

  it('flags unresolved static and interpolated Studio URLs while ignoring JS comments and third-party HTTPS URLs', async () => {
    expect(findUnresolvedStudioUrls([
      { name: 'game.js', data: '// old: /motion-api/assets/a1/versions/v1/media\nconst ok = "./_shared-assets/a1-v1.png";' },
      // Classic sloppy-mode script with commented-out Studio URL and legitimate third-party HTTPS /api/ URLs.
      {
        name: 'legacy.js',
        data: `with (window) {
          /* /motion-api/assets/commented/versions/v1/media */
          var remote1 = "https://backend.example.com/api/games/chess/play/start";
          var remote2 = "https://cdn.example.com/api/assets/hero/versions/v1/media";
        }`,
      },
    ])).toEqual([]);

    expect(findUnresolvedStudioUrls([
      {
        name: 'game.js',
        data: [
          'const broken = "/motion-api/assets/a1/versions/v1/media";',
          'const dynAsset = `/motion-api/assets/${id}/versions/${ver}/media`;',
          'const dynQuery = `/motion-api/assets/a2/versions/v2/media?t=${Date.now()}`;',
          'const dynPlay = `/motion-api/games/${gameId}/play/assets/hero.png`;',
          'const ignoredComment = `ok-${/* /motion-api/assets/c1/versions/v1/media */ 1}`;',
        ].join('\n'),
      },
      { name: 'index.html', data: '<img src="/api/games/g1/play/assets/hero.png">' },
    ])).toEqual([
      '/motion-api/assets/a1/versions/v1/media',
      '/motion-api/assets/${id}/versions/${ver}/media',
      '/motion-api/assets/a2/versions/v2/media?t=${Date.now()}',
      '/motion-api/games/${gameId}/play/assets/hero.png',
      '/api/games/g1/play/assets/hero.png',
    ]);

    // Even if a legacy server lacks /export (404) and falls back to /files, raw Studio asset URLs fail preflight.
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><body><img src="/motion-api/assets/missing1/versions/v1/media"></body></html>',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: [{ path: 'index.html' }] }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk ? new Response(disk[rel]) : new Response('', { status: 404 });
    };
    const pkg = await buildPlatformPackage('g-raw', 'taptap', 'raw-game', fetchMock, { orientation: 'portrait' });
    const localFiles = pkg.checks.find(check => check.label === 'Local files');
    expect(localFiles).toMatchObject({
      tone: 'fail',
      vars: { count: 1, files: '/motion-api/assets/missing1/versions/v1/media' },
    });
  });
});
