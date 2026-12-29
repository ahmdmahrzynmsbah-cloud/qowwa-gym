import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  RefreshCw,
  Bell,
  Wallet,
  CheckSquare,
  Snowflake,
  ChevronDown,
  ArrowLeft,
  Check,
  Menu,
  X,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark.tsx';
import { Dumbbell3DScene } from '../components/Dumbbell3DScene.tsx';
import { formatPiastresToEgp } from '../domain/money.ts';
import { getOnboardingRouteForMembership, useAuth } from '../contexts/AuthContext.tsx';
import {
  animateCounter,
  ensureGsapRegistered,
  gsap,
  prefersReducedMotion,
  ScrollTrigger,
} from '../lib/gsap-motion.ts';

interface SaasPackage {
  id: string;
  code: string;
  name: string;
  description: string;
  features: string[];
  days: number;
  priceCents: string;
  currency: string;
  featured: boolean;
}

const FEATURES = [
  {
    icon: Users,
    title: 'إدارة المشتركين',
    desc: 'ملف كامل لكل مشترك فيه القسم والفرع وسجل الاشتراكات والباقي عليه، وتقدر تدور عليه في ثانية.',
  },
  {
    icon: RefreshCw,
    title: 'تجديد أوتوماتيك',
    desc: 'بيحسبلك تاريخ البداية والنهاية لوحده بتوقيت القاهرة، وميسمحش بتداخل الفترات ولا يضيع الأسعار القديمة.',
  },
  {
    icon: Bell,
    title: 'تنبيهات المتابعة',
    desc: 'بيقولك مين اشتراكه قرب يخلص أو خلّص، وتقدر تبعتله على واتساب بضغطة واحدة.',
  },
  {
    icon: Wallet,
    title: 'الفلوس والإيصالات',
    desc: 'تحصيل كامل أو جزء من المبلغ، إيصالات جاهزة، واسترداد موثّق لصاحب الجيم — حساب مظبوط بالقرش.',
  },
  {
    icon: CheckSquare,
    title: 'تسجيل الحضور',
    desc: 'بيتأكد فورًا من صلاحية الاشتراك قبل ما المشترك يدخل، ويكشف المنتهي أو المجمّد وميسجلش مرتين في نفس اليوم.',
  },
  {
    icon: Snowflake,
    title: 'تجميد الاشتراكات',
    desc: 'تجميد ورجوع سهل وموثّق، ويرحّل الأيام الباقية أوتوماتيك ويحدّث تاريخ النهاية لوحده.',
  },
];

const STEPS = [
  { num: '01', title: 'افتح حساب للجيم', desc: 'سجّل في ثواني واكتب اسم الجيم والفرع الرئيسي.' },
  { num: '02', title: 'اختار باقتك', desc: 'اختار الباقة اللي تناسب حجم الجيم وعدد فروعك.' },
  { num: '03', title: 'حوّل وارفع الإيصال', desc: 'ارفع سكرين التحويل (إنستاباي أو فودافون كاش أو بنك) عشان يتراجع بسرعة.' },
  { num: '04', title: 'ابدأ شغل فورًا', desc: 'ضيف باقاتك والمشتركين وتابع فلوسك لحظة بلحظة.' },
];

const FAQS = [
  {
    q: 'النظام شغال بالجنيه المصري والدفع الجزئي؟',
    a: 'أكيد، كل الحسابات بالقروش بالجنيه المصري عشان ميبقاش فيه غلط في التقريب، وتقدر تحصل نص المبلغ وتسيب الباقي متسجل على المشترك عادي.',
  },
  {
    q: 'الريسبشن والكباتن يقدروا يدخلوا بصلاحيات مختلفة؟',
    a: 'أيوه طبعًا. صاحب الجيم بيشوف كل حاجة، الريسبشن بيشتغل على الفروع اللي انت محددها له بس، والكابتن بيشوف الحضور والمشتركين من غير ما يشوف الفلوس والإيرادات.',
  },
  {
    q: 'لو غيرت سعر باقة قديمة هيحصل إيه للمشتركين؟',
    a: 'الاشتراكات القديمة هتفضل بنفس اسمها ومدتها وسعرها زي ما كانت، والسعر الجديد بيتطبق على الاشتراكات الجديدة بس.',
  },
  {
    q: 'بيانات كل جيم منفصلة عن التاني؟',
    a: 'أكيد، كل جيم له حسابه وبياناته المعزولة تمامًا، ومحدش يقدر يشوف بيانات جيم تاني بأي شكل.',
  },
  {
    q: 'ينفع أطلع البيانات Excel أو CSV؟',
    a: 'أكيد، تقدر تحمل ملفات Excel أو CSV متظبطة للعربي وتشتغل على طول من غير لخبطة في الحروف.',
  },
];

type PreviewTab = 'overview' | 'members' | 'subscriptions';

const OFFICIAL_PACKAGES_FALLBACK: SaasPackage[] = [
  {
    id: 'starter_monthly',
    code: 'starter_monthly',
    name: 'الباقة الشهرية',
    description: 'مثالية لبداية منظمة لنادٍ أو فرع واحد',
    features: [
      'إدارة كاملة للمشتركين والاشتراكات',
      'تسجيل الحضور والمدفوعات والإيصالات',
      'تنبيهات الانتهاء والمستحقات',
      'تصدير CSV و Excel آمن',
    ],
    days: 30,
    priceCents: '30000',
    currency: 'EGP',
    featured: false,
  },
  {
    id: 'growth_quarterly',
    code: 'growth_quarterly',
    name: 'باقة 3 شهور',
    description: 'الأكثر طلبًا للأندية النشطة والباحثة عن توفير',
    features: [
      'كل مميزات الباقة الشهرية',
      'تقارير مالية وحضور متقدمة',
      'إدارة التجميد والخصومات والمرتجعات',
      'صلاحيات الموظفين والفروع',
      'أدوات الذكاء الاصطناعي والبحث الدلالي',
    ],
    days: 90,
    priceCents: '80000',
    currency: 'EGP',
    featured: true,
  },
  {
    id: 'annual_pro',
    code: 'annual_pro',
    name: 'الباقة السنوية',
    description: 'أفضل قيمة سنوية لنادٍ متعدد الفروع',
    features: [
      'كل مميزات باقة 3 شهور',
      'توفير أكثر من 22% سنويًا',
      'دعم فني وتدريب للفريق',
      'بوابة المشتركين الذاتية',
      'سجل تدقيق مالي وتشغيلي شامل',
    ],
    days: 365,
    priceCents: '280000',
    currency: 'EGP',
    featured: false,
  },
];

export function LandingPage() {
  const { user, memberships } = useAuth();
  const [packages, setPackages] = useState<SaasPackage[]>([]);
  const [pkgsLoading, setPkgsLoading] = useState(true);
  const [pkgsError, setPkgsError] = useState(false);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('overview');
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const pageRef = useRef<HTMLDivElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const previewPanelRef = useRef<HTMLDivElement>(null);
  const statPctRef = useRef<HTMLParagraphElement>(null);

  const loadPackages = async (attempt = 0) => {
    setPkgsLoading(true);
    setPkgsError(false);
    try {
      const res = await fetch('/api/public/packages', {
        headers: { Accept: 'application/json' },
      });
      const contentType = res.headers.get('content-type') ?? '';
      if (!res.ok || !contentType.includes('application/json')) {
        throw new Error('packages_unavailable');
      }
      const data = await res.json();
      const list = Array.isArray(data?.packages) ? data.packages : [];
      if (list.length === 0) {
        throw new Error('packages_empty');
      }
      setPackages(list);
    } catch {
      if (attempt < 1) {
        window.setTimeout(() => void loadPackages(attempt + 1), 600);
        return;
      }
      setPackages(OFFICIAL_PACKAGES_FALLBACK);
      setPkgsError(true);
    } finally {
      setPkgsLoading(false);
    }
  };

  useEffect(() => {
    void loadPackages();
  }, []);

  // Main GSAP hero, ambient float, scroll progress, magnetic buttons & ScrollTrigger reveals
  useEffect(() => {
    ensureGsapRegistered();
    const root = pageRef.current;
    if (!root || prefersReducedMotion()) return;

    const cleanups: Array<() => void> = [];
    const ctx = gsap.context(() => {
      // Sticky header scroll progress bar
      if (progressBarRef.current) {
        gsap.fromTo(
          progressBarRef.current,
          { scaleX: 0 },
          {
            scaleX: 1,
            ease: 'none',
            scrollTrigger: {
              trigger: root,
              start: 'top top',
              end: 'bottom bottom',
              scrub: 0.2,
            },
          },
        );
      }

      // Hero entrance timeline
      const heroTl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      heroTl
        .from('[data-gsap="hero-title"] > span', {
          y: 44,
          opacity: 0,
          duration: 0.85,
          stagger: 0.14,
          clearProps: 'transform,opacity',
        })
        .from(
          '[data-gsap="hero-copy"]',
          { y: 24, opacity: 0, duration: 0.7, clearProps: 'transform,opacity' },
          '-=0.5',
        )
        .from(
          '[data-gsap="hero-cta"] > *',
          { y: 20, opacity: 0, scale: 0.96, duration: 0.55, stagger: 0.1, clearProps: 'transform,opacity' },
          '-=0.45',
        )
        .from(
          '[data-gsap="hero-ring"]',
          { scale: 0.72, opacity: 0, duration: 1.05, stagger: 0.16, ease: 'power2.out', clearProps: 'transform,opacity' },
          '-=0.85',
        )
        .from(
          '[data-gsap~="hero-float"]',
          { y: 30, opacity: 0, scale: 0.9, duration: 0.75, stagger: 0.15, ease: 'back.out(1.4)', clearProps: 'transform,opacity' },
          '-=0.6',
        );

      // Gentle continuous ambient float on tilted metric cards + concentric rings
      gsap.to('[data-gsap~="hero-float-a"]', {
        y: -10,
        rotation: -1.5,
        duration: 2.9,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      });
      gsap.to('[data-gsap~="hero-float-b"]', {
        y: 11,
        rotation: 1.5,
        duration: 3.3,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      });

      // Hero scroll parallax depth
      gsap.to('[data-gsap="hero-rings-wrap"]', {
        yPercent: 16,
        ease: 'none',
        scrollTrigger: {
          trigger: '[data-gsap="hero-section"]',
          start: 'top top',
          end: 'bottom top',
          scrub: true,
        },
      });

      // Generic staggered section reveals
      gsap.utils.toArray<HTMLElement>('[data-gsap="reveal-group"]').forEach((group) => {
        const items = group.querySelectorAll('[data-gsap="reveal-item"]');
        if (items.length === 0) return;
        gsap.from(items, {
          y: 30,
          opacity: 0,
          duration: 0.72,
          stagger: 0.09,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: group,
            start: 'top 86%',
            once: true,
          },
        });
      });

      // Problem split directional cards
      const probLeft = root.querySelector('[data-gsap="problem-card-a"]');
      const probRight = root.querySelector('[data-gsap="problem-card-b"]');
      if (probLeft && probRight) {
        gsap.from(probLeft, {
          x: 28,
          opacity: 0,
          duration: 0.75,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          scrollTrigger: { trigger: probLeft, start: 'top 86%', once: true },
        });
        gsap.from(probRight, {
          x: -28,
          opacity: 0,
          duration: 0.75,
          delay: 0.1,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          scrollTrigger: { trigger: probRight, start: 'top 86%', once: true },
        });
      }

      // 100% stat count-up when scrolled into view
      if (statPctRef.current) {
        const el = statPctRef.current;
        ScrollTrigger.create({
          trigger: el,
          start: 'top 90%',
          once: true,
          onEnter: () => {
            animateCounter(el, 100, { suffix: '%', duration: 1.1 });
          },
        });
      }
    }, root);

    return () => {
      cleanups.forEach((fn) => fn());
      ctx.revert();
    };
  }, []);

  // Animate pricing cards once packages resolve & refresh ScrollTrigger positions safely
  useEffect(() => {
    if (pkgsLoading || packages.length === 0) return;
    ensureGsapRegistered();
    ScrollTrigger.refresh();
    if (prefersReducedMotion()) return;
    const pricingEl = pageRef.current?.querySelector('#pricing');
    if (!pricingEl) return;
    const rect = pricingEl.getBoundingClientRect();
    const alreadyInView = rect.top < window.innerHeight * 1.1;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        '[data-gsap="pricing-card"]',
        { y: 24, opacity: alreadyInView ? 0.35 : 0, scale: 0.98 },
        {
          y: 0,
          opacity: 1,
          scale: 1,
          duration: 0.55,
          stagger: 0.08,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          ...(alreadyInView
            ? {}
            : {
                scrollTrigger: {
                  trigger: '#pricing',
                  start: 'top 92%',
                  once: true,
                },
              }),
        },
      );
    }, pageRef);
    return () => ctx.revert();
  }, [pkgsLoading, packages.length]);

  // Smooth transition when switching product preview tabs
  useEffect(() => {
    if (!previewPanelRef.current || prefersReducedMotion()) return;
    gsap.fromTo(
      previewPanelRef.current,
      { y: 14, opacity: 0.3 },
      { y: 0, opacity: 1, duration: 0.38, ease: 'power2.out', clearProps: 'transform,opacity' },
    );
  }, [previewTab]);

  const appEntry = (() => {
    if (!user || memberships.length === 0) return '/signup';
    const activeGym = memberships.find((m) => m.active);
    if (activeGym) return `/app/${activeGym.tenantSlug}/dashboard`;
    return getOnboardingRouteForMembership(memberships[0]);
  })();

  return (
    <div ref={pageRef} className="min-h-screen bg-[var(--canvas)] text-[var(--text)]">
      {/* Sticky Lime Top Navigation */}
      <header className="sticky top-0 z-40 bg-[var(--brand)] border-b border-black/10">
        <div
          ref={progressBarRef}
          aria-hidden="true"
          className="absolute bottom-0 right-0 left-0 h-[2.5px] bg-[var(--ink)] origin-right pointer-events-none"
          style={{ transform: 'scaleX(0)' }}
        />
        <div className="max-w-[1440px] mx-auto px-4 md:px-10 h-16 flex items-center justify-between gap-6">
          <Link
            to="/"
            className="shrink-0 inline-flex transition-opacity duration-200 hover:opacity-90 active:scale-[0.96]"
            aria-label="الرئيسية"
          >
            <BrandMark tone="dark" />
          </Link>

          <nav className="hidden md:flex items-center gap-2 text-sm font-semibold text-[var(--on-brand)]">
            {[
              { href: '#features', label: 'المميزات' },
              { href: '#tour', label: 'جولة في النظام' },
              { href: '#pricing', label: 'الباقات' },
              { href: '#faq', label: 'الأسئلة الشائعة' },
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="nav-link-sweep px-3 py-2 rounded-lg hover:bg-black/[0.06] active:scale-[0.96] transition-colors duration-200 whitespace-nowrap shrink-0"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="hidden md:flex items-center gap-2.5 shrink-0">
            {user ? (
              <Link
                to={appEntry}
                className="px-5 py-2.5 rounded-lg bg-[var(--ink)] text-white text-sm font-semibold hover:bg-neutral-800 hover:shadow-md active:scale-[0.96] transition-colors duration-200 whitespace-nowrap shrink-0"
              >
                لوحة التحكم
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="nav-link-sweep px-4 py-2 rounded-lg text-sm font-semibold text-[var(--on-brand)] hover:bg-black/[0.06] active:scale-[0.96] transition-colors duration-200 whitespace-nowrap shrink-0"
                >
                  تسجيل الدخول
                </Link>
                <Link
                  to="/signup"
                  className="px-5 py-2.5 rounded-lg bg-[var(--ink)] text-white text-sm font-semibold hover:bg-neutral-800 hover:shadow-md active:scale-[0.96] transition-colors duration-200 whitespace-nowrap shrink-0"
                >
                  ابدأ دلوقتي
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden p-2 rounded-lg text-[var(--on-brand)] hover:bg-black/10 active:scale-90 transition-all duration-200"
            aria-label="القائمة"
          >
            {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden px-4 pb-4 space-y-2 border-t border-black/10 bg-[var(--brand)]">
            <a href="#features" onClick={() => setMobileMenuOpen(false)} className="block py-2 text-sm font-semibold text-[var(--on-brand)]">المميزات</a>
            <a href="#tour" onClick={() => setMobileMenuOpen(false)} className="block py-2 text-sm font-semibold text-[var(--on-brand)]">جولة في النظام</a>
            <a href="#pricing" onClick={() => setMobileMenuOpen(false)} className="block py-2 text-sm font-semibold text-[var(--on-brand)]">الباقات</a>
            <a href="#faq" onClick={() => setMobileMenuOpen(false)} className="block py-2 text-sm font-semibold text-[var(--on-brand)]">الأسئلة الشائعة</a>
            <div className="pt-2 flex gap-2">
              {user ? (
                <Link
                  to={appEntry}
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex-1 text-center py-2.5 rounded-lg bg-[var(--ink)] text-white text-sm font-semibold"
                >
                  لوحة التحكم
                </Link>
              ) : (
                <>
                  <Link to="/login" className="flex-1 text-center py-2.5 rounded-lg border border-black/25 text-sm font-semibold text-[var(--on-brand)]">
                    دخول
                  </Link>
                  <Link to="/signup" className="flex-1 text-center py-2.5 rounded-lg bg-[var(--ink)] text-white text-sm font-semibold">
                    ابدأ دلوقتي
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Lime Split Hero */}
      <section data-gsap="hero-section" className="bg-[var(--brand)] text-[var(--on-brand)] overflow-hidden">
        <div className="max-w-[1440px] mx-auto px-4 md:px-10 py-12 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-6">
            <h1
              data-gsap="hero-title"
              className="font-bold tracking-normal text-balance leading-[1.38] flex flex-col gap-1.5 sm:gap-2"
              style={{ fontSize: 'clamp(2.35rem, 5.2vw, 4.75rem)' }}
            >
              <span className="block">جيمك أقوى.</span>
              <span className="block">إدارتك أذكى.</span>
            </h1>
            <p data-gsap="hero-copy" className="text-base md:text-lg leading-relaxed text-[#262A10] max-w-xl">
              كل شغل الجيم في مكان واحد — المشتركين، الاشتراكات، التجديد، التجميد، الفلوس والحضور، بحسابات مظبوطة وصلاحيات لكل واحد في فريقك.
            </p>
            <div data-gsap="hero-cta" className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                to={appEntry}
                data-magnetic="true"
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-7 py-3 rounded-lg bg-[var(--ink)] text-white text-sm md:text-base font-semibold hover:bg-neutral-800 transition-colors whitespace-nowrap"
              >
                <span>ابدأ دلوقتي</span>
                <ArrowLeft className="w-4 h-4" />
              </Link>
              <a
                href="#tour"
                data-magnetic="true"
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-lg border-2 border-[var(--ink)] text-[var(--ink)] text-sm md:text-base font-semibold hover:bg-black/5 transition-colors whitespace-nowrap"
              >
                شوف جولة سريعة
              </a>
            </div>
          </div>

          <div className="lg:col-span-6 relative flex items-center justify-center">
            {/* Subtle decorative concentric rings */}
            <div data-gsap="hero-rings-wrap" className="absolute inset-0 flex items-center justify-center pointer-events-none" aria-hidden="true">
              <div data-gsap="hero-ring" className="w-[260px] h-[260px] sm:w-[340px] sm:h-[340px] rounded-full border border-black/10" />
              <div data-gsap="hero-ring" className="absolute w-[340px] h-[340px] sm:w-[440px] sm:h-[440px] rounded-full border border-black/[0.07]" />
            </div>

            <div className="relative z-10 w-full">
              <Dumbbell3DScene />
            </div>

            {/* Two subtle tilted reference cards */}
            <div data-gsap="hero-float hero-float-a" className="hidden sm:block absolute top-6 right-2 z-20 -rotate-3 bg-[var(--ink)] text-white rounded-xl p-3.5 overlay-shadow border border-white/10 min-w-[168px]">
              <p className="text-[11px] text-white/65">إيرادات الشهر (عرض)</p>
              <p className="text-xl font-bold tabular-nums mt-0.5 text-[var(--brand)]" dir="ltr">
                42,850 EGP
              </p>
            </div>
            <div data-gsap="hero-float hero-float-b" className="hidden sm:block absolute bottom-10 left-2 z-20 rotate-3 bg-white text-[#161810] rounded-xl p-3.5 overlay-shadow border border-black/10 min-w-[168px]">
              <p className="text-[11px] text-[#51594A]">تجديدات الأسبوع (عرض)</p>
              <p className="text-xl font-bold tabular-nums mt-0.5">28 مشترك</p>
            </div>
          </div>
        </div>
      </section>

      {/* Pale Lime Stats Strip */}
      <section className="bg-[var(--lime-soft)] border-y border-black/5">
        <div data-gsap="reveal-group" className="max-w-[1440px] mx-auto px-4 md:px-10 py-8 grid grid-cols-2 lg:grid-cols-4 gap-6 text-center">
          <div data-gsap="reveal-item">
            <p ref={statPctRef} className="text-2xl md:text-3xl font-bold tabular-nums text-[var(--on-brand)]">100%</p>
            <p className="text-sm text-[#393F1C] mt-1">عربي وسهل الاستخدام</p>
          </div>
          <div data-gsap="reveal-item">
            <p className="text-2xl md:text-3xl font-bold tabular-nums text-[var(--on-brand)]">صفر</p>
            <p className="text-sm text-[#393F1C] mt-1">غلطات في حسابات الفلوس</p>
          </div>
          <div data-gsap="reveal-item">
            <p className="text-2xl md:text-3xl font-bold tabular-nums text-[var(--on-brand)]">3 أدوار</p>
            <p className="text-sm text-[#393F1C] mt-1">صاحب جيم · ريسبشن · كابتن</p>
          </div>
          <div data-gsap="reveal-item">
            <p className="text-2xl md:text-3xl font-bold tabular-nums text-[var(--on-brand)]">توقيت القاهرة</p>
            <p className="text-sm text-[#393F1C] mt-1">مظبوط على يوم الجيم</p>
          </div>
        </div>
      </section>

      {/* Warm Problem Split */}
      <section className="bg-[var(--warm)] py-16 md:py-20">
        <div className="max-w-[1440px] mx-auto px-4 md:px-10 grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
          <div className="space-y-4">
            <h2 className="text-3xl md:text-4xl font-bold tracking-normal leading-[1.35] text-balance">
              سيبك من الدفاتر وشيتات الإكسيل المتفرقة
            </h2>
            <p className="text-base text-[var(--muted)] leading-relaxed max-w-xl">
              فلوس متأخرة بتضيع؟ اشتراكات بتخلص ومحدش واخد باله؟ أو لخبطة في مواعيد التجديد والتجميد؟ عملنالك قوّة عشان كل حساباتك وشغل الجيم يبقوا قدام عينك في شاشة واحدة.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div data-gsap="problem-card-a" className="p-6 rounded-2xl bg-[var(--paper)] border border-[var(--border)]">
              <p className="text-sm font-semibold text-[var(--danger)] mb-2">قبل ما تستخدم النظام</p>
              <ul className="space-y-2.5 text-sm text-[var(--muted)]">
                <li>• بتتابع الاشتراكات المنتهية بإيدك</li>
                <li>• لخبطة بين اللي اتدفع والباقي</li>
                <li>• الأسعار القديمة بتضيع</li>
                <li>• ناس بتدخل واشتراكها خلصان أو مجمّد</li>
              </ul>
            </div>
            <div data-gsap="problem-card-b" className="p-6 rounded-2xl bg-[var(--ink)] text-white border border-white/10">
              <p className="text-sm font-semibold text-[var(--brand)] mb-2">مع قوّة</p>
              <ul className="space-y-2.5 text-sm text-white/85">
                <li>• قائمة متابعة يومية واضحة</li>
                <li>• إيصالات وسجل فلوس متوثّق</li>
                <li>• كل اشتراك محتفظ بسعره القديم</li>
                <li>• كشف فوري على الاشتراك وقت الدخول</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Six Feature Cards */}
      <section id="features" className="py-16 md:py-24 max-w-[1440px] mx-auto px-4 md:px-10">
        <div className="max-w-2xl mb-12">
          <h2 className="text-3xl md:text-4xl font-bold tracking-normal leading-[1.35]">كل اللي الجيم محتاجه عشان يمشي مظبوط</h2>
          <p className="mt-3 text-base text-[var(--muted)]">
            أدوات مربوطة ببعض بتحفظ أرقامك وشغلك وتريح دماغك طول الوقت.
          </p>
        </div>
        <div data-gsap="reveal-group" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {FEATURES.map((f) => {
            const Icon = f.icon;
            return (
              <div
                key={f.title}
                data-gsap="reveal-item"
                className="p-6 rounded-2xl bg-[var(--paper)] border border-[var(--border)] hover:border-[var(--focus)]/40 hover:-translate-y-1 hover:shadow-md transition-all duration-300"
              >
                <div className="w-11 h-11 rounded-xl bg-[var(--lime-soft)] flex items-center justify-center text-[var(--on-brand)] mb-4">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-semibold mb-2">{f.title}</h3>
                <p className="text-sm text-[var(--muted)] leading-relaxed">{f.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Black Product Preview with Interactive Tabs */}
      <section id="tour" className="bg-[var(--ink)] text-white py-16 md:py-24">
        <div className="max-w-[1440px] mx-auto px-4 md:px-10">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
            <div>
              <h2 className="text-3xl md:text-4xl font-bold tracking-normal leading-[1.35]">خد جولة سريعة جوّه النظام</h2>
              <p className="mt-2 text-sm text-white/65">
                دي أرقام للعرض بس عشان تشوف الشكل — جوه حسابك كل البيانات حقيقية ومتوصلة بجيمك.
              </p>
            </div>
            <div role="tablist" aria-label="تبويبات معاينة النظام" className="inline-flex p-1 rounded-xl bg-white/10">
              {(
                [
                  { id: 'overview', label: 'نظرة عامة' },
                  { id: 'members', label: 'المشتركون' },
                  { id: 'subscriptions', label: 'الاشتراكات' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={previewTab === tab.id}
                  onClick={() => setPreviewTab(tab.id)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap ${
                    previewTab === tab.id
                      ? 'bg-[var(--brand)] text-[var(--on-brand)] font-semibold'
                      : 'text-white/75 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-[#14160F] border border-white/10 p-6 md:p-8">
            <div className="flex items-center justify-between border-b border-white/10 pb-4 mb-6">
              <span className="text-sm font-semibold text-white">
                {previewTab === 'overview'
                  ? 'كل التفاصيل، في مكان واحد.'
                  : previewTab === 'members'
                    ? 'قائمة المشتركين'
                    : 'سجل الاشتراكات'}
              </span>
              <span className="text-xs text-white/55">بيانات عرض توضيحية</span>
            </div>

            <div ref={previewPanelRef}>
            {previewTab === 'overview' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: 'المشتركون النشطون', value: '184', highlight: false },
                  { label: 'إيرادات الشهر', value: '42,850 ج.م', highlight: true },
                  { label: 'حضور اليوم', value: '63', highlight: false },
                  { label: 'إجمالي المستحقات', value: '6,400 ج.م', highlight: false },
                ].map((k) => (
                  <div
                    key={k.label}
                    className={`p-5 rounded-xl border ${
                      k.highlight ? 'bg-[#1A1A1A] border-[var(--brand)]/40' : 'bg-[#1C2015] border-white/10'
                    }`}
                  >
                    <p className="text-xs text-white/60">{k.label}</p>
                    <p className={`text-2xl font-bold tabular-nums mt-2 ${k.highlight ? 'text-[var(--brand)]' : 'text-white'}`}>
                      {k.value}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {previewTab === 'members' && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead className="text-xs text-white/55 border-b border-white/10">
                    <tr>
                      <th className="py-3 px-3">المشترك</th>
                      <th className="py-3 px-3">القسم</th>
                      <th className="py-3 px-3">الباقة</th>
                      <th className="py-3 px-3">الحالة</th>
                      <th className="py-3 px-3">المتبقي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {[
                      { n: 'مشترك توضيحي 1', d: 'الرجال', p: 'شهري شامل', s: 'نشط', r: '0 ج.م' },
                      { n: 'مشترك توضيحي 2', d: 'الحريم', p: '3 شهور بلس', s: 'قريب الانتهاء', r: '250 ج.م' },
                      { n: 'مشترك توضيحي 3', d: 'الرجال', p: 'سنوي VIP', s: 'مجمّد', r: '0 ج.م' },
                    ].map((row) => (
                      <tr key={row.n}>
                        <td className="py-3 px-3 font-medium">{row.n}</td>
                        <td className="py-3 px-3 text-white/75">{row.d}</td>
                        <td className="py-3 px-3 text-white/75">{row.p}</td>
                        <td className="py-3 px-3 text-[var(--brand)]">{row.s}</td>
                        <td className="py-3 px-3 tabular-nums">{row.r}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {previewTab === 'subscriptions' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[
                  { plan: 'شهري شامل', span: '01/12/2026 — 31/12/2026', total: '500 ج.م', due: '0 ج.م' },
                  { plan: '3 شهور بلس', span: '15/11/2026 — 14/02/2027', total: '1,350 ج.م', due: '350 ج.م' },
                  { plan: 'سنوي VIP', span: '01/09/2026 — 31/08/2027', total: '4,800 ج.م', due: '0 ج.م' },
                ].map((s) => (
                  <div key={s.plan} className="p-5 rounded-xl bg-[#1C2015] border border-white/10 space-y-2">
                    <p className="font-semibold">{s.plan}</p>
                    <p className="text-xs text-white/60 tabular-nums" dir="ltr">
                      {s.span}
                    </p>
                    <div className="pt-2 flex items-center justify-between text-sm border-t border-white/10">
                      <span>الإجمالي: {s.total}</span>
                      <span className="text-[var(--brand)]">المتبقي: {s.due}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            </div>
          </div>
        </div>
      </section>

      {/* Lime Text Band */}
      <section className="bg-[var(--brand)] text-[var(--on-brand)] py-12">
        <div className="max-w-[1440px] mx-auto px-4 md:px-10 flex flex-col md:flex-row items-center justify-between gap-6">
          <p className="text-2xl md:text-3xl font-bold tracking-normal leading-[1.4] text-balance">
            كل تجديد، كل دفعة، كل دخول متسجل ومظبوط ومحمي بالكامل.
          </p>
          <Link
            to="/signup"
            className="px-6 py-3 rounded-lg bg-[var(--ink)] text-white text-sm font-semibold hover:bg-neutral-800 transition whitespace-nowrap shrink-0"
          >
            افتح حساب لجيمك دلوقتي
          </Link>
        </div>
      </section>

      {/* Four Setup Steps */}
      <section className="py-16 md:py-24 max-w-[1440px] mx-auto px-4 md:px-10">
        <h2 className="text-3xl md:text-4xl font-bold tracking-normal leading-[1.35] mb-12">ابدأ في 4 خطوات بسيطة</h2>
        <div data-gsap="reveal-group" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {STEPS.map((st) => (
            <div key={st.num} data-gsap="reveal-item" className="p-6 rounded-2xl bg-[var(--paper)] border border-[var(--border)] hover:-translate-y-1 transition-transform duration-300">
              <span className="text-2xl font-bold tabular-nums text-[var(--chart-line)]">{st.num}.</span>
              <h3 className="text-lg font-semibold mt-3 mb-2">{st.title}</h3>
              <p className="text-sm text-[var(--muted)] leading-relaxed">{st.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Live SaaS Pricing Cards (from PostgreSQL) */}
      <section id="pricing" className="bg-[var(--warm)] py-16 md:py-24">
        <div className="max-w-[1440px] mx-auto px-4 md:px-10">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <img
              src="/assets/aistudio/wired-lineal-298-coins-hover-jump_bc1b5422.gif"
              alt=""
              aria-hidden="true"
              className="w-14 h-14 object-contain mx-auto mb-3"
            />
            <h2 className="text-3xl md:text-4xl font-bold tracking-normal leading-[1.35]">باقات واضحة لجيمك</h2>
            <p className="mt-3 text-base text-[var(--muted)]">
              اختار المدة اللي تناسبك — من غير أي رسوم مستخبية.
            </p>
          </div>

          {pkgsLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-80 rounded-2xl skeleton-pulse" />
              ))}
            </div>
          ) : (
            <div className="space-y-6">
              {pkgsError && (
                <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-[var(--muted)]">
                  <span>دي الباقات الرسمية المتاحة حالياً (السيرفر غير متصل مؤقتاً).</span>
                  <button
                    type="button"
                    onClick={() => void loadPackages()}
                    className="inline-flex items-center gap-1.5 font-semibold text-[var(--text)] underline underline-offset-4 hover:opacity-80"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>إعادة المحاولة</span>
                  </button>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
                {packages.map((pkg) => (
                  <div
                    key={pkg.id}
                    data-gsap="pricing-card"
                    className={`flex flex-col p-7 rounded-2xl border hover:-translate-y-1 transition-transform duration-300 ${
                      pkg.featured
                        ? 'bg-[var(--revenue-card)] text-white border-[var(--brand)]/40'
                        : 'bg-[var(--paper)] text-[var(--text)] border-[var(--border)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-xl font-bold">{pkg.name}</h3>
                      {pkg.featured && (
                        <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--brand)] text-[var(--on-brand)]">
                          الأكثر اختيارًا
                        </span>
                      )}
                    </div>
                    <p className={`mt-2 text-sm ${pkg.featured ? 'text-white/70' : 'text-[var(--muted)]'}`}>
                      {pkg.description}
                    </p>
                    <div className="mt-6 pb-6 border-b border-current/10">
                      <span className={`text-4xl font-bold tabular-nums ${pkg.featured ? 'text-[var(--brand)]' : ''}`}>
                        {formatPiastresToEgp(pkg.priceCents, false)}
                      </span>
                      <span className={`mr-2 text-sm ${pkg.featured ? 'text-white/70' : 'text-[var(--muted)]'}`}>
                        ج.م / {pkg.days} يوم
                      </span>
                    </div>
                    <ul className="mt-6 space-y-3 text-sm flex-1">
                      {pkg.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2.5">
                          <Check className={`w-4 h-4 mt-0.5 shrink-0 ${pkg.featured ? 'text-[var(--brand)]' : 'text-[var(--chart-line)]'}`} />
                          <span className={pkg.featured ? 'text-white/90' : ''}>{feat}</span>
                        </li>
                      ))}
                    </ul>
                    <Link
                      to={`/signup?package=${encodeURIComponent(pkg.code)}`}
                      className={`mt-8 w-full text-center py-3 rounded-lg text-sm font-semibold transition ${
                        pkg.featured
                          ? 'bg-[var(--brand)] text-[var(--on-brand)] hover:brightness-95'
                          : 'bg-[var(--ink)] text-white hover:bg-neutral-800'
                      }`}
                    >
                      ابدأ بالباقة دي
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Accessible FAQ Accordion */}
      <section id="faq" className="py-16 md:py-24 max-w-4xl mx-auto px-4 md:px-10">
        <h2 className="text-3xl md:text-4xl font-bold tracking-normal leading-[1.35] text-center mb-10">الأسئلة الشائعة</h2>
        <div className="space-y-3">
          {FAQS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div
                key={item.q}
                className="rounded-xl bg-[var(--paper)] border border-[var(--border)] overflow-hidden"
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="w-full flex items-center justify-between gap-4 px-5 py-4 text-right font-semibold text-base hover:bg-[var(--row-hover)] transition-colors"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`w-5 h-5 shrink-0 text-[var(--muted)] transition-transform duration-200 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 pb-5 pt-1 text-sm text-[var(--muted)] leading-relaxed border-t border-[var(--border)]/60">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Black Grid-Textured CTA */}
      <section className="bg-[var(--ink)] hero-grid-texture text-white py-20">
        <div className="max-w-3xl mx-auto px-4 text-center space-y-6">
          <h2 className="text-3xl md:text-5xl font-bold tracking-normal leading-[1.38] text-balance">
            جاهز ترتّب شغل الجيم؟
          </h2>
          <p className="text-base text-white/75 max-w-xl mx-auto">
            افتح حساب للجيم دلوقتي وسجّل المشتركين والاشتراكات والفلوس من أي موبايل أو كمبيوتر.
          </p>
          <div className="pt-2">
            <Link
              to="/signup"
              data-magnetic="true"
              className="inline-flex items-center justify-center gap-2 min-h-[48px] px-8 py-3.5 rounded-lg bg-[var(--brand)] text-[var(--on-brand)] text-base font-bold hover:brightness-95 transition-colors"
            >
              ابدأ دلوقتي
              <ArrowLeft className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="bg-[#0A0A0A] text-white/70 border-t border-white/10 py-10">
        <div className="max-w-[1440px] mx-auto px-4 md:px-10 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm">
          <BrandMark tone="light" size="sm" />
          <div className="flex items-center gap-6">
            <a href="#features" className="hover:text-white transition">المميزات</a>
            <a href="#pricing" className="hover:text-white transition">الباقات</a>
            <Link to="/login" className="hover:text-white transition">تسجيل الدخول</Link>
          </div>
          <div className="flex flex-col sm:items-end items-center gap-1 text-xs text-white/50">
            <p>© {new Date().getFullYear()} قوّة — جميع الحقوق محفوظة</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
