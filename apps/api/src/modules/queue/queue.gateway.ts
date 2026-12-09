import { Logger } from '@nestjs/common';
import {
  ConnectedSocket, MessageBody, OnGatewayConnection, OnGatewayInit, SubscribeMessage, WebSocketGateway,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { CustomerContext, TenantContext } from '../../common/auth-context';
import { PrismaService } from '../../database/prisma.service';
import { TenantDb } from '../../database/tenant-db.service';
import { TenantResolver } from '../auth/tenant-resolver.service';
import { TokenService } from '../auth/token.service';
import { QueueEvents, branchRoom, entryRoom, queueCustomersRoom } from './queue.events';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SocketData { tenant?: TenantContext; customer?: CustomerContext; ready?: Promise<void> }

/** Messages can arrive before the async handshake check finishes; wait for it. */
async function authed(socket: Socket): Promise<SocketData> {
  const d = socket.data as SocketData;
  await d.ready;
  return d;
}

/**
 * Socket.IO namespace /queue.
 * Business users connect with { auth: { token, salon_id } } and subscribe to a branch;
 * customers connect with { auth: { customer_token } } and subscribe to their own entries.
 */
@WebSocketGateway({ namespace: '/queue', cors: { origin: true } })
export class QueueGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger('QueueGateway');

  constructor(
    private readonly events: QueueEvents,
    private readonly tokens: TokenService,
    private readonly tenants: TenantResolver,
    private readonly prisma: PrismaService,
    private readonly db: TenantDb,
  ) {}

  afterInit(server: Server) {
    this.events.attach(server);
  }

  handleConnection(socket: Socket) {
    (socket.data as SocketData).ready = this.authenticate(socket);
  }

  private async authenticate(socket: Socket): Promise<void> {
    const auth = (socket.handshake.auth ?? {}) as Record<string, string | undefined>;
    try {
      if (auth.customer_token) {
        const c = this.tokens.verifyCustomerAccess(auth.customer_token);
        const ok = await this.db.run({ salonId: c.salon, customerId: c.sub }, async (tx) =>
          !!(await tx.customer_sessions.findFirst({ where: { id: c.sid, revoked_at: null }, select: { id: true } })));
        if (!ok) throw new Error('session revoked');
        (socket.data as SocketData).customer = { salonId: c.salon, customerId: c.sub, db: { salonId: c.salon, customerId: c.sub } };
        return;
      }
      if (auth.token) {
        const u = this.tokens.verifyUserAccess(auth.token);
        const session = await this.prisma.user_sessions.findUnique({ where: { id: u.sid }, select: { revoked_at: true, user_id: true } });
        if (!session || session.revoked_at || session.user_id !== u.sub) throw new Error('session revoked');
        (socket.data as SocketData).tenant = await this.tenants.resolve(u.sub, auth.salon_id);
        return;
      }
      throw new Error('missing token');
    } catch (e) {
      this.logger.debug(`rejecting socket: ${(e as Error).message}`);
      socket.emit('error', { code: 'UNAUTHENTICATED' });
      socket.disconnect(true);
    }
  }

  @SubscribeMessage('subscribe_branch')
  async subscribeBranch(@ConnectedSocket() socket: Socket, @MessageBody() body: { branch_id?: string }) {
    const t = (await authed(socket)).tenant;
    if (!t || !body?.branch_id || !UUID_RE.test(body.branch_id)) return { ok: false, error: 'FORBIDDEN' };
    if (!t.has('queue.read') || (t.branchId && t.branchId !== body.branch_id)) return { ok: false, error: 'FORBIDDEN' };
    await socket.join(branchRoom(t.salonId, body.branch_id));
    return { ok: true };
  }

  @SubscribeMessage('subscribe_entry')
  async subscribeEntry(@ConnectedSocket() socket: Socket, @MessageBody() body: { entry_id?: string }) {
    const c = (await authed(socket)).customer;
    if (!c || !body?.entry_id || !UUID_RE.test(body.entry_id)) return { ok: false, error: 'FORBIDDEN' };
    const entry = await this.db.run(c.db, (tx) =>
      tx.queue_entries.findFirst({ where: { id: body.entry_id, customer_id: c.customerId }, select: { id: true, queue_id: true } }));
    if (!entry) return { ok: false, error: 'NOT_FOUND' };
    await socket.join([entryRoom(c.salonId, entry.id), queueCustomersRoom(c.salonId, entry.queue_id)]);
    return { ok: true };
  }
}
