import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldCheck, ArrowRight, CheckCircle2, Building2, User, Lock, GitBranch, ArrowLeft } from 'lucide-react';
import { BrandMark } from '../components/BrandMark.tsx';
import { OnboardingStepper } from '../components/OnboardingStepper.tsx';
import { getOnboardingRouteForMembership, useAuth } from '../contexts/AuthContext.tsx';
import { authFetch } from '../lib/firebase.ts';
import { inputClass, labelClass, primaryBtnClass, ErrorBanner } from '../components/UiPrimitives.tsx';

function AuthShell({
  title,
  subtitle,
  wide = false,
  topSlot,
  children,
}: {
  title: string;
  subtitle: string;
  wide?: boolean;
  topSlot?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[var(--warm)]">
      {/* Right Brand Panel on Desktop (appears second on mobile so form is first!) */}
      <aside className="order-2 lg:order-1 lg:col-span-5 bg-[var(--ink)] hero-grid-texture text-white p-8 lg:p-12 xl:p-14 flex flex-col justify-between lg:sticky lg:top-0 lg:h-screen">
        <div>
          <Link to="/" className="inline-block">
            <BrandMark tone="lime" size="lg" />
          </Link>
          <h2 className="mt-8 lg:mt-10 text-2xl sm:text-3xl xl:text-4xl font-bold tracking-normal leading-[1.42] text-balance">
            كل شغل جيمك في مكان واحد من أول اشتراك لآخر إيصال.
          </h2>
          <p className="mt-3.5 text-sm lg:text-base text-white/70 leading-relaxed max-w-md">
            تابع المشتركين الشغّالين، التجديد، التجميد، الحضور، والتحصيل الجزئي لحظة بلحظة
            وبدقة في الفلوس بتوقيت القاهرة.
          </p>

          <ul className="mt-8 space-y-3.5 text-sm text-white/85">
            {[
              'جهّز الجيم والفرع الأول وباقاتك في دقيقتين',
              'حسابات مظبوطة بالقروش من غير أي لخبطة',
              'كله بالعربي مع فروع وصلاحيات واضحة لكل الفريق',
            ].map((point) => (
              <li key={point} className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[var(--brand)] shrink-0 mt-0.5" />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-8 pt-6 border-t border-white/10 space-y-2.5 text-sm text-white/75">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[var(--brand)] shrink-0" />
            <span>دخول محمي وبيانات كل جيم معزولة لوحدها</span>
          </div>
          <p className="text-xs text-white/45 leading-relaxed">
            بيانات دخولك متشفّرة بالكامل ومفيش حد يقدر يشوفها أو يدخل عليها من غير صلاحية.
          </p>
        </div>
      </aside>

      {/* Left Form Panel on Desktop (first on mobile) */}
      <main className="order-1 lg:order-2 lg:col-span-7 flex flex-col justify-center px-4 py-6 sm:px-8 lg:px-12 xl:px-16">
        <div className={`w-full ${wide ? 'max-w-xl' : 'max-w-md'} mx-auto`}>
          <div className="flex items-center justify-between mb-4">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[var(--muted)] hover:text-[var(--text)] transition"
            >
              <ArrowRight className="w-4 h-4" />
              <span>ارجع للرئيسية</span>
            </Link>
            {wide && (
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--lime-soft)] text-[var(--on-brand)]">
                الخطوة 1 من 4
              </span>
            )}
          </div>

          <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 shadow-sm">
            {topSlot && (
              <div className="pb-6 mb-6 border-b border-[var(--border)]">
                {topSlot}
              </div>
            )}

            <h1 className="text-xl sm:text-2xl font-bold tracking-normal leading-[1.38]">{title}</h1>
            <p className="mt-1 text-sm text-[var(--muted)]">{subtitle}</p>
            <div className="mt-5">{children}</div>
          </div>
        </div>
      </main>
    </div>
  );
}

export function LoginPage() {
  const { signInGoogle, refreshMe, setPlatformSession } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [credBusy, setCredBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCredentialsLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('اكتب اسم المستخدم والباسورد.');
      return;
    }
    setCredBusy(true);
    try {
      const res = await fetch('/api/platform/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok || !data.token) {
        setError(data.error ?? 'اسم المستخدم أو الباسورد مش مظبوط.');
        return;
      }
      setPlatformSession(data.token, data.username);
      navigate('/platform/billing', { replace: true });
    } catch {
      setError('مش قادرين ندخلك دلوقتي. جرّب كمان مرة.');
    } finally {
      setCredBusy(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError(null);
    setBusy(true);
    try {
      await signInGoogle();
      const res = await authFetch('/api/me');
      const data = await res.json();
      await refreshMe();
      if (data.memberships?.length > 0) {
        const activeGym = data.memberships.find((m: any) => m.active);
        if (activeGym) {
          navigate(`/app/${activeGym.tenantSlug}/dashboard`);
        } else {
          navigate(getOnboardingRouteForMembership(data.memberships[0]));
        }
      } else if (data.portalMemberships?.length > 0) {
        navigate(`/portal/${data.portalMemberships[0].tenantSlug}`);
      } else {
        navigate('/signup');
      }
    } catch {
      setError('مش قادرين ندخلك دلوقتي. اتأكد إنك سامح بالنوافذ المنبثقة وجرّب تاني.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="سجّل دخول"
      subtitle="ادخل على لوحة الجيم بتاعك أو بوابة المشتركين"
    >
      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} />
        </div>
      )}

      <form onSubmit={handleCredentialsLogin} className="space-y-3.5">
        <div className="group">
          <label htmlFor="loginUsername" className={labelClass}>اسم المستخدم</label>
          <div className="relative">
            <User className="w-4 h-4 text-[var(--muted)] group-focus-within:text-[var(--text)] dark:group-focus-within:text-[var(--brand)] transition-colors absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="loginUsername"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="اكتب اسم المستخدم"
              className={`${inputClass} pr-10`}
            />
          </div>
        </div>

        <div className="group">
          <label htmlFor="loginPassword" className={labelClass}>الباسورد</label>
          <div className="relative">
            <Lock className="w-4 h-4 text-[var(--muted)] group-focus-within:text-[var(--text)] dark:group-focus-within:text-[var(--brand)] transition-colors absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="loginPassword"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="اكتب الباسورد"
              className={`${inputClass} pr-10`}
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={credBusy || busy}
          className={`${primaryBtnClass} w-full`}
        >
          {credBusy ? 'بنتأكد...' : 'ادخل'}
        </button>
      </form>

      <div className="my-5 flex items-center gap-3 text-xs text-[var(--muted)]">
        <span className="h-px flex-1 bg-[var(--border)]" />
        <span>أو</span>
        <span className="h-px flex-1 bg-[var(--border)]" />
      </div>

      <button
        type="button"
        onClick={handleGoogleLogin}
        disabled={busy || credBusy}
        className="w-full min-h-[44px] px-4 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--warm)] text-sm font-semibold text-[var(--text)] transition disabled:opacity-60"
      >
        {busy ? 'بندخلك...' : 'كمّل بحساب Google'}
      </button>

      <div className="mt-6 pt-5 border-t border-[var(--border)] flex flex-col gap-2 text-sm text-center text-[var(--muted)]">
        <Link to="/forgot-password" className="hover:text-[var(--text)] underline-offset-4 hover:underline">
          نسيت بيانات الدخول؟
        </Link>
        <p>
          جيم جديد؟{' '}
          <Link to="/signup" className="font-semibold text-[var(--text)] hover:underline underline-offset-4">
            افتح حساب جديد
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}

export function SignupPage() {
  const { user, memberships, signInGoogle, refreshMe } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const selectedPkg = searchParams.get('package') ?? '';

  const [gymName, setGymName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [branchName, setBranchName] = useState('الفرع الرئيسي');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreateGym = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!gymName.trim() || gymName.trim().length < 2) {
      setError('اكتب اسم الجيم (حرفين على الأقل).');
      return;
    }
    if (!ownerName.trim() || ownerName.trim().length < 2) {
      setError('اكتب اسم صاحب الجيم بالكامل.');
      return;
    }
    const cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.length < 9 || cleanPhone.length > 12) {
      setError('اكتب رقم موبايل مصري صح عشان نتواصل معاك ونأكد التفعيل.');
      return;
    }
    setBusy(true);
    try {
      if (!user) {
        await signInGoogle();
      }
      const res = await authFetch('/api/tenants', {
        method: 'POST',
        body: JSON.stringify({
          gymName: gymName.trim(),
          ownerName: ownerName.trim(),
          phone: phone.trim(),
          branchName: branchName.trim() || 'الفرع الرئيسي',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'معرفناش نعمل الحساب.');
      await refreshMe();
      if (selectedPkg) {
        navigate(`/onboarding/package?code=${encodeURIComponent(selectedPkg)}`);
      } else {
        navigate(`/onboarding/package`);
      }
    } catch (err: any) {
      setError(err?.message ?? 'معرفناش نكمّل التسجيل.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      wide
      title="افتح حساب الجيم"
      subtitle="اكتب بياناتك الأول، وبعدها اختار الباقة وحوّل وارفع الإيصال عشان يتفعّل."
      topSlot={<OnboardingStepper currentStep={1} />}
    >
      {memberships.length > 0 && (
        <div
          className={`mb-5 p-3.5 rounded-xl border text-xs sm:text-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
            memberships[0].active
              ? 'bg-[var(--lime-soft)]/50 border-[var(--border)]'
              : 'bg-amber-500/10 border-amber-500/30'
          }`}
        >
          <span>
            {memberships[0].active ? (
              <>عندك جيم شغّال فعلاً: <strong>{memberships[0].tenantName}</strong></>
            ) : (
              <>عندك جيم لسه بتسجّله: <strong>{memberships[0].tenantName}</strong> — كمّل الدفع والتفعيل عشان تفتح اللوحة.</>
            )}
          </span>
          <Link
            to={memberships[0].active ? `/app/${memberships[0].tenantSlug}/dashboard` : getOnboardingRouteForMembership(memberships[0])}
            className="font-bold underline whitespace-nowrap shrink-0"
          >
            {memberships[0].active ? 'افتح اللوحة' : 'كمّل الخطوات'}
          </Link>
        </div>
      )}

      {error && (
        <div className="mb-4">
          <ErrorBanner message={error} />
        </div>
      )}

      <form onSubmit={handleCreateGym} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="group">
            <label htmlFor="gymName" className={labelClass}>اسم الجيم *</label>
            <div className="relative">
              <Building2 className="w-4 h-4 text-[var(--muted)] group-focus-within:text-[var(--text)] dark:group-focus-within:text-[var(--brand)] transition-colors absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="gymName"
                type="text"
                required
                value={gymName}
                onChange={(e) => setGymName(e.target.value)}
                placeholder="مثلاً: جيم النيل"
                className={`${inputClass} pr-10`}
              />
            </div>
          </div>

          <div className="group">
            <label htmlFor="ownerName" className={labelClass}>اسم صاحب الجيم *</label>
            <div className="relative">
              <User className="w-4 h-4 text-[var(--muted)] group-focus-within:text-[var(--text)] dark:group-focus-within:text-[var(--brand)] transition-colors absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="ownerName"
                type="text"
                required
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="اسمك الكامل"
                className={`${inputClass} pr-10`}
              />
            </div>
          </div>

          <div className="group">
            <label htmlFor="phone" className={labelClass}>رقم الموبايل (واتساب) *</label>
            <div className="flex h-11 rounded-lg border border-[var(--border)] bg-[var(--paper)] overflow-hidden hover:border-[var(--muted)]/40 focus-within:border-[var(--ink)] focus-within:ring-[3px] focus-within:ring-[var(--brand)]/35 dark:focus-within:border-[var(--brand)] dark:focus-within:ring-[var(--brand)]/20 transition-all duration-150" dir="ltr">
              <span className="inline-flex items-center px-3 bg-[var(--warm)] border-r border-[var(--border)] text-xs font-semibold text-[var(--muted)] group-focus-within:text-[var(--text)] dark:group-focus-within:text-[var(--brand)] transition-colors select-none tabular-nums">
                +20
              </span>
              <input
                id="phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01012345678"
                className="flex-1 min-w-0 px-3 bg-transparent text-sm text-[var(--text)] placeholder:text-[var(--muted)]/60 focus:outline-none tabular-nums caret-[var(--ink)] dark:caret-[var(--brand)]"
              />
            </div>
          </div>

          <div className="group">
            <label htmlFor="branchName" className={labelClass}>اسم الفرع الرئيسي</label>
            <div className="relative">
              <GitBranch className="w-4 h-4 text-[var(--muted)] group-focus-within:text-[var(--text)] dark:group-focus-within:text-[var(--brand)] transition-colors absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="branchName"
                type="text"
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                className={`${inputClass} pr-10`}
              />
            </div>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-[var(--warm)] border border-[var(--border)] flex items-start gap-2.5 text-xs text-[var(--muted)] leading-relaxed">
          <ShieldCheck className="w-4 h-4 text-[var(--focus)] shrink-0 mt-0.5" />
          <span>
            {user ? (
              <>
                الجيم هيترابط مباشرة بحسابك (<bdi dir="ltr" className="font-medium text-[var(--text)]">{user.email}</bdi>).
              </>
            ) : (
              'لما تضغط متابعة هتفتحلك نافذة Google عشان تأكد حسابك بأمان من غير ما تعمل باسورد جديد.'
            )}
          </span>
        </div>

        <button type="submit" disabled={busy} className={`${primaryBtnClass} w-full`}>
          <span>{busy ? 'بنعمل الجيم...' : 'كمّل واختار الباقة'}</span>
          {!busy && <ArrowLeft className="w-4 h-4" />}
        </button>
      </form>

      <p className="mt-5 pt-4 border-t border-[var(--border)] text-sm text-center text-[var(--muted)]">
        عندك حساب قبل كده؟{' '}
        <Link to="/login" className="font-semibold text-[var(--text)] hover:underline underline-offset-4">
          سجّل دخول
        </Link>
      </p>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  return (
    <AuthShell
      title="رجّع دخولك"
      subtitle="حسابك متأمّن عن طريق Google"
    >
      <p className="text-sm text-[var(--muted)] leading-relaxed mb-6">
        الدخول عندنا بيتم عن طريق حساب Google، عشان كده مفيش باسورد متسجّل على السيرفر.
        لو نسيت الباسورد غيّره من Google وبعدها ارجع سجّل دخول تاني.
      </p>
      <Link to="/login" className={`${primaryBtnClass} w-full`}>
        ارجع لتسجيل الدخول
      </Link>
    </AuthShell>
  );
}
