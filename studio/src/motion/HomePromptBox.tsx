import { Button } from 'open-design-ui/button';
import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { send, slugField } from './reporting';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import './homeLanding.css';

/** Cycles through `length` hint words, like a search box's placeholder; holds still under reduced motion. */
export function useRotatingIndex(length: number, ms = 2800) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setIndex(value => (value + 1) % length), ms);
    return () => window.clearInterval(timer);
  }, [length, ms]);
  return index;
}

/**
 * A studio's prompt box: type a brief and send it straight into a new Agent chat of that studio's mode.
 * Sending an empty box prefills the hint shown instead (never sends it).
 */
export function StudioPromptBox({ hints, mode, onOpenAgent, label }: {
  hints: readonly string[];
  mode: NonNullable<SuperAgentHandoffPayload['mode']>;
  onOpenAgent: () => void;
  label: string;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState('');
  const hint = hints[useRotatingIndex(hints.length)];
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const prompt = draft.trim();
    send('ui_click', { page_name: 'creative_studio', area: 'studio_bar', element: 'open_studio', ...slugField('studio_id', mode), nav_target: 'super-agent' });
    queueSuperAgentHandoff(prompt ? { prompt, mode, newChat: true, autoSend: true } : { prompt: t(hint), mode, newChat: true, autoSend: false });
    setDraft('');
    onOpenAgent();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };
  return (
    <form className="om-studio-prompt" onSubmit={submit}>
      <textarea className="om-home-agent-input" aria-label={t(label)} placeholder={t(hint)} rows={3}
        value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={onKeyDown} />
      <Button variant="plain" type="submit" className="om-home-agent-go" aria-label={t('Send')}><RemixIcon name="arrow-right-line" size={16} /></Button>
    </form>
  );
}
