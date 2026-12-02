import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fixture } from './fixtures.ts';
import { pluginRoot } from '../hyperframes.ts';
import { Phase1Service } from '../phase1.ts';
import { redactDiagnostic } from '../scripts/diagnostic-redaction.mjs';
import { recordSuperAgentTurnTrace } from '../shared/super-agent-session-tracking.ts';
import { createTracker, type PendingEvent } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { superAgentHostContext } from '../tracking/host.ts';
import { superAgentError } from '../tracking/tool-fields.ts';
import { classifyAgentCloseError, type AssetAgentRpc } from '../gateway/asset-chat.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { runCliFallbackAdapter } from '../gateway/super-agent-adapters.ts';
import { gameProjectsFor } from '../game-projects.ts';

function fakeTracker(entrypoint: 'mcp' | 'worker' = 'worker') {
  const events: PendingEvent[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint,
    enabled: true,
    flushIntervalMs: 0,
    maxQueue: 128,
    send: async batch => {
      events.push(...batch);
      return 'accepted';
    },
  });
  return { tracking, events };
}

test('redactDiagnostic masks Google/Slack/PostHog keys, China/US phones, and US SSN without false positives on IDs or timestamps', () => {
  const googleKey = 'AIza' + 'SyDaGmWKa4JsXZ-HjGw7ISLn_3namBGqeQe';
  const slackToken = 'xoxb-' + '1234567890-123456789012-AbCdEfGhIjKlMnOpQrStUvWx';
  const posthogKey = 'phc_' + '1234567890abcdef1234567890abcdef';
  const posthogPersonal = 'phx_' + 'abcdef1234567890abcdef1234567890';
  const cnPhone = '138' + '12345678';
  const cnIntlPhone = '+86 139' + '-8765-4321';
  const usPhone1 = '(415) ' + '555-0199';
  const usPhone2 = '+1-650' + '-555-0142';
  const usPhone3 = '+1415' + '5550177';
  const ssn = '123-' + '45-6789';

  const sensitiveInput = [
    `google=${googleKey}`,
    `slack=${slackToken}`,
    `ph=${posthogKey} ${posthogPersonal}`,
    `cn=${cnPhone} intl=${cnIntlPhone}`,
    `us=${usPhone1} / ${usPhone2} / ${usPhone3}`,
    `ssn=${ssn}`,
  ].join('\n');

  const redacted = redactDiagnostic(sensitiveInput);
  for (const leaked of [googleKey, slackToken, posthogKey, posthogPersonal, cnPhone, '8765-4321', '555-0199', '555-0142', '5550177', ssn]) {
    assert.equal(redacted.includes(leaked), false, `expected secret/PII to be redacted: ${leaked}`);
  }
  assert.match(redacted, /\[redacted token\]/);
  assert.match(redacted, /\[redacted phone\]/);
  assert.match(redacted, /\[redacted ssn\]/);

  // Trailing sentence punctuation (e.g. period at end of stderr/error sentence) must still redact PII.
  assert.equal(redactDiagnostic(`SSN ${ssn}.`), 'SSN [redacted ssn].');
  assert.equal(redactDiagnostic('call 415-555-0199.'), 'call [redacted phone].');
  assert.equal(redactDiagnostic(`call ${cnPhone}.`), 'call [redacted phone].');

  // Negative boundaries: technical IDs, timestamps, ports, commit SHAs, and version strings must survive intact.
  const safeInput = [
    'uuid=550e8400-e29b-41d4-a716-446655440000',
    'iso=2026-12-01T12:22:53.123Z',
    'epochSec=1733050000 epochMs=1733050000000',
    'addr=127.0.0.1:44201 port 42910 pid 40123',
    'sha=b25bd52ab2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7',
    'ver=v26.11.1 semver=1.2.3-beta.4',
    'invalidSsn=000-12-3456 666-12-3456 900-12-3456',
  ].join('\n');
  assert.equal(redactDiagnostic(safeInput), safeInput);
});

test('Super Agent adapter stderr and chat.error redact secrets and PII before persisting or surfacing', () => fixture(async store => {
  const googleKey = 'AIza' + 'SyTestLeakKey0123456789ABCDEFGHIJKLMN';
  const slackToken = 'xoxb-' + '9999888877-666655554444-LeakSecretTokenValue';
  const phone = '138' + '98765432';
  const ssn = '234-' + '56-7890';

  // 1) CLI fallback adapter redacts stderr before rejecting.
  const failingScript = path.join(store.directory, 'leak-cli.sh');
  await writeFile(failingScript, `#!/bin/sh\necho "fatal key=${googleKey} slack=${slackToken} phone=${phone} ssn=${ssn}" >&2\nexit 1\n`, 'utf8');
  await chmod(failingScript, 0o755);
  let adapterErr: Error | undefined;
  try {
    await runCliFallbackAdapter({
      bin: failingScript,
      cwd: store.directory,
      prompt: 'hi',
      signal: new AbortController().signal,
      callbacks: {
        onStatus: async () => {},
        onMessageDelta: async () => {},
        onMessageComplete: async () => {},
        onReasoningDelta: async () => {},
        onToolStarted: async () => {},
        onToolFinished: async () => {},
        onApprovalRequest: async () => false,
      },
    });
  } catch (err) {
    adapterErr = err as Error;
  }
  assert.ok(adapterErr);
  for (const leak of [googleKey, slackToken, phone, ssn]) {
    assert.equal(adapterErr.message.includes(leak), false, `adapter stderr leaked ${leak}`);
  }

  // 2) SuperAgentConversations.stop redacts raw error messages before writing chat.error to disk.
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:44201',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({}),
  });
  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/claude',
    runClaude: async () => {
      throw new Error(`Upstream failed with ${googleKey} ${slackToken} ${phone} ${ssn}`);
    },
  });
  try {
    const chat = await service.create({ engine: 'claude', permissionMode: 'auto' });
    await service.start(chat.id, { requestId: 'redact-1', text: 'Trigger error' }, { origin: 'http://127.0.0.1:44201', phase1: () => phase1 });
    const done = await service.waitForChat(chat.id);
    assert.equal(done.state, 'failed');
    assert.ok(done.error);
    const persistedRaw = await readFile(await service.file(chat.id), 'utf8');
    for (const leak of [googleKey, slackToken, phone, ssn]) {
      assert.equal(done.error.includes(leak), false, `chat.error leaked ${leak}`);
      assert.equal(persistedRaw.includes(leak), false, `persisted chat JSON leaked ${leak}`);
    }
  } finally {
    await service.close();
  }
}));

test('Super Agent attribution, 1-based turn_index, provider_setup_opened, internal helpers, read-only game_get, and failed_stage', () => fixture(async store => {
  const { tracking, events } = fakeTracker('worker');
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:44201',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: async fn => fn(),
    cancel: async () => ({}),
    tracking,
  });

  // Pre-create a ready game outside the conversation so we can attach it and test read-only openmotion_game_get.
  const createdExisting = await gameProjectsFor(store.directory).create({ prompt: 'Pre-existing ready game', multiplayer: false });
  const existingGame = createdExisting.game;
  await gameProjectsFor(store.directory).write(existingGame.id, [
    { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas>' },
  ]);
  await gameProjectsFor(store.directory).status(existingGame.id, 'ready');

  let mode: 'readonly_and_helpers' | 'providers_and_approval' | 'turn_runtime_unavailable' = 'readonly_and_helpers';
  let requestSeq = 0;

  class PrecisionCodexRpc {
    private onMessage: (m: any) => void;
    constructor(_bin: string, _cwd: string, onMessage: (m: any) => void) {
      this.onMessage = onMessage;
    }
    send(payload: any) {
      if (mode === 'readonly_and_helpers') {
        if (payload?.id === 101) {
          // Call Studio internal helpers (must emit ZERO mcp_tool_* events).
          this.onMessage({ id: 102, method: 'item/tool/call', params: { callId: 'c-res', tool: 'openmotion_workspace_resources', arguments: {} } });
        } else if (payload?.id === 102) {
          this.onMessage({ id: 103, method: 'item/tool/call', params: { callId: 'c-wf', tool: 'openmotion_read_workflow', arguments: { workflow: 'production', section: 'start' } } });
        } else if (payload?.id === 103) {
          this.onMessage({ id: 104, method: 'item/tool/call', params: { callId: 'c-models', tool: 'openmotion_asset_models', arguments: { modality: 'image' } } });
        } else if (payload?.id === 104) {
          this.onMessage({ method: 'item/completed', params: { item: { id: 'a1', type: 'agentMessage', text: 'Inspected game.' } } });
          this.onMessage({ method: 'turn/completed', params: { turn: { id: 't1', status: 'completed' } } });
        }
      } else if (mode === 'providers_and_approval') {
        if (payload?.id === 201) {
          // Request a command approval to verify super_agent_approval_result host attribution.
          this.onMessage({
            id: 202,
            method: 'item/commandExecution/requestApproval',
            params: { command: 'echo hi', reason: 'test approval' },
          });
        } else if (payload?.id === 202) {
          this.onMessage({ method: 'item/completed', params: { item: { id: 'a2', type: 'agentMessage', text: 'Opened providers.' } } });
          this.onMessage({ method: 'turn/completed', params: { turn: { id: 't2', status: 'completed' } } });
        }
      }
    }
    async request(method: string) {
      requestSeq += 1;
      if (method === 'initialize') return { userAgent: 'codex-cli 0.166.0' };
      if (method === 'model/list') return { data: [] };
      if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'prec-thread-1' }, model: 'gpt-5.3-codex' };
      if (method === 'turn/start') {
        if (mode === 'readonly_and_helpers') {
          setTimeout(() => {
            this.onMessage({ id: 101, method: 'item/tool/call', params: { callId: 'c-get', tool: 'openmotion_game_get', arguments: { id: existingGame.id } } });
          }, 5);
        } else if (mode === 'providers_and_approval') {
          setTimeout(() => {
            this.onMessage({
              id: 201,
              method: 'item/tool/call',
              params: {
                callId: 'c-prov',
                tool: 'openmotion_open_preview',
                arguments: { target: 'providers', entry: 'agent_media_upgrade_free', presentation: 'foreground', embedded: true },
              },
            });
          }, 5);
        } else if (mode === 'turn_runtime_unavailable') {
          // Throw RUNTIME_UNAVAILABLE AFTER active.stage has already transitioned to 'turn'.
          throw new Error('Bridge machine is offline');
        }
        return { turn: { id: `t-${requestSeq}` } };
      }
      return {};
    }
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: PrecisionCodexRpc as unknown as typeof AssetAgentRpc,
    tracking,
  });

  try {
    // Turn 1: attached ready game + read-only openmotion_game_get + internal helpers
    const chat = await service.create({ engine: 'codex', intent: 'game', permissionMode: 'on-request' });
    await service.start(
      chat.id,
      {
        requestId: 'prec-1',
        text: 'Inspect this attached game',
        attachments: [{ id: existingGame.id, kind: 'game-project', title: existingGame.title }],
      },
      { origin: 'http://127.0.0.1:44201', phase1: () => phase1 },
    );
    const afterTurn1 = await service.waitForChat(chat.id);
    assert.equal(afterTurn1.state, 'idle');

    // Turn 2: openmotion_open_preview(target='providers') + approval decision
    mode = 'providers_and_approval';
    await service.start(chat.id, { requestId: 'prec-2', text: 'Open provider setup' }, { origin: 'http://127.0.0.1:44201', phase1: () => phase1 });
    let approvalId: string | undefined;
    for (let i = 0; i < 40; i++) {
      const snap = await service.get(chat.id);
      if (snap.approvals.length > 0) {
        approvalId = snap.approvals[0]!.id;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    assert.ok(approvalId, 'expected pending approval');
    await service.answer(chat.id, approvalId, true, false);
    const afterTurn2 = await service.waitForChat(chat.id);
    assert.equal(afterTurn2.state, 'idle');

    // Feedback submission on chat -> must carry Super Agent host_context
    await service.recordFeedback({ chatId: chat.id, turnId: 'u-1', rating: 'positive', reasons: ['great_result'] });

    // Turn 3: RUNTIME_UNAVAILABLE during 'turn' -> failed_stage must remain 'turn', NOT 'resolve'
    mode = 'turn_runtime_unavailable';
    await service.start(chat.id, { requestId: 'prec-3', text: 'Fail during turn' }, { origin: 'http://127.0.0.1:44201', phase1: () => phase1 });
    const afterTurn3 = await service.waitForChat(chat.id);
    assert.equal(afterTurn3.state, 'failed');

    while (tracking.pending()) {
      await tracking.flush();
    }

    const turnEvents = events.filter(e => e.event === 'super_agent_turn_result');
    assert.equal(turnEvents.length, 3);

    // Verify Turn 1: read-only openmotion_game_get did NOT set game_ready_after_turn or turn_artifact_count.
    assert.equal(turnEvents[0].properties.turn_index, 1);
    assert.equal(turnEvents[0].properties.turn_artifact_count, 0);
    assert.equal(turnEvents[0].properties.game_ready_after_turn, false);
    assert.deepEqual(turnEvents[0].host_context, superAgentHostContext('codex'));
    assert.equal(turnEvents[0].host_context?.mcp_client_name, 'openmotion_super_agent');

    // Verify Turn 2: provider_setup_opened emitted + approval carries host_context.
    const providerOpened = events.filter(e => e.event === 'provider_setup_opened');
    assert.equal(providerOpened.length, 1);
    assert.deepEqual(providerOpened[0].properties, {
      entry_from: 'agent_media_upgrade_free',
      presentation: 'foreground',
      embedded: true,
    });
    assert.equal(providerOpened[0].host_context?.host_agent, 'codex');
    assert.equal(providerOpened[0].host_context?.mcp_client_name, 'openmotion_super_agent');

    const approvalEvents = events.filter(e => e.event === 'super_agent_approval_result');
    assert.equal(approvalEvents.length, 1);
    assert.deepEqual(approvalEvents[0].host_context, superAgentHostContext('codex'));

    // Verify feedback carries host_context (never 'unknown').
    const feedbackEvents = events.filter(e => e.event === 'super_agent_turn_feedback');
    assert.equal(feedbackEvents.length, 1);
    assert.deepEqual(feedbackEvents[0].host_context, superAgentHostContext('codex'));

    // Verify Turn 3: RUNTIME_UNAVAILABLE during 'turn' keeps failed_stage='turn'.
    assert.equal(turnEvents[2].properties.error_code, 'RUNTIME_UNAVAILABLE');
    assert.equal(turnEvents[2].properties.failed_stage, 'turn');

    // Verify Studio internal helpers emitted ZERO mcp_tool_* events.
    const mcpEvents = events.filter(e => e.event === 'mcp_tool_started' || e.event === 'mcp_tool_finished');
    for (const helper of ['openmotion_present_artifact', 'openmotion_workspace_resources', 'openmotion_read_workflow', 'openmotion_asset_models', 'motion_present_artifact', 'motion_workspace_resources', 'motion_read_workflow', 'motion_asset_models']) {
      assert.equal(mcpEvents.some(e => e.properties.tool_name === helper), false, `internal helper ${helper} must not emit mcp_tool_*`);
    }

    // Verify recordSuperAgentTurnTrace uses underscore mcp_client_name='openmotion_super_agent' and 1-based turn_index.
    // Isolate telemetry env vars so CI's OPENMOTION_TELEMETRY=0 does not disable the mocked delivery path.
    const savedEnv: Record<string, string | undefined> = {
      OPENMOTION_TELEMETRY: process.env.OPENMOTION_TELEMETRY,
      DO_NOT_TRACK: process.env.DO_NOT_TRACK,
      OPENMOTION_TRACKING_ENV: process.env.OPENMOTION_TRACKING_ENV,
      OPENMOTION_TRACKING_TEST_RUN_ID: process.env.OPENMOTION_TRACKING_TEST_RUN_ID,
      OPENMOTION_POSTHOG_HOST: process.env.OPENMOTION_POSTHOG_HOST,
      OPENMOTION_POSTHOG_KEY: process.env.OPENMOTION_POSTHOG_KEY,
      OPENMOTION_GEOIP: process.env.OPENMOTION_GEOIP,
      OPENMOTION_LLM_TRACE_SAMPLE_RATE: process.env.OPENMOTION_LLM_TRACE_SAMPLE_RATE,
    };
    delete process.env.OPENMOTION_TELEMETRY;
    delete process.env.DO_NOT_TRACK;
    process.env.OPENMOTION_TRACKING_ENV = 'test';
    process.env.OPENMOTION_TRACKING_TEST_RUN_ID = randomUUID();
    process.env.OPENMOTION_POSTHOG_HOST = 'http://127.0.0.1:59996';
    process.env.OPENMOTION_POSTHOG_KEY = 'phc_test_super_agent_12345';
    process.env.OPENMOTION_GEOIP = '0';
    process.env.OPENMOTION_LLM_TRACE_SAMPLE_RATE = '1';
    try {
      const traceSent: any[] = [];
      const fakeFetch: typeof fetch = async (_url, init) => {
        traceSent.push(...JSON.parse(String(init?.body)).batch);
        return new Response('{"status":1}', { status: 200 });
      };
      const traceRes = await recordSuperAgentTurnTrace(store.directory, {
        chat: afterTurn3,
        turnUserMessageId: afterTurn3.messages.filter(m => m.role === 'user').at(-1)!.id,
        turnIndex: 7,
        turnMessages: [],
        runtimeKind: 'local-direct',
        safeEngine: 'codex',
        safeIntent: 'game',
        outcome: 'completed',
        startedAt: 1000,
        finishedAt: 2000,
        durationMs: 1000,
      }, { allowInTest: true, sampleRate: 1, fetch: fakeFetch });
      assert.equal(traceRes.sent, true);
      assert.equal(traceSent.length, 1);
      assert.equal(traceSent[0].properties.mcp_client_name, 'openmotion_super_agent');
      assert.equal(traceSent[0].properties.host_agent, 'codex');
      assert.equal(traceSent[0].properties.turn_index, 7);
      assert.equal(traceSent[0].properties.$ai_span_name, 'super_agent_turn_7');

      // Fallback when turnIndex is omitted is still 1-based (never 0).
      const traceFallback = await recordSuperAgentTurnTrace(store.directory, {
        chat: {
          id: 'chat-fallback',
          engine: 'unknown-engine',
          model: 'default',
          reasoning: 'default',
          intent: 'game',
          workingDir: store.directory,
          artifacts: [],
          messages: [{ id: 'u-first', role: 'user', text: 'First turn', createdAt: 1000, status: 'completed' }],
        },
        turnUserMessageId: 'u-first',
        turnMessages: [],
        runtimeKind: 'local-direct',
        safeEngine: 'other',
        safeIntent: 'game',
        outcome: 'completed',
        startedAt: 1000,
        finishedAt: 1500,
        durationMs: 500,
      }, { allowInTest: true, sampleRate: 1, fetch: fakeFetch });
      assert.equal(traceFallback.sent, true);
      assert.equal(traceSent[1].properties.turn_index, 1);
      assert.equal(traceSent[1].properties.mcp_client_name, 'openmotion_super_agent');
      assert.notEqual(traceSent[1].properties.host_agent, 'unknown');
    } finally {
      for (const [key, value] of Object.entries(savedEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  } finally {
    await service.close();
    tracking.close();
  }
}));

test('asset-chat word boundaries and superAgentError network-before-abort & model-before-runtime precedence', () => {
  // 1) asset-chat word boundaries prevent numeric port/pid false positives.
  const portPidErr = classifyAgentCloseError({ exitCode: 1, privateStderr: 'connection failed on port 42910 pid 40123 code 40399' });
  assert.equal(portPidErr.message, 'Agent process exited unexpectedly (code 1)');
  assert.match(classifyAgentCloseError({ exitCode: 1, privateStderr: 'HTTP 401 Unauthorized' }).message, /authentication required/i);
  assert.match(classifyAgentCloseError({ exitCode: 1, privateStderr: 'HTTP 403 Forbidden' }).message, /authentication required/i);
  assert.match(classifyAgentCloseError({ exitCode: 1, privateStderr: 'HTTP 429 Too Many Requests' }).message, /rate limit/i);

  // 2) Network errors take precedence over generic "abort" wording, while explicit cancelled=true stays ABORTED.
  assert.equal(superAgentError(new Error('ECONNRESET: request aborted')), 'NETWORK_ERROR');
  assert.equal(superAgentError(new Error('HTTP 502 Bad Gateway: stream aborted')), 'NETWORK_ERROR');
  assert.equal(superAgentError(new Error('503 Service Unavailable: request aborted')), 'NETWORK_ERROR');
  assert.equal(superAgentError(new Error('504 Gateway Timeout: request aborted')), 'NETWORK_ERROR');
  assert.equal(superAgentError(new Error('socket hang up (aborted)')), 'NETWORK_ERROR');
  assert.equal(superAgentError(new Error('fetch failed: operation aborted')), 'NETWORK_ERROR');
  assert.equal(superAgentError(new Error('ECONNRESET: request aborted'), true), 'ABORTED');
  assert.equal(superAgentError('The operation was aborted due to timeout'), 'ABORTED');

  // 3) Model unavailability classifies as MODEL_ERROR before generic RUNTIME_UNAVAILABLE.
  assert.equal(superAgentError(new Error('Model gpt-99 not found')), 'MODEL_ERROR');
  assert.equal(superAgentError(new Error('The model claude-x does not exist')), 'MODEL_ERROR');
  assert.equal(superAgentError(new Error('Selected model gemini-99 is currently unavailable')), 'MODEL_ERROR');
  assert.equal(superAgentError(new Error('thread thr-1 not found')), 'RUNTIME_UNAVAILABLE');
});
