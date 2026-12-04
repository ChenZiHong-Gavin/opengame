import { useLayoutEffect, useRef, useState } from 'react';

type EntryGrid = {
  columns: number;
  rows: number;
  delays: number[];
};

const ENTRY_ROWS = 11;
const ENTRY_WAVE_MS = 300;

export function GameStudioEntry() {
  const layerRef = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState<EntryGrid | null>(null);

  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const { clientWidth: width, clientHeight: height } = layer;
    if (!width || !height) return;

    const columns = Math.min(15, Math.max(5, 1 + 2 * Math.floor(width / (height * 0.24))));
    const rows = ENTRY_ROWS;
    const delays = Array.from({ length: columns * rows }, (_, index) => {
      const x = 2 * (index % columns) / (columns - 1) - 1;
      const y = 2 * Math.floor(index / columns) / (rows - 1) - 1;
      // An elliptical front leaves a stepped edge as it passes over the fixed grid.
      const distance = Math.hypot(x, y * 0.82);
      return Math.round(Math.max(0, distance - 0.12) * ENTRY_WAVE_MS);
    });
    setGrid({ columns, rows, delays });
  }, []);

  const lastTile = grid ? grid.delays.indexOf(Math.max(...grid.delays)) : -1;

  return (
    <div
      className="om-sa-game-entry"
      ref={layerRef}
      aria-hidden="true"
      style={grid ? {
        gridTemplateColumns: `repeat(${grid.columns}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${grid.rows}, minmax(0, 1fr))`,
      } : undefined}
    >
      {grid?.delays.map((delay, index) => (
        <span
          key={index}
          style={{ animationDelay: `${delay}ms` }}
          onAnimationEnd={index === lastTile ? (event) => {
            if (event.animationName === 'om-sa-game-entry-tile') setGrid(null);
          } : undefined}
        />
      ))}
    </div>
  );
}
