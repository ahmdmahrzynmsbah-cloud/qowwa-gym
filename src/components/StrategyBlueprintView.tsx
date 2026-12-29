import { useEffect, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import {
  Target,
  TrendingUp,
  Store,
  Tag,
  MessageCircle,
  Copy,
  Check,
  AlertTriangle,
  ExternalLink,
  CheckCircle2,
  Sparkles,
  Users,
  Wallet,
  CalendarDays,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { exportElementToPdf } from '../lib/pdf-export.ts';
import { ensureGsapRegistered, gsap, prefersReducedMotion } from '../lib/gsap-motion.ts';

export interface StrategyPlan {
  title: string;
  summary: string;
  gymSnapshot: string;
  marketAnalysis: {
    demandTrends: string;
    competitorGap: string;
    pricingInsight: string;
    targetAudience: string;
  };
  kpis: Array<{
    label: string;
    current: string;
    target: string;
    tip: string;
  }>;
  offers: Array<{
    name: string;
    priceEgp: number;
    duration: string;
    hook: string;
    target: string;
    whyItWorks: string;
  }>;
  roadmap: Array<{
    phase: string;
    timeframe: string;
    title: string;
    goal: string;
    actions: string[];
    kpi: string;
  }>;
  growthChart: Array<{
    label: string;
    members: number;
    revenueEgp: number;
  }>;
  whatsappTemplates: Array<{
    title: string;
    audience: string;
    message: string;
  }>;
  risks: Array<{
    risk: string;
    fix: string;
  }>;
}

export interface GroundedSource {
  url: string;
  title?: string;
}

export interface LiveGymStats {
  gymName: string;
  totalMembers: number;
  activeMembers: number;
  expiringMembers: number;
  expiredMembers: number;
  frozenMembers: number;
  monthRevenueEgp: number;
  plansCount: number;
}

interface StrategyBlueprintViewProps {
  plan: StrategyPlan;
  sources: GroundedSource[];
  gymStats: LiveGymStats | null;
  marketNotes?: string | null;
}

export function StrategyBlueprintView({
  plan,
  sources,
  gymStats,
  marketNotes,
}: StrategyBlueprintViewProps) {
  const [checkedActions, setCheckedActions] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const blueprintRef = useRef<HTMLDivElement>(null);

  const handleDownloadPdf = async () => {
    if (!blueprintRef.current || pdfBusy) return;
    setPdfBusy(true);
    setPdfError(null);
    try {
      const slug = (gymStats?.gymName || 'qowwa')
        .trim()
        .replace(/\s+/g, '-')
        .slice(0, 24);
      const today = new Date().toISOString().slice(0, 10);
      await exportElementToPdf(blueprintRef.current, `qowwa-plan-${slug}-${today}.pdf`, {
        title: plan.title,
        subtitle: plan.summary,
        categoryLabel: 'خطة نمو استراتيجية وتحليل سوق',
        gymName: gymStats?.gymName || 'إدارة الجيم',
        periodLabel: today,
        preparedBy: 'مستشار النمو — نظام قوّة',
      });
    } catch (err: any) {
      setPdfError(err?.message ?? 'معرفناش ننزّل ملف PDF.');
    } finally {
      setPdfBusy(false);
    }
  };

  const toggleAction = (key: string) => {
    setCheckedActions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2200);
    } catch {
      // clipboard fallback ignored
    }
  };

  const buildPlainTextPlan = () => {
    const lines: string[] = [
      `خطة: ${plan.title}`,
      `${plan.summary}`,
      '',
      '— وضع الجيم الحالي —',
      plan.gymSnapshot,
      '',
      '— تحليل السوق المصري —',
      `• توجهات الطلب: ${plan.marketAnalysis.demandTrends}`,
      `• فجوة المنافسين: ${plan.marketAnalysis.competitorGap}`,
      `• التسعير: ${plan.marketAnalysis.pricingInsight}`,
      `• الجمهور المستهدف: ${plan.marketAnalysis.targetAudience}`,
      '',
      '— العروض والباقات المقترحة —',
      ...plan.offers.map(
        (o) => `• ${o.name} (${o.priceEgp} ج.م / ${o.duration}): ${o.hook} — ${o.whyItWorks}`,
      ),
      '',
      '— خريطة التنفيذ —',
      ...plan.roadmap.flatMap((r) => [
        `${r.phase} (${r.timeframe}): ${r.title} — الهدف: ${r.goal}`,
        ...r.actions.map((a) => `  - ${a}`),
        `  مقياس النجاح: ${r.kpi}`,
      ]),
      '',
      '— رسائل واتساب جاهزة —',
      ...plan.whatsappTemplates.flatMap((w) => [`[${w.title} - ${w.audience}]`, w.message, '']),
    ];
    return lines.join('\n');
  };

  const totalActions = plan.roadmap.reduce((acc, r) => acc + (r.actions?.length ?? 0), 0);
  const doneActions = Object.values(checkedActions).filter(Boolean).length;
  const progressPct = totalActions > 0 ? Math.round((doneActions / totalActions) * 100) : 0;

  useEffect(() => {
    const el = blueprintRef.current;
    if (!el || prefersReducedMotion()) return;
    ensureGsapRegistered();
    const ctx = gsap.context(() => {
      const blocks = Array.from(el.children) as HTMLElement[];
      if (blocks.length === 0) return;
      gsap.from(blocks, {
        y: 26,
        opacity: 0,
        duration: 0.62,
        stagger: 0.1,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });
    }, el);
    return () => ctx.revert();
  }, [plan]);

  return (
    <div ref={blueprintRef} className="space-y-6">
      {/* 1. Executive Hero Summary Card */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--paper)] p-5 md:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--brand)] text-[var(--on-brand)] text-[11px] font-bold">
              <Sparkles className="w-3.5 h-3.5" />
              <span>خطة عملية مصمّمة لجيمك بالعامية المصرية</span>
            </div>
            <h3 className="text-xl md:text-2xl font-bold tracking-normal leading-[1.42] text-[var(--text)]">
              {plan.title}
            </h3>
            <p className="text-sm text-[var(--muted)] leading-relaxed">{plan.summary}</p>
          </div>

          <div data-pdf-ignore="true" className="shrink-0 flex items-center gap-2">
            <button
              type="button"
              disabled={pdfBusy}
              onClick={handleDownloadPdf}
              title={pdfBusy ? 'بنجهّز PDF...' : 'نزّل PDF'}
              aria-label={pdfBusy ? 'بنجهّز PDF' : 'نزّل PDF'}
              className="h-10 w-10 rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] dark:bg-[#2C1414] dark:border-[#EF4444]/40 dark:text-[#FCA5A5] dark:hover:bg-[#3A1A1A] inline-flex items-center justify-center transition-colors active:scale-90 disabled:opacity-60"
            >
              {pdfBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded bg-[#DC2626] text-white text-[9px] font-black tracking-tight leading-none">
                  PDF
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => copyText(buildPlainTextPlan(), 'full-plan')}
              title={copiedId === 'full-plan' ? 'تم النسخ' : 'نسخ الخطة كاملة'}
              aria-label={copiedId === 'full-plan' ? 'تم النسخ' : 'نسخ الخطة كاملة'}
              className="h-10 w-10 rounded-xl border border-[var(--border)] bg-[var(--warm)] hover:bg-[var(--row-hover)] inline-flex items-center justify-center transition-colors active:scale-90"
            >
              {copiedId === 'full-plan' ? (
                <Check className="w-4 h-4 text-[#1D5421] dark:text-[var(--brand)]" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {pdfError && (
          <p data-pdf-ignore="true" className="text-xs font-semibold text-[var(--danger)]">
            {pdfError}
          </p>
        )}

        {/* Live Gym Snapshot Strip */}
        <div className="rounded-xl bg-[var(--canvas)] border border-[var(--border)] p-4 flex flex-col lg:flex-row lg:items-center gap-4">
          <div className="flex-1 text-xs md:text-sm leading-relaxed text-[var(--text)]">
            <span className="font-bold text-[#1D5421] dark:text-[var(--brand)] ml-1.5">
              قراءة وضع جيمك دلوقتي:
            </span>
            {plan.gymSnapshot}
          </div>
          {gymStats && (
            <div className="grid grid-cols-3 gap-2 shrink-0">
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-lg px-3 py-2 text-center">
                <p className="text-[10px] text-[var(--muted)]">نشط</p>
                <p className="text-sm font-bold tabular-nums text-[#1D5421] dark:text-[var(--brand)]">
                  {gymStats.activeMembers}
                </p>
              </div>
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-lg px-3 py-2 text-center">
                <p className="text-[10px] text-[var(--muted)]">منتهي</p>
                <p className="text-sm font-bold tabular-nums text-[var(--danger)]">
                  {gymStats.expiredMembers}
                </p>
              </div>
              <div className="bg-[var(--paper)] border border-[var(--border)] rounded-lg px-3 py-2 text-center">
                <p className="text-[10px] text-[var(--muted)]">إيراد الشهر</p>
                <p className="text-sm font-bold tabular-nums">
                  {Math.round(gymStats.monthRevenueEgp).toLocaleString('en-US')}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. Target KPI Cards */}
      {plan.kpis?.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {plan.kpis.slice(0, 4).map((kpi, idx) => (
            <div
              key={idx}
              className="rounded-2xl border border-[var(--border)] bg-[var(--paper)] p-4 flex flex-col justify-between gap-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--muted)]">{kpi.label}</span>
                <Target className="w-4 h-4 text-[#1D5421] dark:text-[var(--brand)] shrink-0" />
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <span className="text-[10px] text-[var(--muted)] block">الهدف</span>
                  <span className="text-lg font-bold tabular-nums text-[#1D5421] dark:text-[var(--brand)]">
                    {kpi.target}
                  </span>
                </div>
                <div className="text-left">
                  <span className="text-[10px] text-[var(--muted)] block">دلوقتي</span>
                  <span className="text-xs font-semibold tabular-nums text-[var(--text)]">
                    {kpi.current}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-[var(--muted)] leading-relaxed border-t border-[var(--border)] pt-2">
                {kpi.tip}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* 3. Real Market Analysis + Grounded Web Sources */}
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--paper)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Store className="w-5 h-5 text-[#1D5421] dark:text-[var(--brand)]" />
            <h4 className="font-bold text-base">تحليل حقيقي لسوق الجيم في مصر</h4>
          </div>
          {sources.length > 0 && (
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#E5F2DC] text-[#1D5421] dark:bg-[#1B331D] dark:text-[#9BE3A0]">
              مدعوم ببيانات ويب حديثة ({sources.length})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {[
            { icon: TrendingUp, label: 'الناس عاوزة إيه دلوقتي؟ (توجهات الطلب)', text: plan.marketAnalysis.demandTrends },
            { icon: ShieldCheck, label: 'المنافسين ناقصهم إيه؟ (الفرصة بتاعتك)', text: plan.marketAnalysis.competitorGap },
            { icon: Wallet, label: 'الأسعار في السوق المصري', text: plan.marketAnalysis.pricingInsight },
            { icon: Users, label: 'مين الزبون الصح اللي تستهدفه؟', text: plan.marketAnalysis.targetAudience },
          ].map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={idx}
                className="rounded-xl border border-[var(--border)] bg-[var(--warm)]/70 p-4 space-y-1.5"
              >
                <div className="flex items-center gap-2 text-xs font-bold text-[var(--text)]">
                  <Icon className="w-4 h-4 text-[#1D5421] dark:text-[var(--brand)] shrink-0" />
                  <span>{item.label}</span>
                </div>
                <p className="text-xs md:text-[13px] text-[var(--muted)] leading-relaxed">
                  {item.text}
                </p>
              </div>
            );
          })}
        </div>

        {marketNotes && (
          <details className="rounded-xl bg-[var(--canvas)] border border-[var(--border)] p-3 text-xs">
            <summary className="cursor-pointer font-bold text-[var(--text)]">
              ملخص بحث السوق المباشر من الويب
            </summary>
            <p className="mt-2 text-[var(--muted)] leading-relaxed whitespace-pre-wrap">
              {marketNotes}
            </p>
          </details>
        )}

        {sources.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border)]">
            <span className="text-[11px] font-bold text-[var(--muted)]">المصادر:</span>
            {sources.slice(0, 6).map((s, idx) => (
              <a
                key={idx}
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--canvas)] text-[11px] font-medium hover:bg-[var(--row-hover)] transition"
              >
                <ExternalLink className="w-3 h-3 shrink-0" />
                <span className="max-w-[180px] truncate">{s.title || s.url}</span>
              </a>
            ))}
          </div>
        )}
      </div>

      {/* 4. Interactive Growth Projection Chart */}
      {plan.growthChart?.length > 0 && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--paper)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-bold text-base flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-[#1D5421] dark:text-[var(--brand)]" />
                <span>توقع النمو لو نفّذت الخطة (المشتركين والإيرادات)</span>
              </h4>
              <p className="text-xs text-[var(--muted)] mt-0.5">
                الأعمدة بتوضح الإيرادات المتوقعة بالجنيه والخط بيوضح عدد المشتركين
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-[var(--chart-bar)]" />
                <span>الإيراد (ج.م)</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-1 rounded-full bg-[var(--chart-line)]" />
                <span>المشتركين</span>
              </span>
            </div>
          </div>

          <div className="h-[260px] w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={plan.growthChart} margin={{ top: 10, right: 16, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: 'var(--muted)', fontSize: 12 }}
                  axisLine={{ stroke: 'var(--border)' }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="rev"
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                />
                <YAxis
                  yAxisId="mem"
                  orientation="right"
                  tick={{ fill: 'var(--muted)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--paper)',
                    borderColor: 'var(--border)',
                    borderRadius: '12px',
                    fontSize: '12px',
                    direction: 'rtl',
                    color: 'var(--text)',
                  }}
                  labelStyle={{ color: 'var(--muted)', fontWeight: 600 }}
                  itemStyle={{ color: 'var(--text)' }}
                  cursor={{ fill: 'color-mix(in srgb, var(--brand) 10%, transparent)' }}
                  formatter={(value: any, name: any) =>
                    name === 'revenueEgp'
                      ? [`${Number(value).toLocaleString('en-US')} ج.م`, 'الإيراد المتوقع']
                      : [`${value} مشترك`, 'عدد المشتركين']
                  }
                />
                <Bar
                  yAxisId="rev"
                  dataKey="revenueEgp"
                  fill="var(--chart-bar)"
                  radius={[8, 8, 0, 0]}
                  barSize={38}
                  fillOpacity={0.9}
                />
                <Line
                  yAxisId="mem"
                  type="monotone"
                  dataKey="members"
                  stroke="var(--chart-line)"
                  strokeWidth={3}
                  dot={{ r: 5, fill: 'var(--brand)', stroke: 'var(--ink)', strokeWidth: 2 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* 5. Ready-to-Sell Offers & Pricing Cards */}
      {plan.offers?.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Tag className="w-5 h-5 text-[#1D5421] dark:text-[var(--brand)]" />
            <h4 className="font-bold text-base">عروض وباقات جاهزة تبيع بيها على طول</h4>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {plan.offers.slice(0, 3).map((offer, idx) => (
              <div
                key={idx}
                className={`rounded-2xl border p-5 flex flex-col justify-between gap-3.5 ${
                  idx === 1
                    ? 'bg-[var(--paper)] dark:bg-[var(--revenue-card)] border-[#1D5421] dark:border-[var(--brand)] ring-2 ring-[#1D5421]/10 dark:ring-[var(--brand)]/15'
                    : 'bg-[var(--paper)] border-[var(--border)]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--muted)]">{offer.duration}</span>
                    {idx === 1 && (
                      <span className="px-2.5 py-0.5 rounded-full bg-[var(--brand)] text-[var(--on-brand)] text-[10px] font-bold">
                        الأكثر مبيعًا
                      </span>
                    )}
                  </div>
                  <h5 className="font-bold text-base text-[var(--text)] dark:text-white">
                    {offer.name}
                  </h5>
                  <p className="text-2xl font-bold tabular-nums text-[#1D5421] dark:text-[var(--brand)]">
                    <bdi dir="ltr">{Number(offer.priceEgp).toLocaleString('en-US')} EGP</bdi>
                  </p>
                  <p className="text-xs font-semibold text-[var(--text)] dark:text-white/90 bg-[var(--warm)] dark:bg-white/10 rounded-lg px-3 py-2">
                    «{offer.hook}»
                  </p>
                </div>
                <div className="space-y-1.5 text-xs text-[var(--muted)] dark:text-white/70 border-t border-[var(--border)] dark:border-white/10 pt-3">
                  <p>
                    <strong className="text-[var(--text)] dark:text-white">مناسبة لـ:</strong> {offer.target}
                  </p>
                  <p>
                    <strong className="text-[var(--text)] dark:text-white">ليه هتمشي؟</strong> {offer.whyItWorks}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 6. Visual Interactive Timeline Roadmap */}
      {plan.roadmap?.length > 0 && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--paper)] p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-[#1D5421] dark:text-[var(--brand)]" />
              <h4 className="font-bold text-base">خريطة التنفيذ خطوة بخطوة (علّم على اللي تخلصه)</h4>
            </div>
            <div className="flex items-center gap-2.5">
              <div className="w-28 h-2 rounded-full bg-[var(--warm)] border border-[var(--border)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#1D5421] dark:bg-[var(--brand)] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <span className="text-xs font-bold tabular-nums text-[var(--muted)]">
                {doneActions}/{totalActions} ({progressPct}%)
              </span>
            </div>
          </div>

          <div className="relative space-y-5">
            {plan.roadmap.map((step, pIdx) => (
              <div key={pIdx} className="flex gap-4">
                {/* Timeline node + vertical connector */}
                <div className="flex flex-col items-center shrink-0">
                  <div className="w-9 h-9 rounded-full bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)] flex items-center justify-center text-sm font-bold tabular-nums shadow-sm">
                    {pIdx + 1}
                  </div>
                  {pIdx < plan.roadmap.length - 1 && (
                    <div className="w-0.5 flex-1 bg-[var(--border)] my-1.5 min-h-[24px]" />
                  )}
                </div>

                {/* Phase card */}
                <div className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--warm)]/60 p-4 space-y-3 mb-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-bold text-[#1D5421] dark:text-[var(--brand)]">
                        {step.phase} · {step.timeframe}
                      </span>
                      <h5 className="font-bold text-base text-[var(--text)] mt-0.5">
                        {step.title}
                      </h5>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-[var(--paper)] border border-[var(--border)] text-[11px] font-semibold text-[var(--text)]">
                      مقياس النجاح: {step.kpi}
                    </span>
                  </div>

                  <p className="text-xs text-[var(--muted)]">{step.goal}</p>

                  <div className="space-y-2 pt-1">
                    {step.actions.map((action, aIdx) => {
                      const key = `${pIdx}-${aIdx}`;
                      const isDone = Boolean(checkedActions[key]);
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => toggleAction(key)}
                          className={`w-full text-start flex items-start gap-2.5 p-2.5 rounded-lg border transition ${
                            isDone
                              ? 'bg-[#E5F2DC]/60 border-[#C7DFB8] dark:bg-[#1B331D]/50 dark:border-[#2C472E]'
                              : 'bg-[var(--paper)] border-[var(--border)] hover:bg-[var(--row-hover)]'
                          }`}
                        >
                          <CheckCircle2
                            className={`w-4 h-4 shrink-0 mt-0.5 transition ${
                              isDone
                                ? 'text-[#1D5421] dark:text-[var(--brand)]'
                                : 'text-[var(--muted)]/40'
                            }`}
                          />
                          <span
                            className={`text-xs md:text-[13px] leading-relaxed ${
                              isDone ? 'line-through text-[var(--muted)]' : 'text-[var(--text)]'
                            }`}
                          >
                            {action}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 7. Copyable WhatsApp Templates */}
      {plan.whatsappTemplates?.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <MessageCircle className="w-5 h-5 text-[#1D5421] dark:text-[var(--brand)]" />
            <h4 className="font-bold text-base">رسائل واتساب جاهزة للنسخ والإرسال فورًا</h4>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {plan.whatsappTemplates.map((tpl, idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-[var(--border)] bg-[var(--paper)] p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h5 className="font-bold text-sm">{tpl.title}</h5>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--warm)] border border-[var(--border)] text-[var(--muted)]">
                      {tpl.audience}
                    </span>
                  </div>
                  <div className="rounded-xl bg-[#EEF6E8] dark:bg-[#162417] border border-[#CBE0BE] dark:border-[#2C472E] p-3 text-xs md:text-[13px] leading-relaxed whitespace-pre-wrap text-[var(--text)]">
                    {tpl.message}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyText(tpl.message, `wa-${idx}`)}
                  className="self-start h-8 px-3 rounded-lg bg-[var(--brand)] text-[var(--on-brand)] text-xs font-bold inline-flex items-center gap-1.5 hover:brightness-95 active:scale-95 transition"
                >
                  {copiedId === `wa-${idx}` ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>تم النسخ!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>نسخ الرسالة</span>
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 8. Risks & Quick Fixes */}
      {plan.risks?.length > 0 && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--paper)] p-5 space-y-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            <h4 className="font-bold text-base">خلي بالك من المطبّات دي (والحل الجاهز)</h4>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {plan.risks.map((item, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-[var(--border)] bg-[var(--warm)]/60 p-3.5 space-y-1.5 text-xs"
              >
                <p className="font-bold text-[var(--danger)]">{item.risk}</p>
                <p className="text-[var(--muted)] leading-relaxed">
                  <strong className="text-[var(--text)]">الحل:</strong> {item.fix}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
