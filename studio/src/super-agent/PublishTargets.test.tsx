import { describe, expect, it } from 'vitest';
import { partitionTargets, type TrayGeometry } from './PublishTargets';

const stores = ['s1', 's2', 's3', 's4'];
const ads = ['a1', 'a2', 'a3'];
const MARK = 32;
const GAP = 10;
const LABEL = 100;
/** Content width that holds exactly `slots` marks after the label. */
const tray = (slots: number): TrayGeometry => ({ width: LABEL + slots * (MARK + GAP), label: LABEL, mark: MARK, gap: GAP });

describe('partitionTargets', () => {
  it('shows every mark and no +N when all of them fit', () => {
    expect(partitionTargets(tray(7), stores, ads)).toEqual({ stores, ads, hidden: [] });
    expect(partitionTargets({ ...tray(7), width: Infinity }, stores, ads).hidden).toEqual([]);
  });

  it('gives the last slot to +N and drops ad networks before publish platforms', () => {
    expect(partitionTargets(tray(6), stores, ads)).toEqual({ stores, ads: ['a1'], hidden: ['a2', 'a3'] });
    expect(partitionTargets(tray(5), stores, ads)).toEqual({ stores, ads: [], hidden: ['a1', 'a2', 'a3'] });
  });

  it('hides publish platforms only after every ad network is hidden', () => {
    expect(partitionTargets(tray(3), stores, ads)).toEqual({ stores: ['s1', 's2'], ads: [], hidden: ['s3', 's4', 'a1', 'a2', 'a3'] });
  });

  it('keeps only +N when a single slot fits, and nothing negative when none does', () => {
    expect(partitionTargets(tray(1), stores, ads)).toEqual({ stores: [], ads: [], hidden: [...stores, ...ads] });
    expect(partitionTargets({ ...tray(0), width: 10 }, stores, ads)).toEqual({ stores: [], ads: [], hidden: [...stores, ...ads] });
  });

  it('uses the measured mark size and gap', () => {
    const wide = { width: LABEL + 4 * (40 + 12), label: LABEL, mark: 40, gap: 12 };
    expect(partitionTargets(wide, stores, ads).hidden).toHaveLength(4);
  });
});
