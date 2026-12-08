// Reports for Explore, the top creative navigation and the creative Studio pages (Design, Cinema, Sound,
// Motion landing and model overview). They follow the page_name + area + element convention of the
// other page reporters. Destinations are catalogue ids only; prompts, example copy and model labels never leave the browser.
import type { GameCard } from '../../../shared/game-contract';
import type { StudioDestination } from './creativeStudios';
import { gameFields } from './game/gameTracking';
import { embeddedView, modelFields, newTrackingId, optionId, send, slugField, type Fields } from './reporting';

type Click = Fields<'ui_click'>;
export type CreativePage = NonNullable<Click['page_name']>;
export type CreativeArea = Extract<Click['area'], 'asset_create' | 'creative_nav' | 'explore_tabs' | 'explore_spotlight' | 'explore_featured' | 'explore_feed' | 'explore_collection' | 'capability_index' | 'studio_bar' | 'model_overview'>;
type Medium = NonNullable<Click['medium']>;
/** The primary navigation this build renders. Sent with navigation clicks and creative page views so the top bar and the sidebar can be compared. */
export const NAV_LAYOUT: NonNullable<Click['nav_layout']> = 'sidebar';

/** What a click or view is about, as catalogue ids. Values that are not bounded slugs are left out. */
export type CreativeTarget = {
  studio?: string; scene?: string; model?: string | null; skill?: string; template?: string; community?: string | null;
  navTarget?: string; slide?: string; collection?: string; medium?: Medium | null; position?: number; inOverflow?: boolean;
  client?: Click['mcp_client']; expanded?: boolean; selected?: boolean;
};

export const destinationTarget = (destination: StudioDestination | null | undefined): CreativeTarget =>
  destination ? { studio: destination.studio.id, scene: destination.scene.id, model: destination.model } : {};

function targetFields(target: CreativeTarget) {
  return {
    ...slugField('studio_id', target.studio), ...slugField('scene_id', target.scene), ...modelFields(target.model),
    ...slugField('skill_id', target.skill), ...slugField('template_id', target.template), ...slugField('explore_community', target.community ?? undefined),
    ...slugField('nav_target', target.navTarget), ...slugField('slide_id', target.slide), ...slugField('collection_id', target.collection),
    ...(target.medium ? { medium: target.medium } : {}), ...(target.position === undefined ? {} : { position: target.position }),
    ...(target.inOverflow === undefined ? {} : { in_overflow: target.inOverflow }), ...(target.client ? { mcp_client: target.client } : {}),
    ...(target.expanded === undefined ? {} : { expanded: target.expanded }), ...(target.selected === undefined ? {} : { selected: target.selected }),
  };
}

export function reportCreativeClick(
  page: CreativePage,
  area: CreativeArea,
  element: Click['element'],
  target: CreativeTarget = {},
  attribution?: { hookId?: Click['hook_id']; entryId?: string; hook_id?: Click['hook_id']; entry_id?: string },
) {
  const hookId = attribution?.hook_id ?? attribution?.hookId;
  const entryId = attribution?.entry_id ?? attribution?.entryId;
  send('ui_click', {
    page_name: page,
    area,
    element,
    ...(area === 'creative_nav' ? { nav_layout: NAV_LAYOUT } : {}),
    ...targetFields(target),
    ...(hookId ? { hook_id: hookId } : {}),
    ...(entryId ? { entry_id: entryId } : {}),
  });
}

/**
 * The navigation the viewed page actually renders, matching WorkspaceFrame: on wide screens the Explore home,
 * Community, MCP, Skills and the Image/Video create pages use the top bar; everything else the sidebar.
 */
function pageNavLayout(page: string, community: string | null | undefined, medium: string | null | undefined): NonNullable<Click['nav_layout']> {
  if (typeof window === 'undefined' || window.innerWidth < 768) return NAV_LAYOUT;
  const path = window.location.pathname.replace(/\/$/, '');
  if (page === 'explore' && !community && (!medium || medium === 'all')) return 'top';
  if (path.startsWith('/create/') || path.startsWith('/mcp-setup') || path.startsWith('/skills') || path === '/explore/community') return 'top';
  return NAV_LAYOUT;
}

type ViewPage = Extract<CreativePage, 'explore' | 'creative_studio' | 'model_overview'>;
export function reportCreativePageView(page: ViewPage, hasProject: boolean, target: CreativeTarget & { landing?: boolean } = {}) {
  const { studio, scene, model, community, medium, landing } = target;
  const navLayout = pageNavLayout(page, community, medium);
  send('page_view', { page_name: page, view_id: newTrackingId(), embedded: embeddedView(), has_project: hasProject,
    ...slugField('studio_id', studio), ...slugField('scene_id', scene), ...modelFields(model),
    ...slugField('explore_community', community ?? undefined), ...(medium ? { medium } : {}), ...(landing === undefined ? {} : { landing }), nav_layout: navLayout });
}



export function reportExploreCollectionBannerView(collectionId: string) {
  send('surface_view', {
    page_name: 'explore',
    area: 'explore_collection',
    element: 'banner',
    ...slugField('collection_id', collectionId),
    ...slugField('hub_id', collectionId),
  });
}

// ---------- Model hub ----------
type HubArea = Extract<Click['area'], `hub_${string}`>;
/** A model hub click. Video titles, creators and search text never become fields; a scene filter is sent as a stable id. */
export function reportHubClick(hub: string, area: HubArea, element: Click['element'],
  fields: { video?: string; position?: number; model?: string; signedIn?: boolean; filter?: string; action?: Click['template_action']; hookId?: Click['hook_id']; entryId?: string; campaignId?: Click['campaign_id']; collection?: string; game?: GameCard | null; destination?: Click['destination'] } = {}) {
  const { video, position, model, signedIn, filter, action, hookId, entryId, campaignId, collection, game, destination } = fields;
  const filterId = filter === undefined ? {} : optionId(filter);
  send('ui_click', { page_name: 'model_hub', area, element, ...slugField('hub_id', hub), ...slugField('collection_id', collection), ...slugField('hub_video_id', video), ...modelFields(model),
    ...(game ? gameFields(game) : {}),
    ...(position === undefined ? {} : { position }), ...(signedIn === undefined ? {} : { signed_in: signedIn }), ...filterId, ...(action ? { template_action: action } : {}),
    ...(hookId ? { hook_id: hookId } : {}), ...(entryId ? { entry_id: entryId } : {}), ...(campaignId ? { campaign_id: campaignId } : {}), ...(destination ? { destination } : {}) });
}
export function reportHubPageView(hub: string, hasProject: boolean, signedIn: boolean) {
  send('page_view', { page_name: 'model_hub', view_id: newTrackingId(), embedded: embeddedView(), has_project: hasProject, ...slugField('hub_id', hub), signed_in: signedIn });
}
