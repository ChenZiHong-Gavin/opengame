// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { AssetGenerationCard } from './AssetCreationVisuals';
import { AssetGenerationPlaceholder } from './AssetGenerationPlaceholder';
import type { GenerationJob } from '../../../shared/gateway';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const job = (error: string) => ({ id: 'job', projectId: 'project', state: 'failed', modality: 'video', prompt: 'Steam over a mug', error, createdAt: 0, updatedAt: 0,
  model: { id: 'account:wan-2.7', provider: 'account', modelId: 'wan-2.7', label: 'wan-2.7', modality: 'video', source: 'live', mode: 'text-to-video' } }) as GenerationJob;

it('shows a known failure reason in the interface language and keeps other details unchanged', async () => {
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  const render = (error: string) => act(async () => root.render(<I18nProvider initialLocale="zh-CN"><AssetGenerationCard job={job(error)} onCancel={() => {}} onView={() => {}} /></I18nProvider>));
  const details = () => container.querySelector('.om-creation-job-error p')?.textContent;
  await render('OpenDesign rejected this request for the selected model. Choose another model or change the options, then try again.');
  expect(details()).toBe('OpenDesign 拒绝了当前模型的这次请求。请换一个模型或调整参数后重试。');
  await render('Provider HTTP 500');
  expect(details()).toBe('Provider HTTP 500');
  await act(async () => root.unmount()); container.remove();
});

it('renders queued_busy with reassuring localized copy in both AssetGenerationCard and AssetGenerationPlaceholder', async () => {
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  const baseJob: GenerationJob = {
    id: 'job-busy',
    state: 'queued',
    phase: 'queued_busy',
    modality: 'image',
    prompt: 'Cyberpunk skyline',
    model: { id: 'account:seedream-5.0-flash', provider: 'account', modelId: 'seedream-5.0-flash', label: 'Seedream 5.0', modality: 'image', source: 'live', mode: 'text-to-image' },
    parameters: {},
    requestHash: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    busyRequeueCount: 1,
    nextAttemptAt: Date.now() + 8_000,
    assets: [],
  };

  await act(async () => root.render(
    <I18nProvider initialLocale="zh-CN">
      <AssetGenerationCard job={baseJob} onCancel={() => {}} onView={() => {}} />
      <AssetGenerationPlaceholder job={baseJob} onCancel={() => {}} onView={() => {}} />
    </I18nProvider>,
  ));
  expect(container.querySelector('.om-creation-status')?.textContent).toBe('服务较忙，正在自动排队重试…');
  expect(container.querySelector('.om-placeholder-status-line')?.textContent).toBe('服务较忙，正在自动排队重试…');
  expect(container.querySelector('.om-placeholder-stage')?.getAttribute('data-phase')).toBe('queued_busy');

  const plainQueued: GenerationJob = { ...baseJob, phase: 'queued', busyRequeueCount: undefined, nextAttemptAt: undefined };
  await act(async () => root.render(
    <I18nProvider initialLocale="zh-CN">
      <AssetGenerationPlaceholder job={plainQueued} onCancel={() => {}} onView={() => {}} />
    </I18nProvider>,
  ));
  expect(container.querySelector('.om-placeholder-status-line')?.textContent).toBe('排队中');

  await act(async () => root.render(
    <I18nProvider key="en" initialLocale="en">
      <AssetGenerationPlaceholder job={baseJob} onCancel={() => {}} onView={() => {}} />
    </I18nProvider>,
  ));
  expect(container.querySelector('.om-placeholder-status-line')?.textContent).toBe('Service busy · retrying automatically…');

  await act(async () => root.unmount()); container.remove();
});
