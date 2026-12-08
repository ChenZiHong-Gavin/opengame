// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { startDirectAccountSignIn } from './directSignIn';
import { gatewayRequest } from './gatewayClient';
import { notifyProvidersChanged } from './useProviderDirectory';

vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
vi.mock('./reporting', () => ({ newTrackingId: () => 'sign-in-entry' }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it('starts sign-in by POST and opens the authorization URL without falling back', async () => {
  const fallback = vi.fn();
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  vi.mocked(gatewayRequest).mockResolvedValueOnce({
    state: 'authorizing', browserOpened: false, authorizationUrl: ' https://example.com/authorize ',
  });

  await startDirectAccountSignIn('home', fallback);

  expect(gatewayRequest).toHaveBeenCalledExactlyOnceWith('settings/account/login', 'POST', {
    hookId: 'home', entryId: 'sign-in-entry',
  });
  expect(notifyProvidersChanged).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledExactlyOnceWith('https://example.com/authorize', '_blank', 'noopener,noreferrer');
  expect(fallback).not.toHaveBeenCalled();
});

it('leaves an already opened sign-in or a signed-in account alone', async () => {
  const fallback = vi.fn();
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  vi.mocked(gatewayRequest)
    .mockResolvedValueOnce({ state: 'authorizing', browserOpened: true, authorizationUrl: 'https://example.com/authorize' })
    .mockResolvedValueOnce({ state: 'signed-in' });

  await startDirectAccountSignIn('home', fallback);
  await startDirectAccountSignIn('home', fallback);

  expect(open).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
});

it('falls back for a rejected request or a failed sign-in response', async () => {
  const fallback = vi.fn();
  vi.mocked(gatewayRequest)
    .mockRejectedValueOnce(new Error('Connection closed'))
    .mockResolvedValueOnce({ state: 'unavailable', errorCode: 'connector_unavailable' });

  await startDirectAccountSignIn('home', fallback);
  expect(fallback).toHaveBeenCalledOnce();
  await startDirectAccountSignIn('home', fallback);
  expect(fallback).toHaveBeenCalledTimes(2);
});
