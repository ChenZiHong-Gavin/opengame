import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { RemixIcon } from '../icons/RemixIcons';
import { Menu, MenuItem, MenuSeparator, MenuSubmenu, MenuRadioGroup, MenuRadioItem } from '../components/ui/Menu';
import { Tooltip } from '../components/ui/Tooltip';
import { languages, useI18n, type Locale } from '../i18n/I18n';
import { setStudioTheme, useStudioThemePreference } from '../utils/studioTheme';
import { exportDesktopDiagnosticBundle, getDesktopBridge, isDesktopApp } from '../utils/platformHost';
import { useAccountSummary } from './AccountSettings';
import { clickMethod, clickOption, trackStudioClick } from './editorTracking';
import type { CreativePage } from './exploreTracking';
import { send } from './reporting';
import { repositorySupportLinks } from './githubRepository';
import type { SettingsSection } from './workspacePageRouting';
import { useEffect, useRef } from 'react';
import { StartEntry } from './StartEntry';
import { AccountAvatar, BalanceMenuItem, planLabel, quotaShare } from './BalanceEntry';
import balanceStyles from './BalanceEntry.module.css';
import { notifyProvidersChanged } from './useProviderDirectory';
import { preloadWorkspacePage } from '../router/lazyPages';

const avatarSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const themeLabels = { light: 'Light', dark: 'Dark', system: 'System' } as const;
/** Plans with nothing above them: the account menu shows no upgrade for these. Legacy `go max` / `go_max` count as Max. */
const TOP_PLANS = new Set(['max', 'ultra', 'team', 'enterprise']);

export function WorkspaceUtilityActions({ openSettings }: { openSettings: (section: SettingsSection) => void }) {
  const { t } = useI18n();
  const item = (label: string, icon: string, action: () => void) => (
    <Tooltip label={t(label)} side="top">
      <IconButton variant="ghost" className="motion-icon-button" aria-label={t(label)} onPointerEnter={() => preloadWorkspacePage('settings')} onFocus={() => preloadWorkspacePage('settings')} onClick={action} icon={<RemixIcon name={icon} size={18} />} />
    </Tooltip>
  );
  return <nav className="motion-sidebar-utilities" aria-label={t('Application navigation')}>
    {item('Settings', 'settings-3-line', () => openSettings('general'))}
    {item('Model providers', 'brain-line', () => openSettings('providers'))}
    {item('Help', 'question-line', () => openSettings('help'))}
  </nav>;
}

export function ApplicationAccountMenu({
  settings,
  openSettings,
  trackingPage,
  variant = 'header',
}: {
  settings: SettingsSection | null;
  openSettings: (section: SettingsSection) => void;
  trackingPage?: CreativePage;
  variant?: 'header' | 'sidebar';
}) {
  const { t, locale, setLocale } = useI18n();
  const desktopApp = isDesktopApp();
  const { account, refresh } = useAccountSummary();
  const theme = useStudioThemePreference();
  const accountState = account?.state, previousState = useRef<string | undefined>(undefined);
  // A header sign-in finishes in the browser: announce it here, since Settings > Account is not open to do so.
  useEffect(() => {
    if (previousState.current === 'authorizing' && accountState === 'signed-in') { notifyProvidersChanged(); window.dispatchEvent(new Event('motion:account-changed')); }
    // A header sign-in that fails in the background shows its reason and recovery on Settings > Account.
    if (previousState.current === 'authorizing' && accountState !== 'signed-in' && account?.errorCode && trackingPage) openSettings('account');
    previousState.current = accountState;
  }, [accountState, account?.errorCode, trackingPage, openSettings]);
  // Plan and balance load with a billing refresh, once per sign-in.
  useEffect(() => { if (trackingPage && accountState === 'signed-in') void refresh(true); }, [trackingPage, accountState, refresh]);
  // Top-ups happen in the browser: read the balance again when the visitor comes back to Studio.
  useEffect(() => {
    if (!trackingPage || accountState !== 'signed-in') return;
    const onReturn = () => { if (document.visibilityState === 'visible') void refresh(true); };
    window.addEventListener('focus', onReturn); document.addEventListener('visibilitychange', onReturn);
    return () => { window.removeEventListener('focus', onReturn); document.removeEventListener('visibilitychange', onReturn); };
  }, [trackingPage, accountState, refresh]);
  const userName = account?.user?.name?.trim() || account?.user?.email?.trim() || t('Account');
  const avatarInitial = avatarSegmenter.segment(userName)[Symbol.iterator]().next().value?.segment;
  const signedIn = account?.state === 'signed-in';
  const balance = signedIn && !account.billingUnavailable && account.balance != null ? account.balance : null;
  const quota = signedIn ? account.quota : undefined, share = quotaShare(quota);
  const planText = signedIn && account.plan && !account.billingUnavailable ? planLabel(account.plan, t) : null;
  // A known plan below the top tier gets an Upgrade row in the account menu; unknown billing offers nothing.
  const canUpgrade = planText !== null && !TOP_PLANS.has(account!.plan!.trim().toLowerCase().replace(/^go[ _]/, ''));

  const menuBody = (
    <>
      <MenuItem onClick={() => { if (trackingPage) send('ui_click', { page_name: trackingPage, area: 'header', element: 'open_account' }); openSettings('account'); }}><span className="om-menu-label"><RemixIcon name="user-3-line" size={16} /><span className={balanceStyles.identity}><strong>{userName}</strong>{planText && <span className={balanceStyles.plan}>{planText}</span>}</span></span></MenuItem>
      {canUpgrade && <MenuItem className="om-account-upgrade" onClick={() => { if (trackingPage) send('ui_click', { page_name: trackingPage, area: 'header', element: 'open_upgrade' }); openSettings('subscription'); }}><span className="om-menu-label"><RemixIcon name="sparkling-line" size={16} />{t('Upgrade')}</span></MenuItem>}
      {(balance !== null || share !== null) && <BalanceMenuItem balance={balance} quota={quota} trackingPage={trackingPage} openUsage={() => openSettings('subscription')} />}
      <MenuSeparator />
      <MenuItem onClick={() => { if (trackingPage) send('ui_click', { page_name: trackingPage, area: 'header', element: 'open_subscription' }); openSettings('subscription'); }}><span className="om-menu-label"><RemixIcon name="bank-card-line" size={16} />{t('Subscription & usage')}</span></MenuItem>
      <MenuItem onClick={() => openSettings('brand-kit')}><span className="om-menu-label"><RemixIcon name="palette-line" size={16} />{t('Brand Kit')}</span></MenuItem>
      <MenuSeparator />
      <MenuItem onClick={() => openSettings('general')}><span className="om-menu-label"><RemixIcon name="settings-3-line" size={16} />{t('Settings')}</span></MenuItem>
      <MenuSubmenu aria-label={t('Appearance')} className="om-selection-panel om-menu-panel" label={<span className="om-menu-label"><RemixIcon name="sun-line" size={16} />{t('Appearance')}</span>} detail={t(themeLabels[theme])}>
        <MenuRadioGroup value={theme}>
          {(['light', 'dark', 'system'] as const).map(value => (
            <MenuRadioItem key={value} value={value} closeOnClick onClick={event => {
              if (theme === value) return;
              trackStudioClick('settings', 'theme_toggle', undefined, clickMethod(event), clickOption(value));
              setStudioTheme(value);
            }}>
              {t(themeLabels[value])}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuSubmenu>
      <MenuSubmenu aria-label={t('Language')} className="om-selection-panel om-menu-panel" label={<span className="om-menu-label"><RemixIcon name="global-line" size={16} />{t('Language')}</span>} detail={languages.find(language => language.locale === locale)?.label}>
        <MenuRadioGroup value={locale} onValueChange={value => setLocale(value as Locale)}>{languages.map(language => <MenuRadioItem key={language.locale} value={language.locale} closeOnClick>{language.label}</MenuRadioItem>)}</MenuRadioGroup>
      </MenuSubmenu>
      <MenuSeparator />
      {repositorySupportLinks.map(link => <MenuItem key={link.href} render={<a href={link.href} target="_blank" rel="noopener noreferrer" />}><span className="om-menu-label"><RemixIcon name={link.icon} size={16} />{t(link.label)}<RemixIcon className="om-menu-external" name="external-link-line" size={14} /></span></MenuItem>)}
      {desktopApp && (
        <>
          <MenuItem onClick={() => { void getDesktopBridge()?.checkForUpdates(); openSettings('about'); }}>
            <span className="om-menu-label"><RemixIcon name="refresh-line" size={16} />{t('Check for updates')}</span>
          </MenuItem>
          <MenuItem onClick={() => { void exportDesktopDiagnosticBundle(); }}>
            <span className="om-menu-label"><RemixIcon name="download-2-line" size={16} />{t('Export diagnostic logs')}</span>
          </MenuItem>
        </>
      )}
      <MenuItem onClick={() => openSettings('help')}><span className="om-menu-label"><RemixIcon name="question-line" size={16} />{t('Help')}</span></MenuItem>
    </>
  );

  const avatarGlyph = signedIn ? (
    <AccountAvatar initial={avatarInitial} share={share} />
  ) : (
    <>
      <RemixIcon className="om-default-avatar-icon om-default-avatar-icon-outline" name="user-3-line" size={14} />
      <svg className="om-default-avatar-icon om-default-avatar-icon-solid" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 22H4V20C4 17.2386 6.23858 15 9 15H15C17.7614 15 20 17.2386 20 20V22ZM12 13C8.68629 13 6 10.3137 6 7C6 3.68629 8.68629 1 12 1C15.3137 1 18 3.68629 18 7C18 10.3137 15.3137 13 12 13Z" /></svg>
    </>
  );

  if (variant === 'sidebar') {
    if (trackingPage && account && account.state !== 'signed-in') {
      return (
        <div className="om-app-sidebar-auth-row">
          <div className="om-app-sidebar-start-wrap">
            <StartEntry account={account} trackingPage={trackingPage} openAccount={() => openSettings('account')} />
          </div>
          <Menu
            tooltip={t('Account menu')}
            modal={false}
            side="top"
            align="end"
            aria-label={t('Account menu')}
            className="om-account-menu om-selection-panel om-menu-panel"
            trigger={
              <IconButton
                variant="ghost"
                type="button"
                className="om-app-sidebar-account-more"
                aria-label={t('Account menu')}
                onPointerEnter={() => preloadWorkspacePage('settings')}
                onFocus={() => preloadWorkspacePage('settings')}
                icon={<RemixIcon name="settings-3-line" size={16} />}
              />
            }
          >
            {menuBody}
          </Menu>
        </div>
      );
    }

    return (
      <Menu
        modal={false}
        side="top"
        align="start"
        aria-label={t('Account menu')}
        className="om-account-menu om-selection-panel om-menu-panel"
        trigger={
          <Button
            variant="plain"
            type="button"
            className="om-nav-item om-account-trigger om-app-sidebar-account-btn"
            aria-current={settings === 'account' || settings === 'subscription' ? 'page' : undefined}
            aria-label={t('Account menu')}
            onPointerEnter={() => preloadWorkspacePage('settings')}
            onFocus={() => preloadWorkspacePage('settings')}
          >
            <span className="om-avatar" aria-hidden="true" data-round={signedIn || undefined}>
              {avatarGlyph}
            </span>
            <span className="om-app-sidebar-account-copy">
              <strong>{userName}</strong>
              {planText && <small>{planText}</small>}
            </span>
            <RemixIcon name="more-2-line" size={14} className="om-app-sidebar-account-chevron" />
          </Button>
        }
      >
        {menuBody}
      </Menu>
    );
  }

  // Not signed in: the avatar becomes the sign-in call to action. While the account loads the avatar stays, so it never flashes.
  if (trackingPage && account && account.state !== 'signed-in') return <StartEntry account={account} trackingPage={trackingPage} openAccount={() => openSettings('account')} />;
  return <Menu tooltip={t('Account menu')} modal={false} side="bottom" align="end" aria-label={t('Account menu')} className="om-account-menu om-selection-panel om-menu-panel" trigger={<Button variant="plain" type="button" className="om-nav-item om-account-trigger" aria-current={settings === 'account' || settings === 'subscription' ? 'page' : undefined} aria-label={t('Account menu')} onPointerEnter={() => preloadWorkspacePage('settings')} onFocus={() => preloadWorkspacePage('settings')}><span className="om-avatar" aria-hidden="true" data-round={signedIn || undefined}>{avatarGlyph}</span></Button>}>
      {menuBody}
    </Menu>;
}
