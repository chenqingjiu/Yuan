import type { Message } from '../types';

export const CALL_SNAPSHOT_RETAINED_ROUNDS = 3;

export interface ExpiredCallSnapshot {
  messageId: number;
  ref: string;
}

/** 这一轮有过快照、图已经不在了：过期清掉的，或只恢复了文字备份、位置还空着等媒体备份补回的。 */
export const isCallSnapshotGone = (metadata: Message['metadata']): boolean =>
  metadata?.cameraSnapshotExpired === true || metadata?.cameraSnapshotRef === '';

/**
 * A video-call session keeps only its newest user snapshots. Older turns retain
 * a lightweight marker so the transcript can render `[图片]` without keeping
 * an ever-growing camera-image archive.
 */
export const findExpiredCallSnapshots = (
  messages: readonly Message[],
  sessionId: string,
  keep = CALL_SNAPSHOT_RETAINED_ROUNDS,
): ExpiredCallSnapshot[] => {
  const retainedCount = Math.max(0, Math.floor(keep));
  return messages
    .filter(message => (
      message.role === 'user'
      && message.metadata?.source === 'call'
      && String(message.metadata?.callSessionId || '') === sessionId
      && typeof message.metadata?.cameraSnapshotRef === 'string'
      && message.metadata.cameraSnapshotRef.length > 0
    ))
    .sort((a, b) => b.timestamp - a.timestamp || b.id - a.id)
    .slice(retainedCount)
    .map(message => ({
      messageId: message.id,
      ref: message.metadata.cameraSnapshotRef,
    }));
};
