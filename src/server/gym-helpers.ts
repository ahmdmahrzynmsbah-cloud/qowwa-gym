import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { auditEvents, idempotencyKeys, outbox } from '../db/schema.ts';

export function makeRequestId(): string {
  return crypto.randomUUID();
}

export function hashFingerprint(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload ?? {})).digest('hex');
}

export function generateReceiptNo(): string {
  const num = crypto.randomInt(100000, 1000000);
  return `R-${num}`;
}

export function slugifyGymName(name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
  if (ascii.length >= 2) return `${ascii}-${crypto.randomBytes(2).toString('hex')}`;
  return `gym-${crypto.randomBytes(3).toString('hex')}`;
}

export function serializeBigInt<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
  ) as T;
}

export async function recordAudit(
  tx: any,
  params: {
    tenantId: string;
    actorUserId: string | null;
    branchId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    before?: unknown;
    after?: unknown;
    requestId: string;
  },
) {
  await tx.insert(auditEvents).values({
    tenantId: params.tenantId,
    actorUserId: params.actorUserId,
    branchId: params.branchId ?? null,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId ?? null,
    before: params.before ? serializeBigInt(params.before) : null,
    after: params.after ? serializeBigInt(params.after) : null,
    requestId: params.requestId,
  });
}

export async function enqueueOutbox(
  tx: any,
  params: {
    tenantId: string;
    topic: string;
    payload: unknown;
    dedupeKey: string;
  },
) {
  await tx
    .insert(outbox)
    .values({
      tenantId: params.tenantId,
      topic: params.topic,
      payload: serializeBigInt(params.payload),
      dedupeKey: params.dedupeKey,
      state: 'pending',
    })
    .onConflictDoNothing();
}

export async function checkIdempotency(
  tenantId: string,
  actorUserId: string,
  operation: string,
  key: string | undefined,
  fingerprint: string,
): Promise<{ hit: true; response: unknown } | { hit: false; conflict: boolean }> {
  if (!key || key.trim().length < 4) return { hit: false, conflict: false };
  const cleanKey = key.trim().slice(0, 128);
  const rows = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.tenantId, tenantId),
        eq(idempotencyKeys.actorUserId, actorUserId),
        eq(idempotencyKeys.operation, operation),
        eq(idempotencyKeys.key, cleanKey),
      ),
    )
    .limit(1);

  if (rows.length === 0) return { hit: false, conflict: false };
  const existing = rows[0];
  if (existing.requestFingerprint !== fingerprint) {
    return { hit: false, conflict: true };
  }
  return { hit: true, response: existing.response };
}

export async function saveIdempotency(
  tx: any,
  tenantId: string,
  actorUserId: string,
  operation: string,
  key: string | undefined,
  fingerprint: string,
  response: unknown,
) {
  if (!key || key.trim().length < 4) return;
  const cleanKey = key.trim().slice(0, 128);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await tx
    .insert(idempotencyKeys)
    .values({
      tenantId,
      actorUserId,
      operation,
      key: cleanKey,
      requestFingerprint: fingerprint,
      response: serializeBigInt(response),
      expiresAt,
    })
    .onConflictDoNothing();
}

/**
 * Generates a real .xlsx buffer using ExcelJS.
 * All user-controlled text values are explicitly stored as plain string cells to prevent formula injection.
 */
export async function buildSafeXlsxBuffer(
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  numericColumns: number[] = [],
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName, { views: [{ rightToLeft: true }] });
  const headerRow = sheet.addRow(headers);
  headerRow.font = { bold: true };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFE8EEA8' },
  };

  for (const r of rows) {
    const row = sheet.addRow([]);
    r.forEach((cellVal, idx) => {
      const cell = row.getCell(idx + 1);
      if (numericColumns.includes(idx) && typeof cellVal === 'number' && Number.isFinite(cellVal)) {
        cell.value = cellVal;
      } else {
        // Explicit literal string value: ExcelJS will never interpret as formula
        cell.value = cellVal === null || cellVal === undefined ? '' : String(cellVal);
        cell.numFmt = '@';
      }
    });
  }

  sheet.columns.forEach((col) => {
    col.width = 20;
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
