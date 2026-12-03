import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { currentProductId, type ProductId } from '../shared/product-identity.ts';
import type { WebPublishOptimizationSummary, WebPublishTargetKind } from '../shared/web-publish.ts';
import { WorkspaceStore } from '../workspace.ts';
import { AssetLibrary } from './asset-library.ts';
import { optimizeGamePublishBundle } from './game-publish-bundler.ts';
import { optimizeGlbTexturesForPublish, transcodeRasterToWebp } from './glb-optimize.ts';

export const MAX_PUBLISH_FILES = 500;
export const MAX_PUBLISH_BYTES = 50 * 1024 * 1024;
export const DEFAULT_SOCIAL_IMAGE_URL =
  'https://releases.open-design.ai/open-motion/media/sha256/730e1d6235820d39ba8adde42810d1165377992136a3b20290ad5d504abb527b.jpg';
const MAX_RAW_COLLECT_BYTES = 200 * 1024 * 1024;
const MAX_RAW_GAME_FILES = 10_000;
const BUNDLE_CACHE_MAX_ENTRIES = 4;
const BUNDLE_CACHE_TTL_MS = 120_000;
const WEBP_COMPRESS_MIN_BYTES = 256 * 1024;

export function publishBrandName(product: ProductId = currentProductId()): string {
  return product === 'opengame' ? 'OpenGame' : 'OpenMotion';
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function sanitizeMetaText(value: string | undefined | null, maxLength = 200): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim();
}

export function defaultGameShareDescription(title: string, product: ProductId = currentProductId()): string {
  const brand = publishBrandName(product);
  const clean = sanitizeMetaText(title, 100);
  return clean
    ? `Play ${clean} instantly in your browser — made with ${brand}.`
    : `Play instantly in your browser — made with ${brand}.`;
}

export function normalizeSafeOgImage(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\u0000-\u001f"'<>]/.test(trimmed)) return null;
  if (!/^https:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function hasMetaTag(html: string, attr: 'name' | 'property', key: string): boolean {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${escapedKey}["'][^>]*>`, 'i');
  return re.test(html);
}

function ensureViewportFitCover(html: string): { html: string; addedTag: string | null } {
  const viewportRe = /<meta\b[^>]*\bname\s*=\s*["']viewport["'][^>]*>/i;
  const match = html.match(viewportRe);
  if (!match) {
    return {
      html,
      addedTag: '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />',
    };
  }
  const tag = match[0];
  if (/\bviewport-fit\s*=/i.test(tag)) {
    return { html, addedTag: null };
  }
  const contentRe = /(\bcontent\s*=\s*)(["'])([^"']*)\2/i;
  if (contentRe.test(tag)) {
    const updatedTag = tag.replace(contentRe, (_full, prefix: string, quote: string, val: string) => {
      const next = val.trim() ? `${val.trim().replace(/,\s*$/, '')}, viewport-fit=cover` : 'width=device-width, initial-scale=1, viewport-fit=cover';
      return `${prefix}${quote}${next}${quote}`;
    });
    return { html: html.replace(tag, updatedTag), addedTag: null };
  }
  const updatedTag = tag.replace(/\/?>$/, ' content="width=device-width, initial-scale=1, viewport-fit=cover" />');
  return { html: html.replace(tag, updatedTag), addedTag: null };
}

function extractExistingHtmlTitle(html: string): string | null {
  const match = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return null;
  const decoded = match[1]
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
  return sanitizeMetaText(decoded.replace(/\s+·\s+(?:OpenDesign|OpenGame|OpenMotion)\s*$/i, ''), 140) || null;
}

export function injectGameShareMetadata(
  html: string,
  options: {
    title?: string;
    fallbackTitle?: string;
    description?: string;
    ogImage?: string | null;
    product?: ProductId;
  } = {},
): string {
  const product = options.product ?? currentProductId();
  const brand = publishBrandName(product);
  const safeBrand = escapeHtmlAttr(brand);

  let nextHtml = html.replace(
    /<title\b[^>]*>([\s\S]*?)\s+·\s+OpenDesign\s*<\/title>/i,
    (_full, rawTitle: string) => `<title>${rawTitle.trim()} · ${safeBrand}</title>`,
  );

  const viewport = ensureViewportFitCover(nextHtml);
  nextHtml = viewport.html;

  const baseTitle =
    sanitizeMetaText(options.title, 140)
    || extractExistingHtmlTitle(nextHtml)
    || sanitizeMetaText(options.fallbackTitle, 140)
    || brand;
  const ogTitle = baseTitle.endsWith(`· ${brand}`) ? baseTitle : `${baseTitle} · ${brand}`;
  const safeOgTitle = escapeHtmlAttr(ogTitle);
  const description = sanitizeMetaText(options.description, 240) || defaultGameShareDescription(baseTitle, product);
  const safeDescription = escapeHtmlAttr(description);
  const ogImage = normalizeSafeOgImage(options.ogImage) ?? DEFAULT_SOCIAL_IMAGE_URL;
  const safeOgImage = escapeHtmlAttr(ogImage);

  const tagsToInject: string[] = [];
  if (viewport.addedTag) {
    tagsToInject.push(viewport.addedTag);
  }
  if (!/<title\b[^>]*>[\s\S]*?<\/title>/i.test(nextHtml)) {
    tagsToInject.push(`<title>${safeOgTitle}</title>`);
  }
  if (!hasMetaTag(nextHtml, 'property', 'og:type')) {
    tagsToInject.push('<meta property="og:type" content="website" />');
  }
  if (!hasMetaTag(nextHtml, 'property', 'og:site_name')) {
    tagsToInject.push(`<meta property="og:site_name" content="${safeBrand}" />`);
  }
  if (!hasMetaTag(nextHtml, 'property', 'og:title')) {
    tagsToInject.push(`<meta property="og:title" content="${safeOgTitle}" />`);
  }
  if (!hasMetaTag(nextHtml, 'property', 'og:description')) {
    tagsToInject.push(`<meta property="og:description" content="${safeDescription}" />`);
  }
  if (!hasMetaTag(nextHtml, 'property', 'og:image')) {
    tagsToInject.push(`<meta property="og:image" content="${safeOgImage}" />`);
  }
  if (!hasMetaTag(nextHtml, 'name', 'twitter:card')) {
    tagsToInject.push('<meta name="twitter:card" content="summary_large_image" />');
  }
  if (!hasMetaTag(nextHtml, 'name', 'twitter:title')) {
    tagsToInject.push(`<meta name="twitter:title" content="${safeOgTitle}" />`);
  }
  if (!hasMetaTag(nextHtml, 'name', 'twitter:description')) {
    tagsToInject.push(`<meta name="twitter:description" content="${safeDescription}" />`);
  }
  if (!hasMetaTag(nextHtml, 'name', 'twitter:image')) {
    tagsToInject.push(`<meta name="twitter:image" content="${safeOgImage}" />`);
  }

  if (tagsToInject.length === 0) return nextHtml;
  const block = tagsToInject.join('\n');

  if (/<\/head>/i.test(nextHtml)) {
    return nextHtml.replace(/<\/head>/i, match => `${block}\n${match}`);
  }
  if (/<head\b[^>]*>/i.test(nextHtml)) {
    return nextHtml.replace(/<head\b[^>]*>/i, match => `${match}\n${block}`);
  }
  if (/<html\b[^>]*>/i.test(nextHtml)) {
    return nextHtml.replace(/<html\b[^>]*>/i, match => `${match}\n<head>\n${block}\n</head>`);
  }
  if (/<!doctype[^>]*>/i.test(nextHtml)) {
    return nextHtml.replace(/<!doctype[^>]*>/i, match => `${match}\n<head>\n${block}\n</head>`);
  }
  return `<head>\n${block}\n</head>\n${nextHtml}`;
}

type LocalGameMetadata = {
  title?: string;
  description?: string;
  cover?: string;
};

async function readLocalGameMetadata(sourcePath: string): Promise<LocalGameMetadata> {
  if (!sourcePath) return {};
  try {
    const resolved = path.resolve(sourcePath);
    const raw = await readFile(path.join(resolved, 'game.json'), 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      title: typeof parsed.title === 'string' ? parsed.title : undefined,
      description: typeof parsed.description === 'string' ? parsed.description : undefined,
      cover: typeof parsed.cover === 'string' ? parsed.cover : undefined,
    };
  } catch {
    return {};
  }
}

async function maybeCompressRasterForPublish(
  sourcePath: string,
  originalBytes: Buffer,
  ext: string,
  mimeType?: string,
): Promise<{ data: Buffer; ext: string; optimized: boolean }> {
  const isPng = ext === '.png' || mimeType === 'image/png';
  const isJpeg = ext === '.jpg' || ext === '.jpeg' || mimeType === 'image/jpeg';
  if (originalBytes.length < WEBP_COMPRESS_MIN_BYTES || (!isPng && !isJpeg)) {
    return { data: originalBytes, ext, optimized: false };
  }
  const compressed = await transcodeRasterToWebp(sourcePath, originalBytes, isPng ? 'image/png' : 'image/jpeg', {
    losslessPng: isPng,
    quality: 82,
  });
  if (compressed) return { data: compressed, ext: '.webp', optimized: true };
  return { data: originalBytes, ext, optimized: false };
}

const EXCLUDED_NAMES = new Set([
  'node_modules',
  '.git',
  '.file-versions',
  '.live-artifacts',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.aws',
  '.ssh',
  '.azure',
  '.docker',
  '.gnupg',
  '.kube',
  '.pulumi',
  '.terraform',
  '.git-credentials',
  '.netrc',
  '.pypirc',
]);

const REWRITABLE_TEXT_FILE = /\.(?:html?|css|m?js|cjs|json|svg|webmanifest)$/i;
const DOCUMENT_RELATIVE_URL_FILE = /\.(?:m?js|cjs|json)$/i;
const JS_MODULE_FILE = /\.(?:m?js|cjs)$/i;
const ASSET_MEDIA_REF = /(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)?\/(?:motion-api|api)\/assets\/([A-Za-z0-9_-]+)\/versions\/([A-Za-z0-9_-]+)\/(?:file|media)(?:\?[^"'`\s)\\]*)?/g;
const GAME_PLAY_REF = /(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)?\/(?:motion-api|api)\/games\/([^/]+)\/play\/([^"'`\s)\\?#]+(?:\?[^"'`\s)\\#]*)?(?:#[^"'`\s)\\]*)?)/g;
const DESIGN_RAW_REF = /(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)?\/(?:motion-api|api)\/design\/raw\/([^/]+)\/([^"'`\s)\\?#]+(?:\?[^"'`\s)\\#]*)?(?:#[^"'`\s)\\]*)?)/g;

const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/mp4': '.m4a',
  'model/gltf-binary': '.glb',
};

export interface StagedPublishFile {
  file: string;
  data: Buffer;
}

export interface PublishSizeBreakdown {
  originalBytes: number;
  totalBytes: number;
  savedBytes: number;
  optimizedGlbCount: number;
  optimizedRasterCount: number;
  topFiles: Array<{ file: string; bytes: number }>;
  advisories: string[];
}

export interface PublishBundle {
  kind: WebPublishTargetKind;
  targetId: string;
  entryPath: string;
  files: StagedPublishFile[];
  fileCount: number;
  totalBytes: number;
  bundledAssetCount: number;
  optimization?: WebPublishOptimizationSummary;
  contentFingerprint: string;
  sizeBreakdown: PublishSizeBreakdown;
}

const bundleCache = new Map<string, { expiresAt: number; value: PublishBundle }>();

/** Clears the in-memory publish bundle optimization cache (intended for tests). */
export function clearPublishBundleCache(): void {
  bundleCache.clear();
}

async function computeSourceStatSignature(
  sourcePath: string,
  kind: WebPublishTargetKind,
): Promise<string | null> {
  const resolvedRoot = path.resolve(sourcePath);
  const rootInfo = await lstat(resolvedRoot).catch(() => null);
  if (!rootInfo || rootInfo.isSymbolicLink()) return null;
  if (rootInfo.isFile()) {
    return `file:${rootInfo.size}:${rootInfo.mtimeMs}`;
  }
  if (!rootInfo.isDirectory()) return null;

  const lines: string[] = [];
  async function walkStat(relDir: string): Promise<void> {
    const absDir = relDir ? path.join(resolvedRoot, relDir) : resolvedRoot;
    const entries = (await readdir(absDir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (EXCLUDED_NAMES.has(entry.name) || entry.name.startsWith('.env') || entry.name.startsWith('.')) {
        continue;
      }
      const relPosix = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (kind === 'game' && /^(?:trailer|design|exports|publish|wechat-minigame|assets\/playtests|assets-raw)(?:\/|$)/i.test(relPosix)) {
        continue;
      }
      const info = await lstat(path.join(resolvedRoot, relPosix));
      if (info.isDirectory()) {
        await walkStat(relPosix);
      } else if (info.isFile()) {
        lines.push(`${relPosix}:${info.size}:${info.mtimeMs}`);
      }
    }
  }
  await walkStat('');
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

function relativePosixPath(fromFilePath: string, targetFilePath: string): string {
  const dir = path.posix.dirname(fromFilePath);
  const rel = path.posix.relative(dir === '.' ? '' : dir, targetFilePath);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

async function collectSourceFiles(
  sourcePath: string,
  entryPath: string,
  kind: WebPublishTargetKind,
): Promise<Array<{ path: string; data: Buffer }>> {
  const resolvedRoot = path.resolve(sourcePath);
  const rootInfo = await lstat(resolvedRoot).catch(() => null);
  if (!rootInfo) {
    throw new Error(`NOT_FOUND: Publish source "${sourcePath}" does not exist`);
  }
  if (rootInfo.isSymbolicLink()) {
    throw new Error(`INVALID_ARGUMENT: Symlinks cannot be published (${sourcePath})`);
  }

  if (rootInfo.isFile()) {
    if (!/\.html?$/i.test(resolvedRoot)) {
      throw new Error('INVALID_ARGUMENT: Single-file web publishing requires an .html or .htm file');
    }
    if (rootInfo.size > MAX_PUBLISH_BYTES) {
      throw new Error(`INVALID_ARGUMENT: Publication exceeds ${MAX_PUBLISH_BYTES / (1024 * 1024)} MiB limit`);
    }
    return [{ path: entryPath, data: await readFile(resolvedRoot) }];
  }

  if (!rootInfo.isDirectory()) {
    throw new Error(`INVALID_ARGUMENT: Publish source must be a directory or HTML file (${sourcePath})`);
  }

  const results: Array<{ path: string; data: Buffer }> = [];
  let totalBytes = 0;

  async function walk(relDir: string): Promise<void> {
    const absDir = relDir ? path.join(resolvedRoot, relDir) : resolvedRoot;
    const entries = (await readdir(absDir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      if (EXCLUDED_NAMES.has(entry.name) || entry.name.startsWith('.env') || entry.name.startsWith('.')) {
        continue;
      }
      const relPosix = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (kind === 'game' && /^(?:game\.json$|(?:trailer|design|exports|publish|wechat-minigame|assets\/playtests|assets-raw)(?:\/|$))/i.test(relPosix)) {
        continue;
      }
      const absPath = path.join(resolvedRoot, relPosix);
      const info = await lstat(absPath);
      if (info.isSymbolicLink()) {
        throw new Error(`INVALID_ARGUMENT: Symlinks cannot be published (${relPosix})`);
      }
      if (info.isDirectory()) {
        await walk(relPosix);
        continue;
      }
      if (!info.isFile()) continue;

      const collectFileLimit = kind === 'game' ? MAX_RAW_GAME_FILES : MAX_PUBLISH_FILES;
      if (results.length >= collectFileLimit) {
        throw new Error(`INVALID_ARGUMENT: Publication exceeds ${MAX_PUBLISH_FILES} files limit`);
      }
      totalBytes += info.size;
      const collectLimit = kind === 'game' || /\.glb$/i.test(relPosix) ? MAX_RAW_COLLECT_BYTES : MAX_PUBLISH_BYTES;
      if (totalBytes > Math.max(collectLimit, results.some(f => /\.glb$/i.test(f.path)) ? MAX_RAW_COLLECT_BYTES : MAX_PUBLISH_BYTES)) {
        throw new Error(`INVALID_ARGUMENT: Publication exceeds ${MAX_PUBLISH_BYTES / (1024 * 1024)} MiB limit`);
      }
      results.push({ path: relPosix, data: await readFile(absPath) });
    }
  }

  await walk('');
  if (!results.some(item => item.path === entryPath)) {
    throw new Error(`NOT_FOUND: Entry HTML file "${entryPath}" does not exist in source`);
  }
  results.sort((a, b) => a.path.localeCompare(b.path));
  return results;
}

/**
 * Builds an in-memory self-contained bundle for web publishing:
 * - Rewrites `/motion-api/assets/<id>/versions/<vid>/media` URLs into `_shared-assets/...`
 *   using bytes from Workspace `AssetLibrary` without mutating source files on disk.
 * - Rewrites same-project `/motion-api/games/<id>/play/...` and `/motion-api/design/raw/<id>/...`
 *   URLs into relative POSIX paths.
 * - Computes a deterministic SHA-256 content fingerprint over the final bundle tree.
 */
export async function buildPublishBundle(input: {
  dataDirectory: string;
  kind: WebPublishTargetKind;
  targetId: string;
  sourcePath: string;
  entryPath: string;
  virtualEntryHtml?: string;
  maxBytes?: number;
  title?: string;
  description?: string;
  coverImage?: string;
}): Promise<PublishBundle> {
  const maxBytes = input.maxBytes ?? MAX_PUBLISH_BYTES;
  const product = currentProductId();
  const shouldUseCache = input.kind === 'game' && input.virtualEntryHtml === undefined && Boolean(input.sourcePath);
  const statSig = shouldUseCache ? await computeSourceStatSignature(input.sourcePath, input.kind).catch(() => null) : null;
  const cacheKey = shouldUseCache && statSig
    ? JSON.stringify([
        input.kind,
        input.targetId,
        path.resolve(input.sourcePath),
        input.entryPath,
        maxBytes,
        product,
        input.title ?? '',
        input.description ?? '',
        input.coverImage ?? '',
        process.env.CWEBP_PATH ?? '',
        process.env.HYPERFRAMES_FFMPEG_PATH ?? '',
        statSig,
      ])
    : null;

  if (cacheKey) {
    const cached = bundleCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    if (cached) bundleCache.delete(cacheKey);
  }

  const rawFiles = input.virtualEntryHtml !== undefined
    ? [{ path: input.entryPath, data: Buffer.from(input.virtualEntryHtml, 'utf8') }]
    : await collectSourceFiles(input.sourcePath, input.entryPath, input.kind);

  let assetLibrary: AssetLibrary | null = null;
  const getAssetLibrary = () => {
    if (!assetLibrary) {
      assetLibrary = new AssetLibrary(new WorkspaceStore(input.dataDirectory));
    }
    return assetLibrary;
  };

  const bundledAssets = new Map<string, StagedPublishFile>();
  const knownPaths = new Set(rawFiles.map(f => f.path));
  let originalBytes = rawFiles.reduce((sum, f) => sum + f.data.length, 0);
  let totalBytes = 0;
  let optimizedGlbCount = 0;
  let optimizedRasterCount = 0;
  const deferGameBudgetCheck = input.kind === 'game' && input.virtualEntryHtml === undefined;

  const resolveBundledAssetPath = async (assetId: string, versionId: string): Promise<string | null> => {
    const key = `${assetId}/${versionId}`;
    const existing = bundledAssets.get(key);
    if (existing) return existing.file;

    let resolved;
    try {
      resolved = await getAssetLibrary().resolve({ assetId, versionId });
    } catch {
      return null;
    }
    const rawBytes = await readFile(resolved.filename).catch(() => null);
    if (!rawBytes) return null;
    originalBytes += rawBytes.length;

    const rawExt = path.extname(resolved.version.filename || '') || MIME_EXTENSIONS[resolved.version.mimeType || ''] || '';
    const safeRawExt = /^\.[A-Za-z0-9]{1,10}$/.test(rawExt) ? rawExt.toLowerCase() : '';
    let bytes: Buffer;
    let safeExt: string;
    if (safeRawExt === '.glb' || resolved.version.mimeType === 'model/gltf-binary') {
      const optimized = await optimizeGlbTexturesForPublish(rawBytes);
      bytes = optimized.data;
      safeExt = '.glb';
      if (optimized.optimized) optimizedGlbCount++;
    } else {
      const optimized = await maybeCompressRasterForPublish(
        resolved.filename,
        rawBytes,
        safeRawExt,
        resolved.version.mimeType,
      );
      bytes = optimized.data;
      safeExt = optimized.ext;
      if (optimized.optimized) optimizedRasterCount++;
    }

    totalBytes += bytes.length;
    if (!deferGameBudgetCheck && (rawFiles.length + bundledAssets.size >= MAX_PUBLISH_FILES || totalBytes > maxBytes)) {
      throw new Error(`INVALID_ARGUMENT: Bundled publication exceeds ${maxBytes / (1024 * 1024)} MiB limit`);
    }
    if (deferGameBudgetCheck && (rawFiles.length + bundledAssets.size >= MAX_RAW_GAME_FILES || totalBytes > MAX_RAW_COLLECT_BYTES)) {
      throw new Error(`INVALID_ARGUMENT: Bundled publication exceeds ${MAX_RAW_COLLECT_BYTES / (1024 * 1024)} MiB raw limit`);
    }

    let targetPath = `_shared-assets/${assetId}-${versionId}${safeExt}`;
    let collisionIndex = 1;
    while (knownPaths.has(targetPath)) {
      targetPath = `_shared-assets/${assetId}-${versionId}-${collisionIndex++}${safeExt}`;
    }
    knownPaths.add(targetPath);
    bundledAssets.set(key, { file: targetPath, data: bytes });
    return targetPath;
  };

  const stagedFiles: StagedPublishFile[] = [];
  const unresolvedLocalAssetRefs: string[] = [];
  for (const file of rawFiles) {
    if (!REWRITABLE_TEXT_FILE.test(file.path)) {
      let data = file.data;
      if (/\.glb$/i.test(file.path)) {
        const optimized = await optimizeGlbTexturesForPublish(file.data);
        data = optimized.data;
        if (optimized.optimized) optimizedGlbCount++;
      }
      totalBytes += data.length;
      if (!deferGameBudgetCheck && totalBytes > maxBytes) {
        throw new Error(`INVALID_ARGUMENT: Publication exceeds ${maxBytes / (1024 * 1024)} MiB limit`);
      }
      stagedFiles.push({ file: file.path, data });
      continue;
    }
    let text = file.data.toString('utf8');
    // Runtime URL strings in JS/JSON (fetch, GLTFLoader, TextureLoader, Audio, img.src)
    // resolve against document.baseURI (entryPath), whereas HTML/CSS/SVG/webmanifest resolve against file.path.
    const runtimeBasePath = DOCUMENT_RELATIVE_URL_FILE.test(file.path) ? input.entryPath : file.path;

    const assetMatches = [...text.matchAll(ASSET_MEDIA_REF)];
    if (assetMatches.length > 0) {
      const replacements = new Map<string, string>();
      for (const match of assetMatches) {
        const full = match[0];
        if (replacements.has(full)) continue;
        const bundledPath = await resolveBundledAssetPath(match[1], match[2]);
        if (bundledPath) {
          replacements.set(full, relativePosixPath(runtimeBasePath, bundledPath));
        } else if (unresolvedLocalAssetRefs.length < 10) {
          unresolvedLocalAssetRefs.push(`${file.path}: ${full}`);
        }
      }
      if (replacements.size > 0) {
        text = text.replace(ASSET_MEDIA_REF, matched => replacements.get(matched) ?? matched);
      }
    }

    if (input.kind === 'game') {
      text = text.replace(GAME_PLAY_REF, (matched, rawGameId: string, relSuffix: string) => {
        try {
          if (decodeURIComponent(rawGameId) !== input.targetId) return matched;
        } catch {
          return matched;
        }
        const cleanTarget = relSuffix.replace(/[?#].*$/, '');
        const suffix = relSuffix.slice(cleanTarget.length);
        const basePath = JS_MODULE_FILE.test(file.path) && JS_MODULE_FILE.test(cleanTarget)
          ? file.path
          : runtimeBasePath;
        return `${relativePosixPath(basePath, cleanTarget)}${suffix}`;
      });
    } else if (input.kind === 'design') {
      text = text.replace(DESIGN_RAW_REF, (matched, rawDesignId: string, relSuffix: string) => {
        try {
          if (decodeURIComponent(rawDesignId) !== input.targetId) return matched;
        } catch {
          return matched;
        }
        const cleanTarget = relSuffix.replace(/[?#].*$/, '');
        const suffix = relSuffix.slice(cleanTarget.length);
        const basePath = JS_MODULE_FILE.test(file.path) && JS_MODULE_FILE.test(cleanTarget)
          ? file.path
          : runtimeBasePath;
        return `${relativePosixPath(basePath, cleanTarget)}${suffix}`;
      });
    }

    const nextBuf = Buffer.from(text, 'utf8');
    totalBytes += nextBuf.length;
    if (!deferGameBudgetCheck && totalBytes > maxBytes) {
      throw new Error(`INVALID_ARGUMENT: Publication exceeds ${maxBytes / (1024 * 1024)} MiB limit`);
    }
    stagedFiles.push({ file: file.path, data: nextBuf });
  }

  for (const bundled of bundledAssets.values()) {
    stagedFiles.push(bundled);
  }
  stagedFiles.sort((a, b) => a.file.localeCompare(b.file));

  let finalFiles = stagedFiles;
  let optimization: WebPublishOptimizationSummary | undefined;
  let extraAdvisories: string[] = [];

  if (input.kind === 'game' && input.virtualEntryHtml === undefined) {
    const optResult = await optimizeGamePublishBundle({
      entryPath: input.entryPath,
      files: stagedFiles,
      originalBytes,
      originalFileCount: rawFiles.length + bundledAssets.size,
      optimizedGlbCount,
      optimizedRasterCount,
      maxFiles: MAX_PUBLISH_FILES,
      maxBytes,
    });
    finalFiles = optResult.files;
    totalBytes = optResult.totalBytes;
    optimizedRasterCount = optResult.optimizedRasterCount;
    optimization = optResult.optimization;
    extraAdvisories = optResult.advisories;

    if (finalFiles.length > MAX_PUBLISH_FILES) {
      throw new Error(`INVALID_ARGUMENT: Publication exceeds ${MAX_PUBLISH_FILES} files limit`);
    }
    if (totalBytes > maxBytes) {
      throw new Error(`INVALID_ARGUMENT: Publication exceeds ${maxBytes / (1024 * 1024)} MiB limit`);
    }
  }

  if (input.kind === 'game') {
    const gameMeta = input.virtualEntryHtml === undefined ? await readLocalGameMetadata(input.sourcePath) : {};

    // Open Graph and Twitter Card unfurlers require absolute HTTPS image URLs.
    // Relative local cover paths have no stable public origin at bundle time, so fall back to the default card image.
    const resolveCoverOgImage = (): string => {
      for (const rawCandidate of [gameMeta.cover, input.coverImage]) {
        const httpsUrl = normalizeSafeOgImage(rawCandidate);
        if (httpsUrl) return httpsUrl;
      }
      return DEFAULT_SOCIAL_IMAGE_URL;
    };

    const ogImage = resolveCoverOgImage();
    const entryIdx = finalFiles.findIndex(item => item.file === input.entryPath);
    if (entryIdx >= 0) {
      const prevEntry = finalFiles[entryIdx];
      const nextHtml = injectGameShareMetadata(prevEntry.data.toString('utf8'), {
        title: gameMeta.title || input.title,
        fallbackTitle: input.targetId,
        description: gameMeta.description || input.description,
        ogImage,
        product,
      });
      const nextEntryBuf = Buffer.from(nextHtml, 'utf8');
      const delta = nextEntryBuf.length - prevEntry.data.length;
      if (delta !== 0 && totalBytes + delta <= maxBytes) {
        finalFiles = finalFiles.map((item, idx) => (idx === entryIdx ? { file: item.file, data: nextEntryBuf } : item));
        totalBytes += delta;
      }
    }

    if (optimization) {
      optimization = {
        ...optimization,
        optimizedFileCount: finalFiles.length,
        optimizedBytes: totalBytes,
        savedBytes: Math.max(0, originalBytes - totalBytes),
      };
    }
  }

  const hash = createHash('sha256');
  for (const file of finalFiles) {
    const digest = createHash('sha256').update(file.data).digest('hex');
    hash.update(`${file.file}:${digest}\n`);
  }

  const topFiles = [...finalFiles]
    .sort((a, b) => b.data.length - a.data.length)
    .slice(0, 5)
    .map(item => ({ file: item.file, bytes: item.data.length }));
  const advisories: string[] = [...extraAdvisories];
  if (unresolvedLocalAssetRefs.length > 0) {
    advisories.push(
      `Unresolved local asset URLs were not bundled and will fail on cloud share pages: ${unresolvedLocalAssetRefs.join(', ')}.`,
    );
  }
  if (advisories.length === 0 && totalBytes > 15 * 1024 * 1024) {
    advisories.push(`Bundle is ${(totalBytes / (1024 * 1024)).toFixed(2)} MiB; consider downscaling oversized textures or lazy-loading secondary assets for faster cold starts.`);
  }
  const savedBytes = Math.max(0, originalBytes - totalBytes);

  const built: PublishBundle = {
    kind: input.kind,
    targetId: input.targetId,
    entryPath: input.entryPath,
    files: finalFiles,
    fileCount: finalFiles.length,
    totalBytes,
    bundledAssetCount: bundledAssets.size,
    ...(optimization ? { optimization } : {}),
    contentFingerprint: hash.digest('hex'),
    sizeBreakdown: {
      originalBytes,
      totalBytes,
      savedBytes,
      optimizedGlbCount,
      optimizedRasterCount,
      topFiles,
      advisories,
    },
  };

  if (cacheKey) {
    if (bundleCache.size >= BUNDLE_CACHE_MAX_ENTRIES) {
      const oldestKey = bundleCache.keys().next().value;
      if (oldestKey !== undefined) bundleCache.delete(oldestKey);
    }
    bundleCache.set(cacheKey, { expiresAt: Date.now() + BUNDLE_CACHE_TTL_MS, value: built });
  }

  return built;
}

/**
 * Stages files into a fresh temporary directory using exclusive (`wx`) writes
 * and verifies filesystem inode identity to reject path escapes or symlink aliasing.
 */
export async function stagePublishFiles(directory: string, files: readonly StagedPublishFile[]): Promise<void> {
  const directories = new Map<string, string>();
  const checkedPaths = new Set<string>();
  for (const file of files) {
    const target = path.resolve(directory, file.file);
    const relative = path.relative(directory, target);
    if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error('INVALID_ARGUMENT: Staged publish file escapes temporary directory');
    }
    const parts = relative.split(path.sep);
    let parent = directory;
    for (const part of parts.slice(0, -1)) {
      parent = path.join(parent, part);
      if (checkedPaths.has(parent)) continue;
      await mkdir(parent, { recursive: true });
      const identity = await stat(parent);
      const key = `${identity.dev}:${identity.ino}`;
      const previous = directories.get(key);
      if (previous !== undefined && previous !== parent) {
        throw new Error('DEPLOY_FAILED: Filesystem could not preserve distinct publish paths');
      }
      directories.set(key, parent);
      checkedPaths.add(parent);
    }
    await writeFile(target, file.data, { flag: 'wx' });
  }
}
