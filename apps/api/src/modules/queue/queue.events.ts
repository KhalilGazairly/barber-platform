import { Injectable, Logger } from '@nestjs/common';
import type { Server } from 'socket.io';

export const branchRoom = (salonId: string, branchId: string) => `branch:${salonId}:${branchId}`;
export const queueCustomersRoom = (salonId: string, queueId: string) => `queue-customers:${salonId}:${queueId}`;
export const entryRoom = (salonId: string, entryId: string) => `entry:${salonId}:${entryId}`;

/**
 * Realtime fan-out. Events carry identifiers only; clients refetch through the
 * REST API so authorization stays in one place and no customer data leaks
 * between subscribers.
 */
@Injectable()
export class QueueEvents {
  private server: Server | null = null;
  private readonly logger = new Logger('QueueEvents');

  attach(server: Server) {
    this.server = server;
  }

  queueChanged(salonId: string, branchId: string, queueId: string) {
    if (!this.server) return;
    try {
      this.server.to(branchRoom(salonId, branchId)).emit('queue.updated', { branch_id: branchId, queue_id: queueId });
      this.server.to(queueCustomersRoom(salonId, queueId)).emit('queue.updated', { queue_id: queueId });
    } catch (e) {
      this.logger.warn(`emit failed: ${(e as Error).message}`);
    }
  }

  entryChanged(salonId: string, entryId: string) {
    this.server?.to(entryRoom(salonId, entryId)).emit('queue.entry.updated', { entry_id: entryId });
  }
}
