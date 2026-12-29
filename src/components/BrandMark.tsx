export const DEFAULT_BRAND_NAME = 'قوّة';
export const DEFAULT_BRAND_LATIN = 'QOWWA';

interface BrandMarkProps {
  name?: string;
  tone?: 'dark' | 'light' | 'lime';
  size?: 'sm' | 'md' | 'lg';
}

export function BrandMark({
  name = DEFAULT_BRAND_NAME,
  tone = 'dark',
  size = 'md',
}: BrandMarkProps) {
  const textColor =
    tone === 'light'
      ? 'text-white'
      : tone === 'lime'
        ? 'text-[var(--brand)]'
        : 'text-[var(--on-brand)]';
  const iconFill = tone === 'lime' ? '#D3E810' : tone === 'light' ? '#D3E810' : '#0A0A0A';
  const iconDim = size === 'sm' ? 24 : size === 'lg' ? 34 : 28;
  const textClass =
    size === 'sm' ? 'text-lg font-bold' : size === 'lg' ? 'text-2xl font-bold' : 'text-xl font-bold';

  return (
    <span className={`inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${textColor}`}>
      <svg
        width={iconDim}
        height={iconDim}
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="3" y="10" width="5" height="16" rx="2" fill={iconFill} />
        <rect x="9" y="13" width="3.5" height="10" rx="1.2" fill={iconFill} opacity="0.88" />
        <rect x="12.5" y="16" width="11" height="4" rx="1" fill={iconFill} />
        <rect x="23.5" y="13" width="3.5" height="10" rx="1.2" fill={iconFill} opacity="0.88" />
        <rect x="28" y="10" width="5" height="16" rx="2" fill={iconFill} />
      </svg>
      <span className={`${textClass} tracking-normal leading-[1.35]`}>{name}</span>
    </span>
  );
}
