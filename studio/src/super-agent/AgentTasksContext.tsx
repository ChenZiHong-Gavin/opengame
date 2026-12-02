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
import { summarizeSuperAgentChat, type SuperAgentChat, type SuperAgentChatSummary } from '../../../shared/super-agent';
import {
  deleteSuperAgentChat,
  getSuperAgentChat,
  listSuperAgentChats,
  peekCachedSuperAgentChatList,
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
  loading: boolean;
  refresh: () => void;
  upsertConversation: (chat: SuperAgentChat) => void;
  removeConversation: (id: string) => void;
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
  const [conversations, setConversations] = useState<SuperAgentChatSummary[]>(() => initialCached ?? []);
  const [loading, setLoading] = useState(() => !initialCached);
  const hasLoadedRef = useRef(Boolean(initialCached));
  const [viewedChat, setViewedChatState] = useState<SuperAgentChat | null>(null);

  const setViewedChat = useCallback((next: SuperAgentChat | null) => {
    setViewedChatState(previous => (previous === next ? previous : next));
  }, []);

  const refresh = useCallback(() => {
    if (!hasLoadedRef.current) setLoading(true);
    void listSuperAgentChats()
      .then(result => {
        hasLoadedRef.current = true;
        setConversations(Array.isArray(result?.conversations) ? result.conversations : []);
      })
      .catch(() => { /* Non-blocking sidebar refresh */ })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useBackgroundTasksPolling(conversations, activeChatId, setConversations, true);

  const upsertConversation = useCallback((chat: SuperAgentChat) => {
    hasLoadedRef.current = true;
    setConversations(previous => upsertChatSummary(previous, chat));
  }, []);

  const removeConversation = useCallback((id: string) => {
    setConversations(previous => previous.filter(item => item.id !== id));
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
    loading,
    refresh,
    upsertConversation,
    removeConversation,
    updateConversations: setConversations,
    togglePin,
    rename,
    remove,
    prefetch,
    taskResultRead,
    setViewedChat,
  }), [
    conversations,
    loading,
    refresh,
    upsertConversation,
    removeConversation,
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
