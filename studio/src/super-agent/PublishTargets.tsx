import { brand, designSystemAsset, platformIcons } from '../../../packages/design-system/index.js';
import { Button } from 'open-design-ui/button';
import { useRef, useState } from 'react';
import { Popover } from '../components/ui/Popover';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { ENABLED_PUBLISH_PLATFORMS, gamePublishPlatform } from './gamePublish/platforms';
import { PLAYABLE_NETWORKS } from './gamePublish/playableNetworks';
import './publishTargets.css';

/** One mark in the tray: design-system artwork when bundled, otherwise the same text badge the Publish panel shows. */
interface Target { key: string; name: string; translate: boolean; src?: string; badge: string }

/**
 * Where a finished game can be published, read from the Publish wizard's own lists so the tray never claims a
 * platform it cannot reach. Platforms sharing a mark (Douyin Mini Game and Douyin Interactive Space) show once.
 */
function storeTargets(): Target[] {
  const seen = new Set<string>();
  const targets: Target[] = [{ key: 'opendesign', name: brand.website.name, translate: false, src: designSystemAsset(brand.loadingMark), badge: 'OD' }];
  for (const id of ENABLED_PUBLISH_PLATFORMS) {
    const platform = gamePublishPlatform(id);
    if (!platform) continue;
    const mark = platform.icon ?? platform.badge;
    if (seen.has(mark)) continue;
    seen.add(mark);
    targets.push({ key: id, name: platform.name, translate: true, src: platform.icon && designSystemAsset(platformIcons[platform.icon]), badge: platform.badge });
  }
  return targets;
}

/** MRAID is a format several networks accept, not a network of its own. */
const adTargets = (): Target[] => PLAYABLE_NETWORKS.filter(network => network.id !== 'mraid').map(network => ({
  key: network.id, name: network.short ?? network.name, translate: false, src: network.icon && designSystemAsset(platformIcons[network.icon]), badge: network.badge,
}));

const platforms = storeTargets();
const networks = adTargets();
const featured = platforms.filter(target => ['wechat', 'douyin-minigame', 'qq', 'taptap', 'xiaohongshu'].includes(target.key));

function TargetMark({ target }: { target: Target }) {
  return target.src
    ? <img className="om-game-target-icon" src={target.src} alt="" draggable={false} />
    : <span className="om-game-target-badge" aria-hidden="true">{target.badge}</span>;
}

export function PublishTargets() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const displayName = (target: Target) => target.translate ? t(target.name) : target.name;

  const changeOpen = (next: boolean, details?: { reason?: string }) => {
    if (details?.reason === 'trigger-press') {
      pinned.current = !pinned.current;
      setOpen(pinned.current);
      return;
    }
    if (!next && pinned.current && details?.reason === 'trigger-hover') return;
    if (!next) pinned.current = false;
    setOpen(next);
  };

  return (
    <div className="om-game-targets">
      <span>{t('Publish to')}</span>
      <ul className="om-game-targets-featured" aria-label={t('Platforms')}>
        {featured.map(target => (
          <li key={target.key}>
            <Tooltip label={displayName(target)} side="top" delay={0}>
              <span role="img" aria-label={displayName(target)}>
                <TargetMark target={target} />
              </span>
            </Tooltip>
          </li>
        ))}
      </ul>
      <Popover
        open={open}
        onOpenChange={changeOpen}
        openOnHover
        initialFocus={false}
        aria-label={t('Platforms')}
        trigger={<Button variant="plain" type="button" className="om-game-targets-all">{t('View all')}</Button>}
      >
        <div className="om-game-targets-directory">
          {[
            { title: t('Platforms'), entries: platforms },
            { title: t('Ad networks'), entries: networks },
          ].map(({ title, entries }) => (
            <section key={title}>
              <h3>{title}</h3>
              <ul aria-label={title}>
                {entries.map(target => (
                  <li key={target.key}>
                    <TargetMark target={target} />
                    <span>{displayName(target)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Popover>
    </div>
  );
}
