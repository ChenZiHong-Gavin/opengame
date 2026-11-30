// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SimpleMarkdown } from './SimpleMarkdown';
import { PreviewLink, PreviewLinkContext } from './PreviewLink';
import { resolveInternalArtifactRoute } from './SuperAgentWorkspace';
import type { DesktopBridgeApi } from '../../../shared/platform-host';
import type { SuperAgentArtifact } from '../../../shared/super-agent';

it('opens local game asset references through the file viewer and preserves web links and other text', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const onOpenFilePath = vi.fn();
  const onOpenWebUrl = vi.fn();
  const formats = ['atlas.json', 'rig.fbx', 'body.obj', 'helmet.gltf', 'run.bvh', 'map.ply', 'mesh.stl', 'sprite.webp', 'theme.ogg', 'intro.webm'];
  const content = ['`assets/hero.glb`', '[Hero](<assets/Hero One.glb>)', 'C:\\game\\hero.glb', '/project/hero.glb', ...formats.map(file => `assets/${file}.`),
    'unknown.blob', '`unrelated.ts`', '`https://example.org/m.glb`', '`//example.org/m.glb`', 'https://example.org/other.glb'].join('\n\n');
  await act(async () => root.render(<SimpleMarkdown content={content} onOpenFilePath={onOpenFilePath} onOpenWebUrl={onOpenWebUrl} />));
  try {
    for (const button of host.querySelectorAll<HTMLButtonElement>('button')) button.click();
    expect(onOpenFilePath.mock.calls.map(([path]) => path)).toEqual(['assets/hero.glb', 'assets/Hero One.glb', 'C:\\game\\hero.glb', '/project/hero.glb', ...formats.map(file => `assets/${file}`)]);
    expect(host.querySelector('a')?.href).toBe('https://example.org/other.glb');
    expect(onOpenWebUrl).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});

it.each(['ctrlKey', 'metaKey'] as const)('keeps %s navigation outside the right pane for web, workspace and pinned links', async modifier => {
  const parent = document.createElement('div');
  const host = document.createElement('div');
  parent.appendChild(host);
  const root = createRoot(host);
  const onPane = vi.fn();
  const openLocalPreviewFile = vi.fn(async () => {});
  const originalBridge = window.__OPENMOTION_DESKTOP__;
  const selected = { id: 'run', kind: 'asset-3d' as const, assetId: 'hero', versionId: 'v2', animation: 'Run', title: 'Hero', createdAt: 1, updatedAt: 1 };
  const click = (link: HTMLAnchorElement, modified: boolean) => {
    let prevented = false;
    parent.addEventListener('click', event => { prevented = event.defaultPrevented; event.preventDefault(); }, { once: true });
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: modified }));
    return prevented;
  };
  try {
    await act(async () => root.render(<PreviewLinkContext.Provider value={{ chatId: 'my-chat', rootKey: 'game:hero' }}>
      <SimpleMarkdown content={'[Asset notes](./notes.txt) [site](https://example.org/play) [Game](/motion-api/games/hero/play/index.html)'} onOpenWebUrl={onPane} onOpenFilePath={onPane} />
      <PreviewLink artifact={selected} onOpen={() => onPane(selected.id)}>{selected.animation}</PreviewLink>
    </PreviewLinkContext.Provider>));
    const [workspace, website, game, pinned] = [...host.querySelectorAll('a')];
    for (const link of [workspace, website, game]) {
      expect(link.className).toBe('om-sa-link');
      expect(link.querySelector('svg')).toBeNull();
    }
    const raw = new URL(workspace.href);
    expect(raw.pathname).toBe('/motion-api/super-agent/file-content');
    expect(Object.fromEntries(raw.searchParams)).toEqual({ path: 'notes.txt', raw: '1', chatId: 'my-chat', rootKey: 'game:hero' });
    expect(pinned.getAttribute('href')).toBe('/motion-api/assets/hero/versions/v2/file');
    for (const bridge of [undefined, {} as DesktopBridgeApi]) {
      window.__OPENMOTION_DESKTOP__ = bridge;
      for (const link of [workspace, website, game, pinned]) {
        expect(link.target).toBe('_blank');
        expect(click(link, true)).toBe(false);
      }
    }
    window.__OPENMOTION_DESKTOP__ = { openLocalPreviewFile } as unknown as DesktopBridgeApi;
    expect(click(website, true)).toBe(false);
    expect(click(game, true)).toBe(false);
    expect(click(workspace, true)).toBe(true);
    expect(click(pinned, true)).toBe(true);
    expect(openLocalPreviewFile.mock.calls).toEqual([
      [{ kind: 'workspace-file', conversationId: 'my-chat', rootKey: 'game:hero', path: 'notes.txt' }],
      [{ kind: 'library-asset', assetId: 'hero', versionId: 'v2' }],
    ]);
    expect(onPane).not.toHaveBeenCalled();
    for (const link of [workspace, website, game, pinned]) expect(click(link, false)).toBe(true);
    expect(onPane.mock.calls).toEqual([['./notes.txt', 'Asset notes'], ['https://example.org/play'], ['/motion-api/games/hero/play/index.html'], ['run']]);
  } finally {
    window.__OPENMOTION_DESKTOP__ = originalBridge;
    await act(async () => root.unmount());
  }
});

it('resolves library asset URLs, /media aliases, same-origin/loopback URLs, and game play asset files instead of falling back to WebBrowser', () => {
  const artifacts: SuperAgentArtifact[] = [
    {
      id: 'game:pond-1',
      kind: 'game-project',
      title: '小鸭捞金',
      projectId: 'pond-1',
      url: '/motion-api/games/pond-1/play/index.html',
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'asset:bgm-1:v1',
      kind: 'asset-audio',
      title: '轻快背景音乐',
      assetId: 'bgm-1',
      versionId: 'v1',
      url: '/motion-api/assets/bgm-1/versions/v1/file',
      createdAt: 2,
      updatedAt: 2,
    },
  ];
  const origin = 'http://localhost:4188';

  expect(resolveInternalArtifactRoute('/motion-api/assets/bgm-1/versions/v1/file', artifacts, origin)).toEqual({
    kind: 'artifact',
    artifactId: 'asset:bgm-1:v1',
  });
  expect(resolveInternalArtifactRoute('/motion-api/assets/bgm-1/versions/v1/media', artifacts, origin)).toEqual({
    kind: 'artifact',
    artifactId: 'asset:bgm-1:v1',
  });
  expect(resolveInternalArtifactRoute('http://localhost:4188/motion-api/assets/bgm-1/versions/v1/media', artifacts, origin)).toEqual({
    kind: 'artifact',
    artifactId: 'asset:bgm-1:v1',
  });
  expect(resolveInternalArtifactRoute('http://127.0.0.1:4188/api/assets/bgm-1/versions/v1/file', artifacts, origin)).toEqual({
    kind: 'artifact',
    artifactId: 'asset:bgm-1:v1',
  });
  expect(resolveInternalArtifactRoute('http://localhost:4188/motion-api/assets/duck-3d/versions/v9/media', artifacts, origin)).toEqual({
    kind: 'library-asset',
    assetId: 'duck-3d',
    versionId: 'v9',
    canonicalUrl: '/motion-api/assets/duck-3d/versions/v9/file',
  });
  expect(resolveInternalArtifactRoute('https://example.com/motion-api/assets/duck-3d/versions/v9/file', artifacts, origin)).toBeNull();
  expect(resolveInternalArtifactRoute('http://localhost:9999/motion-api/assets/duck-3d/versions/v9/file', artifacts, origin)).toBeNull();
  expect(resolveInternalArtifactRoute('/motion-api/games/pond-1/play/assets/duck.glb', artifacts, origin)).toEqual({
    kind: 'workspace-file',
    path: 'assets/duck.glb',
    rootKey: 'game:pond-1',
  });
  expect(resolveInternalArtifactRoute('http://localhost:4188/motion-api/games/pond-1/play/assets/bgm.mp3', artifacts, origin)).toEqual({
    kind: 'workspace-file',
    path: 'assets/bgm.mp3',
    rootKey: 'game:pond-1',
  });
  expect(resolveInternalArtifactRoute('/motion-api/games/pond-1/play/index.html', artifacts, origin)).toEqual({
    kind: 'artifact',
    artifactId: 'game:pond-1',
  });
  expect(resolveInternalArtifactRoute('/motion-api/super-agent/file-content?path=assets%2Fcoin.wav&rootKey=game%3Apond-1&raw=1', artifacts, origin)).toEqual({
    kind: 'workspace-file',
    path: 'assets/coin.wav',
    rootKey: 'game:pond-1',
  });
});

it('resolves local asset-library disk paths (POSIX, file://, Windows, and spaces) into native library assets instead of INVALID_FILE_PATH', async () => {
  const assetId = 'e60723b5-ffff-4cd8-813c-2c79d90359d8';
  const versionId = 'f44d5656-de6d-46ba-bc14-ecd4ff0880c1';
  const sfxId = '4238ea98-d704-4f58-ad8f-5af0c752a938';
  const sfxVer = 'de85c6da-ccda-482a-a13a-902552cf6004';
  const artifacts: SuperAgentArtifact[] = [
    {
      id: `asset:${assetId}:${versionId}`,
      kind: 'asset-3d',
      title: '白天鹅 · 3D 主角',
      assetId,
      url: `/motion-api/assets/${assetId}/versions/${versionId}/file`,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const origin = 'http://localhost:4188';

  // Existing session artifact (even without stored versionId field) resolves directly to the artifact
  expect(resolveInternalArtifactRoute(
    `/data/Library/Application Support/OpenDesign-dev/asset-library/files/${assetId}/${versionId}/media.glb`,
    artifacts,
    origin,
  )).toEqual({
    kind: 'artifact',
    artifactId: `asset:${assetId}:${versionId}`,
  });

  // file:// URL with %20-encoded spaces resolves cleanly
  expect(resolveInternalArtifactRoute(
    `file:///data/Library/Application%20Support/OpenDesign-dev/asset-library/files/${assetId}/${versionId}/media.glb`,
    artifacts,
    origin,
  )).toEqual({
    kind: 'artifact',
    artifactId: `asset:${assetId}:${versionId}`,
  });

  // Unlisted library asset (and Windows backslash path) resolves to canonical library-asset media endpoint
  expect(resolveInternalArtifactRoute(
    `D:\\Data\\AppData\\Roaming\\OpenDesign\\asset-library\\files\\${sfxId}\\${sfxVer}\\media.mp3`,
    artifacts,
    origin,
  )).toEqual({
    kind: 'library-asset',
    assetId: sfxId,
    versionId: sfxVer,
    canonicalUrl: `/motion-api/assets/${sfxId}/versions/${sfxVer}/file`,
  });

  // PreviewLink also upgrades local asset-library disk paths to canonical /motion-api/assets/... hrefs
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(
      <PreviewLinkContext.Provider value={{ chatId: 'chat-1' }}>
        <SimpleMarkdown
          content={`[白天鹅 3D 模型](</data/Library/Application Support/OpenDesign-dev/asset-library/files/${assetId}/${versionId}/media.glb>)`}
          onOpenFilePath={vi.fn()}
        />
      </PreviewLinkContext.Provider>,
    ));
    const link = host.querySelector('a');
    expect(link?.getAttribute('href')).toBe(`/motion-api/assets/${assetId}/versions/${versionId}/file`);
  } finally {
    await act(async () => root.unmount());
  }
});
