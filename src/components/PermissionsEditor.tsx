import { useState } from 'react';
import { ChevronDown, ShieldCheck } from 'lucide-react';
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_DEFINITIONS,
  PERMISSION_GROUPS,
  PERMISSION_PRESETS,
  countEnabledPermissions,
  type PermissionKey,
  type StaffPermissions,
} from '../domain/permissions.ts';

interface PermissionsEditorProps {
  value: StaffPermissions;
  onChange: (next: StaffPermissions) => void;
  defaultOpenGroups?: Array<'members' | 'subscriptions' | 'finance' | 'schedule'>;
}

export function PermissionsEditor({
  value,
  onChange,
  defaultOpenGroups = ['members', 'subscriptions', 'finance', 'schedule'],
}: PermissionsEditorProps) {
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => new Set(defaultOpenGroups));

  const enabledCount = countEnabledPermissions(value);
  const totalCount = ALL_PERMISSION_KEYS.length;

  const toggleGroupOpen = (id: string) => {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const togglePermission = (key: PermissionKey) => {
    const nextVal = !value[key];
    const next: StaffPermissions = { ...value, [key]: nextVal };
    // Smart dependency helpers so the UI never leaves confusing contradictions
    if (key === 'collectPayments' && nextVal) {
      next.viewFinancials = true;
    }
    if (key === 'refundPayments' && nextVal) {
      next.viewFinancials = true;
    }
    if (key === 'viewFinancials' && !nextVal) {
      next.collectPayments = false;
      next.refundPayments = false;
    }
    if (key === 'manageAllSessions' && nextVal) {
      next.viewAllSchedules = true;
      next.manageOwnSessions = true;
    }
    if (key === 'renewSubscriptions' && nextVal) {
      next.viewSubscriptions = true;
    }
    if (key === 'freezeSubscriptions' && nextVal) {
      next.viewSubscriptions = true;
    }
    if (key === 'viewSubscriptions' && !nextVal) {
      next.renewSubscriptions = false;
      next.freezeSubscriptions = false;
    }
    onChange(next);
  };

  const toggleAllInGroup = (groupId: string) => {
    const items = PERMISSION_DEFINITIONS.filter((p) => p.group === groupId);
    const allEnabled = items.every((p) => value[p.key]);
    const next: StaffPermissions = { ...value };
    for (const item of items) {
      next[item.key] = !allEnabled;
    }
    if (groupId === 'finance' && allEnabled) {
      next.collectPayments = false;
      next.refundPayments = false;
    }
    if (groupId === 'subscriptions' && allEnabled) {
      next.renewSubscriptions = false;
      next.freezeSubscriptions = false;
    }
    onChange(next);
  };

  const matchesPreset = (presetPerms: StaffPermissions) =>
    ALL_PERMISSION_KEYS.every((k) => value[k] === presetPerms[k]);

  return (
    <div className="space-y-3">
      {/* Header + Counter */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--text)]">
          <ShieldCheck className="w-4 h-4 text-[#1D5421] dark:text-[var(--brand)] shrink-0" />
          <span>الصلاحيات التفصيلية</span>
        </div>
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-[var(--warm)] border border-[var(--border)] text-[var(--text)]">
          {enabledCount} من {totalCount} مفعّلة
        </span>
      </div>

      {/* Quick Presets */}
      <div className="flex flex-wrap gap-1.5">
        {PERMISSION_PRESETS.map((preset) => {
          const active = matchesPreset(preset.permissions);
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onChange({ ...preset.permissions })}
              title={preset.hint}
              className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                active
                  ? 'bg-[var(--ink)] text-[var(--brand)] border-[var(--ink)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] dark:border-[var(--brand)]'
                  : 'bg-[var(--paper)] text-[var(--text)] border-[var(--border)] hover:bg-[var(--warm)]'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Grouped Toggle Switches */}
      <div className="space-y-2.5">
        {PERMISSION_GROUPS.map((group) => {
          const items = PERMISSION_DEFINITIONS.filter((p) => p.group === group.id);
          const groupEnabled = items.filter((p) => value[p.key]).length;
          const allOn = groupEnabled === items.length;
          const isOpen = openGroups.has(group.id);

          return (
            <div
              key={group.id}
              className="rounded-xl border border-[var(--border)] bg-[var(--canvas)]/60 overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-[var(--warm)] border-b border-[var(--border)]/70">
                <button
                  type="button"
                  onClick={() => toggleGroupOpen(group.id)}
                  className="flex-1 flex items-center gap-2 text-start min-w-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 text-[var(--muted)] shrink-0 transition-transform duration-200 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                  <div className="min-w-0">
                    <span className="text-xs font-bold text-[var(--text)]">{group.title}</span>
                    <span className="ms-2 text-[11px] font-semibold tabular-nums text-[var(--muted)]">
                      ({groupEnabled}/{items.length})
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => toggleAllInGroup(group.id)}
                  className="text-[11px] font-semibold text-[var(--focus)] hover:underline shrink-0"
                >
                  {allOn ? 'إلغاء الكل' : 'تفعيل الكل'}
                </button>
              </div>

              {isOpen && (
                <div className="divide-y divide-[var(--border)]/60">
                  {items.map((item) => {
                    const checked = Boolean(value[item.key]);
                    return (
                      <label
                        key={item.key}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer hover:bg-[var(--row-hover)]/60 transition-colors select-none"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-[var(--text)]">{item.label}</p>
                          <p className="text-[11px] text-[var(--muted)] leading-snug mt-0.5">
                            {item.description}
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          aria-label={item.label}
                          onClick={() => togglePermission(item.key)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                            checked
                              ? 'bg-[#1D5421] border-[#1D5421] dark:bg-[var(--brand)] dark:border-[var(--brand)]'
                              : 'bg-[var(--border)] border-[var(--border)]'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                              checked
                                ? '-translate-x-5.5 dark:bg-[var(--on-brand)]'
                                : '-translate-x-0.5'
                            }`}
                          />
                        </button>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
