import { describe, expect, it } from 'vitest';
import { resolvePublishCoverUrl } from './gamePublishEntry';

describe('resolvePublishCoverUrl', () => {
  it('reads cover.webp from a built-in template or its remix instead of assuming assets/cover.png', () => {
    expect(resolvePublishCoverUrl({ id: 'snow-dash-runner', cover: 'cover.webp' }))
      .toBe('/motion-api/games/snow-dash-runner/play/cover.webp');
    expect(resolvePublishCoverUrl({ id: 'my remix', cover: 'cover.webp' }))
      .toBe('/motion-api/games/my%20remix/play/cover.webp');
  });

  it('keeps a captured cover and maps server-absolute paths onto the Studio API prefix', () => {
    expect(resolvePublishCoverUrl({ id: 'g1', cover: 'assets/cover.png' }))
      .toBe('/motion-api/games/g1/play/assets/cover.png');
    expect(resolvePublishCoverUrl({ id: 'g1', cover: '/api/games/g1/play/assets/cover.png' }))
      .toBe('/motion-api/games/g1/play/assets/cover.png');
  });

  it('returns undefined for a game without a cover so the panel shows its placeholder', () => {
    expect(resolvePublishCoverUrl({ id: 'g2', cover: null })).toBeUndefined();
    expect(resolvePublishCoverUrl(null)).toBeUndefined();
    expect(resolvePublishCoverUrl(undefined)).toBeUndefined();
  });
});
