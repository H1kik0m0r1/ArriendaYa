export const UNREAD_NOTIFICATIONS_EVENT = "arriendaya:unread-notifications-changed";

export interface UnreadSyncEventDetail {
  count?: number;
  delta?: number;
}

export interface RealtimeNotificationEvent {
  eventType: "INSERT" | "UPDATE" | "DELETE";
  newRow?: { id?: string; read?: boolean } | null;
  oldRow?: { id?: string; read?: boolean } | null;
}

export interface UnreadRealtimeTracker {
  getCount(): number;
  reconcile(exactCount: number, unreadIds?: Iterable<string>): number;
  applyEvent(event: RealtimeNotificationEvent): number;
  applyLocalDetail(detail: UnreadSyncEventDetail): number;
}

/**
 * Rastreador puro con deduplicacion por ID de notificacion para evitar conteos duplicados
 * cuando Realtime reentrega eventos INSERT/UPDATE/DELETE o llega junto con una lectura manual.
 */
export function createUnreadRealtimeTracker(initialCount = 0): UnreadRealtimeTracker {
  let count = Math.max(0, initialCount);
  const trackedState = new Map<string, boolean>(); // id -> isUnread

  return {
    getCount() {
      return count;
    },
    reconcile(exactCount: number, unreadIds?: Iterable<string>) {
      count = Math.max(0, exactCount);
      trackedState.clear();
      if (unreadIds) {
        for (const id of unreadIds) {
          trackedState.set(id, true);
        }
      }
      return count;
    },
    applyEvent(event: RealtimeNotificationEvent) {
      const id = event.newRow?.id ?? event.oldRow?.id;
      if (!id) return count;

      if (event.eventType === "INSERT") {
        const isUnread = event.newRow?.read === false;
        const prev = trackedState.get(id);
        if (prev === undefined) {
          trackedState.set(id, isUnread);
          if (isUnread) count += 1;
        } else if (prev !== isUnread) {
          trackedState.set(id, isUnread);
          count = Math.max(0, count + (isUnread ? 1 : -1));
        }
        return count;
      }

      if (event.eventType === "UPDATE") {
        const nextUnread = event.newRow?.read === false;
        const knownPrev = trackedState.get(id);
        const oldRowWasUnread =
          event.oldRow && typeof event.oldRow.read === "boolean" ? !event.oldRow.read : undefined;
        const prevUnread = knownPrev ?? oldRowWasUnread;

        if (prevUnread === undefined) {
          trackedState.set(id, nextUnread);
          if (!nextUnread) {
            count = Math.max(0, count - 1);
          }
        } else if (prevUnread !== nextUnread) {
          trackedState.set(id, nextUnread);
          count = Math.max(0, count + (nextUnread ? 1 : -1));
        }
        return count;
      }

      if (event.eventType === "DELETE") {
        const knownPrev = trackedState.get(id);
        const oldRowWasUnread =
          event.oldRow && typeof event.oldRow.read === "boolean" ? !event.oldRow.read : undefined;
        const wasUnread = knownPrev ?? oldRowWasUnread;
        trackedState.delete(id);
        if (wasUnread) {
          count = Math.max(0, count - 1);
        }
        return count;
      }

      return count;
    },
    applyLocalDetail(detail: UnreadSyncEventDetail) {
      if (typeof detail.count === "number" && Number.isFinite(detail.count)) {
        count = Math.max(0, detail.count);
        if (count === 0) trackedState.clear();
      } else if (typeof detail.delta === "number" && Number.isFinite(detail.delta)) {
        count = Math.max(0, count + detail.delta);
      }
      return count;
    },
  };
}

export function emitUnreadNotificationsChanged(detail: UnreadSyncEventDetail = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<UnreadSyncEventDetail>(UNREAD_NOTIFICATIONS_EVENT, { detail }));
}

export function subscribeUnreadNotificationsChanged(
  listener: (detail: UnreadSyncEventDetail) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<UnreadSyncEventDetail>).detail ?? {};
    listener(detail);
  };
  window.addEventListener(UNREAD_NOTIFICATIONS_EVENT, handler);
  return () => window.removeEventListener(UNREAD_NOTIFICATIONS_EVENT, handler);
}
