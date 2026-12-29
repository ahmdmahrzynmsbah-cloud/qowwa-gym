import { GoogleGenAI } from '@google/genai';

export interface PlatformChannelSnapshot {
  accountHolder: string | null;
  instapayHandle: string | null;
  walletNumber: string | null;
  bankName: string | null;
  bankAccount: string | null;
  bankIban: string | null;
}

export interface ReceiptVerificationResult {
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

const RECEIPT_SCHEMA = {
  type: 'object',
  properties: {
    isPaymentReceipt: { type: 'boolean' },
    isReadable: { type: 'boolean' },
    looksAuthentic: { type: 'boolean' },
    confidence: { type: 'number', description: 'Integer confidence percentage from 0 to 100 (e.g., 95).' },
    detectedAmountEgp: { type: ['number', 'null'] },
    detectedCurrency: { type: ['string', 'null'] },
    detectedMethod: {
      type: 'string',
      enum: ['instapay', 'vodafone_cash', 'bank_transfer', 'other', 'unknown'],
    },
    detectedSender: { type: ['string', 'null'] },
    detectedRecipient: { type: ['string', 'null'] },
    detectedReferenceNo: { type: ['string', 'null'] },
    detectedDateText: { type: ['string', 'null'] },
    summaryAr: { type: 'string' },
    redFlags: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'isPaymentReceipt',
    'isReadable',
    'looksAuthentic',
    'confidence',
    'detectedMethod',
    'summaryAr',
    'redFlags',
  ],
};

function getOutputText(interaction: any): string {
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

export function normalizeRef(val: string | null | undefined): string {
  if (!val) return '';
  return val.replace(/[\s\-_#]+/g, '').toLowerCase();
}

function normalizePhoneOrHandle(val: string | null | undefined): string {
  if (!val) return '';
  return val
    .trim()
    .toLowerCase()
    .replace(/[\s\-_()]+/g, '')
    .replace(/^\+?20/, '0');
}

function checkRecipientMatch(
  detectedRecipient: string | null,
  channels: PlatformChannelSnapshot,
): boolean | null {
  const candidates = [
    channels.instapayHandle,
    channels.walletNumber,
    channels.bankAccount,
    channels.bankIban,
    channels.accountHolder,
  ]
    .map((c) => normalizePhoneOrHandle(c))
    .filter((c) => c.length >= 4);

  if (candidates.length === 0) return null; // Not configured yet
  const det = normalizePhoneOrHandle(detectedRecipient);
  if (!det || det.length < 3) return null; // Recipient not clearly visible in screenshot

  return candidates.some((c) => det.includes(c) || c.includes(det));
}

export async function verifyReceiptWithGemini(params: {
  buffer: Buffer;
  mimeType: string;
  expectedPriceCents: bigint;
  typedPaymentMethod: string;
  typedSenderInfo: string;
  typedReferenceNo: string;
  channels: PlatformChannelSnapshot;
  isDuplicateRefChecker: (candidateRefs: string[]) => Promise<boolean>;
}): Promise<ReceiptVerificationResult> {
  const verifiedAt = new Date().toISOString();
  const expectedEgp = Number(params.expectedPriceCents) / 100;
  const typedRefNorm = normalizeRef(params.typedReferenceNo);

  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    const isDuplicate = typedRefNorm
      ? await params.isDuplicateRefChecker([typedRefNorm])
      : false;
    return {
      aiStatus: 'unavailable',
      verdict: isDuplicate ? 'mismatch' : 'needs_review',
      confidence: 0,
      summaryAr: isDuplicate
        ? 'تم رصد استخدام نفس الرقم المرجعي في طلب آخر مسبقًا.'
        : 'تم حفظ الإيصال للمراجعة اليدوية.',
      redFlags: isDuplicate ? ['الرقم المرجعي مكرر في طلب سابق.'] : [],
      autoRejectReason: isDuplicate ? 'الرقم المرجعي مُستخدم في طلب آخر مسبقًا. يرجى إرفاق إيصال التحويل الصحيح.' : null,
      verifiedAt,
      checks: {
        isPaymentReceipt: true,
        isReadable: true,
        looksAuthentic: true,
        amountMatches: null,
        referenceMatches: null,
        notDuplicate: !isDuplicate,
        recipientMatches: null,
      },
      extracted: {
        amountEgp: null,
        currency: 'EGP',
        method: params.typedPaymentMethod,
        sender: params.typedSenderInfo,
        recipient: null,
        referenceNo: params.typedReferenceNo,
        dateText: null,
      },
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
        timeout: 20_000,
      },
    });

    const isPdf = params.mimeType === 'application/pdf';
    const contentPart = isPdf
      ? {
          type: 'document' as const,
          mime_type: 'application/pdf',
          data: params.buffer.toString('base64'),
        }
      : {
          type: 'image' as const,
          mime_type: params.mimeType,
          data: params.buffer.toString('base64'),
        };

    const promptText = [
      'افحص هذا الملف المرفق بدقة شديدة لتحديد ما إذا كان إيصال تحويل مالي حقيقي وواضح (إنستاباي InstaPay، فودافون كاش / محفظة إلكترونية، أو تحويل بنكي مصري).',
      `المبلغ المطلوب للطلب: ${expectedEgp} جنيه مصري (EGP).`,
      `الطريقة التي اختارها العميل: ${params.typedPaymentMethod}.`,
      `رقم/حساب المحوِّل الذي أدخله العميل: ${params.typedSenderInfo}.`,
      `الرقم المرجعي الذي أدخله العميل: ${params.typedReferenceNo}.`,
      params.channels.instapayHandle ? `حساب InstaPay الرسمي للمنصة: ${params.channels.instapayHandle}` : '',
      params.channels.walletNumber ? `رقم المحفظة الرسمية للمنصة: ${params.channels.walletNumber}` : '',
      params.channels.bankAccount ? `رقم الحساب البنكي للمنصة: ${params.channels.bankAccount}` : '',
      params.channels.accountHolder ? `اسم صاحب الحساب المستلم: ${params.channels.accountHolder}` : '',
      'استخرج القيم الفعلية من الصورة/الملف كما هي بدون تخمين. إذا كانت الصورة ليست إيصال دفع، أو مطموسة، أو فيها تعديل واضح بالأرقام/النصوص، أو المبلغ مختلف، أضف ذلك بوضوح في redFlags باللغة العربية واجعل summaryAr جملة عربية مختصرة وواضحة.',
      'اجعل detectedAmountEgp رقمًا فقط (مثال: 300 أو 800.5) أو null إذا غير واضح.',
      'اجعل confidence رقمًا من 0 إلى 100 يعبّر عن ثقتك في صحة ووضوح الإيصال.',
    ]
      .filter(Boolean)
      .join('\n');

    const interactionPromise = ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      system_instruction:
        'أنت نظام تدقيق مالي آلي صارم ودقيق لفحص إيصالات التحويل المصرية. لا تجامل أبدًا؛ أعد JSON فقط مطابق للمخطط المطلوب. اكتب summaryAr وredFlags باللغة العربية الفصيحة الواضحة.',
      input: [contentPart, { type: 'text', text: promptText }],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: RECEIPT_SCHEMA,
      },
      generation_config: {
        thinking_level: 'low',
      },
      store: false,
    });

    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const interaction = await Promise.race([
      interactionPromise,
      new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error('RECEIPT_AI_TIMEOUT')), 20_000);
      }),
    ]).finally(() => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    });

    const rawText = getOutputText(interaction).trim();
    const cleanedJson = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(cleanedJson);

    const isPaymentReceipt = Boolean(parsed.isPaymentReceipt);
    const isReadable = Boolean(parsed.isReadable);
    const looksAuthentic = Boolean(parsed.looksAuthentic);
    const rawConf = Number(parsed.confidence ?? 0);
    const normalizedConf = rawConf > 0 && rawConf <= 1 ? rawConf * 100 : rawConf;
    const confidence = Math.max(0, Math.min(100, Math.round(normalizedConf)));
    const detectedAmountEgp =
      typeof parsed.detectedAmountEgp === 'number' && Number.isFinite(parsed.detectedAmountEgp)
        ? parsed.detectedAmountEgp
        : null;
    const detectedRef =
      typeof parsed.detectedReferenceNo === 'string' && parsed.detectedReferenceNo.trim()
        ? parsed.detectedReferenceNo.trim()
        : null;
    const detectedRefNorm = normalizeRef(detectedRef);

    const redFlags: string[] = Array.isArray(parsed.redFlags)
      ? parsed.redFlags.map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, 6)
      : [];

    // Deterministic amount comparison (allow <= 1 EGP rounding tolerance)
    let amountMatches: boolean | null = null;
    if (detectedAmountEgp !== null) {
      amountMatches = Math.abs(Math.round(detectedAmountEgp * 100) - Number(params.expectedPriceCents)) <= 100;
      if (!amountMatches) {
        redFlags.push(`المبلغ الظاهر في الإيصال (${detectedAmountEgp} ج.م) لا يطابق قيمة الباقة (${expectedEgp} ج.م).`);
      }
    }

    // Deterministic reference comparison
    let referenceMatches: boolean | null = null;
    if (typedRefNorm && detectedRefNorm) {
      referenceMatches =
        typedRefNorm === detectedRefNorm ||
        detectedRefNorm.includes(typedRefNorm) ||
        typedRefNorm.includes(detectedRefNorm);
      if (!referenceMatches) {
        redFlags.push('الرقم المرجعي الظاهر في الإيصال لا يطابق الرقم الذي أدخلته.');
      }
    }

    // Duplicate reference protection across other orders
    const refsToCheck = Array.from(new Set([typedRefNorm, detectedRefNorm].filter((r) => r.length >= 4)));
    const isDuplicate = refsToCheck.length > 0 ? await params.isDuplicateRefChecker(refsToCheck) : false;
    if (isDuplicate) {
      redFlags.push('تم استخدام هذا الرقم المرجعي في طلب دفع سابق بالفعل.');
    }

    // Recipient check against live configured platform channels
    const recipientMatches = checkRecipientMatch(
      typeof parsed.detectedRecipient === 'string' ? parsed.detectedRecipient : null,
      params.channels,
    );
    if (recipientMatches === false) {
      redFlags.push('الحساب المستلم الظاهر في الإيصال لا يطابق حساب المنصة الرسمي.');
    }

    const uniqueFlags = Array.from(new Set(redFlags));

    // Determine final verdict & whether to auto-reject obvious invalid/fraudulent uploads
    let verdict: 'matched' | 'mismatch' | 'needs_review' = 'needs_review';
    let autoRejectReason: string | null = null;

    if (!isPaymentReceipt) {
      verdict = 'mismatch';
      autoRejectReason = 'الملف المرفوع لا يبدو كإيصال تحويل مالي. يرجى رفع سكرين شوت واضح لإتمام التحويل.';
    } else if (!looksAuthentic) {
      verdict = 'mismatch';
      autoRejectReason = 'رصد الفحص التلقائي عدم موثوقية أو تعديلًا محتملاً في الإيصال. يرجى رفع السكرين الأصلي المباشر.';
    } else if (isDuplicate) {
      verdict = 'mismatch';
      autoRejectReason = 'الرقم المرجعي لهذا التحويل مُستخدم مسبقًا في طلب آخر. يرجى رفع إيصال التحويل الجديد.';
    } else if (amountMatches === false) {
      verdict = 'mismatch';
      autoRejectReason = `المبلغ الظاهر في الإيصال (${detectedAmountEgp} ج.م) لا يطابق قيمة الباقة المطلوبة (${expectedEgp} ج.م).`;
    } else if (!isReadable) {
      verdict = 'mismatch';
      autoRejectReason = 'صورة الإيصال غير واضحة أو غير مقروءة. يرجى تصوير أو رفع سكرين شوت أوضح يظهر فيه المبلغ والرقم المرجعي.';
    } else if (recipientMatches === false) {
      verdict = 'mismatch';
      autoRejectReason = 'الحساب المستلم في الإيصال لا يطابق بيانات التحويل الخاصة بالمنصة. تأكد من الإيصال الصحيح وأعد الرفع.';
    } else if (
      isPaymentReceipt &&
      isReadable &&
      looksAuthentic &&
      amountMatches === true &&
      referenceMatches !== false &&
      !isDuplicate &&
      confidence >= 75 &&
      uniqueFlags.length === 0
    ) {
      verdict = 'matched';
    } else {
      verdict = 'needs_review';
    }

    const summaryAr =
      typeof parsed.summaryAr === 'string' && parsed.summaryAr.trim()
        ? parsed.summaryAr.trim()
        : verdict === 'matched'
          ? 'تم فحص الإيصال تلقائيًا وتطابقت بياناته مع الطلب.'
          : verdict === 'mismatch'
            ? uniqueFlags[0] ?? 'تم رصد عدم تطابق في بيانات الإيصال.'
            : 'تم استلام الإيصال بنجاح ويحتاج تأكيد مراجع سريع.';

    return {
      aiStatus: 'ok',
      verdict,
      confidence,
      summaryAr,
      redFlags: uniqueFlags,
      autoRejectReason,
      verifiedAt,
      checks: {
        isPaymentReceipt,
        isReadable,
        looksAuthentic,
        amountMatches,
        referenceMatches,
        notDuplicate: !isDuplicate,
        recipientMatches,
      },
      extracted: {
        amountEgp: detectedAmountEgp,
        currency: typeof parsed.detectedCurrency === 'string' ? parsed.detectedCurrency : null,
        method: typeof parsed.detectedMethod === 'string' ? parsed.detectedMethod : null,
        sender: typeof parsed.detectedSender === 'string' ? parsed.detectedSender : null,
        recipient: typeof parsed.detectedRecipient === 'string' ? parsed.detectedRecipient : null,
        referenceNo: detectedRef,
        dateText: typeof parsed.detectedDateText === 'string' ? parsed.detectedDateText : null,
      },
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.warn('Receipt AI verification unavailable:', errMsg);
    const isDuplicate = typedRefNorm
      ? await params.isDuplicateRefChecker([typedRefNorm])
      : false;
    return {
      aiStatus: 'unavailable',
      verdict: isDuplicate ? 'mismatch' : 'needs_review',
      confidence: 0,
      summaryAr: isDuplicate
        ? 'تم رصد استخدام نفس الرقم المرجعي في طلب آخر مسبقًا.'
        : 'تم رفع الإيصال بنجاح وسيُراجَع يدويًا لعدم توفر الفحص الآلي لحظيًا.',
      redFlags: isDuplicate ? ['الرقم المرجعي مكرر في طلب سابق.'] : [],
      autoRejectReason: isDuplicate ? 'الرقم المرجعي مُستخدم في طلب آخر مسبقًا.' : null,
      verifiedAt,
      checks: {
        isPaymentReceipt: true,
        isReadable: true,
        looksAuthentic: true,
        amountMatches: null,
        referenceMatches: null,
        notDuplicate: !isDuplicate,
        recipientMatches: null,
      },
      extracted: {
        amountEgp: null,
        currency: 'EGP',
        method: params.typedPaymentMethod,
        sender: params.typedSenderInfo,
        recipient: null,
        referenceNo: params.typedReferenceNo,
        dateText: null,
      },
    };
  }
}
