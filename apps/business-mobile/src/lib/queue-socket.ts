import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { API_ORIGIN, tokens } from './api';

/** Live board updates for a branch queue; polling in the screen stays as fallback. */
export function useBranchQueueSocket(salonId: string | undefined, branchId: string | null, onChange: () => void): boolean {
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!salonId || !branchId) return;
    let socket: Socket | null = null;
    let cancelled = false;
    (async () => {
      const pair = await tokens.get();
      if (!pair || cancelled) return;
      socket = io(`${API_ORIGIN}/queue`, { transports: ['websocket'], auth: { token: pair.access_token, salon_id: salonId } });
      socket.on('connect', () => socket?.emit('subscribe_branch', { branch_id: branchId }, (r: { ok: boolean }) => setLive(!!r?.ok)));
      socket.on('disconnect', () => setLive(false));
      socket.on('queue.updated', onChange);
    })();
    return () => { cancelled = true; socket?.disconnect(); setLive(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [salonId, branchId]);
  return live;
}
