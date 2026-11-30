import { brand, designSystemAsset, platformIcons } from '../../../packages/design-system/index.js';
import { Button } from 'open-design-ui/button';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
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

/** Geometry read from `.om-game-targets` (publishTargets.css), so the sheet is the one source for both. */
export interface TrayGeometry { width: number; label: number; mark: number; gap: number }

/**
 * Splits the marks for one line after the label: publish platforms first, then ad networks. When they do not all
 * fit, the last slot becomes "+N" and the marks after it are hidden, so ad networks drop before publish platforms.
 */
export function partitionTargets<T>(geometry: TrayGeometry, stores: readonly T[], ads: readonly T[]) {
  const { width, label, mark, gap } = geometry;
  const all = [...stores, ...ads];
  // Each mark takes its size plus the gap before it; the first gap follows the label.
  const slots = Math.max(0, Math.floor((width - label) / (mark + gap)));
  const shownCount = slots >= all.length ? all.length : Math.max(0, slots - 1);
  return {
    stores: stores.slice(0, shownCount),
    ads: ads.slice(0, Math.max(0, shownCount - stores.length)),
    hidden: all.slice(shownCount),
  };
}

const px = (value: string, fallback: number) => Number.isFinite(parseFloat(value)) ? parseFloat(value) : fallback;

/**
 * One line of marks after a single label: publish platforms, then ad networks. When the line is too narrow, the marks
 * that do not fit are replaced by a "+N" button whose tooltip shows them above (ad networks drop first). Each name
 * shows above its mark on hover and is the mark's accessible name.
 */
export function PublishTargets() {
  const { t } = useI18n();
  const stores = useMemo(storeTargets, []);
  const ads = useMemo(adTargets, []);
  const root = useRef<HTMLDivElement>(null);
  const storeLabel = useRef<HTMLSpanElement>(null);
  // Content width, label width and mark geometry, measured after layout; the label is observed so a language change recomputes.
  const [geometry, setGeometry] = useState<TrayGeometry>({ width: Infinity, label: 0, mark: 32, gap: 10 });

  useLayoutEffect(() => {
    const node = root.current;
    if (!node) return;
    const measure = () => {
      const style = getComputedStyle(node);
      setGeometry({
        width: node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        label: storeLabel.current?.offsetWidth ?? 0,
        mark: px(style.getPropertyValue('--om-game-target-mark-size'), 32),
        gap: px(style.getPropertyValue('--om-game-target-gap'), 10),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const target of [node, storeLabel.current]) if (target) observer.observe(target);
    return () => observer.disconnect();
  }, []);

  const { stores: shownStores, ads: shownAds, hidden } = partitionTargets(geometry, stores, ads);

  const name = (target: Target) => target.translate ? t(target.name) : target.name;
  const glyph = (target: Target) => target.src
    ? <img src={target.src} alt="" draggable={false} />
    : <span className="om-game-target-badge" aria-hidden="true">{target.badge}</span>;
  const mark = (target: Target) => <li key={target.key} className="om-game-target"><Tooltip label={name(target)} side="top" delay={0}><span className="om-game-target-mark" role="img" aria-label={name(target)}>
    {glyph(target)}
  </span></Tooltip></li>;
  // A click pins the list open even when hovering already opened it; outside press or Escape closes it.
  const [moreOpen, setMoreOpen] = useState(false);
  const pinned = useRef(false);
  const changeMore = (next: boolean, details?: { reason?: string }) => {
    if (details?.reason === 'trigger-press') { pinned.current = true; setMoreOpen(true); return; }
    if (!next && pinned.current && details?.reason === 'trigger-hover') return;
    if (!next) pinned.current = false;
    setMoreOpen(next);
  };

  // The rest, shown above the "+N" button with their marks and names: on hover, and pinned open on click or keyboard.
  const more = hidden.length > 0 && <li className="om-game-target"><Popover
    side="top"
    openOnHover
    open={moreOpen}
    onOpenChange={changeMore}
    initialFocus={false}
    aria-label={t('More platforms')}
    trigger={<Button variant="plain" type="button" className="om-game-target-mark om-game-target-more" aria-label={`${t('More platforms')}: ${hidden.map(name).join(', ')}`}>+{hidden.length}</Button>}
  >
    <span className="om-game-targets-rest">{hidden.map(target => <span key={target.key} className="om-game-target">{glyph(target)}{name(target)}</span>)}</span>
  </Popover></li>;

  return <div ref={root} className="om-game-targets">
    <span ref={storeLabel} className="om-game-targets-label">{t('Publish and earn on')}</span>
    <ul aria-label={t('Publish and earn on')}>{shownStores.map(mark)}{!shownAds.length && more}</ul>
    {shownAds.length > 0 && <ul aria-label={t('Playable ads')}>{shownAds.map(mark)}{more}</ul>}
  </div>;
}
