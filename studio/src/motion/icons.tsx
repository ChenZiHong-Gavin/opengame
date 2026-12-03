import { MOTION_ICON_GLYPHS } from '../../../packages/design-system/react/motionIconPaths.generated';
import { renderGlyphNodes } from '../../../packages/design-system/react/renderGlyphNodes';
import { RI_QUESTION_LINE } from '../../../packages/design-system/react/remixIconPaths.generated';

export function MotionIcon({ name, size = 16 }: { name: string; size?: number }) {
  const glyph = MOTION_ICON_GLYPHS[name] ?? RI_QUESTION_LINE;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="none"
      className="motion-icon"
      aria-hidden="true"
      focusable="false"
    >
      {renderGlyphNodes(glyph)}
    </svg>
  );
}
