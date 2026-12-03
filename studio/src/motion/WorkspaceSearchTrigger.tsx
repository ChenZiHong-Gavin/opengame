import { Button } from 'open-design-ui/button';
import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Tooltip } from '../components/ui/Tooltip';
import { ensureActiveLocaleNamespaces, useI18n, type I18nNamespace } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { preloadableLazyWithChunkReload } from '../utils/chunkReload';
import type { WorkspaceSearchProps } from './WorkspaceSearch';

const WORKSPACE_SEARCH_I18N_NAMESPACES: readonly I18nNamespace[] = [
  'skills', 'scenario', 'design', 'game', 'assets', 'settings', 'super-agent', 'model-hub',
];

const LazyWorkspaceSearch = preloadableLazyWithChunkReload(() =>
  Promise.all([
    import('./WorkspaceSearch'),
    ensureActiveLocaleNamespaces(WORKSPACE_SEARCH_I18N_NAMESPACES).catch(() => {}),
  ]).then(([module]) => ({ default: module.WorkspaceSearch })),
);

function shortcutKeyLabel(): string {
  if (typeof navigator === 'undefined') return 'Ctrl+K';
  return /Mac|iP(?:hone|ad|od)/i.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl+K';
}

function isHiddenTrigger(el: HTMLElement | null): boolean {
  return Boolean(el?.closest('[inert], [aria-hidden="true"]'));
}

function hasBlockingDialogOpen(): boolean {
  return Boolean(document.querySelector('dialog[open]:not([data-workspace-gallery]), .om-command-palette'));
}

class SearchTriggerErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

/**
 * Lightweight sidebar trigger for the global command palette.
 * Keeps `WorkspaceSearch`, `skillCatalog`, `scenarios`, and `workspace-search.css`
 * out of the initial entry bundle until the user hovers, clicks, or presses Cmd/Ctrl+K.
 */
export function WorkspaceSearchTrigger(props: WorkspaceSearchProps) {
  const { onChoose } = props;
  const { t } = useI18n();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [activatedMethod, setActivatedMethod] = useState<'pointer' | 'keyboard' | null>(null);
  const [chunkReady, setChunkReady] = useState(false);
  const shortcutLabel = useMemo(() => shortcutKeyLabel(), []);

  const preload = useCallback(() => {
    void ensureActiveLocaleNamespaces(WORKSPACE_SEARCH_I18N_NAMESPACES).catch(() => {});
    void LazyWorkspaceSearch.preload()
      .then(() => setChunkReady(true))
      .catch(() => {});
  }, []);

  const activate = useCallback((method: 'pointer' | 'keyboard') => {
    preload();
    setActivatedMethod(method);
  }, [preload]);

  useEffect(() => {
    if (onChoose || (activatedMethod && chunkReady)) return;
    const onGlobalKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'k' || event.defaultPrevented) return;
      if (isHiddenTrigger(triggerRef.current)) return;
      if (hasBlockingDialogOpen()) return;
      event.preventDefault();
      if (!activatedMethod) activate('keyboard');
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [onChoose, activatedMethod, chunkReady, activate]);

  const triggerButton = (
    <Button
      ref={triggerRef}
      variant="plain"
      type="button"
      onPointerEnter={preload}
      onFocus={preload}
      onClick={() => activate('pointer')}
      className={onChoose ? 'om-nav-item om-workspace-search-trigger' : 'om-nav-item om-workspace-search-trigger om-header-icon'}
      aria-label={t('Search workspace')}
    >
      <RemixIcon name="search-line" size={17} />
      {onChoose && t('Search workspace')}
    </Button>
  );

  const fallbackTrigger = onChoose ? triggerButton : (
    <Tooltip label={`${t('Search workspace')} (${shortcutLabel})`}>
      {triggerButton}
    </Tooltip>
  );

  if (!activatedMethod) return fallbackTrigger;

  return (
    <SearchTriggerErrorBoundary fallback={fallbackTrigger}>
      <Suspense fallback={fallbackTrigger}>
        <LazyWorkspaceSearch {...props} initialOpenMethod={activatedMethod} />
      </Suspense>
    </SearchTriggerErrorBoundary>
  );
}
