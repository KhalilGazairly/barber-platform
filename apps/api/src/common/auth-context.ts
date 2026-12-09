import { PermissionCode, SalonRoleCode } from '@barber/shared-types';
import { DbContext } from '../database/tenant-db.service';

export interface UserPrincipal {
  kind: 'user';
  userId: string;
  sessionId: string;
  isPlatformAdmin: boolean;
  platformPermissions: Set<string>;
}

export interface CustomerPrincipal {
  kind: 'customer';
  customerId: string;
  salonId: string;
  sessionId: string;
}

export type Principal = UserPrincipal | CustomerPrincipal;

/** Verified salon context of a business user for the current request. */
export interface TenantContext {
  salonId: string;
  userId: string;
  role: SalonRoleCode;
  permissions: Set<string>;
  /** branch restriction of the membership (null = all branches) */
  branchId: string | null;
  /** staff record linked to this user in this salon, if any */
  staffId: string | null;
  db: DbContext;
  has(permission: PermissionCode): boolean;
}

/** Customer (salon-local account) context. */
export interface CustomerContext {
  salonId: string;
  customerId: string;
  db: DbContext;
}

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export interface AppRequest {
  id?: string;
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
  principal?: Principal;
  tenant?: TenantContext;
  customer?: CustomerContext;
}
