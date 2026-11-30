/**
 * TapTap store art, built in the browser from the game's own cover and metadata.
 * Sizes follow https://developer.taptap.cn/docs/store/release/publish/material/ (checked 2026-11-30):
 *  - icon: at least 512 × 512, square corners, no white, black or transparent background;
 *  - 16:9 image: at least 1920 × 1080, at most 4 MB, showing the game name clearly and no other slogans;
 *  - screenshots: at least 3 different ones, landscape ≥ 1280 × 720 or portrait ≥ 720 × 1280, at most 4 MB each.
 * The Mini Game material page is stricter (images under 2 MB), so every image is kept under 2 MB.
 *
 * Gameplay screenshots are not built here: for landscape games the Agent shoots them with openmotion_game_playtest
 * when the panel hands TapTap to it; portrait games still need the user's. The panel itself cannot: the game preview runs in a sandboxed frame it cannot read, and
 * the existing capture route (POST /motion-api/games/:id/capture-cover) overwrites the cover and only shoots
 * 1280 × 720. TODO(backend): a capture route that returns N gameplay frames at the game's orientation without
 * touching the cover, e.g. POST /motion-api/games/:id/capture-screenshots { count: 3, orientation } →
 * { screenshots: Array<{ url: string; width: number; height: number }> }. When it exists, add the frames here.
 */
import { formatBytes, zipStore, type GamePackageCheck, type GamePackageResult } from './gamePackage';

export const TAPTAP_ICON_SIZE = 512;
export const TAPTAP_PROMO = { width: 1920, height: 1080 } as const;
/** Mini Game material limit; the store page itself allows 4 MB. */
export const TAPTAP_IMAGE_LIMIT_BYTES = 2 * 1024 * 1024;
export const TAPTAP_SCREENSHOT_COUNT = 3;

export interface TaptapGameMeta {
  title: string;
  description: string;
  orientation?: 'portrait' | 'landscape';
}

/** Draws `source` into a width × height image (centre crop, like CSS object-fit: cover) on an opaque background. */
export type Rasterize = (source: ImageBitmap, width: number, height: number, type: 'image/png' | 'image/jpeg', quality?: number) => Promise<Blob>;

export interface TaptapStoreArtInput {
  gameId: string;
  /** Title shown in the Studio; the game's own metadata wins when it has one. */
  gameTitle: string;
  orientation?: 'portrait' | 'landscape';
  locale?: string;
  slug: string;
  fetchImpl?: typeof fetch;
  decode?: (blob: Blob) => Promise<ImageBitmap>;
  rasterize?: Rasterize;
  /** Classifies the icon's border pixels; defaults to a canvas read of the built icon. */
  iconEdges?: (icon: Blob) => Promise<IconEdge>;
}

/** What the icon's outer border mostly is. TapTap rejects white, black and transparent backgrounds. */
export type IconEdge = 'white' | 'black' | 'transparent' | 'art';

/** Classifies RGBA border pixels: a background counts when over 60% of them are near-white, near-black or transparent. */
const ICON_EDGE_PROBLEM: Record<Exclude<IconEdge, 'art'>, string> = {
  white: 'The icon edges are mostly white; TapTap rejects white backgrounds, so use a cover with art to the edges',
  black: 'The icon edges are mostly black; TapTap rejects black backgrounds, so use a cover with art to the edges',
  transparent: 'The icon edges are mostly transparent; TapTap rejects transparent backgrounds, so use a cover with art to the edges',
};

export function classifyEdge(pixels: Uint8ClampedArray): IconEdge {
  let white = 0, black = 0, clear = 0;
  const total = pixels.length / 4;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
    if (a < 32) clear += 1;
    else if (r > 235 && g > 235 && b > 235) white += 1;
    else if (r < 20 && g < 20 && b < 20) black += 1;
  }
  if (clear / total > 0.6) return 'transparent';
  if (white / total > 0.6) return 'white';
  if (black / total > 0.6) return 'black';
  return 'art';
}

const canvasIconEdges = async (icon: Blob): Promise<IconEdge> => {
  const bitmap = await createImageBitmap(icon);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  if (!context) return 'art';
  context.drawImage(bitmap, 0, 0);
  const band = Math.max(4, Math.round(bitmap.width / 32));
  const { width, height } = bitmap;
  const parts = [context.getImageData(0, 0, width, band), context.getImageData(0, height - band, width, band), context.getImageData(0, 0, band, height), context.getImageData(width - band, 0, band, height)];
  const pixels = new Uint8ClampedArray(parts.reduce((sum, part) => sum + part.data.length, 0));
  let at = 0;
  for (const part of parts) { pixels.set(part.data, at); at += part.data.length; }
  return classifyEdge(pixels);
};

/** Symbols TapTap allows in a game name: ：，？！~ - · (plus letters, digits and spaces). */
export function taptapTitleProblem(title: string): string[] {
  const bad = new Set<string>();
  for (const char of title) if (!/[\p{L}\p{N}\s：，？！~\-·]/u.test(char)) bad.add(char);
  return [...bad];
}

/** Source rectangle for a centre crop of a sw × sh image into a dw × dh frame. */
export function coverCrop(sw: number, sh: number, dw: number, dh: number) {
  const scale = Math.max(dw / sw, dh / sh);
  const w = dw / scale;
  const h = dh / scale;
  return { sx: (sw - w) / 2, sy: (sh - h) / 2, sw: w, sh: h };
}

export function screenshotSize(orientation?: 'portrait' | 'landscape') {
  return orientation === 'portrait' ? { width: 720, height: 1280 } : { width: 1280, height: 720 };
}

/** Prefers the user's language, then Chinese (TapTap China), then the default text. */
export function pickGameText(card: { title?: string; description?: string; i18n?: Record<string, { title?: string; description?: string }> }, locale: string | undefined, fallbackTitle: string): { title: string; description: string } {
  const localized = (locale && card.i18n?.[locale]) || card.i18n?.['zh-CN'];
  return {
    title: (localized?.title || card.title || fallbackTitle).trim(),
    description: (localized?.description || card.description || '').trim(),
  };
}

const canvasRasterize: Rasterize = async (source, width, height, type, quality) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available');
  // The cover stretched to the full frame underneath, so the image is never transparent behind the cropped art.
  context.drawImage(source, 0, 0, width, height);
  const crop = coverCrop(source.width, source.height, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, width, height);
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not encode the image'))), type, quality));
};

async function underLimit(make: (quality: number) => Promise<Blob>): Promise<Blob> {
  let blob = await make(0.9);
  for (const quality of [0.8, 0.7, 0.6]) {
    if (blob.size <= TAPTAP_IMAGE_LIMIT_BYTES) break;
    blob = await make(quality);
  }
  return blob;
}

function storeText(meta: TaptapGameMeta, orientation?: 'portrait' | 'landscape') {
  const shot = screenshotSize(orientation);
  return [
    `游戏名称 / Game name:\n${meta.title}`,
    `简介 / Description:\n${meta.description || '（请补写简介 / Write a description）'}`,
    [
      '上传清单 / Checklist:',
      `- 图标 icon-512.png → 商店资料 · 图标 (≥ 512×512)`,
      `- 16:9 宣传图 promo-1920x1080.jpg → 商店资料 · 16:9 宣传图 (≥ 1920×1080)`,
      orientation === 'portrait'
        ? `- 游戏截图：自己在预览里截至少 ${TAPTAP_SCREENSHOT_COUNT} 张不同的实机截图，竖版 ≥ ${shot.width}×${shot.height}，方向一致，每张 < 2 MB`
        : `- 游戏截图：对话里的 Agent 会截 ${TAPTAP_SCREENSHOT_COUNT} 张不同的实机截图并上传（横版 ≥ ${shot.width}×${shot.height}，每张 < 2 MB）；不用 Agent 发布时自己截`,
      '- 简介重点放在前 50 字；不要与「开发者的话」雷同',
      `- 上传 H5 包时屏幕方向选：${orientation === 'portrait' ? '竖屏 (1)' : '横屏 (0)'}`,
      '规则原文 / Rules: https://developer.taptap.cn/docs/store/release/publish/material/',
    ].join('\n'),
  ].join('\n\n') + '\n';
}

/** Builds the TapTap store art zip: icon, 16:9 image and the store text. */
export async function buildTaptapStoreArt(input: TaptapStoreArtInput): Promise<GamePackageResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const decode = input.decode ?? (blob => createImageBitmap(blob));
  const rasterize = input.rasterize ?? canvasRasterize;
  const base = `/motion-api/games/${encodeURIComponent(input.gameId)}`;

  let card: { title?: string; description?: string; cover?: string | null; orientation?: 'portrait' | 'landscape'; i18n?: Record<string, { title?: string; description?: string }> } = {};
  try {
    const res = await fetchImpl(base, { cache: 'no-store' });
    if (res.ok) card = await res.json();
  } catch { /* fall back to the Studio title and the default cover path */ }
  const text = pickGameText(card, input.locale, input.gameTitle);
  const orientation = input.orientation ?? card.orientation;
  const meta: TaptapGameMeta = { ...text, orientation };

  const coverUrl = card.cover && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(card.cover)
    ? (card.cover.startsWith('/') ? card.cover.replace(/^\/api\//, '/motion-api/') : `${base}/play/${card.cover}`)
    : `${base}/play/assets/cover.png`;
  const coverRes = await fetchImpl(coverUrl, { cache: 'no-store' });
  if (!coverRes.ok) throw new Error('The game has no cover yet; capture one first');
  const cover = await decode(await coverRes.blob());

  const icon = await rasterize(cover, TAPTAP_ICON_SIZE, TAPTAP_ICON_SIZE, 'image/png');
  const edge = await (input.iconEdges ?? canvasIconEdges)(icon).catch((): IconEdge => 'art');
  const promo = await underLimit(quality => rasterize(cover, TAPTAP_PROMO.width, TAPTAP_PROMO.height, 'image/jpeg', quality));
  const files = [
    { name: 'icon-512.png', data: new Uint8Array(await icon.arrayBuffer()) },
    { name: 'promo-1920x1080.jpg', data: new Uint8Array(await promo.arrayBuffer()) },
    { name: 'store-text.txt', data: storeText(meta, orientation) },
  ];
  const data = zipStore(files);

  const shot = screenshotSize(orientation);
  const badSymbols = taptapTitleProblem(meta.title);
  const upscaled = cover.width < TAPTAP_PROMO.width || cover.height < TAPTAP_PROMO.height;
  const checks: GamePackageCheck[] = [
    icon.size > TAPTAP_IMAGE_LIMIT_BYTES
      ? { label: 'Icon', value: '{size} · over 2 MB', vars: { size: formatBytes(icon.size) }, tone: 'fail' }
      : edge !== 'art'
        ? { label: 'Icon', value: ICON_EDGE_PROBLEM[edge], tone: 'warn', notice: true }
        : { label: 'Icon', value: '{size} · 512 × 512 PNG, square corners, cover colour behind the art', vars: { size: formatBytes(icon.size) }, tone: 'ok' },
    { label: '16:9 image', value: '{size} · 1920 × 1080 JPEG', vars: { size: formatBytes(promo.size) }, tone: promo.size <= TAPTAP_IMAGE_LIMIT_BYTES ? 'ok' : 'fail' },
    { label: 'Name on the 16:9 image', value: 'TapTap asks for the game name to show clearly and no other slogans; check the cover', tone: 'warn', notice: true },
    upscaled
      ? { label: 'Cover', value: 'The cover is {width} × {height}; scaled up, so check it is sharp enough', vars: { width: cover.width, height: cover.height }, tone: 'warn', notice: true }
      : { label: 'Cover', value: '{width} × {height}', vars: { width: cover.width, height: cover.height }, tone: 'ok' },
    badSymbols.length
      ? { label: 'Game name', value: 'TapTap does not allow {symbols} in the name', vars: { symbols: badSymbols.join(' ') }, tone: 'warn', notice: true }
      : { label: 'Game name', value: '{title}', vars: { title: meta.title }, tone: 'ok' },
    meta.description
      ? { label: 'Description', value: 'Copied into store-text.txt; keep the key point in the first 50 characters', tone: 'ok' }
      : { label: 'Description', value: 'The game has no description; write one in store-text.txt', tone: 'warn', notice: true },
    orientation === 'portrait'
      ? { label: 'Screenshots', value: 'Not built: take {count} different gameplay screenshots, {width} × {height} or larger', vars: { count: TAPTAP_SCREENSHOT_COUNT, width: shot.width, height: shot.height }, tone: 'warn', notice: true }
      : { label: 'Screenshots', value: 'Not in this zip: the Agent takes {count} gameplay screenshots in the conversation', vars: { count: TAPTAP_SCREENSHOT_COUNT }, tone: 'ok' },
  ];
  return { fileName: `${input.slug}-taptap-store-art.zip`, bytes: data.length, checks, blob: new Blob([data], { type: 'application/zip' }) };
}
