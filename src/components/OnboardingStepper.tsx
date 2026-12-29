import { Check } from 'lucide-react';

export interface StepDef {
  number: number;
  label: string;
  hint: string;
}

const ONBOARDING_STEPS: StepDef[] = [
  { number: 1, label: 'الحساب', hint: 'بيانات الجيم' },
  { number: 2, label: 'الباقة', hint: 'اختار باقتك' },
  { number: 3, label: 'الدفع', hint: 'ارفع الإيصال' },
  { number: 4, label: 'التفعيل', hint: 'مراجعة الحساب' },
];

export function OnboardingStepper({ currentStep }: { currentStep: 1 | 2 | 3 | 4 }) {
  return (
    <nav aria-label="خطوات إنشاء وتفعيل الجيم" className="w-full">
      <ol className="flex items-start justify-between">
        {ONBOARDING_STEPS.map((step, idx) => {
          const isCompleted = step.number < currentStep;
          const isActive = step.number === currentStep;
          const isLast = idx === ONBOARDING_STEPS.length - 1;

          return (
            <li key={step.number} className="relative flex-1 flex flex-col items-center text-center min-w-0">
              {/* Connecting line (RTL: goes toward end / left) */}
              {!isLast && (
                <div
                  aria-hidden="true"
                  className={`absolute top-4 start-[50%] w-full h-[2px] z-0 transition-colors ${
                    isCompleted ? 'bg-[var(--brand)]' : 'bg-[var(--border)]'
                  }`}
                />
              )}

              {/* Step Node */}
              <div
                aria-current={isActive ? 'step' : undefined}
                className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold tabular-nums transition-all ${
                  isCompleted
                    ? 'bg-[var(--ink)] text-[var(--brand)] dark:bg-[var(--brand)] dark:text-[var(--on-brand)]'
                    : isActive
                      ? 'bg-[var(--brand)] text-[var(--on-brand)] ring-4 ring-[var(--brand)]/25'
                      : 'bg-[var(--paper)] text-[var(--muted)] border border-[var(--border)]'
                }`}
              >
                {isCompleted ? <Check className="w-4 h-4 stroke-[2.5]" /> : step.number}
              </div>

              {/* Label & Hint */}
              <span
                className={`mt-2 text-xs leading-[1.45] whitespace-nowrap ${
                  isActive
                    ? 'font-bold text-[var(--text)]'
                    : isCompleted
                      ? 'font-semibold text-[var(--text)]'
                      : 'font-medium text-[var(--muted)]'
                }`}
              >
                {step.label}
              </span>
              <span className="hidden sm:block mt-0.5 text-[10px] text-[var(--muted)] whitespace-nowrap">
                {step.hint}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
