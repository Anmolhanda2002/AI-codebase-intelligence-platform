'use client';
import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { io, type Socket } from 'socket.io-client';

let socket: Socket | null = null;
function getSocket() {
  socket ??= io({ path: '/socket.io', withCredentials: true, transports: ['websocket', 'polling'] });
  return socket;
}

export interface IndexProgress { indexId: string; status: string; stage: string; progress: number; message?: string; branch: string }

/**
 * Subscribes to real-time indexing/scan events for a repository and keeps React Query caches fresh.
 * Falls back gracefully (pages also poll) if the socket cannot connect.
 */
export function useRepoEvents(repositoryId?: string | null) {
  const qc = useQueryClient();
  const [progress, setProgress] = React.useState<IndexProgress | null>(null);
  React.useEffect(() => {
    if (!repositoryId) return;
    const s = getSocket();
    const subscribe = () => s.emit('subscribe', repositoryId);
    subscribe();
    s.on('connect', subscribe);
    const onIndex = (p: IndexProgress & { repositoryId: string }) => {
      if (p.repositoryId !== repositoryId) return;
      setProgress(p);
      if (['completed', 'failed', 'cancelled'].includes(p.status)) {
        qc.invalidateQueries({ queryKey: ['repository', repositoryId] });
        qc.invalidateQueries({ queryKey: ['repositories'] });
        qc.invalidateQueries({ queryKey: ['indexes', repositoryId] });
      }
    };
    const onScan = (p: { status: string }) => {
      if (['completed', 'failed'].includes(p.status)) {
        qc.invalidateQueries({ queryKey: ['findings'] });
        qc.invalidateQueries({ queryKey: ['scans'] });
        qc.invalidateQueries({ queryKey: ['dashboard'] });
      }
    };
    s.on('index:progress', onIndex);
    s.on('scan:progress', onScan);
    return () => {
      s.emit('unsubscribe', repositoryId);
      s.off('connect', subscribe);
      s.off('index:progress', onIndex);
      s.off('scan:progress', onScan);
    };
  }, [repositoryId, qc]);
  return progress;
}
