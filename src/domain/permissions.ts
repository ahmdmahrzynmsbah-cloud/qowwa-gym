export interface StaffPermissions {
  // المشتركين
  viewMemberContacts: boolean;
  manageMembers: boolean;
  exportMembers: boolean;
  // الاشتراكات والحضور
  viewSubscriptions: boolean;
  renewSubscriptions: boolean;
  freezeSubscriptions: boolean;
  recordAttendance: boolean;
  voidAttendance: boolean;
  // الماليات والتقارير
  viewFinancials: boolean;
  collectPayments: boolean;
  refundPayments: boolean;
  managePlans: boolean;
  // جدول الحصص والأدوات
  viewAllSchedules: boolean;
  manageOwnSessions: boolean;
  manageAllSessions: boolean;
  viewNotifications: boolean;
  useAiTools: boolean;
}

export type PermissionKey = keyof StaffPermissions;

export interface PermissionMeta {
  key: PermissionKey;
  label: string;
  description: string;
  group: 'members' | 'subscriptions' | 'finance' | 'schedule';
}

export const PERMISSION_GROUPS: Array<{
  id: PermissionMeta['group'];
  title: string;
  description: string;
}> = [
  {
    id: 'members',
    title: 'المشتركين',
    description: 'التحكم في عرض بيانات التواصل، الإضافة، التعديل، والتصدير.',
  },
  {
    id: 'subscriptions',
    title: 'الاشتراكات والحضور',
    description: 'متابعة الاشتراكات، التجديد، التجميد، وتسجيل أو إلغاء الحضور.',
  },
  {
    id: 'finance',
    title: 'الماليات والباقات',
    description: 'الاطلاع على الإيرادات، التحصيل، الاسترداد، وإدارة الباقات.',
  },
  {
    id: 'schedule',
    title: 'جدول الحصص والأدوات',
    description: 'إدارة الحصص اليومية، إشعارات الانتهاء، وأدوات الذكاء.',
  },
];

export const PERMISSION_DEFINITIONS: PermissionMeta[] = [
  // المشتركين
  {
    key: 'viewMemberContacts',
    label: 'عرض أرقام التليفون والإيميل',
    description: 'يقدر يشوف بيانات التواصل مع المشتركين ويبعتلهم واتساب.',
    group: 'members',
  },
  {
    key: 'manageMembers',
    label: 'إضافة وتعديل المشتركين',
    description: 'يضيف مشترك جديد أو يعدّل بياناته وملاحظاته.',
    group: 'members',
  },
  {
    key: 'exportMembers',
    label: 'تصدير بيانات المشتركين',
    description: 'يحمّل ملف Excel أو CSV ببيانات المشتركين.',
    group: 'members',
  },
  // الاشتراكات والحضور
  {
    key: 'viewSubscriptions',
    label: 'عرض الاشتراكات والباقات',
    description: 'يشوف سجل الاشتراكات وحالتها ومواعيد الانتهاء والباقات.',
    group: 'subscriptions',
  },
  {
    key: 'renewSubscriptions',
    label: 'إنشاء وتجديد الاشتراكات',
    description: 'يفعّل اشتراك جديد أو يجدد اشتراك مشترك حالي.',
    group: 'subscriptions',
  },
  {
    key: 'freezeSubscriptions',
    label: 'تجميد وفك تجميد الاشتراك',
    description: 'يجمّد اشتراك مشترك أو يرجّع تشغيله قبل الميعاد.',
    group: 'subscriptions',
  },
  {
    key: 'recordAttendance',
    label: 'تسجيل الحضور والغياب',
    description: 'يسجّل حضور المشتركين اليومي أو يسجّلهم غياب.',
    group: 'subscriptions',
  },
  {
    key: 'voidAttendance',
    label: 'إلغاء تسجيل حضور',
    description: 'يلغي حضور اتسجّل بالغلط مع ذكر السبب.',
    group: 'subscriptions',
  },
  // الماليات والباقات
  {
    key: 'viewFinancials',
    label: 'عرض الفلوس والتقارير المالية',
    description: 'يشوف الإيرادات، المتأخرات، سجل المدفوعات، والتقارير.',
    group: 'finance',
  },
  {
    key: 'collectPayments',
    label: 'تحصيل دفعات وإصدار إيصالات',
    description: 'يسجّل دفعات جديدة للمشتركين ويطبع إيصالات السداد.',
    group: 'finance',
  },
  {
    key: 'refundPayments',
    label: 'عمل استرداد فلوس (Refund)',
    description: 'يسترد مبلغ مدفوع أو جزء منه لمشترك مع ذكر السبب.',
    group: 'finance',
  },
  {
    key: 'managePlans',
    label: 'إضافة وتعديل الباقات والأسعار',
    description: 'ينشئ باقات جديدة أو يعدّل أسعارها ومميزاتها.',
    group: 'finance',
  },
  // جدول الحصص والأدوات
  {
    key: 'viewAllSchedules',
    label: 'عرض جداول كل المدربين',
    description: 'يشوف حصص باقي المدربين في الجيم مش حصصه بس.',
    group: 'schedule',
  },
  {
    key: 'manageOwnSessions',
    label: 'إدارة حصصه اليومية',
    description: 'يضيف ويعدّل حالة حصصه وعدد الحجوزات فيها.',
    group: 'schedule',
  },
  {
    key: 'manageAllSessions',
    label: 'إدارة حصص كل المدربين',
    description: 'يضيف ويعدّل ويحذف حصص أي مدرب في الجيم.',
    group: 'schedule',
  },
  {
    key: 'viewNotifications',
    label: 'استلام إشعارات الاشتراكات',
    description: 'يوصله تنبيه بالاشتراكات اللي هتنتهي خلال الأسبوع الجاي.',
    group: 'schedule',
  },
  {
    key: 'useAiTools',
    label: 'استخدام أدوات الذكاء',
    description: 'يستخدم قسم أدوات الذكاء والتحليلات الذكية.',
    group: 'schedule',
  },
];

export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSION_DEFINITIONS.map((p) => p.key);

export const OWNER_PERMISSIONS: StaffPermissions = {
  viewMemberContacts: true,
  manageMembers: true,
  exportMembers: true,
  viewSubscriptions: true,
  renewSubscriptions: true,
  freezeSubscriptions: true,
  recordAttendance: true,
  voidAttendance: true,
  viewFinancials: true,
  collectPayments: true,
  refundPayments: true,
  managePlans: true,
  viewAllSchedules: true,
  manageOwnSessions: true,
  manageAllSessions: true,
  viewNotifications: true,
  useAiTools: true,
};

export const DEFAULT_TRAINER_PERMISSIONS: StaffPermissions = {
  viewMemberContacts: false,
  manageMembers: false,
  exportMembers: false,
  viewSubscriptions: false,
  renewSubscriptions: false,
  freezeSubscriptions: false,
  recordAttendance: true,
  voidAttendance: false,
  viewFinancials: false,
  collectPayments: false,
  refundPayments: false,
  managePlans: false,
  viewAllSchedules: false,
  manageOwnSessions: true,
  manageAllSessions: false,
  viewNotifications: false,
  useAiTools: false,
};

export const DEFAULT_RECEPTIONIST_PERMISSIONS: StaffPermissions = {
  viewMemberContacts: true,
  manageMembers: true,
  exportMembers: true,
  viewSubscriptions: true,
  renewSubscriptions: true,
  freezeSubscriptions: false,
  recordAttendance: true,
  voidAttendance: true,
  viewFinancials: true,
  collectPayments: true,
  refundPayments: false,
  managePlans: false,
  viewAllSchedules: true,
  manageOwnSessions: false,
  manageAllSessions: false,
  viewNotifications: true,
  useAiTools: true,
};

export const PERMISSION_PRESETS: Array<{
  id: 'trainer_basic' | 'trainer_senior' | 'receptionist' | 'full_ops';
  label: string;
  hint: string;
  permissions: StaffPermissions;
}> = [
  {
    id: 'trainer_basic',
    label: 'مدرب عادي',
    hint: 'حضور + حصصه بس',
    permissions: { ...DEFAULT_TRAINER_PERMISSIONS },
  },
  {
    id: 'trainer_senior',
    label: 'مدرب أول (كابتن)',
    hint: 'تواصل + اشتراكات + كل الجداول + تنبيهات',
    permissions: {
      ...DEFAULT_TRAINER_PERMISSIONS,
      viewMemberContacts: true,
      viewSubscriptions: true,
      viewAllSchedules: true,
      manageOwnSessions: true,
      viewNotifications: true,
    },
  },
  {
    id: 'receptionist',
    label: 'استقبال',
    hint: 'مشتركين + تحصيل + تجديد + حضور',
    permissions: { ...DEFAULT_RECEPTIONIST_PERMISSIONS },
  },
  {
    id: 'full_ops',
    label: 'تشغيل كامل',
    hint: 'كل صلاحيات الشغل اليومي',
    permissions: { ...OWNER_PERMISSIONS },
  },
];

export function getDefaultPermissionsForRole(role: 'owner' | 'trainer' | 'receptionist'): StaffPermissions {
  if (role === 'owner') return { ...OWNER_PERMISSIONS };
  if (role === 'receptionist') return { ...DEFAULT_RECEPTIONIST_PERMISSIONS };
  return { ...DEFAULT_TRAINER_PERMISSIONS };
}

export function resolveStaffPermissions(
  role: 'owner' | 'trainer' | 'receptionist',
  raw: unknown,
): StaffPermissions {
  if (role === 'owner') return { ...OWNER_PERMISSIONS };
  const base = getDefaultPermissionsForRole(role);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  const obj = raw as Record<string, unknown>;
  for (const key of ALL_PERMISSION_KEYS) {
    if (typeof obj[key] === 'boolean') {
      base[key] = obj[key] as boolean;
    }
  }
  return base;
}

export function sanitizePermissionsInput(raw: unknown): Partial<StaffPermissions> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const clean: Partial<StaffPermissions> = {};
  for (const key of ALL_PERMISSION_KEYS) {
    if (typeof obj[key] === 'boolean') {
      clean[key] = obj[key] as boolean;
    }
  }
  return clean;
}

export function countEnabledPermissions(perms: StaffPermissions): number {
  let count = 0;
  for (const key of ALL_PERMISSION_KEYS) {
    if (perms[key]) count++;
  }
  return count;
}

export function summarizePermissionsShort(perms: StaffPermissions): string[] {
  const tags: string[] = [];
  if (perms.viewFinancials) tags.push('ماليات');
  if (perms.collectPayments) tags.push('تحصيل');
  if (perms.manageMembers) tags.push('تعديل مشتركين');
  if (perms.viewMemberContacts) tags.push('أرقام التواصل');
  if (perms.renewSubscriptions) tags.push('تجديد');
  if (perms.freezeSubscriptions) tags.push('تجميد');
  if (perms.recordAttendance) tags.push('حضور');
  if (perms.manageAllSessions) tags.push('إدارة كل الحصص');
  else if (perms.manageOwnSessions) tags.push('حصصه');
  if (perms.viewAllSchedules) tags.push('كل الجداول');
  if (perms.managePlans) tags.push('باقات');
  if (perms.viewNotifications) tags.push('إشعارات');
  if (perms.useAiTools) tags.push('أدوات الذكاء');
  return tags;
}

export type WorkspaceRouteKey =
  | 'dashboard'
  | 'members'
  | 'staff'
  | 'plans'
  | 'subscriptions'
  | 'payments'
  | 'attendance'
  | 'notifications'
  | 'reports'
  | 'ai_studio'
  | 'settings_gym'
  | 'settings_branches'
  | 'settings_staff'
  | 'settings_notifications'
  | 'settings_profile';

export function canAccessRoute(
  role: 'owner' | 'trainer' | 'receptionist',
  perms: StaffPermissions,
  routeKey: WorkspaceRouteKey,
): boolean {
  if (role === 'owner') return true;
  switch (routeKey) {
    case 'dashboard':
    case 'members':
    case 'staff':
    case 'settings_profile':
      return true;
    case 'plans':
      return Boolean(perms.viewSubscriptions || perms.managePlans);
    case 'subscriptions':
      return Boolean(perms.viewSubscriptions || perms.renewSubscriptions || perms.freezeSubscriptions);
    case 'payments':
      return Boolean(perms.viewFinancials || perms.collectPayments);
    case 'attendance':
      return Boolean(perms.recordAttendance || perms.voidAttendance);
    case 'notifications':
    case 'settings_notifications':
      return Boolean(perms.viewNotifications);
    case 'reports':
      return Boolean(perms.viewFinancials);
    case 'ai_studio':
      return Boolean(perms.useAiTools);
    case 'settings_gym':
    case 'settings_branches':
    case 'settings_staff':
      return false;
    default:
      return false;
  }
}

export const ROUTE_ACCESS_LABELS: Record<WorkspaceRouteKey, string> = {
  dashboard: 'الرئيسية',
  members: 'المشتركين',
  staff: 'جدول المدربين',
  plans: 'الباقات',
  subscriptions: 'الاشتراكات',
  payments: 'الفلوس والإيصالات',
  attendance: 'الحضور والغياب',
  notifications: 'الإشعارات',
  reports: 'التقارير والأرقام',
  ai_studio: 'أدوات الذكاء',
  settings_gym: 'بيانات الجيم',
  settings_branches: 'إدارة الفروع',
  settings_staff: 'إدارة الفريق والصلاحيات',
  settings_notifications: 'إعدادات الإشعارات',
  settings_profile: 'حسابي',
};

