import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

let registered = false;

export function ensureGsapRegistered(): void {
  if (!registered && typeof window !== 'undefined') {
    gsap.registerPlugin(ScrollTrigger);
    registered = true;
  }
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Smoothly pulls a button or CTA slightly toward the cursor on fine-pointer devices.
 * Returns a cleanup function that removes listeners.
 */
export function attachMagnetic(el: HTMLElement | null, strength = 0.24): () => void {
  if (!el || prefersReducedMotion()) return () => {};
  if (typeof window !== 'undefined' && !window.matchMedia('(pointer: fine)').matches) {
    return () => {};
  }

  const xTo = gsap.quickTo(el, 'x', { duration: 0.42, ease: 'power3.out' });
  const yTo = gsap.quickTo(el, 'y', { duration: 0.42, ease: 'power3.out' });

  const onMove = (e: PointerEvent) => {
    const rect = el.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    xTo(dx * strength);
    yTo(dy * strength);
  };

  const onLeave = () => {
    gsap.to(el, { x: 0, y: 0, duration: 0.65, ease: 'elastic.out(1, 0.4)' });
  };

  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerleave', onLeave);

  return () => {
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerleave', onLeave);
    gsap.set(el, { clearProps: 'x,y' });
  };
}

/**
 * Tweens a numeric element's text content from 0 (or start) to target.
 */
export function animateCounter(
  el: HTMLElement,
  target: number,
  options?: {
    duration?: number;
    prefix?: string;
    suffix?: string;
    format?: (n: number) => string;
  },
): gsap.core.Tween | null {
  const { duration = 1.05, prefix = '', suffix = '', format } = options ?? {};
  const render = (v: number) => {
    const rounded = Math.round(v);
    const text = format ? format(rounded) : rounded.toLocaleString('en-US');
    el.textContent = `${prefix}${text}${suffix}`;
  };

  if (prefersReducedMotion()) {
    render(target);
    return null;
  }

  const obj = { val: 0 };
  return gsap.to(obj, {
    val: target,
    duration,
    ease: 'power2.out',
    onUpdate: () => render(obj.val),
    onComplete: () => render(target),
  });
}

export { gsap, ScrollTrigger };
