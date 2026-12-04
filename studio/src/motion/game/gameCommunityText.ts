// Post and topic text in the reader's language. English and Simplified Chinese live with each item; the other
// Studio languages are separate files under `community-feed-locales/`, loaded only for the language in use, so a
// reader never downloads the others. Anything a language file lacks falls back to English.
import { useEffect, useMemo, useState } from 'react';
import { communityTopics, type CommunityFeedItem } from './gameCommunityFeedData';

export type CommunityLocalePack = {
  locale: string;
  items: Record<string, { title: string; summary: string; keyPoints?: string[] }>;
  topics: Record<string, string>;
};

const loaders = import.meta.glob('./community-feed-locales/*.json', { import: 'default' }) as Record<string, () => Promise<CommunityLocalePack>>;
const cache = new Map<string, CommunityLocalePack>();

const loaderFor = (locale: string) => loaders[`./community-feed-locales/${locale}.json`];

/** Whether posts can be shown in this language (English and Simplified Chinese always can). */
export function communityLanguageAvailable(locale: string): boolean {
  return locale === 'en' || locale === 'zh-CN' || Boolean(loaderFor(locale));
}

export type CommunityText = {
  /** The language the post text is in, for `lang` attributes; may differ from the reader's locale on fallback. */
  lang: (item: CommunityFeedItem) => string;
  title: (item: CommunityFeedItem) => string;
  summary: (item: CommunityFeedItem) => string;
  keyPoints: (item: CommunityFeedItem) => string[];
  topic: (topicId: string) => string;
};

/** Text lookups for one locale and its loaded pack (null while it loads, or for English and Chinese). */
export function communityText(locale: string, pack: CommunityLocalePack | null): CommunityText {
  if (locale === 'zh-CN') {
    return {
      lang: () => 'zh-CN',
      title: item => item.title['zh-CN'],
      summary: item => item.summary['zh-CN'],
      keyPoints: item => item.keyPoints?.['zh-CN'] ?? [],
      topic: id => communityTopics[id]?.['zh-CN'] ?? id,
    };
  }
  const local = (item: CommunityFeedItem) => pack?.items[item.id];
  return {
    lang: item => (local(item) ? locale : 'en'),
    title: item => local(item)?.title || item.title.en,
    summary: item => local(item)?.summary || item.summary.en,
    keyPoints: item => {
      const translated = local(item)?.keyPoints;
      const english = item.keyPoints?.en ?? [];
      return translated && translated.length === english.length ? translated : english;
    },
    topic: id => pack?.topics[id] || communityTopics[id]?.en || id,
  };
}

/** Post text in the reader's language; renders English first and switches once the language file has loaded. */
/** Only the pack for the current language counts: after a switch, the old one never stands in for the new. */
export function communityPackFor(locale: string, pack: CommunityLocalePack | null): CommunityLocalePack | null {
  return pack?.locale === locale ? pack : null;
}

export function useCommunityText(locale: string): CommunityText {
  const [pack, setPack] = useState<CommunityLocalePack | null>(() => cache.get(locale) ?? null);
  useEffect(() => {
    if (locale === 'en' || locale === 'zh-CN') { setPack(null); return; }
    const cached = cache.get(locale);
    if (cached) { setPack(cached); return; }
    const load = loaderFor(locale);
    if (!load) { setPack(null); return; }
    let live = true;
    void load().then(value => {
      cache.set(locale, value);
      if (live) setPack(value);
    }).catch(() => { /* Without the file the English text stays. */ });
    return () => { live = false; };
  }, [locale]);
  return useMemo(() => communityText(locale, communityPackFor(locale, pack)), [locale, pack]);
}
