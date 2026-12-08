import type { AccountSummary } from '../../../shared/provider-directory';
import { gatewayRequest } from './gatewayClient';
import { newTrackingId } from './reporting';
import { notifyProvidersChanged } from './useProviderDirectory';

/**
 * Initiates the OpenDesign OAuth sign-in flow directly instead of routing to Settings > Account.
 * Falls back to `onFallback` (typically opening Account settings) only if starting sign-in fails.
 */
export async function startDirectAccountSignIn(hookId: string, onFallback?: () => void): Promise<void> {
  const entryId = newTrackingId();
  try {
    const started = await gatewayRequest<AccountSummary>('settings/account/login', 'POST', {
      hookId,
      entryId,
    });
    notifyProvidersChanged();
    window.dispatchEvent(new Event('motion:account-changed'));
    const activationUrl = typeof started?.authorizationUrl === 'string' ? started.authorizationUrl.trim() : '';
    if (started?.state === 'authorizing' && started.browserOpened === false && activationUrl && typeof window !== 'undefined') {
      window.open(activationUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    if (started?.errorCode && started.state !== 'authorizing' && started.state !== 'signed-in') {
      onFallback?.();
    }
  } catch {
    onFallback?.();
  }
}
