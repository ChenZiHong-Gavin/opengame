/** Managed isolated CODEX_HOME, auto-approval sandbox escalation guard, assistant host-path sanitizer, and transient routing error helpers for Super Agent. */
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, readFile, readlink, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assetMediaUrl, parseLibraryAssetRef } from '../shared/asset-library.ts';

export const PRESERVED_CODEX_CONFIG_KEYS = [
  'openai_base_url',
  'chatgpt_base_url',
  'model_catalog_json',
  'model_provider',
  'model',
  'model_reasoning_effort',
  'model_verbosity',
  'model_context_window',
  'model_auto_compact_token_limit',
  'preferred_auth_method',
  'forced_login_method',
  'forced_chatgpt_workspace_id',
  'cli_auth_credentials_store',
  'oss_provider',
  'wire_api',
] as const;

const PRESERVED_TOP_LEVEL_KEYS = new Set<string>(PRESERVED_CODEX_CONFIG_KEYS);

export const ISOLATED_CODEX_FEATURES_BLOCK = [
  '[features]',
  'computer_use = false',
  'memories = false',
  'plugins = false',
  'apps = false',
  'browser_use = false',
  'browser_use_external = false',
  'browser_use_full_cdp_access = false',
  'in_app_browser = false',
  'in_app_local_automation = false',
  'view_image = true',
].join('\n');

export const CODEX_TRANSIENT_ROUTING_ERROR_RE = /workspace routing discovery(?:\s+(?:failed|error|unavailable|timed?\s*out))?/i;

export function isTransientCodexRoutingError(error: unknown): boolean {
  const message = error instanceof Error
    ? error.message
    : typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : '';
  return CODEX_TRANSIENT_ROUTING_ERROR_RE.test(message);
}

export function shouldPreserveHostCodexHome(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.OPENMOTION_PRESERVE_CODEX_HOME?.trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

function stripTomlInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseTomlSectionHeader(trimmed: string): string | null {
  if (!trimmed.startsWith('[')) return null;
  const noComment = stripTomlInlineComment(trimmed).trim();
  if (noComment.startsWith('[[') && noComment.endsWith(']]')) {
    return noComment.slice(2, -2).trim();
  }
  if (noComment.startsWith('[') && noComment.endsWith(']')) {
    return noComment.slice(1, -1).trim();
  }
  return null;
}

function parseTomlKeySegments(raw: string): string[] | null {
  const input = raw.trim();
  if (!input) return null;
  const segments: string[] = [];
  let i = 0;
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i])) i += 1;
    if (i >= input.length) break;
    const ch = input[i];
    if (ch === '"') {
      let j = i + 1;
      let escaped = false;
      while (j < input.length) {
        if (escaped) escaped = false;
        else if (input[j] === '\\') escaped = true;
        else if (input[j] === '"') break;
        j += 1;
      }
      if (j >= input.length) return null;
      const rawQuoted = input.slice(i, j + 1);
      try {
        segments.push(JSON.parse(rawQuoted));
      } catch {
        segments.push(rawQuoted.slice(1, -1));
      }
      i = j + 1;
    } else if (ch === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) return null;
      segments.push(input.slice(i + 1, end));
      i = end + 1;
    } else {
      const start = i;
      while (i < input.length && /[A-Za-z0-9_-]/.test(input[i])) i += 1;
      if (i === start) return null;
      segments.push(input.slice(start, i));
    }
    while (i < input.length && /\s/.test(input[i])) i += 1;
    if (i < input.length) {
      if (input[i] !== '.') return null;
      i += 1;
      while (i < input.length && /\s/.test(input[i])) i += 1;
      if (i >= input.length) return null;
    }
  }
  return segments.length > 0 ? segments : null;
}

function splitTomlKeyValue(trimmedLine: string): { keyRaw: string; rhs: string } | null {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < trimmedLine.length; i += 1) {
    const ch = trimmedLine[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === '#') return null;
    else if (ch === '=') {
      const keyRaw = trimmedLine.slice(0, i).trim();
      if (!keyRaw) return null;
      return { keyRaw, rhs: trimmedLine.slice(i + 1) };
    }
  }
  return null;
}

function parseTomlStringValue(rawRhs: string): string | null {
  const value = stripTomlInlineComment(rawRhs).trim();
  if (!value) return null;
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      const parsed = JSON.parse(value);
      return typeof parsed === 'string' && parsed.trim() ? parsed : null;
    } catch {
      const inner = value.slice(1, -1);
      return inner.trim() ? inner : null;
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    const inner = value.slice(1, -1);
    return inner.trim() ? inner : null;
  }
  return null;
}

function formatTomlKeySegment(segment: string): string {
  return /^[A-Za-z0-9_-]+$/.test(segment) ? segment : JSON.stringify(segment);
}

function isPreservedCodexTable(header: string): boolean {
  const segments = parseTomlKeySegments(header);
  return Boolean(segments && segments[0] === 'model_providers');
}

function extractProfileTableName(header: string): string | null {
  const segments = parseTomlKeySegments(header);
  if (!segments || segments.length !== 2 || segments[0] !== 'profiles') return null;
  return segments[1] || null;
}

function updateTomlValueState(
  segment: string,
  state: { bracketDepth: number; braceDepth: number; tripleQuote: '"""' | "'''" | null },
) {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < segment.length; i += 1) {
    if (state.tripleQuote) {
      if (segment.startsWith(state.tripleQuote, i)) {
        state.tripleQuote = null;
        i += 2;
      } else if (state.tripleQuote === '"""' && segment[i] === '\\') {
        i += 1;
      }
      continue;
    }
    const ch = segment[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (segment.startsWith('"""', i)) {
      state.tripleQuote = '"""';
      i += 2;
      continue;
    }
    if (segment.startsWith("'''", i)) {
      state.tripleQuote = "'''";
      i += 2;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === '#') {
      break;
    } else if (ch === '[') {
      state.bracketDepth += 1;
    } else if (ch === ']') {
      state.bracketDepth = Math.max(0, state.bracketDepth - 1);
    } else if (ch === '{') {
      state.braceDepth += 1;
    } else if (ch === '}') {
      state.braceDepth = Math.max(0, state.braceDepth - 1);
    }
  }
}

function resolveRelativeCatalogLine(line: string, hostCodexHome?: string): string {
  if (!hostCodexHome) return line;
  const match = /^(\s*model_catalog_json\s*=\s*)(["'])(.+?)\2(\s*(?:#.*)?)$/.exec(line);
  if (!match) return line;
  const [, prefix, quote, capturedValue, suffix] = match;
  let rawValue = capturedValue;
  if (quote === '"') {
    try {
      const parsed = JSON.parse(`"${capturedValue}"`);
      if (typeof parsed === 'string') rawValue = parsed;
    } catch {
      /* keep raw */
    }
  }
  if (!rawValue || rawValue.startsWith('~') || path.isAbsolute(rawValue) || /^[A-Za-z]:[\\/]/.test(rawValue)) {
    return line;
  }
  const resolved = path.resolve(hostCodexHome, rawValue);
  const encoded = quote === '"'
    ? JSON.stringify(resolved)
    : `'${resolved.replace(/'/g, "''")}'`;
  return `${prefix}${encoded}${suffix}`;
}

/**
 * Build a minimal isolated Codex config.toml preserving only gateway/provider/model routing
 * settings (including top-level `profile` and its referenced `[profiles.<name>]` routing keys)
 * from the host config while stripping memories, desktop notify hooks, third-party plugins/MCP
 * servers, and explicitly disabling computer_use/browser/memory features.
 */
export function buildIsolatedCodexConfigToml(hostConfigRaw: string | null | undefined, hostCodexHome?: string): string {
  const topLevelLines: string[] = [];
  const providerSectionLines: string[] = [];
  const profileLinesByName = new Map<string, string[]>();
  let selectedProfileName: string | null = null;
  let selectedProfileLine: string | null = null;

  const appendProfileLine = (profileName: string, line: string) => {
    let bucket = profileLinesByName.get(profileName);
    if (!bucket) {
      bucket = [];
      profileLinesByName.set(profileName, bucket);
    }
    bucket.push(line);
  };

  if (typeof hostConfigRaw === 'string' && hostConfigRaw.trim()) {
    const lines = hostConfigRaw.split(/\r?\n/);
    let currentSection: string | null = null;
    let currentProfileName: string | null = null;
    let keepingCurrentKey = false;
    let keepingInlineProfileTarget: string | null = null;
    const valueState: { bracketDepth: number; braceDepth: number; tripleQuote: '"""' | "'''" | null } = {
      bracketDepth: 0,
      braceDepth: 0,
      tripleQuote: null,
    };

    const inMultilineValue = () =>
      valueState.bracketDepth > 0 || valueState.braceDepth > 0 || valueState.tripleQuote !== null;

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();

      if (inMultilineValue()) {
        updateTomlValueState(rawLine, valueState);
        if (currentSection === null) {
          if (keepingInlineProfileTarget) appendProfileLine(keepingInlineProfileTarget, rawLine);
          else if (keepingCurrentKey) topLevelLines.push(rawLine);
        } else if (currentProfileName !== null) {
          if (keepingCurrentKey) appendProfileLine(currentProfileName, rawLine);
        } else if (isPreservedCodexTable(currentSection)) {
          providerSectionLines.push(rawLine);
        }
        continue;
      }

      if (!trimmed || trimmed.startsWith('#')) {
        continue;
      }

      const header = parseTomlSectionHeader(trimmed);
      if (header !== null) {
        currentSection = header;
        currentProfileName = extractProfileTableName(currentSection);
        keepingCurrentKey = false;
        keepingInlineProfileTarget = null;
        if (isPreservedCodexTable(currentSection)) {
          if (providerSectionLines.length > 0 && providerSectionLines[providerSectionLines.length - 1] !== '') {
            providerSectionLines.push('');
          }
          providerSectionLines.push(rawLine);
        }
        continue;
      }

      if (currentSection === null) {
        const kv = splitTomlKeyValue(trimmed);
        if (!kv) {
          keepingCurrentKey = false;
          keepingInlineProfileTarget = null;
          continue;
        }
        const segments = parseTomlKeySegments(kv.keyRaw);
        updateTomlValueState(kv.rhs, valueState);
        if (!segments) {
          keepingCurrentKey = false;
          keepingInlineProfileTarget = null;
          continue;
        }
        if (segments.length === 1 && segments[0] === 'profile') {
          const parsedProfile = parseTomlStringValue(kv.rhs);
          if (parsedProfile) {
            selectedProfileName = parsedProfile;
            selectedProfileLine = rawLine;
          }
          keepingCurrentKey = false;
          keepingInlineProfileTarget = null;
          continue;
        }
        if (segments.length === 3 && segments[0] === 'profiles' && PRESERVED_TOP_LEVEL_KEYS.has(segments[2])) {
          const normalizedLine = `${segments[2]} =${kv.rhs}`;
          appendProfileLine(
            segments[1],
            segments[2] === 'model_catalog_json' ? resolveRelativeCatalogLine(normalizedLine, hostCodexHome) : normalizedLine,
          );
          keepingCurrentKey = false;
          keepingInlineProfileTarget = segments[1];
          continue;
        }
        keepingInlineProfileTarget = null;
        keepingCurrentKey = (segments.length === 1 && PRESERVED_TOP_LEVEL_KEYS.has(segments[0]))
          || segments[0] === 'model_providers';
        if (keepingCurrentKey) {
          topLevelLines.push(
            segments.length === 1 && segments[0] === 'model_catalog_json'
              ? resolveRelativeCatalogLine(rawLine, hostCodexHome)
              : rawLine,
          );
        }
      } else if (currentProfileName !== null) {
        const kv = splitTomlKeyValue(trimmed);
        if (!kv) {
          keepingCurrentKey = false;
          continue;
        }
        const segments = parseTomlKeySegments(kv.keyRaw);
        updateTomlValueState(kv.rhs, valueState);
        keepingCurrentKey = Boolean(segments && segments.length === 1 && PRESERVED_TOP_LEVEL_KEYS.has(segments[0]));
        if (keepingCurrentKey && segments) {
          appendProfileLine(
            currentProfileName,
            segments[0] === 'model_catalog_json' ? resolveRelativeCatalogLine(rawLine, hostCodexHome) : rawLine,
          );
        }
      } else if (isPreservedCodexTable(currentSection)) {
        const eqIdx = rawLine.indexOf('=');
        if (eqIdx >= 0) {
          updateTomlValueState(rawLine.slice(eqIdx + 1), valueState);
        }
        providerSectionLines.push(rawLine);
      } else {
        const eqIdx = rawLine.indexOf('=');
        if (eqIdx >= 0) {
          updateTomlValueState(rawLine.slice(eqIdx + 1), valueState);
        }
      }
    }
  }

  let selectedProfileSection: string | null = null;
  if (selectedProfileName && selectedProfileLine) {
    const selectedLines = profileLinesByName.get(selectedProfileName);
    if (selectedLines && selectedLines.length > 0) {
      topLevelLines.push(selectedProfileLine);
      selectedProfileSection = [
        `[profiles.${formatTomlKeySegment(selectedProfileName)}]`,
        ...selectedLines,
      ].join('\n');
    }
  }

  const sections: string[] = [
    '# Managed isolated Codex configuration generated by OpenMotion Super Agent.',
  ];
  if (topLevelLines.length > 0) {
    sections.push(topLevelLines.join('\n'));
  }
  if (selectedProfileSection) {
    sections.push(selectedProfileSection);
  }
  if (providerSectionLines.length > 0) {
    sections.push(providerSectionLines.join('\n').trim());
  }
  sections.push(ISOLATED_CODEX_FEATURES_BLOCK);
  return `${sections.join('\n\n')}\n`;
}

export interface PrepareManagedCodexHomeOptions {
  superAgentRoot: string;
  hostCodexHome?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Prepare `<superAgentRoot>/codex-home` for launching `codex app-server`.
 * Symlinks only `auth.json` (falling back to a 0600 copy on platforms without symlink rights)
 * and writes a minimal `config.toml` that preserves provider routing while excluding host
 * memories, AGENTS.md, plugins, and desktop automation features.
 * Returns `undefined` when `OPENMOTION_PRESERVE_CODEX_HOME=1` is set.
 */
export async function prepareManagedCodexHome(options: PrepareManagedCodexHomeOptions): Promise<string | undefined> {
  const env = options.env ?? process.env;
  if (shouldPreserveHostCodexHome(env)) {
    return undefined;
  }

  const managedDir = path.join(options.superAgentRoot, 'codex-home');
  await mkdir(managedDir, { recursive: true, mode: 0o700 });

  const envCodexHome = env.CODEX_HOME?.trim();
  const defaultHostHome = path.join(os.homedir(), '.codex');
  let hostCodexHome = options.hostCodexHome?.trim() || envCodexHome || defaultHostHome;
  if (path.resolve(hostCodexHome) === path.resolve(managedDir)) {
    hostCodexHome = defaultHostHome;
  }

  const hostAuthPath = path.join(hostCodexHome, 'auth.json');
  const managedAuthPath = path.join(managedDir, 'auth.json');
  const hostAuthInfo = await stat(hostAuthPath).catch(() => null);

  if (hostAuthInfo?.isFile()) {
    let needsUpdate = true;
    const existing = await lstat(managedAuthPath).catch(() => null);
    if (existing?.isSymbolicLink()) {
      const currentTarget = await readlink(managedAuthPath).catch(() => null);
      if (currentTarget && path.resolve(managedDir, currentTarget) === path.resolve(hostAuthPath)) {
        needsUpdate = false;
      }
    }
    if (needsUpdate) {
      await rm(managedAuthPath, { force: true }).catch(() => {});
      try {
        await symlink(hostAuthPath, managedAuthPath);
      } catch {
        // Fallback for Windows environments without symlink privileges.
        await copyFile(hostAuthPath, managedAuthPath);
        await chmod(managedAuthPath, 0o600).catch(() => {});
      }
    }
  } else {
    await rm(managedAuthPath, { force: true }).catch(() => {});
  }

  const hostConfigRaw = await readFile(path.join(hostCodexHome, 'config.toml'), 'utf8').catch(() => null);
  const isolatedConfig = buildIsolatedCodexConfigToml(hostConfigRaw, hostCodexHome);
  const managedConfigPath = path.join(managedDir, 'config.toml');
  const existingConfig = await readFile(managedConfigPath, 'utf8').catch(() => null);
  if (existingConfig !== isolatedConfig) {
    const tmpPath = `${managedConfigPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tmpPath, isolatedConfig, { mode: 0o600, flag: 'wx' });
      await rename(tmpPath, managedConfigPath);
    } finally {
      await rm(tmpPath, { force: true }).catch(() => {});
    }
  }

  return managedDir;
}

export interface CodexAutoApprovalContext {
  workspaceRoot: string;
  chatWorkDir: string;
  explicitWorkingDir?: string;
  repoRoot?: string;
  protectedRoots?: readonly string[];
  itemFiles?: readonly string[];
  homeDir?: string;
}

export type CodexAutoApprovalDecision =
  | { allowed: true; reason?: undefined }
  | { allowed: false; reason: string };

export const BLOCKED_EXTERNAL_CLI_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /(?:^|[\s;|&(`'"=/\\])ego-browser(?=$|[\s;|&)`'"])/i, label: 'ego-browser CLI' },
  { re: /(?:^|[\s;|&(`'"=/\\])ego-lite(?=$|[\s;|&)`'"])/i, label: 'ego-lite browser CLI' },
  { re: /(?:^|[\s;|&(`'"=/\\])osascript(?=$|[\s;|&)`'"])/i, label: 'osascript desktop automation' },
  { re: /(?:^|[\s;|&(`'"=/\\])applescript(?=$|[\s;|&)`'"])/i, label: 'AppleScript desktop automation' },
  { re: /(?:^|[\s;|&(`'"=/\\])automator(?=$|[\s;|&)`'"])/i, label: 'Automator desktop automation' },
  { re: /\bQuickTime(?:\s+Player)?\b/i, label: 'QuickTime desktop application' },
  { re: /\bSystem\s+Events\b/i, label: 'macOS System Events automation' },
  { re: /(?:^|[\s;|&(`'"])(?:\/usr\/bin\/)?open\s+(?:-[a-zA-Z]+\s+)*-a\b/i, label: 'macOS desktop application launch (open -a)' },
  { re: /(?:^|[\s;|&(`'"])(?:\/usr\/bin\/)?open\s+[^\n;|&]*\.app\b/i, label: 'macOS desktop application launch' },
  { re: /(?:^|[\s;|&(`'"=/\\])(?:xdg-open|screencapture|cliclick|xdotool|ydotool|wmctrl)(?=$|[\s;|&)`'"])/i, label: 'external GUI/desktop CLI' },
];

export const BLOCKED_SENSITIVE_PATH_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /(?:^|[\s'"=:,;(<>\\\/])(?:\.agents[\\/]skills)(?=$|[\s'"=:,;()<>\\\/])/i, label: 'host ~/.agents/skills directory' },
  { re: /(?:^|[\s'"=:,;(<>\\\/])(?:\.codex(?:[\\/](?:memories|auth\.json|config\.toml|plugins|skills|AGENTS\.md|sessions))?)(?=$|[\s'"=:,;()<>\\\/])/i, label: 'host ~/.codex directory' },
  { re: /(?:^|[\s'"=:,;(<>\\\/])(?:\.openmotion-bridge(?:[\\/](?:config\.json|machine-id|super-agent))?)(?=$|[\s'"=:,;()<>\\\/])/i, label: 'OpenMotion bridge config directory' },
  { re: /(?:^|[\s'"=:,;(<>\\\/])(?:\.(?:claude|ssh|aws|gnupg|netrc))(?=$|[\s'"=:,;()<>\\\/])/i, label: 'host credentials/agent config directory' },
  { re: /super-agent[\\/]codex-home(?=$|[\s'"=:,;()<>\\\/])/i, label: 'managed codex-home directory' },
  { re: /(?:^|[\s'"=:,;(<>])\/etc\/(?:passwd|shadow|sudoers)(?=$|[\s'"=:,;()<>])/i, label: 'system credential file' },
];

export const SYSTEM_READONLY_PATH_RE = /^\/(?:dev\/(?:null|stdout|stderr|stdin|zero|urandom)|(?:usr\/(?:local\/)?)?s?bin\/|opt\/homebrew\/bin\/)/;
export const WRITE_TARGET_CONTEXT_RE = /(?:>>?|\b(?:tee|rm|mv|cp|chmod|chown|ln|touch|mkdir|rmdir|truncate)\b|\bsed\s+-i\b)/i;

function resolveCanonicalPath(target: string): string {
  const normalized = path.resolve(target);
  try {
    return realpathSync(normalized);
  } catch {
    // Walk up to the nearest existing ancestor so symlinked parents (e.g. /var -> /private/var) canonicalize consistently.
    let current = normalized;
    const suffix: string[] = [];
    while (true) {
      const parent = path.dirname(current);
      if (parent === current) return normalized;
      suffix.unshift(path.basename(current));
      current = parent;
      try {
        return path.join(realpathSync(current), ...suffix);
      } catch {
        /* keep walking up */
      }
    }
  }
}

function isSameOrSubpath(candidate: string, root: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function normalizePathVariants(target: string): string[] {
  const resolved = path.resolve(target);
  const canonical = resolveCanonicalPath(resolved);
  return canonical === resolved ? [resolved] : [resolved, canonical];
}

function checkTargetPathAllowed(
  rawTarget: string,
  baseDir: string,
  state: {
    allowedRoots: string[][];
    protectedRoots: string[][];
    blockedRepoRoots: string[] | null;
    homeDir: string;
  },
  options: { allowSystemBinary?: boolean } = {},
): CodexAutoApprovalDecision {
  const trimmed = rawTarget.trim().replace(/^['"]|['"]$/g, '');
  if (!trimmed) return { allowed: true };

  for (const { re, label } of BLOCKED_SENSITIVE_PATH_PATTERNS) {
    if (re.test(trimmed)) {
      return { allowed: false, reason: `Blocked access to ${label}.` };
    }
  }

  let expanded = trimmed;
  if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = path.join(state.homeDir, expanded.slice(1));
  } else if (/^\$(?:\{HOME\}|HOME)(?:[\\/]|$)/.test(expanded)) {
    expanded = path.join(state.homeDir, expanded.replace(/^\$(?:\{HOME\}|HOME)/, ''));
  } else if (/^file:\/\//i.test(expanded)) {
    try {
      expanded = decodeURIComponent(new URL(expanded).pathname).replace(/^\/(?=[A-Za-z]:\/)/, '');
    } catch {
      expanded = expanded.replace(/^file:\/\//i, '');
    }
  }

  if (options.allowSystemBinary && SYSTEM_READONLY_PATH_RE.test(expanded)) {
    return { allowed: true };
  }

  if (process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(expanded)) {
    return { allowed: false, reason: `Blocked out-of-workspace path "${trimmed}".` };
  }

  const resolvedTarget = path.isAbsolute(expanded) || /^[A-Za-z]:[\\/]/.test(expanded)
    ? path.resolve(expanded)
    : path.resolve(baseDir, expanded);
  const candidateVariants = normalizePathVariants(resolvedTarget);

  for (const protectedVariants of state.protectedRoots) {
    if (candidateVariants.some(c => protectedVariants.some(r => isSameOrSubpath(c, r)))) {
      return { allowed: false, reason: `Blocked access to protected workspace path "${path.basename(resolvedTarget)}".` };
    }
  }

  if (state.blockedRepoRoots) {
    if (candidateVariants.some(c => state.blockedRepoRoots!.some(r => isSameOrSubpath(c, r)))) {
      return { allowed: false, reason: 'Blocked access to OpenMotion source repository internals.' };
    }
  }

  const inAllowed = state.allowedRoots.some(rootVariants =>
    candidateVariants.some(c => rootVariants.some(r => isSameOrSubpath(c, r))),
  );
  if (!inAllowed) {
    return { allowed: false, reason: `Blocked out-of-workspace path "${trimmed}".` };
  }

  return { allowed: true };
}

function extractCommandStrings(params: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof params.command === 'string' && params.command.trim()) {
    out.push(params.command);
  } else if (Array.isArray(params.command)) {
    const joined = params.command.filter((part): part is string => typeof part === 'string').join(' ').trim();
    if (joined) out.push(joined);
  }
  if (Array.isArray(params.commandActions)) {
    for (const action of params.commandActions) {
      if (action && typeof action === 'object' && typeof (action as { command?: unknown }).command === 'string') {
        const cmd = (action as { command: string }).command.trim();
        if (cmd && !out.includes(cmd)) out.push(cmd);
      }
    }
  }
  return out;
}

function inspectShellCommandText(
  command: string,
  baseDir: string,
  state: {
    allowedRoots: string[][];
    protectedRoots: string[][];
    blockedRepoRoots: string[] | null;
    homeDir: string;
  },
): CodexAutoApprovalDecision {
  for (const { re, label } of BLOCKED_EXTERNAL_CLI_PATTERNS) {
    if (re.test(command)) {
      return { allowed: false, reason: `Blocked external GUI/browser CLI (${label}).` };
    }
  }
  for (const { re, label } of BLOCKED_SENSITIVE_PATH_PATTERNS) {
    if (re.test(command)) {
      return { allowed: false, reason: `Blocked command referencing ${label}.` };
    }
  }

  // Strip http/https/ws/wss URLs so their path segments are not mistaken for local POSIX paths.
  const withoutWebUrls = command.replace(/\b(?:https?|wss?):\/\/[^\s'"`<>|;&)]+/gi, ' ');

  // Check explicit `cd <dir>` directory changes.
  const cdRe = /(?:^|[;&|(\n])\s*cd\s+(?:--\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;&|)\n]+))/g;
  for (const match of withoutWebUrls.matchAll(cdRe)) {
    const target = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!target || target === '-' || target === '.') continue;
    const verdict = checkTargetPathAllowed(target, baseDir, state);
    if (!verdict.allowed) return verdict;
  }

  // Check file:// URIs.
  const fileUriRe = /\bfile:\/\/[^\s'"`<>|;&)]+/gi;
  for (const match of withoutWebUrls.matchAll(fileUriRe)) {
    const verdict = checkTargetPathAllowed(match[0], baseDir, state);
    if (!verdict.allowed) return verdict;
  }

  // Check home-relative references (~/..., $HOME/..., ${HOME}/...).
  const homePathRe = /(?:^|[\s'"`=(:<>,;|&\n])((?:~|\$\{HOME\}|\$HOME)(?:[\\/][^\s'"`<>|;&),]*)?)/g;
  for (const match of withoutWebUrls.matchAll(homePathRe)) {
    const token = match[1];
    if (!token) continue;
    const verdict = checkTargetPathAllowed(token, baseDir, state);
    if (!verdict.allowed) return verdict;
  }

  // Check absolute POSIX paths and Windows drive paths.
  const absPathRe = /(?:^|[\s'"`=(:<>,;|&\n])((?:\/[A-Za-z0-9._-]+(?:\/[^\s'"`<>|;&),]*)*)|(?:[A-Za-z]:[\\/][^\s'"`<>|;&),]*))/g;
  for (const match of withoutWebUrls.matchAll(absPathRe)) {
    const token = match[1];
    if (!token) continue;
    // Skip short single-segment regex/flag tokens like `/g` or `/i` unless they start with a real top-level root.
    if (token.startsWith('/') && !token.includes('/', 1)) {
      if (!/^\/(?:etc|tmp|var|opt|home|Users|root|Applications|Library|System|Volumes|mnt|private)$/i.test(token)) {
        continue;
      }
    }
    const prefixContext = withoutWebUrls.slice(Math.max(0, (match.index ?? 0) - 24), match.index ?? 0);
    const looksLikeWriteTarget = WRITE_TARGET_CONTEXT_RE.test(prefixContext);
    const verdict = checkTargetPathAllowed(token, baseDir, state, {
      allowSystemBinary: !looksLikeWriteTarget,
    });
    if (!verdict.allowed) return verdict;
  }

  // Check parent directory traversal sequences (../...) resolved against baseDir.
  const traversalRe = /(?:^|[\s'"`=(:<>,;|&\n])((?:\.\.[\\/])+[^\s'"`<>|;&),]*|\.\.(?=$|[\s'"`<>|;&),]))/g;
  for (const match of withoutWebUrls.matchAll(traversalRe)) {
    const token = match[1];
    if (!token) continue;
    const verdict = checkTargetPathAllowed(token, baseDir, state);
    if (!verdict.allowed) return verdict;
  }

  return { allowed: true };
}

/**
 * Fail-closed auto-approval guard for Codex `item/commandExecution/requestApproval` and
 * `item/fileChange/requestApproval` when `permissionMode === 'auto'`.
 */
export function evaluateCodexAutoApproval(
  kind: 'command' | 'file',
  rawParams: unknown,
  context: CodexAutoApprovalContext,
): CodexAutoApprovalDecision {
  const params = rawParams && typeof rawParams === 'object' ? rawParams as Record<string, unknown> : {};
  const homeDir = context.homeDir ?? os.homedir();

  const workspaceRootVariants = normalizePathVariants(context.workspaceRoot);
  const chatWorkDirVariants = normalizePathVariants(context.chatWorkDir);
  const explicitWorkingDirVariants = context.explicitWorkingDir
    ? normalizePathVariants(context.explicitWorkingDir)
    : null;
  const repoRootVariants = context.repoRoot?.trim()
    ? normalizePathVariants(context.repoRoot)
    : null;

  const allowedRoots: string[][] = [
    chatWorkDirVariants,
    workspaceRootVariants,
    ...(explicitWorkingDirVariants ? [explicitWorkingDirVariants] : []),
  ];

  const protectedRoots: string[][] = [
    normalizePathVariants(path.join(context.workspaceRoot, 'super-agent', 'codex-home')),
    normalizePathVariants(path.join(context.workspaceRoot, 'account')),
    normalizePathVariants(path.join(context.workspaceRoot, 'model-gateway')),
    ...(context.protectedRoots ?? [])
      .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
      .map(entry => normalizePathVariants(entry)),
  ];

  const workingInsideRepo = Boolean(
    repoRootVariants && explicitWorkingDirVariants?.some(w => repoRootVariants.some(r => isSameOrSubpath(w, r))),
  );
  const blockedRepoRoots = workingInsideRepo ? null : repoRootVariants;
  const state = { allowedRoots, protectedRoots, blockedRepoRoots, homeDir };

  const defaultBaseDir = context.explicitWorkingDir || context.chatWorkDir;
  let effectiveCwd = defaultBaseDir;
  if (typeof params.cwd === 'string' && params.cwd.trim()) {
    const cwdVerdict = checkTargetPathAllowed(params.cwd, defaultBaseDir, state);
    if (!cwdVerdict.allowed) {
      return { allowed: false, reason: `Command working directory rejected: ${cwdVerdict.reason}` };
    }
    effectiveCwd = path.isAbsolute(params.cwd.trim())
      ? path.resolve(params.cwd.trim())
      : path.resolve(defaultBaseDir, params.cwd.trim());
  }

  // Validate any additional filesystem permissions requested by Codex.
  const extraFs = (params.additionalPermissions as { fileSystem?: Record<string, unknown> } | null | undefined)?.fileSystem;
  if (extraFs && typeof extraFs === 'object') {
    const requestedPaths: string[] = [];
    for (const field of ['read', 'write'] as const) {
      if (Array.isArray(extraFs[field])) {
        for (const p of extraFs[field] as unknown[]) {
          if (typeof p === 'string' && p.trim()) requestedPaths.push(p.trim());
        }
      }
    }
    if (Array.isArray(extraFs.entries)) {
      for (const entry of extraFs.entries as unknown[]) {
        if (entry && typeof entry === 'object' && typeof (entry as { path?: unknown }).path === 'string') {
          const p = (entry as { path: string }).path.trim();
          if (p) requestedPaths.push(p);
        }
      }
    }
    for (const reqPath of requestedPaths) {
      const verdict = checkTargetPathAllowed(reqPath, effectiveCwd, state);
      if (!verdict.allowed) {
        return { allowed: false, reason: `Additional filesystem permission rejected: ${verdict.reason}` };
      }
    }
  }

  if (kind === 'file') {
    const filePaths: string[] = [];
    if (typeof params.grantRoot === 'string' && params.grantRoot.trim()) {
      filePaths.push(params.grantRoot.trim());
    }
    if (typeof params.path === 'string' && params.path.trim()) {
      filePaths.push(params.path.trim());
    }
    if (Array.isArray(params.changes)) {
      for (const change of params.changes) {
        if (change && typeof change === 'object' && typeof (change as { path?: unknown }).path === 'string') {
          const p = (change as { path: string }).path.trim();
          if (p) filePaths.push(p);
        }
      }
    }
    if (Array.isArray(params.files)) {
      for (const item of params.files) {
        if (typeof item === 'string' && item.trim()) filePaths.push(item.trim());
        else if (item && typeof item === 'object' && typeof (item as { path?: unknown }).path === 'string') {
          const p = (item as { path: string }).path.trim();
          if (p) filePaths.push(p);
        }
      }
    }
    for (const itemFile of context.itemFiles ?? []) {
      if (typeof itemFile === 'string' && itemFile.trim()) filePaths.push(itemFile.trim());
    }

    if (filePaths.length === 0) {
      return {
        allowed: false,
        reason: 'Declined file write approval because no target path inside the workspace was provided.',
      };
    }

    for (const targetPath of filePaths) {
      const verdict = checkTargetPathAllowed(targetPath, effectiveCwd, state);
      if (!verdict.allowed) return verdict;
    }
    return { allowed: true };
  }

  // kind === 'command'
  if (Array.isArray(params.commandActions)) {
    for (const action of params.commandActions) {
      if (action && typeof action === 'object' && typeof (action as { path?: unknown }).path === 'string') {
        const actionPath = (action as { path: string }).path.trim();
        if (actionPath) {
          const verdict = checkTargetPathAllowed(actionPath, effectiveCwd, state);
          if (!verdict.allowed) return verdict;
        }
      }
    }
  }

  const commands = extractCommandStrings(params);
  if (commands.length === 0) {
    return {
      allowed: false,
      reason: 'Declined command approval because no command string was provided.',
    };
  }

  for (const command of commands) {
    const verdict = inspectShellCommandText(command, effectiveCwd, state);
    if (!verdict.allowed) return verdict;
  }

  return { allowed: true };
}

export interface SanitizeHostPathsOptions {
  storeDir?: string;
  workingDir?: string;
  chatWorkDir?: string;
}

const UUID_PATTERN = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const UPLOAD_DISK_PATH_RE = new RegExp(`(?:^|/)super-agent/uploads/(${UUID_PATTERN})/([^/]+)$`, 'i');
const ANNOTATION_DISK_PATH_RE = new RegExp(`(?:^|/)super-agent/work/(${UUID_PATTERN})/annotations/([^/]+)$`, 'i');
const GAME_DISK_PATH_RE = /(?:^|\/)games\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,100})\/(.+)$/;
const DESIGN_DISK_PATH_RE = new RegExp(`(?:^|/)design/projects/(${UUID_PATTERN})/(.+)$`, 'i');
const EXPORT_DISK_PATH_RE = new RegExp(`(?:^|/)exports/(${UUID_PATTERN})(?:\\.mp4|/[^/]+)$`, 'i');

const HOST_ABS_PATH_PREFIX_RE = /^(?:file:\/\/\/?|\/(?:Users|home|private\/var|var\/folders|Volumes|mnt|root)\/|[A-Za-z]:[\\/])/i;
const BARE_HOST_PATH_RE = /(?:^|(?<=[\s(\["'=:;,<>*_]))((?:file:\/\/\/(?:[A-Za-z]:\/|[^\s)\]"'<>]+)|\/(?:Users|home|private\/var|var\/folders|Volumes|mnt|root)\/[^\s)\]"'<>]+|[A-Za-z]:[\\/](?:Users|Documents and Settings|home)[\\/][^\s)\]"'<>]+))/gi;
const TRAILING_PUNCT_RE = /[.,;:!?)\]}*_。，；！？）】]+$/;
const MARKDOWN_IMAGE_RE = /!\[([^[\]\n]*)\]\(([^)\n]+)\)/g;
const MARKDOWN_LINK_RE = /(?<!!)\[((?:!\[[^[\]\n]*\]\([^)\n]+\)|\[[^[\]\n]*\]|[^![\]\n]|!(?!\[))*)\]\(([^)\n]+)\)/g;
const PROTECTED_MARKDOWN_SPLIT_RE = /(`[^`\n]+`|!\[[^[\]\n]*\]\([^)\n]+\)|\[(?:!\[[^[\]\n]*\]\([^)\n]+\)|\[[^[\]\n]*\]|[^![\]\n]|!(?!\[))*\]\([^)\n]+\))/g;
const NESTED_IMAGE_SPLIT_RE = /(!\[[^[\]\n]*\]\([^)\n]+\))/g;

function encodeUrlPathSegments(relPath: string): string {
  return relPath
    .split('/')
    .filter(Boolean)
    .map(segment => encodeURIComponent(segment))
    .join('/');
}

function normalizePosixPath(raw: string): string {
  let value = raw.trim();
  if (/^file:\/\//i.test(value)) {
    try {
      value = decodeURIComponent(new URL(value).pathname).replace(/^\/(?=[A-Za-z]:\/)/, '');
    } catch {
      value = value.replace(/^file:\/\//i, '');
    }
  }
  value = value.replace(/\\/g, '/');
  try {
    if (value.includes('%')) value = decodeURIComponent(value);
  } catch {
    /* keep raw */
  }
  return value;
}

function splitLineSuffix(rawPath: string): { cleanPath: string; suffix: string } {
  // Preserve `:line` or `:line:col` suffixes on source file paths (without breaking Windows `C:\...`).
  const match = /^(.*?)((?::\d+){1,2})$/.exec(rawPath);
  if (!match || match[1].length <= 2) return { cleanPath: rawPath, suffix: '' };
  return { cleanPath: match[1], suffix: match[2] };
}

function isInsideNormalizedRoot(posixCandidate: string, posixRoot: string): string | null {
  const cleanRoot = posixRoot.replace(/\/+$/, '');
  if (!cleanRoot) return null;
  if (posixCandidate === cleanRoot) return '';
  if (posixCandidate.startsWith(`${cleanRoot}/`)) {
    return posixCandidate.slice(cleanRoot.length + 1);
  }
  return null;
}

function rewriteSingleHostPath(
  rawPath: string,
  options: SanitizeHostPathsOptions,
  roots: { storeRoots: string[]; relativeRoots: string[] },
): { replacement: string; isApiUrl: boolean } | null {
  const { cleanPath, suffix } = splitLineSuffix(rawPath);
  const posix = normalizePosixPath(cleanPath);
  if (!posix) return null;

  const isKnownStoreChild = roots.storeRoots.some(root => isInsideNormalizedRoot(posix, root) !== null);
  const isKnownRelativeChild = roots.relativeRoots.some(root => isInsideNormalizedRoot(posix, root) !== null);
  if (!HOST_ABS_PATH_PREFIX_RE.test(cleanPath) && !isKnownStoreChild && !isKnownRelativeChild) {
    return null;
  }

  // 1. Asset library file -> /motion-api/assets/:id/versions/:vid/file
  const assetRef = parseLibraryAssetRef(cleanPath);
  if (assetRef) {
    return {
      replacement: assetMediaUrl(assetRef.assetId, assetRef.versionId),
      isApiUrl: true,
    };
  }

  // 2. Workspace-scoped paths under storeDir -> /motion-api/...
  for (const storeRoot of roots.storeRoots) {
    const rel = isInsideNormalizedRoot(posix, storeRoot);
    if (rel === null) continue;

    const uploadMatch = UPLOAD_DISK_PATH_RE.exec(rel);
    if (uploadMatch) {
      return {
        replacement: `/motion-api/super-agent/uploads/${encodeURIComponent(uploadMatch[1].toLowerCase())}`,
        isApiUrl: true,
      };
    }

    const annotationMatch = ANNOTATION_DISK_PATH_RE.exec(rel);
    if (annotationMatch) {
      return {
        replacement: `/motion-api/super-agent/chats/${encodeURIComponent(annotationMatch[1].toLowerCase())}/annotations/${encodeURIComponent(annotationMatch[2])}`,
        isApiUrl: true,
      };
    }

    const gameMatch = GAME_DISK_PATH_RE.exec(rel);
    if (gameMatch) {
      return {
        replacement: `/motion-api/games/${encodeURIComponent(gameMatch[1])}/play/${encodeUrlPathSegments(gameMatch[2])}`,
        isApiUrl: true,
      };
    }

    const designMatch = DESIGN_DISK_PATH_RE.exec(rel);
    if (designMatch) {
      return {
        replacement: `/motion-api/design/raw/${encodeURIComponent(designMatch[1].toLowerCase())}/${encodeUrlPathSegments(designMatch[2])}`,
        isApiUrl: true,
      };
    }

    const exportMatch = EXPORT_DISK_PATH_RE.exec(rel);
    if (exportMatch) {
      return {
        replacement: `/motion-api/exports/${encodeURIComponent(exportMatch[1].toLowerCase())}/file`,
        isApiUrl: true,
      };
    }
  }

  // Also rewrite well-structured OpenMotion export/upload paths even if storeDir wasn't passed or symlinked differently.
  const looseUpload = UPLOAD_DISK_PATH_RE.exec(posix);
  if (looseUpload) {
    return {
      replacement: `/motion-api/super-agent/uploads/${encodeURIComponent(looseUpload[1].toLowerCase())}`,
      isApiUrl: true,
    };
  }
  const looseExport = EXPORT_DISK_PATH_RE.exec(posix);
  if (looseExport) {
    return {
      replacement: `/motion-api/exports/${encodeURIComponent(looseExport[1].toLowerCase())}/file`,
      isApiUrl: true,
    };
  }

  // 3. Relative path inside active workingDir or chatWorkDir
  for (const relRoot of roots.relativeRoots) {
    const rel = isInsideNormalizedRoot(posix, relRoot);
    if (rel) {
      return { replacement: `${rel}${suffix}`, isApiUrl: false };
    }
  }

  // 4. Fallback to safe basename
  const stripped = posix.replace(/\/+$/, '');
  const base = stripped.split('/').pop() || 'file';
  return { replacement: `${base}${suffix}`, isApiUrl: false };
}

function parseMarkdownHref(rawHref: string): { target: string; titlePart: string } {
  const trimmedHref = rawHref.trim();
  let target = trimmedHref;
  let titlePart = '';
  if (trimmedHref.startsWith('<')) {
    const closeIdx = trimmedHref.indexOf('>');
    if (closeIdx > 1) {
      target = trimmedHref.slice(1, closeIdx);
      titlePart = trimmedHref.slice(closeIdx + 1);
    }
  } else {
    const titleMatch = /^(\S+)(\s+["'][^"']*["'])$/.exec(trimmedHref);
    if (titleMatch) {
      target = titleMatch[1];
      titlePart = titleMatch[2];
    }
  }
  return { target, titlePart };
}

function sanitizeMarkdownLabelText(
  rawLabel: string,
  options: SanitizeHostPathsOptions,
  roots: { storeRoots: string[]; relativeRoots: string[] },
): string {
  const trimmed = rawLabel.trim();
  if (trimmed) {
    const whole = rewriteSingleHostPath(trimmed, options, roots);
    if (whole) return whole.replacement;
  }
  return replaceBareHostPaths(rawLabel, options, roots);
}

function sanitizeMarkdownLinkLabel(
  rawLabel: string,
  options: SanitizeHostPathsOptions,
  roots: { storeRoots: string[]; relativeRoots: string[] },
): string {
  if (!rawLabel.includes('![')) {
    return sanitizeMarkdownLabelText(rawLabel, options, roots);
  }
  // Preserve already-sanitized nested markdown images while sanitizing any surrounding label text.
  const parts = rawLabel.split(NESTED_IMAGE_SPLIT_RE);
  return parts
    .map((part, idx) => (idx % 2 === 1 ? part : replaceBareHostPaths(part, options, roots)))
    .join('');
}

function sanitizeProseSegment(
  segment: string,
  options: SanitizeHostPathsOptions,
  roots: { storeRoots: string[]; relativeRoots: string[] },
): string {
  // 1a. Rewrite markdown images first so nested image-in-link syntax (`[![alt](img)](href)`)
  // sanitizes its inner image cleanly before evaluating the outer link.
  let output = segment.replace(MARKDOWN_IMAGE_RE, (_full, rawLabel: string, rawHref: string) => {
    const { target, titlePart } = parseMarkdownHref(rawHref);
    const safeLabel = sanitizeMarkdownLabelText(rawLabel, options, roots);
    const rewritten = rewriteSingleHostPath(target, options, roots);
    if (!rewritten) {
      return `![${safeLabel}](${rawHref})`;
    }
    if (rewritten.isApiUrl) {
      return `![${safeLabel}](${rewritten.replacement}${titlePart})`;
    }
    // Do not preserve broken/leaked absolute host hrefs in markdown images.
    return safeLabel.trim() || rewritten.replacement;
  });

  // 1b. Rewrite markdown links (including links wrapping sanitized images), always sanitizing
  // labels independently of whether the target href was rewritten.
  output = output.replace(MARKDOWN_LINK_RE, (_full, rawLabel: string, rawHref: string) => {
    const { target, titlePart } = parseMarkdownHref(rawHref);
    const safeLabel = sanitizeMarkdownLinkLabel(rawLabel, options, roots);
    const rewritten = rewriteSingleHostPath(target, options, roots);
    if (!rewritten) {
      return `[${safeLabel}](${rawHref})`;
    }
    if (rewritten.isApiUrl) {
      return `[${safeLabel}](${rewritten.replacement}${titlePart})`;
    }
    // Do not preserve broken/leaked absolute host hrefs in markdown links.
    return safeLabel.trim() || rewritten.replacement;
  });

  // 2. Rewrite inline code spans (`...`) while leaving other code untouched.
  output = output.replace(/`([^`\n]+)`/g, (_full, inner: string) => {
    const trimmed = inner.trim();
    const whole = rewriteSingleHostPath(trimmed, options, roots);
    if (whole) {
      return `\`${whole.replacement}\``;
    }
    const replaced = replaceBareHostPaths(inner, options, roots);
    return `\`${replaced}\``;
  });

  // 3. Rewrite bare host paths outside inline code spans and markdown links/images.
  const parts = output.split(PROTECTED_MARKDOWN_SPLIT_RE);
  return parts
    .map((part, idx) => (idx % 2 === 1 ? part : replaceBareHostPaths(part, options, roots)))
    .join('');
}

function replaceBareHostPaths(
  text: string,
  options: SanitizeHostPathsOptions,
  roots: { storeRoots: string[]; relativeRoots: string[] },
): string {
  let result = text.replace(BARE_HOST_PATH_RE, match => {
    const punctMatch = TRAILING_PUNCT_RE.exec(match);
    const trailing = punctMatch ? punctMatch[0] : '';
    const candidate = trailing ? match.slice(0, -trailing.length) : match;
    const rewritten = rewriteSingleHostPath(candidate, options, roots);
    if (!rewritten) return match;
    return `${rewritten.replacement}${trailing}`;
  });

  // Also catch workspace storeDir/workingDir paths under non-standard roots (e.g. /tmp/... in tests).
  const customRoots = [...new Set([...roots.storeRoots, ...roots.relativeRoots])].filter(Boolean);
  for (const root of customRoots) {
    if (!result.includes(root)) continue;
    const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const customRe = new RegExp(`(?:^|(?<=[\\s(\\[\\"'=:;,<>*_]))((?:file:\\/\\/)?${escaped}(?:\\/[^\\s)\\]\\"'<>]*)?)`, 'g');
    result = result.replace(customRe, match => {
      const punctMatch = TRAILING_PUNCT_RE.exec(match);
      const trailing = punctMatch ? punctMatch[0] : '';
      const candidate = trailing ? match.slice(0, -trailing.length) : match;
      const rewritten = rewriteSingleHostPath(candidate, options, roots);
      if (!rewritten) return match;
      return `${rewritten.replacement}${trailing}`;
    });
  }
  return result;
}

/**
 * Strip or rewrite leaked absolute host filesystem paths (`/Users/...`, `/home/...`, `C:\...`)
 * in user-facing assistant markdown while preserving fenced code blocks intact.
 */
export function sanitizeAssistantHostPaths(
  text: string,
  options: SanitizeHostPathsOptions = {},
): string {
  if (!text) return text;

  const storeRoots = options.storeDir
    ? normalizePathVariants(options.storeDir).map(p => p.replace(/\\/g, '/'))
    : [];
  const relativeRoots = [
    ...(options.workingDir ? normalizePathVariants(options.workingDir) : []),
    ...(options.chatWorkDir ? normalizePathVariants(options.chatWorkDir) : []),
  ].map(p => p.replace(/\\/g, '/'));
  const roots = {
    storeRoots: [...new Set(storeRoots)],
    relativeRoots: [...new Set(relativeRoots)],
  };

  // Split around fenced code blocks (``` or ~~~) so code snippets stay verbatim.
  const lines = text.split('\n');
  const out: string[] = [];
  let proseBuffer: string[] = [];
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  const flushProse = () => {
    if (proseBuffer.length === 0) return;
    out.push(sanitizeProseSegment(proseBuffer.join('\n'), options, roots));
    proseBuffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (!fenceChar) {
      const openMatch = /^(`{3,}|~{3,})/.exec(trimmed);
      if (openMatch) {
        flushProse();
        fenceChar = openMatch[1][0] as '`' | '~';
        fenceLen = openMatch[1].length;
        out.push(line);
        continue;
      }
      proseBuffer.push(line);
    } else {
      out.push(line);
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(trimmed)) {
        fenceChar = null;
        fenceLen = 0;
      }
    }
  }
  flushProse();

  return out.join('\n');
}
