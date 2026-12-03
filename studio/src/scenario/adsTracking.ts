// Tracking reporters for Ads Studio (/studios/ads, /scenarios, recreate modal and 3-step workbench).
// Follows OpenMotion's closed-schema page_name + area + element convention (see tracking/INTEGRATION.md).
// Never sends prompts, product URLs, brand names, selling points, file names, or raw error messages.
import { embeddedView, newTrackingId, optionId, send, slugField, type Fields } from '../motion/reporting';

type Click = Fields<'ui_click'>;
export type AdsArea = Extract<
  Click['area'],
  'ads_hero' | 'ads_kits' | 'ads_templates' | 'ads_recreate' | 'ads_workbench'
>;

const ADS_PAGE = { page_name: 'creative_studio', studio_id: 'ads' } as const;

/** One page_view per Ads Studio hub activation. */
export function reportAdsHubPageView(hasProject: boolean): void {
  send('page_view', {
    ...ADS_PAGE,
    view_id: newTrackingId(),
    embedded: embeddedView(),
    has_project: hasProject,
  });
}

/** One page_view per Ads Studio 3-step workbench activation, tagged with the scenario slug. */
export function reportAdsWorkbenchPageView(scenarioId: string, hasProject: boolean): void {
  send('page_view', {
    ...ADS_PAGE,
    view_id: newTrackingId(),
    embedded: embeddedView(),
    has_project: hasProject,
    ...slugField('scene_id', scenarioId),
  });
}

/** One surface_view when the "Recreate this template" modal opens for a curated template slug. */
export function reportAdsRecreateModalShown(templateId: string): void {
  send('surface_view', {
    ...ADS_PAGE,
    area: 'ads_recreate',
    element: 'modal',
    ...slugField('template_id', templateId),
  });
}

/** One surface_view when an OpenAds workbench modal or preview detail opens (closed slug only). */
export function reportAdsWorkbenchSurfaceShown(
  element: 'modal' | 'detail',
  filterValue?: string,
  sceneId?: string,
): void {
  send('surface_view', {
    ...ADS_PAGE,
    area: 'ads_workbench',
    element,
    ...slugField('scene_id', sceneId),
    ...(filterValue === undefined ? {} : optionId(filterValue)),
  });
}

export type AdsClickFields = {
  sceneId?: string;
  templateId?: string;
  filter?: string;
  filterValue?: string;
  position?: number;
  chapterIndex?: number;
  modality?: Click['modality'];
  templateAction?: Click['template_action'];
  promptEdited?: boolean;
};

/** Intentional Ads Studio UI interaction, limited to catalogue slugs, indices, and booleans. */
export function reportAdsClick(
  area: AdsArea,
  element: Click['element'],
  fields: AdsClickFields = {},
): void {
  const {
    sceneId,
    templateId,
    filter,
    filterValue,
    position,
    chapterIndex,
    modality,
    templateAction,
    promptEdited,
  } = fields;
  const resolvedFilter = filterValue ?? filter;
  send('ui_click', {
    ...ADS_PAGE,
    area,
    element,
    ...slugField('scene_id', sceneId),
    ...slugField('template_id', templateId),
    ...(resolvedFilter === undefined ? {} : optionId(resolvedFilter)),
    ...(position === undefined ? {} : { position: Math.max(0, Math.floor(position)) }),
    ...(chapterIndex === undefined ? {} : { chapter_index: Math.max(0, Math.floor(chapterIndex)) }),
    ...(modality ? { modality } : {}),
    ...(templateAction ? { template_action: templateAction } : {}),
    ...(promptEdited === undefined ? {} : { prompt_edited: promptEdited }),
  });
}

/** Observed reference upload outcome in Ads Studio recreate modal or 3-step workbench. */
export function reportAdsReferenceUpload(requested: number, added: number): void {
  const safeRequested = Math.max(0, Math.floor(requested));
  const safeAdded = Math.max(0, Math.min(safeRequested, Math.floor(added)));
  const failed = Math.max(0, safeRequested - safeAdded);
  if (safeRequested === 0) return;
  send('studio_asset_import_result', {
    entry_point: 'template_reference',
    outcome: safeAdded === 0 ? 'failure' : failed > 0 ? 'partial' : 'success',
    requested_count: safeRequested,
    added_count: safeAdded,
    failed_count: failed,
  });
}
