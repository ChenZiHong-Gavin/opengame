export interface GamePublishLifecycleBridge {
  close(artifactId: string): void;
  unbindChat(chatId: string): void;
  bindChatIfUnbound(artifactId: string, chatId: string): void;
}

let bridge: GamePublishLifecycleBridge | null = null;

/** Registered by `gamePublishStore.ts` once the lazy publish subsystem actually loads. */
export function registerGamePublishLifecycle(next: GamePublishLifecycleBridge): void {
  bridge = next;
}

/** No-ops while `gamePublishStore` has never been loaded (no active publish session can exist yet). */
export function closeGamePublishIfActive(artifactId: string): void {
  bridge?.close(artifactId);
}

export function unbindGamePublishChatIfActive(chatId: string): void {
  bridge?.unbindChat(chatId);
}

export function bindGamePublishChatIfUnbound(artifactId: string, chatId: string): void {
  bridge?.bindChatIfUnbound(artifactId, chatId);
}
