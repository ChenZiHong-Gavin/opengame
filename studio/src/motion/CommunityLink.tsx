import { useI18n } from '../i18n/I18n';
import { Tooltip } from '../components/ui/Tooltip';
import discordLogo from './community-discord.svg';

export const discord = { platform: 'Discord', href: 'https://discord.com/invite/M7NnHS9gNa', icon: discordLogo };

export function useCommunityLink() {
  const { t } = useI18n();
  const { platform, href, icon } = discord;
  return { href, icon, platform, label: t('Join OpenMotion on {platform}', { platform }) };
}

export function CommunityLink() {
  const { href, icon, label } = useCommunityLink();
  return <Tooltip label={label} side="bottom" lines={2}>
    <a className="motion-icon-button motion-community-link" href={href}
      target="_blank" rel="noopener noreferrer" aria-label={label}>
      <img src={icon} width="16" height="16" alt="" />
    </a>
  </Tooltip>;
}
