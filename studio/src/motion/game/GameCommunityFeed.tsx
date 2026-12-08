import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PlatformIcon } from '../../../../packages/design-system/react/PlatformIcon';
import type { GameCard } from '../../../../shared/game-contract';
import { Select, type SelectOption } from '../../components/ui/Select';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import {
  COMMUNITY_ENTRY_EVENT,
  COMMUNITY_FEED_TYPES,
  clearCommunityEntryTarget,
  consumeCommunityEntryTarget,
  communityFeed,
  communityFeedFacet,
  communityFeedTypeCounts,
  communityGamePlatformLabels,
  communityHeat,
  communityHotPosts,
  communityHotTopics,
  communityDemoLikesEnabled,
  communityLikeBase,
  communityList,
  communityRegionLabels,
  communitySourceIcon,
  communityTopics,
  formatCommunityCount,
  formatCommunityDate,
  newCommunityItemIds,
  readCommunitySeenIds,
  readLikedCommunityItems,
  writeCommunitySeenIds,
  writeLikedCommunityItems,
  type CommunityFeedGamePlatform,
  type CommunityFeedItem,
  type CommunityFeedType,
} from './gameCommunityFeedData';
import {
  reportCommunityCreateClick,
  reportCommunityFilter,
  reportCommunityLike,
  reportCommunityPostOpen,
  reportCommunityShowMore,
  reportCommunityShown,
  reportCommunitySourceClick,
  reportCommunityTopicClick,
} from './gameTracking';
import { GameCommunityDetail } from './GameCommunityDetail';
import { GameCommunityReactions } from './GameCommunityReactions';
import { communityServerLikes, loadCommunityServer, saveLike, useCommunityServer } from './gameCommunityServer';
import { useCommunityText } from './gameCommunityText';
import './gameCommunityFeed.css';
import { ChipRail } from './ChipRail';

const typeCopy: Record<CommunityFeedType, { label: string; icon: string }> = {
  earnings: { label: 'Who earned what', icon: 'money-cny-circle-line' },
  platform: { label: 'Platform programs', icon: 'gamepad-line' },
  howto: { label: 'Publishing how-tos', icon: 'book-open-line' },
  trend: { label: 'Trending now', icon: 'fire-line' },
};
const sourceTypeLabels: Record<CommunityFeedItem['sourceType'], string> = {
  primary: 'First-hand post',
  official: 'Official source',
  reported: 'Media report',
};
// Platform artwork the design system ships; the others show their initial on a neutral tile.
const platformArtwork: Partial<Record<CommunityFeedGamePlatform, 'wechat-minigame' | 'douyin' | 'telegram'>> = {
  wechat: 'wechat-minigame',
  douyin: 'douyin',
  telegram: 'telegram',
};

// The platform's own site icon, loaded from its host like post pictures are; a failed load falls back to a glyph.
const platformSiteIcons: Partial<Record<CommunityFeedGamePlatform, string>> = {
  steam: 'https://store.steampowered.com/favicon.ico',
  roblox: 'https://www.roblox.com/favicon.ico',
  poki: 'https://poki.com/favicon.ico',
  taptap: 'https://www.taptap.cn/favicon.ico',
  youtube: 'https://www.youtube.com/favicon.ico',
};
const platformGlyphs: Record<CommunityFeedGamePlatform, string> = {
  wechat: 'gamepad-line', douyin: 'gamepad-line', taptap: 'gamepad-line', telegram: 'gamepad-line', itch: 'gamepad-line', steam: 'gamepad-line',
  web: 'global-line', roblox: 'gamepad-line', poki: 'gamepad-line', crazygames: 'gamepad-line', youtube: 'gamepad-line', discord: 'gamepad-line',
  mobile: 'smartphone-line', multi: 'gamepad-line',
};

const PAGE_SIZE = 10;

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** What the composer is seeded with when a reader wants to make a game from an item. */
export type CommunityCreateRequest = { item: CommunityFeedItem; prompt: string };

/**
 * The Community tab of Discover templates. A strip of communities (the game platforms posts are about) sits above
 * a single-column feed of sourced posts with their pictures; beside the feed are the hot topics and the communities
 * a reader can follow. Each post is our own short summary linking to the original, with one action that starts a
 * new game from it.
 */
export function GameCommunityFeed({ onCreate, items: itemsProp, games, getGameTitle, onPlayGame, signedIn, onRequireSignIn }: {
  /** Whether the reader is signed in; `false` sends a like or reaction to sign-in first. Unknown is treated as signed in. */
  signedIn?: boolean;
  onRequireSignIn?: () => void;
  onCreate?: (request: CommunityCreateRequest) => void;
  /** Playable games offered beside an opened post, with how to title and open them. */
  games?: GameCard[];
  getGameTitle?: (game: GameCard) => string;
  onPlayGame?: (game: GameCard) => void;
  /** Items to show instead of the server's or the bundled list (tests). */
  items?: CommunityFeedItem[];
}) {
  // The server's list and every reader's totals; until they arrive the bundled list and this browser's marks show.
  const server = useCommunityServer();
  useEffect(() => { if (!itemsProp) void loadCommunityServer(); }, [itemsProp]);
  // Signing in or out changes whose marks the server returns, so load them again.
  const lastSignedIn = useRef(signedIn);
  useEffect(() => {
    if (lastSignedIn.current === signedIn) return;
    lastSignedIn.current = signedIn;
    if (!itemsProp) void loadCommunityServer({ force: true });
  }, [signedIn, itemsProp]);
  const source = itemsProp;
  const { t: translate, locale } = useI18n();
  // Labels shared with other screens (Community, Region, Global, China) read differently here, so every string
  // asks for this placement first and falls back to the shared entry.
  const t = useMemo<Translate>(() => (key, vars) => translate(key, vars, 'game community'), [translate]);
  // Titles, summaries and topic names are editorial content written in two languages; other locales read English.
  const text = useCommunityText(locale);

  const [type, setType] = useState<CommunityFeedType | 'all'>('all');
  const [community, setCommunity] = useState('all');
  const [region, setRegion] = useState('all');
  // An entry elsewhere (the Explore section) may ask to open on one post or one topic.
  const [entryTarget] = useState(() => consumeCommunityEntryTarget());
  const [topicId, setTopicId] = useState(() => (entryTarget && 'topicId' in entryTarget ? entryTarget.topicId : 'all'));
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [liked, setLiked] = useState(() => readLikedCommunityItems());
  const moreRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const missingBackRef = useRef<HTMLButtonElement>(null);
  const restoreFocusIdRef = useRef<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(() => (entryTarget && 'postId' in entryTarget ? entryTarget.postId : null));
  // A feed kept mounted while the reader is elsewhere follows each new entry: a post, a topic, or the plain list.
  useEffect(() => {
    const follow = () => {
      const target = consumeCommunityEntryTarget();
      setOpenId(target && 'postId' in target ? target.postId : null);
      setTopicId(target && 'topicId' in target ? target.topicId : 'all');
      setVisibleCount(PAGE_SIZE);
    };
    window.addEventListener(COMMUNITY_ENTRY_EVENT, follow);
    return () => window.removeEventListener(COMMUNITY_ENTRY_EVENT, follow);
  }, []);
  const [board, setBoard] = useState<'posts' | 'topics'>('posts');
  const [boardDays, setBoardDays] = useState<7 | 30>(30);

  const items = useMemo(
    () => communityFeed({ type, gamePlatform: community, region, topicId, following: null }, source),
    [type, community, region, topicId, source, server.version],
  );
  const typeCounts = useMemo(() => communityFeedTypeCounts(source), [source, server.version]);
  const communities = useMemo(() => communityList(source), [source, server.version]);
  const hotTopics = useMemo(() => communityHotTopics(source, undefined, boardDays), [source, boardDays, server.version]);
  const hotPosts = useMemo(() => communityHotPosts(source, undefined, boardDays), [source, boardDays, server.version]);
  const shown = items.slice(0, visibleCount);

  // What was new is fixed when the tab opens, so the marks stay put while the reader scrolls and filters.
  const [seenIds] = useState(() => readCommunitySeenIds());
  const newIds = useMemo(() => newCommunityItemIds(seenIds, source), [seenIds, source, server.version]);

  useEffect(() => {
    reportCommunityShown(typeCounts.all, newIds.size);
    writeCommunitySeenIds(source);
  }, [typeCounts.all, newIds.size, source, server.version]);

  // Likes brought back from the server (or rolled back after a 4xx rejection) replace this browser's copy.
  useEffect(() => {
    if (server.status !== 'ready') return;
    const stored = readLikedCommunityItems();
    setLiked(current => (current.size === stored.size && [...current].every(id => stored.has(id)) ? current : stored));
  }, [server.status, server.version]);

  const regionOptions = useMemo<SelectOption[]>(() => [
    { value: 'all', label: t('All regions') },
    ...communityFeedFacet('region', source).map(value => ({ value, label: regionLabel(value, t, locale) })),
  ], [t, source, server.version]);

  const resetPage = () => setVisibleCount(PAGE_SIZE);
  const pickCommunity = (id: string) => { setCommunity(id); resetPage(); reportCommunityFilter('platform', id); };
  const pickType = (next: CommunityFeedType | 'all') => { setType(next); resetPage(); reportCommunityFilter('type', next); };
  const pickTopic = (id: string, position: number) => {
    setTopicId(current => (current === id ? 'all' : id));
    resetPage();
    reportCommunityTopicClick(id, position);
  };
  const clearFilters = () => {
    setType('all'); setCommunity('all'); setRegion('all'); setTopicId('all'); resetPage();
    reportCommunityFilter('type', 'reset');
  };
  const openPost = (item: CommunityFeedItem, position: number) => {
    reportCommunityPostOpen(item, position);
    setOpenId(item.id);
    rootRef.current?.scrollIntoView?.({ block: 'start' });
  };
  const openItem = useMemo(() => (openId ? communityFeed(undefined, source).find(item => item.id === openId) ?? null : null), [openId, source, server.version]);
  const returnToFeed = () => {
    restoreFocusIdRef.current = openId;
    clearCommunityEntryTarget();
    setOpenId(null);
  };
  useEffect(() => {
    if (openId && !openItem) {
      missingBackRef.current?.focus();
      return;
    }
    if (!openId && restoreFocusIdRef.current) {
      const targetId = restoreFocusIdRef.current;
      restoreFocusIdRef.current = null;
      const root = rootRef.current;
      const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(targetId) : targetId.replace(/["\\]/g, '\\$&');
      const cardLink = root?.querySelector<HTMLElement>(`[data-community-item="${escaped}"] a.om-game-community-open`);
      (cardLink ?? root?.querySelector<HTMLElement>('.om-game-community-chip'))?.focus();
    }
  }, [openId, openItem]);

  const toggleLike = (item: CommunityFeedItem, position: number) => {
    // Liking is an account action: a signed-out reader is taken to sign-in and the like is not recorded.
    if (signedIn === false && onRequireSignIn) { onRequireSignIn(); return; }
    const next = readLikedCommunityItems();
    const like = !liked.has(item.id);
    if (like) next.add(item.id); else next.delete(item.id);
    setLiked(next);
    writeLikedCommunityItems(next);
    void saveLike(item.id, like);
    reportCommunityLike(item, position, like);
  };

  // The next page loads by itself a little before the reader reaches the end of the list.
  const hasMore = items.length > visibleCount;
  useEffect(() => {
    const node = moreRef.current;
    if (!node || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisibleCount(count => count + PAGE_SIZE);
        reportCommunityShowMore();
      }
    }, { rootMargin: '600px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  // The list unmounts while a post is open, so the observer is rebound to the new sentinel when it returns.
  }, [hasMore, visibleCount, openId]);

  const create = (item: CommunityFeedItem, position: number) => {
    reportCommunityCreateClick(item, position);
    const title = text.title(item);
    const platform = platformName(item.gamePlatform, t);
    const prompt = item.type === 'platform' || item.type === 'howto'
      ? t('Make an original mini game that is ready to publish on {platform}. Context I just read: {title}', { platform, title })
      : t('Make an original mini game inspired by this: {title}. Use your own art, names and levels.', { title });
    onCreate?.({ item, prompt: `${prompt}\n${t('Original post: {url}', { url: item.sourceUrl })}` });
  };


  return (
    <section ref={rootRef} className="om-game-community" aria-label={t('Community')} data-game-community>
      {openItem ? (
        <GameCommunityDetail
          key={openItem.id}
          item={openItem}
          items={source}
          games={games}
          getGameTitle={getGameTitle}
          liked={liked.has(openItem.id)}
          onBack={returnToFeed}
          onOpenPost={post => openPost(post, 1)}
          onToggleLike={() => toggleLike(openItem, 1)}
          onCreate={onCreate ? () => create(openItem, 1) : undefined}
          onPlayGame={onPlayGame}
          signedIn={signedIn}
          onRequireSignIn={onRequireSignIn}
        />
      ) : openId ? (
        <div className="om-game-community-empty" data-community-missing={openId} role="status">
          <p>{t('This post is no longer in the feed.')}</p>
          <Button ref={missingBackRef} variant="plain" type="button" className="om-game-community-action" onClick={returnToFeed}>
            <RemixIcon name="arrow-left-line" size={14} />
            <span>{t('Back to the feed')}</span>
          </Button>
        </div>
      ) : (
      <div className="om-game-community-layout">
        <div className="om-game-community-main">
          <div className="om-game-community-toolbar">
            <ChipRail className="om-game-community-chips" role="group" aria-label={t('Content type')}>
              <Button variant="plain" type="button" className="om-game-community-chip" aria-pressed={type === 'all'}
                onClick={() => { if (type !== 'all') pickType('all'); }}>
                <span>{t('For you')}</span>
              </Button>
              {COMMUNITY_FEED_TYPES.filter(entry => typeCounts[entry] > 0).map(entry => (
                <Button key={entry} variant="plain" type="button" className="om-game-community-chip" aria-pressed={type === entry} onClick={() => pickType(type === entry ? 'all' : entry)}>
                  <RemixIcon name={typeCopy[entry].icon} size={14} />
                  <span>{t(typeCopy[entry].label)}</span>
                </Button>
              ))}
            </ChipRail>
            <Select
              label={t('Region')}
              value={region}
              options={regionOptions}
              className="om-game-community-select"
              onCommit={next => { setRegion(next); resetPage(); reportCommunityFilter('region', next); }}
            />
          </div>

          {(topicId !== 'all' || community !== 'all') && (
            <p className="om-game-community-fresh">
              {topicId !== 'all' && communityTopics[topicId] && (
                <Button variant="plain" type="button" className="om-game-community-topic-chip" onClick={() => { clearCommunityEntryTarget(); setTopicId('all'); resetPage(); reportCommunityFilter('topic', 'all'); }}>
                  <span># {text.topic(topicId)}</span>
                  <RemixIcon name="close-line" size={12} />
                </Button>
              )}
              {community !== 'all' && (
                <Button variant="plain" type="button" className="om-game-community-topic-chip" data-community-chip onClick={() => pickCommunity('all')}>
                  <span>{platformName(community as CommunityFeedGamePlatform, t)}</span>
                  <RemixIcon name="close-line" size={12} />
                </Button>
              )}
            </p>
          )}

          {items.length === 0 ? (
            <div className="om-game-community-empty">
              <p>{t('Nothing matches these filters yet.')}</p>
              <Button variant="plain" type="button" className="om-game-community-action" onClick={clearFilters}>
                {t('Clear filters')}
              </Button>
            </div>
          ) : (
            <ol className="om-game-community-list">
              {shown.map((item, index) => (
                <li key={item.id} className="om-game-community-card" data-community-item={item.id} data-type={item.type}>
                  <div className="om-game-community-byline">
                    <SourceAvatar item={item} />
                    <span className="om-game-community-author">{item.sourceName}</span>
                    <time className="om-game-community-date" dateTime={item.publishedAt}>{formatCommunityDate(item.publishedAt, locale)}</time>
                  </div>
                  <div className="om-game-community-body" data-has-picture={item.images?.length ? true : undefined}>
                    <div className="om-game-community-text">
                      <h3 className="om-game-community-title">
                        {/* The title link stretches over the whole card, so a click anywhere on it opens the post. */}
                        <a
                          className="om-game-community-open"
                          href={item.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={event => {
                            // A plain click opens the post here; a modified click keeps the browser's own behaviour.
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                            event.preventDefault();
                            openPost(item, index + 1);
                          }}
                        >
                          {text.title(item)}
                        </a>
                      </h3>
                      <p className="om-game-community-summary">{text.summary(item)}</p>
                      {item.topicId && communityTopics[item.topicId] && (
                        <Button variant="plain" type="button" className="om-game-community-hashtag" data-hashtag={item.topicId}
                          onClick={() => { setTopicId(item.topicId!); resetPage(); reportCommunityTopicClick(item.topicId!, index + 1); }}>
                          #{text.topic(item.topicId)}
                        </Button>
                      )}
                    </div>
                    {item.images && item.images.length > 0 && (
                      <a
                        className="om-game-community-thumb"
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={t('Open the post')}
                        onClick={event => {
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                          event.preventDefault();
                          openPost(item, index + 1);
                        }}
                      >
                        <CardCover item={item} />
                      </a>
                    )}
                  </div>
                  <div className="om-game-community-foot">
                    <span className="om-game-community-tag" data-tone="type">
                      <RemixIcon name={typeCopy[item.type].icon} size={12} />
                      {t(typeCopy[item.type].label)}
                    </span>
                    <span className="om-game-community-tag">{platformName(item.gamePlatform, t)}</span>
                    <span className="om-game-community-tag">{regionLabel(item.region, t, locale)}</span>
                    {item.selfReported && <span className="om-game-community-tag">{t('Self-reported')}</span>}
                    <span className="om-game-community-counts" title={item.engagement ? t('Read on the original on {date}', { date: item.engagement.readAt }) : undefined}>
                      {item.engagement && (item.engagement.views || item.engagement.comments || item.engagement.likes) ? <span>{t('On the original')}</span> : null}
                      {typeof item.engagement?.views === 'number' && item.engagement.views > 0 && (
                        <span><RemixIcon name="eye-line" size={13} />{formatCommunityCount(item.engagement.views, locale)}</span>
                      )}
                      {typeof item.engagement?.comments === 'number' && item.engagement.comments > 0 && (
                        <span><RemixIcon name="chat-1-line" size={13} />{formatCommunityCount(item.engagement.comments, locale)}</span>
                      )}
                      {typeof item.engagement?.likes === 'number' && item.engagement.likes > 0 && (
                        <span><RemixIcon name="thumb-up-line" size={13} />{formatCommunityCount(item.engagement.likes, locale)}</span>
                      )}
                    </span>
                  </div>
                  <div className="om-game-community-actions">
                    <a
                      className="om-game-community-source"
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => reportCommunitySourceClick(item, index + 1)}
                    >
                      <RemixIcon name="external-link-line" size={12} />
                      <span>{t('{kind} · {name}', { kind: t(sourceTypeLabels[item.sourceType]), name: item.sourceName })}</span>
                    </a>
                    <span className="om-game-community-card-reacts">
                      <GameCommunityReactions item={item} t={t} locale={locale} signedIn={signedIn} onRequireSignIn={onRequireSignIn} compact />
                      <CommunityLikeButton item={item} liked={liked.has(item.id)} locale={locale} t={t} onToggle={() => toggleLike(item, index + 1)} />
                    </span>
                    {onCreate && (
                      <Button variant="plain" type="button" className="om-game-community-action" data-tone="accent" onClick={() => create(item, index + 1)}>
                        <RemixIcon name="sparkling-line" size={13} />
                        <span>{t('Make one like this')}</span>
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}

          {hasMore && (
            <div ref={moreRef} className="om-game-community-more" data-community-more>
              {typeof IntersectionObserver === 'undefined' && (
                <Button variant="plain" type="button" className="om-game-community-action" onClick={() => { setVisibleCount(count => count + PAGE_SIZE); reportCommunityShowMore(); }}>
                  {t('Show more ({count})', { count: items.length - shown.length })}
                </Button>
              )}
            </div>
          )}
        </div>

        <aside className="om-game-community-rail">
          <section className="om-game-community-panel" aria-label={t('Leaderboards')}>
            <header className="om-game-community-board-head">
              <div className="om-game-community-board-tabs" role="tablist">
                {(['posts', 'topics'] as const).map(id => (
                  <Button key={id} variant="plain" type="button" role="tab" className="om-game-community-board-tab" aria-selected={board === id}
                    onClick={() => { setBoard(id); reportCommunityFilter('board', id); }}>
                    {t(id === 'posts' ? 'Hot posts' : 'Hot topics')}
                  </Button>
                ))}
              </div>
              <div className="om-game-community-board-ranges" role="group" aria-label={t('Time range')}>
                {([7, 30] as const).map(days => (
                  <Button key={days} variant="plain" type="button" className="om-game-community-board-range" aria-pressed={boardDays === days}
                    onClick={() => { setBoardDays(days); reportCommunityFilter('range', String(days)); }}>
                    {t(days === 7 ? 'Last 7 days' : 'Last 30 days')}
                  </Button>
                ))}
              </div>
            </header>
            {board === 'posts' ? (
              hotPosts.length === 0 ? <p className="om-game-community-board-empty">{t('Nothing on this board yet.')}</p> : (
                <ol className="om-game-community-topics">
                  {hotPosts.map((item, index) => (
                    <li key={item.id}>
                      <a
                        className="om-game-community-topic"
                        data-top={index < 3 || undefined}
                        data-board-post={item.id}
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={event => {
                          // The same post as in the feed: a plain click opens its detail here.
                          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                          event.preventDefault();
                          openPost(item, index + 1);
                        }}
                      >
                        <span className="om-game-community-topic-rank">{index + 1}</span>
                        <span className="om-game-community-topic-body">
                          <strong>{text.title(item)}</strong>
                          <span className="om-game-community-topic-meta">
                            {item.sourceName} · {formatCommunityDate(item.publishedAt, locale)}
                          </span>
                        </span>
                        <span className="om-game-community-topic-heat"><RemixIcon name="fire-line" size={12} />{formatCommunityCount(communityHeat(item), locale)}</span>
                      </a>
                    </li>
                  ))}
                </ol>
              )
            ) : hotTopics.length === 0 ? <p className="om-game-community-board-empty">{t('Nothing on this board yet.')}</p> : (
              <ol className="om-game-community-topics">
                {hotTopics.map((topic, index) => (
                  <li key={topic.id}>
                    <Button
                      variant="plain"
                      type="button"
                      className="om-game-community-topic"
                      data-top={index < 3 || undefined}
                      aria-pressed={topicId === topic.id}
                      onClick={() => pickTopic(topic.id, index + 1)}
                    >
                      <span className="om-game-community-topic-rank">{index + 1}</span>
                      <span className="om-game-community-topic-body">
                        <strong># {text.topic(topic.id)}</strong>
                        <span className="om-game-community-topic-lead">{text.title(topic.lead)}</span>
                        <span className="om-game-community-topic-meta">
                          {t('{count} posts', { count: topic.count })} · {platformName(topic.lead.gamePlatform, t)}
                        </span>
                      </span>
                      {topic.image && (
                        <span className="om-game-community-topic-thumb">
                          <img src={topic.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                            onError={event => { event.currentTarget.parentElement?.setAttribute('data-broken', ''); }} />
                        </span>
                      )}
                    </Button>
                  </li>
                ))}
              </ol>
            )}
            <p className="om-game-community-board-note">{t('Ranked by engagement on the original posts.')}</p>
          </section>

          <section className="om-game-community-panel" aria-label={t('Communities')}>
            <header className="om-game-community-panel-head">
              <h3>{t('Communities')}</h3>
              <span>{t('Posts grouped by game platform.')}</span>
            </header>
            <ul className="om-game-community-follow-list">
              {communities.map(entry => (
                  <li key={entry.id} className="om-game-community-follow-row">
                    <Button variant="plain" type="button" className="om-game-community-follow-main" aria-pressed={community === entry.id}
                      onClick={() => pickCommunity(community === entry.id ? 'all' : entry.id)}>
                      <CommunityAvatar platform={entry.id} label={platformName(entry.id, t)} />
                      <span className="om-game-community-follow-name">
                        <strong>{platformName(entry.id, t)}</strong>
                        <span>{t('{count} posts', { count: entry.count })}</span>
                      </span>
                    </Button>
                  </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
      )}
    </section>
  );
}

/** Small or square pictures are usually a site logo or a placeholder, not the post's own picture. */
export function looksLikeLogo(image: { naturalWidth: number; naturalHeight: number }): boolean {
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height) return true;
  if (width < 320 || height < 160) return true;
  const ratio = width / height;
  return ratio > 0.85 && ratio < 1.18 && width < 720;
}

/** The picture on a card: the first picture of the original post, with a count of the rest. Hidden if it fails or looks like a logo. */
function CardCover({ item }: { item: CommunityFeedItem }) {
  const [broken, setBroken] = useState(false);
  const first = item.images?.[0];
  if (!first) return null;
  return (
    <span className="om-game-community-cover" data-broken={broken || undefined}>
      <img
        src={first}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        onLoad={event => { if (looksLikeLogo(event.currentTarget)) setBroken(true); }}
      />
      {item.images!.length > 1 && <span className="om-game-community-shot-more">+{item.images!.length - 1}</span>}
    </span>
  );
}

/** The source's face on a card: its site icon when the host serves one, otherwise its initial. */
function SourceAvatar({ item }: { item: CommunityFeedItem }) {
  const [failed, setFailed] = useState(false);
  const icon = communitySourceIcon(item);
  if (icon && !failed) {
    return (
      <span className="om-game-community-avatar" data-shape="round" data-site-icon aria-hidden="true">
        <img src={icon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      </span>
    );
  }
  return <CommunityAvatar platform={item.gamePlatform} label={item.sourceName} round />;
}

/**
 * The Like count on every post: the original post's likes plus the likes recorded on this Studio server, zero when there are none.
 * Until the server answers, only this reader's own like is added.
 */
/**
 * The Like control on cards and in the post detail. Turning a like on plays a short pop and a rising +1; it plays only
 * after this reader's own click, so likes brought back from the server or refused for sign-in stay still.
 */
export function CommunityLikeButton({ item, liked, locale, t, onToggle }: {
  item: CommunityFeedItem; liked: boolean; locale: string; t: Translate; onToggle: () => void;
}) {
  const clickedRef = useRef(false);
  const wasLikedRef = useRef(liked);
  const [burst, setBurst] = useState(0);
  useEffect(() => {
    if (liked && !wasLikedRef.current && clickedRef.current) setBurst(count => count + 1);
    wasLikedRef.current = liked;
    clickedRef.current = false;
  }, [liked]);
  return (
    <Button
      variant="plain"
      type="button"
      className="om-game-community-action om-game-community-like"
      aria-pressed={liked}
      aria-label={liked ? t('Liked') : t('Like')}
      data-burst={burst > 0 ? burst : undefined}
      onClick={() => { clickedRef.current = true; onToggle(); }}
    >
      <span key={burst} className={burst > 0 ? 'om-game-community-pop' : undefined} aria-hidden="true">
        <RemixIcon name="thumb-up-line" weight={liked ? 'fill' : undefined} size={14} />
      </span>
      <LikeCount item={item} liked={liked} locale={locale} t={t} />
      {burst > 0 && <span key={`plus-${burst}`} className="om-game-community-plus" aria-hidden="true">+1</span>}
    </Button>
  );
}

export function LikeCount({ item, liked, locale, t }: { item: CommunityFeedItem; liked: boolean; locale: string; t: Translate }) {
  useCommunityServer();
  const base = communityLikeBase(item);
  const total = base + (communityServerLikes(item.id) ?? (liked ? 1 : 0));
  return (
    <span className="om-game-community-like-count" title={base > 0 && !communityDemoLikesEnabled() ? t('Includes {count} likes from the original post', { count: base }) : undefined}>
      {formatCommunityCount(total, locale)}
    </span>
  );
}

function CommunityAvatar({ platform, size, round }: { platform: CommunityFeedGamePlatform; label: string; size?: 'lg'; round?: boolean }) {
  const shape = round ? 'round' : undefined;
  const artwork = platformArtwork[platform];
  const [failed, setFailed] = useState(false);
  if (artwork) return <span className="om-game-community-avatar" data-size={size} data-shape={shape} data-artwork><PlatformIcon platform={artwork} /></span>;
  const siteIcon = platformSiteIcons[platform];
  if (siteIcon && !failed) {
    return (
      <span className="om-game-community-avatar" data-size={size} data-shape={shape} data-site-icon aria-hidden="true">
        <img src={siteIcon} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      </span>
    );
  }
  const glyph = platformGlyphs[platform];
  if (glyph) return <span className="om-game-community-avatar" data-size={size} aria-hidden="true"><RemixIcon name={glyph} size={16} /></span>;
  return <span className="om-game-community-avatar" data-size={size} data-shape={shape} aria-hidden="true"><RemixIcon name={platformGlyphs[platform] ?? 'gamepad-line'} size={14} /></span>;
}

function platformName(platform: CommunityFeedGamePlatform, t: Translate): string {
  const label = communityGamePlatformLabels[platform];
  if (!label) return platform;
  return t(label);
}

/**
 * A region's name in the reader's language. Regions without a label of ours (data can name any country) fall back to
 * the browser's own country names, so a raw code like `CA` never reaches the reader.
 */
export function regionLabel(region: string, t: Translate, locale = 'en'): string {
  const label = communityRegionLabels[region];
  if (label) return t(label);
  try {
    const name = new Intl.DisplayNames([locale, 'en'], { type: 'region', fallback: 'none' }).of(region.toUpperCase());
    if (name) return name;
  } catch { /* Not a region code the browser knows. */ }
  return region.toUpperCase();
}
