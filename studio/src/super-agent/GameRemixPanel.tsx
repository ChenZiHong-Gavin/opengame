// The remix side panel beside a game: pick a prebuilt look, drag numbers, drop in a hero picture,
// make it mine, then hand the copy to the Agent. See motion/game/gameSkins.ts for what the service does not store yet.
import { useMemo, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { Slider } from 'open-design-ui/slider';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import {
  aiThemesFor, changedParams, clearAgentEdit, defaultSelection, formatParamValue, gamePlayFileUrl, lookFor, paramValue,
  startAgentEdit, useRemixState, type AiTheme, type GameRemixEvent, type GameSkinSelection, type GameSkinTemplate,
} from '../motion/game/gameSkins';
import { reportGameRemixClick } from '../motion/game/gameTracking';
import type { GameCard } from '../../../shared/game-contract';
import type { SuperAgentActionCard } from '../../../shared/super-agent';
import { GameHeroPicker } from './GameHeroPicker';
import { GameThemeAiPicker } from './GameThemeAiPicker';
import './gameRemixPanel.css';

/** Typical length of one Agent edit turn on a copy: median 403 s over 277 turns (PostHog, 2026-12-01 to 12-02). */
export const AGENT_EDIT_MINUTES = 7;

const SUGGESTIONS: Record<string, string[]> = {
  'gold-miner': [
    'Add a moving mouse that costs time when you catch it',
    'Add a double-hook power-up that fires two hooks at once',
    'After every 3 levels add a night level where only the area near the hook is visible',
  ],
  default: [
    'Add a 60-second countdown and a best-score board',
    'Make every level harder and add a boss level at the end',
    'Add a power-up that appears every 20 seconds',
  ],
};

/** Ready-made gameplay requests for a template, or the general three. */
export const remixSuggestions = (templateId?: string | null) => SUGGESTIONS[templateId ?? ''] ?? SUGGESTIONS.default;

export const clock = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

const STRIP_KEY = 'og.remix-flow.strip.v1';
const readStripOpen = () => { try { return window.localStorage.getItem(STRIP_KEY) === 'open'; } catch { return false; } };
const writeStripOpen = (open: boolean) => { try { window.localStorage.setItem(STRIP_KEY, open ? 'open' : 'closed'); } catch { /* private mode */ } };

/**
 * Looks on a template tile. Folded it is a small "1-click remix" entry; opened it lists the look thumbnails
 * (asked for only then) with a button that folds it again. The player's choice is remembered for every tile.
 */
export function GameSkinStrip({ template, onPick }: { template: GameSkinTemplate; onPick: (skinId: string) => void }) {
  const { t } = useI18n();
  const [open, setOpenState] = useState(readStripOpen);
  const setOpen = (next: boolean) => { setOpenState(next); writeStripOpen(next); };
  if (template.skins.length < 2) return null;
  const label = t('{count} themes', { count: template.skins.length });
  if (!open) {
    return (
      <div className="om-remix-strip" data-open={undefined} role="group" aria-label={label}>
        <Button
          variant="plain"
          type="button"
          className="om-remix-strip-toggle"
          data-testid="remix-strip-open"
          aria-expanded={false}
          title={label}
          onClick={event => { event.stopPropagation(); setOpen(true); }}
        >
          <RemixIcon name="sparkling-fill" size={13} />
          <strong>{t('1-click remix')}</strong>
        </Button>
      </div>
    );
  }
  return (
    <div className="om-remix-strip" data-open role="group" aria-label={label}>
      <RemixIcon name="sparkling-fill" size={13} />
      {template.skins.slice(0, 4).map(skin => (
        <Button
          key={skin.id}
          variant="plain"
          type="button"
          className="om-remix-strip-item"
          data-skin={skin.id}
          title={t('Try the {skin} theme', { skin: t(skin.name) })}
          aria-label={t('Try the {skin} theme', { skin: t(skin.name) })}
          onClick={event => {
            event.stopPropagation();
            onPick(skin.id);
          }}
        >
          <img src={gamePlayFileUrl(template.id, skin.thumb)} alt="" decoding="async" />
        </Button>
      ))}
      <span className="om-remix-strip-count"><strong>{t('1-click remix')}</strong>{label}</span>
      <Button
        variant="plain"
        type="button"
        className="om-remix-strip-fold"
        data-testid="remix-strip-close"
        aria-label={t('Fold the themes')}
        title={t('Fold the themes')}
        aria-expanded
        onClick={event => { event.stopPropagation(); setOpen(false); }}
      >
        <RemixIcon name="arrow-left-s-line" size={16} />
      </Button>
    </div>
  );
}

function Section({ icon, title, hint, children, testId }: { icon: string; title: string; hint?: string; children: ReactNode; testId?: string }) {
  return (
    <section className="om-remix-section" data-testid={testId}>
      <header>
        <RemixIcon name={icon} size={15} />
        <strong>{title}</strong>
      </header>
      {hint && <p className="om-remix-hint">{hint}</p>}
      {children}
    </section>
  );
}

/** The edits that never wait for an Agent: look, hero picture, numbers. */
function LightEdits({ gameId, template, selection, onChange, onPreview, game, account }: {
  account?: GameRemixAccount;
  gameId: string;
  template: GameSkinTemplate;
  selection: GameSkinSelection;
  onChange: (next: GameSkinSelection) => void;
  /** A slider step while dragging: shown in the game, not stored. Falls back to onChange. */
  onPreview?: (next: GameSkinSelection) => void;
  game: GameCard | null;
}) {
  const { t } = useI18n();
  const remix = useRemixState();
  const drawnThemes = template.themeAi ? aiThemesFor(template.id, remix.aiThemes) : [];
  const changedCount = Object.keys(changedParams(template, selection)).length;
  return (
    <>
      {(template.skins.length > 1 || template.themeAi) && (
        <Section icon="palette-line" title={t('Pick a theme')} hint={t('Swaps the background, scene and hero as a set.')} testId="remix-skins">
          <div className="om-remix-skins" role="radiogroup" aria-label={t('Pick a theme')}>
            {template.skins.map((skin, index) => (
              <Button
                key={skin.id}
                variant="plain"
                type="button"
                role="radio"
                aria-checked={selection.skinId === skin.id}
                className="om-remix-skin"
                data-active={selection.skinId === skin.id || undefined}
                data-skin={skin.id}
                onClick={() => {
                  if (selection.skinId === skin.id) return;
                  reportGameRemixClick('skin_option', game, skin.id, index + 1);
                  onChange({ ...selection, skinId: skin.id });
                }}
              >
                <span className="om-remix-skin-thumb">
                  {/* Thumbnails are the template's own pictures, so a copy made before a thumbnail changed still shows them. */}
                  <img src={gamePlayFileUrl(template.id, skin.thumb)} alt="" decoding="async" />
                </span>
                <span className="om-remix-skin-name">{t(skin.name)}</span>
                {index === 0 && <small>{t('Original version')}</small>}
              </Button>
            ))}
            {drawnThemes.map(theme => (
              <Button
                key={theme.id}
                variant="plain"
                type="button"
                role="radio"
                aria-checked={selection.skinId === theme.id}
                className="om-remix-skin"
                data-active={selection.skinId === theme.id || undefined}
                data-skin={theme.id}
                data-kind="ai"
                title={theme.prompt}
                onClick={() => {
                  if (selection.skinId === theme.id) return;
                  reportGameRemixClick('skin_option', game, 'ai');
                  onChange({ ...selection, skinId: theme.id });
                }}
              >
                <span className="om-remix-skin-thumb">
                  {theme.thumb ? <img src={theme.thumb} alt="" decoding="async" /> : <RemixIcon name="sparkling-fill" size={18} />}
                </span>
                <span className="om-remix-skin-name">{theme.name}</span>
                <small>{t('Drawn with AI')}</small>
              </Button>
            ))}
            {template.themeAi && (
              <GameThemeAiPicker
                gameId={gameId}
                template={template}
                selection={selection}
                onChange={onChange}
                game={game}
                onOpenAccount={account?.onSignIn}
                onOpenSettings={account?.onOpenCardSettings}
              />
            )}
          </div>
        </Section>
      )}
      {template.heroAsset && (
        <GameHeroPicker
          gameId={gameId}
          template={template}
          selection={selection}
          onChange={onChange}
          game={game}
          onOpenAccount={account?.onSignIn}
          onOpenSettings={account?.onOpenCardSettings}
        />
      )}
      {template.params.length > 0 && (
        <Section icon="equalizer-line" title={t('Tune the numbers')} hint={t('Drag while you play. The game follows without restarting.')} testId="remix-params">
          <div className="om-remix-params">
            {template.params.map(param => {
              const value = paramValue(param, selection);
              return (
                <div key={param.id} className="om-remix-param" data-param={param.id} data-changed={value !== param.default || undefined}>
                  <span className="om-remix-param-head">
                    <span>{t(param.label)}</span>
                    <output>{formatParamValue(param, value)}</output>
                  </span>
                  <Slider
                    label={t(param.label)}
                    min={param.min}
                    max={param.max}
                    step={param.step}
                    value={value}
                    // Every step reaches the running game; the report is sent once, when the thumb is let go.
                    onPreview={next => (onPreview ?? onChange)({ ...selection, params: { ...selection.params, [param.id]: next } })}
                    onCommit={next => onChange({ ...selection, params: { ...selection.params, [param.id]: next } })}
                    onTrack={() => reportGameRemixClick('param_slider', game, param.id)}
                  />
                </div>
              );
            })}
          </div>
          {changedCount > 0 && (
            <Button
              variant="plain"
              type="button"
              className="om-remix-link"
              data-testid="remix-reset-params"
              onClick={() => {
                reportGameRemixClick('reset_params', game);
                onChange({ ...selection, params: {} });
              }}
            >
              <RemixIcon name="refresh-line" size={13} />
              <span>{t('Back to default numbers')}</span>
            </Button>
          )}
        </Section>
      )}
    </>
  );
}

export function selectionSummary(template: GameSkinTemplate | null, selection: GameSkinSelection | null, t: (key: string, vars?: Record<string, string | number>) => string, themes?: Record<string, AiTheme>): string {
  if (!template || !selection) return '';
  const look = lookFor(template, selection.skinId, themes);
  const count = Object.keys(changedParams(template, selection)).length;
  return [
    template.skins.length > 1 || look.ai ? t('{skin} theme', { skin: look.ai ? look.name : t(look.name) }) : '',
    selection.hero ? t('your own hero') : '',
    count > 0 ? t('{count} numbers changed', { count }) : '',
  ].filter(Boolean).join(' · ');
}

/** Who is playing, for the steps that need an account. */
export type GameRemixAccount = {
  signedIn: boolean;
  onSignIn?: () => void;
  /** The Super Agent's card settings handler ("use your own key" opens Model providers). */
  onOpenCardSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
};

export type GameRemixPanelProps = {
  account?: GameRemixAccount;
  mode: 'trial' | 'copy';
  game: GameCard | null;
  /** The game whose bundle the look thumbnails are read from. */
  gameId: string;
  title: string;
  /** Null for templates without prebuilt looks: a copy still gets the Agent actions, a trial gets no panel. */
  template: GameSkinTemplate | null;
  selection: GameSkinSelection | null;
  onChangeSelection: (next: GameSkinSelection) => void;
  /** A slider step while dragging: the game follows it, nothing is stored until the thumb is let go. */
  onPreviewSelection?: (next: GameSkinSelection) => void;
  /** The level the player just cleared in the game beside the panel. */
  cleared?: GameRemixEvent | null;
  // trial
  resumedAfterSignIn?: boolean;
  makeMineState?: 'idle' | 'busy' | 'error' | 'needs-sign-in';
  onMakeMine?: () => void;
  // copy
  compare?: 'mine' | 'original';
  onCompare?: (side: 'mine' | 'original') => void;
  canCompare?: boolean;
  onSendPrompt?: (prompt: string) => void | Promise<unknown>;
  onShare?: () => void;
};

export function GameRemixPanel(props: GameRemixPanelProps) {
  const { t } = useI18n();
  const { mode, game, gameId, template, selection, title, cleared } = props;
  const remix = useRemixState();
  const effective = selection ?? (template ? defaultSelection(template) : null);
  const summary = selectionSummary(template, effective, t, remix.aiThemes);
  const [subject, setSubject] = useState('');
  const suggestions = useMemo(() => remixSuggestions(template?.id ?? game?.remixOf), [game?.remixOf, template?.id]);

  const send = (prompt: string, kind: 'swap' | 'gameplay') => {
    if (!props.onSendPrompt) return;
    startAgentEdit(gameId, { prompt, kind });
    // A request that never left gives the panel back instead of waiting on a turn that does not exist.
    void Promise.resolve(props.onSendPrompt(prompt)).then(sent => { if (sent === false) clearAgentEdit(gameId); }, () => clearAgentEdit(gameId));
  };

  const hasScoreGoal = Boolean(
    cleared
    && typeof cleared.score === 'number' && Number.isFinite(cleared.score)
    && typeof cleared.goal === 'number' && Number.isFinite(cleared.goal),
  );
  const clearedCard = cleared ? (
    <div className="om-remix-cleared" data-testid="remix-cleared" role="status">
      <strong><RemixIcon name="sparkling-fill" size={16} />{t('Level {level} cleared!', { level: cleared.level ?? 1 })}</strong>
      {hasScoreGoal && (
        <p>{t('You made {score} against a goal of {goal}.', { score: `$${cleared.score}`, goal: `$${cleared.goal}` })}</p>
      )}
      {mode === 'copy' && (
        <Button variant="ghost" className="om-button h-auto" data-primary onClick={() => { reportGameRemixClick('share_copy', game, 'cleared'); props.onShare?.(); }}>
          <RemixIcon name="share-forward-line" size={14} /><span>{t('Send to a friend')}</span>
        </Button>
      )}
    </div>
  ) : null;

  if (mode === 'trial') {
    if (!template || !effective) return null;
    const state = props.makeMineState ?? 'idle';
    return (
      <aside className="om-remix-panel" data-mode="trial" data-testid="game-remix-panel" aria-label={t('Make it yours')}>
        <div className="om-remix-head">
          <strong>{t('Make it yours')}</strong>
          <p>{t('Change the theme, the hero or the numbers first, then keep it as your own game.')}</p>
        </div>
        {clearedCard}
        {props.resumedAfterSignIn && (
          <p className="om-remix-notice" data-tone="success" data-testid="remix-resumed">
            <RemixIcon name="check-line" size={14} />
            <span>{t('Signed in. Your pick is still here: {summary}', { summary: summary || t('Original version') })}</span>
          </p>
        )}
        <LightEdits gameId={gameId} template={template} selection={effective} game={game} account={props.account} onChange={props.onChangeSelection} onPreview={props.onPreviewSelection} />
        <div className="om-remix-cta">
          {state === 'needs-sign-in' ? (
            <div className="om-remix-gate" data-testid="remix-sign-in-gate" role="group" aria-label={t('Sign in to keep this game')}>
              <strong>{t('Sign in to keep this game')}</strong>
              <p>{t('Your pick is saved: {summary}', { summary: summary || t('Original version') })}</p>
              <Button variant="ghost" className="om-button h-auto om-remix-primary" data-primary onClick={props.account?.onSignIn}>
                <RemixIcon name="login-box-line" size={15} />
                <span>{t('Sign in')}</span>
              </Button>
            </div>
          ) : (
            <>
              <Button
                variant="ghost"
                className="om-button h-auto om-remix-primary"
                data-primary
                data-testid="remix-make-mine"
                data-busy={state === 'busy' || undefined}
                disabled={state === 'busy'}
                onClick={props.onMakeMine}
              >
                <RemixIcon name={state === 'busy' ? 'loader-4-line' : 'sparkling-fill'} size={15} />
                <span>{state === 'busy' ? t('Making your copy…') : t('Make this my game')}</span>
              </Button>
              {state === 'error'
                ? <p className="om-remix-notice" data-tone="error" role="alert">{t('Could not make your copy. Try again.')}</p>
                : <p className="om-remix-hint">{t('Keeps this theme, hero and these numbers as your own game. About 3 seconds.')}</p>}
            </>
          )}
        </div>
      </aside>
    );
  }

  // ---- copy ----
  const compare = props.compare ?? 'mine';
  return (
    <aside className="om-remix-panel" data-mode="copy" data-testid="game-remix-panel" aria-label={t('This one is yours')}>
      <div className="om-remix-head" data-tone="success">
        <strong><RemixIcon name="checkbox-circle-fill" size={16} />{t('This one is yours')}</strong>
        <p>{[title, summary].filter(Boolean).join(' · ')}</p>
        {props.canCompare && (
          <div className="om-remix-compare" role="radiogroup" aria-label={t('Compare with the original')}>
            {(['original', 'mine'] as const).map(side => (
              <Button
                key={side}
                variant="plain"
                type="button"
                role="radio"
                aria-checked={compare === side}
                data-active={compare === side || undefined}
                data-side={side}
                onClick={() => {
                  if (compare === side) return;
                  reportGameRemixClick('compare_toggle', game, side);
                  props.onCompare?.(side);
                }}
              >
                {t(side === 'mine' ? 'My version' : 'Original version')}
              </Button>
            ))}
          </div>
        )}
      </div>
      {clearedCard}
      {template && effective && (
        <div className="om-remix-group" data-testid="remix-light-edits">
          <p className="om-remix-eyebrow">{t('Keep tweaking, no waiting')}</p>
          <LightEdits gameId={gameId} template={template} selection={effective} game={game} account={props.account} onChange={props.onChangeSelection} onPreview={props.onPreviewSelection} />
        </div>
      )}
      <Section
        icon="sparkling-line"
        title={t('Ask the Agent for bigger changes')}
        hint={t('Tap one and it is sent right away. About {minutes} minutes each; the conversation on the left shows the progress.', { minutes: AGENT_EDIT_MINUTES })}
        testId="remix-suggestions"
      >
        <div className="om-remix-suggestions">
          {suggestions.map((item, index) => (
            <Button
              key={item}
              variant="plain"
              type="button"
              className="om-remix-suggestion"
              data-testid="remix-suggestion"
              onClick={() => {
                reportGameRemixClick('agent_suggestion', game, undefined, index + 1);
                send(t(item), 'gameplay');
              }}
            >
              <span>{t(item)}</span>
              <RemixIcon name="arrow-right-up-line" size={14} />
            </Button>
          ))}
        </div>
        <div className="om-remix-swap">
          <input
            type="text"
            value={subject}
            maxLength={80}
            placeholder={t('Or redraw the hero, e.g. my orange cat')}
            aria-label={t('Who should the hero be?')}
            onChange={event => setSubject(event.target.value)}
          />
          <Button
            variant="ghost"
            className="om-button h-auto"
            data-testid="remix-swap-send"
            disabled={!subject.trim()}
            onClick={() => {
              reportGameRemixClick('swap_hero', game, 'text');
              send(t('Replace the main character with {subject}. Keep the art style and the gameplay the same.', { subject: subject.trim() }), 'swap');
            }}
          >
            <RemixIcon name="sparkling-fill" size={14} /><span>{t('Hand to the Agent')}</span>
          </Button>
        </div>
      </Section>
      <Button variant="ghost" className="om-button h-auto om-remix-share" data-testid="remix-share" onClick={() => { reportGameRemixClick('share_copy', game, 'panel'); props.onShare?.(); }}>
        <RemixIcon name="share-forward-line" size={15} /><span>{t('Send to a friend')}</span>
      </Button>
    </aside>
  );
}
