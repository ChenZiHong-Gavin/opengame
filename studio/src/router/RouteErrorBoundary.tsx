import { Button } from 'open-design-ui/button';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RecoveryScreen } from '../components/RecoveryScreen';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useCommunityLink } from '../motion/CommunityLink';
import { DiagnosticExport } from '../motion/DiagnosticExport';
import { recordBrowserDiagnostic } from '../motion/diagnostics';

/**
 * Page-level boundary for workspace routes outside Settings. A render failure
 * in one page shows a generic recovery surface that fills the content area,
 * while the App Shell and the other mounted routes keep working.
 */
export class RouteErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    recordBrowserDiagnostic('route_error', error.message, info.componentStack ?? error.stack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <RouteError error={this.state.error} retry={() => this.setState({ error: null })} />;
  }
}

function RouteError({ error, retry }: { error: Error; retry: () => void }) {
  const { t } = useI18n();
  // Same locale-routed community (Feishu for zh-CN, Discord otherwise) as the sidebar link.
  const { href, platform } = useCommunityLink();
  const community = (
    <a className="om-button" data-route-error-community href={href} target="_blank" rel="noopener noreferrer">
      {t('Join us on {platform}', { platform })}<RemixIcon name="external-link-line" size={15} />
    </a>
  );
  const note = t('Logs are redacted and stay on your device. Still stuck? Send us the ZIP on {platform}.', { platform });
  return (
    <div className="om-route-error" data-route-error>
      <RecoveryScreen title={t('This page ran into a problem')} message={error.message}
        diagnostics={<DiagnosticExport action={community} note={note} />}>
        <Button variant="ghost" className="om-button h-auto" data-primary onClick={retry}>{t('Try again')}</Button>
        <Button variant="ghost" className="om-button h-auto" onClick={() => window.location.reload()}>{t('Reload Studio')}</Button>
      </RecoveryScreen>
    </div>
  );
}
