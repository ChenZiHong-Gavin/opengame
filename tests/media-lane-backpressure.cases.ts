import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture } from './fixtures.ts';
import { createTracker } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { extractUpstreamErrorCode, mediaGenerationError, trackingError } from '../tracking/tool-fields.ts';
import { classifyRejectionError } from '../gateway/media-telemetry.ts';
import { ModelGateway } from '../gateway/service.ts';
import { accountTerminalTaskMessage, OpenDesignAccount } from '../gateway/account.ts';
import { clearLocalAgentResolveCache, detectAgents, generateCodexImage } from '../gateway/agents.ts';
import { productionApi } from '../gateway/opendesign.ts';
import type { Fetcher } from '../gateway/network.ts';

function fakeTracker() {
  const events: any[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'mcp',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => {
      events.push(...batch);
      return 'accepted';
    },
  });
  return { tracking, events };
}

const png1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

// Distinct 1x1 red PNG so multi-image tests can tell `image.png` apart from `draft.png`.
const pngRed = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

// Valid 1-second silent WAV header + minimal PCM samples (>= 24 bytes, recognized by mediaType as audio/wav).
const wavSample = (() => {
  const dataBytes = 64;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(8000, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
})();

async function seedSignedInGatewayAccount(gateway: ModelGateway, fetcher: Fetcher, syncModels = true) {
  const account = new OpenDesignAccount(gateway.store.directory, {
    pollMs: 1,
    fetcher,
    download: fetcher,
    run: async args => {
      if (args[0] === 'model') return JSON.stringify({ source: 'remote', data: [{ id: 'gpt-text', enabled: true }] });
      throw new Error(`unexpected vela CLI call: ${args.join(' ')}`);
    },
  });
  await mkdir(account.root, { recursive: true, mode: 0o700 });
  await mkdir(account.home, { recursive: true, mode: 0o700 });
  await writeFile(path.join(account.root, 'session.json'), JSON.stringify({
    id: 'sess-lane',
    apiUrl: productionApi,
    controlKey: 'prod-control-key',
    controlKeyId: 'ck-lane',
  }), { mode: 0o600 });
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
    profiles: {
      prod: {
        apiUrl: productionApi,
        user: { id: 'user-lane', plan: 'pro' },
        controlKey: 'prod-control-key',
        controlKeyId: 'ck-lane',
        runtimeKey: 'rt-lane',
      },
    },
  }), { mode: 0o600 });
  gateway.account = account;
  if (syncModels) await account.models(true);
  return account;
}

const accountCatalogResponse = () => Response.json({
  models: [
    { model: 'seedream-5.0-flash', kind: 'image', enabled: true, capabilities: { edits: true, max_input_images: 4 } },
    { model: 'elevenlabs-sound-v3', kind: 'audio_sound_effects', enabled: true, capabilities: {} },
    { model: 'seedance-2.0-fast', kind: 'video', enabled: true, capabilities: {} },
  ],
});

function abortableResponse(signal: AbortSignal | null | undefined, resolvers: (() => void)[], makeResponse: () => Response): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new Error('aborted')); return; }
    const onAbort = () => reject(signal?.reason ?? new Error('aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });
    resolvers.push(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(makeResponse());
    });
  });
}

test('mixed image + audio burst schedules across modality lanes so audio is not head-of-line blocked', () => fixture(async store => {
  const imageResolvers: (() => void)[] = [];
  const audioResolvers: (() => void)[] = [];
  let holdWave1 = true;
  let taskSeq = 0;

  const fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      const id = `img_${++taskSeq}`;
      if (!holdWave1) return Response.json({ task_id: id, status: 'queued' }, { status: 202 });
      return abortableResponse(init.signal, imageResolvers, () => Response.json({ task_id: id, status: 'queued' }, { status: 202 }));
    }
    if (method === 'POST' && url.endsWith('/audio/sound-effects')) {
      const id = `aud_${++taskSeq}`;
      if (!holdWave1) return Response.json({ task_id: id, status: 'queued' }, { status: 202 });
      return abortableResponse(init.signal, audioResolvers, () => Response.json({ task_id: id, status: 'queued' }, { status: 202 }));
    }
    if (url.includes('/images/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.includes('/audio/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'elevenlabs-sound-v3',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'audio/wav', size_bytes: wavSample.length, url: 'https://cdn.example/out.wav' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    if (url.endsWith('/out.wav')) return new Response(wavSample, { status: 200, headers: { 'content-type': 'audio/wav', 'content-length': String(wavSample.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, {
    detect: async () => [],
    pollMs: 1,
    fetcher,
  });
  try {
    await seedSignedInGatewayAccount(gateway, fetcher);
    const imageJobs = [];
    for (let i = 0; i < 8; i++) {
      imageJobs.push(await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: `Rogue sprite ${i}`, library: {} }));
    }
    const audioJobs = [];
    for (let i = 0; i < 7; i++) {
      audioJobs.push(await gateway.submit({ modality: 'audio', model: 'account:elevenlabs-sound-v3', prompt: `Sword slash ${i}`, library: {} }));
    }

    await gateway.tick();
    const waitDeadline = Date.now() + 4000;
    while (imageResolvers.length + audioResolvers.length < 4 && Date.now() < waitDeadline) await delay(5);

    // Wave 1 must balance 2 images + 2 audio instead of letting the 8 images starve all audio cues.
    assert.equal(gateway.active.size, 4);
    assert.equal(imageResolvers.length, 2);
    assert.equal(audioResolvers.length, 2);

    // Release Wave 1 and auto-resolve subsequent waves so all 15 jobs drain cleanly.
    holdWave1 = false;
    while (imageResolvers.length) imageResolvers.shift()!();
    while (audioResolvers.length) audioResolvers.shift()!();
    const allJobs = [...imageJobs, ...audioJobs];
    for (let guard = 0; guard < 20; guard++) {
      await Promise.all([...gateway.active.values()].map(t => t.done));
      const states = await Promise.all(allJobs.map(j => gateway.getJob(j.id).then(r => r.state)));
      if (states.every(s => s === 'completed')) break;
      await gateway.tick();
    }
    for (const job of allJobs) {
      assert.equal((await gateway.getJob(job.id)).state, 'completed');
    }
  } finally {
    await gateway.close();
  }
}));

test('per-lane backpressure throttles overloaded image lane while audio runs freely, preserves reference snapshots, and rotates Idempotency-Key on retryable remote server_busy', () => fixture(async store => {
  const { tracking, events } = fakeTracker();
  const submittedHeaders: Array<{ endpoint: string; idempotencyKey: string | null; jobId: string | null }> = [];
  let imageSubmitAttempts = 0;
  let editSubmitAttempts = 0;
  let audioSubmitAttempts = 0;
  let inflightImages = 0;
  let peakImagesAfterThrottle = 0;
  let throttleTriggered = false;

  const fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const hdrs = new Headers(init.headers);
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/uploads')) {
      return Response.json({ asset_id: 'up_ref_1', upload_url: 'https://storage.example/put-ref' }, { status: 201 });
    }
    if (method === 'PUT' && url === 'https://storage.example/put-ref') {
      return new Response(null, { status: 200 });
    }
    if (method === 'POST' && url.endsWith('/uploads/up_ref_1/commit')) {
      return Response.json({ asset_id: 'up_ref_1', status: 'ready' }, { status: 200 });
    }
    if (method === 'POST' && url.endsWith('/images/edits')) {
      editSubmitAttempts++;
      submittedHeaders.push({ endpoint: '/images/edits', idempotencyKey: hdrs.get('idempotency-key'), jobId: hdrs.get('x-openmotion-job-id') });
      if (editSubmitAttempts === 1) {
        throttleTriggered = true;
        return Response.json({ error: 'tier_limit_exceeded' }, { status: 429 });
      }
      return Response.json({ task_id: `edit_ok_${editSubmitAttempts}`, status: 'queued' }, { status: 202 });
    }
    if (method === 'POST' && url.endsWith('/images/generations')) {
      imageSubmitAttempts++;
      inflightImages++;
      if (throttleTriggered) peakImagesAfterThrottle = Math.max(peakImagesAfterThrottle, inflightImages);
      submittedHeaders.push({ endpoint: '/images/generations', idempotencyKey: hdrs.get('idempotency-key'), jobId: hdrs.get('x-openmotion-job-id') });
      await delay(15);
      inflightImages--;
      // First text-to-image task returns 202 then asynchronously fails with retryable server_busy.
      if (imageSubmitAttempts === 1) {
        return Response.json({ task_id: 'img_async_busy_1', status: 'queued' }, { status: 202 });
      }
      return Response.json({ task_id: `img_ok_${imageSubmitAttempts}`, status: 'queued' }, { status: 202 });
    }
    if (method === 'POST' && url.endsWith('/audio/sound-effects')) {
      audioSubmitAttempts++;
      return Response.json({ task_id: `aud_ok_${audioSubmitAttempts}`, status: 'queued' }, { status: 202 });
    }
    if (url.endsWith('/images/tasks/img_async_busy_1')) {
      throttleTriggered = true;
      return Response.json({
        task_id: 'img_async_busy_1',
        model: 'seedream-5.0-flash',
        status: 'failed',
        error: { code: 'server_busy', retryable: true, message: 'Server busy' },
      });
    }
    if (url.includes('/images/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.includes('/audio/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'elevenlabs-sound-v3',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'audio/wav', size_bytes: wavSample.length, url: 'https://cdn.example/out.wav' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    if (url.endsWith('/out.wav')) return new Response(wavSample, { status: 200, headers: { 'content-type': 'audio/wav', 'content-length': String(wavSample.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, {
    tracking,
    detect: async () => [],
    pollMs: 1,
    rateLimitBackoffMs: 400,
    maxBusyRequeues: 3,
    fetcher,
  });
  try {
    await seedSignedInGatewayAccount(gateway, fetcher);
    // Write a project reference image so we verify reference snapshots survive busy requeue.
    const refPath = path.join(store.projectDirectory, 'assets', 'hero-ref.png');
    await mkdir(path.dirname(refPath), { recursive: true });
    await writeFile(refPath, png1x1);

    const editJob = await gateway.submit({
      modality: 'image',
      model: 'account:seedream-5.0-flash',
      prompt: 'Edit hero with shield',
      projectId: store.projectId,
      referenceAsset: 'assets/hero-ref.png',
    });
    const busyJob = await gateway.submit({
      modality: 'image',
      model: 'account:seedream-5.0-flash',
      prompt: 'Dungeon boss',
      library: {},
    });
    const audioJob = await gateway.submit({
      modality: 'audio',
      model: 'account:elevenlabs-sound-v3',
      prompt: 'Victory fanfare',
      library: {},
    });

    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));

    // Audio finished immediately without waiting on image cooldown; both images requeued cleanly.
    assert.equal((await gateway.getJob(audioJob.id)).state, 'completed');
    const editMid = await gateway.getJob(editJob.id);
    const busyMid = await gateway.getJob(busyJob.id);
    assert.equal(editMid.state, 'queued');
    assert.equal(editMid.busyRequeueCount, 1);
    assert.ok(typeof editMid.nextAttemptAt === 'number' && editMid.nextAttemptAt > 0);
    // Reference snapshot must still exist on disk after requeue!
    await stat(path.join(gateway.root, 'work', editJob.id, 'reference.png'));

    assert.equal(busyMid.state, 'queued');
    assert.equal(busyMid.busyRequeueCount, 1);
    assert.equal(busyMid.remoteId, undefined);
    assert.equal(busyMid.remoteTerminal, undefined);
    assert.ok(busyMid.submitIdempotencyKey && busyMid.submitIdempotencyKey !== busyJob.id);

    // Wait for automatic retryTickTimer + drain until both images succeed.
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const [e, b] = await Promise.all([gateway.getJob(editJob.id), gateway.getJob(busyJob.id)]);
      if (e.state === 'completed' && b.state === 'completed') break;
      await gateway.tick();
      await delay(25);
    }
    assert.equal((await gateway.getJob(editJob.id)).state, 'completed');
    assert.equal((await gateway.getJob(busyJob.id)).state, 'completed');

    // Verify Idempotency-Key rotated for the async terminal server_busy retry while X-OpenMotion-Job-Id stayed job.id.
    const busySubmits = submittedHeaders.filter(h => h.endpoint === '/images/generations' && h.jobId === busyJob.id);
    assert.equal(busySubmits.length, 2);
    assert.equal(busySubmits[0].idempotencyKey, busyJob.id);
    assert.notEqual(busySubmits[1].idempotencyKey, busyJob.id);
    assert.equal(busySubmits[1].jobId, busyJob.id);

    // Telemetry must emit exactly ONE final completed result per job (no premature failure events)
    // and record the auto-requeue recovery count on reconnected_count.
    while (tracking.pending() > 0) await tracking.flush();
    for (const [id, expectedReconnect] of [[editJob.id, 1], [busyJob.id, 1], [audioJob.id, undefined]] as const) {
      const results = events.filter(e => e.event === 'media_generation_result' && e.properties.job_id === id);
      assert.equal(results.length, 1);
      assert.equal(results[0].properties.job_state, 'completed');
      assert.equal(results[0].properties.reconnected_count, expectedReconnect);
    }
  } finally {
    await gateway.close();
  }
}));

test('same-wave completion does not clear freshly triggered lane throttle, and bounded maxBusyRequeues stops retrying', () => fixture(async store => {
  let wave1Img2Resolve: (() => void) | undefined;
  let submitCount = 0;

  const fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      submitCount++;
      const body = JSON.parse(String(init.body ?? '{}')) as { prompt: string };
      if (body.prompt === 'always-busy') {
        return Response.json({ error: 'server_busy' }, { status: 503 });
      }
      if (body.prompt === 'wave1-ok') {
        return new Promise<Response>((resolve, reject) => {
          if (init.signal?.aborted) { reject(init.signal.reason ?? new Error('aborted')); return; }
          const onAbort = () => reject(init.signal?.reason ?? new Error('aborted'));
          init.signal?.addEventListener('abort', onAbort, { once: true });
          wave1Img2Resolve = () => {
            init.signal?.removeEventListener('abort', onAbort);
            resolve(Response.json({ task_id: 'ok_1', status: 'queued' }, { status: 202 }));
          };
        });
      }
      return Response.json({ task_id: `ok_${submitCount}`, status: 'queued' }, { status: 202 });
    }
    if (url.includes('/images/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, {
    detect: async () => [],
    pollMs: 1,
    maxConcurrentJobs: 2,
    rateLimitBackoffMs: 400,
    maxBusyRequeues: 1,
    fetcher,
  });
  try {
    await seedSignedInGatewayAccount(gateway, fetcher);
    const busyJob = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'always-busy', library: {} });
    const okWave1 = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'wave1-ok', library: {} });
    const queuedNext = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'queued-after', library: {} });

    await gateway.tick();
    const wait1 = Date.now() + 4000;
    while (!wave1Img2Resolve && Date.now() < wait1) await delay(5);
    assert.ok(wave1Img2Resolve);
    // Wait briefly so busyJob fails 503 and sets lane cooldown while okWave1 is still running from the same wave.
    const wait2 = Date.now() + 4000;
    while ((await gateway.getJob(busyJob.id)).state !== 'queued' && Date.now() < wait2) await delay(5);
    assert.equal((await gateway.getJob(busyJob.id)).busyRequeueCount, 1);

    // Now finish okWave1 from the SAME wave — it must NOT wipe out the fresh cooldown!
    wave1Img2Resolve();
    await Promise.all([...gateway.active.values()].map(t => t.done));

    // Immediate tick before cooldown expires must NOT claim queuedNext.
    await gateway.tick();
    assert.equal(gateway.active.size, 0);
    assert.equal((await gateway.getJob(queuedNext.id)).state, 'queued');

    // After cooldown expires, busyJob exhausts maxBusyRequeues=1 and fails terminally with RATE_LIMITED,
    // while queuedNext succeeds and clears the throttle.
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const [b, q] = await Promise.all([gateway.getJob(busyJob.id), gateway.getJob(queuedNext.id)]);
      if (b.state === 'failed' && q.state === 'completed') break;
      await gateway.tick();
      await delay(30);
    }
    const finalBusy = await gateway.getJob(busyJob.id);
    assert.equal(finalBusy.state, 'failed');
    assert.equal(finalBusy.errorCode, 'RATE_LIMITED');
    assert.equal(finalBusy.busyRequeueCount, 1);
    assert.equal((await gateway.getJob(queuedNext.id)).state, 'completed');
  } finally {
    await gateway.close();
  }
}));

test('non-busy, unknown-outcome, non-retryable, and BYOK 429 errors never auto-requeue', () => fixture(async store => {
  const submitCounts = new Map<string, number>();

  const fetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.startsWith('https://queue.fal.run/')) {
      submitCounts.set('fal-429', (submitCounts.get('fal-429') ?? 0) + 1);
      return Response.json({ error: 'rate_limit_exceeded' }, { status: 429 });
    }
    if (method === 'POST' && (url.endsWith('/images/generations') || url.endsWith('/audio/sound-effects'))) {
      const body = JSON.parse(String(init.body ?? '{}')) as { prompt?: string; parameters?: { text?: string } };
      const tag = body.prompt ?? body.parameters?.text ?? 'unknown';
      submitCounts.set(tag, (submitCounts.get(tag) ?? 0) + 1);
      if (tag === 'audio-unknown-503') {
        return Response.json({ error: 'audio_outcome_unknown' }, { status: 503 });
      }
      if (tag === 'request-state-unknown-503') {
        return Response.json({ error: 'request_state_unknown' }, { status: 503 });
      }
      return Response.json({ task_id: `t_${tag}`, status: 'queued' }, { status: 202 });
    }
    if (url.includes('/images/tasks/t_provider-error-retryable')) {
      return Response.json({ task_id: 't_provider-error-retryable', model: 'seedream-5.0-flash', status: 'failed', error: { code: 'provider_error', retryable: true } });
    }
    if (url.includes('/images/tasks/t_balance-retryable')) {
      return Response.json({ task_id: 't_balance-retryable', model: 'seedream-5.0-flash', status: 'failed', error: { code: 'insufficient_balance', retryable: true } });
    }
    if (url.includes('/images/tasks/t_busy-not-retryable')) {
      return Response.json({ task_id: 't_busy-not-retryable', model: 'seedream-5.0-flash', status: 'failed', error: { code: 'server_busy', retryable: false } });
    }
    if (url.includes('/images/tasks/t_safety-blocked')) {
      return Response.json({ task_id: 't_safety-blocked', model: 'seedream-5.0-flash', status: 'failed', error: { code: 'content_policy_violation', retryable: false } });
    }
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, {
    detect: async () => [],
    pollMs: 1,
    rateLimitBackoffMs: 20,
    maxBusyRequeues: 3,
    fetcher,
  });
  try {
    await seedSignedInGatewayAccount(gateway, fetcher);
    await gateway.configureProvider('fal', { apiKey: 'fal-key' });

    const cases = [
      await gateway.submit({ modality: 'audio', model: 'account:elevenlabs-sound-v3', prompt: 'audio-unknown-503', library: {} }),
      await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'request-state-unknown-503', library: {} }),
      await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'provider-error-retryable', library: {} }),
      await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'balance-retryable', library: {} }),
      await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'busy-not-retryable', library: {} }),
      await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'safety-blocked', library: {} }),
      await gateway.submit({ modality: 'image', model: 'fal:fal-ai/flux/schnell', prompt: 'fal-429', library: {} }),
    ];

    for (let i = 0; i < 6; i++) {
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));
      await delay(30);
    }

    for (const job of cases) {
      const done = await gateway.getJob(job.id);
      assert.equal(done.state, 'failed', `expected ${job.prompt} to fail immediately without requeue`);
      assert.equal(done.busyRequeueCount, undefined, `${job.prompt} must never auto-requeue`);
    }
    for (const [tag, count] of submitCounts) {
      assert.equal(count, 1, `${tag} must only submit once`);
    }
  } finally {
    await gateway.close();
  }
}));

test('local Codex probe timeout preserves last-known availability without 30s negative-cache poisoning, while real logout fails immediately', () => fixture(async store => {
  // 1. detectAgents sets probeTimedOut=true on slow CLI timeout, and omits it on clean logout exit.
  if (process.platform !== 'win32') {
    const previousBin = process.env.CODEX_BIN;
    const fakeCodex = path.join(store.directory, 'fake-codex-probe');
    const writeCodex = async (body: string) => {
      await writeFile(fakeCodex, `#!${process.execPath}\n${body}\n`);
      await chmod(fakeCodex, 0o755);
      process.env.CODEX_BIN = fakeCodex;
      clearLocalAgentResolveCache();
    };
    try {
      await writeCodex(`
        const cmd = process.argv.slice(2).join(' ');
        if (cmd === 'login status') { setTimeout(() => {}, 5000); }
        else if (cmd === 'features list') { console.log('image_generation stable true'); }
        else if (cmd === 'exec --help') { console.log('--ephemeral'); }
      `);
      const timedOutAgents = await detectAgents({ probeTimeoutMs: 120 });
      const timedOutCodex = timedOutAgents.find(a => a.id === 'codex')!;
      assert.equal(timedOutCodex.available, false);
      assert.equal(timedOutCodex.probeTimedOut, true);

      await writeCodex(`
        const cmd = process.argv.slice(2).join(' ');
        if (cmd === 'login status') { console.error('Not logged in'); process.exit(1); }
        else if (cmd === 'features list') { console.log('image_generation stable true'); }
        else if (cmd === 'exec --help') { console.log('--ephemeral'); }
      `);
      const loggedOutAgents = await detectAgents({ probeTimeoutMs: 1000 });
      const loggedOutCodex = loggedOutAgents.find(a => a.id === 'codex')!;
      assert.equal(loggedOutCodex.available, false);
      assert.equal(loggedOutCodex.probeTimedOut, undefined);
    } finally {
      if (previousBin === undefined) delete process.env.CODEX_BIN;
      else process.env.CODEX_BIN = previousBin;
      clearLocalAgentResolveCache();
    }
  }

  // 2. ModelGateway.agents() keeps last-known healthy Codex on probeTimedOut, clears immediately on real logout,
  // and recovers quickly via short negative cache TTL.
  let probeState: 'ok' | 'timeout' | 'logged_out' = 'ok';
  let detectCalls = 0;
  const gateway = new ModelGateway(store, {
    agentProbeGraceMs: 60_000,
    agentNegativeCacheTtlMs: 30,
    detect: async () => {
      detectCalls++;
      if (probeState === 'ok') {
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'Local Codex is authenticated and image generation is enabled' }];
      }
      if (probeState === 'timeout') {
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: true, available: false, probeTimedOut: true, reason: 'Local Codex status check timed out; retrying automatically' }];
      }
      return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
    },
    codex: async () => png1x1,
  });
  try {
    // Initial healthy probe caches available=true.
    assert.equal((await gateway.agents()).find(a => a.id === 'codex')?.available, true);

    // Next probe times out under CPU load: gateway keeps prior healthy state and queued Codex job still succeeds!
    probeState = 'timeout';
    assert.equal((await gateway.agents(true)).find(a => a.id === 'codex')?.available, true);
    const job = await gateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Pixel knight', library: {} });
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal((await gateway.getJob(job.id)).state, 'completed');

    // Genuine logout (probeTimedOut absent) immediately clears availability — never masks real sign-out!
    probeState = 'logged_out';
    assert.equal((await gateway.agents(true)).find(a => a.id === 'codex')?.available, false);

    // Short negative TTL (30ms, vs old 30s) lets re-login recover immediately without refresh=true!
    probeState = 'ok';
    await delay(40);
    const beforeRecoveryCalls = detectCalls;
    assert.equal((await gateway.agents()).find(a => a.id === 'codex')?.available, true);
    assert.equal(detectCalls, beforeRecoveryCalls + 1);
  } finally {
    await gateway.close();
  }

  // 3. Dedicated long-TTL (60s) fixture so the negative cache NEVER expires on slow CI runners:
  // verifies (a) queued Codex job forces exactly 1 fresh probe on negative cache hit and completes,
  // (b) a doomed queue of genuinely unavailable Codex jobs is rate-limited to 1 forced probe,
  // and (c) cold-start persisted queued job runs only 1 probe (no double-probe).
  let longTtlState: 'ok' | 'logged_out' = 'ok';
  let longTtlDetects = 0;
  const longTtlGateway = new ModelGateway(store, {
    agentProbeGraceMs: 60_000,
    agentNegativeCacheTtlMs: 60_000,
    detect: async () => {
      longTtlDetects++;
      if (longTtlState === 'ok') {
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'Local Codex is authenticated and image generation is enabled' }];
      }
      return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
    },
    codex: async () => png1x1,
  });
  let coldStartGateway: ModelGateway | undefined;
  try {
    // (a) Active 60s negative cache hit + recovery before TTL expires -> exactly 1 fresh probe.
    assert.equal((await longTtlGateway.agents()).find(a => a.id === 'codex')?.available, true);
    const queuedJob = await longTtlGateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Fresh probe recovery', library: {} });
    longTtlState = 'logged_out';
    assert.equal((await longTtlGateway.agents(true)).find(a => a.id === 'codex')?.available, false);
    longTtlState = 'ok';
    await delay(40);
    // Cached status must still report unavailable before tick() runs (proving TTL did not expire).
    assert.equal((await longTtlGateway.status()).providers.find(p => p.id === 'codex')?.available, false);
    const callsBeforePrecheck = longTtlDetects;
    await longTtlGateway.tick();
    await Promise.all([...longTtlGateway.active.values()].map(t => t.done));
    assert.equal((await longTtlGateway.getJob(queuedJob.id)).state, 'completed');
    assert.equal(longTtlDetects, callsBeforePrecheck + 1, 'Codex precheck should force exactly one fresh probe on active negative cache hit');

    // (b) Doomed queue drain (6 queued jobs after genuine logout) -> bounded to 1 forced probe.
    const doomedJobs = [];
    for (let i = 0; i < 6; i++) {
      doomedJobs.push(await longTtlGateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: `Doomed job ${i}`, library: {} }));
    }
    longTtlState = 'logged_out';
    assert.equal((await longTtlGateway.agents(true)).find(a => a.id === 'codex')?.available, false);
    const callsBeforeDoomedDrain = longTtlDetects;
    for (let round = 0; round < 6; round++) {
      await longTtlGateway.tick();
      if (longTtlGateway.active.size === 0) break;
      await Promise.all([...longTtlGateway.active.values()].map(t => t.done));
    }
    for (const dj of doomedJobs) {
      assert.equal((await longTtlGateway.getJob(dj.id)).state, 'failed');
    }
    assert.equal(longTtlDetects, callsBeforeDoomedDrain + 1, 'Doomed Codex queue drain should coalesce/rate-limit forced precheck probes to 1');

    // (c) Cold-start gateway with a persisted queued job & unavailable Codex -> only 1 probe (no double-probe).
    longTtlState = 'ok';
    assert.equal((await longTtlGateway.agents(true)).find(a => a.id === 'codex')?.available, true);
    const persistedJob = await longTtlGateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'Cold start persisted', library: {} });
    await longTtlGateway.close();

    let coldDetects = 0;
    coldStartGateway = new ModelGateway(store, {
      agentProbeGraceMs: 60_000,
      agentNegativeCacheTtlMs: 60_000,
      detect: async () => {
        coldDetects++;
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
      },
      codex: async () => png1x1,
    });
    await coldStartGateway.tick();
    await Promise.all([...coldStartGateway.active.values()].map(t => t.done));
    assert.equal((await coldStartGateway.getJob(persistedJob.id)).state, 'failed');
    assert.equal(coldDetects, 1, 'Cold-start negative status() probe should not trigger a second sequential probe');

    // (d) Concurrent/SWR probe resolves positively while status() is still returning stale negative snapshot ->
    // precheck reads refreshed agentCache.available=true and completes without failing or double-probing.
    let swrState: 'ok' | 'logged_out' = 'ok';
    let swrDetects = 0;
    const swrGateway = new ModelGateway(store, {
      agentProbeGraceMs: 60_000,
      agentNegativeCacheTtlMs: 20,
      detect: async () => {
        swrDetects++;
        if (swrState === 'ok') {
          return [{ id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'Local Codex is authenticated and image generation is enabled' }];
        }
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
      },
      codex: async () => png1x1,
    });
    try {
      assert.equal((await swrGateway.agents()).find(a => a.id === 'codex')?.available, true);
      const swrJob = await swrGateway.submit({ modality: 'image', model: 'codex:image-generation', prompt: 'SWR positive race', library: {} });
      swrState = 'logged_out';
      assert.equal((await swrGateway.agents(true)).find(a => a.id === 'codex')?.available, false);
      // Let the 20ms negative TTL expire so status() takes the stale-while-revalidate branch
      // and fires a fast background probe that resolves positively before status() finishes.
      await delay(30);
      swrState = 'ok';
      const callsBeforeSwrTick = swrDetects;
      await swrGateway.tick();
      await Promise.all([...swrGateway.active.values()].map(t => t.done));
      assert.equal((await swrGateway.getJob(swrJob.id)).state, 'completed');
      assert.equal(swrDetects, callsBeforeSwrTick + 1, 'Positive SWR probe during status() should complete job with 1 probe and no double-probe');
    } finally {
      await swrGateway.close();
    }
  } finally {
    await longTtlGateway.close();
    await coldStartGateway?.close();
  }
}));

test('local Codex prefers root image.png when draft images also exist and tags failures with privacy-safe upstreamCode subcodes', { skip: process.platform === 'win32' }, () => fixture(async store => {
  const previousBin = process.env.CODEX_BIN;
  const fakeCodex = path.join(store.directory, 'fake-codex-multi');
  const writeCodex = async (body: string) => {
    await writeFile(fakeCodex, `#!${process.execPath}\n${body}\n`);
    await chmod(fakeCodex, 0o755);
    process.env.CODEX_BIN = fakeCodex;
    clearLocalAgentResolveCache();
  };
  try {
    // 1. Multiple images with explicit root image.png -> selects root image.png cleanly.
    const work1 = path.join(store.directory, 'codex-multi-root');
    await mkdir(work1);
    await writeCodex(`
      const fs = require('node:fs');
      process.stdin.resume();
      process.stdin.on('end', () => {
        fs.writeFileSync('draft.png', Buffer.from('${png1x1.toString('base64')}', 'base64'));
        fs.writeFileSync('image.png', Buffer.from('${pngRed.toString('base64')}', 'base64'));
      });
    `);
    const picked = await generateCodexImage('Knight icon', work1, new AbortController().signal);
    assert.deepEqual(picked, pngRed);

    // 2. Multiple ambiguous images without root image.png -> fails with codex_multiple_images.
    const work2 = path.join(store.directory, 'codex-multi-ambiguous');
    await mkdir(work2);
    await writeCodex(`
      const fs = require('node:fs');
      process.stdin.resume();
      process.stdin.on('end', () => {
        fs.writeFileSync('a.png', Buffer.from('${png1x1.toString('base64')}', 'base64'));
        fs.writeFileSync('b.png', Buffer.from('${pngRed.toString('base64')}', 'base64'));
      });
    `);
    await assert.rejects(
      generateCodexImage('Two knights', work2, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_multiple_images' && mediaGenerationError(err, 'generating') === 'PROVIDER_ERROR',
    );

    // 3. Non-zero exit -> codex_exit_nonzero; proxy auth -> codex_proxy_auth_required (AUTH_REJECTED); empty output -> codex_empty_output (EMPTY_OUTPUT).
    const work3 = path.join(store.directory, 'codex-exit-nonzero');
    await mkdir(work3);
    await writeCodex(`process.stdin.resume(); process.stdin.on('end', () => { process.exit(2); });`);
    await assert.rejects(
      generateCodexImage('Fail exit', work3, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_exit_nonzero' && mediaGenerationError(err, 'generating') === 'PROVIDER_ERROR',
    );

    const work4 = path.join(store.directory, 'codex-proxy-auth');
    await mkdir(work4);
    await writeCodex(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stdout.write(JSON.stringify({ type: 'turn.failed', error: { message: 'personal engine key required' } }) + '\\n');
        process.exit(1);
      });
    `);
    await assert.rejects(
      generateCodexImage('Proxy auth', work4, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_proxy_auth_required' && mediaGenerationError(err, 'generating') === 'AUTH_REJECTED',
    );

    const work5 = path.join(store.directory, 'codex-empty');
    await mkdir(work5);
    await writeCodex(`process.stdin.resume(); process.stdin.on('end', () => {});`);
    await assert.rejects(
      generateCodexImage('Empty out', work5, new AbortController().signal, undefined, { maxAttempts: 1 }),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_empty_output' && mediaGenerationError(err, 'generating') === 'EMPTY_OUTPUT',
    );

    // 4. Clean exit reporting insufficient quota maps to BALANCE_LOW instead of EMPTY_OUTPUT.
    const work6 = path.join(store.directory, 'codex-quota');
    await mkdir(work6);
    await writeCodex(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stdout.write(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Insufficient quota for image generation' } }) + '\\n');
      });
    `);
    await assert.rejects(
      generateCodexImage('Quota out', work6, new AbortController().signal, undefined, { maxAttempts: 1 }),
      (err: any) => extractUpstreamErrorCode(err) === 'insufficient_balance' && mediaGenerationError(err, 'generating') === 'BALANCE_LOW',
    );

    // 5. Non-zero exit with auth/quota/proxy diagnostics on stderr is classified instead of falling into blind codex_exit_nonzero.
    const work7 = path.join(store.directory, 'codex-stderr-auth');
    await mkdir(work7);
    await writeCodex(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stderr.write('Error: 401 Unauthorized Bearer sk-secret-token-123\\n');
        process.exit(1);
      });
    `);
    await assert.rejects(
      generateCodexImage('Stderr auth', work7, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'codex_auth_required'
        && mediaGenerationError(err, 'generating') === 'AUTH_REJECTED'
        && !String(err.message).includes('sk-secret-token-123'),
    );

    const work8 = path.join(store.directory, 'codex-stderr-quota');
    await mkdir(work8);
    await writeCodex(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stderr.write('Error: insufficient_quota exceeded on account\\n');
        process.exit(1);
      });
    `);
    await assert.rejects(
      generateCodexImage('Stderr quota', work8, new AbortController().signal),
      (err: any) => extractUpstreamErrorCode(err) === 'insufficient_balance'
        && mediaGenerationError(err, 'generating') === 'BALANCE_LOW',
    );

    const work9 = path.join(store.directory, 'codex-stderr-proxy');
    await mkdir(work9);
    await writeCodex(`
      process.stdin.resume();
      process.stdin.on('end', () => {
        process.stderr.write('Error: 502 Bad Gateway from proxy ECONNRESET\\n');
        process.exit(1);
      });
    `);
    await assert.rejects(
      generateCodexImage('Stderr proxy', work9, new AbortController().signal),
      (err: any) => mediaGenerationError(err, 'generating') === 'NETWORK_ERROR',
    );
  } finally {
    if (previousBin === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = previousBin;
    clearLocalAgentResolveCache();
  }
}));

test('review regressions: resume never resubmits paid tasks, custom Cloud origin never auto-requeues, Retry-After >15s is honored, mixed logout+timeout does not mask logout, non-Codex jobs skip blocking probe, and close() drains in-flight tick()', () => fixture(async store => {
  // 1. Confirmed logout + timed-out features probe must NOT set probeTimedOut=true or mask logout.
  if (process.platform !== 'win32') {
    const previousBin = process.env.CODEX_BIN;
    const fakeCodex = path.join(store.directory, 'fake-codex-mixed');
    await writeFile(fakeCodex, `#!${process.execPath}\nconst cmd = process.argv.slice(2).join(' ');\nif (cmd === 'login status') { console.error('Not logged in'); process.exit(1); }\nelse if (cmd === 'features list') { setTimeout(() => {}, 5000); }\nelse if (cmd === 'exec --help') { console.log('--ephemeral'); }\n`);
    await chmod(fakeCodex, 0o755);
    process.env.CODEX_BIN = fakeCodex;
    clearLocalAgentResolveCache();
    try {
      const mixed = (await detectAgents({ probeTimeoutMs: 500 })).find(a => a.id === 'codex')!;
      assert.equal(mixed.available, false);
      assert.equal(mixed.probeTimedOut, undefined);
    } finally {
      if (previousBin === undefined) delete process.env.CODEX_BIN;
      else process.env.CODEX_BIN = previousBin;
      clearLocalAgentResolveCache();
    }
  }

  // 2. Non-Codex (account) job starts do NOT block on a slow Codex probe after short negative TTL expires.
  let detectRunCount = 0;
  let releaseSlowProbe: (() => void) | undefined;
  const slowProbeFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      const body = JSON.parse(String(init.body ?? '{}')) as { prompt: string };
      if (body.prompt === 'retry-after-45') {
        return new Response(JSON.stringify({ error: 'tier_limit_exceeded' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '45' } });
      }
      if (body.prompt === 'resume-busy') {
        return Response.json({ task_id: 'img_resume_1', status: 'queued' }, { status: 202 });
      }
      return Response.json({ task_id: 'img_fast_1', status: 'queued' }, { status: 202 });
    }
    if (url.endsWith('/images/tasks/img_resume_1')) {
      return Response.json({
        task_id: 'img_resume_1',
        model: 'seedream-5.0-flash',
        status: 'failed',
        error: { code: 'server_busy', retryable: true },
      });
    }
    if (url.includes('/images/tasks/img_fast_1')) {
      return Response.json({
        task_id: 'img_fast_1',
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: 'a_fast_1', status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, {
    pollMs: 1,
    rateLimitBackoffMs: 20,
    maxBusyRequeues: 2,
    agentNegativeCacheTtlMs: 20,
    detect: async () => {
      detectRunCount++;
      if (detectRunCount === 1) {
        return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
      }
      await new Promise<void>(resolve => { releaseSlowProbe = resolve; });
      return [{ id: 'codex', label: 'Codex', installed: true, authenticated: false, imageGeneration: false, available: false, reason: 'Run codex login first' }];
    },
    fetcher: slowProbeFetcher,
  });
  try {
    await seedSignedInGatewayAccount(gateway, slowProbeFetcher);
    // Prime negative cache, wait past 20ms short TTL, then start an account job — it must finish
    // immediately via stale-while-revalidate without blocking on the hung 2nd Codex probe!
    await gateway.agents();
    await delay(30);
    const fastJob = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'fast-account', library: {} });
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    assert.equal((await gateway.getJob(fastJob.id)).state, 'completed');
    assert.ok(releaseSlowProbe, 'background Codex refresh should have started without blocking account job');
    releaseSlowProbe!();

    // 3. Retry-After: 45s is honored (> 15s, up to 60s) on lane cooldown.
    const before45 = Date.now();
    const retry45Job = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'retry-after-45', library: {} });
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(t => t.done));
    const queued45 = await gateway.getJob(retry45Job.id);
    assert.equal(queued45.state, 'queued');
    assert.ok(queued45.nextAttemptAt! - before45 >= 40_000, `expected Retry-After >= 40s, got ${queued45.nextAttemptAt! - before45}ms`);
    await gateway.cancel(retry45Job.id);

    // 4. resume() on a failed remote task returning server_busy (retryable: true) must NEVER auto-requeue or resubmit.
    const resumable = await gateway.submit({ modality: 'image', model: 'account:seedream-5.0-flash', prompt: 'resume-busy', library: {} });
    // Simulate a previously submitted, resumable failed job (e.g. download failed before terminal status was known).
    await gateway.store.lock(async () => {
      const j = await gateway.getJob(resumable.id);
      j.state = 'failed';
      j.phase = 'failed';
      j.remoteId = 'img_resume_1';
      j.remoteTerminal = false;
      j.error = 'network hiccup';
      await writeFile(path.join(gateway.root, 'jobs', `${j.id}.json`), JSON.stringify(j, null, 2));
    });
    const resumed = await gateway.resume(resumable.id, 'req-resume-busy');
    assert.equal(resumed.attemptKind, 'resume');
    // Force cooldown clear by setting nextAttemptAt=undefined on a fresh gateway for the resume check.
    await gateway.close();
    const resumeGateway = new ModelGateway(store, { detect: async () => [], pollMs: 1, rateLimitBackoffMs: 20, maxBusyRequeues: 3, fetcher: slowProbeFetcher });
    try {
      await seedSignedInGatewayAccount(resumeGateway, slowProbeFetcher);
      await resumeGateway.tick();
      await Promise.all([...resumeGateway.active.values()].map(t => t.done));
      const afterResume = await resumeGateway.getJob(resumable.id);
      assert.equal(afterResume.state, 'failed');
      assert.equal(afterResume.remoteId, 'img_resume_1');
      assert.equal(afterResume.submitIdempotencyKey, undefined);
      assert.equal(afterResume.busyRequeueCount, undefined);
    } finally {
      await resumeGateway.close();
    }
  } finally {
    releaseSlowProbe?.();
    await gateway.close();
  }

  // 5. Custom opendesign origin returning bare 429 must NEVER auto-requeue.
  let customCloudPosts = 0;
  const customCloudFetcher: Fetcher = (async (input, init = {}) => {
    const url = String(input);
    if (url.includes('/api/v1/media/models')) {
      return Response.json({ models: [{ model: 'seedream-5.0-flash', kind: 'image', capabilities: { edits: true } }] });
    }
    if ((init.method ?? 'GET').toUpperCase() === 'POST') {
      customCloudPosts++;
      return new Response('rate limited', { status: 429 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as Fetcher;
  const customCloudGateway = new ModelGateway(store, { detect: async () => [], pollMs: 1, rateLimitBackoffMs: 20, maxBusyRequeues: 3, fetcher: customCloudFetcher });
  try {
    await customCloudGateway.configureProvider('opendesign', { apiKey: 'custom-od-key', baseUrl: 'https://custom-cloud.example' });
    await customCloudGateway.listModels({ provider: 'opendesign', refresh: true });
    const job = await customCloudGateway.submit({ modality: 'image', model: 'opendesign:seedream-5.0-flash', prompt: 'Custom cloud 429', library: {} });
    await customCloudGateway.tick();
    await Promise.all([...customCloudGateway.active.values()].map(t => t.done));
    const finished = await customCloudGateway.getJob(job.id);
    assert.equal(finished.state, 'failed');
    assert.equal(finished.busyRequeueCount, undefined);
    assert.equal(customCloudPosts, 1);

    // 6. close() racing with an in-flight tick() must leave zero active workers after close() resolves.
    const racingJob = await customCloudGateway.submit({ modality: 'image', model: 'opendesign:seedream-5.0-flash', prompt: 'Race close', library: {} });
    const tickPromise = customCloudGateway.tick();
    await customCloudGateway.close();
    await tickPromise;
    assert.equal(customCloudGateway.active.size, 0);
    const racingState = (await customCloudGateway.getJob(racingJob.id)).state;
    assert.ok(racingState === 'queued' || racingState === 'failed', `unexpected state after close(): ${racingState}`);
  } finally {
    await customCloudGateway.close();
  }
}));

test('account terminal task failures surface differentiated user-friendly messages and record image terminal metadata', () => fixture(async store => {
  assert.match(accountTerminalTaskMessage('content_policy_violation'), /content safety rules/i);
  assert.match(accountTerminalTaskMessage('safety_blocked'), /content safety rules/i);
  assert.match(accountTerminalTaskMessage('server_busy'), /service is busy/i);
  assert.match(accountTerminalTaskMessage('upstream_capacity_unavailable'), /service is busy/i);
  assert.match(accountTerminalTaskMessage('timeout'), /timed out/i);
  assert.match(accountTerminalTaskMessage('video_content_expired'), /^Account media task failed:.*expired before download/i);
  assert.match(accountTerminalTaskMessage('expired'), /^Account media task failed:.*expired before download/i);
  assert.match(accountTerminalTaskMessage('insufficient_balance'), /balance is too low/i);
  assert.match(accountTerminalTaskMessage('provider_error'), /model provider could not complete/i);
  assert.match(accountTerminalTaskMessage('audio_outcome_unknown'), /could not confirm whether this request ran/i);
  assert.equal(accountTerminalTaskMessage('something_unexpected'), 'Account media task failed. Check the original task before retrying.');

  // End-to-end check on imageResult: surfaces safety-blocked message AND invokes onResult(..., true) with code + retryable.
  const fetcher: Fetcher = (async (input) => {
    const url = String(input);
    if (url.includes('/images/tasks/it_blocked_1')) {
      return Response.json({
        task_id: 'it_blocked_1',
        model: 'seedream-5.0-flash',
        status: 'failed',
        error: { code: 'content_policy_violation', retryable: false, message: 'Blocked by safety' },
      });
    }
    throw new Error(`unexpected fetch: ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, { detect: async () => [], pollMs: 1, fetcher });
  try {
    const account = await seedSignedInGatewayAccount(gateway, fetcher, false);
    const identity = await account.identity();
    let capturedData: Record<string, unknown> | undefined;
    let capturedTerminal = false;
    await assert.rejects(
      account.generate(
        {
          id: '11111111-1111-4111-8111-111111111111',
          state: 'running',
          modality: 'image',
          prompt: 'Blocked image',
          model: { id: 'account:seedream-5.0-flash', provider: 'account', modelId: 'seedream-5.0-flash', label: 'Seedream', modality: 'image', mode: 'text-to-image', source: 'live' },
          parameters: {},
          requestHash: 'h',
          providerOrigin: identity,
          remoteId: 'it_blocked_1',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          phase: 'submitted',
          assets: [],
        },
        store.directory,
        new AbortController().signal,
        async () => {},
        undefined,
        [],
        async (data, terminal) => { capturedData = data; capturedTerminal = Boolean(terminal); },
      ),
      (err: any) => err.message.includes('content safety rules') && err.upstreamCode === 'content_policy_violation' && err.retryable === false,
    );
    assert.equal(capturedTerminal, true);
    assert.deepEqual(capturedData, { error: { code: 'content_policy_violation', retryable: false } });
  } finally {
    await gateway.close();
  }
}));

test('Gateway library idempotency scopes by conversationId, enforces strict billing guard across states and age, and gives structured REQUEST_ID_CONFLICT guidance', () => fixture(async store => {
  let submitCount = 0;
  const fetcher = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    if (url.includes('/api/v1/media/models')) return accountCatalogResponse();
    if (method === 'POST' && url.endsWith('/images/generations')) {
      submitCount += 1;
      return Response.json({ task_id: `img_idem_${submitCount}`, status: 'queued' }, { status: 202 });
    }
    if (url.includes('/images/tasks/')) {
      const id = url.split('/').pop()!;
      return Response.json({
        task_id: id,
        model: 'seedream-5.0-flash',
        status: 'succeeded',
        assets: [{ asset_id: `a_${id}`, status: 'ready', mime_type: 'image/png', size_bytes: png1x1.length, url: 'https://cdn.example/out.png' }],
      });
    }
    if (url.endsWith('/out.png')) return new Response(png1x1, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(png1x1.length) } });
    throw new Error(`unexpected fetch: ${method} ${url}`);
  }) as Fetcher;

  const gateway = new ModelGateway(store, { detect: async () => [], pollMs: 1, fetcher });
  const waitForJob = async (id: string) => {
    for (let i = 0; i < 40; i++) {
      await gateway.tick();
      await Promise.all([...gateway.active.values()].map(t => t.done));
      const current = await gateway.getJob(id);
      if (current && current.state !== 'queued' && current.state !== 'running') return current;
      await delay(10);
    }
    throw new Error(`Timed out waiting for job ${id}`);
  };
  try {
    await seedSignedInGatewayAccount(gateway, fetcher, true);
    const convA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const convB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    const first = await gateway.submit({
      modality: 'image',
      prompt: 'Hero sprite v1',
      model: 'account:seedream-5.0-flash',
      idempotencyKey: 'img-1',
      library: { title: 'Hero v1', conversationId: convA },
    });
    const firstDone = await waitForJob(first.id);
    assert.equal(firstDone.state, 'completed');

    // Exact replay in same conversation returns the existing job without re-submitting.
    const replay = await gateway.submit({
      modality: 'image',
      prompt: 'Hero sprite v1',
      model: 'account:seedream-5.0-flash',
      idempotencyKey: 'img-1',
      library: { title: 'Hero v1', conversationId: convA },
    });
    assert.equal(replay.id, first.id);

    // Different prompt in same conversation raises structured REQUEST_ID_CONFLICT with job id, state, and guidance.
    await assert.rejects(
      gateway.submit({
        modality: 'image',
        prompt: 'Hero sprite v2',
        model: 'account:seedream-5.0-flash',
        idempotencyKey: 'img-1',
        library: { title: 'Hero v2', conversationId: convA },
      }),
      (err: any) => {
        const msg = String(err?.message ?? '');
        assert.match(msg, /^REQUEST_ID_CONFLICT:/);
        assert.ok(msg.includes(first.id), `expected job id ${first.id} in: ${msg}`);
        assert.match(msg, /\(completed\)/);
        assert.match(msg, /requestId/i);
        assert.match(msg, /new unique/i);
        assert.doesNotMatch(msg, /idempotency key/i);
        assert.equal(trackingError(err), 'REQUEST_ID_CONFLICT');
        assert.deepEqual(classifyRejectionError(err), { reason: 'IDEMPOTENCY_CONFLICT', category: 'client_validation' });
        return true;
      },
    );

    // Different conversation can safely reuse the same short key ('img-1') without colliding.
    const otherConv = await gateway.submit({
      modality: 'image',
      prompt: 'Different game hero',
      model: 'account:seedream-5.0-flash',
      idempotencyKey: 'img-1',
      library: { title: 'Other Hero', conversationId: convB },
    });
    assert.notEqual(otherConv.id, first.id);
    await waitForJob(otherConv.id);
    assert.equal(submitCount, 2);

    // Strict billing guard: even after >1h, reusing the same requestId for different inputs in the same conversation
    // MUST still be rejected with REQUEST_ID_CONFLICT and zero additional upstream submissions.
    const jobFile = path.join(gateway.root, 'jobs', `${first.id}.json`);
    const targetJob = JSON.parse(await readFile(jobFile, 'utf8'));
    const twoHoursAgo = Date.now() - 2 * 60 * 60_000;
    targetJob.createdAt = twoHoursAgo;
    targetJob.updatedAt = twoHoursAgo;
    await writeFile(jobFile, JSON.stringify(targetJob, null, 2));

    await assert.rejects(
      gateway.submit({
        modality: 'image',
        prompt: 'Hero sprite v3 after TTL',
        model: 'account:seedream-5.0-flash',
        idempotencyKey: 'img-1',
        library: { title: 'Hero v3', conversationId: convA },
      }),
      (err: any) => String(err?.message ?? '').startsWith('REQUEST_ID_CONFLICT:') && String(err?.message ?? '').includes(first.id),
    );
    assert.equal(submitCount, 2);

    // Strict billing guard: cancelled job (upstream work may still finish & charge) STILL blocks changed inputs on the same requestId.
    const toCancel = await gateway.submit({
      modality: 'image',
      prompt: 'Hero sprite cancelled v1',
      model: 'account:seedream-5.0-flash',
      idempotencyKey: 'img-cancelled',
      library: { title: 'Hero cancelled v1', conversationId: convA },
    });
    await gateway.cancel(toCancel.id);
    const cancelledState = await gateway.getJob(toCancel.id);
    assert.equal(cancelledState?.state, 'cancelled');
    const submitsAfterCancel = submitCount;

    // Exact replay of the cancelled job still returns the original job with zero new upstream submissions.
    const exactCancelReplay = await gateway.submit({
      modality: 'image',
      prompt: 'Hero sprite cancelled v1',
      model: 'account:seedream-5.0-flash',
      idempotencyKey: 'img-cancelled',
      library: { title: 'Hero cancelled v1', conversationId: convA },
    });
    assert.equal(exactCancelReplay.id, toCancel.id);

    await assert.rejects(
      gateway.submit({
        modality: 'image',
        prompt: 'Hero sprite cancelled v2',
        model: 'account:seedream-5.0-flash',
        idempotencyKey: 'img-cancelled',
        library: { title: 'Hero cancelled v2', conversationId: convA },
      }),
      (err: any) => String(err?.message ?? '').startsWith('REQUEST_ID_CONFLICT:')
        && String(err?.message ?? '').includes(toCancel.id)
        && /\(cancelled\)/.test(String(err?.message ?? '')),
    );
    assert.equal(submitCount, submitsAfterCancel);

    // Strict billing guard: failed job (especially resumable remote task) ALSO blocks changed inputs and directs caller to recover it.
    const failedJobFile = path.join(gateway.root, 'jobs', `${first.id}.json`);
    const failedJobRecord = JSON.parse(await readFile(failedJobFile, 'utf8'));
    failedJobRecord.state = 'failed';
    failedJobRecord.remoteId = 'mit_remote_uncertain';
    failedJobRecord.remoteTerminal = false;
    failedJobRecord.error = 'Simulated transient polling failure';
    failedJobRecord.updatedAt = Date.now();
    await writeFile(failedJobFile, JSON.stringify(failedJobRecord, null, 2));

    await assert.rejects(
      gateway.submit({
        modality: 'image',
        prompt: 'Hero sprite after failure v3',
        model: 'account:seedream-5.0-flash',
        idempotencyKey: 'img-1',
        library: { title: 'Hero after failure v3', conversationId: convA },
      }),
      (err: any) => {
        const msg = String(err?.message ?? '');
        assert.match(msg, /^REQUEST_ID_CONFLICT:/);
        assert.ok(msg.includes(first.id));
        assert.match(msg, /\(failed\)/);
        assert.match(msg, /resume/);
        return true;
      },
    );
    assert.equal(submitCount, submitsAfterCancel);
  } finally {
    await gateway.close();
  }
}));
