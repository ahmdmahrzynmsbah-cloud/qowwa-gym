import { Router } from 'express';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';
import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { requireAuth, requirePermission, requireTenantStaff, type AuthRequest } from '../middleware/auth.ts';
import { db } from '../db/index.ts';
import {
  gymPlans,
  memberEmbeddings,
  members,
  payments,
  subscriptionFreezes,
  subscriptions,
} from '../db/schema.ts';
import { cairoLocalDayStartUtc, getCairoToday } from '../domain/cairo.ts';
import { computeCoverageState, COVERAGE_STATE_LABELS } from '../domain/coverage.ts';
import { normalizeArabic } from '../domain/arabic.ts';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

const USER_AGENT_HEADERS = { 'User-Agent': 'aistudio-build' };

function getGeminiClient(apiVersion?: 'v1beta', timeout?: number): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error('مفتاح Gemini API غير مُعدّ في الخادم (GEMINI_API_KEY).');
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: USER_AGENT_HEADERS,
      ...(timeout ? { timeout } : {}),
    },
  });
}

async function withTransientRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const isTransient = /503|UNAVAILABLE|overloaded|deadline|timeout/i.test(raw);
      if (!isTransient || attempt >= maxRetries) {
        throw err;
      }
      attempt++;
      await new Promise((resolve) => setTimeout(resolve, 900 * attempt));
    }
  }
}

function extractGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (/403|PERMISSION_DENIED|API_KEY_INVALID|billing|paid/i.test(raw)) {
    return {
      status: 403,
      message:
        'هذه الميزة تتطلب مفتاح Gemini API مدفوع أو مفعّل الفوترة. يمكنك ضبط المفتاح من Settings > Secrets.',
    };
  }
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(raw)) {
    return {
      status: 429,
      message:
        'تم تجاوز حد الاستخدام المتاح على المفتاح الحالي. انتظر دقيقة وجرّب مرة أخرى، أو فعّل مفتاحًا مدفوعًا في Settings > Secrets لزيادة الحصة.',
    };
  }
  if (/GEMINI_API_KEY/i.test(raw)) {
    return { status: 503, message: raw };
  }
  return { status: 502, message: `تعذر إتمام طلب الذكاء الاصطناعي: ${raw}` };
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

function getFullOutputText(interaction: any): string {
  let out = '';
  for (const step of interaction?.steps ?? []) {
    if (step?.type === 'model_output') {
      for (const c of step.content ?? []) {
        if (c?.type === 'text' && c.text) {
          out += c.text;
        }
      }
    }
  }
  return out || interaction?.output_text || '';
}

// -----------------------------------------------------------------------------
// 1. Decisions API (gemini-decision-2 on v1beta) - Churn Risk & Routing
// -----------------------------------------------------------------------------
router.post(
  '/app/:tenant/ai/decisions/evaluate',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  async (req: AuthRequest, res) => {
    try {
      const schema = z.object({
        memberId: z.string().uuid().optional(),
        noteText: z.string().min(3).max(2000).optional(),
      });
      const body = schema.parse(req.body);
      const ctx = req.tenantCtx!;

      let inputPayload = '';
      if (body.memberId) {
        const memRows = await db
          .select()
          .from(members)
          .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.id, body.memberId)))
          .limit(1);
        if (memRows.length === 0) {
          res.status(404).json({ error: 'المشترك غير موجود.' });
          return;
        }
        const m = memRows[0];
        const subRows = await db
          .select()
          .from(subscriptions)
          .where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.memberId, m.id)))
          .orderBy(desc(subscriptions.endsBefore))
          .limit(1);
        const today = getCairoToday();
        const latest = subRows[0] ?? null;
        const covState = computeCoverageState(latest, today);
        inputPayload = JSON.stringify({
          member: {
            displayName: m.displayName,
            department: m.department,
            joinedOn: m.joinedOn,
            notes: m.notes ?? '',
            coverageState: covState,
            coverageLabel: COVERAGE_STATE_LABELS[covState],
            plan: latest?.planNameSnapshot ?? 'none',
            endsBefore: latest?.endsBefore ?? null,
          },
          staffNote: body.noteText ?? '',
        });
      } else if (body.noteText) {
        inputPayload = JSON.stringify({ staffNote: body.noteText });
      } else {
        res.status(400).json({ error: 'اختر مشتركًا أو أدخل ملاحظة للتقييم.' });
        return;
      }

      const decisionsAi = getGeminiClient('v1beta');
      const result = await decisionsAi.decisions.create({
        model: 'gemini-decision-2',
        input: [{ type: 'text', text: inputPayload }],
        questions: {
          needs_urgent_followup: {
            type: 'noul',
            instructions: 'Does this gym member profile or note indicate an urgent need for staff follow-up today?',
            criteria: {
              true_description: 'Expiring, expired, dissatisfied, payment issue, freeze request, or cancellation signal.',
              false_description: 'Healthy active member with no complaints or upcoming expiry.',
            },
          },
          recommended_action: {
            type: 'choice',
            instructions: 'Which single retention or operations action should the gym staff take next?',
            criteria: {
              whatsapp_renewal_reminder: 'Send a friendly renewal reminder on WhatsApp.',
              payment_followup: 'Follow up on an outstanding balance or payment plan.',
              trainer_checkin: 'Have a trainer reach out to boost engagement and attendance.',
              offer_freeze_or_downgrade: 'Offer a temporary freeze or lower-tier plan to retain the member.',
              other: 'No special action needed or general inquiry.',
            },
          },
          churn_risk: {
            type: 'score',
            instructions: 'Rate the churn / non-renewal risk of this member from lowest to highest.',
            criteria: [
              'Very low risk: engaged, active, plenty of time left.',
              'Low risk: minor friction or upcoming renewal with positive context.',
              'Moderate risk: expiring soon, low engagement, or pending balance.',
              'High risk: expired, frustrated, or explicitly considering leaving.',
            ],
          },
        },
      });

      if (!result.answers) {
        res.status(502).json({ error: 'لم تُرجع واجهة القرارات نتيجة.', feedback: result.prompt_feedback });
        return;
      }

      res.json({ answers: result.answers });
    } catch (err) {
      const e = extractGeminiError(err);
      res.status(e.status).json({ error: e.message });
    }
  },
);

// -----------------------------------------------------------------------------
// 2. Semantic Search & Embeddings (gemini-embedding-2)
// -----------------------------------------------------------------------------
router.post(
  '/app/:tenant/ai/embeddings/index',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  async (req: AuthRequest, res) => {
    try {
      const ctx = req.tenantCtx!;
      const rows = await db
        .select()
        .from(members)
        .where(and(eq(members.tenantId, ctx.tenant.id), eq(members.state, 'active')))
        .limit(40);

      if (rows.length === 0) {
        res.json({ indexedCount: 0, message: 'لا يوجد مشتركون نشطون للفهرسة.' });
        return;
      }

      const ai = getGeminiClient();
      const contents = rows.map(
        (m) => `الاسم: ${m.displayName} | القسم: ${m.department} | ملاحظات: ${m.notes ?? 'لا يوجد'} | انضم: ${m.joinedOn}`,
      );

      const embResult = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents,
      });

      const vectors = embResult.embeddings ?? [];
      let indexedCount = 0;
      for (let i = 0; i < rows.length; i++) {
        const vec = vectors[i]?.values;
        if (!vec || vec.length === 0) continue;
        await db
          .insert(memberEmbeddings)
          .values({
            tenantId: ctx.tenant.id,
            memberId: rows[i].id,
            contentText: contents[i],
            embedding: vec,
            model: 'gemini-embedding-2',
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [memberEmbeddings.tenantId, memberEmbeddings.memberId],
            set: {
              contentText: contents[i],
              embedding: vec,
              updatedAt: new Date(),
            },
          });
        indexedCount++;
      }

      res.json({ indexedCount });
    } catch (err) {
      const e = extractGeminiError(err);
      res.status(e.status).json({ error: e.message });
    }
  },
);

router.post(
  '/app/:tenant/ai/embeddings/search',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  async (req: AuthRequest, res) => {
    try {
      const body = z.object({ query: z.string().min(2).max(500) }).parse(req.body);
      const ctx = req.tenantCtx!;
      const indexed = await db
        .select({
          memberId: memberEmbeddings.memberId,
          contentText: memberEmbeddings.contentText,
          embedding: memberEmbeddings.embedding,
          displayName: members.displayName,
          department: members.department,
          phoneE164: members.phoneE164,
        })
        .from(memberEmbeddings)
        .innerJoin(
          members,
          and(eq(members.tenantId, memberEmbeddings.tenantId), eq(members.id, memberEmbeddings.memberId)),
        )
        .where(eq(memberEmbeddings.tenantId, ctx.tenant.id));

      if (indexed.length === 0) {
        res.status(400).json({ error: 'اضغط "فهرسة المشتركين" أولاً لإنشاء المتجهات الدلالية.' });
        return;
      }

      const ai = getGeminiClient();
      const queryEmb = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: [body.query],
      });
      const qVec = queryEmb.embeddings?.[0]?.values;
      if (!qVec || qVec.length === 0) {
        res.status(502).json({ error: 'تعذر توليد متجه البحث.' });
        return;
      }

      const ranked = indexed
        .map((row) => ({
          memberId: row.memberId,
          displayName: row.displayName,
          department: row.department,
          phoneE164: row.phoneE164,
          contentText: row.contentText,
          similarity: cosineSimilarity(qVec, row.embedding),
        }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, 10);

      res.json({ queryNormalized: normalizeArabic(body.query), results: ranked });
    } catch (err) {
      const e = extractGeminiError(err);
      res.status(e.status).json({ error: e.message });
    }
  },
);

// -----------------------------------------------------------------------------
// 3. Analyze Docs & Files (gemini-helium)
// -----------------------------------------------------------------------------
const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
]);

router.post(
  '/app/:tenant/ai/docs/analyze',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  upload.single('file'),
  async (req: AuthRequest, res) => {
    try {
      const question = String(req.body?.question ?? 'لخّص أهم النقاط واستخرج البيانات المنظمة باللغة العربية.').slice(0, 2000);
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'يرجى إرفاق ملف (PDF أو Word أو Excel أو PowerPoint أو نص).' });
        return;
      }
      if (!ALLOWED_DOC_MIMES.has(file.mimetype)) {
        res.status(400).json({ error: 'نوع الملف غير مدعوم. الأنواع المسموحة: PDF, DOCX, XLSX, PPTX, TXT, CSV.' });
        return;
      }

      const ai = getGeminiClient(undefined, 35_000);
      const base64 = file.buffer.toString('base64');
      const interaction = await withTransientRetry(() =>
        Promise.race([
          ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            system_instruction: 'أنت محلل عمليات مالية وتشغيلية محترف للأندية الرياضية. أجب باللغة العربية بوضوح واختصار مع نقاط منظمة.',
            input: [
              {
                type: 'document',
                mime_type: file.mimetype,
                data: base64,
              },
              {
                type: 'text',
                text: question,
              },
            ],
            store: false,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('timeout')), 32_000),
          ),
        ]),
      );

      res.json({
        fileName: file.originalname,
        analysis: interaction.output_text ?? getFullOutputText(interaction),
      });
    } catch (err) {
      const e = extractGeminiError(err);
      res.status(e.status).json({ error: e.message });
    }
  },
);

// -----------------------------------------------------------------------------
// 4. Analyze Images (gemini-helium, fast low thinking)
// -----------------------------------------------------------------------------
const ALLOWED_IMG_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

router.post(
  '/app/:tenant/ai/images/analyze',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  upload.single('image'),
  async (req: AuthRequest, res) => {
    try {
      const prompt = String(req.body?.prompt ?? 'حلل هذه الصورة الخاصة بالنادي أو إيصال التحويل أو المعدات وقدّم ملاحظات عملية بالعربية.').slice(0, 2000);
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'يرجى رفع صورة (PNG أو JPEG أو WebP).' });
        return;
      }
      if (!ALLOWED_IMG_MIMES.has(file.mimetype)) {
        res.status(400).json({ error: 'صيغة الصورة غير مدعومة.' });
        return;
      }

      const ai = getGeminiClient(undefined, 25_000);
      const interaction = await withTransientRetry(() =>
        Promise.race([
          ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            system_instruction: 'أنت خبير تشغيل أندية رياضية وفحص معدات وإيصالات. أجب باللغة العربية بدقة واختصار.',
            input: [
              {
                type: 'image',
                mime_type: file.mimetype,
                data: file.buffer.toString('base64'),
              },
              {
                type: 'text',
                text: prompt,
              },
            ],
            store: false,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('timeout')), 22_000),
          ),
        ]),
      );

      res.json({
        fileName: file.originalname,
        analysis: interaction.output_text ?? getFullOutputText(interaction),
      });
    } catch (err) {
      const e = extractGeminiError(err);
      res.status(e.status).json({ error: e.message });
    }
  },
);

// -----------------------------------------------------------------------------
// 5. Strategy Advisor (gemini-helium — Egyptian Arabic Visual Blueprint + Live Market Search)
// -----------------------------------------------------------------------------
const STRATEGY_BLUEPRINT_PROMPT = `أنت شريك وخبير إدارة وتشغيل جيمات في مصر (بتتكلم عامية مصرية حلوة ومفهومة وبسيطة زي ما أصحاب الجيمات بيتكلموا مع بعض، مش فصحى أكاديمية ولا كلام مترجم).
مهمتك تعمل لصاحب الجيم **خطة نمو مرسومة ومخططة بالكامل** تكون:
1. كلها بالعامية المصرية الطبيعية والذكية ("بص يا سيدي", "هنعمل كذا", "عشان تقفل البيعة", "اللي واقف علينا").
2. مبنية على **أرقام ناديه الحقيقية** اللي هتوصلك، وعلى **حقائق سوق الجيم في مصر** (الأسعار بالجنيه المصري، العادات زي ضغط الشغل، الجامعات، مواسم الصيف ورمضان، واتساب وإنستجرام وتيك توك، أنظمة الدفع إنستاباي وفودافون كاش والكاش).
3. عملية جداً ومباشرة بدون حشو ولا كلام عام.
4. الأرقام في growthChart تكون منطقية وواقعية وتزيد تدريجياً بناءً على حجم النادي الحالي (لو لسه عنده عدد قليل ابدأ من رقمه الفعلي وتوقع نمو معقول).
5. اكتب رسائل واتساب طبيعية بالعامية المصرية جاهزة للنسخ والإرسال فوراً.`;

const STRATEGY_BLUEPRINT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'عنوان قوي وملهم للخطة بالعامية المصرية' },
    summary: { type: 'string', description: 'ملخص في سطرين بالعامية يوضح الفكرة الكبيرة' },
    gymSnapshot: { type: 'string', description: 'قراءة صريحة لوضع النادي الحالي بناءً على أرقامه الحقيقية' },
    marketAnalysis: {
      type: 'object',
      properties: {
        demandTrends: { type: 'string' },
        competitorGap: { type: 'string' },
        pricingInsight: { type: 'string' },
        targetAudience: { type: 'string' },
      },
      required: ['demandTrends', 'competitorGap', 'pricingInsight', 'targetAudience'],
    },
    kpis: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          current: { type: 'string' },
          target: { type: 'string' },
          tip: { type: 'string' },
        },
        required: ['label', 'current', 'target', 'tip'],
      },
    },
    offers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          priceEgp: { type: 'number' },
          duration: { type: 'string' },
          hook: { type: 'string' },
          target: { type: 'string' },
          whyItWorks: { type: 'string' },
        },
        required: ['name', 'priceEgp', 'duration', 'hook', 'target', 'whyItWorks'],
      },
    },
    roadmap: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          phase: { type: 'string' },
          timeframe: { type: 'string' },
          title: { type: 'string' },
          goal: { type: 'string' },
          actions: { type: 'array', items: { type: 'string' } },
          kpi: { type: 'string' },
        },
        required: ['phase', 'timeframe', 'title', 'goal', 'actions', 'kpi'],
      },
    },
    growthChart: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          members: { type: 'number' },
          revenueEgp: { type: 'number' },
        },
        required: ['label', 'members', 'revenueEgp'],
      },
    },
    whatsappTemplates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          audience: { type: 'string' },
          message: { type: 'string' },
        },
        required: ['title', 'audience', 'message'],
      },
    },
    risks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          risk: { type: 'string' },
          fix: { type: 'string' },
        },
        required: ['risk', 'fix'],
      },
    },
  },
  required: [
    'title',
    'summary',
    'gymSnapshot',
    'marketAnalysis',
    'kpis',
    'offers',
    'roadmap',
    'growthChart',
    'whatsappTemplates',
    'risks',
  ],
};

const StrategyBlueprintSchema = z.object({
  question: z.string().min(3).max(4000),
  depth: z.enum(['minimal', 'low', 'medium']).optional().default('minimal'),
  useWebSearch: z.boolean().optional().default(true),
});

router.post(
  '/app/:tenant/ai/strategy/blueprint',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  async (req: AuthRequest, res) => {
    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    try {
      const body = StrategyBlueprintSchema.parse(req.body);
      const ctx = req.tenantCtx!;
      const ai = getGeminiClient();

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const sendEvent = (event: string, data: unknown) => {
        if (closed || res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      // Stage 1: Real gym metrics from PostgreSQL
      sendEvent('stage', { step: 1, label: 'بنجمع أرقام ناديك الحقيقية...' });
      const todayCairo = getCairoToday();
      const monthStartUtc = cairoLocalDayStartUtc(`${todayCairo.slice(0, 7)}-01`);

      const [memberRows, subRows, freezeRows, planRows, monthPaymentRows] = await Promise.all([
        db.select().from(members).where(eq(members.tenantId, ctx.tenant.id)),
        db
          .select()
          .from(subscriptions)
          .where(and(eq(subscriptions.tenantId, ctx.tenant.id), eq(subscriptions.recordState, 'valid')))
          .orderBy(desc(subscriptions.endsBefore)),
        db.select().from(subscriptionFreezes).where(eq(subscriptionFreezes.tenantId, ctx.tenant.id)),
        db
          .select()
          .from(gymPlans)
          .where(and(eq(gymPlans.tenantId, ctx.tenant.id), isNull(gymPlans.archivedAt))),
        db
          .select({ amountCents: payments.amountCents })
          .from(payments)
          .where(and(eq(payments.tenantId, ctx.tenant.id), gte(payments.paidAt, monthStartUtc))),
      ]);

      const freezesBySub = new Map<string, (typeof freezeRows)[number][]>();
      for (const f of freezeRows) {
        const list = freezesBySub.get(f.subscriptionId) ?? [];
        list.push(f);
        freezesBySub.set(f.subscriptionId, list);
      }

      const subsByMember = new Map<string, (typeof subRows)[number][]>();
      for (const s of subRows) {
        const list = subsByMember.get(s.memberId) ?? [];
        list.push(s);
        subsByMember.set(s.memberId, list);
      }

      let activeMembers = 0;
      let expiringMembers = 0;
      let expiredMembers = 0;
      let frozenMembers = 0;

      for (const m of memberRows) {
        const mSubs = subsByMember.get(m.id) ?? [];
        let best: ReturnType<typeof computeCoverageState> = 'none';
        for (const s of mSubs) {
          const st = computeCoverageState({ ...s, freezes: freezesBySub.get(s.id) ?? [] }, todayCairo);
          if (st === 'active') {
            best = 'active';
            break;
          }
          if (st === 'expiring') best = 'expiring';
          else if (st === 'frozen' && best !== 'expiring') best = 'frozen';
          else if (st === 'expired' && best === 'none') best = 'expired';
        }
        if (best === 'active') activeMembers++;
        else if (best === 'expiring') {
          activeMembers++;
          expiringMembers++;
        } else if (best === 'frozen') frozenMembers++;
        else if (best === 'expired') expiredMembers++;
      }

      const monthRevenueEgp =
        monthPaymentRows.reduce((sum, p) => sum + Number(p.amountCents), 0) / 100;

      const gymStats = {
        gymName: ctx.tenant.name,
        totalMembers: memberRows.length,
        activeMembers,
        expiringMembers,
        expiredMembers,
        frozenMembers,
        monthRevenueEgp,
        plansCount: planRows.length,
      };

      const plansSummary = planRows.length
        ? planRows
            .slice(0, 8)
            .map((p) => `${p.name} (${Math.round(Number(p.priceCents) / 100)} ج.م لكل ${p.durationCount} ${p.durationUnit})`)
            .join('، ')
        : 'لسه مفيش باقات مضافة';

      sendEvent('stats', { gymStats });

      // Stage 2: Optional live Egyptian fitness market grounding via Google Search
      let marketNotes = '';
      const sources: Array<{ url: string; title?: string }> = [];

      if (body.useWebSearch) {
        sendEvent('stage', { step: 2, label: 'بنحلل سوق الجيم في مصر دلوقتي من الويب...' });
        try {
          const searchInteraction = await ai.interactions.create({
            model: 'gemini-helium',
            system_instruction:
              'اكتب ملخص سريع ومباشر بالعامية المصرية (5 سطور بالكتير) عن متوسط أسعار اشتراكات الجيم في مصر في 2026، وأشهر العروض والمشاكل اللي بتقابل أصحاب الجيمات دلوقتي بخصوص سؤال المستخدم.',
            input: `ابحث عن سوق الجيم واللياقة البدنية في مصر 2026 وأسعار الاشتراكات وعروض زيادة المشتركين بما يخص: ${body.question}`,
            tools: [{ type: 'google_search' }],
            generation_config: { thinking_level: 'minimal' },
            store: false,
          });
          marketNotes = getFullOutputText(searchInteraction).trim();
          const seenUrls = new Set<string>();
          for (const step of searchInteraction.steps ?? []) {
            if (step.type === 'model_output') {
              for (const block of step.content ?? []) {
                if (block.type === 'text') {
                  for (const ann of block.annotations ?? []) {
                    if (ann.type === 'url_citation' && ann.url && !seenUrls.has(ann.url)) {
                      seenUrls.add(ann.url);
                      sources.push({ url: ann.url, title: ann.title });
                    }
                  }
                }
              }
            }
          }
        } catch {
          // Gracefully continue without web search if quota/feature unavailable
        }
      }

      if (closed) return;
      sendEvent('market', { sources, marketNotes: marketNotes || null });

      // Stage 3: Build structured Egyptian Arabic Visual Blueprint JSON
      sendEvent('stage', { step: 3, label: 'بنرسم الخطة والباقات والتوقعات بالأرقام...' });

      const userPrompt = [
        `سؤال صاحب الجيم: ${body.question}`,
        '',
        `بيانات ناديه الحقيقية النهاردة (${todayCairo}):`,
        `- اسم النادي: ${ctx.tenant.name}`,
        `- إجمالي المشتركين المسجلين: ${memberRows.length}`,
        `- النشطين دلوقتي: ${activeMembers} (منهم ${expiringMembers} قربوا يخلصوا خلال 7 أيام)`,
        `- المنتهية اشتراكاتهم: ${expiredMembers}`,
        `- المجمّدين: ${frozenMembers}`,
        `- تحصيل الشهر الحالي: ${Math.round(monthRevenueEgp)} ج.م`,
        `- الباقات الموجودة: ${plansSummary}`,
        marketNotes ? `\nمعلومات حديثة من بحث السوق في مصر:\n${marketNotes}` : '',
        '',
        'المطلوب في الـ JSON:',
        '- 4 مؤشرات KPI واضحة في kpis.',
        '- 3 عروض/باقات واقعية في offers بأسعار مناسبة للسوق المصري.',
        '- 4 مراحل تنفيذ زمنية واضحة في roadmap (كل مرحلة فيها 3-4 خطوات عملية).',
        '- 4 نقاط في growthChart (مثلاً: الوضع الحالي، أسبوع 1/2 أو شهر 1، شهر 2، شهر 3) توضح تطور members و revenueEgp بشكل منطقي.',
        '- رسالتين واتساب جاهزين في whatsappTemplates بالعامية المصرية.',
        '- 3 مطبّات وحلولها في risks.',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await withTransientRetry(() =>
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: STRATEGY_BLUEPRINT_PROMPT,
          input: userPrompt,
          generation_config: {
            thinking_level: body.depth,
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: STRATEGY_BLUEPRINT_SCHEMA,
          },
          store: false,
        }),
      );

      const rawJson = getFullOutputText(interaction).trim();
      let plan: unknown;
      try {
        plan = JSON.parse(rawJson);
      } catch {
        // Strip markdown fences if any
        const cleaned = rawJson.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
        plan = JSON.parse(cleaned);
      }

      sendEvent('plan', { plan, sources, gymStats, marketNotes: marketNotes || null });
      sendEvent('done', { ok: true });
      if (!res.writableEnded) res.end();
    } catch (err) {
      const e = extractGeminiError(err);
      if (!res.headersSent) {
        res.status(e.status).json({ error: e.message });
      } else if (!res.writableEnded) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: e.message })}\n\n`);
        res.end();
      }
    }
  },
);

const STRATEGY_SYSTEM_PROMPT =
  'أنت شريك عملي لنمو وإدارة الجيمات في مصر. اتكلم عامية مصرية سهلة وواضحة ومباشرة في خطة عملية بالجنيه المصري بدون حشو.';

const StrategySchema = z.object({
  question: z.string().min(3).max(4000),
  depth: z.enum(['minimal', 'low', 'medium', 'high']).optional().default('minimal'),
});

router.post(
  '/app/:tenant/ai/strategy/stream',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  async (req: AuthRequest, res) => {
    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    try {
      const body = StrategySchema.parse(req.body);
      const ai = getGeminiClient();

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const sendEvent = (event: string, data: unknown) => {
        if (closed || res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const stream = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: STRATEGY_SYSTEM_PROMPT,
        input: body.question,
        generation_config: {
          thinking_level: body.depth,
        },
        stream: true,
        store: false,
      });

      for await (const event of stream) {
        if (closed) break;
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          sendEvent('delta', { text: event.delta.text });
        }
      }

      sendEvent('done', { ok: true });
      if (!res.writableEnded) res.end();
    } catch (err) {
      const e = extractGeminiError(err);
      if (!res.headersSent) {
        res.status(e.status).json({ error: e.message });
      } else if (!res.writableEnded) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: e.message })}\n\n`);
        res.end();
      }
    }
  },
);

router.post(
  '/app/:tenant/ai/strategy/think',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  async (req: AuthRequest, res) => {
    try {
      const body = StrategySchema.parse(req.body);
      const ai = getGeminiClient();
      const interaction = await withTransientRetry(() =>
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: STRATEGY_SYSTEM_PROMPT,
          input: body.question,
          generation_config: {
            thinking_level: body.depth,
          },
          store: false,
        }),
      );

      const thoughts = (interaction.steps ?? [])
        .filter((s: any) => s.type === 'thought')
        .map((s: any) =>
          (s.summary ?? [])
            .filter((c: any) => c.type === 'text')
            .map((c: any) => c.text)
            .join(''),
        )
        .filter(Boolean);

      res.json({
        answer: getFullOutputText(interaction),
        thoughts,
      });
    } catch (err) {
      const e = extractGeminiError(err);
      res.status(e.status).json({ error: e.message });
    }
  },
);

// -----------------------------------------------------------------------------
// 6. Editable Layered SVG (gemini-3.5-flash-lite — fast, free-tier compatible)
// -----------------------------------------------------------------------------
function sanitizeGeneratedSvg(raw: string): string | null {
  const cleanedFences = raw
    .replace(/^\s*```(?:svg|xml|html)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  const match = cleanedFences.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) return null;
  const svg = match[0]
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
  if (!/viewBox\s*=/i.test(svg)) {
    return svg.replace(/<svg/i, '<svg viewBox="0 0 512 512"');
  }
  return svg;
}

router.post(
  '/app/:tenant/ai/layers/svg',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  async (req: AuthRequest, res) => {
    try {
      const body = z.object({ prompt: z.string().min(4).max(1500) }).parse(req.body);
      const ai = getGeminiClient('v1beta', 45_000);
      const interaction = await withTransientRetry(() =>
        Promise.race([
          ai.interactions.create({
            model: 'gemini-3.5-flash-lite',
            system_instruction:
              'You are a senior vector graphic designer. Return ONLY raw valid SVG XML starting with <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"> and ending with </svg>. No markdown fences, no commentary, no scripts, no external fonts or URLs. Organize the artwork cleanly into 3 to 6 semantic top-level <g id="..."> layers (e.g. id="layer-background", id="layer-badge", id="layer-icon", id="layer-accent", id="layer-text"). Use crisp geometric vector paths/shapes, balanced composition, clean modern style, and solid hex fills (avoid pure white/black only if accent restyling helps — keep background dark/neutral and main accent clearly distinguishable). Include 1 clean editable <text> label if the prompt suggests a logo/badge/brand.',
            input: `صمّم رسم SVG طبقي حديث وعالي الدقة بناءً على الوصف التالي:\n${body.prompt}`,
            store: false,
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('timeout')), 40_000),
          ),
        ]),
      );

      const rawText = interaction.output_text ?? getFullOutputText(interaction);
      const svgContent = sanitizeGeneratedSvg(rawText);

      if (!svgContent) {
        res.status(502).json({ error: 'لم يتم إرجاع ملف SVG صالح من النموذج. حاول مرة أخرى بوصف أوضح.' });
        return;
      }

      res.json({ svg: svgContent, previewDataUrl: null });
    } catch (err) {
      const e = extractGeminiError(err);
      res.status(e.status).json({ error: e.message });
    }
  },
);

// -----------------------------------------------------------------------------
// 7. Deep Research (deep-research-preview-04-2026)
// -----------------------------------------------------------------------------
router.post(
  '/app/:tenant/ai/research/start',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  async (req: AuthRequest, res) => {
    try {
      const body = z.object({ topic: z.string().min(5).max(2000) }).parse(req.body);
      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        agent: 'deep-research-preview-04-2026',
        input: `أجرِ بحثًا معمّقًا باللغة العربية حول: ${body.topic}. قدّم ملخصًا تنفيذيًا، مقارنة بالأرقام، ومصادر موثقة.`,
        agent_config: {
          type: 'deep-research',
          thinking_summaries: 'auto',
        },
        background: true,
      });
      res.json({ interactionId: interaction.id, status: interaction.status });
    } catch (err) {
      const e = extractGeminiError(err);
      res.status(e.status).json({ error: e.message });
    }
  },
);

router.get(
  '/app/:tenant/ai/research/:id',
  requireAuth,
  requireTenantStaff,
  requirePermission('useAiTools', 'استخدام أدوات الذكاء غير متاح حسب صلاحياتك.'),
  async (req: AuthRequest, res) => {
    try {
      const id = String(req.params['id'] ?? '').trim();
      if (!id) {
        res.status(400).json({ error: 'معرّف البحث مطلوب.' });
        return;
      }
      const ai = getGeminiClient();
      const result = await ai.interactions.get(id);

      const sources: Array<{ url: string; title?: string }> = [];
      const thoughts: string[] = [];
      for (const step of result.steps ?? []) {
        if (step.type === 'thought') {
          const text = (step.summary ?? [])
            .filter((c: any) => c.type === 'text')
            .map((c: any) => c.text)
            .join('');
          if (text) thoughts.push(text);
        }
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  sources.push({ url: ann.url, title: ann.title });
                }
              }
            }
          }
        }
      }

      res.json({
        interactionId: result.id,
        status: result.status,
        report: getFullOutputText(result),
        thoughts,
        sources,
        error: result.errors?.[0]?.message ?? (result.errors?.length ? JSON.stringify(result.errors) : null),
      });
    } catch (err) {
      const e = extractGeminiError(err);
      res.status(e.status).json({ error: e.message });
    }
  },
);

export default router;
