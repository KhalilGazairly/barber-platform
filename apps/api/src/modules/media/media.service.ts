import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../storage/storage.service';
import { ImageKind, ImageService } from './image.service';

/**
 * Salon logos and barber photos. The new picture is stored first under a fresh key,
 * then the row is updated (with an audit entry). The replaced picture is deleted only
 * after that commit, and the new one is deleted if the update fails, so a row never
 * points at a missing file.
 */
@Injectable()
export class MediaService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly images: ImageService,
  ) {}

  async setSalonLogo(ctx: TenantContext, file: Buffer | undefined, meta: RequestMeta) {
    const url = await this.store(file, 'logo', `salons/${ctx.salonId}/logo/${randomUUID()}.webp`);
    const old = await this.commitOrDiscard(url, () => this.db.run(ctx.db, (tx) => this.writeSalonLogo(tx, ctx, url, meta)));
    await this.forget(old);
    return { logo_url: url };
  }

  async removeSalonLogo(ctx: TenantContext, meta: RequestMeta) {
    await this.forget(await this.db.run(ctx.db, (tx) => this.writeSalonLogo(tx, ctx, null, meta)));
    return { logo_url: null };
  }

  async setStaffPhoto(ctx: TenantContext, staffId: string, file: Buffer | undefined, meta: RequestMeta) {
    await this.db.run(ctx.db, (tx) => this.findStaff(tx, ctx, staffId)); // 404 before storing anything
    const url = await this.store(file, 'portrait', `salons/${ctx.salonId}/staff/${staffId}/${randomUUID()}.webp`);
    const old = await this.commitOrDiscard(url, () => this.db.run(ctx.db, (tx) => this.writeStaffPhoto(tx, ctx, staffId, url, meta)));
    await this.forget(old);
    return { photo_url: url };
  }

  async removeStaffPhoto(ctx: TenantContext, staffId: string, meta: RequestMeta) {
    await this.forget(await this.db.run(ctx.db, (tx) => this.writeStaffPhoto(tx, ctx, staffId, null, meta)));
    return { photo_url: null };
  }

  // ---------------------------------------------------------------------------

  private async store(file: Buffer | undefined, kind: ImageKind, key: string): Promise<string> {
    if (!file?.length) throw AppError.badRequest('Attach the image as the multipart field "file"');
    return this.storage.put(key, await this.images.normalise(file, kind), 'image/webp');
  }

  private async commitOrDiscard<T>(newUrl: string, commit: () => Promise<T>): Promise<T> {
    try {
      return await commit();
    } catch (e) {
      await this.forget(newUrl);
      throw e;
    }
  }

  /** Deletes a picture we stored; external URLs set by hand are left alone. */
  private async forget(url: string | null): Promise<void> {
    const key = this.storage.keyFromUrl(url);
    if (key) await this.storage.remove(key);
  }

  /** Returns the URL being replaced. */
  private async writeSalonLogo(tx: Tx, ctx: TenantContext, url: string | null, meta: RequestMeta): Promise<string | null> {
    // row lock: two uploads at once must each see the other's picture as the one they replace
    await tx.$queryRaw`SELECT id FROM salons WHERE id = ${ctx.salonId}::uuid FOR UPDATE`;
    const before = await tx.salons.findUnique({ where: { id: ctx.salonId }, select: { logo_url: true } });
    if (!before) throw AppError.notFound('Salon');
    await tx.salons.update({ where: { id: ctx.salonId }, data: { logo_url: url } });
    await this.audit.log(tx, {
      salonId: ctx.salonId, actorUserId: ctx.userId, action: url ? 'salon.logo_set' : 'salon.logo_removed',
      entityType: 'salon', entityId: ctx.salonId, before, after: { logo_url: url }, meta,
    });
    return before.logo_url;
  }

  private async findStaff(tx: Tx, ctx: TenantContext, staffId: string) {
    const staff = await tx.staff.findFirst({
      where: { id: staffId, salon_id: ctx.salonId, ...(ctx.branchId ? { branch_id: ctx.branchId } : {}) },
      select: { id: true, photo_url: true },
    });
    if (!staff) throw AppError.notFound('Staff member');
    return staff;
  }

  private async writeStaffPhoto(tx: Tx, ctx: TenantContext, staffId: string, url: string | null, meta: RequestMeta): Promise<string | null> {
    await tx.$queryRaw`SELECT id FROM staff WHERE id = ${staffId}::uuid AND salon_id = ${ctx.salonId}::uuid FOR UPDATE`;
    const before = await this.findStaff(tx, ctx, staffId);
    await tx.staff.update({ where: { id: staffId }, data: { photo_url: url } });
    await this.audit.log(tx, {
      salonId: ctx.salonId, actorUserId: ctx.userId, action: url ? 'staff.photo_set' : 'staff.photo_removed',
      entityType: 'staff', entityId: staffId, before: { photo_url: before.photo_url }, after: { photo_url: url }, meta,
    });
    return before.photo_url;
  }
}
