import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';

export type MotionSceneId = 'launch' | 'explainer' | 'logo' | 'promo' | 'typography' | 'social';

export interface MotionSceneItem {
  id: MotionSceneId;
  label: string;
  prompt: string;
}

/** Common motion jobs carried directly into `/agent?mode=motion` so picking a scene prefills in-place. */
export const MOTION_SCENES: readonly MotionSceneItem[] = [
  { id: 'launch', label: 'Product launch', prompt: 'A 15-second launch video for my product' },
  { id: 'explainer', label: 'Explainer', prompt: 'Turn these 3 product features into a 20-second explainer' },
  { id: 'logo', label: 'Logo animation', prompt: 'Animate my logo with a liquid-glass reveal' },
  { id: 'promo', label: 'Sale promo', prompt: 'A countdown video for our Black Friday sale' },
  { id: 'typography', label: 'Kinetic type', prompt: 'Kinetic typography for my podcast quote' },
  { id: 'social', label: 'Vertical short', prompt: 'A 9:16 vertical short announcing our new feature' },
];

const SCENE_INK_SOFT = 'color-mix(in srgb, var(--motion-strong) 34%, transparent)';
const SCENE_INK_FAINT = 'color-mix(in srgb, var(--motion-strong) 18%, transparent)';
const SCENE_STROKE_FRAME = 'color-mix(in srgb, var(--motion-strong) 26%, transparent)';
const SCENE_ALT_ACCENT = 'color-mix(in srgb, var(--motion-accent) 55%, var(--motion-strong))';

/**
 * Bespoke multi-tone illustrated glyphs matching Design Studio's unified dark tray language.
 * Pure vector paths using design-system CSS tokens (no <text> nodes or colour literals).
 */
export function MotionSceneArtwork({ id }: { id: MotionSceneId }) {
  switch (id) {
    case 'launch':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="6" y="6" width="36" height="24" rx="5.5" fill="var(--motion-panel)" stroke={SCENE_STROKE_FRAME} strokeWidth="1.25" />
          <rect x="10.5" y="10.5" width="16" height="10.5" rx="2.5" fill="var(--motion-strong)" />
          <path d="M16.8 13.4L21.5 15.8L16.8 18.2V13.4Z" fill="var(--motion-bg)" />
          <rect x="29" y="11" width="8.5" height="2.6" rx="1.3" fill="var(--motion-accent)" />
          <rect x="29" y="15.5" width="6.5" height="2.2" rx="1.1" fill={SCENE_INK_SOFT} />
          <rect x="10.5" y="24" width="27" height="2.4" rx="1.2" fill={SCENE_INK_FAINT} />
          <rect x="10.5" y="24" width="15" height="2.4" rx="1.2" fill="var(--motion-accent)" />
          <circle cx="25.5" cy="25.2" r="2.2" fill="var(--motion-strong)" stroke="var(--motion-bg)" strokeWidth="1" />
        </svg>
      );
    case 'explainer':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="5.5" y="7" width="37" height="22" rx="5" fill="var(--motion-panel)" stroke={SCENE_STROKE_FRAME} strokeWidth="1.25" />
          <rect x="9" y="10.5" width="7.5" height="15" rx="2" fill={SCENE_INK_FAINT} />
          <rect x="19" y="10.5" width="10" height="15" rx="2.2" fill="var(--motion-strong)" />
          <rect x="21.5" y="13.5" width="5" height="2.2" rx="1" fill="var(--motion-bg)" />
          <rect x="21.5" y="17.5" width="5" height="5" rx="1.2" fill="var(--motion-accent)" />
          <rect x="31.5" y="10.5" width="7.5" height="15" rx="2" fill={SCENE_INK_FAINT} />
          <path d="M16.5 18H19M29 18H31.5" stroke="var(--motion-accent)" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'logo':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="9" y="6" width="30" height="24" rx="6" fill="var(--motion-panel)" stroke={SCENE_STROKE_FRAME} strokeWidth="1.25" />
          <path d="M24 9.5L26.7 15.3L32.5 18L26.7 20.7L24 26.5L21.3 20.7L15.5 18L21.3 15.3L24 9.5Z" fill="var(--motion-strong)" />
          <circle cx="24" cy="18" r="2.6" fill="var(--motion-accent)" />
          <path d="M35.5 8L36.5 10.3L38.8 11.3L36.5 12.3L35.5 14.6L34.5 12.3L32.2 11.3L34.5 10.3L35.5 8Z" fill="var(--motion-accent)" />
          <circle cx="13.5" cy="24.5" r="1.8" fill={SCENE_ALT_ACCENT} />
        </svg>
      );
    case 'promo':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="7" y="7" width="34" height="22" rx="5.5" fill="var(--motion-panel)" stroke={SCENE_STROKE_FRAME} strokeWidth="1.25" />
          <rect x="11" y="11.5" width="11.5" height="13" rx="2.6" fill="var(--motion-strong)" />
          <path d="M14.5 15.5H19V17.5H15.5V20.5H19" stroke="var(--motion-bg)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="25.5" y="11.5" width="11.5" height="13" rx="2.6" fill="var(--motion-accent)" />
          <path d="M29.2 15.2L33.5 15.2L30.2 21" stroke="var(--motion-bg)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="24" cy="15.8" r="1.1" fill="var(--motion-strong)" />
          <circle cx="24" cy="20.2" r="1.1" fill="var(--motion-strong)" />
        </svg>
      );
    case 'typography':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="7" y="6" width="34" height="24" rx="5.5" fill="var(--motion-panel)" stroke={SCENE_STROKE_FRAME} strokeWidth="1.25" />
          <path d="M13 23.5L17.8 11.5L22.6 23.5M14.7 19.6H20.9" stroke="var(--motion-strong)" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M26.5 15.8C27.4 14.9 28.7 14.5 30.1 14.5C32.3 14.5 33.7 15.7 33.7 17.8V23.5M33.7 18.8H29.4C27.5 18.8 26.3 19.7 26.3 21.1C26.3 22.5 27.5 23.5 29.4 23.5C31.2 23.5 32.7 22.7 33.7 21.5" stroke="var(--motion-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <line x1="12" y1="26.5" x2="36" y2="26.5" stroke={SCENE_INK_FAINT} strokeWidth="1.3" strokeLinecap="round" />
          <line x1="12" y1="26.5" x2="25" y2="26.5" stroke="var(--motion-accent)" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'social':
      return (
        <svg viewBox="0 0 48 36" fill="none" aria-hidden="true">
          <rect x="10" y="8" width="13" height="21" rx="3.2" transform="rotate(-7 10 8)" fill="var(--motion-inset)" stroke={SCENE_INK_FAINT} strokeWidth="1.1" />
          <rect x="25" y="8" width="13" height="21" rx="3.2" transform="rotate(7 25 8)" fill="var(--motion-inset)" stroke={SCENE_INK_FAINT} strokeWidth="1.1" />
          <rect x="16" y="4" width="16" height="28" rx="4.2" fill="var(--motion-panel)" stroke={SCENE_INK_SOFT} strokeWidth="1.3" />
          <rect x="18.6" y="7.5" width="10.8" height="14.5" rx="2.2" fill="var(--motion-strong)" />
          <path d="M22.5 12.2L26.8 14.8L22.5 17.4V12.2Z" fill="var(--motion-bg)" />
          <rect x="18.6" y="24.5" width="10.8" height="4" rx="2" fill="var(--motion-accent)" />
        </svg>
      );
  }
}

export function MotionSceneDeck({
  selectedSceneId,
  onSelectScene,
}: {
  selectedSceneId: MotionSceneId | null;
  onSelectScene: (scene: MotionSceneItem) => void;
}) {
  const { t } = useI18n();

  return (
    <div
      className="om-sa-design-module-strip om-sa-design-deck om-sa-motion-deck"
      role="group"
      aria-label={t('Scenes')}
    >
      {MOTION_SCENES.map((scene, index) => {
        const selected = selectedSceneId === scene.id;
        return (
          <Button
            key={scene.id}
            variant="plain"
            type="button"
            className="om-sa-design-module-card om-sa-design-deck-card"
            data-slot={index}
            aria-pressed={selected}
            data-active={selected || undefined}
            onClick={() => onSelectScene(scene)}
          >
            <span className="om-sa-design-deck-art" aria-hidden="true">
              <MotionSceneArtwork id={scene.id} />
            </span>
            <span className="om-sa-design-deck-label">{t(scene.label, undefined, 'motion scene')}</span>
          </Button>
        );
      })}
    </div>
  );
}
