import { memo } from 'react';
import { scenarioDefinitions, type ScenarioId } from '../../../shared/scenarios';
import { useI18n } from '../i18n/I18n';
import { ScenarioCard } from '../scenario/ScenarioCard';
import { ExploreGridPreview } from './ExploreGridPreview';
import { reportCreativeClick } from './exploreTracking';
import './scenarioNavigation.css';

export const ScenarioHighlights = memo(function ScenarioHighlights({
  onStartScenario,
  onOpenHub,
}: {
  onStartScenario: (id: ScenarioId) => void;
  onOpenHub: () => void;
}) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="explore-workflows">
      <header className="om-discovery-heading">
        <div>
          <h2 id="explore-workflows">{t('Workflows')}</h2>
          <p className="om-muted">
            {t('Pick a goal and go from idea to finished visuals, pages, videos, and posts.')}
          </p>
        </div>
      </header>
      <ExploreGridPreview sectionLabel="Workflows" className="om-explore-workflow-preview" onViewAll={() => {
        reportCreativeClick('explore', 'explore_featured', 'open_studio', { navTarget: 'workflows' });
        onOpenHub();
      }} cards={scenarioDefinitions.map(scenario => (
          <ScenarioCard
            key={scenario.id}
            scenario={scenario}
            variant="card"
            onStart={() => {
              reportCreativeClick('explore', 'explore_featured', 'select_scene', {
                navTarget: 'workflows',
                studio: scenario.id,
              });
              onStartScenario(scenario.id);
            }}
          />
        ))} />
    </section>
  );
});
