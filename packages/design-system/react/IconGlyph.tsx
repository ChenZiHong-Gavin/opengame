import { MOTION_ICON_GLYPHS } from './motionIconPaths.generated';
import { renderGlyphNodes } from './renderGlyphNodes';
import { REMIX_ICON_PATHS, RI_QUESTION_LINE } from './remixIconPaths.generated';

export { renderGlyphNodes } from './renderGlyphNodes';

/**
 * Renders a precompiled design-system vector glyph inline without runtime XML parsing
 * or external `<use>` fetches, preserving visibility in offline and native-dialog contexts.
 */
export function IconGlyph({ id }: { id: string }) {
  if (id.startsWith('ri-')) {
    return renderGlyphNodes(REMIX_ICON_PATHS[id.slice(3)] ?? RI_QUESTION_LINE);
  }
  if (id.startsWith('icon-')) {
    const glyph = MOTION_ICON_GLYPHS[id.slice(5)];
    if (glyph) return renderGlyphNodes(glyph);
  }
  return <path d={RI_QUESTION_LINE} />;
}
