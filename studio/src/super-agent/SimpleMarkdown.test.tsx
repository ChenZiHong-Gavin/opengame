// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { SimpleMarkdown, parseBlocks } from './SimpleMarkdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('SimpleMarkdown parseBlocks termination and streaming safety', () => {
  it('terminates on incomplete streaming list and heading prefixes', () => {
    for (const prefix of ['1. ', '2. ', '10. ', '- ', '* ', '  - ', '# ', '## ', '### ', '#### ', '1.   ', '##   ']) {
      expect(parseBlocks(prefix)).toEqual([{ type: 'paragraph', text: prefix }]);
    }

    expect(parseBlocks('Intro\n\n1. ')).toEqual([
      { type: 'paragraph', text: 'Intro' },
      { type: 'paragraph', text: '1. ' },
    ]);

    expect(parseBlocks('1. First item\n2. ')).toEqual([
      { type: 'list', ordered: true, items: [{ text: 'First item' }] },
      { type: 'paragraph', text: '2. ' },
    ]);
  });

  it('handles fenced code blocks with info strings, special language tokens, and inline triple backticks', () => {
    expect(parseBlocks('```ts title=demo.ts\nconst x = 1;\n```')).toEqual([
      { type: 'code', lang: 'ts', code: 'const x = 1;' },
    ]);

    expect(parseBlocks('```c++\nint main() {}\n```')).toEqual([
      { type: 'code', lang: 'c++', code: 'int main() {}' },
    ]);

    expect(parseBlocks('````md\n```js\n1 + 1\n```\n````')).toEqual([
      { type: 'code', lang: 'md', code: '```js\n1 + 1\n```' },
    ]);

    expect(parseBlocks('```inline```')).toEqual([
      { type: 'paragraph', text: '```inline```' },
    ]);
  });

  it('terminates on every character-by-character streaming prefix of a rich markdown message', () => {
    const sample = [
      '## Step 4/5 · Verification',
      '',
      'Package ready: `embervale-crazygames.zip`.',
      '',
      '1. Download the archive and open QA Tool.',
      '2. Drag the archive in and test mute/pause.',
      '3. Reply when verification passes.',
      '',
      '- [x] Compliance check passed',
      '- [ ] Portal upload',
      '',
      '> Confirm commercial asset rights.',
      '',
      '| Check | Status |',
      '| --- | :---: |',
      '| Size | OK |',
      '',
      '---',
      '',
      '```ts title=sdk.ts',
      'window.CrazyGames?.SDK?.game?.gameplayStart();',
      '```',
      '',
      '```inline``` trailing text',
    ].join('\n');

    for (let len = 1; len <= sample.length; len += 1) {
      const blocks = parseBlocks(sample.slice(0, len));
      expect(Array.isArray(blocks)).toBe(true);
    }

    const finalBlocks = parseBlocks(sample);
    expect(finalBlocks.map(block => block.type)).toEqual([
      'heading',
      'paragraph',
      'list',
      'list',
      'quote',
      'table',
      'hr',
      'code',
      'paragraph',
    ]);
  });

  it('renders streaming markdown transitions cleanly in SimpleMarkdown without hanging', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(createElement(SimpleMarkdown, { content: '**Step 4**\n\n1. ' }));
      });
      expect(host.textContent).toContain('Step 4');
      expect(host.textContent).toContain('1.');

      await act(async () => {
        root.render(createElement(SimpleMarkdown, { content: '**Step 4**\n\n1. Download ZIP' }));
      });
      const listItems = [...host.querySelectorAll('ol li')].map(item => item.textContent);
      expect(listItems).toEqual(['Download ZIP']);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});
