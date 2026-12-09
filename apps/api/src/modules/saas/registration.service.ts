import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { ERROR_CODES } from '@barber/shared-types';
import { RegisterInput } from '@barber/validation';
import { RequestMeta } from '../../common/auth-context';
import { AppError } from '../../common/errors/app-error';
import { randomDigits } from '../../common/utils/crypto';
import { TenantDb, Tx } from '../../database/tenant-db.service';
import { AuditService } from '../audit/audit.service';
import { publicUser } from '../auth/auth.service';
import { OtpService } from '../auth/otp.service';
import { PasswordService } from '../auth/password.service';
import { TokenService } from '../auth/token.service';
import { SubscriptionService } from './subscription.service';

/** Default branch hours created at registration (editable): every day 10:00–22:00. */
export const DEFAULT_BRANCH_HOURS = Array.from({ length: 7 }, (_, d) => ({ day_of_week: d, start_minute: 600, end_minute: 1320 }));

export interface NewSalonInput {
  salon: RegisterInput['salon'];
  branch: RegisterInput['branch'];
}

export function slugify(name: string): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return base.length >= 3 ? base : 'salon';
}

/**
 * Self registration (decision #6). One transaction creates:
 * owner user, salon, first branch (+ default hours), salon settings,
 * OWNER membership, invoice sequence and the trial subscription.
 */
@Injectable()
export class RegistrationService {
  constructor(
    private readonly db: TenantDb,
    private readonly otp: OtpService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly subscriptions: SubscriptionService,
    private readonly audit: AuditService,
  ) {}

  async registerOwner(input: RegisterInput, meta: RequestMeta) {
    const existing = await this.db.global.users.findUnique({ where: { phone_normalized: input.phone }, select: { id: true } });
    if (existing) throw AppError.conflict(ERROR_CODES.CONFLICT, 'This phone number is already registered. Log in to add a salon.');
    await this.otp.consumeVerificationToken(input.phone, 'register', input.phone_verification_token);

    const passwordHash = await this.passwords.hash(input.password);
    const userId = randomUUID();
    const salonId = randomUUID();

    const result = await this.db.run({ salonId, userId }, async (tx) => {
      const user = await tx.users.create({
        data: {
          id: userId, full_name: input.full_name, phone_normalized: input.phone, email: input.email ?? null,
          password_hash: passwordHash, preferred_language: input.preferred_language, phone_verified_at: new Date(),
          last_login_at: new Date(),
        },
      });
      const created = await this.createSalonGraph(tx, salonId, userId, input, meta);
      const { session_id: _s, ...tokens } = await this.tokens.createUserSession(userId, meta, undefined, tx);
      return { user: publicUser(user), tokens, ...created };
    });
    return result;
  }

  /** POST /salons — an authenticated user opens an additional salon. */
  async createAdditionalSalon(userId: string, input: NewSalonInput, meta: RequestMeta) {
    const salonId = randomUUID();
    return this.db.run({ salonId, userId }, (tx) => this.createSalonGraph(tx, salonId, userId, input, meta));
  }

  /** Uniqueness is enforced by the salons.slug UNIQUE constraint (other salons are invisible under RLS). */
  private slugFor(wanted: string | undefined, name: string): string {
    return wanted ?? `${slugify(name)}-${randomDigits(6)}`;
  }

  private async createSalonGraph(tx: Tx, salonId: string, ownerId: string, input: NewSalonInput, meta: RequestMeta) {
    const ownerRole = await tx.roles.findUniqueOrThrow({ where: { code: 'OWNER' } });
    const slug = this.slugFor(input.salon.slug, input.salon.name);
    let salon;
    try {
      salon = await tx.salons.create({
        data: {
          id: salonId, name: input.salon.name, slug, phone_normalized: input.salon.phone ?? null,
          description: input.salon.description ?? null, owner_user_id: ownerId,
        },
      });
    } catch (e) {
      if (/slug/.test(String(e))) throw AppError.conflict(ERROR_CODES.CONFLICT, 'Salon slug is already taken');
      throw e;
    }
    const settings = await tx.salon_settings.create({ data: { salon_id: salonId } });
    const branch = await tx.branches.create({
      data: {
        salon_id: salonId, name: input.branch.name, address_line: input.branch.address_line ?? null,
        city: input.branch.city ?? null, governorate: input.branch.governorate ?? null,
        phone_normalized: input.branch.phone ?? null,
      },
    });
    await tx.branch_working_hours.createMany({
      data: DEFAULT_BRANCH_HOURS.map((h) => ({ ...h, salon_id: salonId, branch_id: branch.id })),
    });
    await tx.user_salon_roles.create({ data: { salon_id: salonId, user_id: ownerId, role_id: ownerRole.id } });
    await tx.invoice_sequences.create({ data: { salon_id: salonId } });
    await tx.loyalty_programs.create({ data: { salon_id: salonId, is_active: false } });
    const subscription = await this.subscriptions.startTrial(tx, salonId);
    await this.audit.log(tx, {
      salonId, actorUserId: ownerId, action: 'salon.registered', entityType: 'salon', entityId: salonId,
      after: { salon: salon.name, branch: branch.name, plan: (subscription.plan_snapshot as { code: string }).code }, meta,
    });
    return { salon, branch, settings, subscription };
  }
}
