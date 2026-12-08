import { Button } from 'open-design-ui/button';
import { useMemo, useState, type RefObject } from 'react';
import { Skeleton } from '../components/ui/Skeleton';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { groupBrandSeries, rankDiscoverySeries } from './brandStoryData';
import { ExploreShelf } from './ExploreShelf';
import { reportCreativeClick, type CreativeArea, type CreativePage } from './exploreTracking';
import { optionId, send } from './reporting';
import { collectionFacet, industryCollection, templateCollectionFacets, templatesInCollection, type TemplateCollection } from './templateCollections';
import { discoveryPurposes } from './templateDiscoveryTaxonomy';
import { TemplateGalleryCard, TopBrandsLabel } from './TemplateGalleryCard';
import { TemplateIndustryMenu } from './TemplateIndustryMenu';
import { useCoveredTemplates } from './useCoveredTemplates';
import { useTemplatePlayback } from './useTemplatePlayback';
import { trackMotion } from './tracking';
import { useLoadMoreOnScroll } from './useLoadMoreOnScroll';
import { useWorkspaceChrome } from './WorkspaceChromeContext';

const batchSize = 16;
const topBrandsLimit = 100;

/** `maxItems` caps the shelf (home preview): no scroll loading, a "View all" button opens the library instead. */
/** `tracking` says where the shelf sits: Motion Studio by default, the Explore home when it passes its own. */
export function MotionTemplateShelf({ root, active, maxItems, tracking = { page: 'creative_studio', area: 'studio_bar' } }: {
  root: RefObject<HTMLElement | null>; active: boolean; maxItems?: number; tracking?: { page: CreativePage; area: CreativeArea };
}) {
  const { locale, t } = useI18n();
  const { openLibrary, workspace, switchingDisabled } = useWorkspaceChrome();
  const { catalog, firstPage, failed, retry } = useCoveredTemplates(locale, true, { showFirstPage: true });
  const [collection, setCollection] = useState<TemplateCollection | null>(null);
  const [limit, setLimit] = useState(maxItems ?? batchSize);
  const [priority, setPriority] = useState<string | null>(null);
  const facet = collectionFacet(collection);
  const { purposes, industries } = useMemo(() => templateCollectionFacets(catalog ?? []), [catalog]);
  const categories: readonly (readonly [TemplateCollection | 'all', string])[] = catalog
    ? [['all', 'All'], ['top-100-brands', 'TOP 100 brands'], ...purposes.map(purpose => [`purpose:${purpose}`, purpose] as const), ['builtin', 'Editable templates']]
    : [['all', 'All']];
  const topBrands = collection === 'top-100-brands';
  // Same ranking as the Explore shelf: one lead work per brand, best-performing brands first.
  const matches = useMemo(() => topBrands
    ? rankDiscoverySeries(groupBrandSeries(catalog ?? [])).slice(0, topBrandsLimit).map(brand => brand.items[0])
    : templatesInCollection(catalog ?? firstPage?.items ?? [], collection), [catalog, firstPage, collection, topBrands]);
  const count = catalog ? matches.length : firstPage?.total;
  const visible = matches.slice(0, limit);
  const playing = useTemplatePlayback(root, visible.map(item => item.id).join('|'), active, true, priority, true);
  const hasMore = !maxItems && visible.length < matches.length;
  const capped = Boolean(maxItems) && visible.length < matches.length;
  // The next batch appears as the user scrolls toward the end of the shelf; no "More templates" click.
  const sentinel = useLoadMoreOnScroll(root, hasMore, () => {
    reportCreativeClick(tracking.page, tracking.area, 'load_more', { studio: 'motion' });
    setLimit(previous => previous + batchSize);
  }, `${collection}:${limit}`);
  const selectCollection = (next: TemplateCollection | null, group: 'uses' | 'industries' | 'editable' | 'brand') => {
    if (next === collection) return;
    setCollection(next);
    setLimit(maxItems ?? batchSize);
    setPriority(null);
    send('ui_click', { page_name: tracking.page, area: tracking.area, element: 'category_select', studio_id: 'motion',
      filter_group: group, ...optionId(collectionFacet(next)?.value ?? next ?? 'all') });
  };

  return <ExploreShelf<TemplateCollection | 'all'> title="Motion templates" categoriesLabel="Template categories" categories={categories} selected={collection ?? 'all'}
    renderCategory={value => value === 'top-100-brands' ? <TopBrandsLabel /> : undefined}
    onCategory={value => selectCollection(value === 'all' ? null : value, value === 'builtin' ? 'editable' : value === 'top-100-brands' ? 'brand' : 'uses')}
    filters={<TemplateIndustryMenu industries={industries} selected={facet?.key === 'industries' ? [facet.value] : undefined}
      onSelect={value => selectCollection(value ? industryCollection(value) : null, 'industries')} />}
    action="Template library" onOpen={trigger => {
      reportCreativeClick(tracking.page, tracking.area, 'view_all_templates', { studio: 'motion' });
      openLibrary(trigger, undefined, collection ?? undefined);
    }}>
    {count != null && <span className="om-muted" role="status">{t('{count} templates', { count })}</span>}
    {!failed && !catalog && !firstPage && <div className="om-studio-template-grid" role="status" aria-label={t('Loading templates…')}>
      {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} />)}</div>}
    <div className="om-studio-template-grid">
      {/* The home preview shows templates only; starting a blank project belongs to the Motion studio. */}
      {!maxItems && <article className="om-gallery-card" data-new-project="true">
        <div className="om-gallery-card-media">
          <Button variant="plain" type="button" className="om-studio-new-project-button" disabled={switchingDisabled}
            aria-label={t('New project')}
            onClick={event => {
              void trackMotion('ui_click', { page_name: 'studio', area: 'workspace', element: 'new_creation', interaction_method: event.detail === 0 ? 'keyboard' : 'pointer' });
              void workspace.create();
            }}>
            <span className="om-studio-new-project-icon" aria-hidden="true"><RemixIcon name="add-line" size={24} /></span>
            <strong>{t('New project')}</strong>
            <small>{t('Create blank project')}</small>
          </Button>
        </div>
      </article>}
      {visible.map((item, index) => {
        const tags = [...new Set([discoveryPurposes(item)[0], item.styles?.[0]].filter((tag): tag is string => Boolean(tag)))];
        return <TemplateGalleryCard key={item.id} template={item} active={playing.has(item.id)} onPriority={setPriority}
          brandCredit={topBrands || facet?.key === 'industries'}
          onSelect={(template, trigger) => {
            reportCreativeClick(tracking.page, tracking.area, 'open_template', { studio: 'motion', template: template.id, position: index + 1 });
            openLibrary(trigger, template);
          }} footer={tags.length > 0 && <div className="om-motion-template-tags">
            {tags.map(tag => <span key={tag} className="om-badge">{t(tag)}</span>)}
          </div>} />;
      })}
    </div>
    {/* Announces each automatically appended batch; the visible count above is the category total. */}
    {visible.length > 0 && <span className="sr-only" aria-live="polite">{t('{count} templates', { count: visible.length })}</span>}
    {catalog && !matches.length && <p className="om-muted">{t('No matching templates.')}</p>}
    {hasMore && <div ref={sentinel} className="om-shelf-sentinel" aria-hidden="true" />}
    {capped && <Button variant="ghost" className="om-button h-auto om-home-more" onClick={event => {
      reportCreativeClick(tracking.page, tracking.area, 'view_all_templates', { studio: 'motion' });
      openLibrary(event.currentTarget, undefined, collection ?? undefined);
    }}>{t('View all')}<RemixIcon name="arrow-right-line" size={16} /></Button>}
    {failed && <div className="om-discovery-empty" role="alert"><span>{t('Templates could not be loaded.')}</span>
      <Button variant="ghost" className="om-button h-auto" onClick={retry}>{t('Retry')}</Button></div>}
  </ExploreShelf>;
}
