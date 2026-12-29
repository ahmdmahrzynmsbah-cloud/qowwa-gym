import { useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  Sparkles,
  Scale,
  Search,
  FileText,
  Image as ImageIcon,
  Brain,
  Layers,
  Globe,
  Download,
  Eye,
  EyeOff,
  Loader2,
  ExternalLink,
  Upload,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { WorkspaceShell } from '../components/WorkspaceShell.tsx';
import {
  ErrorBanner,
  Toast,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from '../components/UiPrimitives.tsx';
import { useTenantContext } from '../hooks/useTenantContext.ts';
import { authFetch } from '../lib/firebase.ts';
import {
  StrategyBlueprintView,
  type GroundedSource,
  type LiveGymStats,
  type StrategyPlan,
} from '../components/StrategyBlueprintView.tsx';

type AiTab = 'decisions' | 'search' | 'docs' | 'images' | 'strategy' | 'svg' | 'research';

interface SvgLayerInfo {
  id: string;
  label: string;
  visible: boolean;
}

const ACTION_LABELS: Record<string, string> = {
  whatsapp_renewal_reminder: 'ابعتله تذكير تجديد على واتساب',
  payment_followup: 'تابع معاه عشان يدفع الباقي',
  trainer_checkin: 'خلّي الكوتش يطّمن عليه ويشجّعه',
  offer_freeze_or_downgrade: 'اعرض عليه تجميد مؤقت أو باقة أخف',
  other: 'تمام، مش محتاج حاجة دلوقتي',
};

export function AiStudioPage() {
  const { tenantSlug, ctx, role, permissions } = useTenantContext();
  const [tab, setTab] = useState<AiTab>('decisions');
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);

  // 1. Decisions state
  const [membersList, setMembersList] = useState<any[]>([]);
  const [decMemberId, setDecMemberId] = useState('');
  const [decNote, setDecNote] = useState('');
  const [decLoading, setDecLoading] = useState(false);
  const [decResult, setDecResult] = useState<any>(null);
  const [decError, setDecError] = useState<string | null>(null);

  // 2. Semantic Search state
  const [embQuery, setEmbQuery] = useState('');
  const [embIndexing, setEmbIndexing] = useState(false);
  const [embSearching, setEmbSearching] = useState(false);
  const [embResults, setEmbResults] = useState<any[]>([]);
  const [embError, setEmbError] = useState<string | null>(null);

  // 3. Docs state
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docDragging, setDocDragging] = useState(false);
  const [docQuestion, setDocQuestion] = useState('لخّص أهم النقاط واستخرج الأرقام المهمة بالعربية.');
  const [docLoading, setDocLoading] = useState(false);
  const [docAnswer, setDocAnswer] = useState<string | null>(null);
  const [docError, setDocError] = useState<string | null>(null);
  const docInputRef = useRef<HTMLInputElement>(null);

  // 4. Image state
  const [imgFile, setImgFile] = useState<File | null>(null);
  const [imgPreviewUrl, setImgPreviewUrl] = useState<string | null>(null);
  const [imgDragging, setImgDragging] = useState(false);
  const [imgPrompt, setImgPrompt] = useState('حلل هذه الصورة وقدّم ملاحظات عملية بالعربية.');
  const [imgLoading, setImgLoading] = useState(false);
  const [imgAnswer, setImgAnswer] = useState<string | null>(null);
  const [imgError, setImgError] = useState<string | null>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!imgFile) {
      setImgPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(imgFile);
    setImgPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imgFile]);

  const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
  const ALLOWED_IMG_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
  const ALLOWED_DOC_EXTS = ['.pdf', '.docx', '.xlsx', '.pptx', '.txt', '.csv'];

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} بايت`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} كيلوبايت`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} ميجابايت`;
  };

  const selectImageFile = (file: File | null | undefined) => {
    if (!file) return;
    setImgError(null);
    if (!ALLOWED_IMG_TYPES.includes(file.type)) {
      setImgError('الصيغة دي مش مدعومة. اختار صورة PNG أو JPG أو WEBP.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setImgError('الصورة حجمها أكبر من 15 ميجا. اختار صورة أصغر شوية.');
      return;
    }
    setImgFile(file);
    setImgAnswer(null);
  };

  const selectDocFile = (file: File | null | undefined) => {
    if (!file) return;
    setDocError(null);
    const lower = file.name.toLowerCase();
    const validExt = ALLOWED_DOC_EXTS.some((ext) => lower.endsWith(ext));
    if (!validExt) {
      setDocError('الصيغة دي مش مدعومة. اختار ملف PDF أو DOCX أو XLSX أو PPTX أو TXT أو CSV.');
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setDocError('الملف حجمه أكبر من 15 ميجا. اختار ملف أصغر شوية.');
      return;
    }
    setDocFile(file);
    setDocAnswer(null);
  };

  const clearImageFile = () => {
    setImgFile(null);
    setImgError(null);
    if (imgInputRef.current) imgInputRef.current.value = '';
  };

  const clearDocFile = () => {
    setDocFile(null);
    setDocError(null);
    if (docInputRef.current) docInputRef.current.value = '';
  };

  // 5. Strategy (Egyptian Arabic Visual Blueprint + live market grounding) state
  const [stratQuestion, setStratQuestion] = useState('');
  const [stratDepth, setStratDepth] = useState<'minimal' | 'low' | 'medium'>('minimal');
  const [stratLoading, setStratLoading] = useState(false);
  const [stratElapsed, setStratElapsed] = useState(0);
  const [stratStage, setStratStage] = useState<{ step: number; label: string } | null>(null);
  const [stratPlan, setStratPlan] = useState<StrategyPlan | null>(null);
  const [stratSources, setStratSources] = useState<GroundedSource[]>([]);
  const [stratGymStats, setStratGymStats] = useState<LiveGymStats | null>(null);
  const [stratMarketNotes, setStratMarketNotes] = useState<string | null>(null);
  const [stratError, setStratError] = useState<string | null>(null);
  const stratAbortRef = useRef<AbortController | null>(null);

  // 6. Editable Layered SVG state
  const [svgPrompt, setSvgPrompt] = useState('لوجو مودرن لجيم بأيقونة دمبل باللون الأسود والليموني #D3E810');
  const [svgLoading, setSvgLoading] = useState(false);
  const [svgError, setSvgError] = useState<string | null>(null);
  const [svgRaw, setSvgRaw] = useState<string | null>(null);
  const [svgLayers, setSvgLayers] = useState<SvgLayerInfo[]>([]);
  const [svgTexts, setSvgTexts] = useState<Array<{ idx: number; value: string }>>([]);
  const [accentColor, setAccentColor] = useState('#D3E810');
  const svgContainerRef = useRef<HTMLDivElement>(null);

  // 7. Deep Research state
  const [resTopic, setResTopic] = useState('');
  const [resId, setResId] = useState<string | null>(null);
  const [resStatus, setResStatus] = useState<string | null>(null);
  const [resReport, setResReport] = useState<string | null>(null);
  const [resSources, setResSources] = useState<Array<{ url: string; title?: string }>>([]);
  const [resLoading, setResLoading] = useState(false);
  const [resError, setResError] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantSlug) return;
    authFetch(`/api/app/${tenantSlug}/members?pageSize=40`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.members) setMembersList(d.members);
      });
  }, [tenantSlug]);

  // Parse sanitized SVG into editable layer DOM
  useEffect(() => {
    if (!svgRaw || !svgContainerRef.current) return;
    const clean = DOMPurify.sanitize(svgRaw, { USE_PROFILES: { svg: true, svgFilters: true } });
    svgContainerRef.current.innerHTML = clean;
    const svgEl = svgContainerRef.current.querySelector('svg');
    if (svgEl) {
      svgEl.style.maxWidth = '100%';
      svgEl.style.maxHeight = '360px';
      const groups = Array.from(svgEl.children).filter((el) => el.tagName.toLowerCase() === 'g' || el.tagName.toLowerCase() === 'rect' || el.tagName.toLowerCase() === 'path');
      groups.forEach((g, i) => {
        if (!g.id) g.id = `layer-${i + 1}`;
      });
      setSvgLayers(groups.map((g, i) => ({ id: g.id, label: `طبقة ${i + 1} (${g.tagName.toLowerCase()})`, visible: true })));
      const textEls = Array.from(svgEl.querySelectorAll('text'));
      setSvgTexts(textEls.map((t, idx) => ({ idx, value: t.textContent ?? '' })));
    }
  }, [svgRaw]);

  const toggleSvgLayer = (id: string) => {
    const svgEl = svgContainerRef.current?.querySelector('svg');
    const el = svgEl?.querySelector(`#${CSS.escape(id)}`) as SVGElement | null;
    if (!el) return;
    setSvgLayers((prev) =>
      prev.map((l) => {
        if (l.id !== id) return l;
        const nextVis = !l.visible;
        el.style.display = nextVis ? '' : 'none';
        return { ...l, visible: nextVis };
      }),
    );
  };

  const updateSvgText = (idx: number, val: string) => {
    const svgEl = svgContainerRef.current?.querySelector('svg');
    const textEls = svgEl ? Array.from(svgEl.querySelectorAll('text')) : [];
    if (textEls[idx]) textEls[idx].textContent = val;
    setSvgTexts((prev) => prev.map((t) => (t.idx === idx ? { ...t, value: val } : t)));
  };

  const applyAccentRestyle = (hex: string) => {
    setAccentColor(hex);
    const svgEl = svgContainerRef.current?.querySelector('svg');
    if (!svgEl) return;
    const shapes = Array.from(svgEl.querySelectorAll('[fill]'));
    shapes.forEach((s) => {
      const f = s.getAttribute('fill')?.toLowerCase();
      if (f && f !== 'none' && f !== '#ffffff' && f !== '#000000' && f !== 'white' && f !== 'black') {
        s.setAttribute('fill', hex);
      }
    });
  };

  const downloadEditedSvg = () => {
    const svgEl = svgContainerRef.current?.querySelector('svg');
    if (!svgEl) return;
    const markup = new XMLSerializer().serializeToString(svgEl);
    const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'qowwa-graphic.svg';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  // Handlers for all 7 endpoints
  const runDecisions = async (e: React.FormEvent) => {
    e.preventDefault();
    setDecLoading(true);
    setDecError(null);
    setDecResult(null);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/ai/decisions/evaluate`, {
        method: 'POST',
        body: JSON.stringify({
          memberId: decMemberId || undefined,
          noteText: decNote || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نقيّم دلوقتي.');
      setDecResult(json.answers);
    } catch (err: any) {
      setDecError(err?.message ?? 'حصلت مشكلة.');
    } finally {
      setDecLoading(false);
    }
  };

  const runIndex = async () => {
    setEmbIndexing(true);
    setEmbError(null);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/ai/embeddings/index`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نجهّز البحث.');
      setToast({ type: 'success', message: `تمام، جهّزنا ${json.indexedCount} مشترك للبحث.` });
    } catch (err: any) {
      setEmbError(err?.message ?? 'حصلت مشكلة.');
    } finally {
      setEmbIndexing(false);
    }
  };

  const runSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmbSearching(true);
    setEmbError(null);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/ai/embeddings/search`, {
        method: 'POST',
        body: JSON.stringify({ query: embQuery }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نبحث.');
      setEmbResults(json.results ?? []);
    } catch (err: any) {
      setEmbError(err?.message ?? 'حصلت مشكلة.');
    } finally {
      setEmbSearching(false);
    }
  };

  const safeReadJson = async (res: Response) => {
    const text = await res.text();
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw new Error(
        res.status === 504 || res.status === 502
          ? 'السيرفر أخد وقت أطول من العادي. جرّب تاني بعد ثواني.'
          : 'رد غير متوقع من السيرفر. جرّب تاني.',
      );
    }
  };

  const runDocAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!docFile) return;
    setDocLoading(true);
    setDocError(null);
    setDocAnswer(null);
    try {
      const fd = new FormData();
      fd.append('file', docFile);
      fd.append('question', docQuestion);
      const res = await authFetch(`/api/app/${tenantSlug}/ai/docs/analyze`, { method: 'POST', body: fd });
      const json = await safeReadJson(res);
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحلل الملف.');
      setDocAnswer(json.analysis);
    } catch (err: any) {
      setDocError(err?.message ?? 'حصلت مشكلة.');
    } finally {
      setDocLoading(false);
    }
  };

  const runImageAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imgFile) return;
    setImgLoading(true);
    setImgError(null);
    setImgAnswer(null);
    try {
      const fd = new FormData();
      fd.append('image', imgFile);
      fd.append('prompt', imgPrompt);
      const res = await authFetch(`/api/app/${tenantSlug}/ai/images/analyze`, { method: 'POST', body: fd });
      const json = await safeReadJson(res);
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحلل الصورة.');
      setImgAnswer(json.analysis);
    } catch (err: any) {
      setImgError(err?.message ?? 'حصلت مشكلة.');
    } finally {
      setImgLoading(false);
    }
  };

  useEffect(() => {
    if (!stratLoading) {
      setStratElapsed(0);
      return;
    }
    const timer = window.setInterval(() => setStratElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [stratLoading]);

  useEffect(() => {
    return () => {
      stratAbortRef.current?.abort();
    };
  }, []);

  const stopStrategy = () => {
    stratAbortRef.current?.abort();
    stratAbortRef.current = null;
    setStratLoading(false);
  };

  const runStrategy = async (e: React.FormEvent, presetQuestion?: string) => {
    e.preventDefault();
    const q = (presetQuestion ?? stratQuestion).trim();
    if (!q) return;
    if (presetQuestion) setStratQuestion(presetQuestion);
    stratAbortRef.current?.abort();
    const controller = new AbortController();
    stratAbortRef.current = controller;

    setStratLoading(true);
    setStratError(null);
    setStratPlan(null);
    setStratSources([]);
    setStratMarketNotes(null);
    setStratStage({ step: 1, label: 'بنجمع أرقام جيمك الحقيقية...' });

    try {
      const res = await authFetch(`/api/app/${tenantSlug}/ai/strategy/blueprint`, {
        method: 'POST',
        body: JSON.stringify({
          question: q,
          depth: stratDepth,
          useWebSearch: true,
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? 'معرفناش نعمل الخطة.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let streamError: string | null = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let eventType = 'message';
          let dataRaw = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventType = line.slice(6).trim();
            else if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
          }
          if (!dataRaw) continue;
          try {
            const payload = JSON.parse(dataRaw);
            if (eventType === 'stage') {
              setStratStage({ step: payload.step, label: payload.label });
            } else if (eventType === 'stats' && payload.gymStats) {
              setStratGymStats(payload.gymStats);
            } else if (eventType === 'market') {
              if (Array.isArray(payload.sources)) setStratSources(payload.sources);
              if (payload.marketNotes) setStratMarketNotes(payload.marketNotes);
            } else if (eventType === 'plan' && payload.plan) {
              setStratPlan(payload.plan);
              if (Array.isArray(payload.sources)) setStratSources(payload.sources);
              if (payload.gymStats) setStratGymStats(payload.gymStats);
              if (payload.marketNotes) setStratMarketNotes(payload.marketNotes);
            } else if (eventType === 'error' && payload.error) {
              streamError = payload.error;
            }
          } catch {
            // ignore partial frame
          }
        }
      }

      if (streamError) {
        throw new Error(streamError);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setStratError(err?.message ?? 'حصلت مشكلة وإحنا بنرسم الخطة.');
    } finally {
      if (stratAbortRef.current === controller) {
        stratAbortRef.current = null;
      }
      setStratLoading(false);
      setStratStage(null);
    }
  };

  const runSvgGen = async (e: React.FormEvent) => {
    e.preventDefault();
    setSvgLoading(true);
    setSvgError(null);
    setSvgRaw(null);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/ai/layers/svg`, {
        method: 'POST',
        body: JSON.stringify({ prompt: svgPrompt }),
      });
      const json = await safeReadJson(res);
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نعمل التصميم.');
      setSvgRaw(json.svg);
    } catch (err: any) {
      setSvgError(err?.message ?? 'حصلت مشكلة.');
    } finally {
      setSvgLoading(false);
    }
  };

  const startResearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setResLoading(true);
    setResError(null);
    setResReport(null);
    setResSources([]);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/ai/research/start`, {
        method: 'POST',
        body: JSON.stringify({ topic: resTopic }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نبدأ البحث.');
      setResId(json.interactionId);
      setResStatus(json.status);
    } catch (err: any) {
      setResError(err?.message ?? 'حصلت مشكلة.');
    } finally {
      setResLoading(false);
    }
  };

  const pollResearch = async () => {
    if (!resId) return;
    setResLoading(true);
    try {
      const res = await authFetch(`/api/app/${tenantSlug}/ai/research/${resId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'معرفناش نحدّث حالة البحث.');
      setResStatus(json.status);
      if (json.report) setResReport(json.report);
      if (json.sources) setResSources(json.sources);
      if (json.error) setResError(String(json.error));
    } catch (err: any) {
      setResError(err?.message ?? 'حصلت مشكلة.');
    } finally {
      setResLoading(false);
    }
  };

  const tabs: Array<{ key: AiTab; label: string; icon: any }> = [
    { key: 'decisions', label: 'مين ممكن يبطّل؟', icon: Scale },
    { key: 'search', label: 'بحث بالمعنى', icon: Search },
    { key: 'docs', label: 'تحليل الملفات', icon: FileText },
    { key: 'images', label: 'تحليل الصور', icon: ImageIcon },
    { key: 'strategy', label: 'مستشار الجيم', icon: Brain },
    { key: 'svg', label: 'لوجو وتصميم SVG', icon: Layers },
    { key: 'research', label: 'بحث عن السوق', icon: Globe },
  ];

  return (
    <WorkspaceShell title="أدوات الذكاء" breadcrumb={ctx?.tenant.name ?? 'إدارة الجيم'} role={role} permissions={permissions}>
      <div className="space-y-6">
        <div className="flex items-start justify-between gap-4">
          <h1 className="text-2xl md:text-[28px] font-bold">أدوات الذكاء للجيم</h1>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-3">
          {tabs.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition ${
                  tab === t.key
                    ? 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)]'
                    : 'bg-[var(--paper)] border border-[var(--border)] text-[var(--text)] hover:bg-[var(--warm)]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="bg-[var(--paper)] border border-[var(--border)] rounded-2xl p-6">
          {/* 1. Decisions */}
          {tab === 'decisions' && (
            <form onSubmit={runDecisions} className="space-y-4 max-w-2xl">
              <h2 className="font-bold text-lg">شوف مين ممكن يسيب الجيم وتعمل إيه معاه</h2>
              <div>
                <label className={labelClass}>المشترك (اختياري)</label>
                <select value={decMemberId} onChange={(e) => setDecMemberId(e.target.value)} className={inputClass}>
                  <option value="">— قيّم الملاحظة دي لوحدها —</option>
                  {membersList.map((m) => (
                    <option key={m.id} value={m.id}>{m.displayName} ({m.planName ?? 'بدون اشتراك'})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>ملاحظتك</label>
                <textarea rows={3} value={decNote} onChange={(e) => setDecNote(e.target.value)} placeholder="مثلاً: اشتكى من الزحمة وعاوز يجمّد اشتراكه..." className="w-full p-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm" />
              </div>
              <button type="submit" disabled={decLoading} className={primaryBtnClass}>
                {decLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>قيّم دلوقتي</span>
              </button>
              {decError && <ErrorBanner message={decError} />}
              {decResult && (
                <div className="p-4 rounded-xl bg-[var(--warm)] border border-[var(--border)] space-y-3 text-sm">
                  <div>
                    <span className="text-xs text-[var(--muted)] block">محتاج متابعة النهاردة؟</span>
                    <span className="font-bold">
                      {decResult.needs_urgent_followup?.value ? 'أيوه — محتاج تكلمه النهاردة' : 'لأ — الدنيا تمام معاه'}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-[var(--muted)] block">الأحسن تعمل معاه</span>
                    <span className="font-bold">
                      {ACTION_LABELS[decResult.recommended_action?.value] ?? decResult.recommended_action?.value}
                    </span>
                  </div>
                  {decResult.churn_risk && (
                    <div>
                      <span className="text-xs text-[var(--muted)] block">درجة احتمال إنه يبطّل</span>
                      <span className="font-bold tabular-nums">{String(decResult.churn_risk.value)} / 3</span>
                    </div>
                  )}
                </div>
              )}
            </form>
          )}

          {/* 2. Semantic Search */}
          {tab === 'search' && (
            <div className="space-y-5 max-w-2xl">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-bold text-lg">دوّر في المشتركين بالمعنى</h2>
                  <p className="text-xs text-[var(--muted)]">بيدوّر بالفهم في أسماء وملاحظات المشتركين اللي جهّزتهم.</p>
                </div>
                <button type="button" onClick={runIndex} disabled={embIndexing} className={secondaryBtnClass}>
                  {embIndexing && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>جهّز المشتركين</span>
                </button>
              </div>
              <form onSubmit={runSemanticSearch} className="flex gap-2">
                <input required value={embQuery} onChange={(e) => setEmbQuery(e.target.value)} placeholder="مثلاً: ناس عاوزة تخس أو مشتركة في باقة تجريبية" className={inputClass} />
                <button type="submit" disabled={embSearching} className={primaryBtnClass}>دوّر</button>
              </form>
              {embError && <ErrorBanner message={embError} />}
              {embResults.length > 0 && (
                <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-xl">
                  {embResults.map((r) => (
                    <div key={r.memberId} className="p-3.5 flex items-center justify-between gap-3 text-sm">
                      <div>
                        <p className="font-semibold">{r.displayName}</p>
                        <p className="text-xs text-[var(--muted)]">{r.contentText}</p>
                      </div>
                      <span className="text-xs font-bold tabular-nums bg-[var(--lime-soft)] text-[var(--on-brand)] px-2.5 py-1 rounded-full">
                        {Math.round(r.similarity * 100)}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 3. Docs Analysis */}
          {tab === 'docs' && (
            <form onSubmit={runDocAnalyze} className="space-y-5 max-w-2xl">
              <div>
                <div className="flex items-center gap-2.5">
                  <img
                    src="/assets/aistudio/doodle-outline-56-file-text-hover-pinch_7f8b12a1.gif"
                    alt=""
                    aria-hidden="true"
                    className="w-9 h-9 object-contain shrink-0 dark:invert"
                  />
                  <h2 className="font-bold text-lg">تحليل المستندات والملفات</h2>
                </div>
                <p className="text-xs text-[var(--muted)] mt-0.5">
                  ارفع ملف PDF أو Word أو Excel أو PowerPoint أو CSV عشان نلخّصه ونستخرج الأرقام المهمة.
                </p>
              </div>

              <input
                ref={docInputRef}
                type="file"
                accept=".pdf,.docx,.xlsx,.pptx,.txt,.csv"
                onChange={(e) => selectDocFile(e.target.files?.[0])}
                className="sr-only"
              />

              {!docFile ? (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => docInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      docInputRef.current?.click();
                    }
                  }}
                  onDragEnter={(e) => {
                    e.preventDefault();
                    setDocDragging(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDocDragging(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    setDocDragging(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDocDragging(false);
                    selectDocFile(e.dataTransfer.files?.[0]);
                  }}
                  className={`rounded-2xl border-2 border-dashed p-8 text-center cursor-pointer transition-all duration-200 ${
                    docDragging
                      ? 'border-[#1D5421] bg-[#E5F2DC]/50 dark:border-[var(--brand)] dark:bg-[var(--brand)]/10 scale-[1.01]'
                      : 'border-[var(--border)] bg-[var(--warm)]/40 hover:border-[#1D5421]/60 hover:bg-[var(--warm)] dark:hover:border-[var(--brand)]/60'
                  }`}
                >
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-[var(--paper)] border border-[var(--border)] flex items-center justify-center mb-3 shadow-sm">
                    <img
                      src="/assets/aistudio/doodle-outline-56-file-text-hover-pinch_7f8b12a1.gif"
                      alt=""
                      aria-hidden="true"
                      className="w-9 h-9 object-contain dark:invert"
                    />
                  </div>
                  <p className="font-bold text-sm text-[var(--text)]">
                    دوس هنا اختار ملف أو اسحبه وحطه هنا
                  </p>
                  <p className="text-xs text-[var(--muted)] mt-1.5">
                    يقبل: PDF · DOCX · XLSX · PPTX · TXT · CSV (لحد 15 ميجا)
                  </p>
                  <span className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--paper)] border border-[var(--border)] text-xs font-bold text-[var(--text)] shadow-xs">
                    <FileText className="w-3.5 h-3.5 text-[#1D5421] dark:text-[var(--brand)]" />
                    <span>اختار ملف من جهازك</span>
                  </span>
                </div>
              ) : (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--warm)]/50 p-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-xl bg-[#1D5421] text-white dark:bg-[var(--brand)] dark:text-[var(--on-brand)] flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="font-bold text-sm truncate" dir="auto">{docFile.name}</p>
                      <div className="flex items-center gap-2 mt-1 text-[11px] text-[var(--muted)]">
                        <span className="px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--border)] font-bold uppercase text-[10px]">
                          {docFile.name.split('.').pop() || 'FILE'}
                        </span>
                        <span className="tabular-nums">{formatFileSize(docFile.size)}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => docInputRef.current?.click()}
                      title="غيّر الملف"
                      className="h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--row-hover)] text-xs font-semibold inline-flex items-center gap-1.5 transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>غيّر</span>
                    </button>
                    <button
                      type="button"
                      onClick={clearDocFile}
                      title="امسح الملف"
                      aria-label="امسح الملف"
                      className="h-9 w-9 rounded-lg border border-[var(--danger)]/25 bg-[var(--danger)]/10 text-[var(--danger)] hover:bg-[var(--danger)]/15 inline-flex items-center justify-center transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className={labelClass}>عاوز تسأل عن إيه؟</label>
                <textarea
                  rows={2}
                  value={docQuestion}
                  onChange={(e) => setDocQuestion(e.target.value)}
                  className="w-full p-3 rounded-xl border border-[var(--border)] bg-[var(--paper)] text-sm focus:outline-none focus:border-[var(--ink)] focus:ring-[3px] focus:ring-[var(--brand)]/35 dark:focus:border-[var(--brand)] dark:focus:ring-[var(--brand)]/20 transition"
                />
              </div>
              <button type="submit" disabled={!docFile || docLoading} className={primaryBtnClass}>
                {docLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>حلّل الملف</span>
              </button>
              {docError && <ErrorBanner message={docError} />}
              {docAnswer && (
                <div className="p-4 rounded-xl bg-[var(--warm)] border border-[var(--border)] text-sm whitespace-pre-wrap leading-relaxed">
                  {docAnswer}
                </div>
              )}
            </form>
          )}

          {/* 4. Image Analysis */}
          {tab === 'images' && (
            <form
              onSubmit={runImageAnalyze}
              onPaste={(e) => {
                const items = Array.from(e.clipboardData?.items ?? []);
                const imgItem = items.find((item) => item.type.startsWith('image/'));
                if (imgItem) {
                  const pasted = imgItem.getAsFile();
                  if (pasted) {
                    e.preventDefault();
                    selectImageFile(pasted);
                  }
                }
              }}
              className="space-y-5 max-w-2xl"
            >
              <div>
                <h2 className="font-bold text-lg">تحليل الصور والإيصالات والمعدات</h2>
                <p className="text-xs text-[var(--muted)] mt-0.5">
                  ارفع صورة إيصال تحويل، جهاز جيم، أو لقطة شاشة وهنطلع لك كل التفاصيل المهمة فورًا.
                </p>
              </div>

              <input
                ref={imgInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => selectImageFile(e.target.files?.[0])}
                className="sr-only"
              />

              {!imgFile ? (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => imgInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      imgInputRef.current?.click();
                    }
                  }}
                  onDragEnter={(e) => {
                    e.preventDefault();
                    setImgDragging(true);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setImgDragging(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    setImgDragging(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setImgDragging(false);
                    selectImageFile(e.dataTransfer.files?.[0]);
                  }}
                  className={`rounded-2xl border-2 border-dashed p-8 text-center cursor-pointer transition-all duration-200 ${
                    imgDragging
                      ? 'border-[#1D5421] bg-[#E5F2DC]/50 dark:border-[var(--brand)] dark:bg-[var(--brand)]/10 scale-[1.01]'
                      : 'border-[var(--border)] bg-[var(--warm)]/40 hover:border-[#1D5421]/60 hover:bg-[var(--warm)] dark:hover:border-[var(--brand)]/60'
                  }`}
                >
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-[var(--ink)] text-[var(--brand)] dark:border dark:border-[var(--brand)]/40 flex items-center justify-center mb-3 shadow-sm">
                    <ImageIcon className="w-6 h-6" />
                  </div>
                  <p className="font-bold text-sm text-[var(--text)]">
                    دوس هنا اختار صورة أو اسحبها وحطها هنا
                  </p>
                  <p className="text-xs text-[var(--muted)] mt-1.5">
                    يقبل: PNG · JPG · WEBP لحد 15 ميجا — وتقدر كمان تلصق صورة بـ <bdi dir="ltr" className="font-semibold">Ctrl+V</bdi>
                  </p>
                  <span className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--paper)] border border-[var(--border)] text-xs font-bold text-[var(--text)] shadow-xs">
                    <Upload className="w-3.5 h-3.5 text-[#1D5421] dark:text-[var(--brand)]" />
                    <span>اختار صورة من جهازك</span>
                  </span>
                </div>
              ) : (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--warm)]/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    {imgPreviewUrl && (
                      <div className="w-20 h-20 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--paper)] shrink-0">
                        <img
                          src={imgPreviewUrl}
                          alt="معاينة الصورة المختارة"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-sm truncate" dir="auto">{imgFile.name}</p>
                      <div className="flex items-center gap-2 mt-1.5 text-[11px] text-[var(--muted)]">
                        <span className="px-1.5 py-0.5 rounded bg-[#E5F2DC] text-[#1D5421] dark:bg-[#1B331D] dark:text-[#9BE3A0] font-bold uppercase text-[10px]">
                          {imgFile.type.replace('image/', '') || 'IMG'}
                        </span>
                        <span className="tabular-nums">{formatFileSize(imgFile.size)}</span>
                      </div>
                      <p className="text-[11px] text-[#1D5421] dark:text-[var(--brand)] font-semibold mt-1">
                        جاهزة للتحليل
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => imgInputRef.current?.click()}
                      className="h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] hover:bg-[var(--row-hover)] text-xs font-semibold inline-flex items-center gap-1.5 transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>غيّر الصورة</span>
                    </button>
                    <button
                      type="button"
                      onClick={clearImageFile}
                      title="امسح الصورة"
                      aria-label="امسح الصورة"
                      className="h-9 w-9 rounded-lg border border-[var(--danger)]/25 bg-[var(--danger)]/10 text-[var(--danger)] hover:bg-[var(--danger)]/15 inline-flex items-center justify-center transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <label className={`${labelClass} !mb-0`}>عاوز نعمل إيه في الصورة؟</label>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'اقرا إيصال التحويل وطلّع المبلغ والتاريخ والمرسل',
                      'قيّم حالة الجهاز اللي في الصورة',
                      'لخّص أهم اللي باين في الصورة',
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setImgPrompt(preset)}
                        className="px-2.5 py-1 rounded-full bg-[var(--warm)] border border-[var(--border)] text-[11px] font-medium hover:bg-[var(--row-hover)] transition"
                      >
                        {preset.length > 26 ? `${preset.slice(0, 26)}...` : preset}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={imgPrompt}
                  onChange={(e) => setImgPrompt(e.target.value)}
                  className="w-full p-3 rounded-xl border border-[var(--border)] bg-[var(--paper)] text-sm focus:outline-none focus:border-[var(--ink)] focus:ring-[3px] focus:ring-[var(--brand)]/35 dark:focus:border-[var(--brand)] dark:focus:ring-[var(--brand)]/20 transition"
                />
              </div>

              <button type="submit" disabled={!imgFile || imgLoading} className={primaryBtnClass}>
                {imgLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>بنحلّل الصورة...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>حلّل الصورة</span>
                  </>
                )}
              </button>
              {imgError && <ErrorBanner message={imgError} />}
              {imgAnswer && (
                <div className="p-4 rounded-xl bg-[var(--warm)] border border-[var(--border)] text-sm whitespace-pre-wrap leading-relaxed">
                  {imgAnswer}
                </div>
              )}
            </form>
          )}

          {/* 5. Visual Egyptian Arabic Strategy Blueprint */}
          {tab === 'strategy' && (
            <div className="space-y-6">
              <form onSubmit={(e) => runStrategy(e)} className="space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                  <div>
                    <h2 className="font-bold text-lg">مخطّط النمو الاحترافي لجيمك</h2>
                    <p className="text-xs text-[var(--muted)] mt-0.5">
                      بيجمع أرقام جيمك الحقيقية + تحليل سوق الجيم في مصر + خطة مرسومة بالكامل بالعامية المصرية.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-1 gap-1">
                      {(
                        [
                          { key: 'minimal', label: 'سريع' },
                          { key: 'low', label: 'متوازن' },
                          { key: 'medium', label: 'عميق' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setStratDepth(opt.key)}
                          className={`h-7 px-3 rounded-lg text-xs font-bold transition whitespace-nowrap ${
                            stratDepth === opt.key
                              ? 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)]'
                              : 'text-[var(--muted)] hover:text-[var(--text)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Quick Egyptian preset buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  {[
                    'عاوز خطة تكبير عدد المشتركين خلال شهر',
                    'المشتركين بيوقفوا ومش بيجددوا، أعمل إيه؟',
                    'إزاي أظبط أسعار الباقات وعروض الجيم في مصر؟',
                    'خطة تسويق وتيك توك بميزانية قليلة',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={stratLoading}
                      onClick={(e) => runStrategy(e, preset)}
                      className="px-3 py-1.5 rounded-full border border-[var(--border)] bg-[var(--warm)] text-[11px] font-semibold text-[var(--text)] hover:bg-[var(--row-hover)] hover:border-[#1D5421]/40 dark:hover:border-[var(--brand)]/40 transition active:scale-95 disabled:opacity-50"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <textarea
                  required
                  rows={3}
                  value={stratQuestion}
                  onChange={(e) => setStratQuestion(e.target.value)}
                  placeholder="احكيلي عاوز تحقق إيه بالظبط في الجيم بتاعك..."
                  className="w-full p-3.5 rounded-xl border border-[var(--border)] bg-[var(--canvas)]/50 text-sm transition focus:outline-none focus:border-[var(--ink)] focus:ring-[3px] focus:ring-[var(--brand)]/35 dark:focus:border-[var(--brand)] dark:focus:ring-[var(--brand)]/20"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button type="submit" disabled={stratLoading} className={primaryBtnClass}>
                    {stratLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>
                      {stratLoading
                        ? `بنجهّز الخطة المرسومة... (${stratElapsed} ث)`
                        : 'ارسم الخطة الكاملة'}
                    </span>
                  </button>
                  {stratLoading && (
                    <button type="button" onClick={stopStrategy} className={secondaryBtnClass}>
                      إيقاف
                    </button>
                  )}
                </div>
              </form>

              {/* Live 3-step visual progress bar */}
              {stratLoading && stratStage && (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--warm)]/70 p-4 space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-[11px] font-bold">
                    {[
                      { step: 1, label: 'أرقام جيمك' },
                      { step: 2, label: 'تحليل السوق' },
                      { step: 3, label: 'رسم الخطة' },
                    ].map((s) => {
                      const done = stratStage.step > s.step;
                      const current = stratStage.step === s.step;
                      return (
                        <div
                          key={s.step}
                          className={`rounded-lg px-3 py-2 flex items-center justify-center gap-1.5 border transition ${
                            done
                              ? 'bg-[#E5F2DC] border-[#C7DFB8] text-[#1D5421] dark:bg-[#1B331D] dark:border-[#2C472E] dark:text-[#9BE3A0]'
                              : current
                                ? 'bg-[var(--brand)] border-[var(--brand)] text-[var(--on-brand)]'
                                : 'bg-[var(--paper)] border-[var(--border)] text-[var(--muted)]'
                          }`}
                        >
                          {current && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>{s.label}</span>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-xs text-[var(--muted)] text-center font-medium">
                    {stratStage.label}
                  </p>
                </div>
              )}

              {stratError && <ErrorBanner message={stratError} />}

              {stratPlan && (
                <StrategyBlueprintView
                  plan={stratPlan}
                  sources={stratSources}
                  gymStats={stratGymStats}
                  marketNotes={stratMarketNotes}
                />
              )}
            </div>
          )}

          {/* 6. Editable Layered SVG */}
          {tab === 'svg' && (
            <div className="space-y-5">
              <form onSubmit={runSvgGen} className="space-y-3 max-w-2xl">
                <h2 className="font-bold text-lg">اعمّل لوجو أو تصميم SVG وعدّل فيه براحتك</h2>
                <p className="text-xs text-[var(--muted)]">
                  بيعملك ملف SVG نضيف تقدر تخفي أو تظهر طبقاته، تغيّر الكلام واللون، وتنزّله على جهازك.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input required value={svgPrompt} onChange={(e) => setSvgPrompt(e.target.value)} className={inputClass} />
                  <button type="submit" disabled={svgLoading} className={primaryBtnClass}>
                    {svgLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>اعمل التصميم</span>
                  </button>
                </div>
              </form>
              {svgError && <ErrorBanner message={svgError} />}
              {svgRaw && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                  <div className="lg:col-span-2 bg-[var(--canvas)] border border-[var(--border)] rounded-xl p-6 flex items-center justify-center min-h-[300px]" ref={svgContainerRef} />
                  <div className="space-y-4">
                    <div>
                      <label className={labelClass}>غيّر اللون</label>
                      <input type="color" value={accentColor} onChange={(e) => applyAccentRestyle(e.target.value)} className="w-16 h-10 rounded cursor-pointer" />
                    </div>
                    {svgTexts.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-bold text-[var(--muted)]">عدّل الكلام</p>
                        {svgTexts.map((t) => (
                          <input key={t.idx} value={t.value} onChange={(e) => updateSvgText(t.idx, e.target.value)} className={inputClass} />
                        ))}
                      </div>
                    )}
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      <p className="text-xs font-bold text-[var(--muted)]">الطبقات</p>
                      {svgLayers.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => toggleSvgLayer(l.id)}
                          className="w-full flex items-center justify-between px-3 py-2 rounded-lg border border-[var(--border)] text-xs hover:bg-[var(--warm)]"
                        >
                          <span>{l.label}</span>
                          {l.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-50" />}
                        </button>
                      ))}
                    </div>
                    <button type="button" onClick={downloadEditedSvg} className={`${primaryBtnClass} w-full`}>
                      <Download className="w-4 h-4" />
                      <span>نزّل ملف SVG</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 7. Deep Research */}
          {tab === 'research' && (
            <div className="space-y-4 max-w-2xl">
              <form onSubmit={startResearch} className="space-y-3">
                <h2 className="font-bold text-lg">دوّر بعمق في سوق الجيمات</h2>
                <textarea required rows={2} value={resTopic} onChange={(e) => setResTopic(e.target.value)} placeholder="مثلاً: أسعار اشتراكات الجيم في القاهرة الجديدة في 2026" className="w-full p-3 rounded-lg border border-[var(--border)] bg-[var(--paper)] text-sm" />
                <div className="flex items-center gap-2">
                  <button type="submit" disabled={resLoading} className={primaryBtnClass}>
                    {resLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>ابدأ البحث</span>
                  </button>
                  {resId && (
                    <button type="button" onClick={pollResearch} disabled={resLoading} className={secondaryBtnClass}>
                      حدّث الحالة ({resStatus ?? 'شغّال'})
                    </button>
                  )}
                </div>
              </form>
              {resError && <ErrorBanner message={resError} />}
              {resReport && (
                <div className="p-4 rounded-xl bg-[var(--warm)] border border-[var(--border)] text-sm whitespace-pre-wrap leading-relaxed">
                  {resReport}
                </div>
              )}
              {resSources.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-[var(--muted)]">المصادر</p>
                  {resSources.map((s, i) => (
                    <a
                      key={i}
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 text-xs text-[var(--focus)] hover:underline"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span>{s.title || s.url}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </WorkspaceShell>
  );
}
