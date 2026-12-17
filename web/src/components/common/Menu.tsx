import { useEffect, useRef, type ReactNode } from 'react';

/**
 * A button that opens a small panel (native <details>, so it works with the keyboard). Escape, a click elsewhere,
 * and choosing one of its buttons close it; checkboxes inside leave it open.
 */
export function Menu({ summary, label, className = '', panelClass = '', children }: { summary: ReactNode; label?: string; className?: string; panelClass?: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = () => ref.current?.removeAttribute('open');
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !ref.current?.open) return;
      const hadFocus = ref.current.contains(document.activeElement);
      close();
      if (hadFocus) ref.current.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, []);
  return (
    <details className="menu" ref={ref}>
      <summary className={className || undefined} aria-label={label}>
        {summary}
      </summary>
      <div
        className={panelClass ? `menu-list ${panelClass}` : 'menu-list'}
        onClick={(e) => {
          if ((e.target as Element).closest('button')) ref.current?.removeAttribute('open');
        }}
      >
        {children}
      </div>
    </details>
  );
}
