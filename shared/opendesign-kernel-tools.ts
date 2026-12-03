/**
 * OpenDesign Kernel v2 (Arm B) MCP tool definitions (15 constant O(1) base tools + optional extensions).
 * Browser-safe: zero Node built-in imports.
 */
import { inlineVideoUri } from './inline-video.ts';
import { providerSetupEntries } from './workspace-url.ts';
import { designScenarios } from './design-project.ts';
import { gameGenres, gameSettings, gameStyles } from './game-contract.ts';
import {
  KERNEL_GATE_LIMITS,
  type KernelGateReport,
  type KernelGateViolation,
  type ResponseEnvelopeKind,
} from './registries/types.ts';
import { STUDIO_SPECS, findStudioOperation, getStudioSpec } from './registries/studio-registry.ts';
import {
  OPENDESIGN_AUTOMATION_TOOL_NAME,
  OPENDESIGN_SHOW_VIDEO_TOOL_NAME,
  OPENDESIGN_TEMPLATE_APP_NAME,
} from './opendesign-kernel-tool-names.ts';
export { OPENDESIGN_TEMPLATE_APP_NAME } from './opendesign-kernel-tool-names.ts';

export type KernelToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
};

export type KernelToolDefinition = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: KernelToolAnnotations;
  _meta?: Record<string, unknown>;
};

const readLocal: KernelToolAnnotations = { readOnlyHint: true, openWorldHint: false };
const readOpen: KernelToolAnnotations = { readOnlyHint: true, openWorldHint: true };
const writeLocal: KernelToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const writeOpen: KernelToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const obj = (properties: Record<string, unknown>, required: string[] = [], additionalProperties = false) => ({
  type: 'object',
  properties,
  required,
  additionalProperties,
});

const studioEnum = { enum: STUDIO_SPECS.map(s => s.id) };
const idStr = { type: 'string', minLength: 1, maxLength: 128 };
const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
const reqId = { type: 'string', pattern: '^[\\w-]{1,100}$' };
const rev = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const relPath = { type: 'string', minLength: 1, maxLength: 240 };

const compactGameInput = obj({
  type: { enum: ['key', 'mouse', 'wait', 'screenshot', 'burst', 'action'] },
  key: { type: 'string', maxLength: 32 },
  event: { enum: ['down', 'up', 'press', 'move', 'click'] },
  x: { type: 'number', minimum: 0, maximum: 1280 },
  y: { type: 'number', minimum: 0, maximum: 720 },
  selector: { type: 'string', maxLength: 80 },
  button: { enum: ['left', 'middle', 'right'] },
  ms: { type: 'integer', minimum: 0, maximum: 10000 },
  label: { type: 'string', maxLength: 40 },
  count: { type: 'integer', minimum: 2, maximum: 6 },
  intervalMs: { type: 'integer', minimum: 50, maximum: 500 },
  action: { type: 'object', additionalProperties: true },
}, ['type']);

const compactSimStep = obj({
  fromTick: { type: 'integer', minimum: 1, maximum: 10000 },
  toTick: { type: 'integer', minimum: 1, maximum: 10000 },
  action: { type: 'object', additionalProperties: true },
}, ['fromTick', 'toTick', 'action']);

export const OPENDESIGN_KERNEL_TOOLS: readonly KernelToolDefinition[] = [
  // 1. Meta-discovery & workspace health
  {
    name: 'opendesign_discover',
    title: 'OpenDesign · Discover',
    description:
      'Read-only discovery for Studios, live multimodal capabilities, providers, models, automation commands, and workspace status. Call target=studios to list or describe Studio specs; target=capabilities with action=list|describe|quote before paid media runs; target=providers|models for BYOK/Cloud setup; target=workspace to verify dataDirectory and counts.',
    inputSchema: obj(
      {
        target: { enum: ['studios', 'capabilities', 'providers', 'models', 'automation', 'workspace'] },
        action: { enum: ['list', 'describe', 'quote'] },
        id: idStr,
        operation: idStr,
        provider: { type: 'string', maxLength: 80 },
        modality: { enum: ['image', 'video', 'audio', '3d'] },
        query: { type: 'string', maxLength: 200 },
        options: { type: 'object', additionalProperties: true },
        parameters: { type: 'object', additionalProperties: true },
        model: { type: 'string', maxLength: 300 },
        includeComingSoon: { type: 'boolean' },
        refresh: { type: 'boolean' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      ['target'],
    ),
    annotations: readOpen,
  },

  // 2. Unified catalog (includes workflows fallback for hosts without resources/read)
  {
    name: 'opendesign_catalog',
    title: 'OpenDesign · Catalog',
    description:
      'Read-only catalog search across templates, skills, design systems, public 2D/3D asset models, and workflow references (kind=workflows serves opendesign://workflow/* guides when the host lacks resources/read). Filter by optional studio (game|design|motion) and query, then fetch exact entries with action=get.',
    inputSchema: obj(
      {
        kind: { enum: ['templates', 'skills', 'design_systems', 'models_2d', 'models_3d', 'workflows'] },
        action: { enum: ['list', 'search', 'get'] },
        studio: studioEnum,
        id: { type: 'string', minLength: 1, maxLength: 256 },
        query: { type: 'string', maxLength: 200 },
        scenario: { type: 'string', maxLength: 80 },
        category: { type: 'string', maxLength: 80 },
        referencePath: relPath,
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        cursor: { type: 'string', maxLength: 2000 },
      },
      ['kind', 'action'],
    ),
    annotations: readOpen,
  },

  // 3. Cross-studio project read (explicit studio required for get/versions)
  {
    name: 'opendesign_project_read',
    title: 'OpenDesign · Project Read',
    description:
      'Read projects and version histories across Game, Design, and Motion studios without mutating workspace state. Use action=list (optional studio filter, trashed, cursor) to browse, or action=get|versions with explicit studio and projectId to inspect metadata, revision/version locks, file inventory, or snapshots.',
    inputSchema: obj(
      {
        action: { enum: ['list', 'get', 'versions'] },
        studio: studioEnum,
        projectId: idStr,
        sessionId: idStr,
        trashed: { type: 'boolean' },
        cursor: { type: 'string', maxLength: 2000 },
        exportJobId: idStr,
        workId: uuid,
        expectedRevision: rev,
      },
      ['action'],
    ),
    annotations: readLocal,
  },

  // 4. Cross-studio file read (explicit studio required)
  {
    name: 'opendesign_file_read',
    title: 'OpenDesign · File Read',
    description:
      'Read UTF-8 source files or list file inventory inside a Game, Design, or Motion project under safe path containment. Requires explicit studio and projectId; pass relative path (with optional offset/length) to read, or omit path to list files.',
    inputSchema: obj(
      {
        studio: studioEnum,
        projectId: idStr,
        path: relPath,
        offset: { type: 'integer', minimum: 0, maximum: 50_000_000 },
        length: { type: 'integer', minimum: 1, maximum: 2_097_152 },
      },
      ['studio', 'projectId'],
    ),
    annotations: readLocal,
  },

  // 5. Workspace asset & brand kit read
  {
    name: 'opendesign_asset_read',
    title: 'OpenDesign · Asset Read',
    description:
      'Read workspace assets, pinned asset versions, and Brand Kits. action=read returns native image/audio content blocks (and 1-12 frame contact sheets for video) at a pinned assetId/versionId for direct visual/audio inspection.',
    inputSchema: obj(
      {
        action: { enum: ['list', 'get', 'read', 'brand_kit_list', 'brand_kit_get'] },
        assetId: uuid,
        versionId: uuid,
        kitId: idStr,
        modality: { enum: ['image', 'video', 'audio', '3d'] },
        query: { type: 'string', maxLength: 200 },
        timestamps: { type: 'array', maxItems: 12, items: { type: 'number', minimum: 0 } },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      ['action'],
    ),
    annotations: readLocal,
  },

  // 6. Cross-studio read-only verification (explicit studio required; flat optional params, no oneOf)
  {
    name: 'opendesign_verify',
    title: 'OpenDesign · Verify',
    description:
      'Run read-only project verification with explicit studio and projectId: Game validate (static/CSP/logic checks), playtest (headless Chrome with scripted inputs, invariants, screenshots), simulate (deterministic logic.js); Motion lint/info; Design check. Does not publish or alter user browsers.',
    inputSchema: obj(
      {
        studio: studioEnum,
        projectId: idStr,
        verifier: { enum: ['validate', 'playtest', 'simulate', 'lint', 'info', 'check'] },
        clients: { type: 'integer', minimum: 1, maximum: 4 },
        players: { type: 'integer', minimum: 1, maximum: 4 },
        durationMs: { type: 'integer', minimum: 0, maximum: 60000 },
        maxTicks: { type: 'integer', minimum: 1, maximum: 10000 },
        room: { type: 'string', maxLength: 100 },
        movementThreshold: { type: 'number', minimum: 0, maximum: 100 },
        expectedPhase: { type: 'string', maxLength: 64 },
        waitForReadyMs: { type: 'integer', minimum: 0, maximum: 30000 },
        scripts: {
          anyOf: [
            { enum: ['idle', 'reference'] },
            { type: 'array', maxItems: 1000, items: { anyOf: [compactGameInput, compactSimStep, { enum: ['idle', 'reference'] }, { type: 'array', maxItems: 1000, items: { anyOf: [compactGameInput, compactSimStep] } }] } },
          ],
        },
        params: { type: 'object', additionalProperties: true },
      },
      ['studio', 'projectId', 'verifier'],
    ),
    annotations: readLocal,
  },

  // 7. Non-destructive project mutation (explicit studio required; flat hot create fields, no oneOf)
  {
    name: 'opendesign_project_write',
    title: 'OpenDesign · Project Write',
    description:
      'Non-destructive project mutations requiring explicit studio: create (pass flat hot fields directly—Game: prompt, style, orientation; Design: scenario, title, templateId, designSystemId; Motion: projectType, title, requirements, templateId, requestId), update_meta, set_status (game), duplicate, archive (reversible trash), restore, and restore_version. Hard delete is prohibited.',
    inputSchema: obj(
      {
        action: { enum: ['create', 'update_meta', 'set_status', 'duplicate', 'archive', 'restore', 'restore_version'] },
        studio: studioEnum,
        projectId: idStr,
        requestId: reqId,
        expectedRevision: rev,
        expectedVersionId: idStr,
        versionId: idStr,
        status: { enum: ['building', 'ready', 'failed'] },
        title: { type: 'string', minLength: 1, maxLength: 200 },
        // Flat hot create fields across studios (no oneOf, no extra discover round-trip)
        prompt: { type: 'string', minLength: 1, maxLength: 20000 },
        genre: { enum: [...gameGenres] },
        style: { enum: [...gameStyles] },
        setting: { enum: [...gameSettings] },
        orientation: { enum: ['landscape', 'portrait'] },
        playableAd: { type: 'boolean' },
        multiplayer: { type: 'boolean' },
        scenario: { enum: designScenarios.map(s => s.id) },
        templateId: { type: 'string', minLength: 1, maxLength: 100 },
        designSystemId: { type: 'string', minLength: 1, maxLength: 100 },
        projectType: { enum: ['natural_language', 'template', 'reference_video'] },
        requirements: { type: 'string', minLength: 1, maxLength: 8000 },
        namingLanguage: { type: 'string', minLength: 2, maxLength: 50 },
        sessionId: idStr,
        referenceVideoId: idStr,
        referenceUrl: { type: 'string', maxLength: 2000 },
        params: { type: 'object', additionalProperties: true },
      },
      ['action', 'studio'],
    ),
    annotations: writeLocal,
  },

  // 8. Cross-studio file write & project asset import (explicit studio required)
  {
    name: 'opendesign_file_write',
    title: 'OpenDesign · File Write',
    description:
      'Write UTF-8 source files or import pinned/local assets into a project (requires explicit studio and projectId). Respects StudioSpec.filePolicy locks: Game needs no lock (templates are read-only), Design requires expectedRevision, Motion requires expectedRevision + expectedVersionId. deletes and entry are supported for studio="design" only. Missing lock errors declare requiredLockFields.',
    inputSchema: obj(
      {
        action: { enum: ['write', 'import_asset'] },
        studio: studioEnum,
        projectId: idStr,
        requestId: reqId,
        expectedRevision: rev,
        expectedVersionId: idStr,
        files: { type: 'array', minItems: 1, maxItems: 100, items: obj({ path: relPath, content: { type: 'string' } }, ['path', 'content']) },
        deletes: { type: 'array', maxItems: 100, items: relPath },
        entry: relPath,
        summary: { type: 'string', maxLength: 300 },
        assetId: uuid,
        versionId: uuid,
        path: relPath,
        items: { type: 'array', minItems: 1, maxItems: 100, items: obj({ itemId: idStr, sourcePath: { type: 'string', maxLength: 4096 }, licensePath: { type: 'string', maxLength: 4096 }, name: { type: 'string', maxLength: 200 } }, ['itemId', 'sourcePath']) },
        params: { type: 'object', additionalProperties: true },
      },
      ['action', 'studio', 'projectId'],
    ),
    annotations: writeLocal,
  },

  // 9. Workspace asset & brand kit write
  {
    name: 'opendesign_asset_write',
    title: 'OpenDesign · Asset Write',
    description:
      'Mutate workspace assets and Brand Kits without paid generation: import local files into Workspace Assets, update asset metadata, acquire_catalog for free public 2D/3D catalog assets, or brand_kit_write (with operation and optional kitId) to manage Brand Kits. Reuse stable requestId on retries.',
    inputSchema: obj(
      {
        action: { enum: ['import', 'update', 'acquire_catalog', 'brand_kit_write'] },
        requestId: reqId,
        assetId: uuid,
        kitId: idStr,
        operation: { enum: ['create', 'import', 'preview', 'package', 'retry', 'rescan', 'edit', 'context', 'cancel', 'remove'] },
        catalogId: { type: 'string', minLength: 1, maxLength: 256 },
        dimension: { enum: ['2d', '3d'] },
        sourcePath: { type: 'string', minLength: 1, maxLength: 4096 },
        name: { type: 'string', minLength: 1, maxLength: 200 },
        params: { type: 'object', additionalProperties: true },
      },
      ['action'],
    ),
    annotations: writeOpen,
  },

  // 10. In-workspace Studio domain actions (explicit studio required; WeChat moved to opendesign_publish)
  {
    name: 'opendesign_studio_action',
    title: 'OpenDesign · Studio Action',
    description:
      'Execute in-workspace studio actions requiring explicit studio: Game (capture_cover, trailer, tune, export), Design (comments, export, import, open_in), Motion (export, canvas, captions, work_round, archive). External releases including WeChat Mini Game belong to opendesign_publish. Hot parameters are flat optional fields; errors return expectedSchema.',
    inputSchema: obj(
      {
        studio: studioEnum,
        projectId: idStr,
        action: { enum: ['capture_cover', 'trailer', 'tune', 'comments', 'export', 'import', 'open_in', 'canvas', 'captions', 'work_round', 'archive'] },
        requestId: reqId,
        params: {
          type: 'object',
          additionalProperties: true,
          properties: {
            subAction: { type: 'string', maxLength: 40 },
            delayMs: { type: 'integer', minimum: 0, maximum: 10000 },
            waitForReadyMs: { type: 'integer', minimum: 0, maximum: 30000 },
            actions: { type: 'array', maxItems: 100, items: compactGameInput },
            expectedRevision: rev,
            expectedVersionId: idStr,
            versionId: idStr,
            commentId: uuid,
            expectedCommentRevision: { type: 'integer', minimum: 1, maximum: 1_000_000 },
            text: { type: 'string', maxLength: 4000 },
            status: { enum: ['open', 'resolved'] },
            anchor: { type: 'object', additionalProperties: true },
            format: { type: 'string', maxLength: 40 },
            outputPath: { type: 'string', maxLength: 1000 },
          },
        },
      },
      ['studio', 'action'],
    ),
    annotations: writeLocal,
  },

  // 11. Billed multimodal capability execution (REDLINE <= 1200 chars: anti-double-billing & idempotency)
  {
    name: 'opendesign_capability_run',
    title: 'OpenDesign · Capability Run',
    description:
      'Execute a registered multimodal capability (remove-background, relight, character, camera-control, multi-shot, native-audio, text-to-image, image-edit, text-to-video, image-to-video, music, sound-effects, speech, asr-transcribe, 3d-asset, 3d-world) or configured provider model directly. BILLING & IDEMPOTENCY REDLINE: paid runs require a stable requestId—use a fresh unique requestId for every distinct prompt, edit, or variant, and reuse a requestId only on an identical retry. NEVER resubmit a paid task with a new requestId on timeout or uncertain outcome. Poll status with opendesign_job_read(status) and recover with opendesign_job_write(resume|retry_save); for script capabilities (3d-asset, 3d-world) re-invoke with the exact same requestId and inputs to resume without re-billing. Pass dryRun=true (requestId optional) to inspect executor/model and quote without submitting a paid job. Errors carry retrySafe:false when resubmission risks double-billing.',
    inputSchema: obj(
      {
        requestId: reqId,
        capabilityId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,80}$' },
        model: { type: 'string', minLength: 1, maxLength: 300 },
        modality: { enum: ['image', 'video', 'audio'] },
        mode: { enum: ['text-to-image', 'text-to-video', 'text-to-audio', 'text-to-speech'] },
        prompt: { type: 'string', minLength: 0, maxLength: 20000 },
        options: { type: 'object', additionalProperties: true },
        parameters: { type: 'object', additionalProperties: true },
        name: { type: 'string', minLength: 1, maxLength: 200 },
        assetId: uuid,
        parentVersionId: uuid,
        references: { type: 'array', items: obj({ assetId: uuid, versionId: uuid }, ['assetId', 'versionId']) },
        conversationId: uuid,
        projectId: idStr,
        sourcePath: { type: 'string', minLength: 1, maxLength: 4096 },
        language: { type: 'string', minLength: 2, maxLength: 32 },
        dryRun: { type: 'boolean' },
      },
      [],
    ),
    annotations: writeOpen,
  },

  // 12. Read-only async job polling & listing (tool-level readOnlyHint: true for approval-free polling)
  {
    name: 'opendesign_job_read',
    title: 'OpenDesign · Job Read',
    description:
      'Read-only async job listing and 55s long-polling across multimodal generation and Motion export jobs. Tool-level readOnlyHint=true ensures approval-free polling on external MCP hosts. Use opendesign_job_write for cancel, retry_save, or resume.',
    inputSchema: obj(
      {
        action: { enum: ['list', 'status'] },
        jobId: idStr,
        requestId: reqId,
        projectId: idStr,
        studio: studioEnum,
        conversationId: uuid,
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      ['action'],
    ),
    annotations: readOpen,
  },

  // 13. External publish & high-risk release boundary (REDLINE <= 1200 chars: local_market, cloud_web, wechat_minigame)
  {
    name: 'opendesign_publish',
    title: 'OpenDesign · Publish',
    description:
      'Publish or manage external/market releases. PUBLISH & WECHAT SECURITY REDLINE: requires explicit user authorization and passing validation before release; never auto-publish during drafting. target=local_market publishes a workspace game locally. target=cloud_web publishes/deploys, checks status/deploy_status, unpublishes, or lists live HTTPS OpenDesign Cloud links for game/design/motion (via studio+projectId) or standalone HTML (params.targetKind="html", params.sourcePath) (returns settingsHandoff when signed out). target=wechat_minigame manages WeChat Mini Game steps (check action=status first and follow status.guidance; upload private keys are selected only via Studio\'s right-hand Publish → WeChat Mini Game panel—NEVER ask users for key text or local key paths; use set_appid for AppID and confirm only for account/testers/category/review/filing/release; ip_check/preview/upload contact WeChat; on uncertain upload ask user to check console then call confirm_upload(present), and retrying an uncertain version is blocked unless confirmMissing=true).',
    inputSchema: obj(
      {
        target: { enum: ['cloud_web', 'local_market', 'wechat_minigame'] },
        action: { enum: ['publish', 'deploy', 'deploy_status', 'unpublish', 'list', 'status', 'set_appid', 'confirm', 'confirm_upload', 'ip_check', 'preview', 'upload'] },
        studio: studioEnum,
        projectId: idStr,
        requestId: reqId,
        appid: { type: 'string', pattern: '^wx[0-9a-fA-F]{16}$' },
        step: {
          enum: ['account', 'testers', 'category', 'review', 'filing', 'release'],
          description: 'Confirmable milestone only (account, testers, category, review, filing, release). Use action="set_appid" for appid, Studio\'s right-hand Publish panel for key, and ip_check/preview/upload for CI steps.',
        },
        version: { type: 'string', pattern: '^\\d+\\.\\d+\\.\\d+$' },
        desc: { type: 'string', maxLength: 200 },
        confirmMissing: { type: 'boolean' },
        present: { type: 'boolean' },
        params: { type: 'object', additionalProperties: true },
      },
      ['target'],
    ),
    annotations: writeOpen,
  },

  // 14. Host presentation adapter (artifact vs workspace_surface; NO MCP Apps)
  {
    name: 'opendesign_present',
    title: 'OpenDesign · Present',
    description:
      'Read-only host presentation adapter for opening live Studio previews or workspace surfaces. Use target=artifact with studio + projectId (or assetId + versionId) to return previewUrl/handoff; use target=workspace_surface with surface=explore|templates|providers (and optional entry) to open onboarding or provider sign-in/upgrade cards.',
    inputSchema: obj(
      {
        target: { enum: ['artifact', 'workspace_surface'] },
        studio: studioEnum,
        projectId: idStr,
        sessionId: idStr,
        assetId: uuid,
        versionId: uuid,
        animation: { type: 'string', maxLength: 512 },
        surface: { enum: ['explore', 'templates', 'providers'] },
        entry: { enum: [...providerSetupEntries] },
        presentation: { enum: ['foreground', 'background', 'now'] },
        embedded: { type: 'boolean' },
        expectedRevision: rev,
        expectedVersionId: idStr,
      },
      ['target'],
    ),
    annotations: readLocal,
  },

  // 15. Async job mutation (split from read-only polling for clean MCP ToolAnnotations approval boundary)
  {
    name: 'opendesign_job_write',
    title: 'OpenDesign · Job Write',
    description:
      'Mutate async multimodal generation or Motion export jobs: cancel requests cancellation; retry_save saves retained local outputs without another model call; resume rechecks an eligible interrupted Cloud/account task without re-billing. Use opendesign_job_read for polling.',
    inputSchema: obj(
      {
        action: { enum: ['cancel', 'retry_save', 'resume'] },
        jobId: idStr,
        requestId: reqId,
        projectId: idStr,
        studio: studioEnum,
        conversationId: uuid,
      },
      ['action'],
    ),
    annotations: writeOpen,
  },
];

/** Optional low-frequency automation extension (outside 15 base slots; opt-in via OPENDESIGN_ENABLE_AUTOMATION=1). */
export const opendesignAutomationTool: KernelToolDefinition = {
  name: OPENDESIGN_AUTOMATION_TOOL_NAME,
  title: 'OpenDesign · Automation',
  description:
    'Optional automation shell for batch runs, webhook/schedule triggers, and multi-step scenarios. Call opendesign_discover(target=automation) for full command schemas.',
  inputSchema: obj(
    {
      kind: { enum: ['batch', 'trigger', 'scenario'] },
      command: { type: 'string', minLength: 1, maxLength: 60 },
      requestId: reqId,
      params: { type: 'object', additionalProperties: true },
    },
    ['kind', 'command'],
  ),
  annotations: writeOpen,
};

/** Optional MCP App extension (outside 15 base slots; exposed only when host negotiates io.modelcontextprotocol/ui). */
export const opendesignShowVideoTool: KernelToolDefinition = {
  name: OPENDESIGN_SHOW_VIDEO_TOOL_NAME,
  title: 'OpenDesign · Final Video',
  description:
    'Optional MCP App fallback player for a verified completed MP4 export when host-native video preview is unavailable. Read-only; call once after export completes, never during authoring.',
  inputSchema: obj({ projectId: idStr, workId: uuid }, ['projectId', 'workId']),
  annotations: readLocal,
  _meta: { ui: { resourceUri: inlineVideoUri }, 'openai/ui': { preferredModelDisplayMode: 'inline' } },
};

export const OPENDESIGN_OPTIONAL_APP_NAMES = new Set([
  opendesignShowVideoTool.name,
  OPENDESIGN_TEMPLATE_APP_NAME,
]);

export const OPENDESIGN_OPTIONAL_EXTENSION_NAMES = new Set([
  opendesignAutomationTool.name,
  ...OPENDESIGN_OPTIONAL_APP_NAMES,
]);

const kernelToolMap = new Map<string, KernelToolDefinition>([
  ...OPENDESIGN_KERNEL_TOOLS.map(tool => [tool.name, tool] as const),
  [opendesignAutomationTool.name, opendesignAutomationTool],
]);

export {
  isAutomationEnabled,
  isKernelLegacyExplicit,
  isKernelV2Enabled,
  resolveDefaultV2KernelMode,
} from './kernel-mode.ts';

export function isKernelToolName(name: unknown): name is string {
  return typeof name === 'string' && (kernelToolMap.has(name) || OPENDESIGN_OPTIONAL_APP_NAMES.has(name));
}

export function getKernelTool(name: string): KernelToolDefinition | undefined {
  if (name === opendesignShowVideoTool.name) return opendesignShowVideoTool;
  return kernelToolMap.get(name);
}

const CONTROL_PARAM_KEYS = ['action', 'subAction', 'command', 'operation'] as const;

function hasConflictingControlParams(
  params: Record<string, unknown>,
  allowedKeys: readonly string[],
  expectedValue?: string,
): boolean {
  for (const key of CONTROL_PARAM_KEYS) {
    const value = params[key];
    if (value === undefined) continue;
    if (!allowedKeys.includes(key)) return true;
    if (typeof value !== 'string' || (expectedValue !== undefined && value !== expectedValue)) return true;
  }
  return false;
}

/**
 * Authorization annotations for Kernel v2 tools (used by HTTP scope="read" enforcement).
 * Job read/write are now split at tool level (opendesign_job_read vs opendesign_job_write)
 * so external MCP hosts also honor static ToolAnnotations.readOnlyHint cleanly.
 */
export function kernelToolAnnotations(name: string, args: unknown): KernelToolAnnotations | undefined {
  const input = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  if (name === 'opendesign_job_read') return readOpen;
  if (name === 'opendesign_job_write') return writeOpen;
  if (name === 'opendesign_publish') {
    const target = typeof input.target === 'string' ? input.target : '';
    const params = (input.params && typeof input.params === 'object' ? input.params : {}) as Record<string, unknown>;
    if (target === 'local_market') return writeOpen;
    if (target === 'wechat_minigame') {
      const action = typeof input.action === 'string'
        ? input.action
        : typeof params.subAction === 'string'
          ? params.subAction
          : typeof params.action === 'string'
            ? params.action
            : '';
      if (action === 'status' && !hasConflictingControlParams(params, ['subAction', 'action'], action)) {
        return readOpen;
      }
      return writeOpen;
    }
    if (target === 'cloud_web') {
      const action = typeof input.action === 'string'
        ? input.action
        : typeof params.subAction === 'string'
          ? params.subAction
          : typeof params.action === 'string'
            ? params.action
            : typeof params.command === 'string'
              ? params.command
              : '';
      if (
        (action === 'deploy_status' || action === 'status' || action === 'list')
        && !hasConflictingControlParams(params, ['subAction', 'action', 'command'], action)
      ) {
        return readOpen;
      }
    }
    return writeOpen;
  }
  if (name === 'opendesign_studio_action') {
    const studio = typeof input.studio === 'string' ? input.studio : '';
    const action = typeof input.action === 'string' ? input.action : '';
    const params = (input.params && typeof input.params === 'object' ? input.params : {}) as Record<string, unknown>;
    const op = getStudioSpec(studio)?.actions[action];
    if (!op) return writeLocal;
    if (op.readOnly) {
      return hasConflictingControlParams(params, []) ? writeLocal : readLocal;
    }
    if (op.readOnlySubActions?.length) {
      if (action === 'captions') {
        const cmd = typeof params.command === 'string' ? params.command : '';
        if (op.readOnlySubActions.includes(cmd) && !hasConflictingControlParams(params, ['command'], cmd)) {
          return readLocal;
        }
      } else {
        const subAction = typeof params.subAction === 'string'
          ? params.subAction
          : typeof params.action === 'string'
            ? params.action
            : '';
        if (op.readOnlySubActions.includes(subAction) && !hasConflictingControlParams(params, ['subAction', 'action'], subAction)) {
          return readLocal;
        }
      }
    }
    return op.approvalPolicy === 'external_action' ? writeOpen : writeLocal;
  }
  return getKernelTool(name)?.annotations;
}

export function resolveKernelEnvelope(name: string, args: unknown): ResponseEnvelopeKind {
  const input = (args && typeof args === 'object' ? args : {}) as Record<string, unknown>;
  if (name === 'opendesign_asset_read' && input.action === 'read') return 'multimodal_blocks';
  if (name === 'opendesign_publish' && input.target === 'local_market') return 'playable_url';
  if (name === 'opendesign_project_read' || name === 'opendesign_project_write' || name === 'opendesign_present') {
    if (input.studio === 'game') return 'playable_url';
  }
  if (name === 'opendesign_studio_action' && typeof input.studio === 'string' && typeof input.action === 'string') {
    return findStudioOperation(input.studio, 'actions', input.action)?.responseEnvelope ?? 'json';
  }
  return 'json';
}

export function kernelInstructions(): string {
  return [
    'You are connected to OpenDesign (Game, Design, Motion, and Media workspace) via 15 base opendesign_* tools.',
    'Before authoring in any studio, read opendesign://workflow/<domain>/start (domain=game|design|motion|media) via resources/read or opendesign_catalog(kind=workflows, action=get, id="<domain>/start").',
    'Always pass explicit studio ("game"|"design"|"motion") on project/file/verify/studio_action calls.',
    'Use opendesign_job_read for approval-free polling, opendesign_job_write for cancel/resume/retry_save, and opendesign_publish for local_market/cloud_web/wechat_minigame releases.',
    'Respect StudioSpec.filePolicy locks, reuse stable requestId on retries, never ask for WeChat private key text/paths, and never hard-delete projects.',
  ].join(' ');
}

function containsOneOf(schema: unknown): boolean {
  if (!schema || typeof schema !== 'object') return false;
  if (Array.isArray(schema)) return schema.some(containsOneOf);
  const record = schema as Record<string, unknown>;
  if ('oneOf' in record) return true;
  return Object.values(record).some(containsOneOf);
}

/**
 * Deterministic CI hard-gate evaluator for OpenDesign Kernel v2 (Arm B).
 * Enforces: <= 15 base tools, <= 4.5 KB single tool, <= 700 / <= 1200 tiered descriptions,
 * <= 28 KB total payload, <= 2 KB initialize.instructions, zero oneOf schemas,
 * and tool-level readOnlyHint=true on opendesign_job_read.
 */
export function evaluateKernelGates(
  tools: readonly KernelToolDefinition[] = OPENDESIGN_KERNEL_TOOLS,
  instructions: string = kernelInstructions(),
): KernelGateReport {
  const violations: KernelGateViolation[] = [];
  const redlineSet = new Set<string>(KERNEL_GATE_LIMITS.redlineTools);
  const perTool: KernelGateReport['perTool'] = [];
  let maxSingleToolBytes = 0;

  const encoder = new TextEncoder();
  const totalPayloadBytes = encoder.encode(JSON.stringify(tools)).byteLength;
  const instructionsBytes = encoder.encode(instructions).byteLength;

  if (tools.length > KERNEL_GATE_LIMITS.maxBaseTools) {
    violations.push({
      rule: 'max_base_tools',
      actual: tools.length,
      limit: KERNEL_GATE_LIMITS.maxBaseTools,
      detail: `Base Kernel tool count (${tools.length}) exceeds hard cap (${KERNEL_GATE_LIMITS.maxBaseTools})`,
    });
  }

  for (const tool of tools) {
    const bytes = encoder.encode(JSON.stringify(tool)).byteLength;
    if (bytes > maxSingleToolBytes) maxSingleToolBytes = bytes;
    const isRedline = redlineSet.has(tool.name);
    const descriptionLimit = isRedline
      ? KERNEL_GATE_LIMITS.maxRedlineDescriptionChars
      : KERNEL_GATE_LIMITS.maxRegularDescriptionChars;
    const descriptionChars = tool.description.length;

    perTool.push({
      name: tool.name,
      bytes,
      descriptionChars,
      descriptionLimit,
      isRedline,
    });

    if (bytes > KERNEL_GATE_LIMITS.maxSingleToolBytes) {
      violations.push({
        rule: 'max_single_tool_bytes',
        tool: tool.name,
        actual: bytes,
        limit: KERNEL_GATE_LIMITS.maxSingleToolBytes,
        detail: `${tool.name} payload (${bytes} B) exceeds single-tool hard cap (${KERNEL_GATE_LIMITS.maxSingleToolBytes} B)`,
      });
    }
    if (descriptionChars > descriptionLimit) {
      violations.push({
        rule: 'max_description_chars',
        tool: tool.name,
        actual: descriptionChars,
        limit: descriptionLimit,
        detail: `${tool.name} description (${descriptionChars} chars) exceeds ${isRedline ? 'redline' : 'regular'} limit (${descriptionLimit} chars)`,
      });
    }
    if (containsOneOf(tool.inputSchema)) {
      violations.push({
        rule: 'no_oneof_schema',
        tool: tool.name,
        actual: 1,
        limit: 0,
        detail: `${tool.name} inputSchema must not use oneOf (use flat optional fields instead)`,
      });
    }
    if (tool.name === 'opendesign_job_read' && tool.annotations.readOnlyHint !== true) {
      violations.push({
        rule: 'job_read_readonly_hint',
        tool: tool.name,
        actual: 0,
        limit: 1,
        detail: 'opendesign_job_read must advertise tool-level annotations.readOnlyHint=true',
      });
    }
  }

  if (totalPayloadBytes > KERNEL_GATE_LIMITS.maxTotalPayloadBytes) {
    violations.push({
      rule: 'max_total_payload_bytes',
      actual: totalPayloadBytes,
      limit: KERNEL_GATE_LIMITS.maxTotalPayloadBytes,
      detail: `Total tools/list payload (${totalPayloadBytes} B) exceeds hard cap (${KERNEL_GATE_LIMITS.maxTotalPayloadBytes} B)`,
    });
  }

  if (instructionsBytes > KERNEL_GATE_LIMITS.maxInstructionsBytes) {
    violations.push({
      rule: 'max_instructions_bytes',
      actual: instructionsBytes,
      limit: KERNEL_GATE_LIMITS.maxInstructionsBytes,
      detail: `initialize.instructions (${instructionsBytes} B) exceeds hard cap (${KERNEL_GATE_LIMITS.maxInstructionsBytes} B)`,
    });
  }

  return {
    ok: violations.length === 0,
    baseToolCount: tools.length,
    totalPayloadBytes,
    maxSingleToolBytes,
    instructionsBytes,
    perTool,
    violations,
  };
}
