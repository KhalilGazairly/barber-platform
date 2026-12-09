import { useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { API_ORIGIN, tokens } from './api';

/**
 * Live updates for one queue entry. Calls `onChange` whenever the entry or its
 * queue changes. Polling in the screen remains the fallback if the socket
 * can't connect (e.g. expired access token, flaky network).
 */
export function useQueueEntrySocket(entryId: string | undefined, onChange: () => void): boolean {
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!entryId) return;
    let socket: Socket | null = null;
    let cancelled = false;
    (async () => {
      const pair = await tokens.get();
      if (!pair || cancelled) return;
      socket = io(`${API_ORIGIN}/queue`, { transports: ['websocket'], auth: { customer_token: pair.access_token } });
      socket.on('connect', () => {
        socket?.emit('subscribe_entry', { entry_id: entryId }, (r: { ok: boolean }) => setLive(!!r?.ok));
      });
      socket.on('disconnect', () => setLive(false));
      socket.on('queue.entry.updated', onChange);
      socket.on('queue.updated', onChange);
    })();
    return () => { cancelled = true; socket?.disconnect(); setLive(false); };
    // onChange is expected to be stable (e.g. query.refetch)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryId]);
  return live;
}
