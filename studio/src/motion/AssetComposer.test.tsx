import { findMediaStudio, findTechniqueStudio } from '../../../shared/studio-catalog';
// @vitest-environment happy-dom
import { act, useState, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { trackMotion } from './tracking';
import { loadReportingTransport } from './reporting';
import { validProperties, uuid } from '../../../tracking/core';
import { studioEvents } from '../../../tracking/events';
import { AssetComposer, type AssetDraft } from './AssetComposer';
import type { Model, ProviderState } from '../../../shared/gateway';
import { defaultCapabilities, type CapabilityDefinition } from '../../../shared/capability-registry';
const { generate, loadGateway, gatewayRequest, chrome, translate } = vi.hoisted(() => ({
  generate: vi.fn(), loadGateway: vi.fn(), gatewayRequest: vi.fn(), translate: vi.fn((text: string, _values?: Record<string, unknown>) => text),
  chrome: { openModelSettings: vi.fn(), openProviderSettings: vi.fn(), openAccountSettings: vi.fn(), openSubscriptionSettings: vi.fn() },
}));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('./assetClient', () => ({ assetRequest: generate }));
vi.mock('./gatewayClient', () => ({ loadGateway, gatewayRequest, invalidateGatewayCache: vi.fn() }));
vi.mock('./AssetConversation', () => ({ AssetConversation: () => null }));
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: translate }) }));
vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => chrome }));
const model: Model = { id: 'codex:image', provider: 'codex', modelId: 'image', label: 'Codex Image', modality: 'image', source: 'builtin', mode: 'text-to-image' };
let root: Root, container: HTMLDivElement;
const created = vi.fn();
const props: ComponentProps<typeof AssetComposer> = {
  active: true, draft: { modality: 'image', model: model.id, prompt: 'Continue the original', parameters: { size: '1536x1024', custom: { value: 7 } }, references: [] },
  setDraft: vi.fn(), agentReferences: [], setAgentReferences: vi.fn(), jobs: [], mode: 'direct', onMode: vi.fn(), taskIds: {},
  history: { tasks: [], loading: false, onRetry: vi.fn(), onSelect: vi.fn() }, selectingTask: false,
  onNew: vi.fn(), onChatChanged: vi.fn(), onChatStarted: vi.fn(), onCancel: vi.fn(), onView: vi.fn(), onReference: vi.fn(), onCreated: created, onError: vi.fn(), onClose: vi.fn(),
};
beforeEach(async () => { await loadReportingTransport(); vi.clearAllMocks(); loadGateway.mockResolvedValue({ models: [model], status: { providers: [{ id: 'codex', available: true }], routes: {} } }); container = document.createElement('div'); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
it('temporarily hides the Agent tab and keeps direct generation available when viewing a conversation', async () => {
  await act(async () => root.render(<AssetComposer {...props} mode="agent" />));
  expect(container.querySelector('button[aria-label="Agent conversation"]')).toBeNull();
  const direct = container.querySelector<HTMLButtonElement>('button[aria-label="Direct generation"]')!;
  expect(direct.textContent).toBe('Generate');
  expect(direct.getAttribute('aria-pressed')).toBe('false');
  await act(async () => direct.click());
  expect(props.onMode).toHaveBeenCalledExactlyOnceWith('direct');
});
it('restores native and custom parameters without submitting until explicitly requested', async () => {
  generate.mockResolvedValue({ job: { id: 'new-job' } });
  await act(async () => root.render(<AssetComposer {...props} />));
  expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Continue the original');
  expect(generate).not.toHaveBeenCalled();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'generate', model: model.id, prompt: 'Continue the original', parameters: props.draft.parameters }));
  expect(created).toHaveBeenCalledWith({ id: 'new-job' });
});
it('does not silently replace the historical model with an available default', async () => {
  await act(async () => root.render(<AssetComposer {...props} draft={{ ...props.draft, model: 'missing:model' }} />));
  expect(container.textContent).toContain('This task’s model is unavailable');
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(true);
  expect(generate).not.toHaveBeenCalled();
});
it.each([
  ['prompt', { prompt: 'A new idea typed while waiting' }],
  ['model', { model: 'other:image' }],
  ['references', { references: [{ name: 'New reference', reference: { assetId: 'asset', versionId: 'version' } }] }],
  ['parameters', { parameters: { size: '1024x1024' } }],
] as const)('preserves pending %s edits while recording the submitted job', async (_field, changes) => {
  let resolve!: (value: unknown) => void;
  generate.mockImplementation(() => new Promise(done => { resolve = done; }));
  let latest!: AssetDraft, update!: ComponentProps<typeof AssetComposer>['setDraft'];
  function Harness() {
    const [draft, setDraft] = useState(props.draft); latest = draft; update = setDraft;
    return <AssetComposer {...props} draft={draft} setDraft={setDraft} />;
  }
  await act(async () => root.render(<Harness />));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  const edited = { ...props.draft, ...structuredClone(changes) } as AssetDraft;
  await act(async () => update(edited));
  await act(async () => resolve({ job: { id: 'submitted-job' } }));
  expect(latest).toBe(edited);
  expect(created).toHaveBeenCalledExactlyOnceWith({ id: 'submitted-job' });
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: props.draft.prompt, model: model.id, parameters: props.draft.parameters, references: [] }));
});
it('sends one reference to an account image model that reports editing support', async () => {
  const account: Model = { id: 'account:image', provider: 'account', modelId: 'image', label: 'Account Image', modality: 'image', source: 'live', mode: 'text-to-image', supportsImageReference: true };
  const basic: Model = { ...account, id: 'account:basic', modelId: 'basic', label: 'Account Basic', supportsImageReference: undefined };
  loadGateway.mockResolvedValue({ models: [account, basic], status: { providers: [{ id: 'account', available: true }], routes: {} } });
  generate.mockResolvedValue({ job: { id: 'edit-job' } });
  const references = [{ name: 'Cup', reference: { assetId: 'asset', versionId: 'version' } }];
  const draft = { ...props.draft, model: basic.id, parameters: {}, references };
  await act(async () => root.render(<AssetComposer {...props} draft={draft} />));
  expect(container.textContent).toContain('This model cannot use asset references');
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(true);
  await act(async () => root.render(<AssetComposer {...props} draft={{ ...draft, model: account.id }} />));
  expect(container.textContent).toContain('This model edits up to {count} image references.');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'generate', model: account.id, mode: 'text-to-image', references: [references[0].reference] }));
});

it.each(['image', 'video'] as const)('uses the model reference contract for Cloud %s', async modality => {
  const cloud: Model = { id: 'opendesign:references', provider: 'opendesign', modelId: 'references', label: 'Cloud', modality,
    source: 'live', mode: `text-to-${modality}`, supportsImageReference: modality === 'image', maxInputImages: modality === 'image' ? 20 : 1 };
  loadGateway.mockResolvedValue({ models: [cloud], status: { providers: [{ id: 'opendesign', available: true }], routes: {} } });
  generate.mockResolvedValue({ job: { id: 'cloud-reference-job' } });
  const references = Array.from({ length: cloud.maxInputImages! }, (_, index) => ({ name: `Reference ${index}`, reference: { assetId: `asset-${index}`, versionId: 'version' } }));
  await act(async () => root.render(<AssetComposer {...props} draft={{ ...props.draft, modality, model: cloud.id, parameters: {}, references }} />));
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(false);
  expect(container.querySelector<HTMLButtonElement>('.om-creation-reference')?.disabled).toBe(true);
  expect(container.textContent).toContain(modality === 'video' ? 'This video model uses one image as its first frame.' : 'This model edits up to {count} image references.');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: cloud.id, references: references.map(item => item.reference) }));
  await act(async () => root.render(<AssetComposer {...props} draft={{ ...props.draft, modality, model: cloud.id, references: [...references, references[0]] }} />));
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(true);
});

const cloudImage: Model = { ...model, id: 'opendesign:sunburst', provider: 'opendesign', source: 'live', supportsImageReference: undefined };
const cloudState = (models: Model[]) => ({ models, status: { providers: [{ id: 'opendesign', available: true }], routes: {} } });
it('syncs unknown Cloud capability without remounting or losing the draft and references', async () => {
  loadGateway.mockResolvedValue(cloudState([cloudImage])); gatewayRequest.mockResolvedValue({});
  const draft = { ...props.draft, model: cloudImage.id, references: [{ name: 'Cup', reference: { assetId: 'a', versionId: 'v' } }] };
  await act(async () => root.render(<AssetComposer {...props} draft={draft} />));
  expect(container.textContent).toContain('Image editing capability is unknown');
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(true);
  loadGateway.mockResolvedValue(cloudState([{ ...cloudImage, supportsImageReference: true, maxInputImages: 3 }]));
  await act(async () => Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Sync models')!.click());
  expect(gatewayRequest).toHaveBeenCalledExactlyOnceWith('settings/providers/opendesign/sync', 'POST', {});
  expect(container.querySelector<HTMLButtonElement>('.om-creation-reference')!.disabled).toBe(false);
  expect(container.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(draft.prompt);
  expect(container.textContent).toContain('Cup'); expect(props.setDraft).not.toHaveBeenCalled(); expect(generate).not.toHaveBeenCalled();
});
it('discards an earlier model response after settings change and keeps a removed model selected for validation', async () => {
  let release!: (value: unknown) => void;
  loadGateway.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })).mockResolvedValue(cloudState([]));
  await act(async () => root.render(<AssetComposer {...props} draft={{ ...props.draft, model: cloudImage.id }} />));
  await act(async () => window.dispatchEvent(new Event('motion:gateway-changed')));
  await act(async () => release(cloudState([{ ...cloudImage, supportsImageReference: true }])));
  expect(container.textContent).toContain('This task’s model is unavailable');
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(true);
  expect(props.setDraft).not.toHaveBeenCalled();
  gatewayRequest.mockResolvedValue({}); loadGateway.mockResolvedValue(cloudState([{ ...cloudImage, supportsImageReference: true }]));
  await act(async () => Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Sync models')!.click());
  expect(gatewayRequest).toHaveBeenCalledExactlyOnceWith('settings/providers/opendesign/sync', 'POST', {});
  expect(container.textContent).not.toContain('This task’s model is unavailable');
});
it('distinguishes explicit unsupported capability from unknown and reports failed sync', async () => {
  const draft = { ...props.draft, model: cloudImage.id, references: [{ name: 'Cup', reference: { assetId: 'a', versionId: 'v' } }] };
  loadGateway.mockResolvedValue(cloudState([{ ...cloudImage, supportsImageReference: false }]));
  await act(async () => root.render(<AssetComposer {...props} draft={draft} />));
  expect(container.textContent).toContain('This model cannot use asset references');
  expect(container.textContent).not.toContain('Sync models');
  loadGateway.mockResolvedValue(cloudState([cloudImage]));
  await act(async () => window.dispatchEvent(new Event('motion:gateway-changed')));
  gatewayRequest.mockRejectedValue(new Error('Catalogue unavailable'));
  await act(async () => Array.from(container.querySelectorAll('button')).find(b => b.textContent === 'Sync models')!.click());
  expect(props.onError).toHaveBeenCalledWith('Catalogue unavailable'); expect(generate).not.toHaveBeenCalled();
});

const firstFrame = [{ name: 'Portrait', reference: { assetId: 'portrait', versionId: 'first-version' } }];
const cloudVideo = (modelId = 'wan-2.7'): Model => ({
  id: `opendesign:${modelId}`, provider: 'opendesign', modelId, label: 'Cloud video', modality: 'video', source: 'live',
  mode: 'text-to-video', maxInputImages: 1, defaults: { ratio: '16:9', duration: 5 },
  generationOptions: { delivery: 'provider', fields: [{ key: 'ratio', label: 'Aspect ratio', kind: 'choice', presentation: 'ratio',
    choices: ['16:9', '9:16', 'adaptive'].map(value => ({ value, label: value })) }] },
});

it.each(['wan-2.7', 'doubao-seedance-2-5-260628'])('shows first-frame geometry and excludes inherited ratio when submitting %s', async modelId => {
  const selected = cloudVideo(modelId);
  loadGateway.mockResolvedValue(cloudState([selected])); generate.mockResolvedValue({ job: { id: 'i2v-job' } });
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'video', model: selected.id, prompt: 'Walk forward', references: firstFrame }} />));
  expect(container.textContent).toContain('Aspect ratio follows the first frame.');
  expect(container.querySelector('.om-generation-summary')!.textContent).toContain('Follows first frame');
  expect(container.querySelector('.om-generation-summary')!.textContent).not.toContain('16:9');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
  expect(document.querySelector('.om-generation-ratios')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ parameters: {}, references: firstFrame.map(item => item.reference) }));
});

it('holds the text-to-video quick choice while a first frame is attached and restores it after removal', async () => {
  const selected = cloudVideo();
  loadGateway.mockResolvedValue(cloudState([selected])); generate.mockResolvedValue({ job: { id: 'i2v-job' } });
  let update!: ComponentProps<typeof AssetComposer>['setDraft'];
  function Harness() {
    const [draft, setDraft] = useState<AssetDraft>({ modality: 'video', model: selected.id, prompt: 'Walk forward', references: [] });
    update = setDraft;
    return <AssetComposer {...props} draft={draft} setDraft={setDraft} />;
  }
  await act(async () => root.render(<Harness />));
  const ratioTrigger = () => container.querySelector<HTMLButtonElement>('button[aria-label="Aspect ratio"]')!;
  await act(async () => ratioTrigger().click());
  const ratio = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.om-generation-ratios button')).find(button => button.textContent === '9:16');
  await act(async () => ratio()!.click());
  expect(ratioTrigger().textContent).toContain('9:16');
  await act(async () => update(current => ({ ...current, references: firstFrame })));
  expect(ratio()).toBeUndefined();
  expect(container.textContent).toContain('Remove it to restore your text-to-video ratio.');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate.mock.calls[0][0].parameters).toEqual({});
  await act(async () => container.querySelector<HTMLButtonElement>('.om-asset-references .om-badge')!.click());
  expect(container.textContent).not.toContain('Aspect ratio follows the first frame.');
  expect(ratioTrigger().textContent).toContain('9:16');
  await act(async () => ratioTrigger().click());
  expect(ratio()!.getAttribute('aria-pressed')).toBe('true');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate.mock.calls[1][0]).toEqual(expect.objectContaining({ parameters: { ratio: '9:16' }, references: [] }));
});

it('omits the restored ratio from first-frame requests while retaining it in the draft and dropping hidden fields', async () => {
  const selected = cloudVideo(); loadGateway.mockResolvedValue(cloudState([selected]));
  generate.mockResolvedValue({ job: { id: 'first-frame-job' } });
  const draft: AssetDraft = { modality: 'video', model: selected.id, prompt: 'Walk forward', parameters: { ratio: '9:16', seed: 7 }, references: firstFrame };
  await act(async () => root.render(<AssetComposer {...props} draft={draft} />));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
  expect(document.querySelector('textarea[aria-label="Model parameters"]')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(props.onError).not.toHaveBeenCalled();
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    model: selected.id,
    parameters: {},
    references: firstFrame.map(item => item.reference),
  }));
  expect(props.setDraft.mock.lastCall?.[0](draft).parameters).toEqual({ ratio: '9:16' });
});

it('does not retain invisible non-structured fields like raw images on structured OpenDesign models', async () => {
  const selected = cloudVideo();
  loadGateway.mockResolvedValue(cloudState([selected])); generate.mockResolvedValue({ job: { id: 'clean-structured-job' } });
  const parameters = { images: [{ role: 'first_frame', url: 'https://example.test/portrait.png' }], ratio: '16:9' };
  const draft: AssetDraft = { modality: 'video', model: selected.id, prompt: 'Walk forward', parameters, references: [] };
  await act(async () => root.render(<AssetComposer {...props} draft={draft} />));
  expect(container.textContent).not.toContain('Aspect ratio follows the first frame.');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    model: selected.id,
    parameters: { ratio: '16:9' },
  }));
});

it('keeps unsupported account reference drafts blocked without promising first-frame behavior', async () => {
  const selected = { ...cloudVideo(), id: 'account:wan-2.7', provider: 'account', maxInputImages: 0 };
  loadGateway.mockResolvedValue({ models: [selected], status: { providers: [{ id: 'account', available: true }], routes: {} } });
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'video', model: selected.id, prompt: 'Walk forward', references: firstFrame }} />));
  expect(container.textContent).toContain('This model cannot use asset references');
  expect(container.textContent).not.toContain('Aspect ratio follows the first frame.');
  expect(container.querySelector('.om-generation-summary')).toBeNull();
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(true);
  expect(generate).not.toHaveBeenCalled();
});

it('requires a pinned image and a capable model for the image-editing scene', async () => {
  const { studioDestination } = await import('./creativeStudios');
  const editing = { ...model, id: 'codex:edit', label: 'Edit model', supportsImageReference: true };
  loadGateway.mockResolvedValue({ models: [model, editing], status: { providers: [{ id: 'codex', available: true }], routes: { image: model.id } } });
  const studio = { catalog: { catalog: await loadGateway(), failed: false, retry: vi.fn() }, destination: studioDestination(findMediaStudio('design')!, 'image-edit', editing.id), remember: vi.fn(), chooseModel: vi.fn() };
  const draft = { modality: 'image' as const, prompt: 'Change the light', references: [] };
  await act(async () => root.render(<AssetComposer {...props} studio={studio} draft={draft} />));
  const submit = () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(submit().disabled).toBe(true);
  const reference = { assetId: 'asset', versionId: 'pinned' };
  await act(async () => root.render(<AssetComposer {...props} studio={studio} draft={{ ...draft, references: [{ reference, name: 'First' }] }} />));
  expect(submit().disabled).toBe(false);
  generate.mockResolvedValue({ job: { id: 'job' } });
  await act(async () => submit().click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: editing.id, references: [reference] }));
});

it('never substitutes a music model for a routed speech model', async () => {
  const { studioDestination } = await import('./creativeStudios');
  const music = { ...model, id: 'p:music', modality: 'audio', mode: 'text-to-audio' };
  loadGateway.mockResolvedValue({ models: [music], status: { providers: [{ id: 'codex', available: true }], routes: { audio: music.id } } });
  const studio = { catalog: { catalog: await loadGateway(), failed: false, retry: vi.fn() }, destination: studioDestination(findMediaStudio('sound')!, 'speech', 'p:voice'), remember: vi.fn(), chooseModel: vi.fn() };
  await act(async () => root.render(<AssetComposer {...props} studio={studio} draft={{ modality: 'audio', prompt: 'Hello', references: [] }} />));
  expect(container.textContent).toContain('p:voice');
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(true);
  expect(generate).not.toHaveBeenCalled();
});

it('keeps the prompt and pinned reference while switching providers serving the same model', async () => {
  const { studioDestination } = await import('./creativeStudios');
  const base = { modality: 'image' as const, mode: 'text-to-image' as const, source: 'live' as const, label: 'seedream-5.5', modelId: 'seedream-5.5', supportsImageReference: true, maxInputImages: 1 };
  const account: Model = { ...base, id: 'account:seedream-5.5', provider: 'account' };
  const cloud: Model = { ...base, id: 'opendesign:seedream-5.5', provider: 'opendesign' };
  const codex: Model = { ...base, id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', label: 'Codex Image' };
  const reference = { assetId: 'product', versionId: 'v1' };
  const catalog = { models: [account, cloud, codex], status: {
    providers: [{ id: 'codex', label: 'Codex', available: false }, { id: 'account', label: 'OpenDesign', available: true }, { id: 'opendesign', label: 'OpenDesign Cloud', available: true }],
    routes: {}
  } };
  loadGateway.mockResolvedValue(catalog);
  const loaded = await loadGateway();
  function Harness() {
    const [id, chooseModel] = useState(account.id);
    const [draft, setDraft] = useState<AssetDraft>({ ...props.draft, references: [{ reference, name: 'Photo' }] });
    return <AssetComposer {...props} draft={draft} setDraft={setDraft} studio={{
      catalog: { catalog: loaded, failed: false, retry: vi.fn() }, chooseModel, remember: vi.fn(),
      destination: studioDestination(findMediaStudio('design')!, 'image-edit', id)
    }} />;
  }
  const option = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(item => item.textContent?.includes(label))!;
  await act(async () => root.render(<Harness />));
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
  expect(option('Codex').disabled).toBe(true);
  await act(async () => option('OpenDesign Cloud').click());
  expect(container.querySelector('button[aria-label="Generation model"]')!.textContent).toContain('Seedream 5.5');
  const submit = () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(container.querySelector<HTMLTextAreaElement>('.om-media-prompt')!.value).toBe(props.draft.prompt);
  expect(generate).not.toHaveBeenCalled();
  generate.mockResolvedValue({ job: { id: 'new' } });
  await act(async () => submit().click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'generate', model: cloud.id, mode: cloud.mode,
    prompt: props.draft.prompt, references: [reference] }));
});
it.each([
  { scene: 'text-to-video', duration: 10, expected: { duration: 10, ratio: '9:16' } },
  { scene: 'image-to-video', duration: 30, expected: {} },
] as const)('submits the requested shot once using compatible preferences for $scene', async ({ scene, duration, expected }) => {
  const { studioDestination } = await import('./creativeStudios');
  const selected = cloudVideo();
  selected.generationOptions!.fields.push({ key: 'duration', kind: 'choice', label: 'Duration (seconds)', choices: [{ value: 10, label: '10' }] });
  loadGateway.mockResolvedValue(cloudState([selected]));
  const studio = { catalog: { catalog: await loadGateway(), failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: studioDestination(findTechniqueStudio('shorts')!, scene, selected.id) };
  const references = scene === 'image-to-video' ? firstFrame : [];
  const draft: AssetDraft = { modality: 'video', prompt: 'A vertical shot of a ceramic vase', references, shotPreferences: { aspect: '9:16', duration } };
  await act(async () => root.render(<AssetComposer {...props} draft={draft} studio={studio} />));
  expect(generate).not.toHaveBeenCalled();
  generate.mockResolvedValue({ job: { id: 'test-shot' } });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'generate', model: selected.id,
    prompt: draft.prompt, references: references.map(item => item.reference), parameters: expected }));
});

it('resumes an old account task while preserving a newer prompt draft', async () => {
  const account: Model = { ...model, id: 'account:image', provider: 'account', modelId: 'image' };
  loadGateway.mockResolvedValue({ models: [account], status: { providers: [{ id: 'account', available: true }], routes: {} } });
  const job = { id: 'old-job', model: account, prompt: 'old prompt', parameters: {}, modality: 'image' as const, state: 'failed' as const, phase: 'failed', remoteId: 'original-remote', assets: [], requestHash: 'snapshot', createdAt: 1, updatedAt: 2 };
  const resume = vi.fn(async () => {}), setDraft = vi.fn();
  const draft = { ...props.draft, model: account.id, prompt: 'new prompt for next generation', parameters: {} };
  await act(async () => root.render(<AssetComposer {...props} draft={draft} setDraft={setDraft} jobs={[job]} taskIds={{ direct: job.id }} onResume={resume} />));
  const button = [...container.querySelectorAll('button')].find(node => node.textContent === 'Continue download')!;
  await act(async () => button.click());
  expect(resume).toHaveBeenCalledExactlyOnceWith(job);
  expect(container.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(draft.prompt);
  expect(setDraft).not.toHaveBeenCalled(); expect(generate).not.toHaveBeenCalled();
});

it('blocks generation and shows the subscription prompt for Free/Go OpenDesign accounts', async () => {
  const account: Model = { ...model, id: 'account:image', provider: 'account', modelId: 'image', label: 'Account Image' };
  loadGateway.mockResolvedValue({
    models: [account],
    status: { providers: [{ id: 'account', label: 'OpenDesign', available: true, mediaEntitlement: 'not-included', plan: 'free', hasBalance: false }], routes: { image: account.id } },
  });
  await act(async () => root.render(<AssetComposer {...props} draft={{ ...props.draft, model: account.id, parameters: {} }} />));
  expect(container.textContent).toContain('Signed in; multimodal generation requires OpenDesign Plus or above');
  expect(container.textContent).not.toContain('Configure a provider or sign in to use media models.');
  const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(submit.disabled).toBe(true);
  await act(async () => submit.click());
  expect(generate).not.toHaveBeenCalled();
  const manage = [...container.querySelectorAll('button')].find(node => node.textContent === 'Manage subscription')!;
  await act(async () => manage.click());
  expect(chrome.openSubscriptionSettings).toHaveBeenCalledTimes(1);
});

it('disables image generation and keeps setup actions in the provider picker', async () => {
  const { mediaEditorDestination, studioDestination } = await import('./creativeStudios');
  const falModel: Model = { ...model, id: 'fal:flux', provider: 'fal', modelId: 'flux', label: 'Flux' };
  const accountModel: Model = { ...model, id: 'account:img', provider: 'account', modelId: 'img', label: 'Account Image' };
  const catalog = {
    models: [falModel, accountModel],
    status: {
      providers: [
        { id: 'fal', label: 'fal.ai', available: false },
        { id: 'account', label: 'OpenDesign', available: false },
      ],
      routes: {},
    },
  };
  const submit = () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  const openSetup = async (label: string) => {
    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
    const row = [...document.querySelectorAll('.om-picker-provider-row')].find(node => node.querySelector('strong')?.textContent === label)!;
    await act(async () => row.querySelector<HTMLButtonElement>('.om-picker-setup')!.click());
  };
  await act(async () => root.render(<AssetComposer {...props} draft={{ ...props.draft, model: undefined }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('text-to-image', falModel.id),
  }} />));
  expect(container.textContent).toContain('{provider} needs setup before generating.');
  const setup = container.querySelector('.om-provider-setup[role="status"]')!;
  expect(setup.querySelector('[data-remix-icon="information-line"]')).not.toBeNull();
  expect(submit().textContent).toBe('Generate image');
  expect(submit().disabled).toBe(true);
  await act(async () => submit().click());
  expect(chrome.openProviderSettings).not.toHaveBeenCalled();
  await act(async () => setup.querySelector<HTMLButtonElement>('button')!.click());
  expect(chrome.openProviderSettings).toHaveBeenCalledExactlyOnceWith('fal');
  await openSetup('fal.ai');
  expect(chrome.openProviderSettings).toHaveBeenCalledTimes(2);

  await act(async () => root.render(<AssetComposer {...props} draft={{ ...props.draft, model: undefined }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: studioDestination(findMediaStudio('design')!, 'text-to-image', accountModel.id),
  }} />));
  expect(submit().disabled).toBe(true);
  expect(container.querySelector('.om-provider-setup [data-remix-icon="information-line"]')).not.toBeNull();
  await openSetup('OpenDesign');
  expect(chrome.openAccountSettings).toHaveBeenCalledTimes(1);
  expect(generate).not.toHaveBeenCalled();
});

it('disables video generation when the provider needs setup and keeps the provider action available', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const video: Model = {
    id: 'opendesign:wan-2.7', provider: 'opendesign', modelId: 'wan-2.7', label: 'Wan 2.7',
    modality: 'video', mode: 'text-to-video', source: 'live',
  };
  const catalog = { models: [video], status: { providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: false }], routes: {} } };
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'video', prompt: 'A slow dolly in', references: [] }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('text-to-video', video.id),
  }} />));

  const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(submit.textContent).toBe('Generate video');
  expect(submit.disabled).toBe(true);
  expect(submit.querySelector('[data-remix-icon="sparkling-fill"]')).not.toBeNull();
  await act(async () => submit.click());
  expect(generate).not.toHaveBeenCalled();
  expect(chrome.openProviderSettings).not.toHaveBeenCalled();

  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.om-picker-setup')!.click());
  expect(chrome.openProviderSettings).toHaveBeenCalledExactlyOnceWith('opendesign');
});

it('defaults Shorts Studio to 9:16 on OpenDesign video models publishing ratios and filters paired image resolutions', async () => {
  const { studioDestination } = await import('./creativeStudios');
  const { generationOptions } = await import('../../../shared/generation-options');
  const videoBase: Model = {
    id: 'opendesign:wan-2.7', provider: 'opendesign', modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video', mode: 'text-to-video', source: 'live',
    nativeOptions: { ratios: { values: ['16:9', '9:16'], default: '16:9' }, durations: { values: [5, 10], default: 5 } },
  };
  const video: Model = { ...videoBase, generationOptions: generationOptions(videoBase) };
  loadGateway.mockResolvedValue(cloudState([video]));
  const studio = {
    catalog: { catalog: await loadGateway(), failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: studioDestination(findTechniqueStudio('shorts')!, 'text-to-video', video.id),
  };
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'video', prompt: 'Vertical skyline', references: [] }} studio={studio} />));
  generate.mockResolvedValue({ job: { id: 'shorts-job' } });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: video.id, parameters: { ratio: '9:16' } }));

  const imageBase: Model = {
    id: 'opendesign:nano-banana-2', provider: 'opendesign', modelId: 'nano-banana-2', label: 'Nano Banana 2', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '1:1', resolution: '2K' },
            { aspect_ratio: '16:9', resolution: '2K' },
          ],
          default: { aspect_ratio: '1:1', resolution: '1K' },
        },
      },
    },
  };
  const image: Model = { ...imageBase, generationOptions: generationOptions(imageBase) };
  loadGateway.mockResolvedValue(cloudState([image]));
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', model: image.id, prompt: 'Poster', references: [] }} />));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
  const ratio16x9 = [...document.querySelectorAll<HTMLButtonElement>('.om-generation-ratios button')].find(b => b.textContent === '16:9')!;
  await act(async () => ratio16x9.click());
  const resolutionSelect = document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Resolution"]')!;
  await act(async () => resolutionSelect.click());
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')].map(el => el.textContent);
  expect(options).toContain('2K');
  expect(options).not.toContain('1K');
});

it('filters OpenDesign image quick controls to the edits profile envelope when a reference image is attached', async () => {
  const { generationOptions } = await import('../../../shared/generation-options');
  const editableBase: Model = {
    id: 'opendesign:nano-banana-2', provider: 'opendesign', modelId: 'nano-banana-2', label: 'Nano Banana 2', modality: 'image', mode: 'text-to-image', source: 'live',
    supportsImageReference: true,
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '1:1', resolution: '1K' },
            { aspect_ratio: '16:9', resolution: '2K' },
          ],
          default: { aspect_ratio: '1:1', resolution: '1K' },
        },
        edits: {
          profiles: [{ aspect_ratio: '1:1', resolution: '2K' }],
          default: { aspect_ratio: '1:1', resolution: '2K' },
        },
      },
    },
  };
  const editable: Model = { ...editableBase, generationOptions: generationOptions(editableBase) };
  loadGateway.mockResolvedValue(cloudState([editable]));
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', model: editable.id, prompt: 'Edit poster', references: firstFrame }} />));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
  const editRatios = [...document.querySelectorAll<HTMLButtonElement>('.om-generation-ratios button')].map(b => b.textContent);
  expect(editRatios).toEqual(['1:1']);
  const editResSelect = document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Resolution"]')!;
  await act(async () => editResSelect.click());
  const editResOptions = [...document.querySelectorAll<HTMLElement>('[role="option"]')].map(el => el.textContent);
  expect(editResOptions).toContain('2K');
  expect(editResOptions).not.toContain('1K');
});

it('clears draft parameters when switching models so stale parameters do not leak across models', async () => {
  const { generationOptions } = await import('../../../shared/generation-options');
  const profiledBase: Model = {
    id: 'account:nano-banana-2', provider: 'account', modelId: 'nano-banana-2', label: 'Nano Banana 2', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: { profiles: { generations: { profiles: [{ aspect_ratio: '16:9', resolution: '2K' }], default: { aspect_ratio: '16:9', resolution: '2K' } } } },
  };
  const sizedBase: Model = {
    id: 'account:seedream-5.0-flash', provider: 'account', modelId: 'seedream-5.0-flash', label: 'Seedream 5.0 Flash', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: { sizes: { values: ['1K', '2K'], default: '2K' } },
  };
  const profiled: Model = { ...profiledBase, generationOptions: generationOptions(profiledBase) };
  const sized: Model = { ...sizedBase, generationOptions: generationOptions(sizedBase) };
  loadGateway.mockResolvedValue({ models: [profiled, sized], status: { providers: [{ id: 'account', label: 'OpenDesign', available: true }], routes: { image: profiled.id } } });
  let latest!: AssetDraft;
  function Harness() {
    const [draft, setDraft] = useState<AssetDraft>({ modality: 'image', model: profiled.id, prompt: 'A ceramic cup', parameters: { resolution: '2K' }, references: [] });
    latest = draft;
    return <AssetComposer {...props} draft={draft} setDraft={setDraft} />;
  }
  await act(async () => root.render(<Harness />));
  await act(async () => container.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Generation model"]')!.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(item => item.textContent?.includes('Seedream 5.0 Flash'))!.click());
  expect(latest.model).toBe(sized.id);
  expect(latest.parameters).toBeUndefined();
  generate.mockResolvedValue({ job: { id: 'clean-job' } });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: sized.id, parameters: {} }));
});

it('enables first-frame video submission for account video models that advertise maxInputImages', async () => {
  const accountVideo = { ...cloudVideo('wan-2.7'), id: 'account:wan-2.7', provider: 'account', maxInputImages: 1 };
  loadGateway.mockResolvedValue({ models: [accountVideo], status: { providers: [{ id: 'account', available: true }], routes: {} } });
  generate.mockResolvedValue({ job: { id: 'account-i2v-job' } });
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'video', model: accountVideo.id, prompt: 'Walk forward', references: firstFrame }} />));
  expect(container.textContent).toContain('Aspect ratio follows the first frame.');
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(false);
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: accountVideo.id, parameters: {}, references: firstFrame.map(item => item.reference) }));
});

it('renders quick parameter cards, slider duration ticks, resolution pills, and Seedance native audio toggle in Cinema Studio', async () => {
  const { studioDestination } = await import('./creativeStudios');
  const { generationOptions } = await import('../../../shared/generation-options');
  const makeVideo = (modelId: string, nativeOptions: Record<string, unknown>): Model => {
    const base: Model = {
      id: `account:${modelId}`, provider: 'account', modelId, label: modelId, modality: 'video', mode: 'text-to-video', source: 'live',
      nativeOptions,
    };
    return { ...base, generationOptions: generationOptions(base) };
  };
  const seedance = makeVideo('doubao-seedance-2-5-260628', {
    durations: { values: [5, 4, ...Array.from({ length: 25 }, (_, i) => i + 6)], default: 5 },
    ratios: { values: ['16:9', '9:16', 'adaptive'], default: '16:9' },
    resolutions: { values: ['720p', '480p', '1080p'], default: '720p' },
  });
  const wan = makeVideo('wan-2.7', {
    durations: { values: [5, 2, 3, 4, ...Array.from({ length: 10 }, (_, i) => i + 6)], default: 5 },
    ratios: { values: ['16:9', '9:16', 'adaptive'], default: '16:9' },
    resolutions: { values: ['720p', '1080p'], default: '720p' },
  });
  const seedance20 = makeVideo('doubao-seedance-2-0-260128', {
    durations: { values: [5, 10], default: 5 },
    ratios: { values: ['16:9', '9:16'], default: '16:9' },
    resolutions: { values: ['720p', '1080p'], default: '720p' },
  });
  const catalog = {
    models: [seedance, wan, seedance20],
    status: { providers: [{ id: 'account', label: 'OpenDesign', available: true }], routes: { video: seedance.id } },
  };
  loadGateway.mockResolvedValue(catalog);
  const loaded = await loadGateway();
  let pick!: (id: string) => void;
  function Harness() {
    const [id, chooseModel] = useState(seedance.id);
    pick = chooseModel;
    const [draft, setDraft] = useState<AssetDraft>({ modality: 'video', prompt: 'Drive on Los Santos Blvd', references: [] });
    return <AssetComposer {...props} draft={draft} setDraft={setDraft} studio={{
      catalog: { catalog: loaded, failed: false, retry: vi.fn() }, chooseModel, remember: vi.fn(),
      destination: studioDestination(findMediaStudio('cinema')!, 'text-to-video', id),
    }} />;
  }
  await act(async () => root.render(<Harness />));

  // Seedance 2.5 renders quick parameter cards including Duration, Resolution, Aspect ratio, and Generate audio (On by default),
  // and hides the settings summary button when all fields are already covered by quick cards.
  const durationCard = () => container.querySelector<HTMLButtonElement>('.om-param-card[aria-label="Duration"]')!;
  const resolutionCard = () => container.querySelector<HTMLButtonElement>('.om-param-card[aria-label="Resolution"]')!;
  const audioCard = () => container.querySelector<HTMLButtonElement>('.om-param-audio[aria-label="Generate audio"]')!;
  expect(durationCard().textContent).toContain('5s');
  expect(resolutionCard().textContent).toContain('720p');
  expect(audioCard().getAttribute('aria-checked')).toBe('true');
  expect(container.querySelector('.om-generation-summary')).toBeNull();

  // Clicking Duration card opens slider + tick buttons [4, 10, 15, 20, 30] instead of a 27-item dropdown.
  await act(async () => durationCard().click());
  expect(document.querySelector('[role="combobox"][aria-label="Duration (seconds)"]')).toBeNull();
  const ticks = [...document.querySelectorAll<HTMLButtonElement>('.om-duration-tick')];
  expect(ticks.map(node => node.textContent?.trim())).toEqual(['4', '10', '15', '20', '30']);
  await act(async () => ticks.find(node => node.textContent?.trim() === '15')!.click());
  expect(durationCard().textContent).toContain('15s');

  // Toggle Generate audio off via quick card and verify submission carries duration: 15 and generate_audio: false.
  await act(async () => audioCard().click());
  expect(audioCard().getAttribute('aria-checked')).toBe('false');
  generate.mockResolvedValue({ job: { id: 'seedance-15s' } });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledWith(expect.objectContaining({
    action: 'generate', model: seedance.id, parameters: { duration: 15, generate_audio: false },
  }));

  // Switch model to wan-2.7: audio renders as a static always-on card (no switch), resolution has [720p, 1080p], duration ticks update to [2, 5, 10, 15].
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(node => node.textContent?.includes('Wan 2.7'))!.click());
  expect(container.querySelector('.om-param-audio[role="switch"]')).toBeNull();
  const staticAudio = container.querySelector('.om-param-card-static[aria-label="Generate audio"]')!;
  expect(staticAudio.textContent).toContain('Generate audio');
  expect(staticAudio.textContent).toContain('On');
  await act(async () => durationCard().click());
  expect([...document.querySelectorAll<HTMLButtonElement>('.om-duration-tick')].map(node => node.textContent?.trim())).toEqual(['2', '5', '10', '15']);
  await act(async () => resolutionCard().click());
  expect([...document.querySelectorAll<HTMLButtonElement>('.om-option-pill')].map(node => node.textContent?.trim())).toEqual(['720p', '1080p']);

  // A pinned doubao-seedance-2-0-260128 (outside the fixed menu list): discrete durations [5, 10] render as compact pills, not a slider.
  await act(async () => pick(seedance20.id));
  await act(async () => durationCard().click());
  expect(document.querySelector('.om-duration-track')).toBeNull();
  expect([...document.querySelectorAll<HTMLButtonElement>('.om-option-pill')].map(node => node.textContent?.trim())).toEqual(['5s', '10s']);
});

it('hides reference controls when unsupported and clears image references when switching to audio', async () => {
  const imageModel = model;
  const audioModel: Model = { id: 'codex:audio', provider: 'codex', modelId: 'audio', label: 'Audio', modality: 'audio', source: 'builtin', mode: 'text-to-audio' };
  loadGateway.mockResolvedValue({ models: [imageModel, audioModel], status: { providers: [{ id: 'codex', available: true }], routes: {} } });
  let latest!: AssetDraft, update!: ComponentProps<typeof AssetComposer>['setDraft'];
  function Harness() {
    const [draft, setDraft] = useState<AssetDraft>({ modality: 'image', model: imageModel.id, prompt: 'Keep going', references: [{ name: 'Still', reference: { assetId: 'a', versionId: 'v1' } }] });
    latest = draft; update = setDraft;
    return <AssetComposer {...props} draft={draft} setDraft={setDraft} />;
  }
  await act(async () => root.render(<Harness />));
  // Reference control is visible while a reference is attached even if the image model does not support references.
  expect(container.querySelector('.om-creation-reference')).not.toBeNull();
  await act(async () => update(current => ({ ...current, references: [] })));
  expect(container.querySelector('.om-creation-reference')).toBeNull();

  // Re-attach an image reference and switch media type to audio: references are cleared.
  await act(async () => update(current => ({ ...current, references: [{ name: 'Still', reference: { assetId: 'a', versionId: 'v1' } }] })));
  await act(async () => container.querySelectorAll<HTMLButtonElement>('.om-creation-types button')[2].click());
  expect(latest.modality).toBe('audio');
  expect(latest.references).toEqual([]);
  expect(container.querySelector('.om-creation-reference')).toBeNull();
});

it('chooses a provider, then any live gateway model for it in flagship order, keeping unconfigured providers visible but unavailable', async () => {
  const { findMediaStudio } = await import('../../../shared/studio-catalog');
  const { studioDestination } = await import('./creativeStudios');
  const base = { modality: 'image' as const, mode: 'text-to-image' as const, source: 'live' as const };
  const seedream: Model = { ...base, id: 'account:seedream-5.5', provider: 'account', modelId: 'seedream-5.5', label: 'seedream-5.5' };
  const flare: Model = { ...base, id: 'account:gpt-image-2.6-flare', provider: 'account', modelId: 'gpt-image-2.6-flare', label: 'gpt-image-2.6-flare' };
  const nano: Model = { ...base, id: 'account:nano-banana-2', provider: 'account', modelId: 'nano-banana-2', label: 'nano-banana-2' };
  const flux: Model = { ...base, id: 'fal:fal-ai/flux/schnell', provider: 'fal', modelId: 'fal-ai/flux/schnell', label: 'FLUX Schnell' };
  const codex: Model = { ...base, id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', label: 'Codex Image', source: 'builtin' };
  const catalog = { models: [nano, seedream, flux, flare, codex], status: { routes: {}, providers: [
    { id: 'account', label: 'OpenDesign', available: true }, { id: 'opendesign', label: 'OpenDesign Cloud', available: false },
    { id: 'fal', label: 'fal.ai', available: true }, { id: 'codex', label: 'Codex', available: true },
  ] } };
  const chooseModel = vi.fn();
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: 'Neon skyline', references: [] }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel, remember: vi.fn(),
    destination: studioDestination(findMediaStudio('design')!, 'text-to-image', seedream.id),
  }} />));
  const options = () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const names = () => options().map(option => option.querySelector('strong')?.textContent);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
  expect(names()).toEqual(['OpenDesign', 'OpenDesign Cloud', 'Codex', 'fal.ai']);
  expect(document.querySelector('.om-picker-popover .om-picker-footer')?.textContent).toContain('Manage providers & API keys');
  expect(options()[0].disabled).toBe(false);
  expect(options()[1].disabled).toBe(true);
  expect(options()[1].textContent).toContain('API key required');
  await act(async () => document.querySelector<HTMLButtonElement>('.om-picker-setup')!.click());
  expect(chrome.openProviderSettings).toHaveBeenCalledExactlyOnceWith('opendesign');
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
  // Every live model returned by the chosen provider appears in flagship-first order without a static allowlist.
  expect(names()).toEqual(['GPT Image 2.6 Flare', 'Seedream 5.5', 'Nano Banana 2']);
  expect(document.querySelector('.om-picker-popover .om-picker-footer')).toBeNull();
  await act(async () => options()[0].click());
  expect(chooseModel).toHaveBeenCalledExactlyOnceWith(flare.id);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
  await act(async () => options()[2].click());
  expect(chooseModel).toHaveBeenLastCalledWith(codex.id);
});

it('offers only OpenDesign providers for feature entries and keeps the prompt while asking for setup', async () => {
  const { findMediaStudio } = await import('../../../shared/studio-catalog');
  const { studioDestination } = await import('./creativeStudios');
  const base = { modality: 'image' as const, mode: 'text-to-image' as const, source: 'live' as const, supportsImageReference: true, maxInputImages: 1 };
  const cloud: Model = { ...base, id: 'opendesign:seedream-5.5', provider: 'opendesign', modelId: 'seedream-5.5', label: 'seedream-5.5' };
  const flux: Model = { ...base, id: 'fal:fal-ai/flux/schnell', provider: 'fal', modelId: 'fal-ai/flux/schnell', label: 'FLUX Schnell' };
  const codex: Model = { ...base, id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', label: 'Codex Image', source: 'builtin' };
  const chooseModel = vi.fn();
  const render = (sceneId: 'relight' | 'text-to-image', models: Model[], providers: { id: string; label: string; available: boolean }[]) => act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: 'Neon skyline', references: [] }} studio={{
    catalog: { catalog: { models, status: { routes: {}, providers } }, failed: false, retry: vi.fn() }, chooseModel, remember: vi.fn(),
    destination: studioDestination(findMediaStudio('design')!, sceneId, null),
  }} />));
  const names = () => [...document.querySelectorAll('[role="option"] strong')].map(node => node.textContent);
  // Ordinary non-feature Studio entries include every configured catalog provider and persist choices via studio.chooseModel.
  await render('text-to-image', [flux, cloud, codex], [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }, { id: 'fal', label: 'fal.ai', available: true }, { id: 'codex', label: 'Codex', available: true }, { id: 'account', label: 'OpenDesign', available: false }]);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
  expect(names()).toEqual(['OpenDesign Cloud', 'OpenDesign', 'Codex', 'fal.ai']);
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')][2].click());
  expect(chooseModel).toHaveBeenCalledWith(codex.id);
  // Feature scenes restrict strictly to OpenDesign providers and preserve the prompt when OpenDesign needs setup.
  await render('relight', [flux, cloud, codex], [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }, { id: 'fal', label: 'fal.ai', available: true }, { id: 'codex', label: 'Codex', available: true }, { id: 'account', label: 'OpenDesign', available: false }]);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
  expect(names()).toEqual(['OpenDesign Cloud', 'OpenDesign']);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
  expect(names()).toEqual(['Seedream 5.5']);
  await render('relight', [flux], [{ id: 'opendesign', label: 'OpenDesign Cloud', available: false }, { id: 'fal', label: 'fal.ai', available: true }, { id: 'account', label: 'OpenDesign', available: false }]);
  const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(submit.textContent).toBe('Relight');
  expect(submit.disabled).toBe(true);
  await act(async () => submit.click());
  expect(chrome.openProviderSettings).not.toHaveBeenCalled();
  expect(container.querySelector<HTMLTextAreaElement>('.om-media-prompt')!.value).toBe('Neon skyline');
  expect(generate).not.toHaveBeenCalled();
});

it('preserves configured BYOK models on an unpinned ordinary Assets library draft', async () => {
  const flux: Model = { id: 'fal:fal-ai/flux/schnell', provider: 'fal', modelId: 'fal-ai/flux/schnell', label: 'FLUX Schnell', modality: 'image', mode: 'text-to-image', source: 'builtin' };
  loadGateway.mockResolvedValue({ models: [flux], status: { routes: { image: flux.id }, providers: [{ id: 'fal', label: 'fal.ai', available: true }] } });
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: 'Sunrise poster', references: [] }} />));
  const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(submit.disabled).toBe(false);
  generate.mockResolvedValue({ job: { id: 'fal-job' } });
  await act(async () => submit.click());
  expect(generate).toHaveBeenCalledWith(expect.objectContaining({ model: flux.id, prompt: 'Sunrise poster' }));
});

const featureModels = () => {
  const base = { modality: 'image' as const, mode: 'text-to-image' as const, source: 'live' as const, supportsImageReference: true, maxInputImages: 16 };
  return {
    sunburst: { ...base, id: 'opendesign:gpt-image-2.6-sunburst', provider: 'opendesign', modelId: 'gpt-image-2.6-sunburst', label: 'gpt-image-2.6-sunburst' } as Model,
    flare: { ...base, id: 'opendesign:gpt-image-2.6-flare', provider: 'opendesign', modelId: 'gpt-image-2.6-flare', label: 'gpt-image-2.6-flare' } as Model,
    seedream: { ...base, id: 'opendesign:seedream-5.5', provider: 'opendesign', modelId: 'seedream-5.5', label: 'seedream-5.5', maxInputImages: 10 } as Model,
    singleRef: { ...base, id: 'opendesign:single-ref-editor', provider: 'opendesign', modelId: 'single-ref-editor', label: 'Single-Ref Editor', maxInputImages: 1 } as Model,
    flash: { ...base, id: 'opendesign:seedream-5.0-flash', provider: 'opendesign', modelId: 'seedream-5.0-flash', label: 'seedream-5.0-flash', maxInputImages: 10 } as Model,
    accountGpt: { ...base, id: 'account:gpt-image-2.6-sunburst', provider: 'account', modelId: 'gpt-image-2.6-sunburst', label: 'gpt-image-2.6-sunburst' } as Model,
  };
};
// These models support reference images and transparent output, but their providers are outside this scene.
const otherCutoutModels: Model[] = [
  { provider: 'codex', modelId: 'image-generation', label: 'Codex Image' },
  { provider: 'fal', modelId: 'cutout', label: 'Cutout' },
].map(entry => ({ ...featureModels().sunburst, ...entry, id: entry.provider + ':' + entry.modelId,
  nativeOptions: { background: ['transparent'] } }));
async function renderFeature(scene: 'remove-background' | 'relight' | 'image-blend', draft: Partial<AssetDraft>) {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const models = Object.values(featureModels());
  const catalog = { models, status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }, { id: 'account', label: 'OpenDesign', available: true }] } };
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: '', references: [], ...draft }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: sceneDestination(studioScenes.find(item => item.id === scene)!),
  }} />));
}
const optionNames = () => [...document.querySelectorAll('[role="option"] strong')].map(node => node.textContent);
const reference = (id: string) => ({ reference: { assetId: id, versionId: 'v1' }, name: id });

const unifiedCloudProvider: ProviderState = {
  id: 'opendesign', label: 'OpenDesign', enabled: true, configured: true, available: true,
  credentialSource: 'environment', verification: 'verified', reason: 'Unified OpenDesign platform gateway',
  mediaEntitlement: 'included',
};

async function renderBackgroundRemoval(models: Model[], providers: ProviderState[], capabilities?: CapabilityDefinition[]) {
  const { mediaEditorDestination } = await import('./creativeStudios');
  await act(async () => root.render(<AssetComposer {...props} studio={{
    catalog: { catalog: { models, capabilities, status: { routes: {}, providers, agents: [], capabilities: [] } }, failed: false, retry: vi.fn() },
    chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('remove-background', 'opendesign:previous-model'),
  }} />));
}

it('shows recovery actions for signed-in cloud users when no catalog model supports background removal', async () => {
  const video: Model = { id: 'opendesign:video', modelId: 'video', label: 'Video', provider: 'opendesign', modality: 'video', mode: 'text-to-video', source: 'live' };
  await renderBackgroundRemoval([video], [unifiedCloudProvider]);

  const notice = container.querySelector('.om-creation-model [role="status"]')!;
  expect(notice.textContent).toContain('No compatible OpenDesign models are currently available for this feature.');
  expect(container.textContent).not.toMatch(/Add an OpenDesign Cloud API key|Sign in with OpenDesign|Configure \{provider\}|This task’s model is unavailable/);
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(true);
  const actions = [...notice.querySelectorAll('button')];
  await act(async () => actions.find(button => button.textContent === 'Model gateway')!.click());
  expect(chrome.openModelSettings).toHaveBeenCalledOnce();
  await act(async () => actions.find(button => button.textContent === 'Sync models')!.click());
  expect(gatewayRequest).toHaveBeenCalledExactlyOnceWith('models/catalog?refresh=true', 'GET');
});

it('keeps cloud recovery available when a compatible cached model can no longer run', async () => {
  const models = [featureModels().sunburst];
  await renderBackgroundRemoval(models, [unifiedCloudProvider]);
  expect(container.querySelector('button[aria-label="Generation model"]')).not.toBeNull();

  await renderBackgroundRemoval(models, [{ ...unifiedCloudProvider, available: false }]);
  const notice = container.querySelector('.om-creation-model [role="status"]')!;
  expect(notice.textContent).toContain('No media models available yet.');
  expect(container.textContent).not.toMatch(/needs setup before generating|Configure a provider|Sign in with OpenDesign|This task’s model is unavailable/);
  expect(container.querySelector('button[aria-label="Generation model"]')).toBeNull();
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(true);
  await act(async () => [...notice.querySelectorAll('button')].find(button => button.textContent === 'Sync models')!.click());
  expect(gatewayRequest).toHaveBeenCalledExactlyOnceWith('models/catalog?refresh=true', 'GET');
});

it.each(['included', 'not-included'] as const)('handles an empty cloud catalog when media is %s in the plan', async mediaEntitlement => {
  await renderBackgroundRemoval([], [{ ...unifiedCloudProvider, available: false, mediaEntitlement }]);

  const notice = container.querySelector('.om-creation-model [role="status"]')!;
  expect(notice.textContent).toContain(mediaEntitlement === 'included'
    ? 'No media models available yet.'
    : 'Signed in; multimodal generation requires OpenDesign Plus or above');
  expect(container.textContent).not.toMatch(/Add an OpenDesign Cloud API key|Sign in with OpenDesign|Configure \{provider\}|This task’s model is unavailable/);
  expect(container.querySelector('button[aria-label="Generation model"]')).toBeNull();
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(true);
  if (mediaEntitlement === 'not-included') {
    await act(async () => notice.querySelector('button')!.click());
    expect(chrome.openSubscriptionSettings).toHaveBeenCalledOnce();
  }
});

it.each([
  ['image-edit', 'empty', 'image'],
  ['image-edit', 'cached', 'image'],
  ['text-to-image', 'empty', 'image'],
  ['text-to-video', 'empty', 'video'],
  ['image-to-video', 'empty', 'video'],
] as const)('shows the cloud subscription gate for %s when the catalog is %s', async (scene, catalogState, modality) => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const provider = { ...unifiedCloudProvider, available: false, plan: 'free', mediaEntitlement: 'not-included' as const };
  const { generationOptions } = await import('../../../shared/generation-options');
  const flare = featureModels().flare;
  const models = catalogState === 'cached' ? [{ ...flare, generationOptions: generationOptions(flare) }] : [];
  const references = scene === 'image-edit' || scene === 'image-to-video' ? [reference('source')] : [];
  const draft = { ...props.draft, modality, references };
  await act(async () => root.render(<AssetComposer {...props} draft={draft} studio={{
    catalog: { catalog: { models, status: { routes: {}, providers: [provider], agents: [], capabilities: [] } }, failed: false, retry: vi.fn() },
    chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination(scene, models[0]?.id),
  }} />));

  const notice = container.querySelector('.om-creation-model [role="status"]')!;
  expect(notice?.textContent ?? '').toContain('Signed in; multimodal generation requires OpenDesign Plus or above');
  expect(notice.querySelector('a')?.textContent).toMatch(/Upgrade/);
  expect(container.textContent).not.toMatch(/needs setup before generating|Configure \{provider\}|This task’s model is unavailable|Sync models/);
  expect(container.querySelector('button[aria-label="Generation model"]')).toBeNull();
  expect(container.querySelector('.om-generation-summary')).toBeNull();
  const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(submit.disabled).toBe(true);
  await act(async () => submit.click());
  expect(generate).not.toHaveBeenCalled();
  await act(async () => notice.querySelector('button')!.click());
  expect(chrome.openSubscriptionSettings).toHaveBeenCalledOnce();
});

it.each(['plus', 'local', 'guest'] as const)('keeps the image editing model and its %s behavior', async plan => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const flare = featureModels().flare;
  const provider: ProviderState = {
    ...unifiedCloudProvider,
    plan: plan === 'plus' ? plan : undefined,
    available: plan === 'plus',
    configured: plan !== 'local',
    credentialSource: plan === 'local' ? 'none' : 'environment',
    mediaEntitlement: plan === 'plus' ? 'included' : undefined,
  };
  const draft = { ...props.draft, parameters: undefined, references: [reference('source')] };
  await act(async () => root.render(<AssetComposer {...props} draft={draft} studio={{
    catalog: { catalog: { models: [flare], status: { routes: {}, providers: [provider], agents: [], capabilities: [] } }, failed: false, retry: vi.fn() },
    chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('image-edit', flare.id),
  }} />));

  expect(container.querySelector('button[aria-label="Generation model"]')?.textContent).toContain('GPT Image 2.6 Flare');
  expect(container.textContent).not.toContain('Manage subscription');
  const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(submit.disabled).toBe(plan !== 'plus');
  if (plan === 'local') {
    const notice = container.querySelector('.om-provider-setup[role="status"]')!;
    expect(notice.textContent).toContain('{provider} needs setup before generating.');
    await act(async () => notice.querySelector('button')!.click());
    expect(chrome.openProviderSettings).toHaveBeenCalledExactlyOnceWith('opendesign');
  } else if (plan === 'plus') {
    generate.mockResolvedValue({ job: { id: 'image-edit-job' } });
    await act(async () => submit.click());
    expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'generate', model: flare.id }));
  }
});

it('keeps the local setup and sign-in actions when background removal has no compatible model', async () => {
  const missingDedicatedModel: CapabilityDefinition = {
    ...defaultCapabilities.find(capability => capability.id === 'remove-background')!,
    executor: { kind: 'dedicated-model', models: ['dedicated-cutout'], recommendedModel: 'dedicated-cutout', providers: ['opendesign'] },
  };
  await renderBackgroundRemoval([], [
    { ...unifiedCloudProvider, available: false, configured: false, credentialSource: 'none', mediaEntitlement: undefined },
  ], [missingDedicatedModel]);

  const notice = container.querySelector('.om-creation-model [role="status"]')!;
  expect(notice.textContent).toContain('This feature uses OpenDesign models. Add an OpenDesign Cloud API key or sign in to continue.');
  const [configure, signIn] = [...notice.querySelectorAll('button')];
  expect(configure.textContent).toBe('Configure {provider}');
  expect(signIn.textContent).toBe('Sign in with OpenDesign');
  await act(async () => configure.click());
  await act(async () => signIn.click());
  expect(chrome.openProviderSettings).toHaveBeenCalledExactlyOnceWith('opendesign');
  expect(chrome.openAccountSettings).toHaveBeenCalledOnce();
});

it('removes an image reference only when its remove button is activated', async () => {
  const references = [reference('first'), reference('second')];
  await renderFeature('image-blend', { references });
  const row = container.querySelector('.om-scene-source-file')!;
  await act(async () => row.querySelector('span')!.click());
  expect(props.setDraft).not.toHaveBeenCalled();

  await act(async () => row.querySelector('button')!.click());
  expect(props.setDraft).toHaveBeenCalledTimes(1);
  const [update] = vi.mocked(props.setDraft).mock.calls[0];
  expect(typeof update === 'function' ? update({ ...props.draft, references }).references : update.references).toEqual([references[1]]);
});

it.each(['free', 'plus', 'unavailable'])('resolves the %s plan on a direct visit with a restored sign-in', async plan => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { useMediaCatalog } = await import('./useMediaCatalog');
  const { accountGpt } = featureModels();
  let billingRead = false;
  gatewayRequest.mockImplementation(async (route: string) => {
    expect(route).toBe('settings/account?refresh=true');
    billingRead = true;
    if (plan === 'unavailable') throw new Error('offline');
    return { state: 'signed-in', plan };
  });
  loadGateway.mockImplementation(async () => ({
    models: plan === 'plus' && billingRead ? [accountGpt] : [],
    status: { routes: {}, providers: [
      { id: 'opendesign', label: 'OpenDesign Cloud', configured: false, available: false },
      { id: 'account', label: 'OpenDesign', available: true,
        mediaEntitlement: !billingRead || plan === 'unavailable' ? 'unknown' : plan === 'free' ? 'not-included' : 'included' },
    ] },
  }));
  function Panel() {
    const catalog = useMediaCatalog(true, true);
    return <AssetComposer {...props} draft={{ modality: 'image', prompt: '', references: [] }}
      studio={{ catalog, chooseModel: vi.fn(), remember: vi.fn(), destination: mediaEditorDestination('remove-background') }} />;
  }
  await act(async () => root.render(<Panel />));
  expect(gatewayRequest).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[aria-label="Provider"] .om-picker-trigger-label')?.textContent)
    .toBe(plan === 'unavailable' ? 'OpenDesign Cloud' : 'OpenDesign');
  expect(Boolean(container.querySelector('[data-generation-offer="upgrade"]'))).toBe(plan === 'free');
});

it.each(['free', 'plus'])('keeps the background removal draft through sign-in and resolves the %s plan in place', async plan => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { useMediaCatalog } = await import('./useMediaCatalog');
  const { accountGpt } = featureModels();
  let signedIn = false, authorizing = false, billingRead = false;
  gatewayRequest.mockImplementation(async (route: string) => {
    if (route === 'settings/account/login') authorizing = true;
    if (route === 'settings/account?refresh=true') billingRead = true;
    return { state: signedIn ? 'signed-in' : authorizing ? 'authorizing' : 'signed-out', ...(signedIn && billingRead ? { plan } : {}) };
  });
  loadGateway.mockImplementation(async () => ({
    models: [...otherCutoutModels, ...(signedIn && plan === 'plus' ? [accountGpt] : [])],
    status: { routes: { image: otherCutoutModels[0].id }, providers: [
      ...otherCutoutModels.map(model => ({ id: model.provider, label: model.provider, available: true })),
      { id: 'opendesign', label: 'OpenDesign Cloud', available: false, configured: false },
      { id: 'account', label: 'OpenDesign', available: signedIn, mediaEntitlement: signedIn && billingRead ? plan === 'plus' ? 'included' : 'not-included' : undefined },
    ] },
  }));
  function Harness() {
    const catalog = useMediaCatalog(true);
    const [draft, setDraft] = useState<AssetDraft>({ modality: 'image', prompt: 'Keep the mug', references: [reference('mug')] });
    return <AssetComposer {...props} draft={draft} setDraft={setDraft} studio={{ catalog, chooseModel: vi.fn(), remember: vi.fn(),
      destination: mediaEditorDestination('remove-background') }} />;
  }
  await act(async () => root.render(<Harness />));
  const provider = container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!;
  expect(provider.querySelector('.om-picker-trigger-label')?.textContent).toBe('OpenDesign');
  expect(provider.querySelector('.om-badge')?.textContent).toBe('Signed out');
  await act(async () => provider.click());
  expect(optionNames()).toEqual(['OpenDesign', 'OpenDesign Cloud']);
  await act(async () => provider.click());
  expect(container.querySelector('[aria-label="Generation model"] .om-account-offer')?.textContent).toBe('Plus and above');
  const submit = () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(submit().disabled).toBe(true);
  const card = container.querySelector('[data-generation-offer="sign_in"]')!;
  expect(card.querySelector('h3')?.textContent).toBe('7 days of unlimited flagship image generation');
  expect(card.querySelector('p')?.textContent).toBe('Annual Pro & Max');
  expect(provider.closest('.om-generation-picker')?.nextElementSibling).toBe(card);
  expect(card.nextElementSibling?.querySelector('button[aria-label="Generation model"]')).toBeTruthy();
  expect([...card.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Sign in now']);
  const login = card.querySelector<HTMLButtonElement>('button')!;
  expect(login.hasAttribute('data-primary')).toBe(false);
  await act(async () => login.click());
  const cardClicks = vi.mocked(trackMotion).mock.calls.filter(([event, fields]) => event === 'ui_click' && (fields as Record<string, unknown>).element === 'sign_in');
  expect(cardClicks).toHaveLength(1);
  const packet = cardClicks[0][1];
  expect(packet).toMatchObject({ page_name: 'creative_studio', area: 'asset_create', offer_kind: 'sign_in', studio_id: 'design', scene_id: 'remove-background',
    offer_visit_id: expect.stringMatching(uuid), entry_id: expect.stringMatching(uuid) });
  expect(validProperties(studioEvents, 'ui_click', packet)).toBe(true);
  expect(gatewayRequest).toHaveBeenCalledWith('settings/account/login', 'POST', { hookId: 'studio_generate', entryId: (packet as Record<string, unknown>).entry_id });
  expect(chrome.openAccountSettings).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Complete sign-in in your browser');
  signedIn = true;
  await act(async () => { window.dispatchEvent(new Event('motion:account-changed')); });
  expect(billingRead).toBe(true);
  expect(container.querySelector('[aria-label="Provider"]')?.textContent).toBe('OpenDesign');
  expect(container.querySelector('[data-generation-offer="upgrade"] button')?.textContent === 'Upgrade').toBe(plan === 'free');
  expect(submit().disabled).toBe(plan === 'free');
  expect(container.querySelector<HTMLTextAreaElement>('.om-media-prompt')?.value).toBe('Keep the mug');
  expect(container.querySelector('.om-scene-source-file')?.textContent).toContain('mug');
  expect(generate).not.toHaveBeenCalled();
});

it.each([
  'text-to-image', 'image-edit', 'remove-background', 'relight', 'image-blend',
  'text-to-video', 'image-to-video', 'video-camera-control', 'video-multi-shot',
] as const)('keeps the provider and model choices for %s when showing account guides', async sceneId => {
  const { mediaEditorDestination, needsImage } = await import('./creativeStudios');
  const destination = mediaEditorDestination(sceneId);
  const { modality } = destination.scene;
  const cloudVideo: Model = { provider: 'opendesign', modelId: 'wan-2.7', id: 'opendesign:wan-2.7',
    label: 'Wan 2.7', source: 'live', modality: 'video', mode: 'text-to-video', maxInputImages: 1 };
  const models = [...otherCutoutModels, featureModels().sunburst, cloudVideo];
  const hasCodex = sceneId === 'text-to-image' || sceneId === 'image-edit';
  const draft: AssetDraft = { modality, prompt: 'A sunlit forest', references: sceneId === 'image-blend' ? [reference('forest'), reference('lake')] : needsImage(destination.scene) ? [reference('forest')] : [] };
  const picker = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const click = (button: HTMLElement) => act(async () => button.click());
  const render = (state: 'guest' | 'locked' | 'cloud', model?: string) => act(async () => root.render(<AssetComposer {...props} draft={draft} studio={{
    catalog: { catalog: { models, status: { routes: {}, providers: [
      { id: 'account', label: 'OpenDesign', available: state === 'locked', mediaEntitlement: state === 'locked' ? 'not-included' : undefined },
      { id: 'opendesign', label: 'OpenDesign Cloud', available: state === 'cloud', configured: state === 'cloud' },
      { id: 'codex', label: 'Codex', available: true }, { id: 'fal', label: 'fal.ai', available: true },
    ] } }, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(), destination: { ...destination, model: model ?? null },
  }} />));
  gatewayRequest.mockResolvedValue({ state: 'signed-out' });
  for (const state of ['guest', 'locked'] as const) {
    await render(state);
    if (hasCodex) {
      expect(picker('Provider').textContent).toBe('Codex');
      expect(picker('Generation model').textContent).toContain('Codex Image');
      expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(false);
      expect(container.querySelector('[data-generation-offer]')).toBeNull();
      await render(state, featureModels().accountGpt.id);
    }
    expect(container.querySelector('.om-creation-prompt-footer, .om-creation-save-note, .om-creation-billing')).toBeNull();
    expect(picker('Provider').querySelector('.om-picker-trigger-label')?.textContent).toBe('OpenDesign');
    expect(picker('Generation model').textContent).toContain(state === 'guest' ? 'Plus and above' : 'Requires upgrade to Plus');
    expect(container.querySelector('[data-generation-offer] button')?.textContent).toBe(state === 'guest' ? 'Sign in now' : 'Upgrade');
    const offer = container.querySelector(`[data-generation-offer="${state === 'guest' ? 'sign_in' : 'upgrade'}"]`)!;
    expect(offer.querySelector('h3')?.textContent)
      .toBe(modality === 'image' ? '7 days of unlimited flagship image generation' : 'Black Friday: up to 50% off your first year');
    const imageDetails = state === 'guest' ? 'Annual Pro & Max' : 'Annual Pro & Max · Up to 50% off';
    expect(offer.querySelector('p')?.textContent).toBe(modality === 'image' ? imageDetails : 'Enjoy this offer with Plus or higher');
    expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(true);
    await click(picker('Provider'));
    expect(optionNames()).toEqual(['OpenDesign', 'OpenDesign Cloud', ...(hasCodex ? ['Codex', 'fal.ai'] : [])]);
    await click(picker('Provider'));
    await click(picker('Generation model'));
    const names = optionNames();
    expect(names).toContain(modality === 'video' ? 'Wan 2.7' : 'GPT Image 2.6 Sunburst');
    expect(names.includes('Seedream 5.5')).toBe(modality === 'image' && sceneId !== 'remove-background');
    expect(names.includes('Seedance 2.5')).toBe(modality === 'video');
    await click(picker('Generation model'));
  }
  if (hasCodex) {
    await render('locked', otherCutoutModels[0].id);
    expect(picker('Provider').textContent).toBe('Codex');
    expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(false);
    expect(container.querySelector('[data-generation-offer="upgrade"]')).toBeNull();
  }
  await render('cloud');
  expect(picker('Provider').textContent).toBe('OpenDesign Cloud');
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(false);
  expect(container.querySelector('.om-account-offer')).toBeNull();
});

it('keeps both provider setup actions in guest background removal and uses an existing Cloud key while signed out', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { sunburst } = featureModels();
  gatewayRequest.mockResolvedValue({ state: 'signed-out' });
  const chooseModel = vi.fn();
  const render = (hasKey: boolean) => act(async () => root.render(<AssetComposer {...props}
    draft={{ modality: 'image', prompt: '', references: [reference('mug')] }} studio={{
      catalog: { catalog: { models: hasKey ? [sunburst] : [], status: { routes: {}, providers: [
        { id: 'account', label: 'OpenDesign', available: false },
        { id: 'opendesign', label: 'OpenDesign Cloud', configured: hasKey, available: hasKey },
      ] } }, failed: false, retry: vi.fn() }, chooseModel, remember: vi.fn(), destination: mediaEditorDestination('remove-background'),
    }} />));
  await render(false);
  const openProviders = () => act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
  const setupButton = (provider: string) => [...document.querySelectorAll('.om-picker-provider-row')]
    .find(row => row.querySelector('strong')?.textContent === provider)!.querySelector<HTMLButtonElement>('.om-picker-setup')!;
  await openProviders();
  const signIn = setupButton('OpenDesign');
  expect(signIn.textContent).toBe('Sign in');
  await act(async () => signIn.click());
  expect(chrome.openAccountSettings).toHaveBeenCalledExactlyOnceWith();
  await openProviders();
  const cloudSetup = setupButton('OpenDesign Cloud');
  expect(cloudSetup.textContent).toBe('Setup');
  await act(async () => cloudSetup.click());
  expect(chooseModel).not.toHaveBeenCalled();
  expect(chrome.openProviderSettings).toHaveBeenCalledExactlyOnceWith('opendesign');
  expect(gatewayRequest).not.toHaveBeenCalledWith('settings/account/login', 'POST', {});
  await render(true);
  expect(container.querySelector('[aria-label="Provider"]')?.textContent).toBe('OpenDesign Cloud');
  expect(container.querySelector('.om-account-offer, .om-provider-setup, [data-generation-offer="sign_in"]')).toBeNull();
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(false);
});

it.each(['free', 'go'])('previews locked account models and lets a %s account switch background removal providers', async plan => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { sunburst } = featureModels();
  const cloudReady = plan === 'go';
  const catalog = { models: [sunburst, ...otherCutoutModels], status: { routes: { image: sunburst.id }, providers: [
    { id: 'account', label: 'OpenDesign', available: true, mediaEntitlement: 'not-included' as const, plan },
    { id: 'opendesign', label: 'OpenDesign Cloud', available: cloudReady }, { id: 'fal', label: 'fal.ai', available: true },
    { id: 'codex', label: 'Codex', available: true },
  ] } };
  function Harness() {
    const [draft, setDraft] = useState<AssetDraft>({ modality: 'image', prompt: '', references: [reference('product')] });
    return <AssetComposer {...props} draft={draft} setDraft={setDraft} studio={{
      catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
      destination: mediaEditorDestination('remove-background'),
    }} />;
  }
  await act(async () => root.render(<Harness />));
  const picker = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const submit = () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  const click = (el: HTMLElement) => act(async () => el.click());
  const choose = (name: string) => click([...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(el => el.querySelector('strong')?.textContent === name)!);
  if (cloudReady) {
    expect(picker('Provider').textContent).toBe('OpenDesign Cloud');
    expect(submit().disabled).toBe(false);
    expect(container.querySelector('[data-generation-offer]')).toBeNull();
    await click(picker('Provider'));
    await choose('OpenDesign');
  }
  expect(picker('Provider').textContent).toBe('OpenDesign');
  const badge = 'Requires upgrade to Plus';
  expect(picker('Generation model').querySelector('.om-account-offer-callout')?.textContent).toBe(badge);
  expect(picker('Generation model').querySelector('[data-remix-icon="sparkling-fill"]')).not.toBeNull();
  await click(picker('Generation model'));
  expect(optionNames()).toContain('GPT Image 2.6 Flare');
  expect([...document.querySelectorAll('[role="option"]')].every(el => el.querySelector('.om-account-offer-callout')?.textContent === badge)).toBe(true);
  await choose('GPT Image 2.6 Flare');
  const offer = container.querySelector('section[data-generation-offer="upgrade"]')!;
  expect(offer.querySelector('h3')?.textContent).toBe('7 days of unlimited flagship image generation');
  expect(offer.querySelector('p')?.textContent).toBe('Annual Pro & Max · Up to 50% off');
  expect(submit().disabled).toBe(true);
  gatewayRequest.mockResolvedValue({ opened: true });
  const upgrade = offer.querySelector<HTMLButtonElement>('button')!;
  expect(upgrade.textContent).toBe('Upgrade');
  expect(upgrade.querySelector('[data-remix-icon="arrow-right-up-line"]')).not.toBeNull();
  await click(upgrade);
  const cardClicks = vi.mocked(trackMotion).mock.calls.filter(([event, fields]) => event === 'ui_click' && (fields as Record<string, unknown>).element === 'view_plans');
  expect(cardClicks).toHaveLength(1);
  const packet = cardClicks[0][1];
  expect(packet).toMatchObject({ page_name: 'creative_studio', area: 'asset_create', offer_kind: 'upgrade', studio_id: 'design', scene_id: 'remove-background',
    offer_visit_id: expect.stringMatching(uuid), entry_id: expect.stringMatching(uuid) });
  expect(validProperties(studioEvents, 'ui_click', packet)).toBe(true);
  expect(gatewayRequest).toHaveBeenCalledWith('settings/account/subscription', 'POST', { hookId: 'studio_free_gate', entryId: (packet as Record<string, unknown>).entry_id });

  await click(picker('Provider'));
  expect(optionNames()).toEqual(['OpenDesign', 'OpenDesign Cloud']);
  await choose('OpenDesign Cloud');
  expect(picker('Generation model').textContent).not.toContain(badge);
  expect(submit().disabled).toBe(!cloudReady);
  if (!cloudReady) {
    await click(container.querySelector<HTMLButtonElement>('.om-provider-setup button')!);
    expect(chrome.openProviderSettings).toHaveBeenCalledWith('opendesign');
    expect(generate).not.toHaveBeenCalled();
    return;
  }
  generate.mockResolvedValue({ job: { id: 'cutout' } });
  await click(submit());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    model: sunburst.id, parameters: expect.objectContaining({ background: 'transparent' }), references: [reference('product').reference],
  }));
});

it('keeps the default background removal model on the account after returning from an upgrade', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { sunburst, accountGpt } = featureModels();
  function Harness({ upgraded }: { upgraded: boolean }) {
    const [draft, setDraft] = useState<AssetDraft>({ modality: 'image', prompt: '', references: [reference('product')] });
    const catalog = { models: upgraded ? [sunburst, accountGpt] : [sunburst], status: { routes: { image: sunburst.id }, providers: [
      { id: 'opendesign', label: 'OpenDesign Cloud', available: upgraded },
      { id: 'account', label: 'OpenDesign', available: true, mediaEntitlement: upgraded ? 'included' as const : 'not-included' as const },
    ] } };
    return <AssetComposer {...props} draft={draft} setDraft={setDraft} studio={{
      catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
      destination: mediaEditorDestination('remove-background'),
    }} />;
  }
  await act(async () => root.render(<Harness upgraded={false} />));
  gatewayRequest.mockResolvedValue({ opened: true });
  await act(async () => container.querySelector<HTMLButtonElement>('section[data-generation-offer="upgrade"] button')!.click());
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(gatewayRequest).toHaveBeenCalledWith('settings/account?refresh=true');
  await act(async () => root.render(<Harness upgraded />));
  expect(container.querySelector('[aria-label="Provider"]')?.textContent).toBe('OpenDesign');
  expect(container.textContent).not.toContain('Requires upgrade to Plus');
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(false);
  expect(generate).not.toHaveBeenCalled();
});

it('removes a background with GPT Image 2.6 on either OpenDesign route, an optional prompt and a fixed transparent background', async () => {
  await renderFeature('remove-background', { references: [reference('product')] });
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
  expect(optionNames()).toEqual(['OpenDesign Cloud', 'OpenDesign']);
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
  expect(optionNames()).toEqual(['GPT Image 2.6 Flare', 'GPT Image 2.6 Sunburst']);
  expect(container.querySelector('.om-scene-source')?.textContent).not.toContain('The result is a PNG with a transparent background.');
  const settings = container.querySelector<HTMLButtonElement>('.om-generation-summary')!;
  expect(settings.getAttribute('data-form-control')).toBe('boxed');
  expect(document.getElementById(settings.getAttribute('aria-labelledby')!)?.textContent).toBe('Generation settings');
  await act(async () => settings.click());
  expect(document.querySelector('.om-generation-popover')?.textContent).toContain('Quality');
  expect(document.querySelector('.om-generation-popover')?.textContent).not.toContain('Background');
  const picker = container.querySelector('.om-creation-model')!;
  const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(settings.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(picker.compareDocumentPosition(submit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(submit.parentElement).toBe(container.querySelector('.om-asset-direct-scroll > .om-media-submit:last-child'));
  expect(submit.disabled).toBe(false);
  generate.mockResolvedValue({ job: { id: 'job' } });
  await act(async () => submit.click());
  const request = generate.mock.calls[0][0];
  expect(request).toMatchObject({ model: 'opendesign:gpt-image-2.6-sunburst', parameters: { background: 'transparent' }, references: [{ assetId: 'product', versionId: 'v1' }] });
  expect(request.prompt).toMatch(/^Remove the entire background.*transparent background/);
});

it('seeds GPT Image 2.6 studio generation to medium quality by default and forwards quality=medium on submit', async () => {
  const { findMediaStudio } = await import('../../../shared/studio-catalog');
  const { studioDestination } = await import('./creativeStudios');
  const { generationOptions } = await import('../../../shared/generation-options');
  const base: Model = {
    id: 'account:gpt-image-2.6-flare',
    provider: 'account',
    modelId: 'gpt-image-2.6-flare',
    label: 'gpt-image-2.6-flare',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    supportsImageReference: true,
    maxInputImages: 16,
    nativeOptions: { quality: { values: ['high', 'low', 'medium'], default: 'low' } },
  };
  const flare: Model = { ...base, generationOptions: generationOptions(base) };
  const catalog = { models: [flare], status: { routes: {}, providers: [{ id: 'account', label: 'OpenDesign', available: true }] } };
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: 'Amber glass bottle', references: [] }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: studioDestination(findMediaStudio('design')!, 'text-to-image', flare.id),
  }} />));
  expect(container.querySelector('.om-generation-summary')?.textContent).toBe('Quality medium');
  generate.mockResolvedValue({ job: { id: 'gpt-medium' } });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    model: flare.id,
    parameters: { quality: 'medium' },
  }));

  // Selecting Quality high via structured settings overrides the Studio medium default, and Reset returns to medium.
  await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
  expect(document.querySelector('.om-generation-popover textarea[aria-label="Model parameters"]')).toBeNull();
  const qualityTrigger = document.querySelector<HTMLButtonElement>('.om-generation-popover button[aria-label="Quality"]')!;
  await act(async () => qualityTrigger.click());
  const highOption = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(opt => opt.textContent?.trim() === 'high')!;
  await act(async () => highOption.click());
  expect(container.querySelector('.om-generation-summary')?.textContent).toBe('Quality high');
  generate.mockClear();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    model: flare.id,
    parameters: { quality: 'high' },
  }));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
  const resetButton = [...document.querySelectorAll<HTMLButtonElement>('.om-generation-popover button')].find(btn => btn.textContent === 'Reset')!;
  await act(async () => resetButton.click());
  expect(container.querySelector('.om-generation-summary')?.textContent).toBe('Quality medium');
});

it('relights one image with Seedream 5.5 by default and writes the chosen light into the prompt', async () => {
  await renderFeature('relight', { prompt: 'Keep the logo sharp.', references: [reference('room')], relight: { direction: 'back', temperature: 'cool', mood: 'neon' } });
  expect(container.querySelector('.om-asset-composer')?.getAttribute('data-form-surface')).toBe('subtle');
  expect([...container.querySelectorAll('.om-relight-field .om-eyebrow')].map(node => node.textContent)).toEqual(['Light direction', 'Color temperature', 'Lighting mood']);
  expect(container.querySelectorAll('.om-relight-field [data-form-control="boxed"]')).toHaveLength(3);
  expect(container.querySelectorAll('.om-creation-model .om-picker-trigger[data-form-control="boxed"]')).toHaveLength(2);
  const promptInput = container.querySelector<HTMLTextAreaElement>('.om-media-prompt')!;
  expect(promptInput.labels?.[0]?.textContent).toBe('Detailed description');
  expect(promptInput.parentElement?.getAttribute('data-form-field')).toBe('intrinsic');
  expect([...promptInput.parentElement!.children]).toEqual([promptInput]);
  expect(promptInput.maxLength).toBe(20000);
  expect(container.querySelector('button[aria-label="Generation model"]')?.textContent).toContain('Seedream 5.5');
  // One reference is the limit, so the picker offers no second one.
  expect(container.querySelector('.om-source-actions')).toBeNull();
  generate.mockResolvedValue({ job: { id: 'job' } });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  const { prompt, model: chosen } = generate.mock.calls[0][0];
  expect(chosen).toBe('opendesign:seedream-5.5');
  expect(prompt).toContain('backlight with a rim of light');
  expect(prompt).toContain('cool color temperature');
  expect(prompt).toContain('neon night lighting');
  expect(prompt.endsWith('Keep the logo sharp.')).toBe(true);
});

it('blends 2 to 5 references: blocks submit below two with a hint, numbers each image and excludes single-reference models', async () => {
  const { imageFeaturePrompt } = await import('../../../shared/image-features');
  const submit = () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  const hint = () => container.querySelector('.om-scene-source-status');

  // No references yet: the action stays disabled even with a prompt, and the hint states the count.
  await renderFeature('image-blend', { prompt: 'Place the speaker on the table.', references: [] });
  expect(submit().textContent).toBe('Blend images');
  expect(submit().disabled).toBe(true);
  expect(hint()?.getAttribute('role')).toBe('status');
  expect(hint()?.textContent).toBe('Add at least {min} images to blend ({count}/{min}).');
  expect(translate).toHaveBeenCalledWith('Add at least {min} images to blend ({count}/{min}).', { min: 2, count: 0 });
  // Single-reference models are never offered for blending; multi-reference models (Sunburst & Seedream 5.5) are offered.
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
  expect(optionNames()).not.toContain('Single-Ref Editor');
  expect(optionNames()).toContain('GPT Image 2.6 Sunburst');
  expect(optionNames()).toContain('Seedream 5.5');
  await act(async () => root.unmount()); root = createRoot(container);

  // One reference: still blocked, hint counts 1 of 2.
  translate.mockClear();
  await renderFeature('image-blend', { prompt: 'Place the speaker on the table.', references: [reference('one')] });
  expect(submit().disabled).toBe(true);
  expect(hint()).not.toBeNull();
  expect(translate).toHaveBeenCalledWith('Add at least {min} images to blend ({count}/{min}).', { min: 2, count: 1 });
  expect(container.querySelectorAll('.om-scene-source-index')).toHaveLength(1);
  await act(async () => root.unmount()); root = createRoot(container);

  // Two references without a prompt: the blend instruction is required.
  await renderFeature('image-blend', { prompt: '  ', references: [reference('one'), reference('two')] });
  expect(hint()).toBeNull();
  expect(submit().disabled).toBe(true);
  await act(async () => root.unmount()); root = createRoot(container);

  // Two references and a prompt: numbered badges sit beside (not on) the remove control and the request is sent.
  translate.mockClear();
  await renderFeature('image-blend', { prompt: 'Place the speaker from Image 1 on the table in Image 2.', model: 'opendesign:single-ref-editor', references: [reference('one'), reference('two')] });
  expect(hint()).toBeNull();
  const tiles = [...container.querySelectorAll('.om-scene-source-file[data-layout="grid"]')];
  expect(tiles).toHaveLength(2);
  tiles.forEach(tile => {
    const badge = tile.querySelector('.om-scene-source-index')!;
    expect(badge).not.toBeNull();
    expect(badge.closest('button')).toBeNull();
    expect(tile.querySelector('.om-scene-source-remove')?.contains(badge)).toBe(false);
  });
  expect(translate).toHaveBeenCalledWith('Image {index}', { index: 1 });
  expect(translate).toHaveBeenCalledWith('Image {index}', { index: 2 });
  expect(translate).not.toHaveBeenCalledWith('Image {index}', { index: 3 });
  expect(container.querySelector('.om-scene-source-count')?.textContent).toBe('2 / 5');
  expect(submit().disabled).toBe(false);
  generate.mockResolvedValue({ job: { id: 'blend-job' } });
  await act(async () => submit().click());
  const request = generate.mock.calls[0][0];
  expect(request.model).toBe('opendesign:gpt-image-2.6-sunburst');
  expect(request.prompt).toBe(imageFeaturePrompt('image-blend', 'Place the speaker from Image 1 on the table in Image 2.'));
  expect(request.references).toEqual([{ assetId: 'one', versionId: 'v1' }, { assetId: 'two', versionId: 'v1' }]);
});

it('shows the blend hint and image numbers only on Image blend', async () => {
  for (const scene of ['remove-background', 'relight'] as const) {
    await renderFeature(scene, { references: [] });
    expect(container.querySelector('.om-scene-source-status'), scene).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled, scene).toBe(true);
    await act(async () => root.unmount()); root = createRoot(container);
    await renderFeature(scene, { references: [reference('one')] });
    expect(container.querySelector('.om-scene-source-index'), scene).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled, scene).toBe(false);
    await act(async () => root.unmount()); root = createRoot(container);
  }
});

it('shares one form layout across every Design Studio image scene without a scene intro header', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const existing = featureModels();
  const catalog = { models: [existing.sunburst, existing.seedream], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } };
  for (const scene of ['text-to-image', 'image-edit', 'remove-background', 'image-blend', 'relight'] as const) {
    await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: 'A product shot', references: [] }} studio={{
      catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
      destination: mediaEditorDestination(scene),
    }} />));
    const composer = container.querySelector('.om-asset-composer')!;
    expect(composer.getAttribute('data-form-surface'), scene).toBe('subtle');
    expect(composer.querySelector('.om-studio-form-heading'), scene).toBeNull();
    expect(composer.querySelector('.om-media-prompt'), scene).not.toBeNull();
    expect(composer.querySelector('.om-media-parameters .om-creation-model'), scene).not.toBeNull();
    expect(composer.querySelector('.om-media-submit .om-creation-submit-button'), scene).not.toBeNull();
    await act(async () => root.unmount()); root = createRoot(container);
  }
});
it('seeds 10s duration and composes camera/multi-shot prompts on video feature scenes', async () => {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const { generationOptions } = await import('../../../shared/generation-options');
  const seedanceBase: Model = {
    id: 'opendesign:doubao-seedance-2-5-260628', provider: 'opendesign', modelId: 'doubao-seedance-2-5-260628',
    label: 'Seedance 2.5', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1,
    nativeOptions: { durations: [5, 4, 6, 7, 8, 9, 10, 12, 15], resolutions: ['480p', '720p', '1080p'], ratios: ['16:9', '9:16', 'adaptive'], audio: { values: ['on', 'off'], default: 'on' } },
  };
  const seedance: Model = { ...seedanceBase, generationOptions: generationOptions(seedanceBase) };
  const catalog = { models: [seedance], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } };
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'video', prompt: 'An astronaut crossing a silver ridge', references: [], videoChoices: { shots: '3', style: 'narrative' } }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: sceneDestination(studioScenes.find(item => item.id === 'video-multi-shot')!),
  }} />));
  expect([...container.querySelectorAll('.om-relight-field .om-eyebrow')].map(node => node.textContent)).toEqual(['Shot count', 'Shot progression']);
  expect(container.querySelectorAll('.om-relight-field [data-form-control="boxed"]')).toHaveLength(2);
  expect(container.querySelectorAll('.om-creation-model .om-picker-trigger[data-form-control="boxed"]')).toHaveLength(2);
  expect(container.querySelector('button[aria-label="Duration"]')?.getAttribute('data-form-control')).toBe('boxed');
  expect(container.querySelector<HTMLTextAreaElement>('.om-media-prompt')?.labels?.[0].textContent).toBe('Detailed description');
  expect(container.querySelector('.om-media-submit .om-creation-submit-button')).not.toBeNull();
  expect(container.querySelector('.om-creation-billing')).toBeNull();
  expect(container.querySelector('.om-scene-source')?.textContent).toContain('First frame');
  generate.mockResolvedValue({ job: { id: 'video-job' } });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  const request = generate.mock.calls[0][0];
  expect(request.model).toBe(seedance.id);
  expect(request.parameters).toMatchObject({ duration: 10 });
  expect(request.prompt).toContain('3-shot narrative sequence');
  expect(request.prompt).toContain('An astronaut crossing a silver ridge');
});

it('exposes the native audio toggle on Text to video and preserves user control over generate_audio', async () => {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const { generationOptions } = await import('../../../shared/generation-options');
  const seedanceBase: Model = {
    id: 'opendesign:doubao-seedance-2-5-260628', provider: 'opendesign', modelId: 'doubao-seedance-2-5-260628',
    label: 'Seedance 2.5', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1,
    nativeOptions: { durations: [5, 4, 6, 10], resolutions: ['480p', '720p', '1080p'], ratios: ['16:9', '9:16', 'adaptive'], audio: { values: ['on', 'off'], default: 'on' } },
  };
  const seedance: Model = { ...seedanceBase, generationOptions: generationOptions(seedanceBase) };
  const catalog = { models: [seedance], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } };
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'video', prompt: 'Rain in a neon alley', references: [] }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: sceneDestination(studioScenes.find(item => item.id === 'text-to-video')!),
  }} />));
  const audioSwitch = container.querySelector('[role="switch"]');
  expect(audioSwitch).not.toBeNull();
  expect(audioSwitch?.getAttribute('aria-checked')).toBe('true');
  generate.mockResolvedValue({ job: { id: 'audio-video-job' } });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  const request = generate.mock.calls[0][0];
  expect(request.prompt).toBe('Rain in a neon alley');
});

it.each(['guest', 'free'] as const)('opens an image or video model shortcut on its account guide for a %s user', async state => {
  const { ImageMegaMenu } = await import('./ImageMegaMenu');
  const { VideoMegaMenu } = await import('./VideoMegaMenu');
  const catalog = { models: [], status: { routes: {}, providers: [
    { id: 'account', label: 'OpenDesign', available: state === 'free', mediaEntitlement: state === 'free' ? 'not-included' as const : undefined },
    { id: 'opendesign', label: 'OpenDesign Cloud', available: false },
  ] } };
  const navigate = vi.fn();
  for (const [Menu, label, modelId] of [
    [ImageMegaMenu, 'GPT Image 2.6 Flare', 'gpt-image-2.6-flare'],
    [VideoMegaMenu, 'Wan 2.7', 'wan-2.7'],
  ] as const) {
    await act(async () => root.render(<Menu catalog={catalog} destination={null} onNavigate={navigate} />));
    const option = [...container.querySelectorAll<HTMLButtonElement>('section[aria-label="Models"] button')]
      .find(button => button.textContent?.includes(label))!;
    expect(option.disabled).toBe(false);
    await act(async () => option.click());
    expect(navigate).toHaveBeenLastCalledWith(expect.objectContaining({ model: 'account:' + modelId }));
  }
});

it('renders VideoMegaMenu with open video scenes, Omni reference, Soon items, and OpenDesign video models', async () => {
  const { VideoMegaMenu } = await import('./VideoMegaMenu');
  const navigate = vi.fn();
  const seedance: Model = { id: 'opendesign:doubao-seedance-2-5-260628', provider: 'opendesign', modelId: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1 };
  const wan: Model = { id: 'opendesign:wan-2.7', provider: 'opendesign', modelId: 'wan-2.7', label: 'Wan 2.7', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1 };
  await act(async () => root.render(<VideoMegaMenu
    catalog={{ models: [seedance, wan], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } }}
    destination={null}
    onNavigate={navigate}
  />));
  const buttons = [...container.querySelectorAll('button')];
  expect(buttons.some(button => button.textContent?.includes('Create video') && !button.disabled)).toBe(true);
  expect(buttons.some(button => button.textContent?.includes('Camera control') && !button.disabled)).toBe(true);
  expect(buttons.some(button => button.textContent?.includes('Start & end frames') && button.disabled)).toBe(true);
  expect(buttons.some(button => button.textContent?.includes('Omni reference') && button.disabled)).toBe(true);
  expect(buttons.some(button => button.textContent?.includes('Native audio video'))).toBe(false);
  expect(buttons.some(button => button.textContent?.includes('Video first frame'))).toBe(false);
  expect(buttons.some(button => button.textContent?.includes('Seedance 2.5') && !button.disabled)).toBe(true);
  expect(buttons.some(button => button.textContent?.includes('Wan 2.7') && !button.disabled)).toBe(true);
  expect(buttons.some(button => button.textContent?.includes('Seedance 2.5 Flash') && button.disabled)).toBe(true);
  expect(buttons.some(button => button.textContent?.includes('Magi-2') && button.disabled)).toBe(true);
  await act(async () => buttons.find(button => button.textContent?.includes('Multi-shot'))!.click());
  expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ scene: expect.objectContaining({ id: 'video-multi-shot' }), model: null }));
});

it('shows Magi-2 and newly published live OpenDesign video models in VideoMegaMenu and creation picker without static allowlists', async () => {
  const { VideoMegaMenu } = await import('./VideoMegaMenu');
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const navigate = vi.fn();
  const magi: Model = { id: 'opendesign:magi-2', provider: 'opendesign', modelId: 'magi-2', label: 'magi-2', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1 };
  const dynamicVideo: Model = { id: 'opendesign:future-cinema-v9', provider: 'opendesign', modelId: 'future-cinema-v9', label: 'Future Cinema v9', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1 };
  const unconfiguredFalWan: Model = { id: 'fal:fal-ai/wan/v2.2-a14b/text-to-video', provider: 'fal', modelId: 'fal-ai/wan/v2.2-a14b/text-to-video', label: 'Wan 2.2', modality: 'video', mode: 'text-to-video', source: 'builtin' };
  const catalog = {
    models: [magi, dynamicVideo, unconfiguredFalWan],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }, { id: 'fal', label: 'fal.ai', available: false }] },
  };
  await act(async () => root.render(<VideoMegaMenu catalog={catalog} destination={null} onNavigate={navigate} />));
  const modelButtons = [...container.querySelectorAll<HTMLButtonElement>('section[aria-label="Models"] button')];
  expect(modelButtons.some(button => button.textContent?.includes('Magi-2') && button.textContent?.includes('New') && !button.disabled)).toBe(true);
  expect(modelButtons.some(button => button.textContent?.includes('Future Cinema v9') && !button.disabled)).toBe(true);
  // Unconfigured third-party BYOK presets (e.g. fal Wan 2.2) must never leak into VideoMegaMenu as "Soon".
  expect(modelButtons.some(button => button.textContent?.includes('Wan 2.2'))).toBe(false);

  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'video', prompt: 'Ocean cliff', references: [] }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: sceneDestination(studioScenes.find(item => item.id === 'text-to-video')!),
  }} />));
  // Unconfigured third-party BYOK providers (fal.ai) must not leak into the Studio Provider picker either.
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]')!.click());
  const providerNames = [...document.querySelectorAll<HTMLButtonElement>('[role="option"] strong')].map(el => el.textContent);
  expect(providerNames).not.toContain('fal.ai');
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
  const names = [...document.querySelectorAll<HTMLButtonElement>('[role="option"] strong')].map(el => el.textContent);
  expect(names).toEqual(['Magi-2', 'Future Cinema v9']);

  // Flagship OpenDesign image models stay ranked ahead of ready Codex/BYOK models for guests, and Magi-2 is not injected as a guest default placeholder.
  const { menuFamilies, withOpenDesignModels } = await import('./imageMenuModels');
  const guestProviders = [
    { id: 'opendesign', label: 'OpenDesign Cloud', available: false },
    { id: 'account', label: 'OpenDesign', available: false },
    { id: 'codex', label: 'Codex', available: true },
  ];
  const codexImg: Model = { id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', label: 'Codex Image', modality: 'image', mode: 'text-to-image', source: 'builtin' };
  const guestModels = withOpenDesignModels([codexImg], guestProviders);
  expect(guestModels.some(m => m.modelId === 'magi-2')).toBe(false);
  const guestImageFamilies = menuFamilies(guestModels.filter(m => m.modality === 'image'), guestProviders);
  expect(guestImageFamilies[0]?.label).toBe('GPT Image 2.6 Flare');
  expect(guestImageFamilies.at(-1)?.label).toBe('Codex Image');
});

it('automatically includes newly published capable OpenDesign models in feature pickers without hardcoded allowlists', async () => {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const existing = featureModels();
  const futureTransparent: Model = {
    id: 'opendesign:future-studio-image-v3',
    provider: 'opendesign',
    modelId: 'future-studio-image-v3',
    label: 'Future Studio Image v3',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    supportsImageReference: true,
    maxInputImages: 8,
    nativeOptions: { background: ['opaque', 'transparent'] },
  };
  const futureTextOnly: Model = {
    id: 'opendesign:future-txt2img-only',
    provider: 'opendesign',
    modelId: 'future-txt2img-only',
    label: 'Future Txt2Img Only',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    supportsImageReference: false,
    maxInputImages: 0,
  };
  const catalog = {
    models: [existing.sunburst, existing.seedream, futureTransparent, futureTextOnly],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
  };
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: '', references: [reference('product')] }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: sceneDestination(studioScenes.find(item => item.id === 'remove-background')!),
  }} />));
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
  // Known flagship model stays ranked first; the newly published transparent-capable model joins automatically.
  expect(optionNames()).toEqual(['GPT Image 2.6 Sunburst', 'Future Studio Image v3']);
});

it('never offers an unknown single-reference OpenDesign image model on Image blend, at one or two references', async () => {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const existing = featureModels();
  // Unknown OpenDesign model with supportsImageReference: true and no maxInputImages falls back to limit 1.
  const unknownSingleRef: Model = {
    id: 'opendesign:future-single-ref-image',
    provider: 'opendesign',
    modelId: 'future-single-ref-image',
    label: 'Future Single Ref Image',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    supportsImageReference: true,
  };
  const catalog = {
    models: [existing.sunburst, unknownSingleRef],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
  };
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: 'Walk through the park', references: [reference('one')] }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: sceneDestination(studioScenes.find(item => item.id === 'image-blend')!),
  }} />));
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
  expect(optionNames()).toEqual(['GPT Image 2.6 Sunburst']);

  await act(async () => root.unmount()); root = createRoot(container);
  await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: 'Walk through the park', references: [reference('one'), reference('two')] }} studio={{
    catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: sceneDestination(studioScenes.find(item => item.id === 'image-blend')!),
  }} />));
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!.click());
  expect(optionNames()).toEqual(['GPT Image 2.6 Sunburst']);
});

it('keeps BYOK text-to-video models eligible in Workflows selectScenarioModels on multi-shot steps', async () => {
  const { selectScenarioModels } = await import('../scenario/steps/stepUtils');
  const { studioScenes } = await import('./creativeStudios');
  const falWan: Model = {
    id: 'fal:fal-ai/wan/v2.2',
    provider: 'fal',
    modelId: 'fal-ai/wan/v2.2',
    label: 'Wan 2.2',
    modality: 'video',
    mode: 'text-to-video',
    source: 'builtin',
  };
  const multiShot = studioScenes.find(item => item.id === 'video-multi-shot')!;
  const selected = selectScenarioModels(
    { models: [falWan], status: { routes: {}, providers: [{ id: 'fal', label: 'fal.ai', available: true }] } } as never,
    'video',
    multiShot,
  );
  expect(selected.map(item => item.id)).toEqual([falWan.id]);
});

it('uses action-verb CTAs for remove-background and relight, exposes full picker tooltips, and aligns video upload actions', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const existing = featureModels();
  const catalog = {
    models: [existing.sunburst, existing.seedream],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
  };

  for (const [sceneId, expectedAction] of [
    ['remove-background', 'Remove background'],
    ['relight', 'Relight'],
    ['image-blend', 'Blend images'],
  ] as const) {
    await act(async () => root.render(<AssetComposer {...props} draft={{ modality: 'image', prompt: 'Warm rim light', references: [reference('product')] }} studio={{
      catalog: { catalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
      destination: mediaEditorDestination(sceneId),
    }} />));
    expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.textContent).toBe(expectedAction);
    const providerTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Provider"]');
    const modelTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]');
    expect(providerTrigger?.getAttribute('title')).toBeNull();
    expect(modelTrigger?.getAttribute('title')).toBeNull();
    expect(providerTrigger?.closest('span.contents')).not.toBeNull();
    expect(modelTrigger?.closest('span.contents')).not.toBeNull();
    await act(async () => root.unmount()); root = createRoot(container);
  }

  const seedance: Model = { id: 'opendesign:doubao-seedance-2-5-260628', provider: 'opendesign', modelId: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1 };
  await act(async () => root.render(<AssetComposer {...props} onUploadReference={vi.fn()} draft={{ modality: 'video', prompt: 'An astronaut', references: [] }} studio={{
    catalog: { catalog: { models: [seedance], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } }, failed: false, retry: vi.fn() },
    chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('video-multi-shot'),
  }} />));
  const sourceButtons = [...container.querySelectorAll<HTMLButtonElement>('.om-source-actions button')].map(node => node.textContent);
  expect(sourceButtons).toEqual(['Upload image', 'Choose an asset']);
  expect(container.querySelector('.om-studio-form-heading')).toBeNull();
});

it('keeps Image blend upload actions available up to 5 images even with a 1-ref model pinned or before setup', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const existing = featureModels();
  const multiCatalog = {
    models: [existing.sunburst, existing.singleRef],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
  };
  const oneRef = [reference('hero-1')];
  const fiveRefs = ['hero-1', 'hero-2', 'hero-3', 'hero-4', 'hero-5'].map(id => reference(id));

  // Even when a 1-ref model is pinned, Image blend keeps Upload/Choose open because Sunburst (multi-ref) is available.
  await act(async () => root.render(<AssetComposer {...props} onUploadReference={vi.fn()} draft={{ modality: 'image', prompt: 'Hero in Tokyo', model: existing.singleRef.id, references: oneRef }} studio={{
    catalog: { catalog: multiCatalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('image-blend'),
  }} />));
  expect(container.querySelector('.om-source-actions')).not.toBeNull();
  await act(async () => root.unmount()); root = createRoot(container);

  // Hides Upload/Choose once all 5 Image blend slots are filled.
  await act(async () => root.render(<AssetComposer {...props} onUploadReference={vi.fn()} draft={{ modality: 'image', prompt: 'Hero in Tokyo', references: fiveRefs }} studio={{
    catalog: { catalog: multiCatalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('image-blend'),
  }} />));
  expect(container.querySelector('.om-source-actions')).toBeNull();
  await act(async () => root.unmount()); root = createRoot(container);

  // Before provider setup (!selected), Image blend still allows attaching up to 5 images.
  await act(async () => root.render(<AssetComposer {...props} onUploadReference={vi.fn()} draft={{ modality: 'image', prompt: 'Hero in Tokyo', references: oneRef }} studio={{
    catalog: { catalog: { models: [], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: false }] } }, failed: false, retry: vi.fn() },
    chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('image-blend'),
  }} />));
  expect(container.querySelector('.om-source-actions')).not.toBeNull();
  await act(async () => root.unmount()); root = createRoot(container);

  // While catalog is still loading (undefined), Image blend falls back to its 5-image limit.
  await act(async () => root.render(<AssetComposer {...props} onUploadReference={vi.fn()} draft={{ modality: 'image', prompt: 'Hero in Tokyo', references: oneRef }} studio={{
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('image-blend'),
  }} />));
  expect(container.querySelector('.om-source-actions')).not.toBeNull();
  await act(async () => root.unmount()); root = createRoot(container);

  // A pinned 1-ref model is never used for blending; Sunburst runs it instead.
  await act(async () => root.render(<AssetComposer {...props} onUploadReference={vi.fn()} draft={{ modality: 'image', prompt: 'Hero in Tokyo', model: existing.singleRef.id, references: [reference('hero-1'), reference('hero-2')] }} studio={{
    catalog: { catalog: multiCatalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('image-blend'),
  }} />));
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')?.textContent).toContain('GPT Image 2.6 Sunburst');
  expect(container.querySelector('.om-source-actions')).not.toBeNull();
  await act(async () => root.unmount()); root = createRoot(container);

  // When only a 1-ref model exists, nothing can blend: attaching stays open to the feature's limit but generation is blocked.
  await act(async () => root.render(<AssetComposer {...props} onUploadReference={vi.fn()} draft={{ modality: 'image', prompt: 'Hero in Tokyo', references: oneRef }} studio={{
    catalog: { catalog: { models: [existing.singleRef], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } }, failed: false, retry: vi.fn() },
    chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('image-blend'),
  }} />));
  expect(container.querySelector('.om-source-actions')).not.toBeNull();
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled ?? true).toBe(true);
  await act(async () => root.unmount()); root = createRoot(container);

  // Single-reference features (remove-background) still close after 1 image.
  await act(async () => root.render(<AssetComposer {...props} onUploadReference={vi.fn()} draft={{ modality: 'image', prompt: '', references: oneRef }} studio={{
    catalog: { catalog: multiCatalog, failed: false, retry: vi.fn() }, chooseModel: vi.fn(), remember: vi.fn(),
    destination: mediaEditorDestination('remove-background'),
  }} />));
  expect(container.querySelector('.om-source-actions')).toBeNull();
  expect(container.querySelector('.om-scene-source-count')).toBeNull();
  expect(container.querySelector('.om-scene-source-files')?.getAttribute('data-layout')).toBeNull();
});

it('shows reference quota counter, compact thumbnail grid, drag/paste upload, stable uploading button, and no model-switch notice on Image blend', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const existing = featureModels();
  const multiCatalog = {
    models: [existing.sunburst, existing.singleRef],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
  };
  const onUploadFiles = vi.fn();
  const onInfo = vi.fn();
  const studio = {
    catalog: { catalog: multiCatalog, failed: false, retry: vi.fn() },
    chooseModel: vi.fn(),
    remember: vi.fn(),
    destination: mediaEditorDestination('image-blend'),
  };

  // 1 reference with a 1-ref model pinned -> shows 1 / 5 counter and grid layout.
  await act(async () => root.render(<AssetComposer
    {...props}
    onUploadReference={vi.fn()}
    onUploadFiles={onUploadFiles}
    onInfo={onInfo}
    draft={{ modality: 'image', prompt: 'Hero in Tokyo', model: existing.singleRef.id, references: [reference('hero-1')] }}
    studio={studio}
  />));
  expect(container.querySelector('.om-scene-source-count')?.textContent).toBe('1 / 5');
  expect(container.querySelector('.om-scene-source-files')?.getAttribute('data-layout')).toBe('grid');
  expect(container.querySelector('.om-scene-source-file')?.getAttribute('data-layout')).toBe('grid');
  expect(container.querySelector('.om-source-hint')?.textContent).toBe('Drop or paste images here');

  // Dragging & dropping image files onto the reference section triggers onUploadFiles.
  const sourceSection = container.querySelector<HTMLElement>('.om-scene-source')!;
  const dropped = new File(['img'], 'drop.png', { type: 'image/png' });
  const dragEnter = new Event('dragenter', { bubbles: true, cancelable: true });
  Object.defineProperty(dragEnter, 'dataTransfer', { value: { types: ['Files'], files: [dropped] } });
  await act(async () => sourceSection.dispatchEvent(dragEnter));
  expect(sourceSection.getAttribute('data-dragging')).toBe('true');

  const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(dropEvent, 'dataTransfer', { value: { types: ['Files'], files: [dropped] } });
  await act(async () => sourceSection.dispatchEvent(dropEvent));
  expect(sourceSection.getAttribute('data-dragging')).toBeNull();
  expect(onUploadFiles).toHaveBeenCalledWith([dropped], 'drop');

  // Pasting an image works even when focus is on document.body (e.g. after clicking the drop zone).
  onUploadFiles.mockClear();
  const pasted = new File(['clip'], 'clip.png', { type: 'image/png' });
  const bodyImagePaste = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(bodyImagePaste, 'clipboardData', {
    value: {
      getData: () => '',
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => pasted }],
      files: [pasted],
    },
  });
  await act(async () => document.body.dispatchEvent(bodyImagePaste));
  expect(bodyImagePaste.defaultPrevented).toBe(true);
  expect(onUploadFiles).toHaveBeenCalledWith([pasted], 'paste');

  // Pasting rich text + image from Word/Excel into the prompt textarea does not hijack text paste.
  onUploadFiles.mockClear();
  const promptTextarea = container.querySelector<HTMLTextAreaElement>('textarea')!;
  const richPaste = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(richPaste, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' ? 'Copied prompt text' : ''),
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => pasted }],
      files: [pasted],
    },
  });
  await act(async () => promptTextarea.dispatchEvent(richPaste));
  expect(richPaste.defaultPrevented).toBe(false);
  expect(onUploadFiles).not.toHaveBeenCalled();

  // Uploading state keeps the upload button mounted/disabled AND disables Generate so credits cannot be spent mid-upload.
  await act(async () => root.render(<AssetComposer
    {...props}
    onUploadReference={vi.fn()}
    onUploadFiles={onUploadFiles}
    uploadingReferences
    onInfo={onInfo}
    draft={{ modality: 'image', prompt: 'Hero in Tokyo', model: existing.singleRef.id, references: [reference('hero-1')] }}
    studio={studio}
  />));
  const uploadingBtn = container.querySelector<HTMLButtonElement>('.om-source-actions button')!;
  expect(uploadingBtn.disabled).toBe(true);
  expect(uploadingBtn.textContent).toBe('Uploading…');
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(true);

  // Image blend never selects a 1-ref model, so growing from 1 -> 2 references keeps Sunburst without a switch notice.
  await act(async () => root.render(<AssetComposer
    {...props}
    onUploadReference={vi.fn()}
    onUploadFiles={onUploadFiles}
    onInfo={onInfo}
    draft={{ modality: 'image', prompt: 'Hero in Tokyo', model: existing.singleRef.id, references: [reference('hero-1'), reference('hero-2')] }}
    studio={studio}
  />));
  expect(container.querySelector('.om-scene-source-count')?.textContent).toBe('2 / 5');
  expect(container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')?.textContent).toContain('GPT Image 2.6 Sunburst');
  expect(onInfo).not.toHaveBeenCalled();

  // Adding a 3rd reference does not emit a notice either.
  onInfo.mockClear();
  await act(async () => root.render(<AssetComposer
    {...props}
    onUploadReference={vi.fn()}
    onUploadFiles={onUploadFiles}
    onInfo={onInfo}
    draft={{ modality: 'image', prompt: 'Hero in Tokyo', model: existing.singleRef.id, references: [reference('hero-1'), reference('hero-2'), reference('hero-3')] }}
    studio={studio}
  />));
  expect(onInfo).not.toHaveBeenCalled();
});

it('drives relight and video feature prompts from runtime capability overrides and clamps dynamic capability maxReferences', async () => {
  const { capabilityScene, mediaEditorDestination, sceneDestination } = await import('./creativeStudios');
  const { defaultCapabilities, resolveCapabilityCatalog } = await import('../../../shared/capability-registry');
  const existing = featureModels();
  const seedance: Model = { id: 'opendesign:doubao-seedance-2-5-260628', provider: 'opendesign', modelId: 'doubao-seedance-2-5-260628', label: 'Seedance 2.5', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1 };

  const baseRelight = defaultCapabilities.find(c => c.id === 'relight')!;
  const customRelightControls = baseRelight.input.controls!.map(control =>
    control.key === 'direction'
      ? { ...control, choices: [...control.choices, { value: 'neon-rim', label: 'Neon rim', prompt: 'crisp cyan neon rim light from behind' }] as typeof control.choices }
      : control,
  );
  const baseCamera = defaultCapabilities.find(c => c.id === 'camera-control')!;
  const customCameraControls = baseCamera.input.controls!.map(control =>
    control.key === 'movement'
      ? { ...control, choices: [...control.choices, { value: 'whip-pan', label: 'Whip pan', prompt: 'high-energy whip pan transition across the frame' }] as typeof control.choices }
      : control,
  );
  const overriddenCapabilities = resolveCapabilityCatalog([
    { id: 'relight', input: { ...baseRelight.input, controls: customRelightControls } },
    { id: 'camera-control', input: { ...baseCamera.input, controls: customCameraControls } },
    { id: 'upscale-4k', status: 'live', channels: { gui: true, mcp: true } },
  ]);

  const catalog = {
    models: [existing.sunburst, seedance],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] },
    capabilities: overriddenCapabilities,
  };

  // 1. Relight runtime override choice submits the overridden prompt instead of falling back to legacy left-side light
  generate.mockReset().mockResolvedValue({ job: { id: 'relight-override-job' } });
  await act(async () => root.render(<AssetComposer
    {...props}
    draft={{ modality: 'image', prompt: 'Keep metal reflections crisp.', relight: { direction: 'neon-rim' }, capabilityOptions: { direction: 'neon-rim' }, references: [reference('product-1')] }}
    studio={{
      catalog: { catalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(), remember: vi.fn(),
      destination: mediaEditorDestination('relight'),
    }}
  />));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    action: 'generate',
    capabilityId: 'relight',
    prompt: expect.stringContaining('crisp cyan neon rim light from behind'),
  }));
  expect(generate.mock.calls[0][0].prompt).not.toContain('key light from the left side');
  await act(async () => root.unmount()); root = createRoot(container);

  // 2. Video feature runtime override choice renders and submits the overridden movement prompt
  generate.mockReset().mockResolvedValue({ job: { id: 'camera-override-job' } });
  await act(async () => root.render(<AssetComposer
    {...props}
    draft={{ modality: 'video', prompt: 'City skyline at dusk.', videoChoices: { movement: 'whip-pan' }, capabilityOptions: { movement: 'whip-pan' }, references: [] }}
    studio={{
      catalog: { catalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(), remember: vi.fn(),
      destination: mediaEditorDestination('video-camera-control'),
    }}
  />));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    action: 'generate',
    capabilityId: 'camera-control',
    prompt: expect.stringContaining('high-energy whip pan transition across the frame'),
  }));
  await act(async () => root.unmount()); root = createRoot(container);

  // 3. Dynamic capability (upscale-4k, maxReferences: 1) clamps references to 1 even on a 16-ref model
  const upscaleCap = overriddenCapabilities.find(c => c.id === 'upscale-4k')!;
  await act(async () => root.render(<AssetComposer
    {...props}
    onUploadReference={vi.fn()}
    draft={{ modality: 'image', prompt: '', references: [reference('img-1'), reference('img-2')] }}
    studio={{
      catalog: { catalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(), remember: vi.fn(),
      destination: sceneDestination(capabilityScene(upscaleCap)),
    }}
  />));
  expect(container.querySelector('.om-source-actions')).toBeNull();
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')?.disabled).toBe(true);
});


it('locks 2K/4K resolution choices for Plus account plans while leaving Pro unlocked', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { closeMonetizationGate, getMonetizationGateSnapshot } = await import('./monetization/monetizationGateBus');
  closeMonetizationGate();
  const hiResVideo: Model = {
    id: 'account:demo-hi-res-video',
    provider: 'account',
    modelId: 'demo-hi-res-video',
    label: 'Demo Hi-Res Video',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    generationOptions: {
      fields: [
        {
          key: 'resolution',
          label: 'Resolution',
          kind: 'choice',
          default: '1080p',
          choices: [
            { value: '1080p', label: '1080p' },
            { value: '2k', label: '2K' },
          ],
        },
      ],
    },
  };

  const plusCatalog = {
    models: [hiResVideo],
    status: {
      routes: { video: hiResVideo.id },
      providers: [{ id: 'account', label: 'OpenDesign', available: true, plan: 'plus', mediaEntitlement: 'included' as const }],
    },
  };
  await act(async () => root.render(<AssetComposer
    {...props}
    draft={{ modality: 'video', prompt: 'Ocean waves', model: hiResVideo.id, references: [] }}
    studio={{
      catalog: { catalog: plusCatalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(), remember: vi.fn(),
      destination: mediaEditorDestination('video-camera-control'),
    }}
  />));

  const resBtn = Array.from(container.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === 'Resolution');
  expect(resBtn).toBeTruthy();
  await act(async () => resBtn!.click());
  const locked2k = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-option-pill')).find(b => b.textContent?.includes('2K'));
  expect(locked2k?.dataset.locked).toBe('true');
  await act(async () => locked2k!.click());
  expect(getMonetizationGateSnapshot()).toMatchObject({ kind: 'resolution', resolutionLabel: '2K' });
  closeMonetizationGate();
  await act(async () => root.unmount()); root = createRoot(container);

  const proCatalog = {
    models: [hiResVideo],
    status: {
      routes: { video: hiResVideo.id },
      providers: [{ id: 'account', label: 'OpenDesign', available: true, plan: 'pro', mediaEntitlement: 'included' as const }],
    },
  };
  await act(async () => root.render(<AssetComposer
    {...props}
    draft={{ modality: 'video', prompt: 'Ocean waves', model: hiResVideo.id, references: [] }}
    studio={{
      catalog: { catalog: proCatalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(), remember: vi.fn(),
      destination: mediaEditorDestination('video-camera-control'),
    }}
  />));
  const proResBtn = Array.from(container.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === 'Resolution');
  await act(async () => proResBtn!.click());
  const unlocked2k = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-option-pill')).find(b => b.textContent?.includes('2K'));
  expect(unlocked2k?.dataset.locked).toBeUndefined();
});

it('unlocks live AMR-entitled account models like Magi-2 on Go in Cinema Studio and VideoMegaMenu while keeping un-entitled models and image studio gated', async () => {
  const { VideoMegaMenu } = await import('./VideoMegaMenu');
  const { mediaEditorDestination, sceneDestination, studioScenes } = await import('./creativeStudios');
  const magi2: Model = {
    id: 'account:magi-2',
    provider: 'account',
    modelId: 'magi-2',
    label: 'Magi-2',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    maxInputImages: 1,
  };
  const goCatalog = {
    models: [magi2],
    status: {
      routes: {},
      providers: [
        {
          id: 'account',
          label: 'OpenDesign',
          available: true,
          configured: true,
          plan: 'go',
          mediaEntitlement: 'not-included' as const,
          entitledModelIds: ['account:magi-2'],
        },
        { id: 'opendesign', label: 'OpenDesign Cloud', available: false },
      ],
    },
  };

  // VideoMegaMenu marks Magi-2 ready while leaving locked placeholders clickable (not "Soon") without ready state.
  const navigate = vi.fn();
  await act(async () => root.render(<VideoMegaMenu catalog={goCatalog} destination={null} onNavigate={navigate} />));
  const menuButtons = [...container.querySelectorAll<HTMLButtonElement>('section[aria-label="Models"] button')];
  const magiBtn = menuButtons.find(b => b.textContent?.includes('Magi-2'))!;
  const seedanceBtn = menuButtons.find(b => b.textContent?.includes('Seedance 2.5'))!;
  expect(magiBtn.dataset.ready).toBe('true');
  expect(magiBtn.disabled).toBe(false);
  expect(seedanceBtn.dataset.ready).toBeUndefined();
  expect(seedanceBtn.disabled).toBe(false);
  await act(async () => root.unmount()); root = createRoot(container);

  // Cinema Studio defaults to entitled Magi-2 with Submit enabled and NO upgrade badge/notice.
  await act(async () => root.render(<AssetComposer
    {...props}
    draft={{ modality: 'video', prompt: 'Ocean sunset drone shot', references: [] }}
    studio={{
      catalog: { catalog: goCatalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(),
      remember: vi.fn(),
      destination: sceneDestination(studioScenes.find(item => item.id === 'text-to-video')!),
    }}
  />));
  const modelTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!;
  expect(modelTrigger.textContent).toContain('Magi-2');
  expect(modelTrigger.textContent).not.toContain('Requires upgrade to Plus');
  expect(container.querySelector('.om-creation-submit-button')!.hasAttribute('disabled')).toBe(false);
  expect(container.textContent).not.toContain('Upgrade to Plus');
  expect(container.querySelector('[data-testid="studio-free-gate"]')).toBeNull();

  // Opening the model dropdown shows Magi-2 without an upgrade badge, while Seedance 2.5 stays locked.
  await act(async () => modelTrigger.click());
  const options = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
  const magiOption = options.find(o => o.textContent?.includes('Magi-2'))!;
  const seedanceOption = options.find(o => o.textContent?.includes('Seedance 2.5'))!;
  expect(magiOption.textContent).not.toContain('Requires upgrade to Plus');
  expect(seedanceOption.textContent).toContain('Requires upgrade to Plus');
  await act(async () => root.unmount()); root = createRoot(container);

  // Explicitly selecting locked Wan 2.7 on Go still shows the upgrade gate and disables Submit.
  await act(async () => root.render(<AssetComposer
    {...props}
    draft={{ modality: 'video', prompt: 'Ocean sunset drone shot', model: 'account:wan-2.7', references: [] }}
    studio={{
      catalog: { catalog: goCatalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(),
      remember: vi.fn(),
      destination: sceneDestination(studioScenes.find(item => item.id === 'text-to-video')!, undefined, 'account:wan-2.7'),
    }}
  />));
  expect(container.querySelector('button[aria-label="Generation model"]')!.textContent).toContain('Requires upgrade to Plus');
  expect(container.querySelector('.om-creation-submit-button')!.hasAttribute('disabled')).toBe(true);
  await act(async () => root.unmount()); root = createRoot(container);

  // Design Studio (image) has no entitled image model on Go and stays gated.
  await act(async () => root.render(<AssetComposer
    {...props}
    draft={{ modality: 'image', prompt: 'Porcelain cup', references: [] }}
    studio={{
      catalog: { catalog: goCatalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(),
      remember: vi.fn(),
      destination: mediaEditorDestination('text-to-image'),
    }}
  />));
  expect(container.querySelector('button[aria-label="Generation model"]')!.textContent).toContain('Requires upgrade to Plus');
  expect(container.querySelector('.om-creation-submit-button')!.hasAttribute('disabled')).toBe(true);
});

it.each(['guest', 'free'] as const)('shows interactive image and video generation parameters for %s users while keeping submission gated', async state => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  gatewayRequest.mockResolvedValue({ state: state === 'guest' ? 'signed-out' : 'signed-in' });
  const providers = [
    {
      id: 'account',
      label: 'OpenDesign',
      available: state === 'free',
      ...(state === 'free' ? { plan: 'free', mediaEntitlement: 'not-included' as const } : {}),
    },
    { id: 'opendesign', label: 'OpenDesign Cloud', available: false, configured: false },
  ];
  const emptyCatalog = { models: [] as Model[], status: { routes: {}, providers } };

  // 1. Video Studio preview exposes Duration, Resolution (480p/720p/1080p, default 720p), Aspect ratio, and Generate audio.
  const setVideoDraft = vi.fn();
  await act(async () => root.render(<AssetComposer
    {...props}
    setDraft={setVideoDraft}
    draft={{ modality: 'video', prompt: 'Ocean sunset drone shot', references: [] }}
    studio={{
      catalog: { catalog: emptyCatalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(),
      remember: vi.fn(),
      destination: mediaEditorDestination('text-to-video'),
    }}
  />));
  const resTrigger = container.querySelector<HTMLButtonElement>('.om-param-card[aria-label="Resolution"], button[aria-label="Resolution"]')!;
  expect(resTrigger).toBeTruthy();
  expect(resTrigger.textContent).toContain('720p');
  expect(container.querySelector('button[aria-label="Duration"]')).toBeTruthy();
  expect(container.querySelector('button[aria-label="Aspect ratio"]')).toBeTruthy();
  expect(container.querySelector('button[role="switch"][aria-label="Generate audio"]')).toBeTruthy();
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(true);

  await act(async () => resTrigger.click());
  const resPills = [...document.querySelectorAll<HTMLButtonElement>('.om-option-pill')];
  expect(resPills.map(node => node.textContent?.trim())).toEqual(['480p', '720p', '1080p']);
  await act(async () => resPills.find(node => node.textContent?.trim() === '1080p')!.click());
  expect(resTrigger.textContent).toContain('1080p');
  expect(setVideoDraft).toHaveBeenCalled();
  const updater = setVideoDraft.mock.calls.at(-1)?.[0] as ((current: AssetDraft) => AssetDraft);
  const nextVideoDraft = updater({ modality: 'video', prompt: 'Ocean sunset drone shot', references: [] });
  expect(nextVideoDraft.parameters).toMatchObject({ resolution: '1080p' });
  // Preview edits must not pin draft.model to an unready account placeholder ID.
  expect(nextVideoDraft.model).toBeUndefined();
  expect(generate).not.toHaveBeenCalled();
  await act(async () => root.unmount()); root = createRoot(container);

  // 2. Image Studio preview exposes Generation settings (Quality low/medium/high) while keeping submit gated.
  const setImageDraft = vi.fn();
  await act(async () => root.render(<AssetComposer
    {...props}
    setDraft={setImageDraft}
    draft={{ modality: 'image', prompt: 'Porcelain cup', references: [] }}
    studio={{
      catalog: { catalog: emptyCatalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(),
      remember: vi.fn(),
      destination: mediaEditorDestination('text-to-image'),
    }}
  />));
  const settingsTrigger = container.querySelector<HTMLButtonElement>('.om-generation-summary')!;
  expect(settingsTrigger).toBeTruthy();
  expect(settingsTrigger.textContent).toBe('Quality medium');
  expect(container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.disabled).toBe(true);
  await act(async () => settingsTrigger.click());
  const qualitySelect = document.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Quality"]')!;
  expect(qualitySelect).toBeTruthy();
  await act(async () => qualitySelect.click());
  const qualityOptions = [...document.querySelectorAll<HTMLElement>('[role="option"]')].map(node => node.textContent?.trim());
  expect(qualityOptions).toEqual(['low', 'medium', 'high']);
  await act(async () => document.querySelectorAll<HTMLElement>('[role="option"]')[2]!.click());
  expect(settingsTrigger.textContent).toBe('Quality high');
  const imgUpdater = setImageDraft.mock.calls.at(-1)?.[0] as ((current: AssetDraft) => AssetDraft);
  const nextImageDraft = imgUpdater({ modality: 'image', prompt: 'Porcelain cup', references: [] });
  expect(nextImageDraft.parameters).toMatchObject({ quality: 'high' });
  expect(nextImageDraft.model).toBeUndefined();
  expect(generate).not.toHaveBeenCalled();
});

it('retains compatible preview parameters across account-to-Cloud activation, prunes narrowed live options, and enforces Plus high-res lock at submit', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { generationOptions } = await import('../../../shared/generation-options');
  const { closeMonetizationGate, getMonetizationGateSnapshot } = await import('./monetization/monetizationGateBus');
  const { withOpenDesignModels } = await import('./imageMenuModels');
  closeMonetizationGate();
  gatewayRequest.mockResolvedValue({ state: 'signed-out' });

  // 1. withOpenDesignModels populates video placeholder options without overriding an existing live model.
  const customLiveSeedance: Model = {
    id: 'account:doubao-seedance-2-5-260628',
    provider: 'account',
    modelId: 'doubao-seedance-2-5-260628',
    label: 'Seedance 2.5 Custom Live',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    maxInputImages: 1,
    nativeOptions: {
      resolutions: { values: ['720p', '480p'], default: '720p' },
      ratios: { values: ['16:9'], default: '16:9' },
      durations: { values: [4, 5], default: 5 },
    },
  };
  customLiveSeedance.generationOptions = generationOptions(customLiveSeedance);
  const previewWithLive = withOpenDesignModels([customLiveSeedance], [
    { id: 'account', label: 'OpenDesign', available: false },
    { id: 'opendesign', label: 'OpenDesign Cloud', available: false },
  ]);
  expect(previewWithLive.find(m => m.id === customLiveSeedance.id)?.label).toBe('Seedance 2.5 Custom Live');
  const wanPlaceholder = previewWithLive.find(m => m.id === 'account:wan-2.7')!;
  expect(wanPlaceholder.generationOptions?.fields.find(f => f.key === 'resolution')?.choices?.map(c => c.value)).toEqual(['720p', '1080p']);
  expect(wanPlaceholder.generationOptions?.fields.find(f => f.key === 'ratio')?.choices?.map(c => c.value)).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4', 'adaptive']);

  // 2. Guest picks 1080p on account:doubao-seedance-2-5-260628, then activates Cloud API key (opendesign:doubao-seedance-2-5-260628).
  const guestCatalog = {
    models: [] as Model[],
    status: {
      routes: {},
      providers: [
        { id: 'account', label: 'OpenDesign', available: false },
        { id: 'opendesign', label: 'OpenDesign Cloud', available: false, configured: false },
      ],
    },
  };
  const renderComposer = (catalog: { models: Model[]; status: { routes: Record<string, string>; providers: Array<Record<string, unknown>> } }, destination = mediaEditorDestination('text-to-video')) => act(async () => root.render(<AssetComposer
    {...props}
    draft={{ modality: 'video', prompt: 'Ocean cliff', references: [] }}
    studio={{
      catalog: { catalog: catalog as never, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(),
      remember: vi.fn(),
      destination,
    }}
  />));

  await renderComposer(guestCatalog);
  const resTrigger = () => container.querySelector<HTMLButtonElement>('.om-param-card[aria-label="Resolution"], button[aria-label="Resolution"]')!;
  await act(async () => resTrigger().click());
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.om-option-pill')].find(node => node.textContent?.trim() === '1080p')!.click());
  expect(resTrigger().textContent).toContain('1080p');

  // Switch to ready Cloud model with full 480p/720p/1080p support: 1080p survives across account -> opendesign provider switch.
  const cloudSeedance: Model = {
    id: 'opendesign:doubao-seedance-2-5-260628',
    provider: 'opendesign',
    modelId: 'doubao-seedance-2-5-260628',
    label: 'Seedance 2.5',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    maxInputImages: 1,
    nativeOptions: {
      resolutions: { values: ['720p', '480p', '1080p'], default: '720p' },
      ratios: { values: ['16:9', '9:16'], default: '16:9' },
      durations: { values: [4, 5, 6, 7, 8], default: 5 },
    },
  };
  cloudSeedance.generationOptions = generationOptions(cloudSeedance);
  generate.mockResolvedValue({ job: { id: 'cloud-job-1' } });
  await renderComposer({
    models: [cloudSeedance],
    status: {
      routes: { video: cloudSeedance.id },
      providers: [
        { id: 'account', label: 'OpenDesign', available: false },
        { id: 'opendesign', label: 'OpenDesign Cloud', available: true, configured: true },
      ],
    },
  });
  expect(resTrigger().textContent).toContain('1080p');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledWith(expect.objectContaining({
    model: cloudSeedance.id,
    parameters: expect.objectContaining({ resolution: '1080p' }),
  }));
  generate.mockClear();

  // If the activated live catalog only permits 480p/720p, the previewed 1080p is pruned back to 720p instead of submitting an invalid value.
  await renderComposer({
    models: [customLiveSeedance],
    status: {
      routes: { video: customLiveSeedance.id },
      providers: [
        { id: 'account', label: 'OpenDesign', available: true, plan: 'plus', mediaEntitlement: 'included' },
        { id: 'opendesign', label: 'OpenDesign Cloud', available: false, configured: false },
      ],
    },
  });
  expect(resTrigger().textContent).toContain('720p');
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledWith(expect.objectContaining({
    model: customLiveSeedance.id,
    parameters: expect.not.objectContaining({ resolution: '1080p' }),
  }));
  generate.mockClear();
  await act(async () => root.unmount()); root = createRoot(container);

  // 3. Selecting 2K while in preview cannot bypass Plus high-res lock when submitting after upgrading to Plus.
  const hiResVideo: Model = {
    id: 'account:demo-hi-res-video',
    provider: 'account',
    modelId: 'demo-hi-res-video',
    label: 'Demo Hi-Res Video',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    generationOptions: {
      delivery: 'provider',
      fields: [{
        key: 'resolution',
        label: 'Resolution',
        kind: 'choice',
        default: '1080p',
        choices: [{ value: '1080p', label: '1080p' }, { value: '2k', label: '2K' }],
      }],
    },
  };
  const lockedDest = mediaEditorDestination('video-camera-control');
  await renderComposer({
    models: [hiResVideo],
    status: {
      routes: { video: hiResVideo.id },
      providers: [{ id: 'account', label: 'OpenDesign', available: true, plan: 'go', mediaEntitlement: 'not-included' }],
    },
  }, { ...lockedDest, model: hiResVideo.id });
  await act(async () => resTrigger().click());
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.om-option-pill')].find(node => node.textContent?.includes('2K'))!.click());
  expect(resTrigger().textContent).toContain('2K');

  await renderComposer({
    models: [hiResVideo],
    status: {
      routes: { video: hiResVideo.id },
      providers: [{ id: 'account', label: 'OpenDesign', available: true, plan: 'plus', mediaEntitlement: 'included' }],
    },
  }, { ...lockedDest, model: hiResVideo.id });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).not.toHaveBeenCalled();
  expect(getMonetizationGateSnapshot()).toMatchObject({ kind: 'resolution', resolutionLabel: '2K' });
  closeMonetizationGate();
});

it('opens the 2K Pro gate and closes Generation settings when a Plus user re-clicks a preselected locked 2K option', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { generationOptions } = await import('../../../shared/generation-options');
  const { closeMonetizationGate, getMonetizationGateSnapshot } = await import('./monetization/monetizationGateBus');
  closeMonetizationGate();

  const gptImage2Base: Model = {
    id: 'account:gpt-image-2',
    provider: 'account',
    modelId: 'gpt-image-2',
    label: 'GPT Image 2',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [
            { aspect_ratio: '16:9', resolution: '2k' },
            { aspect_ratio: '1:1', resolution: '1k' },
            { aspect_ratio: '1:1', resolution: '2k' },
          ],
          default: { aspect_ratio: '16:9', resolution: '2k' },
        },
      },
    },
  };
  const gptImage2: Model = { ...gptImage2Base, generationOptions: generationOptions(gptImage2Base) };
  const plusCatalog = {
    models: [gptImage2],
    status: {
      routes: { image: gptImage2.id },
      providers: [{ id: 'account', label: 'OpenDesign', available: true, plan: 'plus', mediaEntitlement: 'included' as const }],
    },
  };

  await act(async () => root.render(<AssetComposer
    {...props}
    draft={{ modality: 'image', model: gptImage2.id, prompt: 'Porcelain cup', references: [] }}
    studio={{
      catalog: { catalog: plusCatalog, failed: false, retry: vi.fn() },
      chooseModel: vi.fn(),
      remember: vi.fn(),
      destination: mediaEditorDestination('text-to-image'),
    }}
  />));

  await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
  expect(document.querySelector('.om-generation-popover')).not.toBeNull();
  const resTrigger = document.querySelector<HTMLButtonElement>('.om-generation-popover [aria-label="Resolution"]')!;
  await act(async () => resTrigger.click());
  const locked2k = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent === '2K · Pro')!;
  expect(locked2k).toBeTruthy();
  await act(async () => locked2k.click());

  expect(getMonetizationGateSnapshot()).toMatchObject({ kind: 'resolution', resolutionLabel: '2K' });
  expect(document.querySelector('.om-generation-popover')).toBeNull();
  expect(generate).not.toHaveBeenCalled();
  closeMonetizationGate();
});

it('restores video task ratio into structured values so attaching a first frame omits ratio cleanly and removing it restores ratio', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { generationOptions } = await import('../../../shared/generation-options');
  const seedanceBase: Model = {
    id: 'account:doubao-seedance-2-5-260628',
    provider: 'account',
    modelId: 'doubao-seedance-2-5-260628',
    label: 'Seedance 2.5',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    maxInputImages: 1,
    nativeOptions: {
      durations: { values: [5, 8, 10], default: 5 },
      ratios: { values: ['16:9', '9:16', 'adaptive'], default: '16:9' },
      resolutions: { values: ['720p', '1080p'], default: '720p' },
    },
  };
  const seedance: Model = { ...seedanceBase, generationOptions: generationOptions(seedanceBase) };
  const catalog = {
    models: [seedance],
    status: {
      routes: { video: seedance.id },
      providers: [{ id: 'account', label: 'OpenDesign', available: true, plan: 'pro', mediaEntitlement: 'included' as const }],
    },
  };
  const studio = {
    catalog: { catalog, failed: false, retry: vi.fn() },
    chooseModel: vi.fn(),
    remember: vi.fn(),
    destination: mediaEditorDestination('video-camera-control', seedance.id),
  };

  let setDraft!: (next: AssetDraft) => void;
  function Harness() {
    const [draft, update] = useState<AssetDraft>({
      modality: 'video',
      model: seedance.id,
      prompt: 'Track a vintage car down a neon street',
      parameters: { ratio: '9:16', duration: 8 },
      references: [],
    });
    setDraft = update;
    return <AssetComposer {...props} draft={draft} setDraft={update} studio={studio} />;
  }

  await act(async () => root.render(<Harness />));
  // Attaching and removing a first frame preserves the restored structured 9:16 ratio.
  await act(async () => setDraft({
    modality: 'video',
    model: seedance.id,
    prompt: 'Track a vintage car down a neon street',
    parameters: { ratio: '9:16', duration: 8 },
    references: [{ name: 'Still', reference: { assetId: 'img-1', versionId: 'v1' } }],
  }));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-scene-source-file button')!.click());
  generate.mockResolvedValue({ job: { id: 'cam-t2v-job' } });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    model: seedance.id,
    parameters: expect.objectContaining({ duration: 8, ratio: '9:16' }),
  }));

  // Re-attaching a first frame after restoring a text-to-video draft must omit ratio cleanly without throwing.
  generate.mockClear();
  await act(async () => setDraft({
    modality: 'video',
    model: seedance.id,
    prompt: 'Track a vintage car down a neon street',
    parameters: { ratio: '9:16', duration: 8 },
    references: [{ name: 'Still', reference: { assetId: 'img-1', versionId: 'v1' } }],
  }));
  generate.mockResolvedValue({ job: { id: 'cam-i2v-job' } });
  await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
  expect(props.onError).not.toHaveBeenCalled();
  expect(generate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    model: seedance.id,
    parameters: expect.objectContaining({ duration: 8 }),
  }));
  expect(generate.mock.calls[0][0].parameters).not.toHaveProperty('ratio');
});
