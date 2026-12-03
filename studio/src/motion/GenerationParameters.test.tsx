// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { GenerationParameters, durationTicks, emptyParameters, parameterInputImageRatio, requestParameters, shotParameters } from './GenerationParameters';
import { SoundParameters } from './SoundParameters';
import { generationOptions } from '../../../shared/generation-options';
import type { Model } from '../../../shared/gateway';
import { toastErrorMessage } from '../components/ui/toastErrorMessage';
import { languages, translate } from '../i18n/messages';
import { ResizablePane, readPaneWidth } from './ResizablePane';
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text }) }));
it('merges advanced JSON and explicit typed controls, preserving native booleans and numbers', () => {
  expect(requestParameters({ advanced: '{"duration":8,"generate_audio":false,"seed":42}', values: { duration: 5 } })).toEqual({ duration: 5, generate_audio: false, seed: 42 });
  expect(() => requestParameters({ advanced: '[]', values: {} })).toThrow();
  expect(() => requestParameters({ advanced: '{', values: {} })).toThrow();
});

it('uses the FLUX Schnell bounds in the quick output count', async () => {
  const flux: Model = {
    id: 'fal:fal-ai/flux/schnell', provider: 'fal', modelId: 'fal-ai/flux/schnell',
    label: 'FLUX Schnell', modality: 'image', mode: 'text-to-image', source: 'builtin',
  };
  const model = { ...flux, generationOptions: generationOptions(flux) };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <GenerationParameters model={model} draft={emptyParameters} onChange={vi.fn()} />,
    ));
    const trigger = [...container.querySelectorAll('button')].find(button => button.textContent === '×1')!;
    await act(async () => trigger.click());
    const count = document.querySelector<HTMLInputElement>('input[aria-label="Output count"]');
    expect(count?.min).toBe('1');
    expect(count?.max).toBe('4');
    expect(count?.step).toBe('1');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

const firstFrameModel: Model = { id: 'opendesign:wan-2.7', provider: 'opendesign', modelId: 'wan-2.7', label: 'Wan', modality: 'video', mode: 'text-to-video', source: 'live', maxInputImages: 1, defaults: { ratio: '16:9' } };
it('preserves inactive quick values but rejects explicit JSON ratio even if a quick override would hide it', () => {
  const draft = { advanced: '{"seed":7}', values: { ratio: '9:16' } };
  expect(requestParameters(draft, firstFrameModel, true)).toEqual({ seed: 7 });
  expect(draft.values.ratio).toBe('9:16');
  expect(requestParameters(draft, firstFrameModel, false)).toEqual({ seed: 7, ratio: '9:16' });
  expect(() => requestParameters({ advanced: '{"ratio":"16:9"}', values: { ratio: 'adaptive' } }, firstFrameModel, true)).toThrow('First-frame video follows the input image ratio.');
  expect(requestParameters({ advanced: '{"ratio":"adaptive"}', values: { ratio: '9:16' } }, firstFrameModel, true)).toEqual({ ratio: 'adaptive' });
  expect(requestParameters(draft, { ...firstFrameModel, modality: 'image' }, true)).toEqual({ seed: 7, ratio: '9:16' });
  expect(requestParameters(draft, { ...firstFrameModel, provider: 'atlascloud' }, true)).toEqual({ seed: 7, ratio: '9:16' });
});
it('keeps first-frame guidance visible for provider-native inputs and while editing invalid JSON', () => {
  expect(parameterInputImageRatio(firstFrameModel, { advanced: '{"images":[{"role":"first_frame","url":"https://example.test/a.png"}]}', values: {} }, false)).toBe(true);
  expect(parameterInputImageRatio(firstFrameModel, { advanced: '{', values: {} }, true)).toBe(true);
  expect(parameterInputImageRatio(firstFrameModel, { advanced: '{}', values: {} }, false)).toBe(false);
});
it('keeps the first-frame conflict actionable through Toast sanitization and localization', () => {
  const message = 'First-frame video follows the input image ratio. Remove parameters.ratio or set it to "adaptive".';
  expect(toastErrorMessage(message)).toBe(message);
  for (const { locale } of languages) {
    const localized = translate(locale, message);
    expect(localized).toContain('ratio');
    expect(localized).toContain('adaptive');
    if (locale !== 'en') expect(localized).not.toBe(message);
  }
});
it('resizes with keyboard, bounds the pane, remembers width and resets on double click', async () => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const container = document.createElement('div'); document.body.append(container);
  Object.defineProperty(container, 'clientWidth', { value: 1400 });
  const root = createRoot(container);
  const render = () => root.render(<ResizablePane className="test-pane" storageKey="test-width" initial={460} min={340} max={800} edge="left" label="Resize creator"><div>Content</div></ResizablePane>);
  try {
    await act(async () => render());
    const separator = container.querySelector('[role="separator"]')!;
    await act(async () => separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(container.querySelector<HTMLElement>('.test-pane')!.style.width).toBe('476px');
    expect(localStorage.getItem('test-width')).toBe('476');
    await act(async () => separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    expect(container.querySelector<HTMLElement>('.test-pane')!.style.width).toBe('800px');
    await act(async () => separator.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(localStorage.getItem('test-width')).toBe('460');
    localStorage.setItem('test-width', 'Infinity'); expect(readPaneWidth('test-width', 460, 340, 800)).toBe(460);
  } finally { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); }
});

it('builds clean duration ticks and applies shotPreferences to bounded number duration fields', () => {
  expect(durationTicks(4, 30)).toEqual([4, 10, 15, 20, 30]);
  expect(durationTicks(2, 15)).toEqual([2, 5, 10, 15]);
  const base: Model = {
    id: 'account:doubao-seedance-2-5-260628', provider: 'account', modelId: 'doubao-seedance-2-5-260628',
    label: 'doubao-seedance-2-5-260628', modality: 'video', mode: 'text-to-video', source: 'live',
    nativeOptions: {
      durations: { values: [5, 4, ...Array.from({ length: 25 }, (_, i) => i + 6)], default: 5 },
      ratios: { values: ['16:9', '9:16'], default: '16:9' },
    },
  };
  const seedance: Model = { ...base, generationOptions: generationOptions(base) };
  expect(shotParameters(seedance, { aspect: '9:16', duration: 15 })).toEqual({
    values: { ratio: '9:16', duration: 15 },
    advanced: '{}',
  });
  expect(shotParameters(seedance, { aspect: '9:16', duration: 99 })).toEqual({
    values: { ratio: '9:16' },
    advanced: '{}',
  });
});

it('prefixes non-numeric parameter summary choices with their field label while keeping ratios and resolutions compact', async () => {
  const gptImageBase: Model = {
    id: 'opendesign:gpt-image-2.6-flare',
    provider: 'opendesign',
    modelId: 'gpt-image-2.6-flare',
    label: 'GPT Image 2.6 Flare',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: { quality: { values: ['low', 'medium', 'high'], default: 'low' } },
  };
  const gptImage: Model = { ...gptImageBase, generationOptions: generationOptions(gptImageBase) };
  const nanoBase: Model = {
    id: 'opendesign:nano-banana-2',
    provider: 'opendesign',
    modelId: 'nano-banana-2',
    label: 'Nano Banana 2',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    nativeOptions: {
      profiles: {
        generations: {
          profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '16:9', resolution: '2K' }],
          default: { aspect_ratio: '1:1', resolution: '1K' },
        },
      },
    },
  };
  const nano: Model = { ...nanoBase, generationOptions: generationOptions(nanoBase) };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <GenerationParameters model={gptImage} draft={emptyParameters} appearance="boxed" onChange={vi.fn()} />,
    ));
    expect(container.querySelector('.om-generation-summary')?.textContent).toBe('Quality low');
    expect(gptImage.generationOptions?.fields.find(f => f.key === 'quality')?.choices?.map(c => c.value)).toEqual(['low', 'medium', 'high']);

    // Fields with a concrete default omit the dead "Model default" option; fields without a default keep it.
    await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
    const optionsFor = async (fieldLabel: string) => {
      const trigger = document.querySelector<HTMLButtonElement>(`.om-generation-popover [aria-label="${fieldLabel}"]`)!;
      await act(async () => trigger.click());
      const listbox = document.getElementById(trigger.getAttribute('aria-controls')!)!;
      return [...listbox.querySelectorAll('[role="option"]')].map(option => option.textContent);
    };
    expect(await optionsFor('Quality')).toEqual(['low', 'medium', 'high']);
    expect(await optionsFor('Background')).toEqual(['Model default', 'Transparent']);
    await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());

    await act(async () => root.render(
      <GenerationParameters model={gptImage} draft={{ values: { quality: 'high', background: 'transparent' }, advanced: '{}' }} appearance="boxed" onChange={vi.fn()} />,
    ));
    expect(container.querySelector('.om-generation-summary')?.textContent).toBe('Quality high · Background Transparent');

    await act(async () => root.render(
      <GenerationParameters model={nano} draft={{ values: { aspect_ratio: '16:9', resolution: '2K' }, advanced: '{}' }} appearance="boxed" onChange={vi.fn()} />,
    ));
    expect(container.querySelector('.om-generation-summary')?.textContent).toBe('16:9 · 2K');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('renders a required Voice ID input in SoundParameters for compatible custom audio models', async () => {
  const base: Model = {
    id: 'custom-tts:tts-1',
    provider: 'custom-tts',
    modelId: 'tts-1',
    label: 'Custom TTS',
    modality: 'audio',
    mode: 'text-to-speech',
    source: 'custom',
  };
  const model: Model = { ...base, generationOptions: generationOptions(base) };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <SoundParameters model={model} draft={emptyParameters} onChange={vi.fn()} />,
    ));
    const input = container.querySelector<HTMLInputElement>('input[aria-label="Voice ID"]');
    expect(input).not.toBeNull();
    expect(input?.placeholder).toBe('Enter voice ID');
    expect(container.textContent).toContain('Voice ID *');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

const gptImage2ProfiledModel: Model = (() => {
  const base: Model = {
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
  return { ...base, generationOptions: generationOptions(base) };
})();

const seedanceQuickPickerModel: Model = (() => {
  const base: Model = {
    id: 'account:doubao-seedance-2-5-260628',
    provider: 'account',
    modelId: 'doubao-seedance-2-5-260628',
    label: 'Seedance 2.5',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    maxInputImages: 1,
    nativeOptions: {
      resolutions: { values: ['720p', '1080p', '2k'], default: '720p' },
      ratios: { values: ['16:9', '9:16'], default: '16:9' },
      durations: { values: [4, 5, 6], default: 5 },
      generateAudio: { default: true },
    },
  };
  return { ...base, generationOptions: generationOptions(base) };
})();

it('re-triggers locked resolution from an already-selected Select option and cleanly dismisses both Select and settings popover', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onChange = vi.fn();
  const onLocked = vi.fn();
  try {
    await act(async () => root.render(
      <GenerationParameters
        model={gptImage2ProfiledModel}
        draft={emptyParameters}
        appearance="boxed"
        isLockedResolution={value => value === '2k'}
        onLockedResolutionClick={onLocked}
        onChange={onChange}
      />,
    ));
    expect(container.querySelector('.om-generation-summary')?.textContent).toBe('16:9 · 2K');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-generation-summary')!.click());
    expect(document.querySelector('.om-generation-popover')).not.toBeNull();
    const resTrigger = document.querySelector<HTMLButtonElement>('.om-generation-popover [aria-label="Resolution"]')!;
    await act(async () => resTrigger.click());
    const lockedOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(el => el.textContent === '2K · Pro')!;
    expect(lockedOption).toBeTruthy();
    await act(async () => lockedOption.click());

    expect(onLocked).toHaveBeenCalledExactlyOnceWith('2k', '2K');
    expect(onChange).not.toHaveBeenCalled();
    expect(document.querySelector('.om-generation-popover')).toBeNull();
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.body.style.overflow).not.toBe('hidden');
    expect(document.documentElement.style.overflow).not.toBe('hidden');
    expect(container.hasAttribute('inert')).toBe(false);
    expect(container.getAttribute('aria-hidden')).not.toBe('true');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('auto-closes video resolution/ratio quick pickers, supports direct switching, and keeps Reset and Duration open', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onChange = vi.fn();
  const onLocked = vi.fn();
  try {
    await act(async () => root.render(
      <GenerationParameters
        model={seedanceQuickPickerModel}
        draft={{ values: { ratio: '9:16' }, advanced: '{}' }}
        isLockedResolution={value => value === '2k'}
        onLockedResolutionClick={onLocked}
        onChange={onChange}
      />,
    ));
    const ratioTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Aspect ratio"]')!;
    const videoResTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Resolution"]')!;
    const durationTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Duration"]')!;

    // Reset inside a quick picker clears the override without closing the popover.
    await act(async () => ratioTrigger.click());
    expect(document.querySelector('.om-ratio-popover')).not.toBeNull();
    const resetRatio = [...document.querySelectorAll<HTMLButtonElement>('.om-ratio-popover button')].find(el => el.textContent === 'Reset')!;
    await act(async () => resetRatio.click());
    expect(onChange).toHaveBeenLastCalledWith({ values: {}, advanced: '{}' });
    expect(document.querySelector('.om-ratio-popover')).not.toBeNull();

    // Switching directly from ratio popover to resolution popover leaves only the resolution popover mounted.
    await act(async () => videoResTrigger.click());
    expect(document.querySelector('.om-ratio-popover')).toBeNull();
    expect(document.querySelector('.om-choice-popover')).not.toBeNull();

    // Picking an unlocked resolution commits and auto-closes.
    const pill1080 = [...document.querySelectorAll<HTMLButtonElement>('.om-choice-popover .om-option-pill')].find(el => el.textContent?.trim() === '1080p')!;
    await act(async () => pill1080.click());
    expect(onChange).toHaveBeenLastCalledWith({ values: { ratio: '9:16', resolution: '1080p' }, advanced: '{}' });
    expect(document.querySelector('.om-choice-popover')).toBeNull();

    // Picking a locked resolution triggers the gate and closes the quick picker.
    await act(async () => videoResTrigger.click());
    const pill2k = [...document.querySelectorAll<HTMLButtonElement>('.om-choice-popover .om-option-pill')].find(el => el.textContent?.includes('2K'))!;
    await act(async () => pill2k.click());
    expect(onLocked).toHaveBeenCalledExactlyOnceWith('2k', '2K');
    expect(document.querySelector('.om-choice-popover')).toBeNull();

    // Picking an aspect ratio tile commits and auto-closes.
    await act(async () => ratioTrigger.click());
    const landscapeTile = [...document.querySelectorAll<HTMLButtonElement>('.om-ratio-popover .om-option-tile')].find(el => el.textContent?.includes('16:9'))!;
    await act(async () => landscapeTile.click());
    expect(onChange).toHaveBeenLastCalledWith({ values: { ratio: '16:9' }, advanced: '{}' });
    expect(document.querySelector('.om-ratio-popover')).toBeNull();

    // DurationControl commit keeps its quick picker open for iterative adjustment.
    await act(async () => durationTrigger.click());
    expect(document.querySelector('.om-duration-popover')).not.toBeNull();
    const dur6 = [...document.querySelectorAll<HTMLButtonElement>('.om-duration-popover .om-option-pill')].find(el => el.textContent?.trim() === '6s')!;
    await act(async () => dur6.click());
    expect(onChange).toHaveBeenLastCalledWith({ values: { ratio: '9:16', duration: 6 }, advanced: '{}' });
    expect(document.querySelector('.om-duration-popover')).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('clears stale popover state when a quick picker field disappears and later returns', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onChange = vi.fn();
  try {
    await act(async () => root.render(
      <GenerationParameters model={seedanceQuickPickerModel} draft={emptyParameters} onChange={onChange} />,
    ));
    const ratioTrigger = container.querySelector<HTMLButtonElement>('button[aria-label="Aspect ratio"]')!;
    await act(async () => ratioTrigger.click());
    expect(document.querySelector('.om-ratio-popover')).not.toBeNull();
    await act(async () => root.render(
      <GenerationParameters model={seedanceQuickPickerModel} draft={emptyParameters} hasInputImage onChange={onChange} />,
    ));
    expect(document.querySelector('.om-ratio-popover')).toBeNull();
    await act(async () => root.render(
      <GenerationParameters model={seedanceQuickPickerModel} draft={emptyParameters} hasInputImage={false} onChange={onChange} />,
    ));
    expect(document.querySelector('.om-ratio-popover')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
