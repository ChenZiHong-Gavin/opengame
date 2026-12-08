import { Button } from 'open-design-ui/button';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import { send, slugField } from './reporting';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import { modelHubs } from './modelHubs';
import { useRotatingIndex } from './HomePromptBox';
import { ExploreBlackFridayHero } from './ExploreBlackFridayHero';
import { HomeModelGrid } from './HomeModelGrid';
import type { StudioDestination } from './creativeStudios';
import './homeLanding.css';

/** Rotating hint words in the Agent box, one per kind of work, like a search box's placeholder. */
const AGENT_HINTS: { text: string; mode: NonNullable<SuperAgentHandoffPayload['mode']> }[] = [
  { text: 'Make a Mario-style 2D platformer', mode: 'game' },
  { text: 'A 15-second launch video for my product', mode: 'motion' },
  { text: 'A landing page for a coffee shop', mode: 'website' },
  { text: 'A poster for a weekend music festival', mode: 'image' },
  { text: 'A match-3 puzzle with fruit', mode: 'game' },
  { text: 'A 10-slide pitch deck for my startup', mode: 'deck' },
];

/**
 * The general Agent entry: type a brief and send it straight into a new Super Agent chat. Sending an empty box
 * prefills the hint shown instead (never sends it), so the visitor can adjust it first.
 */
function AgentCard({ onSubmit }: { onSubmit: (handoff: SuperAgentHandoffPayload) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState('');
  const hint = AGENT_HINTS[useRotatingIndex(AGENT_HINTS.length)];
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const prompt = draft.trim();
    onSubmit(prompt
      ? { prompt, newChat: true, autoSend: true }
      : { prompt: t(hint.text), mode: hint.mode, newChat: true, autoSend: false });
    setDraft('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };
  return (
    <form className="om-home-card om-home-agent" onSubmit={submit}>
      <span className="om-home-agent-brand"><BrandLogo variant="editor" /></span>
      <span className="om-home-agent-tagline">{t('Create anything')}</span>
      <div className="om-home-agent-prompt">
        <textarea className="om-home-agent-input" aria-label={t('Create anything')} placeholder={t(hint.text)} rows={3}
          value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={onKeyDown} />
        <Button variant="plain" type="submit" className="om-home-agent-go" aria-label={t('Send')}><RemixIcon name="arrow-right-line" size={16} /></Button>
      </div>
    </form>
  );
}

function ModelHubCard({ hub, onOpen }: { hub: typeof modelHubs[number]; onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <Button variant="plain" type="button" className="om-home-card om-home-studio om-home-model" data-hub={hub.id} onClick={onOpen}>
      <img src={hub.poster} alt="" loading="lazy" />
      <span className="om-home-studio-label om-home-model-label">
        <small>{t(hub.vendor)}</small>
        <span>{t(hub.title)}<RemixIcon name="arrow-right-up-line" size={14} /></span>
      </span>
    </Button>
  );
}

/** The landscape home page: the campaign hero beside the Agent entry, the model hubs, then the model grid. */
export function HomeLanding({ showCampaignHero, active, onExpireCampaign, onMarkHeroCheckoutReturn, onMarkGridCheckoutReturn, onOpenModelHub, onOpenAgent, onOpenModel }: {
  /** The Black Friday hero shows while the campaign runs and the visitor has not dismissed it. */
  showCampaignHero: boolean;
  active: boolean;
  onExpireCampaign: () => void;
  onMarkHeroCheckoutReturn?: (entryId: string) => void;
  onMarkGridCheckoutReturn?: (entryId: string) => void;
  onOpenModelHub: (id: string) => void;
  onOpenAgent: () => void;
  /** Opens the image or video editor with a model already picked. */
  onOpenModel: (target: StudioDestination) => void;
}) {
  const { t } = useI18n();
  const track = (extra: Record<string, string>) =>
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_studio', ...extra });

  return (
    <div className="om-home-landing">
      <div className="om-home-row om-home-row-hero" data-campaign={showCampaignHero || undefined}>
        {showCampaignHero && <div className="om-home-campaign">
          <ExploreBlackFridayHero active={active} onExpire={onExpireCampaign} onMarkCheckoutReturn={onMarkHeroCheckoutReturn} />
        </div>}
        <AgentCard onSubmit={handoff => {
          // nav_target must be a hyphenated slug: an event with an invalid field is dropped whole.
          track({ ...slugField('studio_id', handoff.mode ?? 'agent'), nav_target: 'super-agent' } as Record<string, string>);
          queueSuperAgentHandoff(handoff);
          onOpenAgent();
        }} />
      </div>
      <section className="om-home-row om-home-row-studios" aria-label={t('Models')} data-count={modelHubs.length}>
        {modelHubs.map(hub => (
          <ModelHubCard key={hub.id} hub={hub} onOpen={() => { track({ ...slugField('hub_id', hub.id), nav_target: 'model-hub' } as Record<string, string>); onOpenModelHub(hub.id); }} />
        ))}
      </section>
      <HomeModelGrid active={active} showCampaign={showCampaignHero} onExpireCampaign={onExpireCampaign} onMarkCheckoutReturn={onMarkGridCheckoutReturn} onNavigate={onOpenModel} />
    </div>
  );
}
