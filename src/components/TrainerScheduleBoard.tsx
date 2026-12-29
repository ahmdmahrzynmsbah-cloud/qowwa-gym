import { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  LayoutGrid,
  List,
  MapPin,
  Minus,
  Plus,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import {
  EmptyState,
  ErrorBanner,
  Modal,
  Toast,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from './UiPrimitives.tsx';
import { authFetch, readApiJson } from '../lib/firebase.ts';
import { addDays, formatArabicDate, getCairoToday } from '../domain/cairo.ts';

export interface ScheduleTrainer {
  id: string;
  role: 'owner' | 'trainer';
  state: 'active' | 'suspended';
  displayName: string;
  email: string;
  branchIds: string[];
  branchNames: string[];
}

export interface ScheduleBranch {
  id: string;
  name: string;
}

export type SessionType = 'personal' | 'group' | 'cardio' | 'strength' | 'assessment' | 'other';
export type SessionStatus = 'scheduled' | 'completed' | 'cancelled';

export interface TrainerSessionItem {
  id: string;
  branchId: string;
  branchName: string;
  trainerStaffId: string;
  trainerName: string;
  trainerRole: 'owner' | 'trainer';
  title: string;
  sessionType: SessionType;
  sessionDate: string;
  startMinute: number;
  endMinute: number;
  capacity: number;
  bookedCount: number;
  room: string | null;
  status: SessionStatus;
  notes: string | null;
}

interface ScheduleResponse {
  date: string;
  canManage: boolean;
  canToggleOwnStatus: boolean;
  trainers: ScheduleTrainer[];
  branches: ScheduleBranch[];
  sessions: TrainerSessionItem[];
  summary: {
    total: number;
    scheduled: number;
    completed: number;
    cancelled: number;
    totalBooked: number;
    totalCapacity: number;
    totalMinutes: number;
  };
}

const START_HOUR = 6; // 06:00
const END_HOUR = 23; // 23:00
const TOTAL_HOURS = END_HOUR - START_HOUR;
const HOUR_HEIGHT = 64; // px per hour
const GRID_START_MIN = START_HOUR * 60;
const GRID_END_MIN = END_HOUR * 60;

const SESSION_TYPE_META: Record<
  SessionType,
  { label: string; defaultCapacity: number; cardClass: string; barClass: string }
> = {
  personal: {
    label: 'تدريب شخصي',
    defaultCapacity: 1,
    cardClass:
      'bg-[#F3F8D8] border-[#C9D87C] text-[#2A3306] dark:bg-[#232A0D] dark:border-[#526018] dark:text-[#EAF6A9]',
    barClass: 'bg-[#7A940E] dark:bg-[#C5EA1E]',
  },
  group: {
    label: 'حصة جماعية',
    defaultCapacity: 12,
    cardClass:
      'bg-[#E7F1F8] border-[#B6D2E6] text-[#123A52] dark:bg-[#132938] dark:border-[#2C5572] dark:text-[#B4DDF6]',
    barClass: 'bg-[#2B709C] dark:bg-[#6CB9EB]',
  },
  cardio: {
    label: 'كارديو وحرق',
    defaultCapacity: 10,
    cardClass:
      'bg-[#FDF0DC] border-[#EED09F] text-[#5E3A05] dark:bg-[#31230E] dark:border-[#6A4A1B] dark:text-[#F8D994]',
    barClass: 'bg-[#B97814] dark:bg-[#F2B84B]',
  },
  strength: {
    label: 'قوة وحديد',
    defaultCapacity: 8,
    cardClass:
      'bg-[#E7F4E6] border-[#B8D9B5] text-[#18471C] dark:bg-[#162C18] dark:border-[#2F5B33] dark:text-[#A8E6AC]',
    barClass: 'bg-[#28732F] dark:bg-[#70C977]',
  },
  assessment: {
    label: 'تقييم لياقة',
    defaultCapacity: 1,
    cardClass:
      'bg-[#F2EEF7] border-[#D0C2E0] text-[#3A2752] dark:bg-[#251D31] dark:border-[#4D3B66] dark:text-[#D5C2ED]',
    barClass: 'bg-[#6B4A91] dark:bg-[#B291D8]',
  },
  other: {
    label: 'حصة أخرى',
    defaultCapacity: 6,
    cardClass:
      'bg-[var(--warm)] border-[var(--border)] text-[var(--text)] dark:bg-[#232320] dark:border-[#3D3D38] dark:text-[var(--text)]',
    barClass: 'bg-[var(--muted)]',
  },
};

const STATUS_LABELS: Record<SessionStatus, string> = {
  scheduled: 'مجدولة',
  completed: 'خلصت',
  cancelled: 'ملغية',
};

const QUICK_TITLES: Array<{ title: string; type: SessionType; duration: number; capacity: number }> = [
  { title: 'تدريب شخصي (PT)', type: 'personal', duration: 60, capacity: 1 },
  { title: 'كارديو وحرق دهون', type: 'cardio', duration: 45, capacity: 12 },
  { title: 'تقوية ورفع أثقال', type: 'strength', duration: 60, capacity: 8 },
  { title: 'كروس فيت جماعي', type: 'group', duration: 60, capacity: 14 },
  { title: 'تقييم لياقة وإن بودي', type: 'assessment', duration: 30, capacity: 1 },
];

function formatMinute(min: number): string {
  const clamped = Math.max(0, Math.min(1440, min));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function parseTimeToMinute(value: string): number {
  const [hStr, mStr] = value.split(':');
  const h = Number(hStr ?? 0);
  const m = Number(mStr ?? 0);
  if (Number.isNaN(h) || Number.isNaN(m)) return 540;
  return Math.max(0, Math.min(1440, h * 60 + m));
}

function formatDurationArabic(totalMinutes: number): string {
  if (totalMinutes <= 0) return '0 د';
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h > 0 && m > 0) return `${h} س ${m} د`;
  if (h > 0) return `${h} س`;
  return `${m} د`;
}

function formatDayHeading(isoDate: string): string {
  try {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1, 12, 0, 0));
    const dayName = new Intl.DateTimeFormat('ar-EG', { weekday: 'long', timeZone: 'Africa/Cairo' }).format(dt);
    return `${dayName}، ${formatArabicDate(isoDate)}`;
  } catch {
    return formatArabicDate(isoDate);
  }
}

function getCairoNowMinute(): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Africa/Cairo',
    }).formatToParts(new Date());
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return h * 60 + m;
  } catch {
    return -1;
  }
}

function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] ?? '')
    .join('');
}

interface TrainerScheduleBoardProps {
  tenantSlug: string;
  onInviteTrainer?: () => void;
  externalCreateTrigger?: number;
  reloadKey?: number;
}

export function TrainerScheduleBoard({
  tenantSlug,
  onInviteTrainer,
  externalCreateTrigger = 0,
  reloadKey = 0,
}: TrainerScheduleBoardProps) {
  const today = useMemo(() => getCairoToday(), []);
  const [selectedDate, setSelectedDate] = useState(today);
  const [branchFilter, setBranchFilter] = useState('');
  const [trainerFilter, setTrainerFilter] = useState('all');
  const [viewMode, setViewMode] = useState<'timeline' | 'list'>('timeline');

  const [data, setData] = useState<ScheduleResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // Live current time indicator tick
  const [nowMinute, setNowMinute] = useState<number>(() => getCairoNowMinute());
  useEffect(() => {
    const id = window.setInterval(() => setNowMinute(getCairoNowMinute()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Drag & Drop state
  const [draggingSessionId, setDraggingSessionId] = useState<string | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<{ trainerId: string; hour: number } | null>(null);

  // Create / Edit modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    trainerStaffId: '',
    branchId: '',
    title: '',
    sessionType: 'personal' as SessionType,
    sessionDate: today,
    startMinute: 10 * 60,
    endMinute: 11 * 60,
    capacity: 1,
    bookedCount: 0,
    room: '',
    notes: '',
    status: 'scheduled' as SessionStatus,
  });

  // Detail / quick-actions modal
  const [activeSession, setActiveSession] = useState<TrainerSessionItem | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadSchedule = async (silent = false) => {
    if (!tenantSlug) return;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ date: selectedDate });
      if (branchFilter) params.set('branchId', branchFilter);
      const res = await authFetch(`/api/app/${tenantSlug}/staff/schedule?${params.toString()}`);
      const json = await readApiJson<ScheduleResponse & { error?: string }>(
        res,
        'معرفناش نحمّل جدول الحصص اليومية.',
      );
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحمّل جدول الحصص اليومية.');
      setData(json);
    } catch (err: any) {
      setError(err?.message ?? 'حصلت مشكلة في تحميل الجدول.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadSchedule();
  }, [tenantSlug, selectedDate, branchFilter, reloadKey]);

  const trainers = data?.trainers ?? [];
  const branches = data?.branches ?? [];
  const allSessions = data?.sessions ?? [];
  const canManage = data?.canManage ?? false;
  const canToggleOwnStatus = data?.canToggleOwnStatus ?? false;

  // Keep trainerFilter valid when branch changes
  useEffect(() => {
    if (trainerFilter !== 'all' && !trainers.some((t) => t.id === trainerFilter)) {
      setTrainerFilter('all');
    }
  }, [trainers, trainerFilter]);

  const visibleTrainers = useMemo(() => {
    if (trainerFilter === 'all') return trainers;
    return trainers.filter((t) => t.id === trainerFilter);
  }, [trainers, trainerFilter]);

  const visibleSessions = useMemo(() => {
    if (trainerFilter === 'all') return allSessions;
    return allSessions.filter((s) => s.trainerStaffId === trainerFilter);
  }, [allSessions, trainerFilter]);

  const trainerSessionCounts = useMemo(() => {
    const map = new Map<string, { count: number; minutes: number }>();
    for (const s of allSessions) {
      if (s.status === 'cancelled') continue;
      const prev = map.get(s.trainerStaffId) ?? { count: 0, minutes: 0 };
      map.set(s.trainerStaffId, {
        count: prev.count + 1,
        minutes: prev.minutes + (s.endMinute - s.startMinute),
      });
    }
    return map;
  }, [allSessions]);

  const openCreateModal = (defaults?: { trainerId?: string; startMinute?: number }) => {
    const firstTrainer = defaults?.trainerId ?? (trainerFilter !== 'all' ? trainerFilter : trainers[0]?.id ?? '');
    const trainerObj = trainers.find((t) => t.id === firstTrainer);
    const defaultBranch =
      branchFilter ||
      trainerObj?.branchIds[0] ||
      branches[0]?.id ||
      '';
    const startMin = defaults?.startMinute ?? 10 * 60;
    const endMin = Math.min(1440, startMin + 60);

    setEditingSessionId(null);
    setFormError(null);
    setForm({
      trainerStaffId: firstTrainer,
      branchId: defaultBranch,
      title: '',
      sessionType: 'personal',
      sessionDate: selectedDate,
      startMinute: startMin,
      endMinute: endMin,
      capacity: 1,
      bookedCount: 0,
      room: '',
      notes: '',
      status: 'scheduled',
    });
    setFormOpen(true);
  };

  // Allow parent page header button ("+ حصة جديدة") to open the modal
  useEffect(() => {
    if (externalCreateTrigger > 0 && canManage) {
      openCreateModal();
    }
  }, [externalCreateTrigger]);

  const openEditModal = (s: TrainerSessionItem) => {
    setActiveSession(null);
    setConfirmDeleteId(null);
    setEditingSessionId(s.id);
    setFormError(null);
    setForm({
      trainerStaffId: s.trainerStaffId,
      branchId: s.branchId,
      title: s.title,
      sessionType: s.sessionType,
      sessionDate: s.sessionDate,
      startMinute: s.startMinute,
      endMinute: s.endMinute,
      capacity: s.capacity,
      bookedCount: s.bookedCount,
      room: s.room ?? '',
      notes: s.notes ?? '',
      status: s.status,
    });
    setFormOpen(true);
  };

  const handleSaveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.trainerStaffId) {
      setFormError('اختار المدرب الأول.');
      return;
    }
    if (!form.branchId) {
      setFormError('اختار الفرع.');
      return;
    }
    if (form.title.trim().length < 2) {
      setFormError('اكتب اسم الحصة.');
      return;
    }
    if (form.endMinute <= form.startMinute) {
      setFormError('وقت نهاية الحصة لازم يكون بعد وقت البداية.');
      return;
    }
    if (form.bookedCount > form.capacity) {
      setFormError('عدد المحجوزين مينفعش يزيد عن السعة.');
      return;
    }

    setBusy(true);
    try {
      const url = editingSessionId
        ? `/api/app/${tenantSlug}/staff/sessions/${editingSessionId}`
        : `/api/app/${tenantSlug}/staff/sessions`;
      const method = editingSessionId ? 'PATCH' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify({
          trainerStaffId: form.trainerStaffId,
          branchId: form.branchId,
          title: form.title.trim(),
          sessionType: form.sessionType,
          sessionDate: form.sessionDate,
          startMinute: form.startMinute,
          endMinute: form.endMinute,
          capacity: Number(form.capacity),
          bookedCount: Number(form.bookedCount),
          room: form.room.trim() || null,
          notes: form.notes.trim() || null,
          status: form.status,
        }),
      });
      const json = await readApiJson<{ error?: string }>(res, 'معرفناش نحفظ الحصة.');
      if (!res.ok) {
        setFormError(json.error ?? 'معرفناش نحفظ الحصة.');
        return;
      }

      setFormOpen(false);
      setEditingSessionId(null);
      if (form.sessionDate !== selectedDate) {
        setSelectedDate(form.sessionDate);
      } else {
        await loadSchedule(true);
      }
      setToast({
        type: 'success',
        message: editingSessionId ? 'تمام، اتعدّلت الحصة.' : 'تمام، اتضافت الحصة للجدول.',
      });
    } catch (err: any) {
      setFormError(err?.message ?? 'حصلت مشكلة أثناء الحفظ.');
    } finally {
      setBusy(false);
    }
  };

  const patchSession = async (
    sessionId: string,
    payload: Partial<{
      trainerStaffId: string;
      startMinute: number;
      endMinute: number;
      status: SessionStatus;
      bookedCount: number;
    }>,
    successMsg?: string,
  ) => {
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/staff/sessions/${sessionId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const json = await readApiJson<{ session?: Partial<TrainerSessionItem>; error?: string }>(
        res,
        'معرفناش نحدّث الحصة.',
      );
      if (!res.ok) {
        setToast({ type: 'error', message: json.error ?? 'معرفناش نحدّث الحصة.' });
        return false;
      }
      if (successMsg) setToast({ type: 'success', message: successMsg });
      await loadSchedule(true);
      if (activeSession && activeSession.id === sessionId && json.session) {
        setActiveSession((prev) => (prev ? { ...prev, ...payload } : null));
      }
      return true;
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
      return false;
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/staff/sessions/${sessionId}`, {
        method: 'DELETE',
      });
      const json = await readApiJson<{ error?: string }>(res, 'معرفناش نحذف الحصة.');
      if (!res.ok) {
        setToast({ type: 'error', message: json.error ?? 'معرفناش نحذف الحصة.' });
        return;
      }
      setConfirmDeleteId(null);
      setActiveSession(null);
      setToast({ type: 'success', message: 'اتحذفت الحصة من الجدول.' });
      await loadSchedule(true);
    } catch (err: any) {
      setToast({ type: 'error', message: err?.message ?? 'حصلت مشكلة.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDropOnSlot = async (targetTrainerId: string, targetHour: number) => {
    setDragOverSlot(null);
    if (!canManage || !draggingSessionId) return;
    const session = allSessions.find((s) => s.id === draggingSessionId);
    setDraggingSessionId(null);
    if (!session) return;

    const duration = session.endMinute - session.startMinute;
    const nextStart = targetHour * 60;
    const nextEnd = Math.min(1440, nextStart + duration);
    if (nextStart === session.startMinute && targetTrainerId === session.trainerStaffId) return;

    const targetTrainer = trainers.find((t) => t.id === targetTrainerId);
    await patchSession(
      session.id,
      {
        trainerStaffId: targetTrainerId,
        startMinute: nextStart,
        endMinute: nextEnd,
      },
      `اتنقلت الحصة لـ ${targetTrainer?.displayName ?? 'المدرب'} الساعة ${formatMinute(nextStart)}.`,
    );
  };

  const hours = useMemo(
    () => Array.from({ length: TOTAL_HOURS }, (_, idx) => START_HOUR + idx),
    [],
  );

  const occupancyPercent =
    data && data.summary.totalCapacity > 0
      ? Math.min(100, Math.round((data.summary.totalBooked / data.summary.totalCapacity) * 100))
      : 0;

  const isViewingToday = selectedDate === today;
  const showNowLine = isViewingToday && nowMinute >= GRID_START_MIN && nowMinute <= GRID_END_MIN;
  const nowLineTopPx = ((nowMinute - GRID_START_MIN) / 60) * HOUR_HEIGHT;

  const durationMinutes = Math.max(0, form.endMinute - form.startMinute);

  return (
    <div className="space-y-5">
      {/* Control Toolbar */}
      <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        {/* Date Navigation */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--warm)] p-0.5">
            <button
              type="button"
              onClick={() => setSelectedDate((d) => addDays(d, -1))}
              title="اليوم اللي قبله"
              aria-label="اليوم اللي قبله"
              className="h-9 w-9 rounded-md inline-flex items-center justify-center hover:bg-[var(--paper)] text-[var(--text)] transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(today)}
              className={`h-9 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                isViewingToday
                  ? 'bg-[var(--paper)] text-[var(--text)] border border-[var(--border)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              اليوم
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate((d) => addDays(d, 1))}
              title="اليوم اللي بعده"
              aria-label="اليوم اللي بعده"
              className="h-9 w-9 rounded-md inline-flex items-center justify-center hover:bg-[var(--paper)] text-[var(--text)] transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2 px-1">
            <CalendarDays className="w-4 h-4 text-[var(--muted)] shrink-0" />
            <span className="text-sm font-bold text-[var(--text)] whitespace-nowrap">
              {formatDayHeading(selectedDate)}
            </span>
          </div>

          <input
            type="date"
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) setSelectedDate(e.target.value);
            }}
            aria-label="اختار تاريخ اليوم"
            className="h-9 px-2.5 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs text-[var(--text)] tabular-nums"
          />
        </div>

        {/* Branch + View Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          {branches.length > 1 && (
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              aria-label="تصفية بالفرع"
              className="h-10 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs font-medium text-[var(--text)]"
            >
              <option value="">كل الفروع</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[var(--warm)] border border-[var(--border)]">
            <button
              type="button"
              onClick={() => setViewMode('timeline')}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'timeline'
                  ? 'bg-[var(--paper)] text-[var(--text)] border border-[var(--border)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>خط زمني</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'list'
                  ? 'bg-[var(--paper)] text-[var(--text)] border border-[var(--border)]'
                  : 'text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>قائمة</span>
            </button>
          </div>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => loadSchedule()} />}

      {/* Compact Daily Summary Row (hairline-divided flat strip, no nested boxes) */}
      <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-[var(--border)]">
        <div className="p-4 flex flex-col justify-between gap-1">
          <span className="text-xs font-medium text-[var(--muted)]">حصص اليوم</span>
          <span className="text-2xl font-bold tabular-nums text-[var(--text)]">{data?.summary.total ?? 0}</span>
        </div>
        <div className="p-4 flex flex-col justify-between gap-1">
          <span className="text-xs font-medium text-[var(--muted)]">مجدولة</span>
          <span className="text-2xl font-bold tabular-nums text-[var(--text)]">{data?.summary.scheduled ?? 0}</span>
        </div>
        <div className="p-4 flex flex-col justify-between gap-1">
          <span className="text-xs font-medium text-[var(--muted)]">خلصت</span>
          <span className="text-2xl font-bold tabular-nums text-[#1D5421] dark:text-[#9BE3A0]">
            {data?.summary.completed ?? 0}
          </span>
        </div>
        <div className="p-4 flex flex-col justify-between gap-1">
          <span className="text-xs font-medium text-[var(--muted)]">ساعات التدريب</span>
          <span className="text-2xl font-bold tabular-nums text-[var(--text)]">
            {formatDurationArabic(data?.summary.totalMinutes ?? 0)}
          </span>
        </div>
        <div className="p-4 flex flex-col justify-between gap-1.5 col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--muted)]">
            <span>الحجز / السعة</span>
            <span className="tabular-nums font-semibold text-[var(--text)]">
              {data?.summary.totalBooked ?? 0} / {data?.summary.totalCapacity ?? 0}
            </span>
          </div>
          <div className="h-2 rounded-full bg-[var(--warm)] overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--brand)] transition-[width] duration-200"
              style={{ width: `${occupancyPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Trainer Filter Bar (only when > 1 trainer) */}
      {trainers.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => setTrainerFilter('all')}
            className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
              trainerFilter === 'all'
                ? 'bg-[var(--ink)] text-[var(--brand)] border-[var(--ink)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] dark:border-[var(--brand)]'
                : 'bg-[var(--paper)] text-[var(--text)] border-[var(--border)] hover:bg-[var(--warm)]'
            }`}
          >
            <span>كل المدربين</span>
            <span className="tabular-nums opacity-80">{allSessions.filter((s) => s.status !== 'cancelled').length}</span>
          </button>
          {trainers.map((t) => {
            const stat = trainerSessionCounts.get(t.id);
            const selected = trainerFilter === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTrainerFilter(t.id)}
                className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                  selected
                    ? 'bg-[var(--ink)] text-[var(--brand)] border-[var(--ink)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] dark:border-[var(--brand)]'
                    : 'bg-[var(--paper)] text-[var(--text)] border-[var(--border)] hover:bg-[var(--warm)]'
                }`}
              >
                <span>{t.displayName}</span>
                <span className="tabular-nums opacity-75">{stat?.count ?? 0}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main Content Area */}
      {loading ? (
        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6 space-y-4">
          <div className="h-10 bg-[var(--warm)] rounded-lg animate-pulse" />
          <div className="grid grid-cols-3 gap-4">
            <div className="h-64 bg-[var(--warm)] rounded-xl animate-pulse" />
            <div className="h-64 bg-[var(--warm)] rounded-xl animate-pulse" />
            <div className="h-64 bg-[var(--warm)] rounded-xl animate-pulse" />
          </div>
        </div>
      ) : trainers.length === 0 ? (
        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6">
          <EmptyState
            title="لسه مفيش مدربين مضافين"
            description="ضيف مدرب عشان تبدأ ترتّب جدول الحصص اليومية بتاعته وتشوف كل المواعيد قدامك."
            actionLabel={canManage && onInviteTrainer ? 'ضيف مدرب' : undefined}
            onAction={canManage ? onInviteTrainer : undefined}
          />
        </div>
      ) : viewMode === 'timeline' ? (
        /* Interactive Visual Timeline Grid */
        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
          {canManage && (
            <div className="px-4 py-2.5 border-b border-[var(--border)] bg-[var(--warm)]/50 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
              <span>اضغط على أي ساعة فاضية لإضافة حصة، أو اسحب أي حصة لتغيير وقتها أو مدربها.</span>
              <div className="flex flex-wrap items-center gap-3">
                {(['personal', 'group', 'cardio', 'strength'] as SessionType[]).map((t) => (
                  <span key={t} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span className={`w-2.5 h-2.5 rounded-sm ${SESSION_TYPE_META[t].barClass}`} />
                    <span>{SESSION_TYPE_META[t].label}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <div
              className="min-w-[680px]"
              style={{
                display: 'grid',
                gridTemplateColumns: `72px repeat(${visibleTrainers.length}, minmax(220px, 1fr))`,
              }}
            >
              {/* Sticky Header Row */}
              <div className="sticky top-0 z-20 bg-[var(--paper)] border-b border-l border-[var(--border)] h-[72px] flex items-center justify-center text-[11px] font-semibold text-[var(--muted)]">
                الساعة
              </div>
              {visibleTrainers.map((t) => {
                const stats = trainerSessionCounts.get(t.id) ?? { count: 0, minutes: 0 };
                return (
                  <div
                    key={t.id}
                    className="sticky top-0 z-20 bg-[var(--paper)] border-b border-l last:border-l-0 border-[var(--border)] h-[72px] px-3.5 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-[var(--warm)] border border-[var(--border)] text-[var(--text)] flex items-center justify-center text-xs font-bold shrink-0">
                        {getInitials(t.displayName)}
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-[var(--text)] truncate">{t.displayName}</p>
                        <p className="text-[11px] text-[var(--muted)] truncate tabular-nums">
                          {t.role === 'owner' ? 'صاحب الجيم' : 'مدرب'} · {stats.count} حصص · {formatDurationArabic(stats.minutes)}
                        </p>
                      </div>
                    </div>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => openCreateModal({ trainerId: t.id })}
                        title={`ضيف حصة لـ ${t.displayName}`}
                        aria-label={`ضيف حصة لـ ${t.displayName}`}
                        className="h-8 w-8 rounded-lg border border-[var(--border)] bg-[var(--warm)] hover:bg-[var(--brand)] hover:text-[var(--on-brand)] hover:border-[var(--brand)] inline-flex items-center justify-center shrink-0 transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}

              {/* Time Axis Column */}
              <div
                className="relative border-l border-[var(--border)] bg-[var(--warm)]/30"
                style={{ height: `${TOTAL_HOURS * HOUR_HEIGHT}px` }}
              >
                {hours.map((h, i) => (
                  <div
                    key={h}
                    className="absolute inset-x-0 flex items-start justify-center border-b border-[var(--border)]/70"
                    style={{ top: `${i * HOUR_HEIGHT}px`, height: `${HOUR_HEIGHT}px` }}
                  >
                    <span className="mt-1.5 text-[11px] font-semibold tabular-nums text-[var(--muted)]">
                      {`${String(h).padStart(2, '0')}:00`}
                    </span>
                  </div>
                ))}
                {showNowLine && (
                  <div
                    className="absolute inset-x-0 z-10 pointer-events-none flex items-center justify-center"
                    style={{ top: `${nowLineTopPx - 9}px` }}
                  >
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums bg-[var(--danger)] text-white">
                      {formatMinute(nowMinute)}
                    </span>
                  </div>
                )}
              </div>

              {/* Trainer Columns */}
              {visibleTrainers.map((t) => {
                const trainerSessions = visibleSessions.filter((s) => s.trainerStaffId === t.id);
                return (
                  <div
                    key={t.id}
                    className="relative border-l last:border-l-0 border-[var(--border)]"
                    style={{ height: `${TOTAL_HOURS * HOUR_HEIGHT}px` }}
                  >
                    {/* Hourly Drop & Click Slots */}
                    {hours.map((h, i) => {
                      const isOver = dragOverSlot?.trainerId === t.id && dragOverSlot?.hour === h;
                      return (
                        <div
                          key={h}
                          onClick={() => {
                            if (canManage) openCreateModal({ trainerId: t.id, startMinute: h * 60 });
                          }}
                          onDragOver={(e) => {
                            if (!canManage || !draggingSessionId) return;
                            e.preventDefault();
                            if (!isOver) setDragOverSlot({ trainerId: t.id, hour: h });
                          }}
                          onDragLeave={() => {
                            if (isOver) setDragOverSlot(null);
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            handleDropOnSlot(t.id, h);
                          }}
                          className={`group absolute inset-x-0 border-b border-[var(--border)]/70 transition-colors ${
                            canManage ? 'cursor-pointer' : ''
                          } ${isOver ? 'bg-[var(--brand)]/25' : canManage ? 'hover:bg-[var(--warm)]/60' : ''}`}
                          style={{ top: `${i * HOUR_HEIGHT}px`, height: `${HOUR_HEIGHT}px` }}
                        >
                          {/* Subtle 30-min guide line */}
                          <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-[var(--border)]/50 pointer-events-none" />
                          {canManage && !draggingSessionId && (
                            <span className="opacity-0 group-hover:opacity-100 transition-opacity absolute top-1.5 start-2 text-[10px] font-semibold text-[var(--muted)] pointer-events-none">
                              + {`${String(h).padStart(2, '0')}:00`}
                            </span>
                          )}
                        </div>
                      );
                    })}

                    {/* Live Current Time Line */}
                    {showNowLine && (
                      <div
                        className="absolute inset-x-0 z-10 border-t-2 border-[var(--danger)] pointer-events-none"
                        style={{ top: `${nowLineTopPx}px` }}
                      />
                    )}

                    {/* Session Blocks */}
                    {trainerSessions.map((s) => {
                      const clippedStart = Math.max(GRID_START_MIN, s.startMinute);
                      const clippedEnd = Math.min(GRID_END_MIN, s.endMinute);
                      if (clippedEnd <= clippedStart) return null;

                      const topPx = ((clippedStart - GRID_START_MIN) / 60) * HOUR_HEIGHT + 2;
                      const heightPx = Math.max(40, ((clippedEnd - clippedStart) / 60) * HOUR_HEIGHT - 4);
                      const meta = SESSION_TYPE_META[s.sessionType] ?? SESSION_TYPE_META.other;
                      const isCancelled = s.status === 'cancelled';
                      const isCompleted = s.status === 'completed';
                      const fillPct = s.capacity > 0 ? Math.min(100, Math.round((s.bookedCount / s.capacity) * 100)) : 0;

                      return (
                        <button
                          key={s.id}
                          type="button"
                          draggable={canManage}
                          onDragStart={(e) => {
                            if (!canManage) return;
                            setDraggingSessionId(s.id);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', s.id);
                          }}
                          onDragEnd={() => {
                            setDraggingSessionId(null);
                            setDragOverSlot(null);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(null);
                            setActiveSession(s);
                          }}
                          style={{ top: `${topPx}px`, height: `${heightPx}px` }}
                          className={`absolute inset-x-1.5 z-10 rounded-xl border px-2.5 py-1.5 text-start flex flex-col justify-between overflow-hidden transition-opacity ${
                            isCancelled
                              ? 'bg-[var(--warm)] border-dashed border-[var(--border)] text-[var(--muted)] opacity-70'
                              : isCompleted
                                ? `${meta.cardClass} opacity-85`
                                : meta.cardClass
                          } ${draggingSessionId === s.id ? 'opacity-40' : 'hover:brightness-95'} ${
                            canManage ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                          }`}
                        >
                          <div className="space-y-0.5 min-w-0 w-full">
                            <div className="flex items-center justify-between gap-1 text-[10px] font-semibold tabular-nums leading-tight">
                              <span className="truncate">
                                {formatMinute(s.startMinute)} - {formatMinute(s.endMinute)}
                              </span>
                              <span className="shrink-0 opacity-85">
                                {STATUS_LABELS[s.status]}
                              </span>
                            </div>
                            <p className={`text-xs font-bold leading-snug truncate ${isCancelled ? 'line-through' : ''}`}>
                              {s.title}
                            </p>
                          </div>

                          {heightPx >= 56 && (
                            <div className="space-y-1 w-full">
                              <div className="flex items-center justify-between gap-1 text-[10px] opacity-80 truncate">
                                <span className="truncate">
                                  {meta.label}
                                  {s.room ? ` · ${s.room}` : ''}
                                </span>
                                <span className="tabular-nums font-semibold shrink-0">
                                  {s.bookedCount}/{s.capacity}
                                </span>
                              </div>
                              {heightPx >= 76 && !isCancelled && (
                                <div className="h-1 rounded-full bg-black/10 dark:bg-white/15 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${meta.barClass}`}
                                    style={{ width: `${fillPct}%` }}
                                  />
                                </div>
                              )}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        /* Agenda / List View */
        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl overflow-hidden">
          {visibleSessions.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="مفيش حصص في اليوم ده"
                description="اضغط على «حصة جديدة» عشان تبدأ تضيف مواعيد التدريب لليوم ده."
                actionLabel={canManage ? 'ضيف حصة جديدة' : undefined}
                onAction={canManage ? () => openCreateModal() : undefined}
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-start">
                <thead className="bg-[var(--warm)] border-b border-[var(--border)] text-xs text-[var(--muted)]">
                  <tr>
                    <th className="py-3 px-4 font-semibold text-start">الوقت</th>
                    <th className="py-3 px-4 font-semibold text-start">الحصة</th>
                    <th className="py-3 px-4 font-semibold text-start">المدرب</th>
                    <th className="py-3 px-4 font-semibold text-start">الحجز</th>
                    <th className="py-3 px-4 font-semibold text-start">الحالة</th>
                    <th className="py-3 px-4 font-semibold text-center w-36">تحكم</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {visibleSessions.map((s) => {
                    const meta = SESSION_TYPE_META[s.sessionType] ?? SESSION_TYPE_META.other;
                    return (
                      <tr key={s.id} className="hover:bg-[var(--row-hover)] transition-colors">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <p className="font-bold text-xs tabular-nums text-[var(--text)]">
                            {formatMinute(s.startMinute)} - {formatMinute(s.endMinute)}
                          </p>
                          <p className="text-[11px] text-[var(--muted)] tabular-nums">
                            {formatDurationArabic(s.endMinute - s.startMinute)}
                          </p>
                        </td>
                        <td className="py-3 px-4 min-w-[180px]">
                          <p className={`font-semibold text-[var(--text)] ${s.status === 'cancelled' ? 'line-through opacity-70' : ''}`}>
                            {s.title}
                          </p>
                          <p className="text-xs text-[var(--muted)]">
                            {meta.label}
                            {s.room ? ` · ${s.room}` : ''}
                            {branches.length > 1 ? ` · ${s.branchName}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs font-medium text-[var(--text)]">
                          {s.trainerName}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canToggleOwnStatus && (
                              <button
                                type="button"
                                disabled={s.bookedCount <= 0}
                                onClick={() => patchSession(s.id, { bookedCount: Math.max(0, s.bookedCount - 1) })}
                                aria-label="تقليل الحجز"
                                className="h-7 w-7 rounded-md border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)] inline-flex items-center justify-center disabled:opacity-40"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                            )}
                            <span className="text-xs font-bold tabular-nums min-w-[42px] text-center">
                              {s.bookedCount}/{s.capacity}
                            </span>
                            {canToggleOwnStatus && (
                              <button
                                type="button"
                                disabled={s.bookedCount >= s.capacity}
                                onClick={() => patchSession(s.id, { bookedCount: Math.min(s.capacity, s.bookedCount + 1) })}
                                aria-label="زيادة الحجز"
                                className="h-7 w-7 rounded-md border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)] inline-flex items-center justify-center disabled:opacity-40"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-xs font-semibold">
                          <span
                            className={
                              s.status === 'completed'
                                ? 'text-[#1D5421] dark:text-[#9BE3A0]'
                                : s.status === 'cancelled'
                                  ? 'text-[var(--danger)]'
                                  : 'text-[var(--text)]'
                            }
                          >
                            {STATUS_LABELS[s.status]}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-center gap-1.5">
                            {canToggleOwnStatus && s.status !== 'completed' && (
                              <button
                                type="button"
                                onClick={() => patchSession(s.id, { status: 'completed' }, 'تم تأكيد انتهاء الحصة.')}
                                title="تحديد كمنتهية"
                                aria-label="تحديد كمنتهية"
                                className="h-8 w-8 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)] inline-flex items-center justify-center text-[#1D5421] dark:text-[#9BE3A0]"
                              >
                                <CheckCircle2 className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setActiveSession(s);
                              }}
                              title="تفاصيل الحصة"
                              aria-label="تفاصيل الحصة"
                              className="h-8 w-8 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)] inline-flex items-center justify-center text-[var(--text)]"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            {canManage && (
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveSession(s);
                                  setConfirmDeleteId(s.id);
                                }}
                                title="حذف الحصة"
                                aria-label="حذف الحصة"
                                className="h-8 w-8 rounded-lg border border-[var(--danger)]/25 bg-[var(--danger)]/5 hover:bg-[var(--danger)]/15 inline-flex items-center justify-center text-[var(--danger)]"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Quick Session Details & Controls Modal */}
      <Modal
        open={Boolean(activeSession)}
        onClose={() => {
          if (!busy) {
            setActiveSession(null);
            setConfirmDeleteId(null);
          }
        }}
        title={activeSession?.title ?? 'تفاصيل الحصة'}
      >
        {activeSession && (
          <div className="space-y-4">
            <div className="text-xs text-[var(--muted)] flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>{SESSION_TYPE_META[activeSession.sessionType]?.label ?? 'حصة'}</span>
              <span>·</span>
              <span>{activeSession.trainerName}</span>
              <span>·</span>
              <span>{activeSession.branchName}</span>
              <span>·</span>
              <span className="font-semibold text-[var(--text)]">{STATUS_LABELS[activeSession.status]}</span>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--warm)] p-4 space-y-2 text-sm">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[var(--muted)] shrink-0" />
                <span className="tabular-nums font-semibold">
                  {formatMinute(activeSession.startMinute)} - {formatMinute(activeSession.endMinute)}
                </span>
                <span className="text-xs text-[var(--muted)] tabular-nums">
                  ({formatDurationArabic(activeSession.endMinute - activeSession.startMinute)})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-[var(--muted)] shrink-0" />
                <span>{formatDayHeading(activeSession.sessionDate)}</span>
              </div>
              {activeSession.room && (
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-[var(--muted)] shrink-0" />
                  <span>{activeSession.room}</span>
                </div>
              )}
              <div className="flex items-center justify-between pt-1">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[var(--muted)] shrink-0" />
                  <span>المحجوزين</span>
                </div>
                <div className="inline-flex items-center gap-2">
                  {canToggleOwnStatus && (
                    <button
                      type="button"
                      disabled={activeSession.bookedCount <= 0}
                      onClick={() =>
                        patchSession(activeSession.id, { bookedCount: Math.max(0, activeSession.bookedCount - 1) })
                      }
                      aria-label="تقليل المحجوزين"
                      className="h-8 w-8 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--row-hover)] inline-flex items-center justify-center disabled:opacity-40"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <span className="font-bold tabular-nums min-w-[48px] text-center">
                    {activeSession.bookedCount} / {activeSession.capacity}
                  </span>
                  {canToggleOwnStatus && (
                    <button
                      type="button"
                      disabled={activeSession.bookedCount >= activeSession.capacity}
                      onClick={() =>
                        patchSession(activeSession.id, {
                          bookedCount: Math.min(activeSession.capacity, activeSession.bookedCount + 1),
                        })
                      }
                      aria-label="زيادة المحجوزين"
                      className="h-8 w-8 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--row-hover)] inline-flex items-center justify-center disabled:opacity-40"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {activeSession.notes && (
                <p className="pt-2 border-t border-[var(--border)] text-xs text-[var(--muted)] leading-relaxed">
                  {activeSession.notes}
                </p>
              )}
            </div>

            {canToggleOwnStatus && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[var(--muted)]">تغيير حالة الحصة</p>
                <div className="grid grid-cols-3 gap-2">
                  {(['scheduled', 'completed', 'cancelled'] as SessionStatus[]).map((st) => {
                    const isCurrent = activeSession.status === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() =>
                          patchSession(activeSession.id, { status: st }, `بقت حالة الحصة: ${STATUS_LABELS[st]}`)
                        }
                        className={`h-10 rounded-lg border text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 ${
                          isCurrent
                            ? 'bg-[var(--ink)] text-[var(--brand)] border-[var(--ink)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] dark:border-[var(--brand)]'
                            : 'bg-[var(--paper)] text-[var(--text)] border-[var(--border)] hover:bg-[var(--warm)]'
                        }`}
                      >
                        {st === 'completed' && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {st === 'cancelled' && <XCircle className="w-3.5 h-3.5" />}
                        <span>{STATUS_LABELS[st]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {confirmDeleteId === activeSession.id ? (
              <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger)]/5 p-3.5 space-y-3">
                <p className="text-xs font-bold text-[var(--danger)]">
                  متأكد إنك عاوز تحذف الحصة «{activeSession.title}» نهائي؟
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDeleteId(null)}
                    className={secondaryBtnClass}
                  >
                    رجوع
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDeleteSession(activeSession.id)}
                    className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-lg bg-[var(--danger)] text-white text-sm font-semibold hover:opacity-90 disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>{busy ? 'بنحذف...' : 'أيوه، احذفها'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 pt-1">
                {canManage ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(activeSession.id)}
                    className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-[var(--danger)]/25 bg-[var(--danger)]/5 hover:bg-[var(--danger)]/15 text-xs font-semibold text-[var(--danger)]"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف</span>
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setActiveSession(null)} className={secondaryBtnClass}>
                    إغلاق
                  </button>
                  {canManage && (
                    <button type="button" onClick={() => openEditModal(activeSession)} className={primaryBtnClass}>
                      <Edit3 className="w-4 h-4" />
                      <span>تعديل التفاصيل</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Create / Edit Session Modal */}
      <Modal
        open={formOpen}
        onClose={() => !busy && setFormOpen(false)}
        title={editingSessionId ? 'تعديل الحصة' : 'إضافة حصة جديدة'}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSaveSession} className="space-y-4">
          {formError && (
            <div className="rounded-xl border border-[var(--danger)]/35 bg-[var(--danger)]/10 px-3.5 py-2.5 text-xs font-semibold text-[var(--danger)]">
              {formError}
            </div>
          )}

          {/* Quick Presets */}
          {!editingSessionId && (
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-[var(--muted)]">اختيارات سريعة</span>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_TITLES.map((preset) => (
                  <button
                    key={preset.title}
                    type="button"
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        title: preset.title,
                        sessionType: preset.type,
                        capacity: preset.capacity,
                        bookedCount: Math.min(f.bookedCount, preset.capacity),
                        endMinute: Math.min(1440, f.startMinute + preset.duration),
                      }))
                    }
                    className="px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--warm)] hover:bg-[var(--row-hover)] text-[11px] font-semibold text-[var(--text)] transition-colors"
                  >
                    {preset.title}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className={labelClass}>اسم الحصة *</label>
            <input
              type="text"
              required
              placeholder="مثال: تدريب شخصي مع كابتن أحمد"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className={inputClass}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>المدرب *</label>
              <select
                required
                value={form.trainerStaffId}
                onChange={(e) => {
                  const id = e.target.value;
                  const tr = trainers.find((t) => t.id === id);
                  setForm((f) => ({
                    ...f,
                    trainerStaffId: id,
                    branchId: tr && tr.branchIds.length > 0 && !tr.branchIds.includes(f.branchId) ? tr.branchIds[0] : f.branchId,
                  }));
                }}
                className={inputClass}
              >
                <option value="">اختار مدرب</option>
                {trainers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName} {t.role === 'owner' ? '(صاحب الجيم)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={labelClass}>نوع الحصة</label>
              <select
                value={form.sessionType}
                onChange={(e) => {
                  const nextType = e.target.value as SessionType;
                  const defCap = SESSION_TYPE_META[nextType].defaultCapacity;
                  setForm((f) => ({
                    ...f,
                    sessionType: nextType,
                    capacity: editingSessionId ? f.capacity : defCap,
                    bookedCount: editingSessionId ? Math.min(f.bookedCount, f.capacity) : Math.min(f.bookedCount, defCap),
                  }));
                }}
                className={inputClass}
              >
                {(Object.keys(SESSION_TYPE_META) as SessionType[]).map((key) => (
                  <option key={key} value={key}>
                    {SESSION_TYPE_META[key].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>التاريخ *</label>
              <input
                type="date"
                required
                value={form.sessionDate}
                onChange={(e) => setForm({ ...form, sessionDate: e.target.value })}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>الفرع *</label>
              <select
                required
                value={form.branchId}
                onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                className={inputClass}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>من الساعة *</label>
                <input
                  type="time"
                  required
                  value={formatMinute(form.startMinute)}
                  onChange={(e) => {
                    const nextStart = parseTimeToMinute(e.target.value);
                    const dur = Math.max(30, form.endMinute - form.startMinute);
                    setForm({
                      ...form,
                      startMinute: nextStart,
                      endMinute: Math.min(1440, nextStart + dur),
                    });
                  }}
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>لحد الساعة *</label>
                <input
                  type="time"
                  required
                  value={formatMinute(form.endMinute)}
                  onChange={(e) => setForm({ ...form, endMinute: parseTimeToMinute(e.target.value) })}
                  className={inputClass}
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--muted)] ms-1">المدة:</span>
              {[30, 45, 60, 90, 120].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, endMinute: Math.min(1440, f.startMinute + d) }))}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold tabular-nums transition-colors ${
                    durationMinutes === d
                      ? 'bg-[var(--ink)] text-[var(--brand)] border-[var(--ink)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] dark:border-[var(--brand)]'
                      : 'bg-[var(--paper)] text-[var(--muted)] border-[var(--border)] hover:bg-[var(--warm)] hover:text-[var(--text)]'
                  }`}
                >
                  {d} د
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className={labelClass}>السعة</label>
              <input
                type="number"
                min={1}
                max={200}
                value={form.capacity}
                onChange={(e) => {
                  const cap = Math.max(1, Number(e.target.value || 1));
                  setForm((f) => ({ ...f, capacity: cap, bookedCount: Math.min(f.bookedCount, cap) }));
                }}
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>المحجوزين</label>
              <input
                type="number"
                min={0}
                max={form.capacity}
                value={form.bookedCount}
                onChange={(e) =>
                  setForm((f) => ({ ...f, bookedCount: Math.max(0, Math.min(f.capacity, Number(e.target.value || 0))) }))
                }
                className={inputClass}
              />
            </div>
            <div>
              <label className={labelClass}>الصالة (اختياري)</label>
              <input
                type="text"
                placeholder="ستوديو 1"
                value={form.room}
                onChange={(e) => setForm({ ...form, room: e.target.value })}
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label className={labelClass}>ملاحظات (اختياري)</label>
            <textarea
              rows={2}
              placeholder="أي تفاصيل أو متطلبات للحصة..."
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className={`${inputClass} py-2.5 h-auto min-h-[72px]`}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" disabled={busy} onClick={() => setFormOpen(false)} className={secondaryBtnClass}>
              إلغاء
            </button>
            <button type="submit" disabled={busy} className={primaryBtnClass}>
              {busy ? 'بنحفظ...' : editingSessionId ? 'احفظ التعديلات' : 'أضف الحصة للجدول'}
            </button>
          </div>
        </form>
      </Modal>

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
