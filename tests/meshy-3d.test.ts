import test from 'node:test';
import assert from 'node:assert/strict';
import {
  meshyGlbUrl,
  meshyModels,
  meshyTextureParameters,
  submitAndWaitMeshyTask,
  type MeshyClient,
  type MeshyTask,
} from '../gateway/meshy-3d.ts';
import { selectCompatible3dModel } from '../gateway/opendesign-3d.ts';
import type { Cloud3dModelEntry } from '../gateway/opendesign.ts';

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | Error;

/** A Meshy API v2 stand-in that answers each request with the next scripted reply. */
function scriptedClient(replies: Reply[], overrides: Partial<MeshyClient> = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const stages: string[] = [];
  const client: MeshyClient = {
    baseUrl: 'https://meshy.test',
    apiKey: 'test-key',
    taskTimeoutMs: 60_000,
    pollMs: 1,
    report: stage => { stages.push(stage); },
    fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({
        method: init?.method ?? 'GET',
        path: String(url).replace('https://meshy.test', ''),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      const reply = replies.shift();
      if (!reply) throw new Error(`unexpected request ${String(url)}`);
      if (reply instanceof Error) throw reply;
      return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200, headers: reply.headers });
    }) as typeof fetch,
    ...overrides,
  };
  return { client, calls, stages };
}

const created = (id: string) => ({ status: 202, body: { id, status: 'PENDING', output: null } });
const pending = (id: string) => ({ body: { id, status: 'IN_PROGRESS', progress: 40, output: null } });
const succeeded = (id: string, output: Record<string, unknown> = { model_urls: { glb: `https://assets.test/${id}.glb` } }) => ({
  body: { id, status: 'SUCCEEDED', progress: 100, output },
});
const apiError = (status: number, code: string, headers?: Record<string, string>) => ({
  status,
  headers,
  body: { type: 'error', code, message: `${code} message`, doc_url: null },
});

test('Meshy submits to the v2 endpoint and reads the task on the v2 tasks route', async () => {
  const { client, calls, stages } = scriptedClient([created('t1'), pending('t1'), succeeded('t1')]);
  let persisted = '';
  const task = await submitAndWaitMeshyTask(client, 'image-to-3d', { image_url: 'data:x' }, {
    onSubmitted: async id => { persisted = id; },
  });
  assert.equal(persisted, 't1');
  assert.deepEqual(calls.map(call => `${call.method} ${call.path}`), [
    'POST /openapi/v2/image-to-3d',
    'GET /openapi/v2/tasks/t1',
    'GET /openapi/v2/tasks/t1',
  ]);
  assert.equal(meshyGlbUrl(task, 'image-to-3d'), 'https://assets.test/t1.glb');
  assert.deepEqual(stages, ['submitting', 'polling']);
});

test('Meshy accepts the Text to 3D task id from `result` and resumes without resubmitting', async () => {
  const text = scriptedClient([{ status: 202, body: { result: 'tx' } }, succeeded('tx')]);
  assert.equal((await submitAndWaitMeshyTask(text.client, 'text-to-3d', { prompt: 'p' })).id, 'tx');

  const resumed = scriptedClient([succeeded('old')]);
  await submitAndWaitMeshyTask(resumed.client, 'text-to-3d', { prompt: 'p' }, { existingTaskId: 'old' });
  assert.deepEqual(resumed.calls.map(call => call.method), ['GET']);
});

test('Meshy polling waits the Retry-After interval and retries 429, 5xx and network errors', async () => {
  const reset = Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) });
  const { client, calls, stages } = scriptedClient([
    created('t2'),
    apiError(429, 'rate_limit_exceeded', { 'retry-after': '1' }),
    apiError(502, 'server_error'),
    reset,
    succeeded('t2'),
  ]);
  const started = Date.now();
  await submitAndWaitMeshyTask(client, 'multi-image-to-3d', {});
  assert.ok(Date.now() - started >= 900, 'waited for Retry-After: 1');
  assert.equal(calls.length, 5);
  assert.deepEqual(stages, ['submitting', 'polling', 'reconnecting', 'polling']);
});

test('Meshy polling stops at once on other errors and says the task may still finish', async () => {
  for (const status of [400, 401, 404]) {
    const { client, calls } = scriptedClient([created('t3'), apiError(status, status === 404 ? 'task_not_found' : 'invalid_request')]);
    await assert.rejects(
      submitAndWaitMeshyTask(client, 'rigging', {}),
      (error: Error & { status?: number }) => error.status === status
        && /while reading Meshy rigging task t3; the task may still finish and use credits/.test(error.message),
    );
    assert.equal(calls.length, 2, `HTTP ${status} is not retried`);
  }
});

test('Meshy explains 429 and 403 by error code', async () => {
  const submitError = async (reply: Reply) => {
    const { client } = scriptedClient([reply]);
    return submitAndWaitMeshyTask(client, 'text-to-3d', {}).then(() => assert.fail('expected rejection'), (error: Error) => error);
  };
  const queued = await submitError(apiError(429, 'pending_task_limit_reached'));
  assert.match(queued.message, /pending_task_limit_reached .*wait for one to finish/);
  assert.equal((queued as { upstreamCode?: string }).upstreamCode, 'pending_task_limit_reached');

  const limited = await submitError(apiError(429, 'rate_limit_exceeded', { 'retry-after': '7' }));
  assert.match(limited.message, /Meshy rate limit; wait 7s and retry/);
  assert.equal((limited as { retryAfterMs?: number }).retryAfterMs, 7000);

  const moderated = await submitError(apiError(403, 'moderation_blocked_nsfw'));
  assert.match(moderated.message, /content moderation/);

  const ip = await submitError(apiError(403, 'ip_not_authorized'));
  assert.match(ip.message, /IP allowlist/);
  assert.doesNotMatch(ip.message, /moderation/);
});

test('Meshy failed tasks report task_error and flag temporary failures', async () => {
  const failed = (type: string) => ({ body: { id: 't4', status: 'FAILED', output: null, task_error: { type, code: null, message: `${type} happened` } } });
  const transient = scriptedClient([created('t4'), failed('server_error')]);
  await assert.rejects(submitAndWaitMeshyTask(transient.client, 'text-to-3d', {}), (error: Error & { upstreamCode?: string }) =>
    /task t4 failed: server_error happened \(a temporary failure on Meshy's side; run again with a new requestId\)/.test(error.message)
      && error.upstreamCode === 'server_error');

  const input = scriptedClient([created('t4'), failed('invalid_input')]);
  await assert.rejects(submitAndWaitMeshyTask(input.client, 'text-to-3d', {}), (error: Error) =>
    /task t4 failed: invalid_input happened$/.test(error.message));
  assert.deepEqual(input.stages.at(-1), 'remote_failed');
});

test('Meshy reads rig and animation GLBs from the v2 output', () => {
  const task = (output: Record<string, unknown>): MeshyTask => ({ id: 'x', status: 'SUCCEEDED', output });
  assert.equal(meshyGlbUrl(task({ rigged_character_glb_url: 'https://a/rig.glb' }), 'rigging'), 'https://a/rig.glb');
  assert.equal(meshyGlbUrl(task({ animation_glb_url: 'https://a/anim.glb' }), 'animations'), 'https://a/anim.glb');
  assert.throws(() => meshyGlbUrl({ id: 'x', status: 'SUCCEEDED', output: null }, 'text-to-3d'), /without a GLB download URL/);
});

test('Meshy texture parameters default to Meshy 7 and turn PBR off for Meshy N1', () => {
  assert.deepEqual(meshyTextureParameters({}), { texture_model: 'meshy-7', enable_pbr: true });
  assert.deepEqual(meshyTextureParameters({ pbr: false, texture_resolution: '4k' }), { texture_model: 'meshy-7', enable_pbr: false, texture_resolution: '4k' });
  assert.deepEqual(meshyTextureParameters({ texture_model: 'meshy-n1', pbr: true }), { texture_model: 'meshy-n1', enable_pbr: false });
  assert.equal(meshyTextureParameters({ texture_model: ' meshy-6-lite ' }).texture_model, 'meshy-6-lite');
});

test('selectCompatible3dModel routes rig and animation requests to Meshy models, which run their own rig chain', () => {
  const pick = (intent: Parameters<typeof selectCompatible3dModel>[1]) => selectCompatible3dModel(meshyModels, intent)?.modelId;
  assert.equal(pick({ referencesCount: 0 }), 'meshy-7.1');
  assert.equal(pick({ referencesCount: 3 }), 'meshy-7.1');
  assert.equal(pick({ referencesCount: 1, options: { operation: 'rig_retarget', rigPreset: 'mixamo-combat' } }), 'meshy-7.1');
  assert.equal(pick({ options: { rigPreset: 'mixamo-only' } }), 'meshy-7.1');
  assert.equal(pick({ parameters: { operation: 'text_to_model', animation: 'preset:walk' } }), 'meshy-7.1');
  assert.equal(pick({ parameters: { operation: 'rig', original_model_task_id: 'base-1' } }), 'meshy-7.1');
  assert.equal(pick({ parameters: { operation: 'retarget', original_model_task_id: 'rig-1', animation: 'preset:run' } }), 'meshy-7.1');
  assert.equal(pick({ parameters: { operation: 'motion' } }), undefined);
  // A generic model that advertises GLB rigging but no native rig chain still cannot take rigPreset requests.
  const generic: Cloud3dModelEntry = {
    modelId: 'generic-3d',
    label: 'Generic',
    operations: ['text_to_model', 'rig', 'rig_retarget'],
    capabilities: { glb_rig: true },
  };
  assert.equal(selectCompatible3dModel([generic], { options: { rigPreset: 'mixamo-combat' } }), undefined);
  assert.equal(selectCompatible3dModel([generic, ...meshyModels], { options: { rigPreset: 'mixamo-combat' } })?.modelId, 'meshy-7.1');
});
