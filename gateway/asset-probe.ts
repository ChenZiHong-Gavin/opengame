import { spawn } from 'node:child_process';
import { open, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { crc32, inflate } from 'node:zlib';
import { execute, pluginRoot } from '../hyperframes.ts';
import { verificationBinaries } from '../scripts/verify-export.ts';
import { requireNativeRuntime } from '../scripts/npm-runtime.mjs';
import { inspectGlb } from '../scripts/game-glb-inspect.mjs';
import { MAX_ASSET_BYTES } from '../shared/asset-limits.ts';
import type { AssetModality } from '../shared/asset-library.ts';

const WAVEFORM_BARS = 128;
const MAX_PCM_BYTES = 8 * 1024 * 1024;

/** Extract a normalized 128-bar audio amplitude envelope (6..96) from decoded mono PCM. */
async function extractAudioWaveform(ffmpeg: string, file: string, streamIndex: number, barCount = WAVEFORM_BARS): Promise<number[] | undefined> {
  try {
    const pcm = await new Promise<Buffer>((resolve, reject) => {
      const child = spawn(ffmpeg, [
        '-v', 'error', '-i', file, '-map', `0:${streamIndex}`,
        '-ac', '1', '-ar', '4000', '-f', 's16le', '-',
      ], { cwd: path.dirname(file), stdio: ['ignore', 'pipe', 'ignore'] });
      const chunks: Buffer[] = [];
      let total = 0;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; child.kill('SIGKILL'); reject(new Error('waveform timeout')); }
      }, 15_000);
      child.stdout.on('data', (chunk: Buffer) => {
        if (total >= MAX_PCM_BYTES) return;
        const remaining = MAX_PCM_BYTES - total;
        chunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
        total += Math.min(chunk.length, remaining);
      });
      child.once('error', error => { clearTimeout(timer); if (!settled) { settled = true; reject(error); } });
      child.once('close', code => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        if (code !== 0 || total < 4) reject(new Error('waveform empty'));
        else resolve(Buffer.concat(chunks, total));
      });
    });
    const sampleCount = Math.floor(pcm.length / 2);
    if (sampleCount < 2) return undefined;
    const raw: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const start = Math.floor((i * sampleCount) / barCount);
      const end = Math.max(start + 1, Math.floor(((i + 1) * sampleCount) / barCount));
      let sumSq = 0;
      let peak = 0;
      const count = Math.max(1, end - start);
      for (let j = start; j < end && j < sampleCount; j++) {
        const sample = Math.abs(pcm.readInt16LE(j * 2)) / 32768;
        sumSq += sample * sample;
        if (sample > peak) peak = sample;
      }
      const rms = Math.sqrt(sumSq / count);
      raw.push(rms * 0.7 + peak * 0.3);
    }
    const maxVal = Math.max(...raw, 0.001);
    const normalized = raw.map(v => {
      const ratio = v / maxVal;
      return ratio < 0.045 ? 0 : Math.pow((ratio - 0.045) / 0.955, 0.88);
    });
    // Light 3-tap smoothing gives speech envelopes organic continuity without losing transients.
    return normalized.map((v, i) => {
      const prev = i > 0 ? normalized[i - 1] : v;
      const next = i < normalized.length - 1 ? normalized[i + 1] : v;
      const smooth = prev * 0.16 + v * 0.68 + next * 0.16;
      return Math.max(6, Math.min(96, Math.round(6 + smooth * 90)));
    });
  } catch {
    return undefined;
  }
}

/** Check local saving prerequisites before a generation can incur model usage. */
export async function requireLibraryMediaRuntime() {
  await requireNativeRuntime(pluginRoot, 'media');
  const binaries = verificationBinaries();
  for (const [name, binary] of Object.entries(binaries)) {
    try {
      const result = await execute(binary, ['-version'], pluginRoot, 5000);
      if (result.code) throw new Error('Media tool failed to start');
    } catch {
      throw new Error(`ASSET_MEDIA_RUNTIME_NOT_READY: ${name} is unavailable. Prepare this installation's media components, or configure HYPERFRAMES_FFMPEG_PATH and HYPERFRAMES_FFPROBE_PATH for a source checkout, then restart the service. No model request was made by this check.`);
    }
  }
  return binaries;
}

async function isGlbHeader(file: string, size: number): Promise<boolean> {
  if (size < 20) return false;
  const handle = await open(file, 'r');
  try {
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header, 0, 12, 0);
    return bytesRead === 12
      && header.toString('ascii', 0, 4) === 'glTF'
      && header.readUInt32LE(4) === 2
      && header.readUInt32LE(8) === size;
  } finally {
    await handle.close();
  }
}

const inflateAsync = promisify(inflate);
const MAX_STATIC_PNG_FAST_PROBE_BYTES = 64 * 1024 * 1024;
const MAX_STATIC_IMAGE_DIMENSION = 65_536;
const MAX_PNG_INFLATE_BYTES = 64 * 1024 * 1024;

type StaticImageProbeResult = {
  modality: 'image';
  mimeType: string;
  extension: string;
  bytes: number;
  width: number;
  height: number;
};

/** Sniff the first 8 bytes to avoid reading non-PNG media (MP4/WebM/MP3/WAV/JPEG/WebP/GIF/AVIF) into RAM. */
async function hasPngMagic(file: string, size: number): Promise<boolean> {
  if (size < 33) return false;
  const handle = await open(file, 'r');
  try {
    const header = Buffer.alloc(8);
    const { bytesRead } = await handle.read(header, 0, 8, 0);
    return bytesRead === 8
      && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47
      && header[4] === 0x0d && header[5] === 0x0a && header[6] === 0x1a && header[7] === 0x0a;
  } finally {
    await handle.close();
  }
}

function directPngSamplesPerPixel(colorType: number): number | undefined {
  // Direct sample formats (Grayscale, RGB, Gray+Alpha, RGBA): every filtered byte 0..255 is valid once
  // scanline filter bytes (0..4) and exact decompressed byte count are verified. Indexed PNGs (colorType=3)
  // defer to ffprobe/ffmpeg so palette index bounds are fully validated.
  switch (colorType) {
    case 0: return 1;
    case 2: return 3;
    case 4: return 2;
    case 6: return 4;
    default: return undefined;
  }
}

function validDirectPngBitDepth(colorType: number, bitDepth: number): boolean {
  switch (colorType) {
    case 0: return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8 || bitDepth === 16;
    case 2: case 4: case 6: return bitDepth === 8 || bitDepth === 16;
    default: return false;
  }
}

/**
 * Strict async pure-JS validation for canonical non-interlaced, non-animated, non-EXIF static PNGs.
 * Verifies every chunk CRC-32, IHDR invariants, exact IEND EOF, async zlib IDAT decompression to the
 * exact scanline byte length, and every scanline's filter byte (0..4).
 * All other formats (JPEG, WebP, GIF, AVIF, APNG, interlaced/indexed/EXIF PNG, or corrupt files)
 * return `undefined` and fall through to `ffprobe` + `ffmpeg -err_detect explode`.
 */
export async function probeStaticImageBuffer(buf: Buffer, bytes: number): Promise<StaticImageProbeResult | undefined> {
  if (
    buf.length < 33
    || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47
    || buf[4] !== 0x0d || buf[5] !== 0x0a || buf[6] !== 0x1a || buf[7] !== 0x0a
  ) return undefined;

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = -1;
  const idatChunks: Buffer[] = [];
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const crcOffset = dataStart + len;
    const chunkEnd = crcOffset + 4;
    if (chunkEnd > buf.length) return undefined;
    if (crc32(buf.subarray(offset + 4, crcOffset)) !== buf.readUInt32BE(crcOffset)) return undefined;
    if (offset === 8) {
      if (type !== 'IHDR' || len !== 13) return undefined;
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      const compression = buf[dataStart + 10];
      const filter = buf[dataStart + 11];
      const interlace = buf[dataStart + 12];
      // Require non-interlaced (`interlace === 0`) canonical direct-color PNG; interlaced/indexed defer to ffmpeg.
      if (
        !width || !height || width > MAX_STATIC_IMAGE_DIMENSION || height > MAX_STATIC_IMAGE_DIMENSION
        || !validDirectPngBitDepth(colorType, bitDepth)
        || compression !== 0 || filter !== 0 || interlace !== 0
      ) return undefined;
    } else if (type === 'eXIf' || type === 'acTL' || type === 'fcTL' || type === 'fdAT') {
      // Defer EXIF-oriented PNGs and APNG animations to ffprobe/ffmpeg.
      return undefined;
    } else if (type === 'IDAT') {
      if (len > 0) idatChunks.push(buf.subarray(dataStart, crcOffset));
    } else if (type === 'IEND') {
      if (len !== 0 || chunkEnd !== buf.length || !idatChunks.length) return undefined;
      const spp = directPngSamplesPerPixel(colorType);
      if (!spp) return undefined;
      const rowBytes = Math.ceil((width * spp * bitDepth) / 8);
      const stride = rowBytes + 1;
      const expectedBytes = stride * height;
      if (expectedBytes > MAX_PNG_INFLATE_BYTES) return undefined;
      try {
        const inflated = await inflateAsync(Buffer.concat(idatChunks), { maxOutputLength: MAX_PNG_INFLATE_BYTES });
        if (inflated.length !== expectedBytes) return undefined;
        for (let row = 0; row < height; row++) {
          if (inflated[row * stride] > 4) return undefined;
        }
      } catch {
        return undefined;
      }
      return { modality: 'image', mimeType: 'image/png', extension: 'png', bytes, width, height };
    }
    offset = chunkEnd;
  }
  return undefined;
}

/** Inspect and decode local media before accepting it into the reusable library. */
export async function probeLibraryMedia(file: string): Promise<{
  modality: AssetModality;
  mimeType: string;
  extension: string;
  bytes: number;
  width?: number;
  height?: number;
  duration?: number;
  waveform?: number[];
  result?: Record<string, unknown>;
}> {
  const info = await stat(file);
  if (!info.isFile() || !info.size || info.size > MAX_ASSET_BYTES) throw new Error('Asset must be a file of at most 500 MB');
  if (await isGlbHeader(file, info.size)) {
    const glbBytes = await readFile(file);
    let glb: Record<string, unknown>;
    try {
      glb = inspectGlb(glbBytes) as Record<string, unknown>;
    } catch (error) {
      throw new Error(`Invalid GLB 2 model: ${(error as Error).message}`);
    }
    return {
      modality: '3d',
      mimeType: 'model/gltf-binary',
      extension: 'glb',
      bytes: info.size,
      result: { glb },
    };
  }
  if (info.size <= MAX_STATIC_PNG_FAST_PROBE_BYTES && await hasPngMagic(file, info.size)) {
    const staticImage = await probeStaticImageBuffer(await readFile(file), info.size);
    if (staticImage) return staticImage;
  }
  await requireNativeRuntime(pluginRoot, 'media');
  const binaries = verificationBinaries();
  const result = await execute(binaries.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], path.dirname(file), 60_000);
  if (result.code) throw new Error('This file is not readable image, video, audio or GLB 3D media');
  const media = JSON.parse(result.stdout);
  const stream = media.streams?.find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic) ?? media.streams?.find((s: any) => s.codec_type === 'audio');
  if (!stream) throw new Error('Unsupported media type');
  const images: Record<string, [string, string]> = { png: ['image/png', 'png'], mjpeg: ['image/jpeg', 'jpg'], webp: ['image/webp', 'webp'], gif: ['image/gif', 'gif'], av1: ['image/avif', 'avif'] };
  const format = String(media.format?.format_name ?? '');
  // ffprobe reads AVIF through the ISO base media demuxer, so only the brand tells it from MP4.
  const avif = format.includes('mov') && /^avi[fs]$/.test(String(media.format?.tags?.major_brand ?? '').trim());
  const image = avif || /image2|_pipe|^gif$/.test(format) ? images[stream.codec_name] : undefined;
  const kind = image ?? (stream.codec_type === 'video' && format.includes('mov') ? ['video/mp4', 'mp4']
    : stream.codec_type === 'video' && /webm|matroska/.test(format) ? ['video/webm', 'webm']
    : stream.codec_type === 'audio' ? ({ wav: ['audio/wav', 'wav'], mp3: ['audio/mpeg', 'mp3'], ogg: ['audio/ogg', 'ogg'], flac: ['audio/flac', 'flac'], aac: ['audio/aac', 'aac'] } as Record<string, string[]>)[format]
      ?? (format.includes('mov') ? ['audio/mp4', 'm4a'] : /webm|matroska/.test(format) ? ['audio/webm', 'webm'] : undefined) : undefined);
  if (!kind || stream.codec_type === 'video' && !(stream.width > 0 && stream.height > 0)) throw new Error('Unsupported media type');
  const decoded = await execute(binaries.ffmpeg, ['-v', 'error', '-xerror', '-err_detect', 'explode', '-i', file, '-map', `0:${stream.index}`, stream.codec_type === 'video' ? '-frames:v' : '-frames:a', '1', '-f', 'null', '-'], path.dirname(file), 60_000);
  if (decoded.code) throw new Error('The media file could not be decoded');
  const waveform = stream.codec_type === 'audio' ? await extractAudioWaveform(binaries.ffmpeg, file, stream.index) : undefined;
  // Phone footage is stored sideways with a display matrix; players and ffmpeg turn it, so report the size it plays at.
  const turned = Math.abs(Number(stream.side_data_list?.find((data: any) => data.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  return { modality: kind[0].split('/')[0] as AssetModality, mimeType: kind[0], extension: kind[1], bytes: info.size,
    ...(stream.width ? { width: turned ? stream.height : stream.width, height: turned ? stream.width : stream.height } : {}),
    ...(!image && Number(media.format?.duration) > 0 ? { duration: Number(media.format.duration) } : {}),
    ...(waveform ? { waveform } : {}) };
}
