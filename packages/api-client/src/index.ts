import type { z } from 'zod';
import type * as V from '@barber/validation';
import { Http, HttpOptions, MemoryTokenStore, TokenPair, TokenStore, UploadFile } from './http';
import type * as T from './types';

export * from './http';
export * from './types';

/** Request bodies are the zod *input* types (defaults optional). */
type In<S extends z.ZodType> = z.input<S>;

export interface BusinessClientOptions extends Omit<HttpOptions, 'refresh' | 'tokens'> { tokens?: TokenStore }

/** Client for the business app and admin dashboard (user sessions). */
export function createBusinessClient(o: BusinessClientOptions) {
  const tokens = o.tokens ?? new MemoryTokenStore();
  const http: Http = new Http({
    ...o, tokens,
    refresh: async (refresh_token) => (await http.post<TokenPair>('/auth/refresh', { refresh_token }, { auth: false, salon: false })),
  });
  type LoginResult = { user: T.PublicUser; tokens: TokenPair; salons: T.Membership[] };
  const id = (x: string) => encodeURIComponent(x);
  return {
    http, tokens,
    auth: {
      sendOtp: (b: In<typeof V.sendOtpSchema>) => http.post<{ sent: boolean; demo_code?: string }>('/auth/send-otp', b, { auth: false, salon: false }),
      verifyOtp: (b: In<typeof V.verifyOtpSchema>) => http.post<{ verification_token: string } | LoginResult>('/auth/verify-otp', b, { auth: false, salon: false }),
      async register(b: In<typeof V.registerSchema>) {
        const r = await http.post<{ user: T.PublicUser; tokens: TokenPair; salon: { id: string; name: string }; branch: { id: string; name: string } }>('/auth/register', b, { auth: false, salon: false });
        await tokens.set(r.tokens);
        return r;
      },
      async login(b: In<typeof V.loginSchema>) {
        const r = await http.post<LoginResult>('/auth/login', b, { auth: false, salon: false });
        await tokens.set(r.tokens);
        return r;
      },
      async logout() {
        await http.post('/auth/logout', {}, { salon: false }).catch(() => undefined);
        await tokens.set(null);
      },
      me: () => http.get<{ user: T.PublicUser; salons: T.Membership[] }>('/auth/me', undefined, { salon: false }),
      resetPassword: (b: In<typeof V.resetPasswordSchema>) => http.post<{ reset: true }>('/auth/reset-password', b, { auth: false, salon: false }),
    },
    salon: {
      current: () => http.get<Record<string, unknown> & {
        id: string; name: string; logo_url: string | null; my_role: T.MemberRole; my_staff_id: string | null; my_branch_id: string | null; my_permissions: string[];
      }>('/salons/current'),
      members: () => http.get<T.Member[]>('/salons/current/members'),
      invite: (b: In<typeof V.inviteMemberSchema>) => http.post<T.Member & { temporary_password?: string }>('/salons/current/members', b),
      updateMember: (mid: string, b: In<typeof V.updateMemberSchema>) => http.patch(`/salons/current/members/${id(mid)}`, b),
      settings: () => http.get<T.SalonSettings>('/salons/current/settings'),
      updateSettings: (b: In<typeof V.updateSalonSettingsSchema>) => http.patch('/salons/current/settings', b),
      setLogo: (file: UploadFile) => http.upload<{ logo_url: string }>('/salons/current/logo', file),
      removeLogo: () => http.del<{ logo_url: null }>('/salons/current/logo'),
      update: (b: In<typeof V.updateSalonSchema>) => http.patch('/salons/current', b),
    },
    branches: {
      list: () => http.get<T.Branch[]>('/branches'),
      get: (bid: string) => http.get<T.BranchDetail>(`/branches/${id(bid)}`),
      update: (bid: string, b: In<typeof V.updateBranchSchema>) => http.patch<T.BranchDetail>(`/branches/${id(bid)}`, b),
    },
    services: {
      list: (q?: { branch_id?: string }) => http.get<T.Service[]>('/services', q),
      all: () => http.get<T.ServiceDetail[]>('/services', { include_inactive: 'true' }),
      create: (b: In<typeof V.createServiceSchema>) => http.post<T.ServiceDetail>('/services', b),
      update: (sid: string, b: In<typeof V.updateServiceSchema>) => http.patch<T.ServiceDetail>(`/services/${id(sid)}`, b),
      categories: () => http.get<T.ServiceCategory[]>('/service-categories'),
      createCategory: (b: In<typeof V.createServiceCategorySchema>) => http.post<T.ServiceCategory>('/service-categories', b),
    },
    staff: {
      list: (q?: { branch_id?: string; status?: string }) => http.get<T.Staff[]>('/staff', q),
      get: (sid: string) => http.get<T.StaffDetail>(`/staff/${id(sid)}`),
      create: (b: In<typeof V.createStaffSchema>) => http.post<T.StaffDetail>('/staff', b),
      update: (sid: string, b: In<typeof V.updateStaffSchema>) => http.patch<T.StaffDetail>(`/staff/${id(sid)}`, b),
      setServices: (sid: string, b: In<typeof V.setStaffServicesSchema>) => http.put(`/staff/${id(sid)}/services`, b),
      setHours: (sid: string, working_hours: T.WorkingPeriod[]) => http.put(`/staff/${id(sid)}/working-hours`, { working_hours }),
      transfer: (sid: string, b: In<typeof V.transferStaffSchema>) => http.post<T.StaffDetail>(`/staff/${id(sid)}/transfer`, b),
      addTimeOff: (sid: string, b: In<typeof V.createTimeOffSchema>) => http.post(`/staff/${id(sid)}/time-off`, b),
      account: (sid: string) => http.get<T.StaffAccount | null>(`/staff/${id(sid)}/account`),
      linkAccount: (sid: string, b: In<typeof V.staffAccountSchema>) => http.post<T.LinkedAccount>(`/staff/${id(sid)}/account`, b),
      unlinkAccount: (sid: string) => http.del<{ unlinked: true; membership_deactivated: boolean }>(`/staff/${id(sid)}/account`),
      setPhoto: (sid: string, file: UploadFile) => http.upload<{ photo_url: string }>(`/staff/${id(sid)}/photo`, file),
      removePhoto: (sid: string) => http.del<{ photo_url: null }>(`/staff/${id(sid)}/photo`),
    },
    customers: {
      list: (q: { search?: string; page?: number; page_size?: number }) => http.page<T.Customer>('/customers', q),
      get: (cid: string) => http.get<T.Customer & { stats: T.CustomerStats }>(`/customers/${id(cid)}`),
      create: (b: In<typeof V.createCustomerSchema>) => http.post<T.Customer>('/customers', b),
      loyalty: (cid: string) => http.get<T.LoyaltySummary>(`/customers/${id(cid)}/loyalty`),
    },
    appointments: {
      list: (q: { from?: string; to?: string; branch_id?: string; staff_id?: string; status?: string; page?: number; page_size?: number }) => http.page<T.Appointment>('/appointments', q),
      availability: (q: { branch_id: string; date: string; service_ids: string[]; staff_id?: string }) => http.get<{ slots: T.Slot[] }>('/appointments/availability', q),
      create: (b: In<typeof V.createAppointmentSchema>) => http.post<T.Appointment>('/appointments', b),
      action: (aid: string, action: 'confirm' | 'check-in' | 'start' | 'complete' | 'cancel' | 'no-show', reason?: string) =>
        http.post<T.Appointment>(`/appointments/${id(aid)}/${action}`, reason ? { reason } : {}),
      checkout: (aid: string) => http.post<T.Invoice>(`/appointments/${id(aid)}/checkout`),
    },
    queue: {
      current: (branch_id: string) => http.get<T.Queue>('/queues/current', { branch_id }),
      join: (b: In<typeof V.joinQueueSchema>) => http.post<T.QueueEntry>('/queues/entries', b),
      update: (qid: string, b: In<typeof V.updateQueueSchema>) => http.patch(`/queues/${id(qid)}`, b),
      assign: (eid: string, staff_id: string) => http.post<T.QueueEntry>(`/queues/entries/${id(eid)}/assign`, { staff_id }),
      action: (eid: string, action: 'call' | 'start' | 'complete' | 'skip' | 'cancel') => http.post<T.QueueEntry>(`/queues/entries/${id(eid)}/${action}`),
    },
    pos: {
      list: (q: In<typeof V.invoiceListQuery>) => http.page<T.Invoice>('/invoices', q as never),
      get: (iid: string) => http.get<T.Invoice>(`/invoices/${id(iid)}`),
      create: (b: In<typeof V.createInvoiceSchema>) => http.post<T.Invoice>('/invoices', b),
      addItems: (iid: string, b: In<typeof V.addInvoiceItemsSchema>) => http.post<T.Invoice>(`/invoices/${id(iid)}/items`, b),
      removeItem: (iid: string, itemId: string) => http.del<T.Invoice>(`/invoices/${id(iid)}/items/${id(itemId)}`),
      applyReward: (iid: string, code: string) => http.post<T.Invoice>(`/invoices/${id(iid)}/apply-reward`, { code }),
      issue: (iid: string) => http.post<T.Invoice>(`/invoices/${id(iid)}/issue`),
      pay: (iid: string, b: In<typeof V.paymentSchema>) => http.post<{ payment: T.Payment; invoice: T.Invoice; replayed: boolean }>(`/invoices/${id(iid)}/payments`, b),
      refund: (iid: string, b: In<typeof V.refundSchema>) => http.post<{ refund: T.Refund; invoice: T.Invoice }>(`/invoices/${id(iid)}/refunds`, b),
      void: (iid: string, reason: string) => http.post<T.Invoice>(`/invoices/${id(iid)}/void`, { reason }),
    },
    commissions: {
      rules: (q: { staff_id?: string; active?: 'true' | 'false' } = {}) => http.get<T.CommissionRule[]>('/commission-rules', q),
      createRule: (b: In<typeof V.createCommissionRuleSchema>) => http.post<T.CommissionRule>('/commission-rules', b),
      endRule: (rid: string, b: In<typeof V.endCommissionRuleSchema>) => http.patch<T.CommissionRule>(`/commission-rules/${id(rid)}`, b),
      summary: (q: { from: string; to: string }) => http.get<T.CommissionSummary>('/commissions/summary', q),
      staff: (sid: string, q: { from: string; to: string }) => http.get<T.StaffCommissions>(`/staff/${id(sid)}/commissions`, q),
      payouts: (q: { staff_id?: string } = {}) => http.get<T.CommissionPayout[]>('/commission-payouts', q),
      pay: (b: In<typeof V.createPayoutSchema>) => http.post<T.CommissionPayout>('/commission-payouts', b),
      voidPayout: (pid: string, reason: string) => http.post<T.CommissionPayout>(`/commission-payouts/${id(pid)}/void`, { reason }),
    },
    loyalty: {
      program: () => http.get<T.LoyaltyProgram | null>('/loyalty/program'),
      setProgram: (b: In<typeof V.loyaltyProgramSchema>) => http.put<T.LoyaltyProgram>('/loyalty/program', b),
      rewards: () => http.get<T.RewardDetail[]>('/loyalty/rewards', { include_inactive: 'true' }),
      createReward: (b: In<typeof V.createRewardSchema>) => http.post<T.RewardDetail>('/loyalty/rewards', b),
      setRewardActive: (rid: string, is_active: boolean) => http.patch<T.RewardDetail>(`/loyalty/rewards/${id(rid)}`, { is_active }),
    },
    memberships: {
      plans: () => http.get<T.MembershipPlan[]>('/memberships/plans', { include_inactive: 'true' }),
      createPlan: (b: In<typeof V.createMembershipPlanSchema>) => http.post<T.MembershipPlan>('/memberships/plans', b),
      setPlanActive: (pid: string, is_active: boolean) => http.patch<T.MembershipPlan>(`/memberships/plans/${id(pid)}`, { is_active }),
    },
    reports: {
      dashboard: (q: { branch_id?: string; date?: string } = {}) => http.get<T.Dashboard>('/reports/dashboard', q),
      sales: (q: { from: string; to: string; branch_id?: string }) => http.get<T.SalesReport>('/reports/sales', q),
      staff: (q: { from: string; to: string; branch_id?: string }) => http.get<T.StaffPerformance>('/reports/staff-performance', q),
      services: (q: { from: string; to: string; branch_id?: string }) => http.get<T.ServicesReport>('/reports/services', q),
      customers: (q: { from: string; to: string; branch_id?: string }) => http.get<T.CustomersReport>('/reports/customers', q),
    },
    cash: {
      day: (q: { branch_id?: string; date?: string } = {}) => http.get<T.CashDay>('/cash-closings/preview', q),
      list: (q: { branch_id?: string; from?: string; to?: string } = {}) => http.get<T.CashClosing[]>('/cash-closings', q),
      close: (b: In<typeof V.cashCloseSchema>) => http.post<T.CashClosing>('/cash-closings', b),
      void: (cid: string, reason: string) => http.post<T.CashClosing>(`/cash-closings/${id(cid)}/void`, { reason }),
    },
    expenses: {
      list: (q: In<typeof V.expenseListQuery>) => http.page<T.Expense>('/expenses', q as never),
      create: (b: In<typeof V.createExpenseSchema>) => http.post<T.Expense>('/expenses', b),
      void: (eid: string, reason: string) => http.post<T.Expense>(`/expenses/${id(eid)}/void`, { reason }),
    },
    platform: {
      overview: () => http.get<T.PlatformOverview>('/platform/admin/overview', undefined, { salon: false }),
      salons: (q: { search?: string; status?: string; page?: number; page_size?: number } = {}) => http.page<T.SalonAdminRow>('/platform/admin/salons', q, { salon: false }),
      setSalonStatus: (sid: string, b: In<typeof V.updateSalonStatusSchema>) => http.patch(`/platform/admin/salons/${id(sid)}/status`, b, { salon: false }),
      plans: () => http.get<T.SubscriptionPlan[]>('/platform/admin/plans', undefined, { salon: false }),
      upsertPlan: (b: In<typeof V.upsertPlanSchema>) => http.post<T.SubscriptionPlan>('/platform/admin/plans', b, { salon: false }),
      subscriptions: (q: { status?: string; page?: number; page_size?: number } = {}) => http.page<T.AdminSubscription & { salons: { id: string; name: string; status: string } }>('/platform/admin/subscriptions', q, { salon: false }),
      payments: (q: { page?: number; page_size?: number; from?: string; to?: string } = {}) => http.page<T.PlatformPayment>('/platform/admin/payments', q, { salon: false }),
      recordPayment: (b: In<typeof V.recordPlatformPaymentSchema>) => http.post<{ payment: T.PlatformPayment; subscription: T.AdminSubscription }>('/platform/admin/payments', b, { salon: false }),
      users: () => http.get<T.PlatformUser[]>('/platform/admin/users', undefined, { salon: false }),
      auditLogs: (q: { page?: number; page_size?: number } = {}) => http.page<T.PlatformAuditLog>('/platform/admin/audit-logs', q, { salon: false }),
    },
  };
}
export type BusinessClient = ReturnType<typeof createBusinessClient>;

export interface CustomerClientOptions extends Omit<HttpOptions, 'refresh' | 'tokens' | 'salonId'> { tokens?: TokenStore; salonId: () => string | null | undefined }

/** Client for the customer app. Customer accounts are local to one salon (decision #1). */
export function createCustomerClient(o: CustomerClientOptions) {
  const tokens = o.tokens ?? new MemoryTokenStore();
  const salon = () => { const s = o.salonId(); if (!s) throw new Error('No salon selected'); return s; };
  const http: Http = new Http({
    ...o, tokens,
    refresh: async (refresh_token) => http.post<TokenPair>('/customer/auth/refresh', { salon_id: salon(), refresh_token }, { auth: false, salon: false }),
  });
  const id = (x: string) => encodeURIComponent(x);
  type VerifyResult = { customer: T.Customer; tokens: TokenPair; is_new: boolean };
  return {
    http, tokens,
    discovery: {
      salons: (q: { search?: string; page?: number } = {}) => http.get<T.PublicSalon[]>('/public/salons', q, { auth: false, salon: false }),
      salon: (sid: string) => http.get<T.SalonProfile>(`/public/salons/${id(sid)}`, undefined, { auth: false, salon: false }),
      services: (sid: string, branch_id?: string) => http.get<T.PublicService[]>(`/public/salons/${id(sid)}/services`, { branch_id }, { auth: false, salon: false }),
      staff: (sid: string, branch_id?: string) => http.get<T.PublicStaff[]>(`/public/salons/${id(sid)}/staff`, { branch_id }, { auth: false, salon: false }),
      reviews: (sid: string) => http.get<{ average_rating: number | null; count: number; reviews: unknown[] }>(`/public/salons/${id(sid)}/reviews`, undefined, { auth: false, salon: false }),
    },
    auth: {
      sendOtp: (phone: string) => http.post<{ sent: boolean; demo_code?: string }>('/customer/auth/send-otp', { salon_id: salon(), phone }, { auth: false, salon: false }),
      async verifyOtp(phone: string, code: string, full_name?: string) {
        const r = await http.post<VerifyResult>('/customer/auth/verify-otp', { salon_id: salon(), phone, code, full_name }, { auth: false, salon: false });
        await tokens.set(r.tokens);
        return r;
      },
      async logout() {
        await http.post('/customer/auth/logout', {}, { salon: false }).catch(() => undefined);
        await tokens.set(null);
      },
    },
    me: {
      get: () => http.get<T.Customer & { consents: Record<string, boolean>; preferences: Record<string, unknown> | null }>('/customer/me', undefined, { salon: false }),
      update: (b: In<typeof V.updateCustomerProfileSchema>) => http.patch<T.Customer>('/customer/me', b),
      consents: (b: In<typeof V.setConsentsSchema>) => http.put<Record<string, boolean>>('/customer/me/consents', b),
      registerDevice: (b: In<typeof V.registerDeviceSchema>) => http.post('/customer/devices', b, { salon: false }),
      notifications: () => http.get<{ id: string; title: string; body: string; created_at: string; type: string }[]>('/customer/notifications', undefined, { salon: false }),
    },
    booking: {
      availability: (q: { branch_id: string; date: string; service_ids: string[]; staff_id?: string }) => http.get<{ slots: T.Slot[] }>('/customer/availability', q, { salon: false }),
      list: (scope: 'upcoming' | 'past' = 'upcoming') => http.get<T.Appointment[]>('/customer/appointments', { scope }, { salon: false }),
      get: (aid: string) => http.get<T.Appointment>(`/customer/appointments/${id(aid)}`, undefined, { salon: false }),
      book: (b: In<typeof V.customerBookingSchema>) => http.post<T.Appointment>('/customer/appointments', b, { salon: false }),
      reschedule: (aid: string, b: In<typeof V.rescheduleAppointmentSchema>) => http.patch<T.Appointment>(`/customer/appointments/${id(aid)}`, b),
      cancel: (aid: string, reason?: string) => http.post<T.Appointment>(`/customer/appointments/${id(aid)}/cancel`, reason ? { reason } : {}, { salon: false }),
      review: (aid: string, b: In<typeof V.createReviewSchema>) => http.post(`/customer/appointments/${id(aid)}/review`, b, { salon: false }),
    },
    queue: {
      join: (b: In<typeof V.customerJoinQueueSchema>) => http.post<T.CustomerQueueView>('/customer/queue', b, { salon: false }),
      active: () => http.get<T.CustomerQueueView[]>('/customer/queue', undefined, { salon: false }),
      get: (eid: string) => http.get<T.CustomerQueueView>(`/customer/queue/${id(eid)}`, undefined, { salon: false }),
      cancel: (eid: string) => http.post<T.CustomerQueueView>(`/customer/queue/${id(eid)}/cancel`, {}, { salon: false }),
    },
    loyalty: {
      summary: () => http.get<T.LoyaltySummary>('/customer/loyalty', undefined, { salon: false }),
      rewards: () => http.get<{ program_active: boolean; balance: number; rewards: T.Reward[]; active_codes: { id: string; code: string; expires_at: string; reward_snapshot: T.Reward }[] }>('/customer/loyalty/rewards', undefined, { salon: false }),
      redeem: (reward_id: string, idempotency_key?: string) => http.post<{ id: string; code: string; expires_at: string }>('/customer/loyalty/redeem', { reward_id, idempotency_key }, { salon: false }),
      memberships: () => http.get<T.CustomerMembership[]>('/customer/memberships', undefined, { salon: false }),
    },
  };
}
export type CustomerClient = ReturnType<typeof createCustomerClient>;
