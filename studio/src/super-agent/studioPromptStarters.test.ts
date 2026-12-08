import { describe, expect, it } from 'vitest';
import {
  getStudioPromptStarters,
  getStudioRandomInspirations,
  pickNextRandomInspiration,
  resolvePromptStarterStudio,
  type PromptStarterStudio,
} from './studioPromptStarters';

const ALL_STUDIOS: PromptStarterStudio[] = [
  'default',
  'game',
  'motion',
  'design',
  'image',
  'video',
  'music',
  'sfx',
  'speech',
];

describe('studioPromptStarters', () => {
  it('provides curated visual cards and a 10-item non-overlapping random inspiration pool per studio', () => {
    for (const studio of ALL_STUDIOS) {
      for (const locale of ['en', 'zh-CN']) {
        const cards = getStudioPromptStarters(studio, locale);
        const pool = getStudioRandomInspirations(studio, locale);

        expect(cards.length).toBeGreaterThanOrEqual(3);
        expect(pool).toHaveLength(10);

        const cardPrompts = new Set(cards.map(card => card.prompt.trim()));
        for (const card of cards) {
          expect(card.label.trim().length).toBeGreaterThan(0);
          expect(card.hint.trim().length).toBeGreaterThan(0);
          expect(card.prompt.trim().length).toBeGreaterThan(10);
          expect(card.coverUrl.length).toBeGreaterThan(0);
        }
        for (const prompt of pool) {
          expect(prompt.trim().length).toBeGreaterThan(10);
          expect(cardPrompts.has(prompt.trim())).toBe(false);
        }
      }
    }
  });

  it('picks a different random inspiration without repeating current text or last pick', () => {
    const pool = ['Prompt A', 'Prompt B', 'Prompt C'];
    for (let i = 0; i < 12; i += 1) {
      const picked = pickNextRandomInspiration(pool, 'Prompt A', 'Prompt B');
      expect(picked).toBe('Prompt C');
    }
  });

  it('maps Super Agent mode ids accurately and returns null for non-studio modes', () => {
    expect(resolvePromptStarterStudio(undefined)).toBe('default');
    expect(resolvePromptStarterStudio('game')).toBe('game');
    expect(resolvePromptStarterStudio('motion')).toBe('motion');
    expect(resolvePromptStarterStudio('design')).toBe('design');
    expect(resolvePromptStarterStudio('media')).toBe('video');
    expect(resolvePromptStarterStudio('audio')).toBe('music');
    expect(resolvePromptStarterStudio('audio', 'sfx')).toBe('sfx');
    expect(resolvePromptStarterStudio('audio', 'voiceover')).toBe('speech');
    expect(resolvePromptStarterStudio('audio', 'speech')).toBe('speech');
    expect(resolvePromptStarterStudio('coding')).toBeNull();
    expect(resolvePromptStarterStudio('research')).toBeNull();
  });
});
