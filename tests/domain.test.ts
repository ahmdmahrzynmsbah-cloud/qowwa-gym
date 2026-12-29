import assert from 'node:assert/strict';
import { addDays, computeEndsBefore, diffDays, inclusiveEndDate, maxDate, cairoLocalDayStartUtc } from '../src/domain/cairo.ts';
import { computeDiscountCents, computeOutstanding, parseEgpToPiastres, formatPiastresToEgp } from '../src/domain/money.ts';
import { computeCoverageState, isEligibleForAttendance } from '../src/domain/coverage.ts';
import { normalizeArabic } from '../src/domain/arabic.ts';
import { sanitizeCsvCell, buildCsvWithBom } from '../src/domain/export-sanitize.ts';
import { normalizePhoneE164 } from '../src/domain/phone.ts';

// 1. Cairo date math & half-open ranges
assert.equal(computeEndsBefore('2026-12-25', 1, 'day'), '2026-12-26');
assert.equal(inclusiveEndDate('2026-12-26'), '2026-12-25');
assert.equal(computeEndsBefore('2026-12-25', 1, 'week'), '2027-01-01');
assert.equal(computeEndsBefore('2026-01-31', 1, 'month'), '2026-02-28'); // Non-leap year clamping
assert.equal(computeEndsBefore('2024-01-31', 1, 'month'), '2024-02-29'); // Leap year clamping
assert.equal(diffDays('2026-12-01', '2026-12-25'), 24);
assert.equal(maxDate('2026-12-25', '2027-01-05'), '2027-01-05');
assert.equal(addDays('2026-12-31', 1), '2027-01-01');
const cairoMidnight = cairoLocalDayStartUtc('2026-12-25');
assert.equal(cairoMidnight.toISOString(), '2026-12-24T22:00:00.000Z'); // Cairo UTC+2 in winter

// 2. Integer piastres arithmetic
assert.equal(parseEgpToPiastres('500'), 50000n);
assert.equal(parseEgpToPiastres('200.50'), 20050n);
assert.equal(parseEgpToPiastres('100.5'), 10050n);
assert.equal(formatPiastresToEgp(50000n), '500 ج.م');
assert.equal(formatPiastresToEgp(50025n), '500.25 ج.م');
assert.equal(computeDiscountCents(50000n, 'fixed', 10000n), 10000n);
assert.equal(computeDiscountCents(50000n, 'fixed', 99999n), 50000n); // Capped at gross
assert.equal(computeDiscountCents(10001n, 'percent', 5000n), 5001n); // Half-up rounding
assert.equal(computeOutstanding(50000n, 20000n), 30000n);
assert.equal(computeOutstanding(50000n, 50000n), 0n);
assert.equal(computeOutstanding(50000n, 55000n), 0n);

// 3. Payment lifecycle: 500 -> collect 200 -> due 300 -> collect 300 -> due 0 -> refund 50 -> due 50
let billed = parseEgpToPiastres('500.00');
let collected = parseEgpToPiastres('200.00');
assert.equal(computeOutstanding(billed, collected), 30000n);
collected += parseEgpToPiastres('300.00');
assert.equal(computeOutstanding(billed, collected), 0n);
collected -= parseEgpToPiastres('50.00');
assert.equal(computeOutstanding(billed, collected), 5000n);

// 4. Coverage state machine
assert.equal(computeCoverageState(null, '2026-12-25'), 'none');
assert.equal(computeCoverageState({ startsOn: '2026-12-26', endsBefore: '2027-01-26', recordState: 'valid' }, '2026-12-25'), 'scheduled');
assert.equal(computeCoverageState({ startsOn: '2026-12-01', endsBefore: '2027-01-15', recordState: 'valid' }, '2026-12-25'), 'active');
assert.equal(computeCoverageState({ startsOn: '2026-12-01', endsBefore: '2026-12-30', recordState: 'valid' }, '2026-12-25'), 'expiring');
assert.equal(computeCoverageState({ startsOn: '2026-12-01', endsBefore: '2026-12-25', recordState: 'valid' }, '2026-12-25'), 'expired');
assert.equal(computeCoverageState({ startsOn: '2026-12-01', endsBefore: '2027-01-15', recordState: 'cancelled' }, '2026-12-25'), 'cancelled');
assert.equal(
  computeCoverageState(
    {
      startsOn: '2026-12-01',
      endsBefore: '2027-01-15',
      recordState: 'valid',
      freezes: [{ startOn: '2026-12-20', plannedResumeOn: '2026-12-30', resumedOn: null, state: 'open' }],
    },
    '2026-12-25',
  ),
  'frozen',
);
assert.equal(isEligibleForAttendance('active'), true);
assert.equal(isEligibleForAttendance('expiring'), true);
assert.equal(isEligibleForAttendance('frozen'), false);
assert.equal(isEligibleForAttendance('expired'), false);

// 5. Arabic normalization & phone E.164
assert.equal(normalizeArabic('أَحْمَد إِبْرَاهِيم'), 'احمد ابراهيم');
assert.equal(normalizeArabic('فاطمة'), 'فاطمه');
assert.equal(normalizePhoneE164('01012345678'), '+201012345678');

// 6. CSV formula neutralization
assert.equal(sanitizeCsvCell('=1+1'), "'=1+1");
assert.equal(sanitizeCsvCell('  +SUM(A1:A2)'), "'  +SUM(A1:A2)");
assert.equal(sanitizeCsvCell('@cmd'), "'@cmd");
const csv = buildCsvWithBom(['الاسم'], [['=1+1']]);
assert.equal(csv.startsWith('\uFEFF'), true);
assert.equal(csv.includes("'=1+1"), true);

console.log('ALL DOMAIN TESTS PASSED ✓');
