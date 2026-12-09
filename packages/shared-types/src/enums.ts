/** Enumerations mirrored from PostgreSQL enum types (source of truth: migrations). */
const e = <T extends readonly string[]>(...values: T) => values;

export const ROLE_CODES = e('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTIONIST', 'BARBER');
export type RoleCode = (typeof ROLE_CODES)[number];
export const SALON_ROLE_CODES = e('OWNER', 'MANAGER', 'RECEPTIONIST', 'BARBER');
export type SalonRoleCode = (typeof SALON_ROLE_CODES)[number];

export const LANGUAGES = e('ar', 'en');
export type Language = (typeof LANGUAGES)[number];

export const SALON_STATUSES = e('active', 'suspended', 'closed');
export type SalonStatus = (typeof SALON_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = e('trial', 'active', 'past_due', 'cancelled', 'expired');
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
/** Subscription statuses that allow creating new business records. */
export const OPERATIONAL_SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = ['trial', 'active', 'past_due'];

export const PAYMENT_METHODS = e('cash', 'card', 'mobile_wallet', 'bank_transfer');
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const QUEUE_ASSIGNMENT_MODES = e('customer_choice', 'automatic', 'both');
export type QueueAssignmentMode = (typeof QUEUE_ASSIGNMENT_MODES)[number];

export const STAFF_STATUSES = e('active', 'inactive', 'terminated');
export type StaffStatus = (typeof STAFF_STATUSES)[number];

export const TIME_OFF_TYPES = e('vacation', 'sick', 'personal', 'other');
export type TimeOffType = (typeof TIME_OFF_TYPES)[number];

export const CUSTOMER_GENDERS = e('male', 'female', 'unspecified');
export type CustomerGender = (typeof CUSTOMER_GENDERS)[number];

export const CONSENT_TYPES = e('marketing_push', 'marketing_sms', 'marketing_email');
export type ConsentType = (typeof CONSENT_TYPES)[number];

export const APPOINTMENT_STATUSES = e('pending', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show');
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const ACTIVE_APPOINTMENT_STATUSES: readonly AppointmentStatus[] = ['pending', 'confirmed', 'checked_in', 'in_progress'];

export const BOOKING_SOURCES = e('customer_app', 'business_app', 'walk_in', 'queue');
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export const QUEUE_ENTRY_STATUSES = e('waiting', 'called', 'serving', 'completed', 'skipped', 'cancelled', 'no_show');
export type QueueEntryStatus = (typeof QUEUE_ENTRY_STATUSES)[number];
export const ACTIVE_QUEUE_ENTRY_STATUSES: readonly QueueEntryStatus[] = ['waiting', 'called', 'serving'];

export const QUEUE_ASSIGNMENT_TYPES = e('customer_choice', 'automatic', 'manual');
export type QueueAssignmentType = (typeof QUEUE_ASSIGNMENT_TYPES)[number];

export const INVOICE_STATUSES = e('draft', 'issued', 'partially_paid', 'paid', 'voided', 'refunded', 'partially_refunded');
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_ITEM_TYPES = e('service', 'product', 'membership', 'custom');
export type InvoiceItemType = (typeof INVOICE_ITEM_TYPES)[number];

export const COMMISSION_CALC_TYPES = e('percentage', 'fixed');
export type CommissionCalcType = (typeof COMMISSION_CALC_TYPES)[number];
export const COMMISSION_CALC_BASES = e('before_discount', 'after_discount');
export type CommissionCalcBasis = (typeof COMMISSION_CALC_BASES)[number];

export const LOYALTY_EARN_TYPES = e('per_visit', 'per_amount', 'stamps');
export type LoyaltyEarnType = (typeof LOYALTY_EARN_TYPES)[number];

export const REWARD_TYPES = e('free_service', 'discount_amount', 'discount_percent');
export type RewardType = (typeof REWARD_TYPES)[number];

export const MEMBERSHIP_BILLING_TYPES = e('one_time', 'monthly');
export type MembershipBillingType = (typeof MEMBERSHIP_BILLING_TYPES)[number];

export const EXPENSE_CATEGORIES = e('rent', 'salaries', 'utilities', 'supplies', 'marketing', 'maintenance', 'other');
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const DEVICE_PLATFORMS = e('ios', 'android', 'web');
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];
