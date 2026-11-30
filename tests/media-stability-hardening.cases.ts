import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { link, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { crc32, deflateSync } from 'node:zlib';
import { fixture } from './fixtures.ts';
import { createTracker } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { mediaGenerationError, mediaGenerationErrorCategory } from '../tracking/tool-fields.ts';
import { isTransientNetworkError, parseRetryAfterMs, ProviderError, retryIdempotentSubmit, retryRead } from '../gateway/network.ts';
import { installProjectOutputFile, ModelGateway } from '../gateway/service.ts';
import { OpenDesignAccount } from '../gateway/account.ts';
import { productionApi } from '../gateway/opendesign.ts';
import { execute } from '../hyperframes.ts';
import { verificationBinaries } from '../scripts/verify-export.ts';
import { probeLibraryMedia, probeStaticImageBuffer } from '../gateway/asset-probe.ts';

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

const gif1x1 = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64',
);

// Minimal 1x1 lossless WebP (VP8L).
const webp1x1 = Buffer.from(
  'UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  'base64',
);

async function seedSignedInAccount(storeDir: string, fetcher: typeof fetch) {
  const account = new OpenDesignAccount(storeDir, {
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
    id: 'sess-stability',
    apiUrl: productionApi,
    controlKey: 'prod-control-key',
    controlKeyId: 'ck-stability',
  }), { mode: 0o600 });
  await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
    profiles: {
      prod: {
        apiUrl: productionApi,
        user: { id: 'user-stability', plan: 'pro' },
        controlKey: 'prod-control-key',
        controlKeyId: 'ck-stability',
        runtimeKey: 'rt-stability',
      },
    },
  }), { mode: 0o600 });
  return account;
}

test('retryRead retries undici terminated, TLS/SSL, and premature close errors while networkOnly never retries HTTP 500', async () => {
  const controller = new AbortController();

  // 1. Undici stream drop ("terminated")
  let terminatedAttempts = 0;
  const ok1 = await retryRead(async () => {
    terminatedAttempts++;
    if (terminatedAttempts < 3) throw new TypeError('terminated');
    return 'recovered-terminated';
  }, controller.signal, 3, undefined, undefined, { baseDelayMs: 1 });
  assert.equal(ok1, 'recovered-terminated');
  assert.equal(terminatedAttempts, 3);

  // 2. Nested TLS/SSL error code in cause
  let tlsAttempts = 0;
  const ok2 = await retryRead(async () => {
    tlsAttempts++;
    if (tlsAttempts === 1) {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('bad record mac'), { code: 'ERR_TLS_BAD_RECORD_MAC' }) });
    }
    return 'recovered-tls';
  }, controller.signal, 2, undefined, undefined, { baseDelayMs: 1 });
  assert.equal(ok2, 'recovered-tls');
  assert.equal(tlsAttempts, 2);

  // 3. Nested UND_ERR_SOCKET error code in cause
  let undiciAttempts = 0;
  const ok3 = await retryRead(async () => {
    undiciAttempts++;
    if (undiciAttempts === 1) {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) });
    }
    return 'recovered-undici';
  }, controller.signal, 2, undefined, undefined, { baseDelayMs: 1 });
  assert.equal(ok3, 'recovered-undici');
  assert.equal(undiciAttempts, 2);

  // 4. HTTP 400 ProviderError is never retried in retryRead; HTTP 500/429 are never retried in retryIdempotentSubmit.
  let http400Attempts = 0;
  await assert.rejects(
    retryRead(async () => {
      http400Attempts++;
      throw new ProviderError('OpenDesign Cloud HTTP 400', 400, 'invalid_request');
    }, controller.signal, 3, undefined, undefined, { baseDelayMs: 1 }),
    /HTTP 400/,
  );
  assert.equal(http400Attempts, 1);

  let http500SubmitAttempts = 0;
  await assert.rejects(
    retryIdempotentSubmit(async () => {
      http500SubmitAttempts++;
      throw new ProviderError('OpenDesign Cloud HTTP 500', 500, 'internal_error');
    }, controller.signal, { enabled: true, baseDelayMs: 1 }),
    /HTTP 500/,
  );
  assert.equal(http500SubmitAttempts, 1);

  let http429SubmitAttempts = 0;
  await assert.rejects(
    retryIdempotentSubmit(async () => {
      http429SubmitAttempts++;
      throw new ProviderError('OpenDesign Cloud HTTP 429', 429, 'rate_limit_exceeded');
    }, controller.signal, { enabled: true, baseDelayMs: 1 }),
    /HTTP 429/,
  );
  assert.equal(http429SubmitAttempts, 1);

  // 5. Non-transient / false-positive strings and permanent TLS/SSL/cert/undici codes (including undici `fetch failed` wrappers) are NOT retried
  assert.equal(isTransientNetworkError(new SyntaxError('Unterminated string in JSON at position 12')), false);
  assert.equal(isTransientNetworkError(new Error('account terminated by admin')), false);
  assert.equal(isTransientNetworkError(Object.assign(new Error('cert mismatch'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' })), false);
  assert.equal(isTransientNetworkError(new TypeError('fetch failed', { cause: Object.assign(new Error('cert mismatch'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' }) })), false);
  assert.equal(isTransientNetworkError(new TypeError('fetch failed', { cause: Object.assign(new Error('cert expired'), { code: 'CERT_HAS_EXPIRED' }) })), false);
  assert.equal(isTransientNetworkError(new TypeError('fetch failed', { cause: Object.assign(new Error('wrong ssl version'), { code: 'ERR_SSL_WRONG_VERSION_NUMBER' }) })), false);
  assert.equal(isTransientNetworkError(new TypeError('fetch failed', { cause: Object.assign(new Error('bad arg'), { code: 'UND_ERR_INVALID_ARG' }) })), false);
  assert.equal(isTransientNetworkError(new TypeError('fetch failed', { cause: Object.assign(new Error('tls mac'), { code: 'ERR_TLS_BAD_RECORD_MAC' }) })), true);
  assert.equal(isTransientNetworkError(new TypeError('fetch failed', { cause: Object.assign(new Error('ssl mac'), { code: 'ERR_SSL_BAD_RECORD_MAC' }) })), true);
  assert.equal(isTransientNetworkError(new TypeError('fetch failed', { cause: Object.assign(new Error('socket'), { code: 'UND_ERR_SOCKET' }) })), true);
  assert.equal(isTransientNetworkError(new TypeError('fetch failed')), true);

  let wrappedCertSubmitAttempts = 0;
  await assert.rejects(
    retryIdempotentSubmit(async () => {
      wrappedCertSubmitAttempts++;
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('altname invalid'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' }) });
    }, controller.signal, { enabled: true, baseDelayMs: 1 }),
    /fetch failed/,
  );
  assert.equal(wrappedCertSubmitAttempts, 1);

  // 6. parseRetryAfterMs clamping and HTTP-date parsing
  assert.equal(parseRetryAfterMs('2'), 2000);
  assert.equal(parseRetryAfterMs('0.1'), 500);
  assert.equal(parseRetryAfterMs('60'), 15_000);
  assert.equal(parseRetryAfterMs('0'), undefined);
  assert.equal(parseRetryAfterMs('-5'), undefined);
  assert.equal(parseRetryAfterMs('not-a-date'), undefined);
  assert.equal(parseRetryAfterMs(null), undefined);
  assert.equal(parseRetryAfterMs(new Date(Date.now() - 10_000).toUTCString()), undefined);
  const futureWait = parseRetryAfterMs(new Date(Date.now() + 5000).toUTCString());
  assert.ok(futureWait !== undefined && futureWait >= 3000 && futureWait <= 6000, `Unexpected future HTTP-date delta: ${futureWait}`);
  assert.equal(parseRetryAfterMs(new Date(Date.now() + 120_000).toUTCString()), 15_000);

  // 7. retryIdempotentSubmit: handles network drop -> 409 request_in_progress -> 202 replay, honors retryAfterMs when baseDelayMs is omitted, and never retries custom origins or key_reused
  let inProgressAttempts = 0;
  const recovered = await retryIdempotentSubmit(async () => {
    inProgressAttempts++;
    if (inProgressAttempts === 1) throw new TypeError('terminated');
    if (inProgressAttempts === 2) throw new ProviderError('HTTP 409', 409, 'request_in_progress', 'api', 1);
    if (inProgressAttempts === 3) throw new ProviderError('HTTP 409', 409, 'output_recovery_pending', 'api', 1);
    return { task_id: 'recovered_after_409' };
  }, controller.signal, { enabled: true, baseDelayMs: 1 });
  assert.deepEqual(recovered, { task_id: 'recovered_after_409' });
  assert.equal(inProgressAttempts, 4);

  // Without explicit baseDelayMs, 409 wait follows error.retryAfterMs directly
  let retryAfterAttempts = 0;
  const startedAt = Date.now();
  const retryAfterRecovered = await retryIdempotentSubmit(async () => {
    retryAfterAttempts++;
    if (retryAfterAttempts === 1) throw new ProviderError('HTTP 409', 409, 'request_in_progress', 'api', 60);
    return { task_id: 'recovered_retry_after' };
  }, controller.signal, { enabled: true });
  const elapsedMs = Date.now() - startedAt;
  assert.deepEqual(retryAfterRecovered, { task_id: 'recovered_retry_after' });
  assert.equal(retryAfterAttempts, 2);
  assert.ok(elapsedMs >= 45, `Expected retryAfterMs wait (~60ms), got ${elapsedMs}ms`);

  let disabledAttempts = 0;
  await assert.rejects(
    retryIdempotentSubmit(async () => {
      disabledAttempts++;
      throw new TypeError('terminated');
    }, controller.signal, { enabled: false, baseDelayMs: 1 }),
    /terminated/,
  );
  assert.equal(disabledAttempts, 1);

  let reusedKeyAttempts = 0;
  await assert.rejects(
    retryIdempotentSubmit(async () => {
      reusedKeyAttempts++;
      throw new ProviderError('HTTP 409', 409, 'idempotency_key_reused', 'api');
    }, controller.signal, { enabled: true, baseDelayMs: 1 }),
    /HTTP 409/,
  );
  assert.equal(reusedKeyAttempts, 1);
});

test('mediaGenerationError accurately classifies shutdown aborts, terminated network drops, local runtime missing, and account sign-out', () => {
  const abortErr = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
  assert.equal(mediaGenerationError(abortErr, 'polling'), 'WORKER_INTERRUPTED');
  assert.equal(mediaGenerationError(abortErr, 'saving'), 'WORKER_INTERRUPTED');
  assert.equal(mediaGenerationErrorCategory('WORKER_INTERRUPTED', 'interrupted'), 'client_interrupted');

  assert.equal(mediaGenerationError(new Error('Worker stopped: gateway closed'), 'polling'), 'WORKER_INTERRUPTED');
  assert.equal(mediaGenerationError(new Error('Worker interrupted: cancel status poll failed'), 'polling'), 'WORKER_INTERRUPTED');

  assert.equal(mediaGenerationError(new TypeError('terminated'), 'polling'), 'NETWORK_ERROR');
  assert.equal(
    mediaGenerationError(new TypeError('fetch failed', { cause: Object.assign(new Error('tls'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' }) }), 'polling'),
    'NETWORK_ERROR',
  );
  assert.equal(mediaGenerationErrorCategory('NETWORK_ERROR', 'polling'), 'network_download');

  // Unrelated "terminated" substrings (e.g. JSON syntax error) must NOT be misclassified as NETWORK_ERROR.
  assert.notEqual(mediaGenerationError(new SyntaxError('Unterminated string in JSON at position 42'), 'polling'), 'NETWORK_ERROR');
  assert.notEqual(mediaGenerationError(new Error('subscription terminated'), 'submitting'), 'NETWORK_ERROR');

  assert.equal(
    mediaGenerationError(new Error('ASSET_MEDIA_RUNTIME_NOT_READY: ffmpeg is unavailable. Prepare this installation'), 'precheck'),
    'SAVE_UNAVAILABLE',
  );
  assert.equal(
    mediaGenerationError(new Error('NATIVE_RUNTIME_NOT_READY: media runtime is not installed'), 'precheck'),
    'SAVE_UNAVAILABLE',
  );
  assert.equal(mediaGenerationErrorCategory('SAVE_UNAVAILABLE', 'precheck'), 'local_storage');

  assert.equal(
    mediaGenerationError(new Error('OpenDesign account sign-in was rejected or signed out; sign in again'), 'precheck'),
    'AUTH_REJECTED',
  );
  assert.equal(mediaGenerationErrorCategory('AUTH_REJECTED', 'precheck'), 'auth_credential');
});

test('gateway.close() during active polling records failure_phase=interrupted and error_code=WORKER_INTERRUPTED', () => fixture(async store => {
  const { tracking, events } = fakeTracker();
  let pollStarted!: () => void;
  const pollGate = new Promise<void>(resolve => { pollStarted = resolve; });

  const fetcher = (async (input: any, init: any = {}) => {
    const url = String(input), method = (init.method ?? 'GET').toUpperCase();
    if (url.endsWith('/api/v1/media/models?include_audio=true')) {
      return Response.json({ models: [{ model: 'gpt-image-2.6-flare', kind: 'image', enabled: true, capabilities: {} }] });
    }
    if (method === 'POST' && url.endsWith('/api/v1/media/images/generations')) {
      return Response.json({ task_id: 'img_task_shutdown_1', status: 'queued' });
    }
    if (method === 'GET' && url.includes('/api/v1/media/images/tasks/img_task_shutdown_1')) {
      pollStarted();
      return await new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal.reason ?? Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      });
    }
    throw new Error(`Unexpected fetch ${method} ${url}`);
  }) as typeof fetch;

  const gateway = new ModelGateway(store, { tracking, fetcher, detect: async () => [], pollMs: 1 });
  await gateway.configureProvider('opendesign', { apiKey: 'od-key-1', baseUrl: 'https://cloud.example' });
  await gateway.listModels({ provider: 'opendesign', refresh: true });

  const job = await gateway.submit({
    library: {},
    modality: 'image',
    model: 'opendesign:gpt-image-2.6-flare',
    prompt: 'A quiet harbor',
  });
  await gateway.tick();
  await pollGate;
  await gateway.close();
  await tracking.flush();

  const failed = await gateway.getJob(job.id);
  assert.equal(failed.state, 'failed');
  const result = events.find(e => e.event === 'media_generation_result' && e.properties.job_id === job.id);
  assert.ok(result, 'Expected media_generation_result event');
  assert.equal(result.properties.job_state, 'failed');
  assert.equal(result.properties.failure_phase, 'interrupted');
  assert.equal(result.properties.error_code, 'WORKER_INTERRUPTED');
  assert.equal(result.properties.error_category, 'client_interrupted');
}));

test('gateway.close() during saving records WORKER_INTERRUPTED instead of SAVE_FAILED and keeps savePending', () => fixture(async store => {
  const { tracking, events } = fakeTracker();
  let saveStarted!: () => void;
  const saveGate = new Promise<void>(resolve => { saveStarted = resolve; });

  const gateway = new ModelGateway(store, {
    tracking,
    detect: async () => [{ id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'ready' }],
    codex: async () => png1x1,
  });
  const origPrepare = (gateway as any).prepareOutput.bind(gateway);
  (gateway as any).prepareOutput = async (...args: any[]) => {
    saveStarted();
    await delay(500);
    return origPrepare(...args);
  };

  const job = await gateway.submit({
    library: {},
    modality: 'image',
    model: 'codex:image-generation',
    prompt: 'A pixel lighthouse',
  });
  await gateway.tick();
  await saveGate;
  await gateway.close();
  await tracking.flush();

  const failed = await gateway.getJob(job.id);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.savePending, true);
  const result = events.find(e => e.event === 'media_generation_result' && e.properties.job_id === job.id);
  assert.ok(result, 'Expected media_generation_result event');
  assert.equal(result.properties.failure_phase, 'interrupted');
  assert.equal(result.properties.error_code, 'WORKER_INTERRUPTED');
  assert.equal(result.properties.error_category, 'client_interrupted');
}));

test('cancelPoll tolerates transient job-read hiccups without aborting a running job', () => fixture(async store => {
  const gateway = new ModelGateway(store, {
    detect: async () => [{ id: 'codex', label: 'Codex', installed: true, authenticated: true, imageGeneration: true, available: true, reason: 'ready' }],
    codex: async (_prompt, _dir, signal) => {
      await delay(1250, undefined, { signal });
      return png1x1;
    },
  });
  try {
    const job = await gateway.submit({
      library: {},
      modality: 'image',
      model: 'codex:image-generation',
      prompt: 'A resilient lantern',
    });
    const origGetJob = gateway.getJob.bind(gateway);
    let injectedFailures = 0;
    let firstPollSeen = false;
    gateway.getJob = async (id: string) => {
      // Inject 2 transient EBUSY/read errors during active cancelPoll ticks without breaking the job.
      if (id === job.id && gateway.active.has(job.id) && firstPollSeen && injectedFailures < 2) {
        injectedFailures++;
        throw new Error('Model gateway data is unreadable');
      }
      if (id === job.id && gateway.active.has(job.id)) firstPollSeen = true;
      return origGetJob(id);
    };
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    gateway.getJob = origGetJob;

    assert.equal(injectedFailures, 2, 'Expected cancelPoll to encounter and survive 2 transient errors');
    const finished = await gateway.getJob(job.id);
    assert.equal(finished.state, 'completed', finished.error);
  } finally {
    await gateway.close();
  }
}));

test('pre-queue local checks reject >450-char SFX prompts and music voice params with OPTIONS_INVALID before queueing', () => fixture(async store => {
  const { tracking, events } = fakeTracker();
  let postCount = 0;
  const fetcher = (async (input: any, init: any = {}) => {
    const url = String(input), method = (init.method ?? 'GET').toUpperCase();
    if (url.endsWith('/api/v1/media/models?include_audio=true')) {
      return Response.json({
        models: [
          { model: 'elevenlabs-sound-v3', kind: 'audio_sound_effects', enabled: true, capabilities: {} },
          { model: 'elevenlabs-music-v2', kind: 'audio_music', enabled: true, capabilities: {} },
        ],
      });
    }
    if (method === 'POST') postCount++;
    throw new Error(`Unexpected fetch ${method} ${url}`);
  }) as typeof fetch;

  const gateway = new ModelGateway(store, { tracking, fetcher, detect: async () => [] });
  gateway.account = await seedSignedInAccount(store.directory, fetcher);
  try {
    await gateway.account.models(true);

    await assert.rejects(
      gateway.submit({
        library: {},
        modality: 'audio',
        model: 'account:elevenlabs-sound-v3',
        prompt: 'a'.repeat(451),
      }),
      /at most 450 characters/,
    );

    await assert.rejects(
      gateway.submit({
        library: {},
        modality: 'audio',
        model: 'account:elevenlabs-music-v2',
        prompt: 'Warm acoustic guitar',
        parameters: { voice: 'narrator' },
      }),
      /Unsupported account model parameter/,
    );

    await tracking.flush();
    assert.equal(postCount, 0);
    assert.equal((await gateway.listJobs()).length, 0);
    const rejections = events.filter(e => e.event === 'media_generation_rejected');
    assert.equal(rejections.length, 2);
    for (const rej of rejections) {
      assert.equal(rej.properties.rejection_reason, 'OPTIONS_INVALID');
      assert.equal(rej.properties.rejection_category, 'client_validation');
    }
    assert.equal(events.filter(e => e.event === 'media_generation_result').length, 0);
  } finally {
    await gateway.close();
  }
}));

test('idempotent submitting POST retries once on pre-response network drop with the same Idempotency-Key (account + opendesign)', () => fixture(async store => {
  const accountKeys: string[] = [];
  let accountPostAttempts = 0;
  const accountFetcher = (async (input: any, init: any = {}) => {
    const url = String(input), method = (init.method ?? 'GET').toUpperCase();
    if (url.endsWith('/api/v1/media/models?include_audio=true')) {
      return Response.json({ models: [{ model: 'gpt-image-2.6-flare', kind: 'image', enabled: true, capabilities: {} }] });
    }
    if (method === 'POST' && url.endsWith('/api/v1/media/images/generations')) {
      accountPostAttempts++;
      accountKeys.push(new Headers(init.headers).get('Idempotency-Key') ?? '');
      if (accountPostAttempts === 1) throw new TypeError('terminated');
      return Response.json({ task_id: 'img_retry_1', status: 'queued' });
    }
    if (method === 'GET' && url.includes('/api/v1/media/images/tasks/img_retry_1')) {
      return Response.json({
        task_id: 'img_retry_1',
        model: 'gpt-image-2.6-flare',
        status: 'succeeded',
        assets: [{ status: 'ready', asset_id: 'asset_retry_1', url: 'https://cdn.example/out.png', mime_type: 'image/png', size_bytes: png1x1.length }],
      });
    }
    if (url === 'https://cdn.example/out.png') {
      return new Response(png1x1, { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    throw new Error(`Unexpected account fetch ${method} ${url}`);
  }) as typeof fetch;

  const gateway = new ModelGateway(store, {
    fetcher: accountFetcher,
    download: async () => png1x1,
    detect: async () => [],
    pollMs: 1,
  });
  gateway.account = await seedSignedInAccount(store.directory, accountFetcher);
  try {
    await gateway.account.models(true);
    const job = await gateway.submit({
      library: {},
      modality: 'image',
      model: 'account:gpt-image-2.6-flare',
      prompt: 'Retry submit test',
    });
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    const finished = await gateway.getJob(job.id);
    assert.equal(finished.state, 'completed', finished.error);
    assert.equal(accountPostAttempts, 2);
    assert.equal(accountKeys[0], job.id);
    assert.equal(accountKeys[1], job.id);
  } finally {
    await gateway.close();
  }

  // OpenDesign Cloud key path: official productionApi retries transient drop + 409 request_in_progress,
  // while custom third-party Cloud origins are NEVER auto-retried.
  const cloudKeys: string[] = [];
  let cloudPostAttempts = 0;
  const cloudFetcher = (async (input: any, init: any = {}) => {
    const url = String(input), method = (init.method ?? 'GET').toUpperCase();
    if (url.endsWith('/api/v1/media/models?include_audio=true')) {
      return Response.json({ models: [{ model: 'gpt-image-2.6-flare', kind: 'image', enabled: true, capabilities: {} }] });
    }
    if (method === 'POST' && url.endsWith('/api/v1/media/images/generations')) {
      cloudPostAttempts++;
      cloudKeys.push(new Headers(init.headers).get('Idempotency-Key') ?? '');
      if (url.startsWith('https://custom-proxy.example')) {
        throw new TypeError('terminated');
      }
      if (cloudPostAttempts === 1) throw new TypeError('terminated');
      if (cloudPostAttempts === 2) {
        return new Response(JSON.stringify({ error: 'request_in_progress' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
        });
      }
      return Response.json({ task_id: 'cloud_retry_1', status: 'queued' });
    }
    if (method === 'GET' && url.includes('/api/v1/media/images/tasks/cloud_retry_1')) {
      return Response.json({ task_id: 'cloud_retry_1', status: 'succeeded', assets: [{ url: 'https://cdn.example/cloud.png' }] });
    }
    throw new Error(`Unexpected cloud fetch ${method} ${url}`);
  }) as typeof fetch;

  const cloudGateway = new ModelGateway(store, {
    fetcher: cloudFetcher,
    download: async () => png1x1,
    detect: async () => [],
    pollMs: 1,
  });
  try {
    await cloudGateway.configureProvider('opendesign', { apiKey: 'od-key-retry', baseUrl: productionApi });
    await cloudGateway.listModels({ provider: 'opendesign', refresh: true });
    const job = await cloudGateway.submit({
      library: {},
      modality: 'image',
      model: 'opendesign:gpt-image-2.6-flare',
      prompt: 'Official Cloud retry submit test',
    });
    await cloudGateway.tick();
    await Promise.all([...cloudGateway.active.values()].map(task => task.done));
    const finished = await cloudGateway.getJob(job.id);
    assert.equal(finished.state, 'completed', finished.error);
    assert.equal(cloudPostAttempts, 3);
    assert.deepEqual(cloudKeys, [job.id, job.id, job.id]);

    // Custom third-party origin must NOT retry POST (zero risk of double-billing non-idempotent proxy).
    cloudPostAttempts = 0;
    await cloudGateway.configureProvider('opendesign', { apiKey: 'od-key-custom', baseUrl: 'https://custom-proxy.example' });
    await cloudGateway.listModels({ provider: 'opendesign', refresh: true });
    const customJob = await cloudGateway.submit({
      library: {},
      modality: 'image',
      model: 'opendesign:gpt-image-2.6-flare',
      prompt: 'Custom proxy no-retry test',
    });
    await cloudGateway.tick();
    await Promise.all([...cloudGateway.active.values()].map(task => task.done));
    const customFailed = await cloudGateway.getJob(customJob.id);
    assert.equal(customFailed.state, 'failed');
    assert.equal(cloudPostAttempts, 1);
  } finally {
    await cloudGateway.close();
  }
}));

function buildPngChunk(type: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length, 0);
  header.write(type, 4, 'ascii');
  const body = Buffer.concat([header.subarray(4), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([header, data, crc]);
}

function buildCustomPng(opts: { interlace?: number; filterByte?: number; extraChunks?: Buffer[] } = {}): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = opts.interlace ?? 0;
  const rawScanline = Buffer.from([opts.filterByte ?? 0, 255, 0, 0]);
  const idat = deflateSync(rawScanline);
  return Buffer.concat([
    sig,
    buildPngChunk('IHDR', ihdr),
    ...(opts.extraChunks ?? []),
    buildPngChunk('IDAT', idat),
    buildPngChunk('IEND', Buffer.alloc(0)),
  ]);
}

test('probeLibraryMedia fast-paths only canonical static non-interlaced PNG and defers JPEG/WebP/GIF/APNG/interlaced/corrupt files to ffmpeg', () => fixture(async store => {
  const pngFile = path.join(store.directory, 'ok.png');
  const jpgFile = path.join(store.directory, 'ok.jpg');
  const webpFile = path.join(store.directory, 'ok.webp');
  const gifFile = path.join(store.directory, 'ok.gif');
  const truncatedPng = path.join(store.directory, 'truncated.png');

  const pngGen = await execute(verificationBinaries().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=20x14', '-frames:v', '1', '-y', pngFile], store.directory, 20_000);
  assert.equal(pngGen.code, 0, pngGen.stderr);
  const validPngBytes = await readFile(pngFile);
  const jpgGen = await execute(verificationBinaries().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=16x12', '-frames:v', '1', '-y', jpgFile], store.directory, 20_000);
  assert.equal(jpgGen.code, 0, jpgGen.stderr);
  const validJpgBytes = await readFile(jpgFile);
  await writeFile(webpFile, webp1x1);
  await writeFile(gifFile, gif1x1);
  await writeFile(truncatedPng, validPngBytes.subarray(0, 40));

  // Strict fast-path rejections (all return undefined so ffprobe + ffmpeg -err_detect explode decides)
  assert.equal(await probeStaticImageBuffer(Buffer.concat([validPngBytes, Buffer.from('polyglot')]), validPngBytes.length + 8), undefined);
  const badCrcPng = Buffer.from(validPngBytes);
  badCrcPng[badCrcPng.length - 1] ^= 0xff;
  assert.equal(await probeStaticImageBuffer(badCrcPng, badCrcPng.length), undefined);
  // Interlaced PNG, APNG (acTL chunk), and invalid PNG filter byte (>4) must all defer to ffmpeg
  const interlacedPng = buildCustomPng({ interlace: 1 });
  assert.equal(await probeStaticImageBuffer(interlacedPng, interlacedPng.length), undefined);
  const apng = buildCustomPng({ extraChunks: [buildPngChunk('acTL', Buffer.alloc(8))] });
  assert.equal(await probeStaticImageBuffer(apng, apng.length), undefined);
  const badFilterPng = buildCustomPng({ filterByte: 9 });
  assert.equal(await probeStaticImageBuffer(badFilterPng, badFilterPng.length), undefined);
  // JPEG, WebP, and GIF all defer to ffprobe/ffmpeg so corrupt bitstreams can never slip past decoding
  assert.equal(await probeStaticImageBuffer(validJpgBytes, validJpgBytes.length), undefined);
  assert.equal(await probeStaticImageBuffer(webp1x1, webp1x1.length), undefined);
  assert.equal(await probeStaticImageBuffer(gif1x1, gif1x1.length), undefined);

  // Canonical static PNG probes cleanly even with missing ffprobe/ffmpeg
  const origProbe = process.env.HYPERFRAMES_FFPROBE_PATH;
  const origFfmpeg = process.env.HYPERFRAMES_FFMPEG_PATH;
  process.env.HYPERFRAMES_FFPROBE_PATH = path.join(store.directory, 'missing-ffprobe');
  process.env.HYPERFRAMES_FFMPEG_PATH = path.join(store.directory, 'missing-ffmpeg');
  try {
    assert.deepEqual(await probeLibraryMedia(pngFile), { modality: 'image', mimeType: 'image/png', extension: 'png', bytes: validPngBytes.length, width: 20, height: 14 });
  } finally {
    if (origProbe === undefined) delete process.env.HYPERFRAMES_FFPROBE_PATH; else process.env.HYPERFRAMES_FFPROBE_PATH = origProbe;
    if (origFfmpeg === undefined) delete process.env.HYPERFRAMES_FFMPEG_PATH; else process.env.HYPERFRAMES_FFMPEG_PATH = origFfmpeg;
  }

  // JPEG, WebP, GIF still probe cleanly through ffprobe/ffmpeg, while truncated PNG fails.
  const probedJpg = await probeLibraryMedia(jpgFile);
  assert.equal(probedJpg.mimeType, 'image/jpeg');
  assert.equal(probedJpg.width, 16);
  assert.equal(probedJpg.height, 12);
  assert.deepEqual(await probeLibraryMedia(webpFile), { modality: 'image', mimeType: 'image/webp', extension: 'webp', bytes: webp1x1.length, width: 1, height: 1 });
  assert.deepEqual(await probeLibraryMedia(gifFile), { modality: 'image', mimeType: 'image/gif', extension: 'gif', bytes: gif1x1.length, width: 1, height: 1 });
  await assert.rejects(probeLibraryMedia(truncatedPng), /not readable|could not be decoded|Unsupported media type/);
}));

test('installProjectOutputFile handles EXDEV atomic staging, EPERM no-link FS, EEXIST verification, and symlink refusal', () => fixture(async store => {
  const srcDir = path.join(store.directory, 'src');
  const dstDir = path.join(store.directory, 'dst');
  await mkdir(srcDir, { recursive: true });
  await mkdir(dstDir, { recursive: true });
  const snapshot = path.join(srcDir, 'snap.png');
  await writeFile(snapshot, png1x1);
  const sha256 = createHash('sha256').update(png1x1).digest('hex');

  // 1. Cross-device EXDEV on snapshot -> target stages onto dstDir and links atomically without leftover temp files.
  const exdevTarget = path.join(dstDir, 'exdev.png');
  const exdevLink = (async (from: any, to: any) => {
    if (path.dirname(String(from)) !== path.dirname(String(to))) {
      throw Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' });
    }
    return link(from, to);
  }) as typeof link;
  await installProjectOutputFile(snapshot, exdevTarget, { bytes: png1x1.length, sha256 }, exdevLink);
  assert.deepEqual(await readFile(exdevTarget), png1x1);
  assert.deepEqual(await readdir(dstDir), ['exdev.png']);

  // 2. Idempotent EEXIST with identical bytes succeeds; modified bytes refuse overwrite.
  await installProjectOutputFile(snapshot, exdevTarget, { bytes: png1x1.length, sha256 }, exdevLink);
  await writeFile(exdevTarget, Buffer.from('user-edited'));
  await assert.rejects(
    installProjectOutputFile(snapshot, exdevTarget, { bytes: png1x1.length, sha256 }, exdevLink),
    /refusing to overwrite/,
  );

  // 3. Symlink at target is refused.
  const linkTarget = path.join(dstDir, 'sym.png');
  await symlink(snapshot, linkTarget);
  await assert.rejects(
    installProjectOutputFile(snapshot, linkTarget, { bytes: png1x1.length, sha256 }, exdevLink),
  );

  // 4. EPERM & ENOTSUP (filesystems without hardlink support, e.g. macOS exFAT) fall back to O_CREAT|O_EXCL|O_NOFOLLOW write.
  const epermTarget = path.join(dstDir, 'eperm.png');
  const epermLink = (async () => {
    throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
  }) as typeof link;
  await installProjectOutputFile(snapshot, epermTarget, { bytes: png1x1.length, sha256 }, epermLink);
  assert.deepEqual(await readFile(epermTarget), png1x1);

  const enotsupTarget = path.join(dstDir, 'enotsup.png');
  const enotsupLink = (async () => {
    throw Object.assign(new Error('ENOTSUP: operation not supported'), { code: 'ENOTSUP' });
  }) as typeof link;
  await installProjectOutputFile(snapshot, enotsupTarget, { bytes: png1x1.length, sha256 }, enotsupLink);
  assert.deepEqual(await readFile(enotsupTarget), png1x1);
}));

test('account postMedia retries mid-body terminated stream drop with same Idempotency-Key and opendesign enforces pre-queue checks', () => fixture(async store => {
  const keys: string[] = [];
  let postAttempts = 0;
  const fetcher = (async (input: any, init: any = {}) => {
    const url = String(input), method = (init.method ?? 'GET').toUpperCase();
    if (url.endsWith('/api/v1/media/models?include_audio=true')) {
      return Response.json({
        models: [
          { model: 'gpt-image-2.6-flare', kind: 'image', enabled: true, capabilities: {} },
          { model: 'elevenlabs-sound-v3', kind: 'audio_sound_effects', enabled: true, capabilities: {} },
          { model: 'elevenlabs-music-v2', kind: 'audio_music', enabled: true, capabilities: {} },
          { model: 'magi-2', kind: 'video', enabled: true, capabilities: {} },
        ],
      });
    }
    if (method === 'POST' && url.endsWith('/api/v1/media/images/generations')) {
      postAttempts++;
      keys.push(new Headers(init.headers).get('Idempotency-Key') ?? '');
      if (postAttempts === 1) {
        // Simulate HTTP 200 headers received, then undici `TypeError('terminated')` mid-body.
        const brokenStream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"task_id":'));
            controller.error(new TypeError('terminated'));
          },
        });
        return new Response(brokenStream, { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return Response.json({ task_id: 'img_midbody_1', status: 'queued' });
    }
    if (method === 'GET' && url.includes('/api/v1/media/images/tasks/img_midbody_1')) {
      return Response.json({
        task_id: 'img_midbody_1',
        model: 'gpt-image-2.6-flare',
        status: 'succeeded',
        assets: [{ status: 'ready', asset_id: 'asset_mid_1', url: 'https://cdn.example/mid.png', mime_type: 'image/png', size_bytes: png1x1.length }],
      });
    }
    if (url === 'https://cdn.example/mid.png') {
      return new Response(png1x1, { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    throw new Error(`Unexpected fetch ${method} ${url}`);
  }) as typeof fetch;

  const gateway = new ModelGateway(store, { fetcher, detect: async () => [], pollMs: 1 });
  gateway.account = await seedSignedInAccount(store.directory, fetcher);
  try {
    await gateway.account.models(true);
    const job = await gateway.submit({
      library: {},
      modality: 'image',
      model: 'account:gpt-image-2.6-flare',
      prompt: 'Mid-body stream drop retry',
    });
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    const finished = await gateway.getJob(job.id);
    assert.equal(finished.state, 'completed', finished.error);
    assert.equal(postAttempts, 2);
    assert.equal(keys[0], job.id);
    assert.equal(keys[1], job.id);

    // OpenDesign Cloud pre-queue parity checks
    await gateway.configureProvider('opendesign', { apiKey: 'od-key-parity', baseUrl: 'https://cloud.example' });
    await gateway.listModels({ provider: 'opendesign', refresh: true });
    await assert.rejects(
      gateway.submit({ library: {}, modality: 'audio', model: 'opendesign:elevenlabs-sound-v3', prompt: 'z'.repeat(451) }),
      /at most 450 characters/,
    );
    await assert.rejects(
      gateway.submit({ library: {}, modality: 'audio', model: 'opendesign:elevenlabs-music-v2', prompt: 'Calm synth', parameters: { voice: 'narrator' } }),
      /only supported for speech/,
    );
    await assert.rejects(
      gateway.submit({ library: {}, modality: 'video', model: 'opendesign:magi-2', prompt: 'Ocean', parameters: { generate_audio: 'yes' } }),
      /generate_audio must be boolean/,
    );
  } finally {
    await gateway.close();
  }
}));

test('account sign-out between queue and precheck attributes failure as AUTH_REJECTED instead of PROVIDER_UNAVAILABLE', () => fixture(async store => {
  const { tracking, events } = fakeTracker();
  const fetcher = (async (input: any) => {
    const url = String(input);
    if (url.endsWith('/api/v1/media/models?include_audio=true')) {
      return Response.json({ models: [{ model: 'gpt-image-2.6-flare', kind: 'image', enabled: true, capabilities: {} }] });
    }
    throw new Error(`Unexpected fetch ${url}`);
  }) as typeof fetch;

  const gateway = new ModelGateway(store, { tracking, fetcher, detect: async () => [] });
  gateway.account = await seedSignedInAccount(store.directory, fetcher);
  try {
    await gateway.account.models(true);
    const job = await gateway.submit({
      library: {},
      modality: 'image',
      model: 'account:gpt-image-2.6-flare',
      prompt: 'Signed out before run',
    });

    // Simulate signing out before the worker runs precheck.
    await writeFile(path.join(gateway.account.home, 'config.json'), JSON.stringify({ profiles: {} }));
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    await tracking.flush();

    const failed = await gateway.getJob(job.id);
    assert.equal(failed.state, 'failed');
    const result = events.find(e => e.event === 'media_generation_result' && e.properties.job_id === job.id);
    assert.ok(result, 'Expected media_generation_result event');
    assert.equal(result.properties.failure_phase, 'precheck');
    assert.equal(result.properties.error_code, 'AUTH_REJECTED');
    assert.equal(result.properties.error_category, 'auth_credential');
  } finally {
    await gateway.close();
  }
}));

test('account HTTP 400 invalid_request distinguishes model_unavailable (evicting cache + PROVIDER_UNAVAILABLE) from model_edits_unsupported', () => fixture(async store => {
  const { tracking, events } = fakeTracker();
  let mode: 'unavailable' | 'edits_unsupported' = 'unavailable';
  const fetcher = (async (input: any, init: any = {}) => {
    const url = String(input);
    if (url.endsWith('/api/v1/media/models?include_audio=true')) {
      return Response.json({
        models: [
          { model: 'magi-2', kind: 'video', enabled: true, capabilities: { durations: [4, 5], resolutions: ['1080p'] } },
          { model: 'wan-2.7', kind: 'video', enabled: true, capabilities: { durations: [5], resolutions: ['720p'] } },
        ],
      });
    }
    if ((init.method ?? 'GET').toUpperCase() === 'POST' && url.endsWith('/api/v1/media/videos/tasks')) {
      const message = mode === 'unavailable' ? 'unknown or unavailable model' : 'model does not support image edits';
      return new Response(JSON.stringify({
        error: 'invalid_request',
        issues: [{ path: 'model', message }],
      }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`Unexpected fetch ${url}`);
  }) as typeof fetch;

  const gateway = new ModelGateway(store, { tracking, fetcher, detect: async () => [], pollMs: 1 });
  gateway.account = await seedSignedInAccount(store.directory, fetcher);
  try {
    await gateway.account.models(true);
    assert.equal((await gateway.models()).some(m => m.id === 'account:magi-2'), true);

    // 1) Operation mismatch on `path=model` must NOT evict the model or claim it was delisted.
    mode = 'edits_unsupported';
    const opJob = await gateway.submit({ library: {}, modality: 'video', model: 'account:wan-2.7', prompt: 'Ocean waves' });
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    const opFailed = await gateway.getJob(opJob.id);
    assert.equal(opFailed.state, 'failed');
    assert.equal(opFailed.error, 'This model does not support image editing.');
    assert.equal(opFailed.errorCode, 'INVALID_REQUEST');
    assert.equal((await gateway.models()).some(m => m.id === 'account:wan-2.7'), true);

    // 2) Confirmed `unknown or unavailable model` attributes PROVIDER_UNAVAILABLE and evicts cache.
    mode = 'unavailable';
    const job = await gateway.submit({
      library: {},
      modality: 'video',
      model: 'account:magi-2',
      prompt: 'Ocean waves',
    });
    await gateway.tick();
    await Promise.all([...gateway.active.values()].map(task => task.done));
    await tracking.flush();

    const failed = await gateway.getJob(job.id);
    assert.equal(failed.state, 'failed');
    assert.equal(failed.error, 'This model is no longer available on OpenDesign. Refresh models or choose another model.');
    assert.equal(failed.errorCode, 'PROVIDER_UNAVAILABLE');
    const result = events.find(e => e.event === 'media_generation_result' && e.properties.job_id === job.id);
    assert.equal(result?.properties.error_code, 'PROVIDER_UNAVAILABLE');
    assert.equal(result?.properties.error_category, 'provider_unavailable');
    assert.equal((await gateway.models()).some(m => m.id === 'account:magi-2'), false);
    assert.equal((await gateway.models()).some(m => m.id === 'account:wan-2.7'), true);
  } finally {
    await gateway.close();
  }
}));
