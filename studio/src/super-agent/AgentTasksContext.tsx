import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import {
  summarizeSuperAgentChat,
  type SuperAgentChat,
  type SuperAgentChatSummary,
  type SuperAgentExternalTaskSummary,
} from '../../../shared/super-agent';
import {
  deleteSuperAgentChat,
  dismissExternalSuperAgentTask,
  getSuperAgentChat,
  listSuperAgentChats,
  peekCachedSuperAgentChatList,
  peekCachedSuperAgentExternalTasks,
  prefetchSuperAgentChat,
  updateSuperAgentChat,
} from './superAgentClient';
import { useReadTaskResults } from './useReadTaskResults';

export function upsertChatSummary(list: SuperAgentChatSummary[], chat: SuperAgentChat): SuperAgentChatSummary[] {
  const next = list.filter(item => item.id !== chat.id);
  next.push(summarizeSuperAgentChat(chat));
  next.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt);
  return next;
}

export function isTaskInProgress({ state }: SuperAgentChatSummary): boolean {
  return state === 'running' || state === 'waiting';
}

export function useBackgroundTasksPolling(
  conversations: SuperAgentChatSummary[],
  activeChatId: string | null,
  setConversations: Dispatch<SetStateAction<SuperAgentChatSummary[]>>,
  enabled = true,
) {
  const backgroundTasks = conversations.filter(item => item.id !== activeChatId && isTaskInProgress(item));
  const hasBackgroundTask = backgroundTasks.length > 0;
  const getBackgroundTaskIds = useEffectEvent(() => backgroundTasks.map(item => item.id));

  useEffect(() => {
    if (!enabled || !hasBackgroundTask) return;
    let cancelled = false;
    let timer = window.setTimeout(refreshBackgroundTasks, 2000);

    async function refreshBackgroundTasks() {
      const outcomes = await Promise.allSettled(
        getBackgroundTaskIds().map(id => getSuperAgentChat(id, { fresh: true })),
      );
      if (cancelled) return;
      const latestById = new Map<string, SuperAgentChat>();
      for (const outcome of outcomes) {
        if (outcome.status === 'fulfilled' && outcome.value?.conversation) {
          const chat = outcome.value.conversation;
          latestById.set(chat.id, chat);
        }
      }
      setConversations(previous => {
        const next = previous.map(item => {
          const latest = latestById.get(item.id);
          return isTaskInProgress(item) && latest && latest.updatedAt >= item.updatedAt && latest.state !== item.state
            ? summarizeSuperAgentChat(latest)
            : item;
        });
        return next.some((item, index) => item !== previous[index]) ? next : previous;
      });
      timer = window.setTimeout(refreshBackgroundTasks, 2000);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeChatId, enabled, hasBackgroundTask, setConversations]);
}

export type AgentTasksContextValue = {
  conversations: SuperAgentChatSummary[];
  externalTasks: SuperAgentExternalTaskSummary[];
  loading: boolean;
  refresh: (options?: { fresh?: boolean }) => void;
  upsertConversation: (chat: SuperAgentChat) => void;
  removeConversation: (id: string) => void;
  dismissExternalTask: (studio: 'game', projectId: string) => Promise<void>;
  updateConversations: Dispatch<SetStateAction<SuperAgentChatSummary[]>>;
  togglePin: (id: string, pinned: boolean) => Promise<SuperAgentChat>;
  rename: (id: string, title: string) => Promise<SuperAgentChat>;
  remove: (id: string) => Promise<void>;
  prefetch: (id: string) => void;
  taskResultRead: (item: SuperAgentChatSummary) => boolean;
  setViewedChat: (chat: SuperAgentChat | null) => void;
};

const AgentTasksContext = createContext<AgentTasksContextValue | null>(null);

export function useOptionalAgentTasks(): AgentTasksContextValue | null {
  return useContext(AgentTasksContext);
}

export function AgentTasksProvider({
  activeChatId,
  children,
}: {
  activeChatId: string | null;
  children: ReactNode;
}) {
  const initialCached = peekCachedSuperAgentChatList();
  const initialExternal = peekCachedSuperAgentExternalTasks();
  const [conversations, setConversations] = useState<SuperAgentChatSummary[]>(() => initialCached ?? []);
  const [externalTasks, setExternalTasks] = useState<SuperAgentExternalTaskSummary[]>(() => initialExternal ?? []);
  const [loading, setLoading] = useState(() => !initialCached);
  const hasLoadedRef = useRef(Boolean(initialCached));
  const lastFocusRefreshRef = useRef(0);
  const [viewedChat, setViewedChatState] = useState<SuperAgentChat | null>(null);

  const setViewedChat = useCallback((next: SuperAgentChat | null) => {
    setViewedChatState(previous => (previous === next ? previous : next));
  }, []);

  const refresh = useCallback((options?: { fresh?: boolean }) => {
    if (!hasLoadedRef.current) setLoading(true);
    void listSuperAgentChats(undefined, options)
      .then(result => {
        hasLoadedRef.current = true;
        setConversations(Array.isArray(result?.conversations) ? result.conversations : []);
        setExternalTasks(Array.isArray(result?.externalTasks) ? result.externalTasks : []);
      })
      .catch(() => { /* Non-blocking sidebar refresh */ })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Refresh silently when returning to Studio so newly created external MCP games appear without a reload.
  useEffect(() => {
    const refreshOnReturn = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 5000) return;
      lastFocusRefreshRef.current = now;
      refresh({ fresh: true });
    };
    window.addEventListener('focus', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => {
      window.removeEventListener('focus', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, [refresh]);

  useBackgroundTasksPolling(conversations, activeChatId, setConversations, true);

  const upsertConversation = useCallback((chat: SuperAgentChat) => {
    hasLoadedRef.current = true;
    setConversations(previous => upsertChatSummary(previous, chat));
    const claimedGameIds = new Set<string>();
    for (const artifact of chat.artifacts) {
      if (artifact.kind === 'game-project' && artifact.projectId) claimedGameIds.add(artifact.projectId);
    }
    if (chat.externalHandoff?.studio === 'game' && chat.externalHandoff.projectId) {
      claimedGameIds.add(chat.externalHandoff.projectId);
    }
    if (claimedGameIds.size > 0) {
      setExternalTasks(previous => previous.filter(item => !(item.studio === 'game' && claimedGameIds.has(item.projectId))));
    }
  }, []);

  const removeConversation = useCallback((id: string) => {
    setConversations(previous => previous.filter(item => item.id !== id));
  }, []);

  const dismissExternalTask = useCallback(async (studio: 'game', projectId: string) => {
    await dismissExternalSuperAgentTask(studio, projectId);
    setExternalTasks(previous => previous.filter(item => !(item.studio === studio && item.projectId === projectId)));
  }, []);

  const togglePin = useCallback(async (id: string, pinned: boolean) => {
    const updated = await updateSuperAgentChat(id, { pinned });
    setConversations(previous => upsertChatSummary(previous, updated.conversation));
    return updated.conversation;
  }, []);

  const rename = useCallback(async (id: string, title: string) => {
    const updated = await updateSuperAgentChat(id, { title });
    setConversations(previous => upsertChatSummary(previous, updated.conversation));
    return updated.conversation;
  }, []);

  const remove = useCallback(async (id: string) => {
    await deleteSuperAgentChat(id);
    setConversations(previous => previous.filter(item => item.id !== id));
  }, []);

  const prefetch = useCallback((id: string) => {
    prefetchSuperAgentChat(id);
  }, []);

  const taskResultRead = useReadTaskResults(viewedChat);

  const value = useMemo<AgentTasksContextValue>(() => ({
    conversations,
    externalTasks,
    loading,
    refresh,
    upsertConversation,
    removeConversation,
    dismissExternalTask,
    updateConversations: setConversations,
    togglePin,
    rename,
    remove,
    prefetch,
    taskResultRead,
    setViewedChat,
  }), [
    conversations,
    externalTasks,
    loading,
    refresh,
    upsertConversation,
    removeConversation,
    dismissExternalTask,
    togglePin,
    rename,
    remove,
    prefetch,
    taskResultRead,
    setViewedChat,
  ]);

  return (
    <AgentTasksContext.Provider value={value}>
      {children}
    </AgentTasksContext.Provider>
  );
}
