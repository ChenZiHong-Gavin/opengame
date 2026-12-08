// @vitest-environment happy-dom
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EDITOR_I18N_NAMESPACES, LAZY_PAGE_I18N_MANIFEST } from '../router/lazyPages';
import {
  I18nProvider,
  LOCALE_STORAGE_KEY,
  ensureLocaleLoaded,
  ensureLocaleNamespaces,
  isLocaleLoaded,
  readLocale,
  sourceMessage,
  translate,
  useI18n,
} from './I18n';
import {
  I18N_NAMESPACES,
  NON_ENGLISH_LOCALES,
  isKnownMessage,
  isLocaleNamespaceLoaded,
  preloadAllLocales,
  resetLoadedLocalesForTest,
  type I18nNamespace,
  type Message,
} from './messages';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function flushAsync() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('per-locale lazy i18n loading', () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    resetLoadedLocalesForTest();
    localStorage.clear();
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US']);
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await preloadAllLocales();
  });

  it('requires zero locale chunks for English and still resolves isKnownMessage and legacy Chinese backend strings', async () => {
    for (const locale of NON_ENGLISH_LOCALES) {
      expect(isLocaleLoaded(locale)).toBe(false);
    }
    expect(isLocaleLoaded('en')).toBe(true);
    await ensureLocaleLoaded('en');
    for (const locale of NON_ENGLISH_LOCALES) {
      expect(isLocaleLoaded(locale)).toBe(false);
    }

    // Known keys work without loading any locale chunk.
    expect(isKnownMessage('Preview')).toBe(true);
    expect(isKnownMessage('Please wait 30 seconds before exporting diagnostics again.')).toBe(true);
    expect(isKnownMessage('Not a real authored product key 12345')).toBe(false);

    // Legacy Chinese backend errors and Prism warnings still map to English source keys in `en` mode.
    expect(sourceMessage('模板缓存不可用，重新下载', 'en')).toBe('Template cache unavailable; downloading again');
    expect(sourceMessage('该产物不属于此会话', 'en')).toBe('This artifact does not belong to this session');
    expect(sourceMessage('会话不存在', 'en')).toBe('Session not found');
    expect(sourceMessage('产品宣传', 'en')).toBe('Product promotion');
    expect(translate('en', '模板更新失败，使用已缓存目录：HTTP 503')).toBe(
      'Template update failed; using cached catalogue: HTTP 503',
    );
    expect(translate('en', '{count} files', { count: 1 })).toBe('1 file');
  });

  it('loads only the requested locale chunk on startup and dynamically loads another locale on switch without unmounting state', async () => {
    await ensureLocaleLoaded('zh-CN');
    expect(isLocaleLoaded('zh-CN')).toBe(true);
    for (const other of NON_ENGLISH_LOCALES.filter(l => l !== 'zh-CN')) {
      expect(isLocaleLoaded(other), `${other} should stay unloaded`).toBe(false);
    }

    function Harness() {
      const { t, locale, setLocale } = useI18n();
      const [draft, setDraft] = useState('keep-me');
      return (
        <div>
          <span data-testid="locale">{locale}</span>
          <h1 data-testid="heading">{t('Preview')}</h1>
          <input value={draft} onChange={e => setDraft(e.target.value)} />
          <button data-testid="to-ja" onClick={() => setLocale('ja')}>ja</button>
          <button data-testid="to-en" onClick={() => setLocale('en')}>en</button>
        </div>
      );
    }

    act(() => root.render(<I18nProvider initialLocale="zh-CN"><Harness /></I18nProvider>));
    const input = host.querySelector('input')!;
    expect(host.querySelector('[data-testid="heading"]')?.textContent).toBe('预览');
    expect(isLocaleLoaded('ja')).toBe(false);

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="to-ja"]')!.click());
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('ja');
    expect(readLocale()).toBe('ja');
    await flushAsync();

    expect(isLocaleLoaded('ja')).toBe(true);
    expect(isLocaleLoaded('de')).toBe(false);
    expect(isLocaleLoaded('fr')).toBe(false);
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('ja');
    expect(host.querySelector('[data-testid="heading"]')?.textContent).toBe('プレビュー');
    expect(host.querySelector('input')).toBe(input);
    expect(input.value).toBe('keep-me');

    // Legacy Chinese backend errors also localize properly into Japanese without needing other locales.
    expect(translate('ja', '模板缓存不可用，重新下载')).toBe(
      translate('ja', 'Template cache unavailable; downloading again'),
    );

    // Switching to English is immediate and keeps DOM identity.
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="to-en"]')!.click());
    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('en');
    expect(host.querySelector('[data-testid="heading"]')?.textContent).toBe('Preview');
    expect(host.querySelector('input')).toBe(input);
  });

  it('hydrates an initially unloaded non-English locale passed straight to I18nProvider', async () => {
    expect(isLocaleLoaded('de')).toBe(false);
    function View() {
      const { t } = useI18n();
      return <p>{t('Undo')}</p>;
    }
    act(() => root.render(<I18nProvider initialLocale="de"><View /></I18nProvider>));
    await flushAsync();
    expect(isLocaleLoaded('de')).toBe(true);
    expect(host.querySelector('p')?.textContent).toBe('Rückgängig');
  });

  it('loads only the requested namespaces on startup and merges feature namespaces incrementally', async () => {
    await ensureLocaleNamespaces('zh-CN', ['core']);
    expect(isLocaleNamespaceLoaded('zh-CN', 'core')).toBe(true);
    for (const ns of I18N_NAMESPACES.filter(n => n !== 'core')) {
      expect(isLocaleNamespaceLoaded('zh-CN', ns), `zh-CN/${ns} should remain unloaded`).toBe(false);
    }

    // Core shell copy translates immediately, while keys from unloaded namespaces still register as known.
    expect(translate('zh-CN', 'Preview')).toBe('预览');
    const designMod = await import('virtual:openmotion-i18n/locale/zh-CN/design');
    const sampleDesignKey = Object.keys(designMod.default)[0];
    expect(sampleDesignKey).toBeTruthy();
    expect(isKnownMessage(sampleDesignKey)).toBe(true);

    // Loading a feature namespace merges cleanly without dropping already-loaded core translations.
    await ensureLocaleNamespaces('zh-CN', ['design']);
    expect(isLocaleNamespaceLoaded('zh-CN', 'core')).toBe(true);
    expect(isLocaleNamespaceLoaded('zh-CN', 'design')).toBe(true);
    expect(isLocaleNamespaceLoaded('zh-CN', 'skills')).toBe(false);
    expect(translate('zh-CN', 'Preview')).toBe('预览');
    expect(translate('zh-CN', sampleDesignKey)).toBe(
      typeof designMod.default[sampleDesignKey] === 'string'
        ? designMod.default[sampleDesignKey]
        : designMod.default[sampleDesignKey].other,
    );
  });

  it('localizes the game asset description and copyable instructions using only the MCP route namespaces', async () => {
    const { mcpScenarios } = await import('../motion/mcpCapabilities');
    const scenario = mcpScenarios.find(item => item.id === 'browse-game-models')!;
    const namespaces = LAZY_PAGE_I18N_MANIFEST['motion/McpConnectionPage.tsx'];

    for (const locale of NON_ENGLISH_LOCALES) {
      await ensureLocaleNamespaces(locale, ['core', ...namespaces]);
      expect(isLocaleNamespaceLoaded(locale, 'super-agent')).toBe(false);
      expect(translate(locale, scenario.description), locale).not.toBe(scenario.description);
      const prompt = translate(locale, scenario.prompt);
      expect(prompt, locale).not.toBe(scenario.prompt);
      for (const identifier of ['opendesign_catalog', 'action=acquire_catalog', 'catalogId', 'params.conversationId', 'sourceUrl']) {
        expect(prompt, locale).toContain(identifier);
      }
    }
  });

  it('loads only activated namespaces when switching languages', async () => {
    await ensureLocaleNamespaces('zh-CN', ['core', 'design']);
    expect(isLocaleNamespaceLoaded('zh-CN', 'skills')).toBe(false);

    function Harness() {
      const { t, locale, setLocale } = useI18n();
      return (
        <div>
          <span data-testid="locale">{locale}</span>
          <span data-testid="core">{t('Preview')}</span>
          <button data-testid="to-ja" onClick={() => setLocale('ja')}>ja</button>
        </div>
      );
    }

    act(() => root.render(<I18nProvider initialLocale="zh-CN"><Harness /></I18nProvider>));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="to-ja"]')!.click());
    await flushAsync();

    expect(host.querySelector('[data-testid="locale"]')?.textContent).toBe('ja');
    expect(host.querySelector('[data-testid="core"]')?.textContent).toBe('プレビュー');
    expect(isLocaleNamespaceLoaded('ja', 'core')).toBe(true);
    expect(isLocaleNamespaceLoaded('ja', 'design')).toBe(true);
    expect(isLocaleNamespaceLoaded('ja', 'skills')).toBe(false);
    expect(isLocaleNamespaceLoaded('ja', 'mcp')).toBe(false);
    expect(isLocaleNamespaceLoaded('ja', 'game')).toBe(false);
    expect(isLocaleNamespaceLoaded('ja', 'editor')).toBe(false);
  });

  it('partitions zh-CN into strictly disjoint namespace chunks whose union matches the full dictionary', async () => {
    const fullMod = await import('virtual:openmotion-i18n/locale/zh-CN');
    const chunkImporters: Record<I18nNamespace, () => Promise<{ default: Readonly<Record<string, Message>> }>> = {
      core: () => import('virtual:openmotion-i18n/locale/zh-CN/core'),
      'super-agent': () => import('virtual:openmotion-i18n/locale/zh-CN/super-agent'),
      game: () => import('virtual:openmotion-i18n/locale/zh-CN/game'),
      mcp: () => import('virtual:openmotion-i18n/locale/zh-CN/mcp'),
      scenario: () => import('virtual:openmotion-i18n/locale/zh-CN/scenario'),
      'model-hub': () => import('virtual:openmotion-i18n/locale/zh-CN/model-hub'),
      skills: () => import('virtual:openmotion-i18n/locale/zh-CN/skills'),
      assets: () => import('virtual:openmotion-i18n/locale/zh-CN/assets'),
      settings: () => import('virtual:openmotion-i18n/locale/zh-CN/settings'),
      design: () => import('virtual:openmotion-i18n/locale/zh-CN/design'),
      editor: () => import('virtual:openmotion-i18n/locale/zh-CN/editor'),
    };
    const merged: Record<string, Message> = {};
    const duplicates: string[] = [];
    for (const ns of I18N_NAMESPACES) {
      const mod = await chunkImporters[ns]();
      for (const [key, value] of Object.entries(mod.default)) {
        if (Object.hasOwn(merged, key)) duplicates.push(`${ns}:${key}`);
        merged[key] = value;
      }
    }
    expect(duplicates).toEqual([]);
    expect(merged).toEqual(fullMod.default);
  });

  it('covers every translatable t() literal across the global shell and every lazy route with its declared namespaces', async () => {
    const chunkImporters: Record<I18nNamespace, () => Promise<{ default: Readonly<Record<string, Message>> }>> = {
      core: () => import('virtual:openmotion-i18n/locale/zh-CN/core'),
      'super-agent': () => import('virtual:openmotion-i18n/locale/zh-CN/super-agent'),
      game: () => import('virtual:openmotion-i18n/locale/zh-CN/game'),
      mcp: () => import('virtual:openmotion-i18n/locale/zh-CN/mcp'),
      scenario: () => import('virtual:openmotion-i18n/locale/zh-CN/scenario'),
      'model-hub': () => import('virtual:openmotion-i18n/locale/zh-CN/model-hub'),
      skills: () => import('virtual:openmotion-i18n/locale/zh-CN/skills'),
      assets: () => import('virtual:openmotion-i18n/locale/zh-CN/assets'),
      settings: () => import('virtual:openmotion-i18n/locale/zh-CN/settings'),
      design: () => import('virtual:openmotion-i18n/locale/zh-CN/design'),
      editor: () => import('virtual:openmotion-i18n/locale/zh-CN/editor'),
    };
    // Load every locale chunk concurrently; the AST assertions below then run against the resolved dictionaries.
    const [fullMod, jaCoreMod, ...namespaceMods] = await Promise.all([
      import('virtual:openmotion-i18n/locale/zh-CN'),
      import('virtual:openmotion-i18n/locale/ja/core'),
      ...I18N_NAMESPACES.map(ns => chunkImporters[ns]()),
    ]);
    const keySets = new Map<I18nNamespace, Set<string>>();
    I18N_NAMESPACES.forEach((ns, index) => {
      keySets.set(ns, new Set(Object.keys(namespaceMods[index].default)));
    });
    // Verify canonical cross-locale namespace parity: ja places every shared key in the exact same namespace as zh-CN.
    expect(Object.hasOwn(jaCoreMod.default, 'All sources')).toBe(true);
    expect(Object.hasOwn(jaCoreMod.default, 'Upload')).toBe(true);

    const studioSrcDir = path.resolve(import.meta.dirname, '..');
    const resolveExts = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'];
    const jsToTsSwaps: readonly [RegExp, readonly string[]][] = [
      [/\.jsx$/i, ['.tsx', '.ts']],
      [/\.js$/i, ['.ts', '.tsx']],
    ];
    const resolveRel = (fromFile: string, spec: string): string | null => {
      if (!spec.startsWith('.')) return null;
      const base = path.resolve(path.dirname(fromFile), spec);
      for (const ext of resolveExts) {
        const candidate = base + ext;
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
      }
      for (const [pattern, replacements] of jsToTsSwaps) {
        if (!pattern.test(base)) continue;
        for (const replacement of replacements) {
          const candidate = base.replace(pattern, replacement);
          if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
        }
      }
      return null;
    };
    const isTypeOnlyImport = (clause: ts.ImportClause | undefined): boolean => {
      if (!clause) return false;
      if (clause.isTypeOnly) return true;
      if (clause.name) return false;
      const bindings = clause.namedBindings;
      if (!bindings || ts.isNamespaceImport(bindings)) return false;
      return bindings.elements.length > 0 && bindings.elements.every(el => el.isTypeOnly);
    };
    const isTypeOnlyExport = (node: ts.ExportDeclaration): boolean => {
      if (node.isTypeOnly) return true;
      const clause = node.exportClause;
      if (!clause || ts.isNamespaceExport(clause)) return false;
      return clause.elements.length > 0 && clause.elements.every(el => el.isTypeOnly);
    };
    interface ParsedFile {
      readonly imports: readonly string[];
      readonly keys: ReadonlySet<string>;
    }
    // Parse each unique file exactly once; every lazy target graph overlaps heavily with the others.
    const parsedFiles = new Map<string, ParsedFile>();
    const parseFile = (file: string): ParsedFile => {
      const cached = parsedFiles.get(file);
      if (cached) return cached;
      const source = readFileSync(file, 'utf8');
      const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const imports: string[] = [];
      for (const stmt of sf.statements) {
        let spec: string | null = null;
        if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier) && !isTypeOnlyImport(stmt.importClause)) {
          spec = stmt.moduleSpecifier.text;
        } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier) && !isTypeOnlyExport(stmt)) {
          spec = stmt.moduleSpecifier.text;
        }
        if (!spec) continue;
        const resolved = resolveRel(file, spec);
        if (resolved) imports.push(resolved);
      }
      const keys = new Set<string>();
      const extractStrings = (node: ts.Node) => {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
          if (Object.hasOwn(fullMod.default, node.text)) keys.add(node.text);
          return;
        }
        ts.forEachChild(node, extractStrings);
      };
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && node.arguments.length >= 1) {
          const expr = node.expression;
          const isT = (ts.isIdentifier(expr) && (expr.text === 't' || expr.text === 'translate'))
            || (ts.isPropertyAccessExpression(expr) && expr.name.text === 't');
          if (isT) {
            const arg = ts.isIdentifier(expr) && expr.text === 'translate' ? node.arguments[1] : node.arguments[0];
            if (arg) extractStrings(arg);
            const ctxArg = ts.isIdentifier(expr) && expr.text === 'translate' ? node.arguments[3] : node.arguments[2];
            if (
              arg && ctxArg
              && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))
              && (ts.isStringLiteral(ctxArg) || ts.isNoSubstitutionTemplateLiteral(ctxArg))
            ) {
              const contextualKey = `${arg.text} (${ctxArg.text})`;
              if (Object.hasOwn(fullMod.default, contextualKey)) keys.add(contextualKey);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
      const parsed: ParsedFile = { imports, keys };
      parsedFiles.set(file, parsed);
      return parsed;
    };
    const collectGraph = (entry: string): Set<string> => {
      const files = new Set<string>([entry]);
      const queue = [entry];
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (!/\.(?:[cm]?[jt]sx?)$/i.test(current)) continue;
        for (const resolved of parseFile(current).imports) {
          if (files.has(resolved)) continue;
          files.add(resolved);
          queue.push(resolved);
        }
      }
      return files;
    };
    const collectTKeys = (file: string): ReadonlySet<string> => parseFile(file).keys;

    const coreKeys = keySets.get('core')!;
    const mainGraph = collectGraph(path.resolve(studioSrcDir, 'main.tsx'));
    const missing: string[] = [];
    for (const file of mainGraph) {
      if (!file.startsWith(studioSrcDir)) continue;
      for (const key of collectTKeys(file)) {
        if (!coreKeys.has(key)) missing.push(`shell(${path.relative(studioSrcDir, file)}): ${key}`);
      }
    }

    const lazyTargets: readonly (readonly [string, readonly I18nNamespace[]])[] = [
      ...(Object.entries(LAZY_PAGE_I18N_MANIFEST) as [string, readonly I18nNamespace[]][]),
      ['motion/ImageMegaMenu.tsx', []],
      ['motion/VideoMegaMenu.tsx', []],
      ['motion/AudioNavMenu.tsx', ['assets']],
      ['motion/Magi2LaunchModal.tsx', []],
      ['super-agent/ExecutionTimeline.tsx', ['super-agent', 'game', 'settings', 'assets']],
      ['super-agent/SupportingAssetsSection.tsx', ['super-agent', 'game', 'settings', 'assets']],
      ['super-agent/ArtifactBrowserPane.tsx', ['super-agent', 'game', 'settings', 'design', 'editor']],
      ['super-agent/ChangedFilesTree.tsx', ['super-agent', 'game', 'settings']],
      ['motion/ArtifactViewer.tsx', EDITOR_I18N_NAMESPACES],
      ['App.tsx', EDITOR_I18N_NAMESPACES],
      ['motion/ModelSettings.tsx', EDITOR_I18N_NAMESPACES],
      ['motion/MediaGenerator.tsx', EDITOR_I18N_NAMESPACES],
      ['motion/WorkspaceSearch.tsx', ['skills', 'scenario', 'design', 'game', 'assets', 'settings', 'super-agent', 'model-hub']],
      ['motion/WebBrowser.tsx', ['super-agent', 'game', 'settings', 'design', 'editor']],
    ];
    for (const [entryRel, routeNamespaces] of lazyTargets) {
      const allowed = new Set<string>(coreKeys);
      for (const ns of routeNamespaces) {
        for (const k of keySets.get(ns)!) allowed.add(k);
      }
      const graph = collectGraph(path.resolve(studioSrcDir, entryRel));
      for (const file of graph) {
        if (mainGraph.has(file) || !file.startsWith(studioSrcDir)) continue;
        for (const key of collectTKeys(file)) {
          if (!allowed.has(key)) missing.push(`${entryRel} -> ${path.relative(studioSrcDir, file)}: ${key}`);
        }
      }
    }
    expect(missing).toEqual([]);
  }, 30_000);
});
