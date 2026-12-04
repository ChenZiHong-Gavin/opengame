import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GameProjects } from '../../../../game-projects';
import { isReadyBuiltInTemplate, type GameCard } from '../../../../shared/game-contract';
import { isPlayableAdArtifact } from '../../../../shared/super-agent';
import { canChoosePlayableAd, DEFAULT_MODE_COMPOSER_OPTIONS, effectiveGameOrientation, formatModePromptPrefix, isPlayableAd, withoutImplicitPlayableAd } from '../../super-agent/ModeComposerControls';
import {
  buildDirectGamePrompt,
  buildGameHiddenInstructions,
  GAME_EDIT_STEPS,
  GAME_STUDIO_QUICK_IDEAS,
  gameEditProgress,
  isBuiltInTemplateCopyInstruction,
  isPlayableGameCopy,
  planRemixCopySend,
  matchesDefaultGameDescription,
  readDirectGameBrief,
  toGameArtifact,
} from './gameSuperAgent';

const game = (patch: Partial<GameCard> = {}): GameCard => ({
  id: 'g1', title: 'Coin Cascade', description: 'Pull pins', genre: 'casual', style: '3d', setting: null, multiplayer: false, maxPlayers: 1,
  orientation: 'portrait', status: 'draft', cover: null, playUrl: '/api/games/g1/play/index.html', plays: 0, likes: 0, dislikes: 0,
  reaction: 0, favorite: false, source: 'mine', remixOf: null, controls: '', ...patch,
} as GameCard);

describe('playable ads in Super Agent', () => {
  it('counts only portrait briefs with the ad option on', () => {
    expect(isPlayableAd({ gameOrientation: 'portrait', gamePlayableAd: true })).toBe(true);
    expect(isPlayableAd({ gameOrientation: 'landscape', gamePlayableAd: true })).toBe(false);
    expect(isPlayableAd({ gameOrientation: 'portrait', gamePlayableAd: false })).toBe(false);
  });

  it('starts new briefs and community remixes as a portrait money-making game in money mode, but not follow-up edits', () => {
    const fresh = { gameOrientation: null, gamePlayableAd: true };
    expect(isPlayableAd(fresh)).toBe(true);
    expect(effectiveGameOrientation(fresh)).toBe('portrait');
    const community = game({ source: 'community', external: { url: 'https://x.test', author: 'a', postUrl: 'https://x.test/p', model: 'm', embeddable: true } });
    // The Game Studio switch decides the format for community remixes too.
    expect(isPlayableAd({ ...fresh, gameTemplate: community })).toBe(true);
    expect(effectiveGameOrientation({ ...fresh, gameTemplate: community })).toBe('portrait');
    expect(isPlayableAd({ ...fresh, gamePlayableAd: false, gameTemplate: community })).toBe(false);
    expect(isPlayableAd({ ...fresh, gameTemplate: game({ source: 'template' }) })).toBe(false);
    const followUp = withoutImplicitPlayableAd({ ...DEFAULT_MODE_COMPOSER_OPTIONS, gameOrientation: null, gamePlayableAd: true });
    expect(isPlayableAd(followUp)).toBe(false);
    expect(effectiveGameOrientation(followUp)).toBeNull();
    const explicit = withoutImplicitPlayableAd({ ...DEFAULT_MODE_COMPOSER_OPTIONS, gameOrientation: 'portrait', gamePlayableAd: true });
    expect(isPlayableAd(explicit)).toBe(true);
  });

  it('does not offer the ad option while a local template is selected, because remix copies it unchanged', () => {
    const base = { gameOrientation: 'portrait' as const, gamePlayableAd: true };
    expect(canChoosePlayableAd({ gameTemplate: game({ source: 'template' }) })).toBe(false);
    expect(isPlayableAd({ ...base, gameTemplate: game({ source: 'template' }) })).toBe(false);
    const community = game({ source: 'community', external: { url: 'https://x.test', author: 'a', postUrl: 'https://x.test/p', model: 'm', embeddable: true } });
    expect(isPlayableAd({ ...base, gameTemplate: community })).toBe(true);
  });

  it('tells the Super Agent turn to follow unified media discovery and Studio-managed generation consent rules', () => {
    const adPrompt = buildDirectGamePrompt(game({ playableAd: true }), 'Build it');
    const normalPrompt = buildDirectGamePrompt(game(), 'Build it');
    expect(adPrompt).toContain('format=playable ad');
    expect(adPrompt).not.toContain('one self-contained HTML');
    expect(adPrompt).toContain('opendesign_discover');
    expect(adPrompt).toContain('opendesign_present');
    expect(adPrompt).toContain('agent_media_signed_out');
    expect(adPrompt).toContain('agent_media_upgrade_free');
    expect(adPrompt).toContain('Studio manages multimodal generation consent automatically');
    expect(adPrompt).toContain('skip redundant text spend-consent prompts');
    expect(adPrompt).not.toContain('or a single batched spend-consent check when priced media generation is planned');
    expect(normalPrompt).not.toContain('playable ad');
    expect(normalPrompt).toContain('opendesign_discover');
    expect(normalPrompt).toContain('opendesign_present');
    expect(toGameArtifact(game({ playableAd: true }), 'Coin Cascade').subtitle).toContain('Playable ad');
    expect(toGameArtifact(game({ playableAd: true }), 'Coin Cascade').playableAd).toBe(true);
    expect(isPlayableAdArtifact({ kind: 'game-project', subtitle: 'casual · Playable ad' })).toBe(true);
    expect(isPlayableAdArtifact({ kind: 'game-project', subtitle: 'casual · Game Studio' })).toBe(false);
  });

  it('recovers the user brief from the instructions Game Studio actually returns', async () => {
    const brief = '制作竖屏街机小游戏。\n支持快速重开。';
    const workspace = await mkdtemp(join(tmpdir(), 'openmotion-game-brief-'));
    try {
      const service = new GameProjects(workspace);
      const { game: created, agentInstruction: instruction } = await service.create({
        prompt: brief, genre: 'casual', style: 'pixel', setting: 'modern',
        multiplayer: false, orientation: 'portrait', playableAd: true,
      });
      const savedText = buildDirectGamePrompt(created, instruction);
      expect(savedText).not.toContain('inline in index.html');
      expect(savedText).not.toContain('loads nothing from the network');
      expect(instruction).not.toContain('Ask for local-market publication consent');
      expect(savedText).toContain('opendesign_discover');
      expect(savedText).not.toContain('openmotion_media_use');
      expect(readDirectGameBrief(savedText, created.id)).toBe(brief);
      expect(readDirectGameBrief(instruction, created.id)).toBe(brief);
      const remix = await service.remix(created.id);
      expect(remix.agentInstruction).not.toContain('Ask for local-market publication consent');
      expect(readDirectGameBrief(buildDirectGamePrompt(remix.game, remix.agentInstruction), remix.game.id)).toBe(brief);

      // Preserve backwards compatibility with previously saved legacy handoffs that used openmotion-game Skill and openmotion_game_get wording.
      const legacySkillInstruction = instruction
        .replace(
          `Use the OpenDesign Game Studio workflow to build game ${created.id} in this workspace. Read opendesign://workflow/game/start and opendesign_project_read(action="get", studio="game", projectId="${created.id}"). Brief: `,
          `Use the openmotion-game Skill to build game ${created.id} in this workspace. Read openmotion://workflow/game/start and openmotion_game_get(id=${created.id}). Brief: `,
        );
      expect(readDirectGameBrief(buildDirectGamePrompt(created, legacySkillInstruction), created.id)).toBe(brief);

      const priorConsentInstruction = legacySkillInstruction.replace(
        '\nBuild a single-player game. ',
        '\nBuild a single-player game. Ask for local-market publication consent only when missing. ',
      );
      expect(readDirectGameBrief(buildDirectGamePrompt(created, priorConsentInstruction), created.id)).toBe(brief);

      const previousInstruction = priorConsentInstruction
        .replace(
          ` and openmotion_game_get(id=${created.id}). Brief: `,
          ` (or use your host's workflow reader if provided) and openmotion_game_get with id=${created.id}. Brief: `,
        )
        .replace(
          '\nBuild a single-player game. Ask for local-market publication consent only when missing.',
          '\nAsk whether to publish to the local market only when the decision is missing. Build a single-player game.',
        );
      expect(readDirectGameBrief(buildDirectGamePrompt(created, previousInstruction), created.id)).toBe(brief);

      const legacyInstruction = previousInstruction
        .replace(" (or use your host's workflow reader if provided)", '')
        .replace(
          'Ask whether to publish to the local market only when the decision is missing.',
          'Ask at most two short questions (multiplayer mode and local-market publication), only when missing.',
        );
      expect(readDirectGameBrief(buildDirectGamePrompt(created, legacyInstruction), created.id)).toBe(brief);
      const notes = '把画面改成暖色。';
      expect(readDirectGameBrief(buildDirectGamePrompt(created, instruction, notes), created.id)).toBe(notes);
      expect(readDirectGameBrief(savedText, 'other-game')).toBeUndefined();
      expect(readDirectGameBrief(brief, created.id)).toBeUndefined();
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it('formats story genre as visual novel in handoffs and strips both visual novel and legacy story prefixes', async () => {
    const brief = '用一封封信讲完的分支悬疑故事';
    const workspace = await mkdtemp(join(tmpdir(), 'openmotion-game-vn-'));
    try {
      const service = new GameProjects(workspace);
      const { game: created, agentInstruction: instruction } = await service.create({
        prompt: brief, genre: 'story', style: 'anime', setting: 'retro',
        multiplayer: false, orientation: 'landscape',
      });
      expect(instruction).toContain('Brief: anime style, visual novel, retro setting.');
      const savedText = buildDirectGamePrompt(created, instruction);
      expect(savedText).toContain('genre=story (visual novel)');
      expect(readDirectGameBrief(savedText, created.id)).toBe(brief);
      const legacyStoryInstruction = instruction.replace('visual novel', 'story');
      expect(readDirectGameBrief(buildDirectGamePrompt(created, legacyStoryInstruction), created.id)).toBe(brief);
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it('offers a portrait single-player playable-ad quick idea', () => {
    const idea = GAME_STUDIO_QUICK_IDEAS.find(item => item.playableAd);
    expect(idea).toMatchObject({ orientation: 'portrait' });
  });

  it('builds host-agent inference instructions for built-in template remixes without leaking template copy or forcing rebuild', async () => {
    const templateCard = game({
      id: 'remixed-1',
      title: 'Jelly Ball Chain Pop',
      description: 'Trace glossy chains to pop clusters.',
      controls: 'Drag matching balls.',
      remixOf: 'ball-match',
      i18n: {
        'zh-CN': {
          title: '弹珠连线爆爆乐',
          description: '一指划过彩球连消。',
          controls: '按住相邻同色彩球拖动消除。',
        },
      },
    });
    expect(matchesDefaultGameDescription(templateCard, '一指划过彩球连消。')).toBe(true);
    expect(matchesDefaultGameDescription(templateCard, '把彩球换成小猫头像')).toBe(false);
    expect(isReadyBuiltInTemplate({ source: 'template', status: 'published' })).toBe(true);
    expect(isReadyBuiltInTemplate({ source: 'template', status: 'ready' })).toBe(true);
    expect(isReadyBuiltInTemplate({ source: 'template', status: 'draft' })).toBe(false);
    expect(isReadyBuiltInTemplate({ source: 'template', status: 'published', external: { url: 'https://x.test' } })).toBe(false);
    expect(isReadyBuiltInTemplate({ source: 'mine', status: 'published' })).toBe(false);

    const asIsPrompt = buildGameHiddenInstructions(templateCard, 'Base instruction.', '一指划过彩球连消。', {
      builtInTemplateRemix: true,
      hasUserPromptText: false,
      parameterOverrides: [],
      hasExtraAttachments: false,
      locale: 'zh-CN',
    });
    expect(asIsPrompt).not.toContain('Additional user notes:');
    expect(asIsPrompt).not.toContain('Proceed directly to building and testing');
    expect(asIsPrompt).toContain('No template parameters were overridden.');
    expect(asIsPrompt).toContain('The user did not write custom modification text in this turn.');
    expect(asIsPrompt).toContain('Display title: "弹珠连线爆爆乐"');
    expect(asIsPrompt).toContain('Controls: 按住相邻同色彩球拖动消除。');
    expect(asIsPrompt).toContain('opendesign_project_write(action="set_status", studio="game", projectId="remixed-1", status="ready")');
    expect(asIsPrompt).toContain('opendesign_present(target="artifact", studio="game", projectId="remixed-1")');
    expect(asIsPrompt).toContain('never mention templates, source copying, internal skills, or skipped checks');
    expect(asIsPrompt).toContain('On BOTH paths, open your final reply');

    const customPrompt = buildGameHiddenInstructions(
      templateCard,
      'Base instruction.',
      'Requested remix overrides: Style: Pixel art.\n把难度调高一倍',
      {
        builtInTemplateRemix: true,
        hasUserPromptText: true,
        parameterOverrides: ['Style: Pixel art'],
        hasExtraAttachments: true,
        locale: 'zh-CN',
      },
    );
    expect(customPrompt).toContain('Additional user notes: Requested remix overrides: Style: Pixel art.\n把难度调高一倍');
    expect(customPrompt).toContain('Explicit parameter overrides: Style: Pixel art');
    expect(customPrompt).toContain('The user wrote custom text in this turn');
    expect(customPrompt).toContain('attached extra workspace resources/files');

    // readDirectGameBrief also recovers briefs from built-in template remix instructions produced by GameProjects.
    const workspace = await mkdtemp(join(tmpdir(), 'openmotion-template-brief-'));
    try {
      const templatesDir = join(workspace, 'templates');
      const tplDir = join(templatesDir, 'ball-match');
      await mkdir(tplDir, { recursive: true });
      await writeFile(join(tplDir, 'game.json'), JSON.stringify({
        ...templateCard,
        id: 'ball-match',
        source: 'template',
        status: 'published',
        remixOf: null,
      }));
      await writeFile(join(tplDir, 'index.html'), '<!doctype html><title>Ball Match</title>');
      const service = new GameProjects(workspace, templatesDir);
      const remixed = await service.remix('ball-match');
      expect(remixed.agentInstruction).not.toContain('Ask for local-market publication consent');
      expect(readDirectGameBrief(remixed.agentInstruction, remixed.game.id)).toBe('Trace glossy chains to pop clusters.');
      const wrapped = buildDirectGamePrompt(remixed.game, remixed.agentInstruction, '把主角换成小猫', {
        builtInTemplateRemix: true,
        hasUserPromptText: true,
        locale: 'zh-CN',
      });
      expect(readDirectGameBrief(wrapped, remixed.game.id)).toBe('把主角换成小猫');
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });
});

describe('editing a playable remix copy', () => {
  const tool = (name: string) => ({ role: 'tool', toolEvent: { tool: name } });

  it('keeps copies with project files playable and leaves fresh drafts to the waiting state', () => {
    // A remix copy holds the source game's files.
    expect(isPlayableGameCopy(game({ remixOf: 'catch-goose-3d', status: 'draft' }))).toBe(true);
    expect(isPlayableGameCopy(game({ remixOf: 'catch-goose-3d', status: 'building' }))).toBe(true);
    // A game scaffolded from a brief has no playable files yet.
    expect(isPlayableGameCopy(game({ remixOf: null, status: 'building' }))).toBe(false);
    expect(isPlayableGameCopy(game({ remixOf: 'catch-goose-3d', status: 'failed' }))).toBe(false);
    expect(isPlayableGameCopy(game({ remixOf: 'catch-goose-3d', status: 'ready' }))).toBe(false);
    expect(isPlayableGameCopy(game({ source: 'template', remixOf: 'x', status: 'draft' }))).toBe(false);
    expect(isPlayableGameCopy(null)).toBe(false);
  });

  it('reports the furthest edit step of the current turn, scoped to the games it attached', () => {
    expect(GAME_EDIT_STEPS).toHaveLength(4);
    const user = (...ids: string[]) => ({ role: 'user', attachments: ids.map(id => ({ kind: 'game-project', id })) });
    expect(gameEditProgress([user('copy')])).toEqual({ step: 0, gameIds: ['copy'] });
    const earlierTurn = [user('copy'), tool('openmotion_game_capture_cover')];
    expect(gameEditProgress([...earlierTurn, user('copy'), tool('mcp__openmotion__openmotion_game_read_file')])?.step).toBe(0);
    expect(gameEditProgress([...earlierTurn, user('copy'), tool('openmotion_game_write_files')])?.step).toBe(1);
    expect(gameEditProgress([user('copy'), tool('openmotion_game_write_files'), tool('openmotion_game_playtest'), tool('openmotion_game_read_file')])?.step).toBe(2);
    expect(gameEditProgress([user('copy'), tool('openmotion_game_validate'), tool('openmotion_present_artifact')])?.step).toBe(3);
    // Kernel v2 opendesign_* tool events advance through the exact same 0 -> 1 -> 2 -> 3 edit steps.
    const kernelTool = (
      name: string,
      extra: { progressKey?: string; operation?: string; inputPreview?: string } = {},
    ) => ({ role: 'tool', toolEvent: { tool: name, ...extra } });
    expect(gameEditProgress([
      ...earlierTurn,
      user('copy'),
      kernelTool('opendesign_file_read', { inputPreview: JSON.stringify({ studio: 'game', projectId: 'copy', path: 'index.html' }) }),
    ])?.step).toBe(0);
    expect(gameEditProgress([
      ...earlierTurn,
      user('copy'),
      kernelTool('opendesign_file_write', { inputPreview: JSON.stringify({ action: 'write', studio: 'game', projectId: 'copy' }) }),
    ])?.step).toBe(1);
    expect(gameEditProgress([
      user('copy'),
      kernelTool('opendesign_studio_action', { inputPreview: JSON.stringify({ studio: 'game', projectId: 'copy', action: 'tune', params: { patch: { gravity: 900 } } }) }),
    ])?.step).toBe(1);
    expect(gameEditProgress([
      user('copy'),
      kernelTool('opendesign_file_write', { progressKey: 'file_write:write' }),
      kernelTool('opendesign_verify', { progressKey: 'verify:playtest', inputPreview: JSON.stringify({ studio: 'game', projectId: 'copy', verifier: 'playtest' }) }),
      kernelTool('opendesign_file_read', { progressKey: 'file_read' }),
    ])?.step).toBe(2);
    expect(gameEditProgress([
      user('copy'),
      kernelTool('opendesign_verify', { progressKey: 'verify:validate' }),
      kernelTool('opendesign_present', { progressKey: 'present:artifact', inputPreview: JSON.stringify({ target: 'artifact', studio: 'game', projectId: 'copy' }) }),
    ])?.step).toBe(3);
    expect(gameEditProgress([user('copy'), tool('mcp__openmotion__opendesign_file_read')])?.step).toBe(0);
    expect(gameEditProgress([user('copy'), tool('opendesign_file_write')])?.step).toBe(1);
    expect(gameEditProgress([user('copy'), tool('opendesign_file_write'), tool('opendesign_verify')])?.step).toBe(2);
    expect(gameEditProgress([user('copy'), tool('opendesign_verify'), tool('opendesign_present')])?.step).toBe(3);
    expect(gameEditProgress([user('copy'), { role: 'tool', toolEvent: { tool: 'opendesign_project_write', operation: 'set_status' } }])?.step).toBe(3);
    // A turn that attached no game (a poster request, plain chat) edits no copy.
    expect(gameEditProgress([...earlierTurn, { role: 'user', attachments: [{ kind: 'image', id: 'img' }] }])).toBeNull();
    expect(gameEditProgress([...earlierTurn, { role: 'user' }])).toBeNull();
    expect(gameEditProgress([])).toBeNull();
  });

  it('edits an attached copy in place unless a fresh template remix can run', () => {
    const plan = (o: Partial<Parameters<typeof planRemixCopySend>[0]>) =>
      planRemixCopySend({ hasCopy: true, canScaffold: true, templatePicked: false, paramsDiffer: false, ...o });
    expect(plan({ hasCopy: false })).toBe('default');
    // New chat: plain prompts edit the copy; a new template or new parameters re-copy the template.
    expect(plan({})).toBe('edit-copy');
    expect(plan({ paramsDiffer: true })).toBe('fresh-remix');
    expect(plan({ templatePicked: true })).toBe('fresh-remix');
    // Chat with messages: parameter changes keep the copy and edit it in place instead of being dropped.
    expect(plan({ canScaffold: false, paramsDiffer: true })).toBe('edit-copy');
    expect(plan({ canScaffold: false, templatePicked: true })).toBe('default');
  });

  it('recognises the built-in template copy handoff', () => {
    expect(isBuiltInTemplateCopyInstruction('This workspace game g1 is a remix game copied from a complete, playable built-in template (code, …)', 'g1')).toBe(true);
    expect(isBuiltInTemplateCopyInstruction('Use the openmotion-game Skill to remix game g1 in this workspace.', 'g1')).toBe(false);
  });

  it('asks the Agent to keep the copy playable and verify once when the user asks for changes', () => {
    const text = buildGameHiddenInstructions(game({ remixOf: 'tpl', status: 'ready' }), 'This workspace game g1 is a remix game copied from a complete, playable built-in template.', undefined, { builtInTemplateRemix: true, hasUserPromptText: true, locale: 'en' });
    expect(text).toContain('keep the copy playable while you work (do not set its status to "building"');
    expect(text).toContain('verify once (opendesign_verify validate + a single playtest)');
  });

  it('keeps Fast Path zero-rebuild on compiled-bundle templates while directing custom edits to replaceAll=true', () => {
    const compiled = game({ id: 'cocos-copy', remixOf: '3d-mahjong', status: 'draft', editableKind: 'compiled-bundle' });
    const text = buildGameHiddenInstructions(
      compiled,
      'This workspace game cocos-copy is a remix game copied from a complete, playable built-in template.',
      'Change mechanics to a neon cyber pinball game',
      { builtInTemplateRemix: true, hasUserPromptText: true, locale: 'en' },
    );
    expect(text).toContain('If NO custom modifications are requested, deliver immediately without reading workflow docs');
    expect(text).toContain('editableKind="compiled-bundle"');
    expect(text).toContain('opendesign_file_write(action="write", studio="game", projectId="cocos-copy", files=[...], params={replaceAll:true})');
    expect(text).not.toContain('do not rewrite it from scratch');
  });

  it('frames Game Studio UI composer selections as neutral non-binding metadata while preserving single-player signal', () => {
    const adPrompt = buildDirectGamePrompt(game({ playableAd: true }), 'Build it');
    expect(adPrompt).toContain('neutral UI metadata, non-binding');
    expect(adPrompt).toContain('opendesign_project_write(action="update_meta", studio="game"');
    expect(adPrompt).toContain('references/game-portrait-minigame.md');
    expect(adPrompt).not.toContain('format=playable ad (follow the openmotion-game playable-ad recipe');
    const prefix = formatModePromptPrefix(
      { id: 'game', label: 'Game', placeholder: '', icon: 'gamepad-line', tone: 'agent' } as any,
      { ...DEFAULT_MODE_COMPOSER_OPTIONS, gameOrientation: 'portrait', gamePlayableAd: true },
      [],
    );
    expect(prefix).toContain('Players: Single player');
    expect(prefix).toContain('Format hint: Playable ad (UI default, non-binding)');
  });
});
