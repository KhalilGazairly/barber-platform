-- =====================================================================
-- 0012 Reference data: roles, permissions, role matrix, plans, templates
-- =====================================================================
INSERT INTO roles (code, scope, name_ar, name_en) VALUES
  ('SUPER_ADMIN',  'platform', 'مدير المنصة', 'Super Admin'),
  ('OWNER',        'salon',    'المالك',      'Owner'),
  ('MANAGER',      'salon',    'المدير',      'Manager'),
  ('RECEPTIONIST', 'salon',    'موظف استقبال', 'Receptionist'),
  ('BARBER',       'salon',    'حلاق',        'Barber');

INSERT INTO permissions (code, module, description) VALUES
  ('salon.read',              'salon',         'View salon profile'),
  ('salon.update',            'salon',         'Edit salon profile'),
  ('settings.read',           'salon',         'View salon settings'),
  ('settings.update',         'salon',         'Edit salon settings'),
  ('members.manage',          'salon',         'Invite and manage salon members and roles'),
  ('subscription.read',       'salon',         'View subscription'),
  ('subscription.manage',     'salon',         'Change or cancel subscription'),
  ('branches.read',           'branches',      'View branches'),
  ('branches.manage',         'branches',      'Create and edit branches and branch hours'),
  ('staff.read',              'staff',         'View staff'),
  ('staff.manage',            'staff',         'Create, edit and transfer staff'),
  ('staff.schedule.manage',   'staff',         'Edit working hours and time off'),
  ('services.read',           'services',      'View services'),
  ('services.manage',         'services',      'Create and edit services and branch pricing'),
  ('customers.read',          'customers',     'View customers'),
  ('customers.manage',        'customers',     'Create and edit customers'),
  ('customers.notes',         'customers',     'Write customer notes'),
  ('appointments.read',       'appointments',  'View all appointments'),
  ('appointments.read_own',   'appointments',  'View own appointments (barber)'),
  ('appointments.manage',     'appointments',  'Create, reschedule, cancel appointments'),
  ('appointments.serve',      'appointments',  'Check in, start and complete appointments'),
  ('queue.read',              'queue',         'View queue'),
  ('queue.manage',            'queue',         'Add, assign, skip queue entries'),
  ('queue.serve',             'queue',         'Call, start and complete queue entries'),
  ('pos.read',                'pos',           'View invoices and payments'),
  ('pos.manage',              'pos',           'Create invoices and take payments'),
  ('pos.refund',              'pos',           'Issue refunds'),
  ('pos.void',                'pos',           'Void invoices'),
  ('inventory.manage',        'pos',           'Manage products and stock'),
  ('expenses.read',           'pos',           'View expenses'),
  ('expenses.manage',         'pos',           'Record expenses'),
  ('commissions.read',        'commissions',   'View all commissions'),
  ('commissions.read_own',    'commissions',   'View own commissions (barber)'),
  ('commissions.manage',      'commissions',   'Configure commission rules'),
  ('commissions.payout',      'commissions',   'Settle commission payouts'),
  ('loyalty.read',            'loyalty',       'View loyalty program and balances'),
  ('loyalty.manage',          'loyalty',       'Configure loyalty program and rewards'),
  ('loyalty.redeem',          'loyalty',       'Redeem rewards for customers'),
  ('memberships.read',        'memberships',   'View membership plans and customer memberships'),
  ('memberships.manage',      'memberships',   'Configure membership plans and sell memberships'),
  ('memberships.use',         'memberships',   'Record membership usage'),
  ('reports.read',            'reports',       'View dashboards and reports'),
  ('notifications.manage',    'notifications', 'Manage notification templates'),
  ('campaigns.manage',        'notifications', 'Create and send marketing campaigns'),
  ('reviews.read',            'reviews',       'View reviews'),
  ('reviews.reply',           'reviews',       'Reply to and moderate reviews'),
  ('audit.read',              'salon',         'View salon audit log'),
  ('platform.salons.manage',        'platform', 'Manage salons on the platform'),
  ('platform.plans.manage',         'platform', 'Manage subscription plans'),
  ('platform.subscriptions.manage', 'platform', 'Manage salon subscriptions'),
  ('platform.payments.manage',      'platform', 'Record platform payments'),
  ('platform.users.manage',         'platform', 'Manage platform users'),
  ('platform.audit.read',           'platform', 'View platform audit logs');

-- SUPER_ADMIN: platform permissions only
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.module = 'platform'
 WHERE r.code = 'SUPER_ADMIN';

-- OWNER: every salon permission
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.module <> 'platform'
 WHERE r.code = 'OWNER';

-- MANAGER: everything except ownership-level permissions
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.module <> 'platform'
 WHERE r.code = 'MANAGER'
   AND p.code NOT IN ('salon.update', 'subscription.manage', 'members.manage',
                      'commissions.manage', 'audit.read');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN (
  'salon.read', 'settings.read', 'branches.read', 'staff.read', 'services.read',
  'customers.read', 'customers.manage', 'customers.notes',
  'appointments.read', 'appointments.manage', 'appointments.serve',
  'queue.read', 'queue.manage', 'queue.serve',
  'pos.read', 'pos.manage', 'loyalty.read', 'loyalty.redeem',
  'memberships.read', 'memberships.use', 'reviews.read')
 WHERE r.code = 'RECEPTIONIST';

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN (
  'salon.read', 'settings.read', 'branches.read', 'staff.read', 'services.read',
  'customers.read', 'customers.notes', 'appointments.read_own', 'appointments.serve',
  'queue.read', 'queue.serve', 'commissions.read_own', 'loyalty.read', 'memberships.read')
 WHERE r.code = 'BARBER';

INSERT INTO subscription_plans (code, name_ar, name_en, description, price_monthly, max_branches, max_staff, trial_days, is_default_trial, sort_order, features) VALUES
  ('starter',  'الأساسية',  'Starter',  'Single branch, small team', 299.00,  1,  5, 14, true,  1, '{"queue": true, "loyalty": true, "memberships": false, "campaigns": false}'),
  ('pro',      'الاحترافية', 'Pro',      'Growing salons',            599.00,  3, 20, 14, false, 2, '{"queue": true, "loyalty": true, "memberships": true, "campaigns": true}'),
  ('business', 'الأعمال',   'Business', 'Chains and large salons',   1199.00, 15, 100, 14, false, 3, '{"queue": true, "loyalty": true, "memberships": true, "campaigns": true}');

INSERT INTO notification_templates (salon_id, type, channel, language, title_template, body_template) VALUES
  (NULL, 'booking_confirmed',   'push', 'ar', 'تم تأكيد حجزك', 'حجزك في {{salon_name}} يوم {{date}} الساعة {{time}} مع {{staff_name}}'),
  (NULL, 'booking_confirmed',   'push', 'en', 'Booking confirmed', 'Your booking at {{salon_name}} on {{date}} at {{time}} with {{staff_name}}'),
  (NULL, 'booking_cancelled',   'push', 'ar', 'تم إلغاء الحجز', 'تم إلغاء حجزك في {{salon_name}} يوم {{date}} الساعة {{time}}'),
  (NULL, 'booking_cancelled',   'push', 'en', 'Booking cancelled', 'Your booking at {{salon_name}} on {{date}} at {{time}} was cancelled'),
  (NULL, 'booking_rescheduled', 'push', 'ar', 'تم تعديل موعد الحجز', 'موعدك الجديد في {{salon_name}} يوم {{date}} الساعة {{time}}'),
  (NULL, 'booking_rescheduled', 'push', 'en', 'Booking rescheduled', 'Your new time at {{salon_name}} is {{date}} at {{time}}'),
  (NULL, 'booking_reminder',    'push', 'ar', 'تذكير بموعدك', 'موعدك في {{salon_name}} الساعة {{time}}'),
  (NULL, 'booking_reminder',    'push', 'en', 'Appointment reminder', 'Your appointment at {{salon_name}} is at {{time}}'),
  (NULL, 'queue_position',      'push', 'ar', 'تحديث دورك', 'أمامك {{ahead}} عميل، الوقت المتوقع {{wait}} دقيقة'),
  (NULL, 'queue_position',      'push', 'en', 'Queue update', '{{ahead}} ahead of you, about {{wait}} min'),
  (NULL, 'queue_turn_approaching', 'push', 'ar', 'دورك قرب', 'دورك قرب في {{salon_name}}، من فضلك كن جاهزًا'),
  (NULL, 'queue_turn_approaching', 'push', 'en', 'Your turn is near', 'Your turn at {{salon_name}} is coming up, please be ready'),
  (NULL, 'birthday_offer',      'push', 'ar', 'عيد ميلاد سعيد 🎉', 'كل سنة وانت طيب من {{salon_name}}'),
  (NULL, 'birthday_offer',      'push', 'en', 'Happy birthday 🎉', 'Best wishes from {{salon_name}}'),
  (NULL, 'loyalty_points',      'push', 'ar', 'نقاط جديدة', 'حصلت على {{points}} نقطة. رصيدك {{balance}}'),
  (NULL, 'loyalty_points',      'push', 'en', 'Points earned', 'You earned {{points}} points. Balance {{balance}}'),
  (NULL, 'membership_expiring', 'push', 'ar', 'اشتراكك قارب على الانتهاء', 'ينتهي اشتراك {{plan_name}} يوم {{date}}'),
  (NULL, 'membership_expiring', 'push', 'en', 'Membership expiring', 'Your {{plan_name}} membership ends on {{date}}');
