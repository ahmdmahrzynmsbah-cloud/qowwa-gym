import { useState } from 'react';
import { Icon } from '@iconify/react';
import { ANIMATED_ICONS, type AnimatedIconName } from './animated-icon-data.ts';

export type { AnimatedIconName };

interface AnimatedIconProps {
  name: AnimatedIconName;
  className?: string;
  /** Re-trigger stroke animation when user hovers over the icon wrapper. */
  replayOnHover?: boolean;
  /** Optional accessible label; leave omitted for decorative icons beside text. */
  label?: string;
}

/**
 * Crisp, locally bundled animated SVG line icons (MIT-licensed from line-md).
 * Zero external CDN calls, instant load, and automatic light/dark currentColor support.
 */
export function AnimatedIcon({
  name,
  className = 'w-5 h-5',
  replayOnHover = true,
  label,
}: AnimatedIconProps) {
  const [playKey, setPlayKey] = useState(0);
  const iconData = ANIMATED_ICONS[name];

  const handleEnter = () => {
    if (!replayOnHover) return;
    setPlayKey((k) => k + 1);
  };

  return (
    <span
      onMouseEnter={handleEnter}
      className="inline-flex items-center justify-center shrink-0"
      aria-hidden={label ? undefined : true}
      aria-label={label}
    >
      <Icon
        key={playKey}
        icon={iconData}
        className={className}
      />
    </span>
  );
}
