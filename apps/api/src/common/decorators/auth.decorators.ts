import { ExecutionContext, SetMetadata, createParamDecorator } from '@nestjs/common';
import { PermissionCode } from '@barber/shared-types';
import { AppError } from '../errors/app-error';
import { AppRequest, CustomerContext, RequestMeta, TenantContext, UserPrincipal } from '../auth-context';

export const META_PUBLIC = 'auth:public';
export const META_CUSTOMER = 'auth:customer';
export const META_NO_TENANT = 'auth:no-tenant';
export const META_PLATFORM_ADMIN = 'auth:platform-admin';
export const META_PERMISSIONS_ALL = 'auth:permissions-all';
export const META_PERMISSIONS_ANY = 'auth:permissions-any';
export const META_ACTIVE_SUBSCRIPTION = 'auth:active-subscription';

/** No authentication. */
export const Public = () => SetMetadata(META_PUBLIC, true);
/** Requires a customer (salon-local) access token. */
export const CustomerRoute = () => SetMetadata(META_CUSTOMER, true);
/** Requires a business user token but no salon context (e.g. /auth/me). */
export const NoTenant = () => SetMetadata(META_NO_TENANT, true);
/** Requires the platform SUPER_ADMIN role; runs with platform admin DB context. */
export const PlatformAdmin = (...permissions: PermissionCode[]) => SetMetadata(META_PLATFORM_ADMIN, permissions);
/** Requires all listed permissions in the current salon. */
export const RequirePermissions = (...permissions: PermissionCode[]) => SetMetadata(META_PERMISSIONS_ALL, permissions);
/** Requires at least one of the listed permissions. */
export const RequireAnyPermission = (...permissions: PermissionCode[]) => SetMetadata(META_PERMISSIONS_ANY, permissions);
/** Blocks the action when the salon subscription is expired/cancelled (BR-S-5). */
export const RequireActiveSubscription = () => SetMetadata(META_ACTIVE_SUBSCRIPTION, true);

export const Tenant = createParamDecorator((_: unknown, ctx: ExecutionContext): TenantContext => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  if (!req.tenant) throw AppError.forbidden('Salon context missing');
  return req.tenant;
});

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): UserPrincipal => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  if (req.principal?.kind !== 'user') throw AppError.unauthenticated();
  return req.principal;
});

export const CurrentCustomer = createParamDecorator((_: unknown, ctx: ExecutionContext): CustomerContext => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  if (!req.customer) throw AppError.unauthenticated();
  return req.customer;
});

export const ReqMeta = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestMeta => {
  const req = ctx.switchToHttp().getRequest<AppRequest>();
  const ua = req.headers['user-agent'];
  return { ip: req.ip, userAgent: Array.isArray(ua) ? ua[0] : ua, requestId: req.id };
});
