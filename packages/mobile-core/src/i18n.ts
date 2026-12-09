import { createContext, createElement, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { I18nManager, Platform } from 'react-native';
import type { Lang } from './format';

export type Dict = Record<string, string>;
export interface I18n { lang: Lang; t: (key: string, vars?: Record<string, string | number>) => string; setLang: (l: Lang) => void; rtl: boolean }

const Ctx = createContext<I18n | null>(null);

export function interpolate(s: string, vars?: Record<string, string | number>) {
  return vars ? s.replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`)) : s;
}

/**
 * Arabic is the default language (RTL); English is secondary. Switching
 * direction needs an app reload on native, which the caller triggers.
 */
export function I18nProvider({ dicts, initial = 'ar', onChange, children }: { dicts: Record<Lang, Dict>; initial?: Lang; onChange?: (l: Lang) => void; children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    const rtl = l === 'ar';
    if (I18nManager.isRTL !== rtl) {
      I18nManager.allowRTL(rtl);
      I18nManager.forceRTL(rtl);
    }
    onChange?.(l);
  }, [onChange]);
  // On the web, rows only mirror when the document itself is right-to-left.
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
      document.documentElement.lang = lang;
    }
  }, [lang]);
  const value = useMemo<I18n>(() => ({
    lang, rtl: lang === 'ar', setLang,
    t: (key, vars) => interpolate(dicts[lang][key] ?? dicts.ar[key] ?? key, vars),
  }), [lang, dicts, setLang]);
  return createElement(Ctx.Provider, { value }, children);
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside I18nProvider');
  return v;
}

/** Strings shared by both apps (status names, common actions, error codes). */
export const commonDict: Record<Lang, Dict> = {
  ar: {
    'common.retry': 'إعادة المحاولة', 'common.cancel': 'إلغاء', 'common.confirm': 'تأكيد', 'common.save': 'حفظ', 'common.next': 'التالي',
    'common.back': 'رجوع', 'common.loading': 'جاري التحميل…', 'common.empty': 'لا توجد بيانات', 'common.signOut': 'تسجيل الخروج',
    'common.error': 'حدث خطأ غير متوقع', 'common.offline': 'لا يوجد اتصال بالإنترنت', 'common.any': 'أي حلاق', 'common.minutes': '{n} دقيقة',
    'status.pending': 'بانتظار التأكيد', 'status.confirmed': 'مؤكد', 'status.checked_in': 'وصل', 'status.in_progress': 'جارٍ', 'status.completed': 'مكتمل',
    'status.cancelled': 'ملغي', 'status.no_show': 'لم يحضر', 'status.waiting': 'في الانتظار', 'status.called': 'تم النداء', 'status.serving': 'قيد الخدمة',
    'status.skipped': 'تم التخطي', 'status.draft': 'مسودة', 'status.issued': 'صادرة', 'status.partially_paid': 'مدفوعة جزئياً', 'status.paid': 'مدفوعة',
    'status.voided': 'ملغاة', 'status.refunded': 'مستردة', 'status.partially_refunded': 'مستردة جزئياً',
    'pay.cash': 'نقدي', 'pay.card': 'بطاقة', 'pay.mobile_wallet': 'محفظة إلكترونية', 'pay.bank_transfer': 'تحويل بنكي',
    'err.SLOT_UNAVAILABLE': 'الموعد لم يعد متاحاً، اختر موعداً آخر', 'err.OUTSIDE_WORKING_HOURS': 'خارج مواعيد العمل',
    'err.BOOKING_NOTICE_VIOLATION': 'لا يمكن الحجز في هذا الوقت', 'err.OTP_INVALID': 'الكود غير صحيح', 'err.OTP_EXPIRED': 'انتهت صلاحية الكود',
    'err.OTP_TOO_MANY_ATTEMPTS': 'محاولات كثيرة، اطلب كوداً جديداً', 'err.OTP_RESEND_TOO_SOON': 'انتظر قليلاً قبل طلب كود جديد',
    'err.RATE_LIMITED': 'طلبات كثيرة، حاول بعد قليل', 'err.DUPLICATE_QUEUE_ENTRY': 'أنت بالفعل في الطابور', 'err.QUEUE_CLOSED': 'الطابور مغلق حالياً',
    'err.NO_ELIGIBLE_BARBER': 'لا يوجد حلاق متاح لهذه الخدمات الآن', 'err.INSUFFICIENT_POINTS': 'نقاطك غير كافية',
    'err.PAYMENT_EXCEEDS_BALANCE': 'المبلغ أكبر من المتبقي', 'err.REFUND_EXCEEDS_BALANCE': 'المبلغ أكبر من القابل للاسترداد',
    'err.INSUFFICIENT_STOCK': 'الكمية غير متوفرة بالمخزون', 'err.SUBSCRIPTION_INACTIVE': 'اشتراك الصالون غير نشط', 'err.INVALID_CREDENTIALS': 'رقم الهاتف أو كلمة المرور غير صحيحة',
    'err.ACCOUNT_LOCKED': 'تم إيقاف الحساب مؤقتاً، حاول لاحقاً', 'err.FORBIDDEN': 'ليس لديك صلاحية', 'err.NETWORK_ERROR': 'تعذر الاتصال بالخادم',
    'err.INVALID_STATUS_TRANSITION': 'لا يمكن تنفيذ هذا الإجراء الآن',
    'err.INVALID_IMAGE': 'الملف ليس صورة صالحة (JPEG أو PNG أو WebP أو HEIC)', 'err.FILE_TOO_LARGE': 'الصورة أكبر من ٥ ميجابايت',
  },
  en: {
    'common.retry': 'Retry', 'common.cancel': 'Cancel', 'common.confirm': 'Confirm', 'common.save': 'Save', 'common.next': 'Next',
    'common.back': 'Back', 'common.loading': 'Loading…', 'common.empty': 'Nothing here yet', 'common.signOut': 'Sign out',
    'common.error': 'Something went wrong', 'common.offline': 'You are offline', 'common.any': 'Any barber', 'common.minutes': '{n} min',
    'status.pending': 'Pending', 'status.confirmed': 'Confirmed', 'status.checked_in': 'Checked in', 'status.in_progress': 'In progress', 'status.completed': 'Completed',
    'status.cancelled': 'Cancelled', 'status.no_show': 'No-show', 'status.waiting': 'Waiting', 'status.called': 'Called', 'status.serving': 'Serving',
    'status.skipped': 'Skipped', 'status.draft': 'Draft', 'status.issued': 'Issued', 'status.partially_paid': 'Partially paid', 'status.paid': 'Paid',
    'status.voided': 'Voided', 'status.refunded': 'Refunded', 'status.partially_refunded': 'Partially refunded',
    'pay.cash': 'Cash', 'pay.card': 'Card', 'pay.mobile_wallet': 'Mobile wallet', 'pay.bank_transfer': 'Bank transfer',
    'err.SLOT_UNAVAILABLE': 'That time is no longer available', 'err.OUTSIDE_WORKING_HOURS': 'Outside working hours',
    'err.BOOKING_NOTICE_VIOLATION': 'This time cannot be booked', 'err.OTP_INVALID': 'Incorrect code', 'err.OTP_EXPIRED': 'The code has expired',
    'err.OTP_TOO_MANY_ATTEMPTS': 'Too many attempts, request a new code', 'err.OTP_RESEND_TOO_SOON': 'Please wait before requesting a new code',
    'err.RATE_LIMITED': 'Too many requests, try again shortly', 'err.DUPLICATE_QUEUE_ENTRY': 'You are already in the queue', 'err.QUEUE_CLOSED': 'The queue is closed right now',
    'err.NO_ELIGIBLE_BARBER': 'No barber is available for these services now', 'err.INSUFFICIENT_POINTS': 'Not enough points',
    'err.PAYMENT_EXCEEDS_BALANCE': 'Amount exceeds the balance due', 'err.REFUND_EXCEEDS_BALANCE': 'Amount exceeds the refundable balance',
    'err.INSUFFICIENT_STOCK': 'Not enough stock', 'err.SUBSCRIPTION_INACTIVE': 'The salon subscription is inactive', 'err.INVALID_CREDENTIALS': 'Wrong phone number or password',
    'err.ACCOUNT_LOCKED': 'Account temporarily locked, try later', 'err.FORBIDDEN': 'You do not have permission', 'err.NETWORK_ERROR': 'Cannot reach the server',
    'err.INVALID_STATUS_TRANSITION': 'This action is not possible right now',
    'err.INVALID_IMAGE': 'That file is not a valid image (JPEG, PNG, WebP or HEIC)', 'err.FILE_TOO_LARGE': 'The image is larger than 5 MB',
  },
};

/** Human message for an API error: translated by code when known, otherwise the server message. */
export function errorMessage(e: unknown, t: I18n['t']): string {
  const err = e as { code?: string; message?: string };
  if (err?.code) {
    const key = `err.${err.code}`;
    const msg = t(key);
    if (msg !== key) return msg;
  }
  return err?.message || t('common.error');
}
