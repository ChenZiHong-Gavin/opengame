import '../../../packages/design-system/studio/discovery.css';
import './sceneDiscovery.css';
import { Button } from 'open-design-ui/button';
import { useRef } from 'react';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { MotionTemplateShelf } from './MotionTemplateShelf';
import { reportCreativeClick } from './exploreTracking';
import { BackToExploreButton } from './BackToExploreButton';
import { motionStudioCover } from './skillCatalog';
import { StudioPromptBox } from './HomePromptBox';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import './homeLanding.css';

/** Common motion jobs; each prefills a ready brief into a new Motion chat. */
const MOTION_SCENES = [
  { id: 'launch', icon: 'slideshow-line', label: 'Product launch', prompt: 'A 15-second launch video for my product' },
  { id: 'explainer', icon: 'film-line', label: 'Explainer', prompt: 'Turn these 3 product features into a 20-second explainer' },
  { id: 'logo', icon: 'sparkling-line', label: 'Logo animation', prompt: 'Animate my logo with a liquid-glass reveal' },
  { id: 'promo', icon: 'fire-line', label: 'Sale promo', prompt: 'A countdown video for our Black Friday sale' },
  { id: 'typography', icon: 'font-size', label: 'Kinetic type', prompt: 'Kinetic typography for my podcast quote' },
  { id: 'social', icon: 'smartphone-line', label: 'Vertical short', prompt: 'A 9:16 vertical short announcing our new feature' },
];

const MOTION_HINTS = [
  'A 15-second launch video for my product',
  'Animate my logo with a liquid-glass reveal',
  'Turn these 3 product features into a 20-second explainer',
  'A countdown video for our Black Friday sale',
  'Kinetic typography for my podcast quote',
];

export function MotionStudioPage({ active, editorDisabled, onOpenEditor, onBackToExplore, onStartScenario, onOpenAgent }: {
  active: boolean; editorDisabled: boolean; onOpenEditor: () => void; onBackToExplore?: () => void; onStartScenario?: () => void; onOpenAgent?: () => void;
}) {
  const { t, locale } = useI18n();
  const root = useRef<HTMLElement>(null);
  return <main ref={root} className="om-explore" aria-label={t('Motion templates')}>
    <div className="om-discovery-page">
    {onBackToExplore && <div><BackToExploreButton onClick={() => {
      reportCreativeClick('creative_studio', 'studio_bar', 'back_to_explore', { studio: 'motion' });
      onBackToExplore();
    }} /></div>}
    <header className="om-motion-hero">
      {motionStudioCover?.poster && <img className="om-motion-hero-art" src={motionStudioCover.poster} alt="" />}
      <div className="om-motion-hero-inner">
        <h1>{t('Everyone can make motion videos')}</h1>
        <p>{t('Animate type and shapes, then edit their timing on the timeline.')}</p>
        {onOpenAgent && <>
          <div className="om-motion-scenes" role="group" aria-label={t('Scenes')}>
            {MOTION_SCENES.map(scene => <Button key={scene.label} variant="plain" type="button" className="om-motion-scene" onClick={() => {
              reportCreativeClick('creative_studio', 'studio_bar', 'select_scene', { studio: 'motion', navTarget: scene.id });
              queueSuperAgentHandoff({ prompt: t(scene.prompt), mode: 'motion', newChat: true, autoSend: false });
              onOpenAgent();
            }}><RemixIcon name={scene.icon} size={18} /><span>{t(scene.label, undefined, 'motion scene')}</span></Button>)}
          </div>
          <StudioPromptBox hints={MOTION_HINTS} mode="motion" onOpenAgent={onOpenAgent} label="Describe the video you want to make" />
        </>}
        <div className="om-motion-hero-actions">
          <Button variant="plain" type="button" className="om-home-link" disabled={editorDisabled} onClick={() => {
            reportCreativeClick('creative_studio', 'studio_bar', 'open_editor', { studio: 'motion' });
            onOpenEditor();
          }}>{t('Open Motion Editor')}<RemixIcon name="arrow-right-line" size={14} /></Button>
          {onStartScenario && <Button variant="plain" type="button" className="om-home-link" onClick={() => {
            reportCreativeClick('creative_studio', 'studio_bar', 'select_scene', { studio: 'motion', navTarget: 'workflows' });
            onStartScenario();
          }}>{t('Start workflow')}<RemixIcon name="arrow-right-line" size={14} /></Button>}
        </div>
      </div>
    </header>
    <MotionTemplateShelf key={locale} root={root} active={active} />
  </div></main>;
}
