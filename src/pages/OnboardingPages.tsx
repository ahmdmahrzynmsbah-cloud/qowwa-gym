import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  FileText,
  Landmark,
  Loader2,
  LogOut,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  Smartphone,
  Trash2,
  UploadCloud,
  Wallet,
  XCircle,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark.tsx';
import { OnboardingStepper } from '../components/OnboardingStepper.tsx';
import { useAuth } from '../contexts/AuthContext.tsx';
import { authFetch, readApiJson } from '../lib/firebase.ts';
import { formatPiastresToEgp } from '../domain/money.ts';
import { SAAS_ORDER_LABELS, SAAS_PAYMENT_METHOD_LABELS } from '../domain/coverage.ts';
import {
  ErrorBanner,
  Modal,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../components/UiPrimitives.tsx';

type PaymentMethodKey = 'instapay' | 'vodafone_cash' | 'bank_transfer' | 'other';

interface PaymentChannels {
  anyConfigured: boolean;
  accountHolder: string | null;
  instapay: { configured: boolean; handle: string | null };
  vodafoneCash: { configured: boolean; number: string | null };
  bankTransfer: {
    configured: boolean;
    bankName: string | null;
    accountNumber: string | null;
    iban: string | null;
  };
  autoVerifyEnabled?: boolean;
  autoApproveOnMatch?: boolean;
}

interface ReceiptVerification {
  aiStatus: 'ok' | 'unavailable';
  verdict: 'matched' | 'mismatch' | 'needs_review';
  confidence: number;
  summaryAr: string;
  redFlags: string[];
  autoRejectReason: string | null;
  verifiedAt: string;
  checks: {
    isPaymentReceipt: boolean;
    isReadable: boolean;
    looksAuthentic: boolean;
    amountMatches: boolean | null;
    referenceMatches: boolean | null;
    notDuplicate: boolean;
    recipientMatches: boolean | null;
  };
  extracted: {
    amountEgp: number | null;
    currency: string | null;
    method: string | null;
    sender: string | null;
    recipient: string | null;
    referenceNo: string | null;
    dateText: string | null;
  };
}

interface OnboardingOrder {
  id: string;
  packageId: string;
  packageName: string;
  packageCode: string;
  packageDescription?: string;
  state: 'awaiting_transfer' | 'under_review' | 'rejected' | 'approved' | 'cancelled';
  priceCentsSnapshot: string;
  daysSnapshot: number;
  currency: string;
  createdAt: string;
  reviewedAt: string | null;
  reviewReason: string | null;
  receipt: {
    id: string;
    fileType: string;
    fileSize: string;
    submittedAt: string;
  } | null;
  transferDetails: {
    paymentMethod?: string;
    senderInfo?: string;
    referenceNo?: string;
    note?: string | null;
  } | null;
  verification?: ReceiptVerification | null;
}

interface OnboardingStatusPayload {
  tenant: {
    tenantId: string;
    tenantSlug: string;
    tenantName: string;
    phoneE164: string | null;
  } | null;
  orders: OnboardingOrder[];
  entitlement: {
    id: string;
    startsAt: string;
    endsAt: string;
  } | null;
  isActive: boolean;
  paymentChannels: PaymentChannels;
}

const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
const MAX_FILE_BYTES = 8 * 1024 * 1024;

function formatFileSize(bytes: number | string): string {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1024) return `${n} بايت`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} كيلوبايت`;
  return `${(n / (1024 * 1024)).toFixed(2)} ميجابايت`;
}

function formatArabicDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-EG', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Cairo',
  }).format(d);
}

function formatArabicDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ar-EG', {
    dateStyle: 'long',
    timeZone: 'Africa/Cairo',
  }).format(d);
}

function OnboardingTopBar({
  backTo,
  backLabel,
  stepLabel,
}: {
  backTo: string;
  backLabel: string;
  stepLabel: string;
}) {
  const { signOutUser } = useAuth();
  const navigate = useNavigate();

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 mb-6">
      <div className="flex items-center gap-3">
        <Link to="/" className="shrink-0">
          <BrandMark tone="dark" size="sm" />
        </Link>
        <span className="hidden sm:inline-flex items-center px-2.5 py-1 rounded-full bg-[var(--lime-soft)] text-[var(--on-brand)] text-xs font-bold">
          {stepLabel}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link to={backTo} className={secondaryBtnClass}>
          <ArrowRight className="w-4 h-4" />
          <span>{backLabel}</span>
        </Link>
        <button
          type="button"
          onClick={async () => {
            await signOutUser();
            navigate('/');
          }}
          className="inline-flex items-center justify-center min-h-[44px] px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-[var(--danger)] hover:bg-[var(--danger)]/10 transition text-sm font-medium"
          aria-label="خروج"
          title="خروج"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
}

function CopyButton({ value, label = 'انسخ' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs font-semibold text-[var(--text)] hover:bg-[var(--warm)] transition shrink-0"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-[#1D5421] dark:text-[var(--brand)]" /> : <Copy className="w-3.5 h-3.5" />}
      <span>{copied ? 'اتنسخ' : label}</span>
    </button>
  );
}

function SecureReceiptThumbnail({
  receiptId,
  fileType,
  onOpenZoom,
}: {
  receiptId: string;
  fileType: string;
  onOpenZoom: (url: string) => void;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setLoading(true);
    setErr(false);

    authFetch(`/api/onboarding/receipts/${receiptId}`)
      .then((res) => {
        if (!res.ok) throw new Error('failed');
        return res.blob();
      })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      })
      .catch(() => {
        if (active) setErr(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [receiptId]);

  if (loading) {
    return (
      <div className="h-36 rounded-xl border border-[var(--border)] bg-[var(--warm)] flex items-center justify-center gap-2 text-xs text-[var(--muted)]">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>بنحمّل صورة الإيصال...</span>
      </div>
    );
  }

  if (err || !blobUrl) {
    return (
      <div className="h-24 rounded-xl border border-[var(--border)] bg-[var(--warm)] flex items-center justify-center text-xs text-[var(--muted)]">
        معرفناش نعرض الملف.
      </div>
    );
  }

  if (fileType === 'application/pdf') {
    return (
      <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--warm)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-[var(--paper)] border border-[var(--border)] flex items-center justify-center">
            <FileText className="w-5 h-5 text-[var(--focus)]" />
          </div>
          <div>
            <p className="text-sm font-semibold">إيصال PDF</p>
            <p className="text-xs text-[var(--muted)]">دوس عشان تفتح الملف وتشوفه</p>
          </div>
        </div>
        <button type="button" onClick={() => onOpenZoom(blobUrl)} className={secondaryBtnClass}>
          <Eye className="w-4 h-4" />
          <span>شوف الملف</span>
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpenZoom(blobUrl)}
      className="group relative w-full h-52 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--warm)] focus:outline-none focus:ring-2 focus:ring-[var(--brand)]"
    >
      <img
        src={blobUrl}
        alt="معاينة سكرين الدفع"
        className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
      />
      <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--ink)]/85 text-white text-xs font-semibold backdrop-blur-sm">
        <Eye className="w-3.5 h-3.5" />
        <span>كبّر الصورة</span>
      </span>
    </button>
  );
}

// =============================================================================
// STEP 2: Package Selection (/onboarding/package)
// =============================================================================
export function OnboardingPackagePage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const preselected = searchParams.get('code');

  const [packages, setPackages] = useState<any[]>([]);
  const [statusData, setStatusData] = useState<OnboardingStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || !user) return;
    setLoading(true);
    Promise.all([
      fetch('/api/public/packages', { headers: { Accept: 'application/json' } }).then(async (r) => {
        const data = await readApiJson<{ packages?: any[]; error?: string }>(
          r,
          'معرفناش نحمّل الباقات من السيرفر.',
        );
        if (!r.ok) throw new Error(data.error ?? 'معرفناش نحمّل الباقات.');
        return data;
      }),
      authFetch('/api/onboarding/status').then(async (r) => {
        const data = await readApiJson<OnboardingStatusPayload & { error?: string }>(
          r,
          'معرفناش نحمّل حالة حسابك.',
        );
        if (!r.ok) throw new Error(data.error ?? 'معرفناش نحمّل حالة حسابك.');
        return data;
      }),
    ])
      .then(([pkgData, stData]) => {
        setPackages(pkgData.packages ?? []);
        setStatusData(stData);
      })
      .catch((err: any) => setError(err?.message ?? 'معرفناش نحمّل الباقات. جرّب تاني.'))
      .finally(() => setLoading(false));
  }, [user, authLoading]);

  const tenant = statusData?.tenant ?? null;
  const isActive = Boolean(statusData?.isActive);
  const underReviewOrder = statusData?.orders?.find((o) => o.state === 'under_review') ?? null;

  const selectPackage = async (pkgId: string) => {
    if (!tenant) {
      navigate('/signup');
      return;
    }
    if (underReviewOrder) {
      navigate('/onboarding/status');
      return;
    }
    setBusyId(pkgId);
    setError(null);
    try {
      const res = await authFetch('/api/onboarding/order', {
        method: 'POST',
        body: JSON.stringify({ tenantId: tenant.tenantId, packageId: pkgId }),
      });
      const data = await res.json();
      if (res.status === 409 && data.orderId) {
        navigate('/onboarding/status');
        return;
      }
      if (!res.ok) throw new Error(data.error ?? 'معرفناش نجهّز الطلب.');
      navigate(`/onboarding/payment?orderId=${encodeURIComponent(data.order.id)}`);
    } catch (err: any) {
      setError(err?.message ?? 'حصلت مشكلة وإحنا بنختار الباقة.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--canvas)] py-8 px-4 md:px-10">
      <div className="max-w-5xl mx-auto">
        <OnboardingTopBar
          stepLabel="الخطوة 2 من 4"
          backTo={isActive && tenant ? `/app/${tenant.tenantSlug}/dashboard` : '/signup'}
          backLabel={isActive && tenant ? 'لوحة التحكم' : 'بيانات الجيم'}
        />

        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 mb-6 shadow-sm">
          <div className="max-w-xl mx-auto mb-6">
            <OnboardingStepper currentStep={2} />
          </div>
          <div className="text-center max-w-2xl mx-auto">
            <img
              src="/assets/aistudio/wired-lineal-298-coins-hover-jump_bc1b5422.gif"
              alt=""
              aria-hidden="true"
              className="w-14 h-14 object-contain mx-auto mb-3"
            />
            <h1 className="text-2xl sm:text-3xl font-bold">
              {tenant ? `اختار باقة تفعيل «${tenant.tenantName}»` : 'اختار باقة جيمك'}
            </h1>
            <p className="text-sm text-[var(--muted)] mt-2 leading-relaxed">
              مفيش خصم تلقائي ولا اللوحة بتتفتح غير بعد المراجعة. اختار الباقة المناسبة وبعدها حوّل وارفع سكرين الدفع.
            </p>
          </div>
        </div>

        {underReviewOrder && (
          <div className="mb-6 p-4 rounded-2xl bg-[var(--warm)] border border-[var(--brand)]/40 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3">
              <Clock className="w-5 h-5 text-[var(--chart-line)] shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-bold">عندك إيصال دفع بيتراجع دلوقتي ({underReviewOrder.packageName})</p>
                <p className="text-[var(--muted)] text-xs mt-0.5">تابع طلبك لحد ما يتوافق عليه ويتفعّل.</p>
              </div>
            </div>
            <Link to="/onboarding/status" className={primaryBtnClass}>
              تابع التفعيل
            </Link>
          </div>
        )}

        {error && <div className="mb-6"><ErrorBanner message={error} /></div>}

        {loading ? (
          <div className="flex items-center justify-center py-20 gap-2 text-sm text-[var(--muted)]">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>بنحمّل الباقات...</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {packages.map((p) => {
              const isHighlighted = preselected ? preselected === p.code : Boolean(p.featured);
              return (
                <div
                  key={p.id}
                  className={`p-6 rounded-2xl border flex flex-col justify-between transition ${
                    isHighlighted
                      ? 'bg-[var(--revenue-card)] text-white border-[var(--brand)]/60 shadow-md'
                      : 'bg-[var(--paper)] border-[var(--border)] hover:border-[var(--muted)]/50'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-lg font-bold">{p.name}</h2>
                      {p.featured && (
                        <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--brand)] text-[var(--on-brand)] whitespace-nowrap">
                          الأكتر اختيارًا
                        </span>
                      )}
                    </div>
                    <p className={`text-sm mt-1.5 leading-relaxed ${isHighlighted ? 'text-white/75' : 'text-[var(--muted)]'}`}>
                      {p.description}
                    </p>
                    <div className="mt-5">
                      <p className={`text-3xl font-bold tabular-nums ${isHighlighted ? 'text-[var(--brand)]' : ''}`}>
                        <bdi dir="ltr">{formatPiastresToEgp(p.priceCents)}</bdi>
                      </p>
                      <p className={`text-xs mt-1 ${isHighlighted ? 'text-white/65' : 'text-[var(--muted)]'}`}>
                        شغّال لمدة {p.days} يوم · كل الفروع والمميزات
                      </p>
                    </div>
                    {Array.isArray(p.features) && p.features.length > 0 && (
                      <ul className={`mt-5 pt-5 border-t space-y-2.5 text-xs ${isHighlighted ? 'border-white/15 text-white/85' : 'border-[var(--border)] text-[var(--muted)]'}`}>
                        {p.features.map((f: string) => (
                          <li key={f} className="flex items-center gap-2">
                            <Check className={`w-3.5 h-3.5 shrink-0 ${isHighlighted ? 'text-[var(--brand)]' : 'text-[var(--focus)]'}`} />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={busyId !== null || Boolean(underReviewOrder)}
                    onClick={() => selectPackage(p.id)}
                    className={`mt-6 w-full min-h-[46px] py-2.5 px-4 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 transition disabled:opacity-60 ${
                      isHighlighted
                        ? 'bg-[var(--brand)] text-[var(--on-brand)] hover:brightness-95'
                        : 'bg-[var(--ink)] text-white hover:opacity-90 dark:bg-white dark:text-[#14170E]'
                    }`}
                  >
                    {busyId === p.id ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>بنجهّز الطلب...</span>
                      </>
                    ) : (
                      <>
                        <span>اختار وكمّل للدفع</span>
                        <ArrowLeft className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-6 flex items-center justify-center gap-2 text-xs text-[var(--muted)] text-center">
          <ShieldCheck className="w-4 h-4 text-[var(--focus)] shrink-0" />
          <span>أول ما ترفع الإيصال السيستم بيتأكد تلقائي من المبلغ والرقم المرجعي وصحته قبل التفعيل.</span>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// STEP 3: Payment Details & Screenshot Upload (/onboarding/payment)
// =============================================================================
export function OnboardingPaymentPage() {
  const { user, loading: authLoading, refreshMe } = useAuth();
  const [searchParams] = useSearchParams();
  const orderIdParam = searchParams.get('orderId') ?? '';
  const navigate = useNavigate();

  const [statusData, setStatusData] = useState<OnboardingStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodKey>('instapay');
  const [senderInfo, setSenderInfo] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (authLoading || !user) return;
    setLoading(true);
    authFetch('/api/onboarding/status')
      .then((r) => r.json())
      .then((data: OnboardingStatusPayload) => {
        setStatusData(data);
        const channels = data.paymentChannels;
        if (channels?.instapay.configured) setPaymentMethod('instapay');
        else if (channels?.vodafoneCash.configured) setPaymentMethod('vodafone_cash');
        else if (channels?.bankTransfer.configured) setPaymentMethod('bank_transfer');
      })
      .catch(() => setLoadError('معرفناش نحمّل بيانات الطلب.'))
      .finally(() => setLoading(false));
  }, [user, authLoading]);

  // Clean up local object preview URL on unmount or file change
  useEffect(() => {
    if (!file || file.type === 'application/pdf') {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const activeOrder =
    statusData?.orders?.find((o) => o.id === orderIdParam) ??
    statusData?.orders?.find((o) => ['awaiting_transfer', 'rejected'].includes(o.state)) ??
    null;

  useEffect(() => {
    if (!loading && statusData) {
      if (!statusData.tenant) {
        navigate('/signup', { replace: true });
      } else if (!activeOrder) {
        const underReview = statusData.orders?.find((o) => o.state === 'under_review');
        if (underReview) navigate('/onboarding/status', { replace: true });
        else navigate('/onboarding/package', { replace: true });
      } else if (activeOrder.state === 'under_review' || activeOrder.state === 'approved') {
        navigate('/onboarding/status', { replace: true });
      }
    }
  }, [loading, statusData, activeOrder, navigate]);

  const validateAndAttachFile = (candidate: File | null) => {
    if (!candidate) return;
    setError(null);
    if (!ALLOWED_TYPES.has(candidate.type)) {
      setError('نوع الملف مش مدعوم. ارفع صورة PNG أو JPG أو WebP أو PDF.');
      return;
    }
    if (candidate.size > MAX_FILE_BYTES) {
      setError('الملف كبير أوي (الحد الأقصى 8 ميجا).');
      return;
    }
    setFile(candidate);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    validateAndAttachFile(dropped);
  };

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!activeOrder) {
      setError('الطلب مش موجود. اختار الباقة الأول.');
      return;
    }
    if (senderInfo.trim().length < 3) {
      setError('اكتب رقم المحفظة أو اسم الحساب اللي حوّلت منه.');
      return;
    }
    if (referenceNo.trim().length < 3) {
      setError('اكتب الرقم المرجعي بتاع التحويل زي ما هو في الإيصال.');
      return;
    }
    if (!file) {
      setError('ارفع سكرين شوت واضحة أو ملف PDF للتحويل.');
      return;
    }

    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('orderId', activeOrder.id);
      fd.append('paymentMethod', paymentMethod);
      fd.append('senderInfo', senderInfo.trim());
      fd.append('referenceNo', referenceNo.trim());
      if (note.trim()) fd.append('note', note.trim());
      fd.append('receipt', file);

      const res = await authFetch('/api/onboarding/receipt', {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'معرفناش نرفع الإيصال.');
      await refreshMe();
      navigate('/onboarding/status');
    } catch (err: any) {
      setError(err?.message ?? 'معرفناش نبعت الإيصال. جرّب تاني.');
    } finally {
      setBusy(false);
    }
  };

  const channels = statusData?.paymentChannels;
  const egpPlain = activeOrder ? String(Number(BigInt(activeOrder.priceCentsSnapshot)) / 100) : '';

  const methodTabs: Array<{ key: PaymentMethodKey; label: string; icon: typeof Smartphone }> = [
    { key: 'instapay', label: 'إنستاباي', icon: Smartphone },
    { key: 'vodafone_cash', label: 'فودافون كاش', icon: Wallet },
    { key: 'bank_transfer', label: 'تحويل بنكي', icon: Landmark },
  ];

  return (
    <div className="min-h-screen bg-[var(--canvas)] py-8 px-4 md:px-8">
      <div className="max-w-5xl mx-auto">
        <OnboardingTopBar
          stepLabel="الخطوة 3 من 4"
          backTo="/onboarding/package"
          backLabel="غيّر الباقة"
        />

        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6 mb-6 shadow-sm">
          <div className="max-w-xl mx-auto">
            <OnboardingStepper currentStep={3} />
          </div>
        </div>

        {loadError && <div className="mb-6"><ErrorBanner message={loadError} /></div>}

        {loading || !activeOrder ? (
          <div className="flex items-center justify-center py-20 gap-2 text-sm text-[var(--muted)]">
            <Loader2 className="w-5 h-5 animate-spin" />
            <span>بنجهّز صفحة الدفع...</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Order Summary Column */}
            <aside className="lg:col-span-5 lg:sticky lg:top-6 space-y-4">
              <div className="bg-[var(--revenue-card)] text-white border border-[var(--brand)]/40 rounded-2xl p-6 shadow-sm">
                <div className="flex items-center gap-3 pb-4 mb-4 border-b border-white/15">
                  <img
                    src="/assets/aistudio/wired-lineal-298-coins-hover-jump_bc1b5422.gif"
                    alt=""
                    aria-hidden="true"
                    className="w-11 h-11 object-contain shrink-0"
                  />
                  <div>
                    <p className="text-xs text-white/65">ملخص طلبك</p>
                    <h2 className="text-lg font-bold">{activeOrder.packageName}</h2>
                  </div>
                </div>

                <dl className="space-y-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-white/70">اسم الجيم</dt>
                    <dd className="font-semibold flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-[var(--brand)]" />
                      <span>{statusData?.tenant?.tenantName}</span>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-white/70">مدة الباقة</dt>
                    <dd className="font-semibold tabular-nums">{activeOrder.daysSnapshot} يوم</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-white/70">رقم الطلب</dt>
                    <dd className="font-mono text-xs text-white/85" dir="ltr">
                      #{activeOrder.id.slice(0, 8).toUpperCase()}
                    </dd>
                  </div>
                </dl>

                <div className="mt-5 pt-4 border-t border-white/15 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs text-white/65">المبلغ اللي هتحوّله</p>
                    <p className="text-3xl font-bold text-[var(--brand)] tabular-nums mt-0.5">
                      <bdi dir="ltr">{formatPiastresToEgp(activeOrder.priceCentsSnapshot)}</bdi>
                    </p>
                  </div>
                  <CopyButton value={egpPlain} label="انسخ المبلغ" />
                </div>
              </div>

              {activeOrder.state === 'rejected' && (
                <div className="p-4 rounded-2xl bg-[var(--danger)]/10 border border-[var(--danger)]/35 text-sm space-y-1">
                  <p className="font-bold text-[var(--danger)] flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>ملاحظة المراجع على المرة اللي فاتت</span>
                  </p>
                  <p className="text-[var(--text)] leading-relaxed">
                    {activeOrder.reviewReason || 'اتأكد إن الصورة واضحة وارفع سكرين التحويل تاني.'}
                  </p>
                </div>
              )}

              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-5 space-y-3 text-xs text-[var(--muted)] leading-relaxed">
                <p className="font-bold text-sm text-[var(--text)] flex items-center gap-1.5">
                  <ScanSearch className="w-4 h-4 text-[var(--focus)]" />
                  <span>فحص سريع تلقائي للإيصال</span>
                </p>
                <ul className="space-y-2 list-disc list-inside">
                  <li>اتأكد إن المبلغ المحوّل زي سعر الباقة بالظبط.</li>
                  <li>خلّي التاريخ والوقت والرقم المرجعي باينين كويس في السكرين من غير قص.</li>
                  <li>السيستم بيفحص الإيصال أول ما ترفعه وبيطابق المبلغ والرقم المرجعي وبيمنع التكرار.</li>
                </ul>
              </div>
            </aside>

            {/* Transfer Instructions & Receipt Upload Form */}
            <section className="lg:col-span-7 bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
              <div>
                <h1 className="text-2xl font-bold">حوّل وارفع سكرين الدفع</h1>
                <p className="text-sm text-[var(--muted)] mt-1">
                  اختار الطريقة اللي تريحك، حوّل المبلغ، وبعدها اكتب بيانات التحويل وارفع صورة الإيصال.
                </p>
              </div>

              {/* Payment Method Selector */}
              <div className="space-y-3">
                <p className={labelClass}>1. اختار طريقة التحويل</p>
                <div className="grid grid-cols-3 gap-2">
                  {methodTabs.map((tab) => {
                    const Icon = tab.icon;
                    const active = paymentMethod === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setPaymentMethod(tab.key)}
                        className={`flex flex-col sm:flex-row items-center justify-center gap-2 py-3 px-2 rounded-xl border text-xs sm:text-sm font-semibold transition ${
                          active
                            ? 'bg-[var(--brand)] text-[var(--on-brand)] border-[var(--brand)]'
                            : 'bg-[var(--warm)] text-[var(--text)] border-[var(--border)] hover:border-[var(--muted)]/50'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Channel Details Card */}
                <div className="p-4 rounded-xl bg-[var(--warm)] border border-[var(--border)] space-y-2.5 text-sm">
                  {paymentMethod === 'instapay' && (
                    channels?.instapay.configured && channels.instapay.handle ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--muted)] text-xs">عنوان InstaPay</span>
                          <CopyButton value={channels.instapay.handle} />
                        </div>
                        <p className="font-mono font-bold text-base break-all" dir="ltr">
                          {channels.instapay.handle}
                        </p>
                        {channels.accountHolder && (
                          <p className="text-xs text-[var(--muted)]">باسم: <strong className="text-[var(--text)]">{channels.accountHolder}</strong></p>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-[var(--muted)] leading-relaxed">
                        InstaPay مش متاح دلوقتي. اختار طريقة تانية أو كلّم الدعم.
                      </p>
                    )
                  )}

                  {paymentMethod === 'vodafone_cash' && (
                    channels?.vodafoneCash.configured && channels.vodafoneCash.number ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[var(--muted)] text-xs">رقم المحفظة</span>
                          <CopyButton value={channels.vodafoneCash.number} />
                        </div>
                        <p className="font-mono font-bold text-lg tracking-wide tabular-nums" dir="ltr">
                          {channels.vodafoneCash.number}
                        </p>
                        {channels.accountHolder && (
                          <p className="text-xs text-[var(--muted)]">باسم: <strong className="text-[var(--text)]">{channels.accountHolder}</strong></p>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-[var(--muted)] leading-relaxed">
                        رقم المحفظة مش متاح دلوقتي. اختار طريقة تانية أو كلّم الدعم.
                      </p>
                    )
                  )}

                  {paymentMethod === 'bank_transfer' && (
                    channels?.bankTransfer.configured ? (
                      <div className="space-y-2">
                        {channels.bankTransfer.bankName && (
                          <p className="text-xs text-[var(--muted)]">البنك: <strong className="text-[var(--text)]">{channels.bankTransfer.bankName}</strong></p>
                        )}
                        {channels.accountHolder && (
                          <p className="text-xs text-[var(--muted)]">اسم الحساب: <strong className="text-[var(--text)]">{channels.accountHolder}</strong></p>
                        )}
                        {channels.bankTransfer.accountNumber && (
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <span className="text-[11px] text-[var(--muted)] block">رقم الحساب</span>
                              <span className="font-mono font-bold text-sm" dir="ltr">{channels.bankTransfer.accountNumber}</span>
                            </div>
                            <CopyButton value={channels.bankTransfer.accountNumber} />
                          </div>
                        )}
                        {channels.bankTransfer.iban && (
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <div className="min-w-0">
                              <span className="text-[11px] text-[var(--muted)] block">IBAN</span>
                              <span className="font-mono font-bold text-xs break-all" dir="ltr">{channels.bankTransfer.iban}</span>
                            </div>
                            <CopyButton value={channels.bankTransfer.iban} />
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-[var(--muted)] leading-relaxed">
                        الحساب البنكي مش متاح دلوقتي. اختار طريقة تانية أو كلّم الدعم.
                      </p>
                    )
                  )}
                </div>
              </div>

              {error && <ErrorBanner message={error} />}

              <form onSubmit={handleUpload} className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="senderInfo" className={labelClass}>
                      {paymentMethod === 'vodafone_cash'
                        ? 'رقم المحفظة اللي حوّلت منها *'
                        : paymentMethod === 'instapay'
                          ? 'عنوان InstaPay اللي حوّلت منه *'
                          : 'اسم الحساب اللي حوّلت منه *'}
                    </label>
                    <input
                      id="senderInfo"
                      type="text"
                      required
                      value={senderInfo}
                      onChange={(e) => setSenderInfo(e.target.value)}
                      placeholder={paymentMethod === 'vodafone_cash' ? '010XXXXXXXX' : 'مثلاً: ahmed@instapay'}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="referenceNo" className={labelClass}>الرقم المرجعي للتحويل *</label>
                    <input
                      id="referenceNo"
                      type="text"
                      required
                      value={referenceNo}
                      onChange={(e) => setReferenceNo(e.target.value)}
                      placeholder="رقم العملية اللي في الإيصال"
                      className={`${inputClass} font-mono`}
                      dir="ltr"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="transferNote" className={labelClass}>ملاحظات (اختياري)</label>
                  <input
                    id="transferNote"
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="مثلاً: حوّلت الساعة 4:15 العصر"
                    className={inputClass}
                  />
                </div>

                {/* Drag & Drop Screenshot Uploader */}
                <div className="space-y-2">
                  <span className={labelClass}>2. ارفع سكرين شوت التحويل أو PDF *</span>

                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={handleDrop}
                    className={`rounded-2xl border-2 border-dashed transition p-5 ${
                      dragActive
                        ? 'border-[var(--brand)] bg-[var(--brand)]/10'
                        : file
                          ? 'border-[#1D5421]/50 bg-[var(--warm)]'
                          : 'border-[var(--border)] bg-[var(--canvas)] hover:bg-[var(--warm)]'
                    }`}
                  >
                    {!file ? (
                      <label className="flex flex-col items-center justify-center py-6 cursor-pointer text-center">
                        <div className="w-14 h-14 rounded-2xl bg-[var(--paper)] border border-[var(--border)] flex items-center justify-center mb-3 shadow-sm">
                          <img
                            src="/assets/aistudio/doodle-outline-56-file-text-hover-pinch_7f8b12a1.gif"
                            alt=""
                            aria-hidden="true"
                            className="w-9 h-9 object-contain dark:invert"
                          />
                        </div>
                        <span className="text-sm font-bold flex items-center gap-1.5">
                          <UploadCloud className="w-4 h-4 text-[var(--focus)]" />
                          <span>اسحب السكرين هنا أو دوس عشان تختاره</span>
                        </span>
                        <span className="text-xs text-[var(--muted)] mt-1">
                          PNG أو JPG أو WebP أو PDF — آخر حاجة 8 ميجا
                        </span>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,application/pdf"
                          className="sr-only"
                          onChange={(e) => validateAndAttachFile(e.target.files?.[0] ?? null)}
                        />
                      </label>
                    ) : (
                      <div className="space-y-4">
                        {previewUrl ? (
                          <button
                            type="button"
                            onClick={() => setZoomOpen(true)}
                            className="relative w-full h-52 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--paper)] group"
                          >
                            <img
                              src={previewUrl}
                              alt="معاينة سكرين الدفع"
                              className="w-full h-full object-contain"
                            />
                            <span className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--ink)]/85 text-white text-xs font-semibold">
                              <Eye className="w-3.5 h-3.5" />
                              <span>شوف كاملة</span>
                            </span>
                          </button>
                        ) : (
                          <div className="flex items-center gap-3 p-3 rounded-xl bg-[var(--paper)] border border-[var(--border)]">
                            <FileText className="w-8 h-8 text-[var(--focus)] shrink-0" />
                            <div className="min-w-0">
                              <p className="text-sm font-bold truncate">{file.name}</p>
                              <p className="text-xs text-[var(--muted)]">ملف PDF جاهز يتبعت</p>
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border)]">
                          <div className="min-w-0">
                            <p className="text-xs font-bold truncate">{file.name}</p>
                            <p className="text-[11px] text-[var(--muted)] tabular-nums">{formatFileSize(file.size)}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-xs font-semibold hover:bg-[var(--row-hover)]">
                              <span>غيّر الملف</span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp,application/pdf"
                                className="sr-only"
                                onChange={(e) => validateAndAttachFile(e.target.files?.[0] ?? null)}
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => setFile(null)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger)]/10"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>شيل</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className={`${primaryBtnClass} w-full min-h-[48px] text-base`}
                >
                  {busy ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>بنرفع السكرين وبنفحصه...</span>
                    </>
                  ) : (
                    <>
                      <span>ابعت الإيصال يتفحص</span>
                      <ArrowLeft className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            </section>
          </div>
        )}
      </div>

      <Modal open={zoomOpen && Boolean(previewUrl)} title="معاينة سكرين التحويل" onClose={() => setZoomOpen(false)} maxWidth="max-w-3xl">
        {previewUrl && (
          <img
            src={previewUrl}
            alt="معاينة كاملة لسكرين التحويل"
            className="w-full max-h-[75vh] object-contain rounded-xl border border-[var(--border)] bg-[var(--warm)]"
          />
        )}
      </Modal>
    </div>
  );
}

// =============================================================================
// STEP 4: Review & Activation Status Tracker (/onboarding/status)
// =============================================================================
export function OnboardingStatusPage() {
  const { user, loading: authLoading, refreshMe } = useAuth();
  const [statusData, setStatusData] = useState<OnboardingStatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomReceipt, setZoomReceipt] = useState<{ url: string; isPdf: boolean } | null>(null);

  const loadStatus = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const res = await authFetch('/api/onboarding/status');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'معرفناش نجيب حالة التفعيل.');
      setStatusData(data);
      if (data.isActive) {
        await refreshMe();
      }
    } catch (err: any) {
      setError(err?.message ?? 'معرفناش نجيب حالة التفعيل.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [refreshMe]);

  useEffect(() => {
    if (authLoading || !user) return;
    loadStatus(false);
  }, [user, authLoading, loadStatus]);

  const latest = statusData?.orders?.find((o) => o.state !== 'cancelled') ?? statusData?.orders?.[0] ?? null;
  const isActive = Boolean(statusData?.isActive);

  // Auto-poll every 15 seconds while payment receipt is under review
  useEffect(() => {
    if (latest?.state !== 'under_review' || isActive) return;
    const id = window.setInterval(() => {
      loadStatus(true);
    }, 15_000);
    return () => window.clearInterval(id);
  }, [latest?.state, isActive, loadStatus]);

  const stateLabel = isActive
    ? 'حساب الجيم شغّال وجاهز'
    : latest
      ? SAAS_ORDER_LABELS[latest.state] ?? latest.state
      : 'لسه ما اخترتش باقة';

  const transferMethodLabel = latest?.transferDetails?.paymentMethod
    ? SAAS_PAYMENT_METHOD_LABELS[latest.transferDetails.paymentMethod] ?? latest.transferDetails.paymentMethod
    : '—';

  const timeline = [
    {
      label: 'عمل حساب الجيم',
      done: Boolean(statusData?.tenant),
      hint: statusData?.tenant?.tenantName ?? 'بيانات الجيم',
    },
    {
      label: 'اختيار الباقة',
      done: Boolean(latest),
      hint: latest?.packageName ?? 'اختار باقتك',
    },
    {
      label: 'رفع سكرين التحويل',
      done: Boolean(latest?.receipt && ['under_review', 'approved'].includes(latest.state)),
      hint: latest?.receipt ? formatArabicDateTime(latest.receipt.submittedAt) : 'مستني الإيصال',
    },
    {
      label: 'المراجعة وتفعيل الحساب',
      done: isActive,
      hint: isActive
        ? `شغّال لحد ${formatArabicDate(statusData?.entitlement?.endsAt)}`
        : latest?.state === 'rejected'
          ? 'محتاج ترفع الإيصال تاني'
          : 'بيتراجع',
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--canvas)] py-8 px-4 md:px-8">
      <div className="max-w-3xl mx-auto">
        <OnboardingTopBar
          stepLabel="الخطوة 4 من 4"
          backTo={isActive && statusData?.tenant ? `/app/${statusData.tenant.tenantSlug}/dashboard` : '/'}
          backLabel={isActive && statusData?.tenant ? 'افتح اللوحة' : 'الرئيسية'}
        />

        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
          <div className="pb-6 border-b border-[var(--border)]">
            <OnboardingStepper currentStep={4} />
          </div>

          {error && <ErrorBanner message={error} onRetry={() => loadStatus(false)} />}

          {loading ? (
            <div className="flex items-center justify-center py-16 gap-2 text-sm text-[var(--muted)]">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span>بنشوف حالة الدفع والتفعيل...</span>
            </div>
          ) : (
            <>
              {/* Hero Status Banner */}
              <div
                className={`p-5 sm:p-6 rounded-2xl border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 ${
                  isActive
                    ? 'bg-[#1D5421]/10 border-[#1D5421]/30'
                    : latest?.state === 'rejected'
                      ? 'bg-[var(--danger)]/10 border-[var(--danger)]/35'
                      : 'bg-[var(--warm)] border-[var(--border)]'
                }`}
              >
                <div className="flex items-start gap-3.5">
                  {isActive ? (
                    <CheckCircle2 className="w-7 h-7 text-[#1D5421] dark:text-[var(--brand)] shrink-0 mt-0.5" />
                  ) : latest?.state === 'rejected' ? (
                    <AlertTriangle className="w-7 h-7 text-[var(--danger)] shrink-0 mt-0.5" />
                  ) : (
                    <Clock className="w-7 h-7 text-[var(--chart-line)] shrink-0 mt-0.5" />
                  )}
                  <div>
                    <h1 className="text-xl sm:text-2xl font-bold">{stateLabel}</h1>
                    <p className="text-sm text-[var(--muted)] mt-1 leading-relaxed">
                      {isActive
                        ? `مبروك! اشتراك «${statusData?.tenant?.tenantName}» اتفعّل. تقدر دلوقتي تدخل على لوحة الجيم عادي.`
                        : latest?.state === 'under_review'
                          ? latest.verification?.verdict === 'matched'
                            ? 'الإيصال اتفحص والبيانات طلعت مظبوطة! مستني بس الموافقة الأخيرة من الإدارة. الصفحة بتتحدّث لوحدها كل 15 ثانية.'
                            : 'استلمنا سكرين الدفع وفحصناه، ومستني التأكيد الأخير من الإدارة. الصفحة بتتحدّث لوحدها كل 15 ثانية.'
                          : latest?.state === 'rejected'
                            ? `مقبلناش الإيصال اللي فات: ${latest.reviewReason || 'ارفع صورة أوضح للتحويل.'}`
                            : latest?.state === 'awaiting_transfer'
                              ? 'اخترت الباقة بس لسه ما رفعتش سكرين التحويل. كمّل الخطوة التالتة عشان حسابك يتفعّل.'
                              : 'اختار باقة الأول وبعدها ارفع سكرين التحويل عشان الجيم يتفعّل.'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={refreshing}
                  onClick={() => loadStatus(true)}
                  className={`${secondaryBtnClass} shrink-0`}
                >
                  <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>حدّث الحالة</span>
                </button>
              </div>

              {/* Activation Timeline */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {timeline.map((t, idx) => (
                  <div
                    key={t.label}
                    className={`p-3.5 rounded-xl border flex items-center gap-3 ${
                      t.done ? 'bg-[var(--paper)] border-[#1D5421]/30' : 'bg-[var(--canvas)] border-[var(--border)]'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                        t.done
                          ? 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)]'
                          : 'bg-[var(--warm)] text-[var(--muted)] border border-[var(--border)]'
                      }`}
                    >
                      {t.done ? <Check className="w-3.5 h-3.5 stroke-[2.5]" /> : idx + 1}
                    </div>
                    <div className="min-w-0">
                      <p className={`text-sm ${t.done ? 'font-bold' : 'font-medium text-[var(--muted)]'}`}>{t.label}</p>
                      <p className="text-[11px] text-[var(--muted)] truncate">{t.hint}</p>
                    </div>
                  </div>
                ))}
              </div>

              {/* Order & Uploaded Receipt Details */}
              {latest && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
                  <div className="p-5 rounded-2xl bg-[var(--canvas)] border border-[var(--border)] space-y-3 text-sm">
                    <h2 className="font-bold text-base pb-2 border-b border-[var(--border)]">تفاصيل طلب الدفع</h2>
                    <dl className="space-y-2.5 text-xs sm:text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--muted)]">رقم الطلب</dt>
                        <dd className="font-mono font-semibold" dir="ltr">#{latest.id.slice(0, 8).toUpperCase()}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--muted)]">الباقة</dt>
                        <dd className="font-semibold">{latest.packageName}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--muted)]">القيمة</dt>
                        <dd className="font-bold tabular-nums">
                          <bdi dir="ltr">{formatPiastresToEgp(latest.priceCentsSnapshot)}</bdi>
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--muted)]">المدة</dt>
                        <dd className="tabular-nums">{latest.daysSnapshot} يوم</dd>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <dt className="text-[var(--muted)]">طريقة التحويل</dt>
                        <dd className="font-medium">{transferMethodLabel}</dd>
                      </div>
                      {latest.transferDetails?.senderInfo && (
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[var(--muted)]">اللي حوّلت منه</dt>
                          <dd className="font-medium truncate max-w-[60%]">{latest.transferDetails.senderInfo}</dd>
                        </div>
                      )}
                      {latest.transferDetails?.referenceNo && (
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-[var(--muted)]">الرقم المرجعي</dt>
                          <dd className="font-mono font-semibold" dir="ltr">{latest.transferDetails.referenceNo}</dd>
                        </div>
                      )}
                      {latest.transferDetails?.note && (
                        <div className="pt-2 border-t border-[var(--border)]">
                          <dt className="text-[var(--muted)] text-xs mb-1">ملاحظتك:</dt>
                          <dd className="text-xs leading-relaxed">{latest.transferDetails.note}</dd>
                        </div>
                      )}
                    </dl>
                  </div>

                  <div className="p-5 rounded-2xl bg-[var(--canvas)] border border-[var(--border)] space-y-3">
                    <h2 className="font-bold text-base pb-2 border-b border-[var(--border)]">سكرين التحويل المرفوع</h2>
                    {latest.receipt ? (
                      <>
                        <SecureReceiptThumbnail
                          receiptId={latest.receipt.id}
                          fileType={latest.receipt.fileType}
                          onOpenZoom={(url) =>
                            setZoomReceipt({ url, isPdf: latest.receipt?.fileType === 'application/pdf' })
                          }
                        />
                        <p className="text-[11px] text-[var(--muted)] flex items-center justify-between">
                          <span>اترفع يوم: {formatArabicDateTime(latest.receipt.submittedAt)}</span>
                          <span className="tabular-nums">{formatFileSize(latest.receipt.fileSize)}</span>
                        </p>
                      </>
                    ) : (
                      <div className="h-36 rounded-xl border border-dashed border-[var(--border)] flex flex-col items-center justify-center gap-2 text-xs text-[var(--muted)]">
                        <span>لسه ما اترفعش إيصال للطلب ده.</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Automatic Verification Breakdown Card */}
              {latest?.verification && (
                <div className="p-5 rounded-2xl bg-[var(--canvas)] border border-[var(--border)] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]">
                    <div className="flex items-center gap-2">
                      <ScanSearch className="w-5 h-5 text-[var(--focus)]" />
                      <h2 className="font-bold text-base">نتيجة الفحص التلقائي للإيصال</h2>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                          latest.verification.verdict === 'matched'
                            ? 'bg-[#1D5421]/15 text-[#1D5421] dark:text-[var(--brand)]'
                            : latest.verification.verdict === 'mismatch'
                              ? 'bg-[var(--danger)]/15 text-[var(--danger)]'
                              : 'bg-[var(--warm)] text-[var(--text)] border border-[var(--border)]'
                        }`}
                      >
                        {latest.verification.verdict === 'matched'
                          ? 'مطابق تلقائي'
                          : latest.verification.verdict === 'mismatch'
                            ? 'مش مطابق'
                            : 'محتاج مراجعة'}
                      </span>
                      {latest.verification.aiStatus === 'ok' && (
                        <span className="text-xs text-[var(--muted)] tabular-nums">
                          الثقة: {latest.verification.confidence}%
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-sm text-[var(--text)] leading-relaxed">{latest.verification.summaryAr}</p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {[
                      { label: 'إيصال تحويل حقيقي', val: latest.verification.checks.isPaymentReceipt },
                      { label: 'صورة واضحة ومقروءة', val: latest.verification.checks.isReadable },
                      { label: 'سليم ومش متلاعب فيه', val: latest.verification.checks.looksAuthentic },
                      { label: 'المبلغ مظبوط', val: latest.verification.checks.amountMatches },
                      { label: 'الرقم المرجعي مظبوط', val: latest.verification.checks.referenceMatches },
                      { label: 'مش مكرر', val: latest.verification.checks.notDuplicate },
                      ...(latest.verification.checks.recipientMatches !== null
                        ? [{ label: 'الحساب اللي استلم مظبوط', val: latest.verification.checks.recipientMatches }]
                        : []),
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--paper)] border border-[var(--border)] text-xs font-medium"
                      >
                        {item.val === true ? (
                          <CheckCircle2 className="w-4 h-4 text-[#1D5421] dark:text-[var(--brand)] shrink-0" />
                        ) : item.val === false ? (
                          <XCircle className="w-4 h-4 text-[var(--danger)] shrink-0" />
                        ) : (
                          <Clock className="w-4 h-4 text-[var(--muted)] shrink-0" />
                        )}
                        <span className={item.val === false ? 'text-[var(--danger)]' : 'text-[var(--text)]'}>
                          {item.label}
                        </span>
                      </div>
                    ))}
                  </div>

                  {latest.verification.redFlags.length > 0 && (
                    <div className="p-3 rounded-xl bg-[var(--danger)]/10 border border-[var(--danger)]/25 space-y-1">
                      <p className="text-xs font-bold text-[var(--danger)]">ملاحظات طلعت في الفحص:</p>
                      <ul className="list-disc list-inside text-xs text-[var(--text)] space-y-0.5">
                        {latest.verification.redFlags.map((flag, i) => (
                          <li key={i}>{flag}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Strict State-Gated Actions (NO bypass to dashboard until approved!) */}
              <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-[var(--border)]">
                {isActive && statusData?.tenant && (
                  <Link
                    to={`/app/${statusData.tenant.tenantSlug}/dashboard`}
                    className={`${primaryBtnClass} min-h-[48px] px-6 text-base`}
                  >
                    <span>ادخل لوحة الجيم</span>
                    <ArrowLeft className="w-4 h-4" />
                  </Link>
                )}

                {!isActive && latest?.state === 'awaiting_transfer' && (
                  <Link to={`/onboarding/payment?orderId=${encodeURIComponent(latest.id)}`} className={primaryBtnClass}>
                    <span>كمّل الدفع وارفع السكرين</span>
                    <ArrowLeft className="w-4 h-4" />
                  </Link>
                )}

                {!isActive && latest?.state === 'rejected' && (
                  <Link to={`/onboarding/payment?orderId=${encodeURIComponent(latest.id)}`} className={primaryBtnClass}>
                    <span>ارفع سكرين الدفع تاني</span>
                    <ArrowLeft className="w-4 h-4" />
                  </Link>
                )}

                {(!latest || latest.state === 'awaiting_transfer' || latest.state === 'rejected' || isActive) && (
                  <Link to="/onboarding/package" className={secondaryBtnClass}>
                    {isActive ? 'جدّد أو غيّر الباقة' : 'غيّر الباقة'}
                  </Link>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <Modal open={Boolean(zoomReceipt)} title="معاينة سكرين التحويل" onClose={() => setZoomReceipt(null)} maxWidth="max-w-3xl">
        {zoomReceipt && (
          zoomReceipt.isPdf ? (
            <iframe
              src={zoomReceipt.url}
              title="ملف إيصال التحويل PDF"
              className="w-full h-[70vh] rounded-xl border border-[var(--border)] bg-white"
            />
          ) : (
            <img
              src={zoomReceipt.url}
              alt="معاينة كاملة لإيصال التحويل"
              className="w-full max-h-[75vh] object-contain rounded-xl border border-[var(--border)] bg-[var(--warm)]"
            />
          )
        )}
      </Modal>
    </div>
  );
}
