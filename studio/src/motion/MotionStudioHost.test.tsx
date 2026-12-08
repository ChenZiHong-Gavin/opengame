// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { MotionEditorFrame, MotionStudioHost } from './MotionStudioHost';
import { preloadAllWorkspacePages } from '../router/lazyPages';
import { translate } from '../i18n/I18n';
import englishReadme from '../../../README.md?raw';
import chineseReadme from '../../../README.zh-CN.md?raw';
import discordLogo from './community-discord.svg';
import { OPENGAME_GITHUB_REPOSITORY } from './githubRepository';
import { StudioHeader } from '../components/StudioHeader';
import { useMotionHistoryOperation } from './MotionHistoryState';
import { trackMotion } from './tracking';
import { AssetImportMenu } from './AssetLibraryImport';
import { readFileSync } from 'node:fs';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
vi.mock('./assetClient', () => ({ assetRequest: vi.fn(async () => ({ assets: [], total: 0, nextOffset: null })) }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('./AccountSettings', () => ({ useAccountSummary: () => ({ account: null }) }));
vi.mock('./ExploreStudios', async () => {
  const { useWorkspaceChrome } = await import('./WorkspaceChromeContext');
  return { ExploreStudios: () => {
    const { openLibrary } = useWorkspaceChrome();
    return <button onClick={event => openLibrary(event.currentTarget)}>Browse templates</button>;
  } };
});
vi.mock('./SettingsCenter', () => ({
  SettingsCenter: ({ onBack }: { onBack: () => void }) => <section data-testid="settings-center"><button type="button" onClick={onBack}>返回</button></section>,
}));

beforeAll(() => Promise.all([preloadAllWorkspacePages(), import('./HomeTopNav')]));

const state = vi.hoisted(() => ({
  connectionError: '',
  workspaceBusy: false,
  renderQueue: { isRendering: false, ffmpegMissing: false },
  writeBlockedReason: null as string | null,
  open: vi.fn(), export: vi.fn(), setTab: vi.fn(), setCollapsed: vi.fn(),
  undo: vi.fn(), redo: vi.fn(), create: vi.fn(), home: vi.fn(), rename: vi.fn(),
  showToast: vi.fn(), status: { projectId: 'demo', historyRestoreError: null as { requestId: string; message: string } | null },
}));
vi.mock('./githubRepository', async importOriginal => ({ ...await importOriginal<typeof import('./githubRepository')>(), readRepositoryStars: vi.fn(async () => 9796) }));
vi.mock('../contexts/StudioContext', () => ({ useStudioShellContext: () => ({
  projectId: 'demo', renderQueue: state.renderQueue, writeBlockedReason: state.writeBlockedReason, waitForPendingDomEditSaves: async () => {},
  showToast: state.showToast,
}), useStudioShellContextOptional: () => ({
  editHistory: { canUndo: true, canRedo: true }, handleUndo: state.undo, handleRedo: state.redo,
}) }));
vi.mock('../contexts/PanelLayoutContext', () => ({ usePanelLayoutContext: () => ({
  rightCollapsed: false, setRightCollapsed: state.setCollapsed, setRightPanelTab: state.setTab,
}) }));
vi.mock('../components/renders/RenderQueuePanel', () => ({ RenderQueuePanel: () => <div>Export settings and jobs</div> }));
vi.mock('../components/dock/Dock', () => ({ Dock: { WindowMenu: () => <button>Window</button>, Panel: () => null } }));
vi.mock('./diagnostics', () => ({ recordBrowserDiagnostic: vi.fn(), browserDiagnostics: () => [], nextDiagnosticRequest: () => 'fixture-request', diagnosticsActive: () => false }));
vi.mock('../utils/studioTelemetry', () => ({ trackStudioEvent: vi.fn() }));
vi.mock('./MotionHistoryPanel', () => ({ MotionHistoryPanel: () => <div>History versions</div> }));
vi.mock('./useWorkspace', () => ({ useWorkspace: () => ({
  status: state.status, projects: [{ id: 'demo', title: 'Demo' }, { id: 'second', title: 'Second' }],
  busy: state.workspaceBusy, connectionError: state.connectionError, error: state.connectionError, errorSource: 'connection', clearError: vi.fn(), open: state.open, openSession: state.open, startSession: state.create, create: state.create, home: state.home, rename: state.rename,
}) }));
vi.mock('./ConnectionDialog', () => ({ ConnectionDialog: ({ open, section, busy, onOpen }: { open: boolean; section: string; busy: boolean; onOpen: (id: string) => void }) =>
  open ? <div role="dialog" aria-label="MCP connections" data-section={section}>
    <button disabled={busy} onClick={() => onOpen('product-promo')}>Open Product Promo</button>
  </div> : null }));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
let layoutStyle: HTMLStyleElement | undefined;
const originalWidth = window.innerWidth;
beforeEach(() => {
  history.replaceState(null, '', '/?project=demo');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 700 });
  window.happyDOM.settings.enableIframePageLoading = false;
  vi.clearAllMocks();
  localStorage.clear();
  // These shell assertions use Chinese labels independently of the browser's preferred language.
  localStorage.setItem('motion.studio.locale', 'zh-CN');
  state.connectionError = '';
  state.workspaceBusy = false;
  state.renderQueue.isRendering = false;
  state.writeBlockedReason = null;
  state.status = { projectId: 'demo', historyRestoreError: null };
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); layoutStyle?.remove(); layoutStyle = undefined; Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth }); history.replaceState(null, '', '/'); });
function HistoryOperationState({ busy }: { busy: boolean }) {
  const { setBusy } = useMotionHistoryOperation();
  React.useEffect(() => setBusy(busy), [busy, setBusy]);
  return null;
}
function render(historyBusy = false, children?: React.ReactNode) {
  act(() => root.render(<MotionStudioHost><HistoryOperationState busy={historyBusy} /><MotionEditorFrame><StudioHeader captureFrameHref="/frame.png" captureFrameFilename="frame.png"
    handleCaptureFrameClick={vi.fn()} refreshCaptureFrameTime={vi.fn()} inspectorButtonActive={false}
    inspectorPanelActive={false} onExport={state.export} />{children}</MotionEditorFrame></MotionStudioHost>));
}
async function waitForMount(query: () => unknown, message: string, attempts = 150) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (query()) return;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
  throw new Error(`Missing mounted element: ${message}`);
}
function openSidebar() {
  act(() => container.querySelector<HTMLButtonElement>('.motion-project-navigation-trigger button')!.click());
}
const button = (text: string) => [...container.querySelectorAll('button')].find(el => el.textContent === text)!;

it('shows a restore failure once in its own project through the shared toast', () => {
  const message = 'VERSION_NOT_RESTORABLE: Historical files are missing, unreadable or corrupt: assets/music.wav';
  state.status = { projectId: 'second', historyRestoreError: { requestId: 'failed-restore', message } };
  render();
  expect(state.showToast).not.toHaveBeenCalled();
  state.status = { ...state.status, projectId: 'demo' };
  render(); render();
  expect(state.showToast).toHaveBeenCalledExactlyOnceWith(message, 'error');
  state.status = { projectId: 'demo', historyRestoreError: { requestId: 'new-attempt', message } };
  render();
  expect(state.showToast).toHaveBeenCalledTimes(2);
  state.status = { projectId: 'demo', historyRestoreError: { requestId: 'failed-restore', message } };
  render();
  expect(state.showToast).toHaveBeenCalledTimes(2);
});

it('keeps project switching, templates, history actions and native export in the MVP', async () => {
  render();
  const header = container.querySelector('.motion-studio-header')!;
  expect(header.querySelector('.motion-workspace-menu')).toBeNull();
  expect(header.querySelector<HTMLInputElement>('[aria-label="项目名称"]')?.value).toBe('Demo');
  expect(container.querySelectorAll('[aria-label="项目名称"]')).toHaveLength(1);
  expect(container.querySelector('.om-app-project-title > svg')).toBeNull();
  expect(container.querySelector('.om-app-collapsed-bar [aria-label="项目名称"]')).toBeNull();
  openSidebar();
  const project = [...document.querySelectorAll<HTMLButtonElement>('.motion-session')].find(button => button.textContent === "Second")!;
  expect(header.contains(project)).toBe(false);
  expect(document.querySelector('.motion-session[aria-current="page"]')?.textContent).toContain('Demo');
  expect(header.contains(button('导出'))).toBe(true);
  expect(header.querySelector('[aria-label="模板库"]')).toBeNull();
  expect(container.querySelector('.om-app-rail [aria-label="模板库"]')).toBeNull();
  expect(header.querySelector('.motion-header-project input')).not.toBeNull();
  expect(header.querySelector('.motion-header-leading [role="status"]')?.textContent).toBe('自动保存已开启');
  expect(container.querySelector('.motion-workspace-topbar')).toBeNull();
  for (const text of ['预览', '布局', '历史', '连接 Agent', '新建会话', '首页']) expect(button(text)).toBeUndefined();
  expect(container.querySelector('.motion-save-state')).toBeNull();
  expect(container.querySelector('a[download]')).toBeNull();
  expect(container.querySelector('.om-app-collapsed-bar')).not.toBeNull();
  expect(document.querySelector('.motion-sidebar-utilities [aria-label="模型供应商"]')).not.toBeNull();
  expect(document.querySelector('.motion-sidebar-utilities [aria-label="设置"]')).not.toBeNull();
  expect(container.querySelector('.om-app-rail [aria-label="编辑器"]')).toBeNull();
  expect(container.querySelector('.om-app-rail [aria-label="展开或收起项目列表"]')).toBeNull();
  expect(header.querySelector('[aria-label="语言"]')).toBeNull();
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="撤销"]')!.click());
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="重做"]')!.click());
  expect(state.undo).toHaveBeenCalledOnce();
  expect(state.redo).toHaveBeenCalledOnce();
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="版本历史"]')!.click());
  expect(document.querySelector('[data-testid="history-popover"]')?.textContent).toContain('History versions');
  act(() => document.querySelector<HTMLButtonElement>('[data-testid="history-popover"] [aria-label="关闭"]')!.click());
  act(() => button('导出').click());
  expect(state.setTab).not.toHaveBeenCalled();
  expect(state.setCollapsed).not.toHaveBeenCalled();
  expect(state.export).not.toHaveBeenCalled();
  expect(document.querySelector('[data-testid="export-dialog"]')?.textContent).toContain('Export settings and jobs');
  act(() => document.querySelector<HTMLButtonElement>('[data-testid="export-dialog"] [aria-label="关闭"]')!.click());
  act(() => project.click());
  expect(state.open).toHaveBeenCalledWith('projects', 'second');
  expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({ page_name: 'studio', area: 'workspace', element: 'open_project' }));
  await act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="${translate('zh-CN', 'Open sidebar')}"]`)!.click());
  expect(document.querySelector('.om-app-brand [role=img]')?.getAttribute('aria-label')).toBe('OpenDesign');
  expect(document.querySelector('.om-app-brand .motion-brand-lockup--responsive')).not.toBeNull();
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>('.om-app-sidebar button')].find(el => el.textContent?.trim() === translate('zh-CN', 'Explore'))!.click());
  await act(async () => button('Browse templates').click());
  expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  expect(container.querySelector('[role="dialog"]')!.getAttribute('data-section')).toBe('templates');
  act(() => button('Open Product Promo').click());
  expect(state.create).toHaveBeenCalledWith(undefined, 'product-promo');
});

it('keeps the project title visible without a generic status while the workspace is busy', () => {
  state.workspaceBusy = true;
  render();
  const input = container.querySelector<HTMLInputElement>('.motion-project-name-input')!;
  expect(input.value).toBe('Demo');
  expect(input.disabled).toBe(true);
  expect(container.querySelector('.motion-save-state')).toBeNull();
});

it('prevents project replacement during a native render', () => {
  state.renderQueue.isRendering = true;
  render();
  openSidebar();
  expect(document.querySelector<HTMLButtonElement>('.motion-session')!.disabled).toBe(true);
  expect(document.querySelector<HTMLButtonElement>('[aria-label="新建项目"]')!.disabled).toBe(true);
  expect(container.querySelector<HTMLButtonElement>('[data-testid="header-export"]')!.disabled).toBe(false);
  act(() => container.querySelector<HTMLButtonElement>('[data-testid="header-export"]')!.click());
  expect(document.querySelector('[data-testid="export-dialog"]')?.textContent).toContain('Export settings and jobs');
  expect(state.export).not.toHaveBeenCalled();
  expect(container.textContent).toContain('正在渲染…');
});

it('prevents switching projects or issuing competing header undo while a version operation is running', () => {
  render(true);
  openSidebar();
  expect(document.querySelector<HTMLButtonElement>('.motion-session')!.disabled).toBe(true);
  expect(document.querySelector<HTMLButtonElement>('[aria-label="新建项目"]')!.disabled).toBe(true);
  expect(container.querySelector<HTMLButtonElement>('[aria-label="撤销"]')!.disabled).toBe(true);
  expect(container.querySelector<HTMLButtonElement>('[aria-label="重做"]')!.disabled).toBe(true);
  expect(container.textContent).toContain('正在处理版本…');
});

it('searches projects in an overlay and closes it without removing the header brand', () => {
  render();
  expect(document.querySelector('.motion-sidebar-drawer')).toBeNull();
  expect(container.querySelector('.om-app-collapsed-bar')).not.toBeNull();
  expect(container.querySelector('.om-app-collapsed-bar input')).toBeNull();
  expect(container.querySelector<HTMLInputElement>('.motion-studio-header input')?.value).toBe('Demo');
  openSidebar();
  const drawer = document.querySelector('.motion-sidebar-drawer')!;
  expect(container.contains(drawer)).toBe(false);
  const search = drawer.querySelector<HTMLInputElement>('[aria-label="搜索项目"]')!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Second'); search.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(drawer.querySelectorAll('.motion-session')).toHaveLength(1);
  expect(drawer.querySelector('.motion-session')?.textContent).toContain('Second');
  expect(drawer.querySelector('.motion-byok-entry')).toBeNull();
  act(() => drawer.querySelector<HTMLButtonElement>('[aria-label="关闭项目列表"]')!.click());
  expect(drawer.hasAttribute('data-closed')).toBe(true);
  expect(container.querySelector('.om-app-collapsed-bar')).not.toBeNull();
});

it('shows the workspace without a separate rail on direct editor links', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  history.replaceState(null, '', '/?embed=1#project/demo');
  localStorage.setItem('motion.workspace.navigation.v1', 'collapsed');
  render();
  await waitForMount(() => container.querySelector('.om-home-topnav button[aria-label="账户菜单"]'), 'home top bar account menu');
  expect(container.querySelector('.om-app-sidebar-toggle')).toBeNull();
  expect(container.querySelector('.om-app-rail')).toBeNull();
  expect(container.querySelector('.om-project-navigation')?.hasAttribute('inert')).toBe(true);
  expect(container.querySelector('.om-home-topnav button[aria-label="账户菜单"]')).not.toBeNull();
});

it.each([false, true])('restores the workspace from the Super Agent editor toolbar (automatic open: %s)', automaticallyOpened => {
  const parent = vi.spyOn(window, 'parent', 'get').mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  try {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    const projectList = automaticallyOpened ? '&projectList=collapsed' : '';
    history.replaceState(null, '', `/?embed=1&hostChrome=1&superAgent=1&saBridge=fixture${projectList}#project/demo`);
    render();

    const sidebar = container.querySelector<HTMLElement>('#om-project-navigation')!;
    const toolbarToggle = container.querySelector<HTMLElement>('.motion-project-navigation-trigger')!;
    const close = sidebar.querySelector<HTMLButtonElement>('[aria-label="关闭项目列表"]')!;
    expect(sidebar.hasAttribute('inert')).toBe(true);
    expect(toolbarToggle.hidden).toBe(false);
    const reopen = toolbarToggle.querySelector<HTMLButtonElement>('[aria-label="打开项目列表"]')!;
    expect(reopen.getAttribute('aria-controls')).toBe(sidebar.id);
    expect(reopen.getAttribute('aria-expanded')).toBe('false');

    act(() => reopen.click());
    expect(sidebar.hasAttribute('inert')).toBe(false);
    expect(toolbarToggle.hidden).toBe(true);

    act(() => close.click());
    expect(sidebar.hasAttribute('inert')).toBe(true);
    expect(toolbarToggle.hidden).toBe(false);
  } finally {
    parent.mockRestore();
  }
});

it('preserves the host-owned toolbar in other embedded editors', () => {
  const parent = vi.spyOn(window, 'parent', 'get').mockReturnValue({ postMessage: vi.fn() } as unknown as Window);
  try {
    history.replaceState(null, '', '/?embed=1&hostChrome=1#project/demo');
    render();
    expect(container.querySelector('[data-host-chrome="true"]')).not.toBeNull();
    expect(container.querySelector('.motion-project-navigation-trigger')).toBeNull();
  } finally {
    parent.mockRestore();
  }
});

it.each([true, false])('preserves the desktop sidebar when opening and dismissing asset import (expanded=%s)', async expanded => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  layoutStyle = document.createElement('style');
  layoutStyle.textContent = [
    '../../../packages/design-system/studio/application.css', './application.css',
  ].map(path => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n');
  document.head.append(layoutStyle);
  render(false, <AssetImportMenu projectId="demo" importing={false} onUpload={vi.fn()} onImported={vi.fn()} />);
  if (expanded) openSidebar();
  const sidebar = container.querySelector('.om-project-navigation')!;
  const editor = container.querySelector('.motion-studio-header');
  const assertLayout = () => {
    expect(container.querySelector('.om-project-navigation')).toBe(sidebar);
    expect(getComputedStyle(sidebar).flexBasis).toBe(expanded ? '200px' : '0px');
    expect(getComputedStyle(sidebar).visibility).not.toBe(expanded ? 'hidden' : 'visible');
    expect(sidebar.hasAttribute('inert')).toBe(!expanded);
    expect(container.querySelector('.motion-studio-header')).toBe(editor);
  };
  assertLayout();
  for (const dismissal of ['close', 'escape']) {
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="导入媒体"]')!.click());
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.includes('从资产库导入'))!.click());
    const dialog = document.querySelector<HTMLElement>('.om-settings-dialog')!;
    expect(dialog.textContent).toContain('从资产库导入');
    assertLayout();
    await act(async () => {
      if (dismissal === 'close') dialog.querySelector<HTMLButtonElement>('[aria-label="关闭"]')!.click();
      else dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('.om-settings-dialog')).toBeNull();
    expect(sidebar.getAttribute('aria-hidden') === 'true').toBe(!expanded);
    assertLayout();
  }
});

it.each([[1440, '探索'], [800, '探索'], [1440, '返回'], [800, '返回']] as const)('leaves settings without replacing the current editor at %ipx via %s', async (width, label) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  render();
  const editorUrl = location.href;
  const editor = container.querySelector('.motion-studio-header');
  if (!document.querySelector('.motion-sidebar-utilities')) openSidebar();
  await act(async () => document.querySelector<HTMLButtonElement>('.motion-sidebar-utilities [aria-label="设置"]')!.click());
  expect(container.querySelector('[data-testid="settings-center"]')).not.toBeNull();
  expect(container.querySelector('.om-app-rail')).toBeNull();
  if (label !== '返回' && width >= 1024) {
    await waitForMount(() => container.querySelector('.om-home-topnav'), 'home top bar');
  }
  await act(async () => {
    if (label === '返回') {
      button(label).click();
      await new Promise(resolve => setTimeout(resolve, 0));
    } else {
      [...container.querySelectorAll<HTMLButtonElement>('.om-home-topnav button, .om-app-sidebar button')].find(el => el.textContent?.trim() === label)!.click();
    }
  });
  expect(container.querySelector('[data-testid="settings-center"]')).toBeNull();
  expect(container.querySelector('.motion-studio-header')).toBe(editor);
  if (label === '返回') {
    expect(location.href).toBe(editorUrl);
    expect(container.querySelector('.motion-workspace-content:not([hidden])')).not.toBeNull();
  } else {
    expect(container.querySelector('.om-explore-host:not([hidden])')).not.toBeNull();
    expect(container.querySelector('.om-project-navigation, .om-app-rail')).toBeNull();
  }
  expect(document.querySelector('.motion-sidebar-drawer:not([data-closed])')).toBeNull();
  expect(state.open).not.toHaveBeenCalled();
  expect(state.home).not.toHaveBeenCalled();
});

async function hoverProjects(pointerType = 'mouse') {
  const home = container.querySelector<HTMLButtonElement>('.motion-project-navigation-trigger button')!;
  act(() => {
    home.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType }));
    home.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    home.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 220)); });
  return home;
}

it.each(['pinned', 'drawer', 'hover'] as const)('keeps the %s project list open when clicking the current project', async surface => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: surface === 'drawer' ? 700 : 1440 });
  await act(async () => render());
  const editor = container.querySelector('.motion-studio-header');
  if (surface !== 'hover') openSidebar();
  if (surface === 'hover') await hoverProjects();
  const selector = surface === 'pinned' ? '.om-project-navigation' : surface === 'drawer' ? '.motion-sidebar-drawer' : '.om-project-flyout';
  const sidebar = document.querySelector<HTMLElement>(selector)!;
  act(() => sidebar.querySelector<HTMLButtonElement>('.motion-session[aria-current="page"]')!.click());
  expect(sidebar.hasAttribute('inert')).toBe(false);
  expect(sidebar.hasAttribute('data-closed')).toBe(false);
  expect(sidebar.hasAttribute('data-ending-style')).toBe(false);
  expect(state.open).not.toHaveBeenCalled();
  expect(container.querySelector('.motion-studio-header')).toBe(editor);
  act(() => [...sidebar.querySelectorAll<HTMLButtonElement>('.motion-session')].find(button => button.textContent === "Second")!.click());
  expect(state.open).toHaveBeenCalledExactlyOnceWith('projects', 'second');
});

it('toggles Projects and previews the searchable project list without expanding navigation or replacing the editor', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  render();
  const editor = container.querySelector('.motion-studio-header');
  const sidebar = container.querySelector('.om-project-navigation')!;
  const home = container.querySelector<HTMLButtonElement>('.motion-project-navigation-trigger button')!;
  expect(sidebar.hasAttribute('inert')).toBe(true);
  expect(home.getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('.om-project-flyout')).toBeNull();
  await hoverProjects();
  const preview = document.querySelector('.om-project-flyout')!;
  expect(preview).not.toBeNull();
  expect(sidebar.getAttribute('aria-hidden')).toBe('true');
  expect(container.querySelector('.motion-studio-header')).toBe(editor);
  expect(preview.contains(document.activeElement)).toBe(false);
  const search = preview.querySelector<HTMLInputElement>('[aria-label="搜索项目"]')!;
  act(() => {
    search.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Second');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(preview.querySelectorAll('.motion-session')).toHaveLength(1);
  act(() => home.click());
  expect(document.querySelector('.om-project-flyout:not([data-ending-style])')).toBeNull();
  expect(sidebar.hasAttribute('inert')).toBe(false);
  expect(sidebar.querySelector<HTMLInputElement>('[aria-label="搜索项目"]')?.value).toBe('Second');
  expect(container.querySelector('.motion-studio-header')).toBe(editor);
  act(() => home.click());
  expect(sidebar.hasAttribute('inert')).toBe(true);
  expect(state.open).not.toHaveBeenCalled();
});

it('dismisses the hover preview with Escape and preserves project switching guards', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  state.workspaceBusy = true;
  render();
  await hoverProjects();
  const preview = document.querySelector('.om-project-flyout')!;
  expect(preview.querySelector<HTMLButtonElement>('.motion-session')!.disabled).toBe(true);
  expect(preview.querySelector<HTMLButtonElement>('[aria-label="新建项目"]')!.disabled).toBe(true);
  act(() => preview.querySelector<HTMLInputElement>('input')!.focus());
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(document.querySelector('.om-project-flyout:not([data-ending-style])')).toBeNull();
  expect(container.querySelector('.om-project-navigation')?.hasAttribute('inert')).toBe(true);
});

it.each(['panel', 'search'])('dismisses pointer departure unless the %s focus is an interactive control', async focus => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  render();
  await hoverProjects();
  const preview = document.querySelector<HTMLElement>('.om-project-flyout')!;
  const focused = focus === 'search' ? preview.querySelector<HTMLElement>('input')! : preview;
  act(() => {
    preview.parentElement!.dispatchEvent(new MouseEvent('mouseenter'));
    focused.focus();
    preview.parentElement!.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: document.body }));
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 200)); });
  expect(document.querySelector('.om-project-flyout:not([data-ending-style])') !== null).toBe(focus === 'search');
  if (focus === 'search') {
    act(() => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      document.body.click();
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('.om-project-flyout:not([data-ending-style])')).toBeNull();
  }
});

it('does not preview projects for touch pointers, mobile drawers or settings', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  render();
  openSidebar();
  await hoverProjects('touch');
  expect(document.querySelector('.om-project-flyout')).toBeNull();
  if (!document.querySelector('.motion-sidebar-utilities')) openSidebar();
  await act(async () => document.querySelector<HTMLButtonElement>('.motion-sidebar-utilities [aria-label="设置"]')!.click());
  expect(container.querySelector('.om-app-rail')).toBeNull();
  expect(document.querySelector('.om-project-flyout')).toBeNull();
});

it('keeps Projects click-operated on narrow layouts', async () => {
  render();
  await hoverProjects();
  expect(document.querySelector('.om-project-flyout')).toBeNull();
  expect(document.querySelector('.motion-sidebar-drawer')).toBeNull();
  openSidebar();
  expect(document.querySelector('.motion-sidebar-drawer:not([data-closed])')).not.toBeNull();
});

it('saves empty project names as Untitled while Escape cancels edits', async () => {
  state.rename.mockResolvedValue(true);
  render();
  const edit = () => {
    const input = container.querySelector<HTMLInputElement>('[aria-label="项目名称"]')!;
    act(() => input.focus());
    return input;
  };
  const change = (input: HTMLInputElement, value: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  let input = edit();
  expect(container.querySelector('[aria-label="保存项目名称"]')).toBeNull();
  change(input, ' Updated project ');
  await act(async () => input.blur());
  expect(state.rename).toHaveBeenCalledExactlyOnceWith('demo', 'Updated project');
  expect(container.querySelector('[aria-label="项目名称"]')).toBe(input);
  expect(input.value).toBe('Demo');
  input = edit();
  change(input, '   ');
  await act(async () => input.blur());
  expect(state.rename).toHaveBeenLastCalledWith('demo', '未命名');
  expect(state.rename).toHaveBeenCalledTimes(2);
  input = edit();
  change(input, 'Discard this');
  act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(state.rename).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[aria-label="项目名称"]')).toBe(input);
  expect(input.value).toBe('Demo');
  input = edit();
  change(input, 'Enter saves');
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(state.rename).toHaveBeenLastCalledWith('demo', 'Enter saves');
  expect(state.rename).toHaveBeenCalledTimes(3);
  input = edit();
  change(input, '');
  expect(input.placeholder).toBe('未命名');
  await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(state.rename).toHaveBeenLastCalledWith('demo', '未命名');
  expect(state.rename).toHaveBeenCalledTimes(4);
  expect(document.activeElement).not.toBe(input);
  expect(container.querySelector('[aria-label="项目名称"]')).toBe(input);
});

it('dismissing a write-blocking notice does not enable project creation', () => {
  state.writeBlockedReason = 'Auto-save is paused. Check your connection.';
  render();
  const close = container.querySelector<HTMLButtonElement>('.motion-error-notice-close')!;
  expect(close).not.toBeNull();
  act(() => close.click());
  expect(container.querySelector('.motion-error-notice')).toBeNull();
  openSidebar();
  expect(document.querySelector<HTMLButtonElement>('.motion-session-heading button')?.disabled).toBe(true);
});


it.each(['zh-CN', 'en', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr'] as const)('keeps localized community and repository links in the application header (%s)', locale => {
  localStorage.setItem('motion.studio.locale', locale);
  render();
  const link = container.querySelector<HTMLAnchorElement>('.motion-community-link')!;
  const readme = locale === 'zh-CN' ? chineseReadme : englishReadme;
  const channel = 'Discord';
  expect(readme).toContain(`href="${link.href}"`);
  expect(link.target).toBe('_blank');
  expect(link.rel).toContain('noopener');
  expect(container.querySelector<HTMLAnchorElement>(`a[href="${OPENGAME_GITHUB_REPOSITORY}"]`)?.target).toBe('_blank');
  expect(link.querySelector('img')?.getAttribute('src')).toBe(discordLogo);
  expect(link.getAttribute('aria-label')).toContain(channel);
  expect(link.getAttribute('aria-label')).toContain('OpenMotion');
  const appChrome = container.querySelector('.om-app-collapsed-bar, .om-app-sidebar');
  expect(appChrome?.contains(link)).toBe(true);
  expect(appChrome?.contains(container.querySelector(`a[href="${OPENGAME_GITHUB_REPOSITORY}"]`))).toBe(true);
  expect(appChrome?.querySelector(`button[aria-label="${translate(locale, 'Select model')}"]`)).toBeNull();
  expect(container.querySelector('.motion-studio-header')?.contains(link)).toBe(false);
  const exportButton = container.querySelector('[data-testid="header-export"]')!;
  expect(link.compareDocumentPosition(exportButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});


it('shows connection failure as one reconnecting toast and removes it on recovery', () => {
  state.connectionError = 'Failed to fetch /private/project';
  render();
  const connectionToasts = () => [...document.querySelectorAll('[role=status]')].filter(node => node.textContent === '连接已断开，正在重连');
  const toast = connectionToasts()[0];
  expect(toast).toBeDefined();
  expect(toast.textContent).toContain('连接已断开');
  expect(toast.textContent).toBe('连接已断开，正在重连');
  expect(toast.closest('.hf-toast-viewport')).not.toBeNull();
  expect(container.querySelector('.motion-error-notice')).toBeNull();
  expect(toast.textContent).not.toMatch(/private|details|详情/);
  expect(toast.querySelector('button')).toBeNull();
  render();
  expect(connectionToasts()).toHaveLength(1);
  state.connectionError = '';
  state.workspaceBusy = false;
  render();
  expect(connectionToasts()).toHaveLength(0);
});

it('moves a single local update status into the preview without a separate header', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  const fetchBefore = globalThis.fetch;
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    if (input === '/motion-api/update/status?automatic=1') {
      return Promise.resolve(Response.json({
        status: 'up_to_date',
        updateAvailable: false,
        restartRequired: true,
        runningCommit: '1111111aaaa',
        currentCommit: '7777777aaaa',
      }));
    }
    return fetchBefore(input, init);
  });
  const noticeSelector = '.om-header-update-notice';
  function PreviewAnchor() {
    const { setSourceUpdateAnchor } = useWorkspaceChrome();
    return <div className="om-sa-viewer-stage" ref={setSourceUpdateAnchor} />;
  }
  try {
    await act(async () => render());
    expect(container.querySelector(`.motion-workspace > ${noticeSelector}`)?.textContent)
      .toContain(translate('zh-CN', 'Restart to apply'));
    expect(container.querySelector('.om-app-collapsed-bar')).toBeNull();

    await act(async () => render(false, <PreviewAnchor />));
    const notice = container.querySelector(`.om-sa-viewer-stage > ${noticeSelector}`);
    expect(notice?.textContent).toContain(translate('zh-CN', 'Restart to apply'));
    expect(container.querySelector(`.om-app-sidebar ${noticeSelector}`)).toBeNull();

    const collapseLabel = translate('zh-CN', 'Collapse sidebar');
    await act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="${collapseLabel}"]`)!.click());
    expect(container.querySelector('.om-app-collapsed-bar')?.getAttribute('data-variant')).toBe('bar');
    expect(container.querySelectorAll(noticeSelector)).toHaveLength(1);
    expect(container.querySelector(`.om-sa-viewer-stage > ${noticeSelector}`)).toBe(notice);

    await act(async () => render());
    expect(container.querySelectorAll(noticeSelector)).toHaveLength(1);
    expect(container.querySelector(`.motion-workspace > ${noticeSelector}`)).not.toBeNull();
    expect(fetchSpy.mock.calls.filter(([input]) => input === '/motion-api/update/status?automatic=1')).toHaveLength(1);
  } finally {
    fetchSpy.mockRestore();
  }
});

it('renders non-overlapping desktop window controls while the app sidebar is expanded', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  layoutStyle = document.createElement('style');
  layoutStyle.textContent = ['./appSidebar.css'].map(file => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
  document.head.append(layoutStyle);
  const minimize = vi.fn(async () => {});
  const toggleMaximize = vi.fn(async () => {});
  const close = vi.fn(async () => {});
  const chrome = {
    platform: 'linux' as const,
    titleBarStyle: 'custom' as const,
    insetLeft: 0,
    insetRight: 0,
    titleBarHeight: 40,
    customWindowControls: true,
    fullscreen: false,
    maximized: false,
  };
  const prevDesktop = window.__OPENMOTION_DESKTOP__;
  window.__OPENMOTION_DESKTOP__ = {
    initialChrome: chrome,
    getChromeState: vi.fn(async () => chrome),
    onChromeStateChange: vi.fn(() => () => {}),
    windowMinimize: minimize,
    windowToggleMaximize: toggleMaximize,
    windowClose: close,
  } as unknown as typeof window.__OPENMOTION_DESKTOP__;
  try {
    render();
    await waitForMount(() => container.querySelector('.om-home-topnav [role="group"][aria-label="窗口控制"]'), 'desktop window controls');
    expect(container.querySelector('aside.om-app-sidebar')).not.toBeNull();
    expect(container.querySelector('.om-app-collapsed-bar')).toBeNull();
    const topNav = container.querySelector<HTMLElement>('.om-home-topnav')!;
    const shellBody = container.querySelector<HTMLElement>('.om-app-shell-body')!;
    expect(topNav).not.toBeNull();
    expect(topNav.parentElement).toBe(shellBody.parentElement);
    expect(Boolean(topNav.compareDocumentPosition(shellBody) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    const controls = topNav.querySelector('[role="group"][aria-label="窗口控制"]');
    expect(controls).not.toBeNull();
    act(() => controls!.querySelector<HTMLButtonElement>('[aria-label="最小化窗口"]')!.click());
    act(() => controls!.querySelector<HTMLButtonElement>('[aria-label="最大化窗口"]')!.click());
    act(() => controls!.querySelector<HTMLButtonElement>('[aria-label="关闭窗口"]')!.click());
    expect(minimize).toHaveBeenCalledOnce();
    expect(toggleMaximize).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    window.__OPENMOTION_DESKTOP__ = prevDesktop;
  }
});

it('reserves a non-overlapping titlebar strip on Windows desktop while the app sidebar is expanded', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  layoutStyle = document.createElement('style');
  layoutStyle.textContent = ['./appSidebar.css', './homeLanding.css'].map(file => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n');
  document.head.append(layoutStyle);
  const chrome = {
    platform: 'win32' as const,
    titleBarStyle: 'overlay' as const,
    insetLeft: 0,
    insetRight: 138,
    titleBarHeight: 40,
    customWindowControls: false,
    fullscreen: false,
    maximized: false,
  };
  const prevDesktop = window.__OPENMOTION_DESKTOP__;
  window.__OPENMOTION_DESKTOP__ = {
    initialChrome: chrome,
    getChromeState: vi.fn(async () => chrome),
    onChromeStateChange: vi.fn(() => () => {}),
    windowMinimize: vi.fn(async () => {}),
    windowToggleMaximize: vi.fn(async () => {}),
    windowClose: vi.fn(async () => {}),
  } as unknown as typeof window.__OPENMOTION_DESKTOP__;
  try {
    render();
    await waitForMount(
      () => container.querySelector('.om-home-topnav') && !container.querySelector('.om-home-topnav [role="group"][aria-label="窗口控制"]'),
      'Windows desktop top bar',
    );
    expect(container.querySelector('aside.om-app-sidebar')).not.toBeNull();
    expect(container.querySelector('.om-app-collapsed-bar')).toBeNull();
    const topNav = container.querySelector<HTMLElement>('.om-home-topnav')!;
    const shellBody = container.querySelector<HTMLElement>('.om-app-shell-body')!;
    expect(topNav).not.toBeNull();
    expect(topNav.parentElement).toBe(shellBody.parentElement);
    expect(Boolean(topNav.compareDocumentPosition(shellBody) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(getComputedStyle(topNav).flexShrink).toBe('0');
    expect(topNav.querySelector('[role="group"][aria-label="窗口控制"]')).toBeNull();
  } finally {
    window.__OPENMOTION_DESKTOP__ = prevDesktop;
  }
});
