import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { ensureNativeRuntime, nativeConfiguration, nativeRuntimeStatus, requireNativeRuntime, startNativePreparation } from '../scripts/npm-runtime.mjs';
import { download, runFile, sha256, writeJSON, withCacheLock } from '../scripts/runtime-assets.mjs';
import { nativeRouteCapability } from '../shared/native-runtime.ts';
import { transport } from './http.ts';
import { WorkspaceStore } from '../workspace.ts';

async function fixture(t: any) {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-native-'));
  const completed = path.join(directory, 'preparation-completed');
  const waitForPreparation = async () => {
    const deadline = Date.now() + 10_000;
    while (true) {
      try { await readFile(completed); return; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      assert(Date.now() < deadline, 'Detached native preparation did not finish');
      await delay(20);
    }
  };
  t.after(async () => {
    // Readiness can precede the detached worker's last status/lock writes.
    const launched = await readFile(path.join(directory, 'cache/fixture/preparation.log')).then(() => true, error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    if (launched) await waitForPreparation();
    await rm(directory, { recursive: true, force: true });
  });
  const keys = ['HYPERFRAMES_BROWSER_PATH', 'HYPERFRAMES_FFMPEG_PATH', 'HYPERFRAMES_FFPROBE_PATH', 'MOTION_BROWSER_PATH', 'FFMPEG_PATH', 'FFPROBE_PATH'];
  const previous = keys.map(key => process.env[key]); keys.forEach(key => delete process.env[key]);
  t.after(() => keys.forEach((key, i) => previous[i] === undefined ? delete process.env[key] : process.env[key] = previous[i]));
  const root = path.join(directory, 'app'); await mkdir(path.join(root, 'scripts'), { recursive: true });
  await cp(new URL('../scripts/npm-runtime.mjs', import.meta.url), path.join(root, 'scripts/npm-runtime-worker.mjs'));
  await cp(new URL('../scripts/runtime-assets.mjs', import.meta.url), path.join(root, 'scripts/runtime-assets.mjs'));
  await writeFile(path.join(root, 'scripts/npm-runtime.mjs'), `
    import { writeFile } from 'node:fs/promises';
    import { ensureNativeRuntime } from './npm-runtime-worker.mjs';
    try { await ensureNativeRuntime(process.argv[2], process.argv.slice(3)); }
    finally { await writeFile(${JSON.stringify(completed)}, 'done'); }
  `);
  const assets: Record<string, any> = {};
  for (const id of ['browser', 'ffmpeg', 'ffprobe']) {
    const source = path.join(directory, id); await mkdir(source);
    await writeFile(path.join(source, id), '#!/bin/sh\necho fixture-version\n', { mode: 0o755 });
    const archive = path.join(directory, id + '.tar.gz');
    await runFile('tar', ['-czf', archive, '-C', source, '.']);
    assets[id] = { url: pathToFileURL(archive).href, sha256: await sha256(archive), executable: id };
  }
  const configFile = path.join(root, '.npm-install.json');
  const config = { schemaVersion: 1, cacheDirectory: path.join(directory, 'cache'), allowLocalAssets: true,
    runtime: { targets: { fixture: { platform: process.platform, arch: process.arch, ...assets } } } };
  await writeJSON(configFile, config);
  return { directory, root, assets, config, configFile, waitForPreparation };
}

test('native preparation checks executable tools without rejecting macOS 15 by kernel version', { skip: process.platform === 'win32' }, async t => {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  t.after(() => Object.defineProperty(process, 'platform', descriptor));
  t.mock.method(os, 'release', () => '24.6.0');
  const { root } = await fixture(t);
  await ensureNativeRuntime(root);
  assert.equal((await nativeRuntimeStatus(root)).capabilities.export, true);
});

test('cold status is readable without downloading, and runtime guards do not create export jobs', { skip: process.platform === 'win32' }, async t => {
  const { directory, root, waitForPreparation } = await fixture(t);
  const initial = await nativeRuntimeStatus(root);
  assert(initial.components.every(item => item.stage === 'idle')); assert.equal(initial.capabilities.export, false);
  await assert.rejects(readFile(path.join(directory, 'cache/fixture/preparation.log')), { code: 'ENOENT' });
  const store = new WorkspaceStore(path.join(directory, 'data'));
  const request = transport(store, { nativeRoot: root, runtimeRoot: root, studio: { alive: () => true } as any });
  const status = await request('/motion-api/runtime'); assert.equal(status.status, 200);
  assert.equal((await status.json()).managed, true);
  assert.equal((await request('/motion-api/runtime', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 400);
  const response = await request(`/api/projects/${store.projectId}/render`, { method: 'POST' });
  assert.equal(response.status, 409); assert.equal((await response.json()).applied, false);
  assert.equal(await store.job(), null);
  // Wait for the worker started by the guard, not another concurrent preparer.
  await waitForPreparation();
  assert.equal((await nativeRuntimeStatus(root)).capabilities.export, true);
});

test('concurrent processes and app versions share one download per native asset', { skip: process.platform === 'win32', timeout: 20_000 }, async t => {
  const { directory, root, assets, config, configFile } = await fixture(t);
  const bytes: Record<string, string> = {};
  for (const [id, asset] of Object.entries(assets)) {
    bytes[`https://example.invalid/${id}.tar.gz`] = new URL(asset.url).pathname;
    config.runtime.targets.fixture[id].url = `https://example.invalid/${id}.tar.gz`;
  }
  await writeJSON(configFile, config);
  const secondRoot = path.join(directory, 'app-v2'); await mkdir(secondRoot); await cp(configFile, path.join(secondRoot, '.npm-install.json'));
  const counts = path.join(directory, 'fetches');
  const module = pathToFileURL(fileURLToPath(new URL('../scripts/npm-runtime.mjs', import.meta.url))).href;
  const script = `import { appendFile, readFile } from 'node:fs/promises';
    const bytes = ${JSON.stringify(bytes)};
    globalThis.fetch = async url => { await appendFile(${JSON.stringify(counts)}, url.href+'\\n'); await new Promise(r => setTimeout(r, 200)); return new Response(await readFile(bytes[url.href])); };
    const { ensureNativeRuntime } = await import(${JSON.stringify(module)});
    await Promise.all([ensureNativeRuntime(process.argv[1]), ensureNativeRuntime(process.argv[1])]);`;
  await Promise.all([root, secondRoot].map(app => runFile(process.execPath, ['--input-type=module', '-e', script, app])));
  assert.equal((await readFile(counts, 'utf8')).trim().split('\n').length, 3);
  await rm(counts); for (const id of Object.keys(assets)) await rm(path.join(directory, id + '.tar.gz'));
  await Promise.all([ensureNativeRuntime(root), ensureNativeRuntime(secondRoot)]);
  await assert.rejects(readFile(counts), { code: 'ENOENT' });
});

test('one failed component remains visible and retry reuses completed components', { skip: process.platform === 'win32' }, async t => {
  const { root, assets, waitForPreparation } = await fixture(t);
  const original = await readFile(new URL(assets.browser.url)); await writeFile(new URL(assets.browser.url), 'bad browser');
  await assert.rejects(ensureNativeRuntime(root), /SHA256 mismatch/);
  const failed = await nativeRuntimeStatus(root);
  assert.equal(failed.components.find(item => item.id === 'browser')?.stage, 'failed');
  assert.equal(failed.capabilities.media, true); assert.equal(failed.capabilities.capture, false);
  await requireNativeRuntime(root, 'media');
  const native = await nativeConfiguration(root);
  const ready = await readFile(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256, 'ready.json'), 'utf8');
  await rm(new URL(assets.ffmpeg.url)); await rm(new URL(assets.ffprobe.url));
  await writeFile(new URL(assets.browser.url), original);
  await startNativePreparation(root, true); await waitForPreparation();
  assert.equal((await nativeRuntimeStatus(root)).capabilities.export, true);
  assert.equal(await readFile(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256, 'ready.json'), 'utf8'), ready);
});

test('native downloads automatically retry timeouts and report measured progress', async t => {
  const { directory, assets } = await fixture(t);
  const bytes = await readFile(new URL(assets.browser.url));
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++attempts === 1) throw new DOMException('Fixture download timed out', 'TimeoutError');
    return new Response(bytes, { headers: { 'content-length': String(bytes.length) } });
  });
  const updates: any[] = [], filename = path.join(directory, 'retried.tar.gz');
  await download({ ...assets.browser, url: 'https://example.invalid/browser.tar.gz' }, filename, async state => { updates.push(state); });
  assert.equal(attempts, 2);
  assert.equal(await sha256(filename), assets.browser.sha256);
  assert(updates.some(state => state.stage === 'waiting' && state.attempt === 2));
  assert(updates.some(state => state.downloadStartedAt > 0 && state.receivedBytes === 0));
  assert(updates.some(state => state.receivedBytes === bytes.length && state.totalBytes === bytes.length));
});

test('the download timeout measures inactivity instead of total transfer duration', async t => {
  const { directory, assets } = await fixture(t);
  const bytes = await readFile(new URL(assets.browser.url));
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback: any, delay: number, ...args: any[]) => schedule(callback, delay === 300_000 ? 500 : delay, ...args));
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    attempts++;
    let offset = 0;
    return new Response(new ReadableStream({
      async pull(controller) {
        await new Promise(resolve => schedule(resolve, 100));
        const end = Math.min(bytes.length, offset + Math.ceil(bytes.length / 8));
        controller.enqueue(bytes.subarray(offset, end));
        offset = end;
        if (offset === bytes.length) controller.close();
      },
    }));
  });
  const filename = path.join(directory, 'slow.tar.gz');
  await download({ ...assets.browser, url: 'https://example.invalid/browser.tar.gz' }, filename);
  assert.equal(attempts, 1);
  assert.equal(await sha256(filename), assets.browser.sha256);
});

test('a stalled response body is aborted by the idle timer and retries stay bounded', async t => {
  const { directory, assets } = await fixture(t);
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback: any, delay: number, ...args: any[]) =>
    schedule(callback, delay === 300_000 ? 50 : 1, ...args));
  let attempts = 0, aborts = 0;
  t.mock.method(globalThis, 'fetch', async (_url: unknown, { signal }: { signal: AbortSignal }) => {
    attempts++;
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(50));
        signal.addEventListener('abort', () => { aborts++; controller.error(signal.reason); }, { once: true });
      },
    }), { headers: { 'content-length': '100' } });
  });
  const filename = path.join(directory, 'stalled.tar.gz');
  await assert.rejects(download({ ...assets.browser, url: 'https://example.invalid/browser.tar.gz' }, filename),
    error => error.name === 'TimeoutError' && /no progress/.test(error.message));
  assert.equal(attempts, 3);
  assert.equal(aborts, 3);
  await assert.rejects(readFile(filename + '.part'), { code: 'ENOENT' });
});

test('exhausted timeout retries remain actionable and successful components are reused', { skip: process.platform === 'win32' }, async t => {
  const { root, assets, config, configFile } = await fixture(t);
  const browserUrl = assets.browser.url;
  await ensureNativeRuntime(root, ['ffmpeg', 'ffprobe']);
  config.runtime.targets.fixture.browser.url = 'https://example.invalid/browser.tar.gz';
  await writeJSON(configFile, config);
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => { attempts++; throw new DOMException('Fixture download timed out', 'TimeoutError'); });
  await assert.rejects(ensureNativeRuntime(root), { name: 'TimeoutError' });
  assert.equal(attempts, 3);
  const status = await nativeRuntimeStatus(root);
  assert.equal(status.components.find(component => component.id === 'browser')?.errorCode, 'timeout');
  assert.equal(status.capabilities.media, true);
  await rm(new URL(assets.ffmpeg.url)); await rm(new URL(assets.ffprobe.url));
  config.runtime.targets.fixture.browser.url = browserUrl;
  await writeJSON(configFile, config);
  await ensureNativeRuntime(root);
  assert.equal((await nativeRuntimeStatus(root)).capabilities.export, true);
});

test('permanent download failures do not retry or leave partial archives', async t => {
  const { directory, assets } = await fixture(t);
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async () => { attempts++; return new Response('missing', { status: 404 }); });
  const filename = path.join(directory, 'missing.tar.gz');
  await assert.rejects(download({ ...assets.browser, url: 'https://example.invalid/browser.tar.gz' }, filename), /HTTP 404/);
  assert.equal(attempts, 1);
  await assert.rejects(readFile(filename + '.part'), { code: 'ENOENT' });
});

test('dead download ownership is recoverable while a live lock is never stolen', async t => {
  const { directory } = await fixture(t), lock = path.join(directory, 'test.lock');
  await writeJSON(lock, { pid: 2147483647, token: 'dead' });
  let firstDone = false, secondRan = false;
  let second: Promise<unknown>;
  await withCacheLock(lock, async () => {
    second = withCacheLock(lock, async () => { secondRan = true; assert(firstDone); });
    await new Promise(resolve => setTimeout(resolve, 180)); assert.equal(secondRan, false);
    firstDone = true;
  });
  await second!;
});

test('capability routing leaves editing, history and ordinary preview available', () => {
  assert.equal(nativeRouteCapability('POST', '/api/projects/a/render'), 'export');
  assert.equal(nativeRouteCapability('GET', '/api/projects/a/thumbnail/index.html'), 'capture');
  assert.equal(nativeRouteCapability('POST', '/api/projects/a/upload'), 'media');
  assert.equal(nativeRouteCapability('GET', '/api/projects/a/media/metadata'), 'media');
  for (const route of ['/api/projects/a/preview', '/api/projects/a/files/index.html', '/api/projects/a/renders', '/api/projects/a/history']) assert.equal(nativeRouteCapability('GET', route), undefined);
});


test('interrupted downloads retain truthful progress and recover only the incomplete component', { skip: process.platform === 'win32', timeout: 20_000 }, async t => {
  const { directory, root, assets, config, configFile } = await fixture(t);
  await ensureNativeRuntime(root, ['ffmpeg', 'ffprobe']);
  config.runtime.targets.fixture.browser.url = 'https://example.invalid/interrupted.tar.gz';
  await writeJSON(configFile, config);
  const module = pathToFileURL(fileURLToPath(new URL('../scripts/npm-runtime.mjs', import.meta.url))).href;
  const script = `const hold = setInterval(() => {}, 1000);
    globalThis.fetch = async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(50)); } }), { headers: { 'content-length': '100' } });
    const { ensureNativeRuntime } = await import(${JSON.stringify(module)});
    await ensureNativeRuntime(process.argv[1], ['browser']); clearInterval(hold);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, root], { stdio: 'ignore' });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); });
  let component;
  for (let i = 0; i < 100; i++) {
    component = (await nativeRuntimeStatus(root)).components.find(item => item.id === 'browser');
    if (component?.receivedBytes === 50) break;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.equal(component?.stage, 'downloading'); assert.equal(component.receivedBytes, 50); assert.equal(component.totalBytes, 100);
  const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
  assert.equal((await nativeRuntimeStatus(root)).components.find(item => item.id === 'browser')?.stage, 'idle');
  config.runtime.targets.fixture.browser.url = pathToFileURL(path.join(directory, 'browser.tar.gz')).href;
  await writeJSON(configFile, config);
  await rm(path.join(directory, 'ffmpeg.tar.gz')); await rm(path.join(directory, 'ffprobe.tar.gz'));
  await ensureNativeRuntime(root);
  assert.equal((await nativeRuntimeStatus(root)).capabilities.export, true);
});


test('an unreadable component state is reported without blocking basic service health', { skip: process.platform === 'win32' }, async t => {
  const { root, directory, assets } = await fixture(t);
  const native = await nativeConfiguration(root); await mkdir(native.cache, { recursive: true });
  await writeFile(path.join(native.cache, 'browser-' + assets.browser.sha256 + '.status.json'), '{broken');
  const store = new WorkspaceStore(path.join(directory, 'data'));
  const response = await transport(store, { runtimeRoot: root, nativeRoot: root })('/api/health');
  assert.equal(response.status, 200);
  const health = await response.json(); assert.equal(health.ready, true);
  assert.equal(health.nativeRuntime.components.find(item => item.id === 'browser').stage, 'failed');
  assert.equal(health.nativeRuntime.capabilities.export, false);
});

test('requireNativeRuntime supports bounded preparation wait, fails fast on failed components, and honors abort signal', { skip: process.platform === 'win32', timeout: 20_000 }, async t => {
  const { root, assets } = await fixture(t);
  const native = await nativeConfiguration(root);
  await mkdir(native.cache, { recursive: true });

  // 1. Fail fast when a required media component is already in `failed` stage (do not burn waitMs).
  await writeJSON(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.status.json'), {
    pid: 2147483647,
    stage: 'failed',
    errorCode: 'download',
    error: 'simulated download error',
  });
  const failStart = Date.now();
  await assert.rejects(
    requireNativeRuntime(root, 'media', { waitMs: 5000, pollMs: 50 }),
    (error: any) => error?.code === 'NATIVE_RUNTIME_NOT_READY',
  );
  assert(Date.now() - failStart < 1500, 'Expected requireNativeRuntime to fail fast when component is already failed');

  // 2. Abort signal rejects cleanly with AbortError while a live lock holds the component in `downloading`.
  await writeJSON(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.lock'), { pid: process.pid, token: 'live' });
  await writeJSON(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.status.json'), { pid: process.pid, stage: 'downloading' });
  await writeJSON(path.join(native.cache, 'ffprobe-' + assets.ffprobe.sha256 + '.lock'), { pid: process.pid, token: 'live' });
  await writeJSON(path.join(native.cache, 'ffprobe-' + assets.ffprobe.sha256 + '.status.json'), { pid: process.pid, stage: 'downloading' });
  const abortController = new AbortController();
  setTimeout(() => abortController.abort(new Error('Worker stopped: gateway closed')), 80).unref?.();
  await assert.rejects(
    requireNativeRuntime(root, 'media', { waitMs: 5000, pollMs: 50, signal: abortController.signal }),
    /Worker stopped: gateway closed/,
  );

  // 3. Wait succeeds once the actively preparing media components become ready within waitMs.
  const waiting = requireNativeRuntime(root, 'media', { waitMs: 5000, pollMs: 50 });
  await new Promise(resolve => setTimeout(resolve, 120));
  await rm(path.join(native.cache, 'ffmpeg-' + assets.ffmpeg.sha256 + '.lock'), { force: true });
  await rm(path.join(native.cache, 'ffprobe-' + assets.ffprobe.sha256 + '.lock'), { force: true });
  await ensureNativeRuntime(root, ['ffmpeg', 'ffprobe']);
  await waiting;
  assert.equal((await nativeRuntimeStatus(root)).capabilities.media, true);

  // 4. Aborting during a slow override probe rejects with AbortError instead of resolving ready,
  //    and media checks never execute a slow/broken HYPERFRAMES_BROWSER_PATH override.
  const slowProbe = path.join(native.cache, 'slow-ffmpeg.sh');
  await writeFile(slowProbe, '#!/bin/sh\nsleep 0.25\nexit 0\n');
  await chmod(slowProbe, 0o755);
  const origFfmpeg = process.env.HYPERFRAMES_FFMPEG_PATH;
  const origBrowser = process.env.HYPERFRAMES_BROWSER_PATH;
  process.env.HYPERFRAMES_FFMPEG_PATH = slowProbe;
  process.env.HYPERFRAMES_BROWSER_PATH = path.join(native.cache, 'nonexistent-browser');
  try {
    const probeAbort = new AbortController();
    setTimeout(() => probeAbort.abort(new Error('Worker stopped: aborted during probe')), 25).unref?.();
    await assert.rejects(
      requireNativeRuntime(root, 'media', { waitMs: 50, pollMs: 25, signal: probeAbort.signal }),
      /Worker stopped: aborted during probe/,
    );
    // A 50ms deadline must reject a 250ms in-flight probe instead of resolving ready after expiry.
    await assert.rejects(
      requireNativeRuntime(root, 'media', { waitMs: 50, pollMs: 25 }),
      (error: any) => error?.code === 'NATIVE_RUNTIME_NOT_READY',
    );
    // Without bounded wait (waitMs=0), media check completes cleanly despite nonexistent browser override.
    await requireNativeRuntime(root, 'media', { waitMs: 0 });
  } finally {
    if (origFfmpeg === undefined) delete process.env.HYPERFRAMES_FFMPEG_PATH; else process.env.HYPERFRAMES_FFMPEG_PATH = origFfmpeg;
    if (origBrowser === undefined) delete process.env.HYPERFRAMES_BROWSER_PATH; else process.env.HYPERFRAMES_BROWSER_PATH = origBrowser;
  }
});
