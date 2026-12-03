// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validProperties } from '../../../tracking/core.ts';
import { studioEvents } from '../../../tracking/events.ts';
import { I18nProvider } from '../i18n/I18n';
import * as tracking from '../motion/tracking';
import { AdsTemplateRecreateDialog } from './AdsTemplateRecreateDialog';
import {
  reportAdsClick,
  reportAdsHubPageView,
  reportAdsRecreateModalShown,
  reportAdsReferenceUpload,
  reportAdsWorkbenchPageView,
  reportAdsWorkbenchSurfaceShown,
} from './adsTracking';
import type { CuratedAdTemplate } from './curatedAdTemplates';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_TEMPLATE: CuratedAdTemplate = {
  id: 'curated-ambre-perfume',
  titleZh: '琥珀香水光影主图',
  titleEn: 'Amber Perfume Hero',
  subZh: '冰块折射高级感主视觉',
  subEn: 'Luxury refracted studio still',
  brand: 'AMBRE',
  poster: '/ad-templates/ambre.webp',
  aspect: '3:4',
  promptZh: '商业广告拍摄提示词',
  promptEn: 'Commercial hero shot prompt',
  scenarioId: 'black-friday',
  createModality: 'image',
};

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
  vi.restoreAllMocks();
});

it('validates every Ads Studio event against the closed studioEvents schema and cloud allowlist', () => {
  const validClicks = [
    { page_name: 'creative_studio', area: 'ads_hero', element: 'start_use', studio_id: 'ads', scene_id: 'black-friday' },
    { page_name: 'creative_studio', area: 'ads_hero', element: 'try_prompt', studio_id: 'ads', scene_id: 'black-friday', prompt_edited: true },
    { page_name: 'creative_studio', area: 'ads_kits', element: 'open_scene', studio_id: 'ads', scene_id: 'ai-influencer', position: 1 },
    { page_name: 'creative_studio', area: 'ads_templates', element: 'open_template', studio_id: 'ads', template_id: 'curated-ambre-perfume', position: 0, modality: 'image' },
    { page_name: 'creative_studio', area: 'ads_recreate', element: 'start_use', studio_id: 'ads', template_id: 'curated-ambre-perfume', template_action: 'recreate_submit', modality: 'image', prompt_edited: false },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'select_chapter', studio_id: 'ads', scene_id: 'black-friday', chapter_index: 2 },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'reference_source_select', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'opengame' },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'expand_preview', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'cover-hero' },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'mode_switch', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'steam' },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'download_package', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'manifest', position: 4 },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'ask_agent_element', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'cover-banner' },
    { page_name: 'creative_studio', area: 'ads_workbench', element: 'copy', studio_id: 'ads', scene_id: 'design-full-chain', filter_value: 'xiaohongshu' },
  ] as const;

  for (const props of validClicks) {
    expect(validProperties(studioEvents, 'ui_click', props)).toBe(true);
  }

  const surfaceViews = [
    {
      page_name: 'creative_studio',
      area: 'ads_recreate',
      element: 'modal',
      studio_id: 'ads',
      template_id: 'curated-ambre-perfume',
    },
    {
      page_name: 'creative_studio',
      area: 'ads_workbench',
      element: 'detail',
      studio_id: 'ads',
      scene_id: 'design-full-chain',
      filter_value: 'steam',
    },
    {
      page_name: 'creative_studio',
      area: 'ads_workbench',
      element: 'modal',
      studio_id: 'ads',
      scene_id: 'design-full-chain',
      filter_value: 'channel-export',
    },
  ] as const;
  for (const view of surfaceViews) {
    expect(validProperties(studioEvents, 'surface_view', view)).toBe(true);
  }

  // Private/free-text fields must be rejected by the closed schema.
  expect(
    validProperties(studioEvents, 'ui_click', {
      ...validClicks[0],
      prompt: 'secret product copy',
    }),
  ).toBe(false);
  expect(
    validProperties(studioEvents, 'ui_click', {
      ...validClicks[0],
      url: 'https://private.shop/item',
    }),
  ).toBe(false);
});

it('reports Ads Studio hub/workbench page views, clicks and upload outcomes without leaking free text', async () => {
  const spy = vi.spyOn(tracking, 'trackMotion').mockResolvedValue('queued');
  const { loadReportingTransport } = await import('../motion/reporting');
  await loadReportingTransport();

  reportAdsHubPageView(true);
  reportAdsWorkbenchPageView('black-friday', false);
  reportAdsRecreateModalShown('curated-ambre-perfume');
  reportAdsWorkbenchSurfaceShown('detail', 'steam', 'design-full-chain');
  reportAdsClick('ads_templates', 'category_select', { filter: 'acquire' });
  reportAdsReferenceUpload(2, 1);
  reportAdsReferenceUpload(1, 0);
  reportAdsReferenceUpload(0, 0); // no-op

  expect(spy).toHaveBeenCalledTimes(7);
  expect(spy).toHaveBeenNthCalledWith(
    1,
    'page_view',
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'ads', has_project: true }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    2,
    'page_view',
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'ads', scene_id: 'black-friday', has_project: false }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    3,
    'surface_view',
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'ads', area: 'ads_recreate', element: 'modal', template_id: 'curated-ambre-perfume' }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    4,
    'surface_view',
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'ads', area: 'ads_workbench', element: 'detail', scene_id: 'design-full-chain', filter_value: 'steam' }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    5,
    'ui_click',
    expect.objectContaining({ page_name: 'creative_studio', studio_id: 'ads', area: 'ads_templates', element: 'category_select', filter_value: 'acquire' }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    6,
    'studio_asset_import_result',
    expect.objectContaining({ entry_point: 'template_reference', outcome: 'partial', requested_count: 2, added_count: 1, failed_count: 1 }),
  );
  expect(spy).toHaveBeenNthCalledWith(
    7,
    'studio_asset_import_result',
    expect.objectContaining({ entry_point: 'template_reference', outcome: 'failure', requested_count: 1, added_count: 0, failed_count: 1 }),
  );
});

it('deduplicates recreate modal surface_view across rerenders and tracks CTA clicks without leaking input values', async () => {
  const spy = vi.spyOn(tracking, 'trackMotion').mockResolvedValue('queued');
  const { loadReportingTransport } = await import('../motion/reporting');
  await loadReportingTransport();

  const onCreateSingle = vi.fn();
  const onUpgradeToKit = vi.fn();
  const renderDialog = () => (
    <I18nProvider initialLocale="en">
      <AdsTemplateRecreateDialog
        template={SAMPLE_TEMPLATE}
        onClose={vi.fn()}
        onCreateSingle={onCreateSingle}
        onUpgradeToKit={onUpgradeToKit}
      />
    </I18nProvider>
  );

  await act(async () => root!.render(renderDialog()));
  // Rerender with the same template must not double-count modal impression.
  await act(async () => root!.render(renderDialog()));

  const surfaceCalls = spy.mock.calls.filter(([event]) => event === 'surface_view');
  expect(surfaceCalls).toHaveLength(1);
  expect(surfaceCalls[0][1]).toEqual(
    expect.objectContaining({
      page_name: 'creative_studio',
      studio_id: 'ads',
      area: 'ads_recreate',
      element: 'modal',
      template_id: 'curated-ambre-perfume',
    }),
  );

  const primaryBtn = document.querySelector<HTMLButtonElement>('.om-ads-recreate-primary')!;
  await act(async () => primaryBtn.click());
  expect(onCreateSingle).toHaveBeenCalledOnce();

  const upsellBtn = document.querySelector<HTMLButtonElement>('.om-ads-recreate-upsell')!;
  await act(async () => upsellBtn.click());
  expect(onUpgradeToKit).toHaveBeenCalledOnce();

  const serialized = JSON.stringify(spy.mock.calls);
  expect(serialized).not.toContain('AMBRE');
  expect(serialized).not.toContain('Commercial hero shot prompt');
});
