import { afterEach, describe, expect, it, vi } from 'vitest';
import { gatewayRequest } from './gatewayClient';
import { detectMonetizationGateFromError } from './monetization/monetizationGateBus';

function respond(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  })));
}

async function refusal(status: number, body: unknown) {
  respond(status, body);
  return gatewayRequest('phase1/call', 'POST', {}).then(() => { throw new Error('expected a refusal'); }, (error: unknown) => error as Error & { status?: number; code?: string; applied?: boolean });
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('gatewayRequest refusals', () => {
  it('keeps the HTTP status and the service code, so a 402 with any wording opens the top-up card', async () => {
    const error = await refusal(402, { error: 'QA simulated refusal', code: 'insufficient_balance' });
    expect(error.message).toBe('QA simulated refusal');
    expect(error.status).toBe(402);
    expect(error.code).toBe('insufficient_balance');
    expect(detectMonetizationGateFromError(error)?.kind).toBe('balance');
  });

  it('recognises a code-only balance refusal that is not a 402', async () => {
    const error = await refusal(403, { error: 'Nope', code: 'insufficient_credits' });
    expect(detectMonetizationGateFromError(error)?.kind).toBe('balance');
  });

  it('recognises a code-only concurrency refusal', async () => {
    const error = await refusal(429, { error: 'Busy', code: 'concurrency_limit' });
    expect(error.code).toBe('concurrency_limit');
    expect(detectMonetizationGateFromError(error)?.kind).toBe('concurrency');
  });

  it('never turns a server error into a billing card, even with a billing code', async () => {
    const error = await refusal(503, { error: 'Upstream down', code: 'insufficient_balance' });
    expect(error.status).toBe(503);
    expect(detectMonetizationGateFromError(error)).toBeNull();
  });

  it('drops a code that is not a plain identifier and keeps applied:false', async () => {
    const error = await refusal(400, { error: 'Bad', code: '<script>alert(1)</script>', applied: false });
    expect(error.code).toBeUndefined();
    expect(error.applied).toBe(false);
  });
});
