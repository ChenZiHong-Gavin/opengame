import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { requirePublishApprovalSupport } from '../mcp.ts';
import { localPublishIdentity } from '../gateway/publish-approval.ts';
import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from '@modelcontextprotocol/server';
import { mcpHttpFor } from '../gateway/mcp-http.ts';
import { webPublishFor } from '../gateway/web-publish.ts';
import { startServer } from '../server.ts';
import { LocalPublishApprovalStore, PublishApprovals, type PublishIntent } from '../shared/publish-approval.ts';
import { fixture } from './fixtures.ts';
import { submitPublishApproval } from './publish-approval-fixture.ts';

const intent: PublishIntent = {
  user: 'owner', workspace: 'workspace', action: 'deploy', kind: 'game', project: 'project',
  parameters: { filePath: 'index.html', mode: 'new_link' },
};

test('Publish approvals are scoped, expire, and can be consumed by only one caller', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const origin = 'http://localhost:4173';
  const approvals = new PublishApprovals(new LocalPublishApprovalStore());
  const pending = (await approvals.require(origin, intent))!;
  assert.equal(await approvals.decide(pending.approvalId, { ...intent, user: 'different-user' }, true), false);
  assert.equal(await approvals.decide(pending.approvalId, intent, true), true);
  assert.equal(await approvals.decide(pending.approvalId, intent, true), false);

  for (const changed of [
    { ...intent, user: 'different-user' },
    { ...intent, workspace: 'different-workspace' },
    { ...intent, project: 'different-project' },
    { ...intent, action: 'unpublish' as const },
    { ...intent, parameters: { ...intent.parameters, filePath: 'other.html' } },
  ]) {
    assert.equal((await approvals.require(origin, changed, pending.approvalId))?.code, 'PUBLISH_APPROVAL_REQUIRED');
  }

  const attempts = await Promise.all([
    approvals.require(origin, intent, pending.approvalId),
    approvals.require(origin, intent, pending.approvalId),
  ]);
  assert.equal(attempts.filter(result => result === undefined).length, 1);
  const unused = (await approvals.require(origin, intent, randomUUID()))!;
  assert.equal(await approvals.decide(unused.approvalId, intent, true), true);
  t.mock.timers.tick(5 * 60_000);
  assert.equal(await approvals.read(unused.approvalId, intent), undefined);
  assert.equal((await approvals.require(origin, intent, unused.approvalId))?.code, 'PUBLISH_APPROVAL_REQUIRED');
});

test('Modern MCP elicits a Studio decision before dispatching public link changes', () => fixture(async store => {
  const service = webPublishFor(store.directory, {
    async readLocalSessionState() { return { identity: 'local-user', signedIn: true }; },
    async isSignedIn() { return true; },
    async listWorkspaces() { assert.fail('Unexpected OpenDesign request'); },
    async runWithEnv() { assert.fail('Unexpected OpenDesign request'); },
  });
  let changes = 0;
  let userConfirms = false;
  const running = await startServer(store, 0, { editor: false, confirmPublish: async () => userConfirms });
  const origin = `http://127.0.0.1:${(running.server.address() as { port: number }).port}`;
  const { token } = await mcpHttpFor(store).tokenStore.create('Publish approval test', 'admin', origin + '/mcp');
  const args = { target: 'cloud_web', studio: 'game', projectId: 'community-example', action: 'publish',
    params: { embedUrl: 'https://example.test/game/', title: '<img src=x>' } };
  service.publish = async () => {
    changes += 1;
    return { url: 'https://example.test/public', publication: {} as any, deployment: {} as any, updated: false };
  };
  const call = async (extra: Record<string, unknown> = {}, supportsUrl = true) => {
    const version = '2026-07-28';
    const response = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'Mcp-Protocol-Version': version, 'Mcp-Method': 'tools/call', 'Mcp-Name': 'opendesign_publish',
      },
      body: JSON.stringify({
        jsonrpc: '2.0', method: 'tools/call', id: 1,
        params: {
          name: 'opendesign_publish', arguments: args, ...extra,
          _meta: {
            [PROTOCOL_VERSION_META_KEY]: version,
            [CLIENT_INFO_META_KEY]: { name: 'approval-test', version: '1.0.0' },
            [CLIENT_CAPABILITIES_META_KEY]: supportsUrl ? { elicitation: { url: {} } } : {},
          },
        },
      }),
    });
    assert.equal(response.status, 200);
    const reply = await response.json();
    assert.ok(reply.result, JSON.stringify(reply));
    return reply.result;
  };
  try {
    const pending = await call();
    assert.equal(pending.resultType, 'input_required');
    const url = pending.inputRequests.publish_approval.params.url;
    assert.equal(pending.inputRequests.publish_approval.params.mode, 'url');
    assert.equal(changes, 0);
    const legacy = await call({}, false);
    assert.equal(legacy.isError, true);
    assert.equal(legacy.structuredContent.code, 'PUBLISH_APPROVAL_REQUIRED');
    for (const action of ['decline', 'cancel']) {
      const cancelled = await call({ requestState: pending.requestState, inputResponses: { publish_approval: { action } } });
      assert.equal(cancelled.isError, true);
      assert.match(cancelled.content[0].text, /cancelled/);
      assert.equal(changes, 0);
    }
    const early = { requestState: pending.requestState, inputResponses: { publish_approval: { action: 'accept' } } };
    assert.equal((await call(early)).requestState, pending.requestState);
    assert.equal(changes, 0);

    const page = await fetch(url);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.match(await page.text(), /&lt;img src=x&gt;/);
    assert.equal((await fetch(url, { method: 'POST', headers: { Origin: origin }, body: 'decision=approve' })).status, 403);
    assert.equal((await submitPublishApproval(legacy.structuredContent.approvalUrl, 'decline')).status, 200);
    assert.equal((await fetch(legacy.structuredContent.approvalUrl)).status, 404);
    assert.equal((await submitPublishApproval(url)).status, 403);
    assert.equal(changes, 0);
    userConfirms = true;
    assert.equal((await submitPublishApproval(url)).status, 200);
    assert.equal((await call(early)).structuredContent.url, 'https://example.test/public');
    assert.equal(changes, 1);
    assert.equal((await call(early)).resultType, 'input_required');
    assert.equal(changes, 1);
  } finally {
    await running.close();
  }
}));

test('Publication operations require a compatible backend', () => {
  const unsafe = [
    ['opendesign_publish', { target: 'cloud_web', action: 'publish' }],
    ['openmotion_design_project', { action: 'unpublish' }],
    ['openmotion_assets', { action: 'web_publish', webPublish: { command: 'publish' } }],
    ['opendesign_automation', { action: 'trigger' }],
    ['openmotion_assets_use', { action: 'batch' }],
  ] as const;
  for (const [name, args] of unsafe) {
    assert.throws(() => requirePublishApprovalSupport({}, name, args), { code: 'EDITOR_RUNTIME_INCOMPATIBLE', applied: false });
    assert.doesNotThrow(() => requirePublishApprovalSupport({ mcp: { webPublishApproval: 1 } }, name, args));
  }
  assert.doesNotThrow(() => requirePublishApprovalSupport({}, 'openmotion_design_project', { action: 'status' }));
});

test('Publication identity reads the locally adopted account', () => fixture(async store => {
  let adopted = false;
  const service = webPublishFor(store.directory, {
    async isSignedIn() { adopted = true; return true; },
    async readLocalSessionState() { return { signedIn: adopted, identity: adopted ? 'adopted-user' : undefined }; },
    async listWorkspaces() { assert.fail('Unexpected OpenDesign request'); },
    async runWithEnv() { assert.fail('Unexpected OpenDesign request'); },
  });
  assert.deepEqual(await localPublishIdentity(service), { user: 'adopted-user', workspace: store.directory });
}));

test('Headless confirmation uses the configured public origin and separate operator credential', () => fixture(async store => {
  const credential = randomBytes(32).toString('hex');
  const credentialFile = path.join(store.directory, 'test-operator');
  await writeFile(credentialFile, credential, { mode: 0o600 });
  const previous = { origin: process.env.MOTION_PUBLIC_ORIGIN, file: process.env.MOTION_PUBLISH_APPROVAL_TOKEN_FILE };
  process.env.MOTION_PUBLIC_ORIGIN = 'https://studio.example.test';
  process.env.MOTION_PUBLISH_APPROVAL_TOKEN_FILE = credentialFile;
  const service = webPublishFor(store.directory, {
    async isSignedIn() { return true; },
    async readLocalSessionState() { return { signedIn: true, identity: 'operator-test' }; },
    async listWorkspaces() { assert.fail('Unexpected OpenDesign request'); },
    async runWithEnv() { assert.fail('Unexpected OpenDesign request'); },
  });
  let running: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    running = await startServer(store, 0, { editor: false, confirmPublish: async () => assert.fail('Unexpected desktop dialog') });
    const origin = `http://127.0.0.1:${(running.server.address() as { port: number }).port}`;
    const { token } = await mcpHttpFor(store).tokenStore.create('Operator test', 'admin', origin + '/mcp');
    const { webPublishOperation } = await import('../gateway/web-publish-ops.ts');
    const args = { command: 'publish', targetKind: 'game', targetId: 'operator-game', embedUrl: 'https://example.test/game/' };
    const pending = await webPublishOperation(store, args, origin, service) as { approvalUrl: string };
    assert.equal(new URL(pending.approvalUrl).origin, 'https://studio.example.test');
    const localUrl = origin + new URL(pending.approvalUrl).pathname;
    const options = { origin: 'https://studio.example.test' };
    assert.equal((await submitPublishApproval(localUrl, 'approve', options)).status, 403);
    assert.equal((await fetch(localUrl, { headers: { Authorization: `Bearer ${token}` } })).status, 404);
    assert.equal((await submitPublishApproval(localUrl, 'approve', { ...options, credential })).status, 200);
  } finally {
    await running?.close();
    if (previous.origin === undefined) delete process.env.MOTION_PUBLIC_ORIGIN;
    else process.env.MOTION_PUBLIC_ORIGIN = previous.origin;
    if (previous.file === undefined) delete process.env.MOTION_PUBLISH_APPROVAL_TOKEN_FILE;
    else process.env.MOTION_PUBLISH_APPROVAL_TOKEN_FILE = previous.file;
  }
}));
