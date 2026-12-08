import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useState } from 'react';
import type { CatalogModel } from '../../../../shared/model-catalog';
import { useI18n } from '../../i18n/I18n';
import { Skeleton } from '../../components/ui/Skeleton';
import { motionApi } from '../useWorkspace';
import { send, slugField } from '../reporting';
import './gameAssets3D.css';
import { ChipRail } from './ChipRail';

/** Built-in 3D props from the model catalog (`opengame-kits:<category>/<name>`), with their category. */
export interface GameAsset { id: string; title: string; thumbnailUrl: string; category: string }

/** Category labels in the order the chips show them; unknown categories follow, unlabelled. */
const CATEGORY_LABELS: Record<string, string> = {
  characters: 'Characters',
  vehicles: 'Vehicles',
  weapons: 'Weapons',
  environment: 'Environment',
  nature: 'Nature',
  obstacles: 'Obstacles',
  pickups: 'Pickups',
  mechanisms: 'Mechanisms',
  towers: 'Towers',
};
const KIT_ID = /^opengame-kits:([a-z0-9_-]+)\/[a-z0-9_-]+$/;
const track = { page_name: 'creative_studio', studio_id: 'game', area: 'game_market' } as const;

/** Every built-in kit, following the catalog's pages (two today). Stops after a few pages to stay bounded. */
export async function loadGameAssets(): Promise<GameAsset[]> {
  const assets: GameAsset[] = [];
  let cursor: string | null | undefined;
  for (let page = 0; page < 5; page++) {
    const { models, nextCursor } = await motionApi<{ models: CatalogModel[]; nextCursor?: string | null }>(
      `/model-catalog/search?q=opengame-kits&dimension=3d${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    for (const model of models) {
      const category = KIT_ID.exec(model.id)?.[1];
      if (category && model.thumbnailUrl) assets.push({ id: model.id, title: model.title, thumbnailUrl: model.thumbnailUrl, category });
    }
    if (!nextCursor) break;
    cursor = nextCursor;
  }
  return assets;
}

/**
 * The Game Studio's Free assets tab: the built-in 3D props with category chips and a grid of previews.
 * Choosing a prop hands back a brief that names it; the studio puts it in the composer without sending.
 */
export function GameAssets3D({ onUse, load = loadGameAssets }: { onUse: (prompt: string, asset: GameAsset) => void; load?: () => Promise<GameAsset[]> }) {
  const { t } = useI18n();
  const [assets, setAssets] = useState<GameAsset[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [category, setCategory] = useState('all');
  useEffect(() => {
    let active = true;
    setFailed(false);
    void load().then(list => { if (active) setAssets(list); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [load, attempt]);
  const categories = useMemo(() => {
    const present = new Set((assets ?? []).map(asset => asset.category));
    return [...Object.keys(CATEGORY_LABELS).filter(id => present.has(id)), ...[...present].filter(id => !(id in CATEGORY_LABELS))];
  }, [assets]);
  const label = (id: string) => (CATEGORY_LABELS[id] ? t(CATEGORY_LABELS[id], undefined, '3D asset category') : id);
  const matches = (assets ?? []).filter(asset => category === 'all' || asset.category === category);

  if (failed) {
    return <div className="om-game-assets-empty" role="alert">
      <span>{t('Free assets could not be loaded.')}</span>
      <Button type="button" variant="secondary" className="om-button" onClick={() => setAttempt(n => n + 1)}>{t('Retry')}</Button>
    </div>;
  }
  return (
    <section className="om-game-assets" aria-label={t('Free assets')}>
      <div className="om-game-assets-bar">
        <ChipRail className="om-game-assets-chips" role="group" aria-label={t('Free asset categories')}>
          {['all', ...categories].map(id => (
            <Button key={id} variant="plain" type="button" className="om-game-assets-chip" aria-pressed={category === id} onClick={() => {
              send('ui_click', { ...track, element: 'category_select', resource_id: 'opengame-kits', ...slugField('filter_value', id) });
              setCategory(id);
            }}>{id === 'all' ? t('All') : label(id)}</Button>
          ))}
        </ChipRail>
        {assets && <span className="om-muted" role="status">{t('{count} 3D props', { count: matches.length })}</span>}
      </div>
      {assets && !assets.length ? <p className="om-muted">{t('No free assets yet.')}</p> : (
        <ul className="om-game-assets-grid">
          {!assets && Array.from({ length: 10 }, (_, index) => <li key={index}><Skeleton /></li>)}
          {matches.map((asset, index) => (
            <li key={asset.id}>
              <Button variant="plain" type="button" className="om-game-asset" title={asset.title} onClick={() => {
                // `environment/brazier_pillar` reports as `environment-brazier-pillar` (tracking slugs allow letters, digits and hyphens).
                send('ui_click', { ...track, element: 'open_asset', position: index + 1, ...slugField('resource_id', asset.id.replace(/^opengame-kits:/, '').replace(/[/_]/g, '-')) });
                onUse(t('Make a 3D game with the built-in prop “{title}” ({id}).', { title: asset.title, id: asset.id }), asset);
              }}>
                <img src={asset.thumbnailUrl} alt="" loading="lazy" />
                <span><strong>{asset.title}</strong><small className="om-muted">{label(asset.category)}</small></span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
