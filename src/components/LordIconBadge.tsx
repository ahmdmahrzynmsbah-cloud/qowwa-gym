import { LordIcon } from '@lordicon/react';
import { useTheme } from '../contexts/ThemeContext.tsx';

export type LordIconName =
  | 'home'
  | 'users'
  | 'plans'
  | 'calendar'
  | 'coins'
  | 'check'
  | 'reports'
  | 'ai'
  | 'settings'
  | 'bell'
  | 'clock'
  | 'alert'
  | 'document'
  | 'search'
  | 'edit'
  | 'refresh';

export type LordIconTone =
  | 'auto'
  | 'on-brand'
  | 'on-dark'
  | 'success'
  | 'danger'
  | 'amber'
  | 'muted';

const LORDICON_PATHS: Record<LordIconName, string> = {
  home: '/icons/lordicon/home.json',
  users: '/icons/lordicon/users.json',
  plans: '/icons/lordicon/plans-layers.json',
  calendar: '/icons/lordicon/calendar.json',
  coins: '/icons/lordicon/coins.json',
  check: '/icons/lordicon/check.json',
  reports: '/icons/lordicon/reports.json',
  ai: '/icons/lordicon/ai.json',
  settings: '/icons/lordicon/settings.json',
  bell: '/icons/lordicon/bell.json',
  clock: '/icons/lordicon/clock.json',
  alert: '/icons/lordicon/alert.json',
  document: '/icons/lordicon/document.json',
  search: '/icons/lordicon/search.json',
  edit: '/icons/lordicon/edit.json',
  refresh: '/icons/lordicon/refresh.json',
};

function resolveColors(tone: LordIconTone, isDark: boolean): string {
  switch (tone) {
    case 'on-brand':
      return 'primary:#14170e,secondary:#1d5421';
    case 'on-dark':
      return 'primary:#f3f4ef,secondary:#d3e810';
    case 'success':
      return isDark
        ? 'primary:#d3e810,secondary:#9be3a0'
        : 'primary:#1d5421,secondary:#2e7d32';
    case 'danger':
      return isDark
        ? 'primary:#ff8a8a,secondary:#ff6b6b'
        : 'primary:#b42318,secondary:#d92d20';
    case 'amber':
      return isDark
        ? 'primary:#fcd34d,secondary:#f59e0b'
        : 'primary:#b45309,secondary:#d97706';
    case 'muted':
      return isDark
        ? 'primary:#a8b0a0,secondary:#cbd5e1'
        : 'primary:#51594a,secondary:#737d6b';
    case 'auto':
    default:
      return isDark
        ? 'primary:#f3f4ef,secondary:#d3e810'
        : 'primary:#1e241b,secondary:#1d5421';
  }
}

interface LordIconBadgeProps {
  name: LordIconName;
  /** CSS size class (width & height). Defaults to w-5 h-5. */
  className?: string;
  /** Playback trigger supported by @lordicon/react (hover, click, loop, loop-on-hover, in, morph). */
  trigger?: string;
  /** Ancestor selector so hovering the parent button/link plays the animation. */
  target?: string;
  /** Semantic color tone adapted cleanly for light and dark themes. */
  tone?: LordIconTone;
  /** Optional explicit Lordicon color override (`primary:#...,secondary:#...`). */
  colors?: string;
  /** Outline stroke weight when needed; omit to keep each icon's crisp native stroke. */
  stroke?: 'light' | 'regular' | 'bold';
  /** Optional accessible label; omit when rendered beside visible text. */
  label?: string;
}

/**
 * Wrapper around the official @lordicon/react <LordIcon> element using
 * locally hosted Lottie JSON files under /public/icons/lordicon/.
 *
 * Uses native palette `colors` (NOT `current-color`), because `current-color`
 * overrides track-matte and cutout fill layers inside Shadow DOM and causes
 * stacked/solid overlapping blobs on icons like users, calendar, coins, and ai.
 */
export function LordIconBadge({
  name,
  className = 'w-5 h-5',
  trigger = 'hover',
  target,
  tone = 'auto',
  colors,
  stroke,
  label,
}: LordIconBadgeProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const resolvedColors = colors ?? resolveColors(tone, isDark);

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 leading-none overflow-hidden ${className}`}
      aria-hidden={label ? undefined : true}
    >
      <LordIcon
        src={LORDICON_PATHS[name]}
        trigger={trigger}
        target={target}
        colors={resolvedColors}
        stroke={stroke}
        aria-label={label}
        style={{ width: '100%', height: '100%', display: 'block' }}
      />
    </span>
  );
}
