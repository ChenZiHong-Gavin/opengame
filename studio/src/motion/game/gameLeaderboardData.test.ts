import { expect, it } from 'vitest';
import { bundledGames, communityGames, communityPostViews } from './gameCatalog';
import { buildGameLeaderboards, LEADERBOARD_IP_EXCLUDED, LEADERBOARD_SIZE, leaderboardAuthor, leaderboardIds } from './gameLeaderboardData';

const all = [...communityGames, ...bundledGames];
const boards = buildGameLeaderboards(all);
const board = (id: string) => boards.find(item => item.id === id)!;

it('builds every leaderboard dimension with at most ten consecutive ranks', () => {
  expect(boards.map(item => item.id)).toEqual([...leaderboardIds]);
  for (const item of boards) {
    expect(item.entries.length).toBeLessThanOrEqual(LEADERBOARD_SIZE);
    expect(item.entries.map(entry => entry.rank)).toEqual(item.entries.map((_, index) => index + 1));
  }
});

it('marks boards without real data as mock, real boards live and the monetize list curated', () => {
  expect(Object.fromEntries(boards.map(item => [item.id, item.data]))).toEqual({ monetize: 'curated', new: 'live', social: 'live', origin_earn: 'mock', hot: 'mock', remix: 'mock' });
});

it('ranks the social board by views on the original post, never by likes', () => {
  const views = board('social').entries.map(entry => entry.metric.value as number);
  expect(views.length).toBeGreaterThan(0);
  expect(views).toEqual([...views].sort((a, b) => b - a));
  for (const entry of board('social').entries) expect(entry.metric).toEqual({ value: communityPostViews.get(entry.game.id), unit: 'views' });
});

it('ranks the new board by the date a game was added', () => {
  const dates = board('new').entries.map(entry => entry.game.createdAt);
  expect(dates).toEqual([...dates].sort((a, b) => b.localeCompare(a)));
});

it('lists only published market games and is stable across builds', () => {
  const mine = { ...bundledGames[0], id: 'mine-1', source: 'mine' as const, createdAt: '2099-01-01T00:00:00.000Z' };
  const rebuilt = buildGameLeaderboards([mine, ...all]);
  for (const item of rebuilt) expect(item.entries.some(entry => entry.game.source === 'mine')).toBe(false);
  expect(rebuilt.map(item => item.entries.map(entry => entry.game.id))).toEqual(boards.map(item => item.entries.map(entry => entry.game.id)));
});

it('keeps games that imitate commercial IP off every board', () => {
  const excluded = all.filter(game => LEADERBOARD_IP_EXCLUDED.has(game.id));
  expect(excluded.length).toBeGreaterThan(0);
  for (const item of buildGameLeaderboards([...excluded, ...all])) {
    expect(item.entries.some(entry => LEADERBOARD_IP_EXCLUDED.has(entry.game.id))).toBe(false);
  }
});

it('lists only portrait money-making templates on the WeChat Mini Game board', () => {
  const entries = board('monetize').entries;
  expect(entries.length).toBe(LEADERBOARD_SIZE);
  for (const entry of entries) {
    expect(entry.game.orientation).toBe('portrait');
    expect(entry.game.external).toBeFalsy();
    expect(entry.metric).toEqual({ value: entry.game.genre, unit: 'genre' });
  }
});

it('uses the real creator for community games and marks template creators as sample handles', () => {
  const community = communityGames[0];
  expect(leaderboardAuthor(community)).toEqual({ handle: community.external!.author, mock: false });
  const template = bundledGames[0];
  const first = leaderboardAuthor(template);
  expect(first.mock).toBe(true);
  expect(leaderboardAuthor(template)).toEqual(first);
});
