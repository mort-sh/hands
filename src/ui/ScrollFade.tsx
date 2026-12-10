import { type ComponentProps, useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

/**
 * Vertically scrolling region that fades out at the edge(s) where more content is hidden, so a
 * clipped list reads as scrollable even with overlay scrollbars (macOS). The fade follows scroll
 * position and content size (tab switches, window resizes) without React re-renders.
 *
 * While its content overflows, the region is a named, keyboard-focusable `region` (Tab reaches it;
 * arrows / PageUp / PageDown / Home / End scroll it, WCAG 2.1.1); when everything fits it is not a
 * tab stop.
 */
export function ScrollFade({ className, children, label, ...props }: ComponentProps<'div'> & { label: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = outer.current;
    if (!el) return;
    const update = () => {
      const scrollable = el.scrollHeight - el.clientHeight > 1;
      const below = scrollable && el.scrollHeight - el.clientHeight - el.scrollTop > 1;
      const above = el.scrollTop > 1;
      if (el.dataset.moreBelow !== String(below)) el.dataset.moreBelow = String(below);
      if (el.dataset.moreAbove !== String(above)) el.dataset.moreAbove = String(above);
      if (scrollable !== (el.tabIndex === 0)) {
        if (scrollable) el.tabIndex = 0;
        else el.removeAttribute('tabindex');
      }
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (inner.current) ro.observe(inner.current);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, []);
  return (
    <div
      ref={outer}
      role="region"
      aria-label={label}
      className={cn(
        'scroll-fade min-h-0 overflow-y-auto overscroll-contain rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset',
        className,
      )}
      {...props}
    >
      <div ref={inner}>{children}</div>
    </div>
  );
}
