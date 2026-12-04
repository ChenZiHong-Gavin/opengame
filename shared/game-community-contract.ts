// What a Community post must carry to be served and shown. One rule for the Studio server (which drops anything else
// from the feed it serves) and for Studio (which checks again before showing a list), so the two never disagree.

export const COMMUNITY_FEED_TYPE_IDS = ['earnings', 'platform', 'howto', 'trend'] as const;
export const COMMUNITY_SOURCE_TYPE_IDS = ['primary', 'official', 'reported'] as const;

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** A calendar date written YYYY-MM-DD that exists (2026-02-30 does not). */
export function isCommunityDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Whether a post can be served and shown: a known type, an https link to the original, a real publish date, a confirmed
 * read (`verified: true`), English and Simplified Chinese title and summary, and the source and platform fields every
 * card reads.
 */
export function isValidCommunityItem(item: unknown): boolean {
  if (!object(item)) return false;
  const title = item.title, summary = item.summary;
  return text(item.id)
    && (COMMUNITY_FEED_TYPE_IDS as readonly string[]).includes(item.type as string)
    && typeof item.sourceUrl === 'string' && /^https:\/\/\S+$/.test(item.sourceUrl)
    && isCommunityDate(item.publishedAt)
    && item.verified === true
    && object(title) && text(title.en) && text(title['zh-CN'])
    && object(summary) && text(summary.en) && text(summary['zh-CN'])
    && text(item.sourceName) && text(item.sourceSite)
    && (COMMUNITY_SOURCE_TYPE_IDS as readonly string[]).includes(item.sourceType as string)
    && text(item.gamePlatform) && text(item.region);
}
