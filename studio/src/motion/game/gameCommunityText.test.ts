import { describe, expect, it } from 'vitest';
import type { CommunityFeedItem } from './gameCommunityFeedData';
import { communityLanguageAvailable, communityPackFor, communityText, type CommunityLocalePack } from './gameCommunityText';

const item = {
  id: 'post',
  title: { en: 'English title', 'zh-CN': '中文标题' },
  summary: { en: 'English summary', 'zh-CN': '中文摘要' },
  keyPoints: { en: ['one', 'two'], 'zh-CN': ['一', '二'] },
  topicId: 'steam-rules',
} as unknown as CommunityFeedItem;

const pack: CommunityLocalePack = {
  locale: 'ja',
  items: { post: { title: '日本語のタイトル', summary: '日本語の要約', keyPoints: ['一つ目', '二つ目'] } },
  topics: { 'steam-rules': 'Steam の審査待ちと新ルール' },
};

describe('community text by language', () => {
  it('reads Chinese and English from the item itself', () => {
    expect(communityText('zh-CN', null).title(item)).toBe('中文标题');
    expect(communityText('en', null).summary(item)).toBe('English summary');
    expect(communityText('zh-CN', null).keyPoints(item)).toEqual(['一', '二']);
  });

  it('uses the language file for other locales and says which language the text is in', () => {
    const text = communityText('ja', pack);
    expect(text.title(item)).toBe('日本語のタイトル');
    expect(text.keyPoints(item)).toEqual(['一つ目', '二つ目']);
    expect(text.topic('steam-rules')).toBe('Steam の審査待ちと新ルール');
    expect(text.lang(item)).toBe('ja');
  });

  it('falls back to English while the file loads, for missing items, and for key points that do not line up', () => {
    expect(communityText('ja', null).title(item)).toBe('English title');
    expect(communityText('ja', null).lang(item)).toBe('en');
    const other = { ...item, id: 'unknown' } as CommunityFeedItem;
    expect(communityText('ja', pack).title(other)).toBe('English title');
    const short: CommunityLocalePack = { ...pack, items: { post: { ...pack.items.post, keyPoints: ['一つ目'] } } };
    expect(communityText('ja', short).keyPoints(item)).toEqual(['one', 'two']);
  });

  it('knows English and Chinese are always available', () => {
    expect(communityLanguageAvailable('en')).toBe(true);
    expect(communityLanguageAvailable('zh-CN')).toBe(true);
  });

  it('never shows one language\'s text under another locale', () => {
    // Switching from Japanese to French while the French pack loads: the Japanese pack is still held, and must not count.
    const japanese = { locale: 'ja', items: { post: { title: '日本語のタイトル' } } } as unknown as CommunityLocalePack;
    expect(communityPackFor('ja', japanese)).toBe(japanese);
    expect(communityPackFor('fr', japanese)).toBeNull();
    const french = communityText('fr', communityPackFor('fr', japanese));
    expect(french.title(item)).toBe('English title');
    expect(french.lang(item)).toBe('en');
  });
});
