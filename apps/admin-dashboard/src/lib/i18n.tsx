import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { apiContext } from './api';

export type Lang = 'ar' | 'en';
type Dict = Record<string, string>;

const ar: Dict = {
  'app.title': 'إدارة المنصة', 'nav.overview': 'نظرة عامة', 'nav.salons': 'الصالونات', 'nav.subscriptions': 'الاشتراكات', 'nav.payments': 'المدفوعات',
  'nav.plans': 'الباقات', 'nav.users': 'مديرو المنصة', 'nav.audit': 'سجل التدقيق', 'nav.signOut': 'تسجيل الخروج',
  'login.eyebrow': 'منصة إدارة الصالونات', 'login.title': 'دخول مدير المنصة', 'login.phone': 'رقم الموبايل', 'login.password': 'كلمة المرور', 'login.submit': 'دخول', 'login.notAdmin': 'هذا الحساب ليس مدير منصة',
  'ov.salons': 'الصالونات', 'ov.subscriptions': 'الاشتراكات', 'ov.branches': 'فروع نشطة', 'ov.staff': 'موظفون نشطون', 'ov.revenue': 'إيراد المنصة (30 يوم)',
  'salons.search': 'بحث بالاسم', 'salons.all': 'كل الحالات', 'col.name': 'الاسم', 'col.owner': 'المالك', 'col.status': 'الحالة', 'col.plan': 'الباقة',
  'col.periodEnd': 'نهاية الفترة', 'col.branches': 'الفروع', 'col.staff': 'الموظفون', 'col.created': 'تاريخ الإنشاء', 'col.actions': 'إجراءات',
  'col.amount': 'المبلغ', 'col.method': 'الطريقة', 'col.reference': 'المرجع', 'col.period': 'الفترة', 'col.paidAt': 'تاريخ الدفع', 'col.salon': 'الصالون',
  'col.action': 'الإجراء', 'col.entity': 'الكيان', 'col.when': 'الوقت', 'col.phone': 'الموبايل', 'col.lastLogin': 'آخر دخول', 'col.price': 'السعر الشهري',
  'col.limits': 'الحدود', 'col.trial': 'التجربة', 'col.active': 'مفعلة',
  'act.suspend': 'إيقاف', 'act.activate': 'تفعيل', 'act.close': 'إغلاق', 'act.recordPayment': 'تسجيل دفعة', 'act.reason': 'السبب', 'act.confirm': 'تأكيد', 'act.cancel': 'إلغاء',
  'act.save': 'حفظ', 'act.newPlan': 'باقة جديدة', 'act.edit': 'تعديل', 'act.prev': 'السابق', 'act.next': 'التالي', 'act.months': 'عدد الشهور', 'act.notes': 'ملاحظات',
  'status.active': 'نشط', 'status.suspended': 'موقوف', 'status.closed': 'مغلق', 'status.trial': 'تجربة', 'status.past_due': 'متأخر', 'status.cancelled': 'ملغي',
  'status.expired': 'منتهي', 'status.succeeded': 'ناجح', 'status.pending_verification': 'بانتظار التحقق',
  'pay.cash': 'نقدي', 'pay.card': 'بطاقة', 'pay.mobile_wallet': 'محفظة', 'pay.bank_transfer': 'تحويل بنكي',
  'plan.code': 'الكود', 'plan.nameAr': 'الاسم بالعربية', 'plan.nameEn': 'الاسم بالإنجليزية', 'plan.price': 'السعر الشهري (ج.م)', 'plan.maxBranches': 'أقصى عدد فروع',
  'plan.maxStaff': 'أقصى عدد موظفين', 'plan.trialDays': 'أيام التجربة', 'plan.active': 'متاحة للاشتراك', 'plan.limits': '{b} فروع · {s} موظف',
  'common.empty': 'لا توجد بيانات', 'common.loading': 'جاري التحميل…', 'common.error': 'حدث خطأ', 'common.retry': 'إعادة المحاولة', 'common.page': 'صفحة {p} من {n}',
  'common.days': '{n} يوم', 'common.saved': 'تم الحفظ',
};
const en: Dict = {
  'app.title': 'Platform admin', 'nav.overview': 'Overview', 'nav.salons': 'Salons', 'nav.subscriptions': 'Subscriptions', 'nav.payments': 'Payments',
  'nav.plans': 'Plans', 'nav.users': 'Platform admins', 'nav.audit': 'Audit log', 'nav.signOut': 'Sign out',
  'login.eyebrow': 'Barber salon platform', 'login.title': 'Platform admin sign in', 'login.phone': 'Mobile number', 'login.password': 'Password', 'login.submit': 'Sign in', 'login.notAdmin': 'This account is not a platform admin',
  'ov.salons': 'Salons', 'ov.subscriptions': 'Subscriptions', 'ov.branches': 'Active branches', 'ov.staff': 'Active staff', 'ov.revenue': 'Platform revenue (30 days)',
  'salons.search': 'Search by name', 'salons.all': 'All statuses', 'col.name': 'Name', 'col.owner': 'Owner', 'col.status': 'Status', 'col.plan': 'Plan',
  'col.periodEnd': 'Period end', 'col.branches': 'Branches', 'col.staff': 'Staff', 'col.created': 'Created', 'col.actions': 'Actions',
  'col.amount': 'Amount', 'col.method': 'Method', 'col.reference': 'Reference', 'col.period': 'Period', 'col.paidAt': 'Paid at', 'col.salon': 'Salon',
  'col.action': 'Action', 'col.entity': 'Entity', 'col.when': 'When', 'col.phone': 'Mobile', 'col.lastLogin': 'Last login', 'col.price': 'Monthly price',
  'col.limits': 'Limits', 'col.trial': 'Trial', 'col.active': 'Active',
  'act.suspend': 'Suspend', 'act.activate': 'Activate', 'act.close': 'Close', 'act.recordPayment': 'Record payment', 'act.reason': 'Reason', 'act.confirm': 'Confirm', 'act.cancel': 'Cancel',
  'act.save': 'Save', 'act.newPlan': 'New plan', 'act.edit': 'Edit', 'act.prev': 'Previous', 'act.next': 'Next', 'act.months': 'Months', 'act.notes': 'Notes',
  'status.active': 'Active', 'status.suspended': 'Suspended', 'status.closed': 'Closed', 'status.trial': 'Trial', 'status.past_due': 'Past due', 'status.cancelled': 'Cancelled',
  'status.expired': 'Expired', 'status.succeeded': 'Succeeded', 'status.pending_verification': 'Pending verification',
  'pay.cash': 'Cash', 'pay.card': 'Card', 'pay.mobile_wallet': 'Wallet', 'pay.bank_transfer': 'Bank transfer',
  'plan.code': 'Code', 'plan.nameAr': 'Arabic name', 'plan.nameEn': 'English name', 'plan.price': 'Monthly price (EGP)', 'plan.maxBranches': 'Max branches',
  'plan.maxStaff': 'Max staff', 'plan.trialDays': 'Trial days', 'plan.active': 'Available for sign-up', 'plan.limits': '{b} branches · {s} staff',
  'common.empty': 'Nothing here yet', 'common.loading': 'Loading…', 'common.error': 'Something went wrong', 'common.retry': 'Retry', 'common.page': 'Page {p} of {n}',
  'common.days': '{n} days', 'common.saved': 'Saved',
};
const dicts: Record<Lang, Dict> = { ar, en };

interface I18n { lang: Lang; setLang: (l: Lang) => void; t: (k: string, v?: Record<string, string | number>) => string }
const Ctx = createContext<I18n | null>(null);
const STORE = 'barber.admin.lang';

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem(STORE) === 'en' ? 'en' : 'ar'));
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem(STORE, lang);
    apiContext.setLang(lang);
  }, [lang]);
  const value = useMemo<I18n>(() => ({
    lang, setLang,
    t: (k, v) => (dicts[lang][k] ?? dicts.ar[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => String(v?.[n] ?? '')),
  }), [lang]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const v = useContext(Ctx);
  if (!v) throw new Error('useI18n outside I18nProvider');
  return v;
}

const loc = (l: Lang) => (l === 'ar' ? 'ar-EG' : 'en-EG');
export const fmt = {
  money: (v: string | number, l: Lang) => new Intl.NumberFormat(loc(l), { style: 'currency', currency: 'EGP', maximumFractionDigits: 2 }).format(Number(v)),
  date: (iso: string, l: Lang) => new Intl.DateTimeFormat(loc(l), { timeZone: 'Africa/Cairo', dateStyle: 'medium' }).format(new Date(iso)),
  dateTime: (iso: string, l: Lang) => new Intl.DateTimeFormat(loc(l), { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)),
  num: (n: number, l: Lang) => new Intl.NumberFormat(loc(l)).format(n),
};
