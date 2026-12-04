// App-level half of "play while you wait": follows the build the player left behind and, wherever they
// are in the app, shows its progress and brings them back to the game once it is ready.
import { useEffect } from 'react';
import { useI18n } from '../i18n/I18n';
import { reportGameClick } from '../motion/game/gameTracking';
import { GameBuildWaitBanner, notifyBuildFinishedInBackground } from './GameBuildWait';
import { buildWaitTitleFrom, finishedBuildPhase, readBuildWait, updateBuildWait, useBuildWait, writeBuildWait } from './buildWaitStore';
import { getSuperAgentChat } from './superAgentClient';

const POLL_MS = 10_000;

export function GameBuildReadyNotice({
  viewingChatId,
  onOpenChat,
}: {
  /** The Super Agent chat on screen, if any; that chat shows the notice inside its own viewer. */
  viewingChatId: string | null;
  onOpenChat: (chatId: string) => void;
}) {
  const { t } = useI18n();
  const record = useBuildWait();
  const chatId = record?.chatId ?? null;
  const phase = record?.phase ?? null;

  // Follow the run on the server while it builds, even when Super Agent is not on screen.
  useEffect(() => {
    if (!chatId || phase !== 'building') return;
    let cancelled = false;
    const check = async () => {
      try {
        const res = await getSuperAgentChat(chatId, { fresh: true });
        const state = res?.conversation?.state;
        if (cancelled || !state) return;
        const current = readBuildWait();
        if (!current || current.chatId !== chatId || current.phase !== 'building') return;
        const artifact = res.conversation?.artifacts?.find(item => item.id === current.artifactId);
        // The agent names the game while it builds; follow the name so the strip and notification match it.
        const title = buildWaitTitleFrom(artifact);
        const titlePatch = title && title !== current.title ? { title } : {};
        if (state === 'running' || state === 'waiting') {
          if (title && title !== current.title) updateBuildWait(titlePatch);
          return;
        }
        // Phase and final name land together, so the notification already uses the final name.
        updateBuildWait({ ...titlePatch, phase: finishedBuildPhase(state, artifact) });
      } catch (error) {
        // The chat was deleted: nothing will ever finish, so stop following it. Other failures retry next tick.
        const message = error instanceof Error ? error.message : '';
        if (!cancelled && /CONVERSATION_NOT_FOUND|\(404\)/.test(message)) {
          const current = readBuildWait();
          if (current?.chatId === chatId) writeBuildWait(null);
        }
      }
    };
    void check();
    const id = window.setInterval(() => void check(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [chatId, phase]);

  // One system notification per finished build, shown only while the page is in the background.
  useEffect(() => {
    if (!record || record.phase === 'building' || record.notified) return;
    notifyBuildFinishedInBackground(
      record.phase === 'stopped' ? t('Your game stopped building') : t('Your game is ready'),
      record.title,
    );
    updateBuildWait({ notified: true });
  }, [record, t]);

  if (!record || viewingChatId === record.chatId) return null;

  const openGame = () => {
    reportGameClick('game_build_wait', record.phase === 'building' ? 'back_to_build' : 'play_built_game');
    updateBuildWait({ focusRequested: true });
    onOpenChat(record.chatId);
  };

  return (
    <GameBuildWaitBanner
      phase={record.phase}
      title={record.title || t('Your game')}
      startedAt={record.startedAt}
      onBack={openGame}
      onDismiss={() => {
        reportGameClick('game_build_wait', 'dismiss_build_notice');
        writeBuildWait(null);
      }}
    />
  );
}
