// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18n';
import { GameAssets3D, type GameAsset } from './GameAssets3D';

vi.mock('../reporting', () => ({ send: vi.fn(), slugField: (key: string, value?: string) => (value ? { [key]: value } : {}) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asset = (category: string, name: string): GameAsset => ({
  id: `opengame-kits:${category}/${name}`, title: `${category} ${name}`, category,
  thumbnailUrl: `/motion-api/model-catalog/kit-preview/${category}/${name}.png`,
});
const assets = [asset('environment', 'castle_gate'), asset('vehicles', 'city_bus'), asset('vehicles', 'cargo_van'), asset('weapons', 'blaster')];

let container: HTMLDivElement | null = null;
afterEach(() => { container?.remove(); container = null; });

async function mount(load: () => Promise<GameAsset[]>, onUse = vi.fn()) {
  container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => { root.render(<I18nProvider><GameAssets3D load={load} onUse={onUse} /></I18nProvider>); });
  await act(async () => { await Promise.resolve(); });
  return { el: container, onUse };
}
const titles = (el: HTMLElement) => [...el.querySelectorAll('.om-game-asset strong')].map(node => node.textContent);
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find(node => node.textContent === text)!;

describe('GameAssets3D', () => {
  it('lists every prop and filters by category', async () => {
    const { el } = await mount(async () => assets);
    expect(titles(el)).toHaveLength(4);
    await act(async () => { button(el, 'Vehicles').click(); });
    expect(titles(el)).toEqual(['vehicles city_bus', 'vehicles cargo_van']);
  });

  it('hands back a brief that names the prop', async () => {
    const { el, onUse } = await mount(async () => assets);
    await act(async () => { (el.querySelector('.om-game-asset') as HTMLButtonElement).click(); });
    expect(onUse).toHaveBeenCalledWith(expect.stringContaining('opengame-kits:environment/castle_gate'), assets[0]);
  });

  it('offers a retry when the catalog fails', async () => {
    let calls = 0;
    const { el } = await mount(async () => { calls += 1; if (calls === 1) throw new Error('offline'); return assets; });
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    await act(async () => { button(el, 'Retry').click(); });
    await act(async () => { await Promise.resolve(); });
    expect(titles(el)).toHaveLength(4);
  });
});
