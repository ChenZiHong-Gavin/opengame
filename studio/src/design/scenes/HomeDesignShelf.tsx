import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { designBriefPrompt, findDesignScenario, type DesignScenarioId, type DesignTemplateSummary } from '../../../../shared/design-project';
import { StudioToastViewport } from '../../components/StudioToastViewport';
import { Skeleton } from '../../components/ui/Skeleton';
import { useToast } from '../../hooks/useToast';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { ExploreShelf } from '../../motion/ExploreShelf';
import { reportCreativeClick } from '../../motion/exploreTracking';
import { optionId, send } from '../../motion/reporting';
import { useIntegrationInfo } from '../../motion/useIntegrationInfo';
import { designClient } from '../designClient';
import { DesignTemplateDetailModal } from '../DesignTemplateDetailModal';
import { ScaledPreviewThumb } from '../ScaledPreviewThumb';
import type { DesignTabId } from './DesignSceneTabs';
import '../design.css';

/** One screen on home: two rows of the four-column template grid (CSS trims to two rows on narrower grids). */
const HOME_LIMIT = 8;
/** Scenarios the starter catalogue has templates for, in the Design Studio order. */
const SCENARIOS: readonly DesignScenarioId[] = ['prototype', 'mobile-app', 'deck', 'document'];

/**
 * Design templates on home, in the same shelf as the game and Motion templates: scenario chips, a live preview
 * card per template, the template detail on click ("Use" creates a Design project from it).
 */
export function HomeDesignShelf({ active, onSelectDesignScene, onOpenProject }: {
  active: boolean;
  onSelectDesignScene: (scene: DesignTabId) => void;
  onOpenProject: (projectId: string) => void;
}) {
  const { t, locale } = useI18n();
  const { info: integrationInfo } = useIntegrationInfo();
  const toast = useToast();
  const [scenario, setScenario] = useState<DesignScenarioId | 'all'>('all');
  const [templates, setTemplates] = useState<DesignTemplateSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [remixing, setRemixing] = useState(false);
  const previewTrigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let live = true;
    setTemplates(null);
    setFailed(false);
    designClient.listTemplates({ limit: HOME_LIMIT, ...(scenario === 'all' ? {} : { scenario }) })
      .then(res => { if (live) setTemplates(Array.isArray(res?.items) ? res.items.slice(0, HOME_LIMIT) : []); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [scenario]);

  const openAll = () => {
    reportCreativeClick('explore', 'explore_feed', 'view_all_templates', { studio: 'design' });
    // Design Studio has no all-scenario view: "All" lands on its default first tab (Prototype), as the top nav does.
    onSelectDesignScene(scenario === 'all' ? 'prototype' : scenario);
  };
  const openPreview = (index: number, trigger: HTMLButtonElement, template: DesignTemplateSummary) => {
    previewTrigger.current = trigger;
    setPreviewIdx(index);
    reportCreativeClick('explore', 'explore_feed', 'open_template', { studio: 'design', scene: template.scenario, template: template.id, position: index + 1 });
  };
  const closePreview = () => {
    setPreviewIdx(null);
    requestAnimationFrame(() => previewTrigger.current?.focus({ preventScroll: true }));
  };
  const remix = async (template: DesignTemplateSummary) => {
    if (remixing) return;
    setRemixing(true);
    try {
      const { project } = await designClient.createProject({ scenario: template.scenario, templateId: template.id });
      setPreviewIdx(null);
      onOpenProject(project.id);
    } catch {
      toast.showToast(t('Could not create project'), 'error', 'feedback');
    } finally {
      setRemixing(false);
    }
  };
  const useWithAgent = async (template: DesignTemplateSummary) => {
    const prompt = designBriefPrompt({
      scenario: template.scenario,
      brief: template.examplePrompt || `Adapt the "${template.title}" template for my project.`,
      templateIds: [template.id],
      language: locale !== 'en' ? locale : null,
      integration: integrationInfo,
    });
    try {
      await navigator.clipboard.writeText(prompt);
      toast.showToast(t('Copied. Paste into your Agent.'), 'info', 'feedback');
      closePreview();
    } catch {
      toast.showToast(t('Copy failed'), 'error', 'feedback');
    }
  };

  const categories: readonly (readonly [DesignScenarioId | 'all', string])[] = [['all', 'All'],
    ...SCENARIOS.map(id => [id, findDesignScenario(id)?.label ?? id] as const)];
  const items = templates ?? [];

  return <ExploreShelf<DesignScenarioId | 'all'> title="Design templates" categoriesLabel="Design scenarios" categories={categories} selected={scenario}
    onCategory={next => {
      if (next === scenario) return;
      setScenario(next);
      send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'category_select', studio_id: 'design', filter_group: 'uses', ...optionId(next) });
    }}
    action="All templates" onOpen={openAll}>
    <div className="om-studio-template-grid">
      {!templates && !failed && Array.from({ length: HOME_LIMIT }, (_, index) => <Skeleton key={index} />)}
      {items.map((template, index) => {
        const scene = findDesignScenario(template.scenario);
        return <article key={template.id} className="om-gallery-card" data-design-template={template.id}>
          <div className="om-gallery-card-media om-home-design-cover">
            <ScaledPreviewThumb key={template.previewUrl} active={active && previewIdx === null} brandedFallback playOnHover={false}
              src={template.previewUrl} title={template.title} />
            <Button variant="plain" type="button" className="om-home-design-open" aria-label={template.title}
              onClick={event => openPreview(index, event.currentTarget, template)} />
          </div>
          <strong className="om-home-design-title">{template.title}</strong>
          {scene && <div className="om-motion-template-tags"><span className="om-badge">{t(scene.label)}</span></div>}
        </article>;
      })}
    </div>
    {templates && !items.length && <p className="om-muted">{t('No matching templates.')}</p>}
    {failed && <p className="om-muted" role="alert">{t('Templates could not be loaded.')}</p>}
    {templates && items.length >= HOME_LIMIT && <Button variant="ghost" className="om-button h-auto om-home-more" onClick={openAll}>
      {t('View all')}<RemixIcon name="arrow-right-line" size={16} /></Button>}
    {previewIdx !== null && <DesignTemplateDetailModal templates={items} index={previewIdx} remixing={remixing}
      onNavigate={setPreviewIdx} onClose={closePreview} onRemix={template => { void remix(template); }}
      onUseWithAgent={template => { void useWithAgent(template); }} />}
    <StudioToastViewport toasts={toast.toasts} dismissToast={toast.dismissToast} />
  </ExploreShelf>;
}
