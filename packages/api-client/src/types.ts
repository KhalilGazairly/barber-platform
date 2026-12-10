/** Response shapes used by the apps (subset of fields; the API returns snake_case JSON). */
export type Money = string;

export interface PublicUser { id: string; full_name: string; phone: string; email: string | null; preferred_language: 'ar' | 'en'; is_platform_admin?: boolean }
export interface Membership { salon_id: string; salon_name: string; salon_status: string; role: string; branch_id: string | null; permissions: string[] }
export interface Branch { id: string; name: string; address_line: string | null; city: string | null; timezone: string; is_active: boolean }
export interface Service { id: string; name_ar: string; name_en: string | null; default_price: Money; default_duration_minutes: number; price?: Money; duration_minutes?: number; is_active: boolean; category_id: string | null }
export interface Staff { id: string; display_name: string; photo_url: string | null; branch_id: string; status: string; is_bookable: boolean }
export interface Customer { id: string; full_name: string; phone_normalized: string; email: string | null; gender: string; birth_date: string | null; preferred_language: 'ar' | 'en'; status: string }
export interface Slot { starts_at: string; ends_at: string; staff_ids: string[] }
export interface AppointmentItem { id: string; service_id: string; service_name_ar_snapshot: string; service_name_en_snapshot: string | null; price_snapshot: Money; duration_minutes_snapshot: number; starts_at: string; ends_at: string }
export type AppointmentStatus = 'pending' | 'confirmed' | 'checked_in' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';
export interface Appointment {
  id: string; status: AppointmentStatus; starts_at: string; ends_at: string; subtotal: Money; branch_id: string; staff_id: string; customer_id: string;
  customer_note: string | null; items: AppointmentItem[]; staff: Pick<Staff, 'id' | 'display_name' | 'photo_url'>;
  customer?: { id: string; full_name: string; phone_normalized: string }; branch?: { id: string; name: string; timezone: string };
}
export type QueueEntryStatus = 'waiting' | 'called' | 'serving' | 'completed' | 'skipped' | 'cancelled' | 'no_show';
export interface QueueEntry {
  id: string; queue_id: string; branch_id: string; ticket_number: number; status: QueueEntryStatus; assignment_type: 'customer_choice' | 'automatic' | 'manual';
  position: number | null; estimated_wait_minutes: number | null; estimated_start_at: string | null; joined_at: string;
  services_snapshot: { service_id: string; name_ar: string; name_en: string | null; price: Money; duration_minutes: number }[];
  customer?: { id: string; full_name: string; phone_normalized: string }; assigned_staff: { id: string; display_name: string } | null; requested_staff?: { id: string; display_name: string } | null;
}
export interface CustomerQueueView {
  id: string; queue_id: string; branch_id: string; ticket_number: number; status: QueueEntryStatus; position: number | null; people_ahead: number;
  estimated_wait_minutes: number | null; estimated_start_at: string | null; assigned_staff: { id: string; display_name: string } | null;
  services: QueueEntry['services_snapshot'];
}
export interface Queue { id?: string; branch_id: string; status: 'open' | 'paused' | 'closed' | 'not_opened'; assignment_mode?: string; entries: QueueEntry[]; counts: Record<string, number> }
export type InvoiceStatus = 'draft' | 'issued' | 'partially_paid' | 'paid' | 'voided' | 'refunded' | 'partially_refunded';
export type PaymentMethod = 'cash' | 'card' | 'mobile_wallet' | 'bank_transfer';
export interface InvoiceItem { id: string; item_type: string; description_ar: string; description_en: string | null; quantity: string; unit_price: Money; discount_amount: Money; tax_amount: Money; line_total: Money; staff_id: string | null }
export interface Payment { id: string; method: PaymentMethod; amount: Money; reference: string | null; received_at: string }
export interface Refund { id: string; method: PaymentMethod; amount: Money; reason: string; refunded_at: string }
export interface Invoice {
  id: string; invoice_number: string | null; status: InvoiceStatus; branch_id: string; customer_id: string | null; appointment_id: string | null;
  subtotal: Money; discount_total: Money; tax_total: Money; total: Money; amount_paid: Money; amount_refunded: Money; balance_due: Money; refundable: Money;
  items: InvoiceItem[]; payments: Payment[]; refunds: Refund[]; customer: { id: string; full_name: string } | null; created_at: string; issued_at: string | null;
}
export interface LoyaltySummary { balance: number; transactions: { id: string; type: string; points: number; created_at: string; reason: string | null }[] }
export interface Reward { id: string; name_ar: string; name_en: string | null; reward_type: string; points_cost: number; discount_value: Money | null; service_id: string | null }
export interface Dashboard {
  date: string; sales: { invoices: number; total: Money; average_ticket: Money };
  collected: { by_method: Record<string, Money>; total: Money; refunds: Money; net: Money };
  appointments: Record<string, number>; queue: Record<string, number>; new_customers: number;
  top_services: { service_id: string; name: string; count: number; revenue: Money }[];
  upcoming: { id: string; starts_at: string; status: string; staff_name: string; customer_name: string }[];
}
export interface PublicSalon { id: string; name: string; slug: string; logo_url: string | null; description: string | null; city?: string | null; branch_count?: number }
export interface AdminSubscription {
  id: string; salon_id: string; plan_id: string; status: 'trial' | 'active' | 'past_due' | 'cancelled' | 'expired'; current_period_start: string; current_period_end: string;
  trial_ends_at: string | null; cancel_at_period_end: boolean; plan_snapshot: { code: string; name_ar: string; name_en: string; price_monthly: Money } | null; created_at: string;
}
export interface SalonAdminRow {
  id: string; name: string; slug: string; status: 'active' | 'suspended' | 'closed' | string; created_at: string; suspension_reason: string | null;
  owner: { id: string; full_name: string; phone_normalized: string } | null; subscription: AdminSubscription | null; branch_count: number; staff_count: number;
}
export interface PlatformOverview {
  salons: Record<string, number>; subscriptions: Record<string, number>; active_branches: number; active_staff: number; platform_revenue_30d: Money;
}
export interface SubscriptionPlan {
  id: string; code: string; name_ar: string; name_en: string; description: string | null; price_monthly: Money; max_branches: number; max_staff: number;
  trial_days: number; is_active: boolean; features: Record<string, boolean>; sort_order: number;
}
export interface PlatformPayment {
  id: string; salon_id: string; amount: Money; method: PaymentMethod; reference: string | null; notes: string | null; status: string;
  period_start: string; period_end: string; paid_at: string; salons: { name: string };
}
export interface PlatformUser { id: string; full_name: string; phone_normalized: string; email: string | null; status: string; last_login_at: string | null; created_at: string }
export interface PlatformAuditLog { id: string; actor_user_id: string | null; action: string; target_salon_id: string | null; entity_type: string; entity_id: string | null; details: unknown; ip_address: string | null; created_at: string }
export interface PublicService { id: string; name_ar: string; name_en: string | null; description: string | null; price: Money; duration_minutes: number; category: { id: string; name_ar: string; name_en: string | null } | null }
export interface PublicStaff { id: string; display_name: string; title: string | null; bio: string | null; photo_url: string | null; branch_id: string; service_ids: string[] }
export interface PublicBranch { id: string; name: string; address_line: string | null; city: string | null; governorate: string | null; phone_normalized: string | null; timezone: string; working_hours: { day_of_week: number; start_minute: number; end_minute: number }[] }
export interface SalonProfile extends PublicSalon {
  phone_normalized: string | null; branches: PublicBranch[]; allow_online_booking: boolean; queue_assignment_mode: 'customer_choice' | 'automatic' | 'both';
  cancellation_notice_minutes: number; rating: { average: number | null; count: number };
}
export interface CustomerMembership {
  id: string; status: string; starts_at: string; ends_at: string; is_current: boolean;
  plan_snapshot: { plan_id: string; name_ar: string; name_en: string | null; price: Money; duration_days: number };
  entitlements: { service_id: string; quantity: number | null; used: number; remaining: number | null }[];
}
export interface CustomerStats { visit_count: number; no_show_count: number; last_visit_at: string | null; total_spent: Money }

/* ---- salon setup ---- */
export interface WorkingPeriod { day_of_week: number; start_minute: number; end_minute: number }
export interface ServiceCategory { id: string; name_ar: string; name_en: string | null; sort_order: number }
export interface ServiceDetail extends Service {
  description: string | null; buffer_minutes: number | null; is_bookable_online: boolean; sort_order: number; category: ServiceCategory | null;
}
export interface BranchDetail extends Branch { phone_normalized: string | null; governorate: string | null; working_hours: WorkingPeriod[] }
export interface StaffDetail extends Staff {
  phone_normalized: string | null; title: string | null; bio: string | null; hired_on: string | null; user_id: string | null;
  services: { service_id: string; custom_duration_minutes: number | null }[]; working_hours: WorkingPeriod[];
  branch_history: { id: string; branch_id: string; started_at: string; ended_at: string | null; reason: string | null }[];
}
export interface SalonSettings {
  booking_slot_interval_minutes: number; min_booking_notice_minutes: number; max_booking_advance_days: number; default_buffer_minutes: number;
  cancellation_notice_minutes: number; auto_confirm_bookings: boolean; allow_online_booking: boolean; queue_assignment_mode: 'customer_choice' | 'automatic' | 'both';
  queue_turn_approaching_threshold: number; tax_enabled: boolean; tax_rate: Money; prices_include_tax: boolean; receipt_footer: string | null;
}
export interface CommissionRule {
  id: string; staff_id: string | null; service_id: string | null; calculation_type: 'percentage' | 'fixed'; calculation_basis: 'before_discount' | 'after_discount';
  value: Money; effective_from: string; effective_to: string | null; is_active: boolean; created_at: string;
}
export interface LoyaltyProgram {
  id: string; is_active: boolean; earn_type: 'per_visit' | 'per_amount' | 'stamps'; points_per_visit: number; points_per_amount_unit: number; amount_unit: Money;
  stamps_required: number | null; min_invoice_amount: Money; points_expiry_days: number | null;
}
export interface RewardDetail extends Reward { description: string | null; valid_days: number; is_active: boolean }
export interface MembershipPlan {
  id: string; name_ar: string; name_en: string | null; description: string | null; price: Money; billing_type: 'one_time' | 'monthly'; duration_days: number; is_active: boolean;
  membership_plan_items: { service_id: string; quantity: number | null }[];
}

/* ---- team and commission payouts ---- */
export type MemberRole = 'OWNER' | 'MANAGER' | 'RECEPTIONIST' | 'BARBER';
export interface Member { id: string; user_id: string; role: MemberRole; branch_id: string | null; is_active: boolean; full_name: string; phone: string; created_at: string }
export interface StaffAccount { user_id: string; member_id: string | null; role: MemberRole | null; is_active: boolean; phone: string | null; last_login_at: string | null }
export interface LinkedAccount { user_id: string; role: MemberRole; phone: string; temporary_password?: string }
export interface CommissionTotals { earned: Money; reversed: Money; net: Money; paid_out: Money; unpaid: Money }
export interface CommissionSummary {
  period: { from: string; to: string };
  staff: { staff: { id: string; display_name: string; photo_url: string | null; status: string; branch_id: string }; services: number; totals: CommissionTotals }[];
  totals: { net: Money; paid_out: Money; unpaid: Money };
}
export interface CommissionTxn {
  id: string; type: 'earning' | 'reversal'; amount: Money; base_amount: Money; rate_value: Money; calculation_type: 'percentage' | 'fixed';
  earned_at: string; invoice_id: string; invoice_number: string | null; description_ar: string; description_en: string | null; payout_id: string | null;
}
export interface StaffCommissions { staff: { id: string; display_name: string }; period: { from: string; to: string }; totals: CommissionTotals; transactions: CommissionTxn[] }
export interface CommissionPayout {
  id: string; staff_id: string; period_start: string; period_end: string; total_amount: Money; status: 'paid' | 'voided'; method: PaymentMethod;
  reference: string | null; notes: string | null; paid_at: string; voided_at: string | null; void_reason: string | null; created_at: string;
}

export interface SalesDay {
  date: string; invoices: number; gross: Money; discounts: Money; tax: Money; sales: Money; collected: Money; cash: Money; card: Money;
  mobile_wallet: Money; bank_transfer: Money; refunds: Money; expenses: Money; commissions: Money; net_collected: Money; net_profit: Money;
}
export interface SalesReport { from: string; to: string; branch_id: string | null; totals: Omit<SalesDay, 'date'>; days: SalesDay[] }
export interface StaffPerformance {
  from: string; to: string;
  staff: { staff_id: string; display_name: string; services: number; revenue: Money; commission: Money; completed_appointments: number; no_shows: number; walk_ins_served: number; average_rating: number | null }[];
}
export interface ServicesReport { from: string; to: string; services: { service_id: string; name: string; count: number; quantity: number; revenue: Money; discounts: Money }[] }
export interface CustomersReport {
  from: string; to: string; new_customers: number; active_customers: number; returning_customers: number;
  top_customers: { customer_id: string; full_name: string; visits: number; spent: Money }[];
}
export interface CashDay {
  branch_id: string; business_date: string; opening_float: Money; cash_in: Money; cash_refunds: Money; cash_expenses: Money; cash_payouts: Money; expected_cash: Money;
  collected: Record<string, Money>; refunds: Record<string, Money>; sales: { invoices: number; total: Money };
  open_invoices: { count: number; balance_due: Money }; drafts: number; closing: CashClosing | null; changed_since_close: boolean;
}
export interface CashClosing {
  id: string; branch_id: string; business_date: string; opening_float: Money; cash_in: Money; cash_refunds: Money; cash_expenses: Money; cash_payouts: Money;
  expected_cash: Money; counted_cash: Money; difference: Money; float_kept: Money; deposited: Money; notes: string | null;
  closed_at: string; closed_by_name: string | null; voided_at: string | null; void_reason: string | null;
}
export type ExpenseCategory = 'rent' | 'salaries' | 'utilities' | 'supplies' | 'marketing' | 'maintenance' | 'other';
export interface Expense {
  id: string; branch_id: string | null; category: ExpenseCategory; amount: Money; currency: string; expense_date: string;
  payment_method: 'cash' | 'card' | 'mobile_wallet' | 'bank_transfer'; description: string | null; receipt_url: string | null;
  recorded_by_name: string | null; created_at: string; voided_at: string | null; void_reason: string | null;
}
export interface ExpenseSummary { total_amount: Money; by_category: Partial<Record<ExpenseCategory, Money>>; by_method: Record<string, Money> }
