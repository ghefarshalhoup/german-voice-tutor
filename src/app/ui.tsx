/** Shared pieces for the screens. Styling lives in styles/app.css (tokens only). */

import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Route } from './router';

const SECTIONS: ReadonlyArray<{ id: Route; label: string }> = [
  { id: 'studio', label: 'Studio' },
  { id: 'stimme', label: 'Stimme' },
  { id: 'profil', label: 'Profil' },
];

/**
 * The bar on top of every screen: the wordmark (back to Home) and the three sections. During a
 * call the sections step aside (see CallScreen), so a stray click cannot end the call.
 */
export function AppBar({ route }: { route: Route }) {
  return (
    <header className="er-appbar">
      <a href="#/" className="er-appbar__brand" aria-label="einfach reden, Startseite">
        <span className="er-appbar__mark" aria-hidden="true">
          e
        </span>
        einfach reden
      </a>
      <nav className="er-appbar__nav" aria-label="Bereiche">
        {SECTIONS.map((s) => (
          <a key={s.id} href={`#/${s.id}`} className="er-appbar__link" aria-current={route === s.id ? 'page' : undefined}>
            {s.label}
          </a>
        ))}
      </nav>
      <span className="er-appbar__end" aria-hidden="true" />
    </header>
  );
}

export function Card({ className = '', children, label }: { className?: string; children: ReactNode; label?: string }) {
  return (
    <main className={`er-card ${className}`} aria-label={label}>
      {children}
    </main>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary';
  wide?: boolean;
};

export function Button({ variant = 'primary', wide = false, className = '', type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={`er-button er-button--${variant}${wide ? ' er-button--wide' : ''} ${className}`}
      {...rest}
    />
  );
}

export function BackLink({ onClick, label = 'Zurück' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="er-link er-back" onClick={onClick}>
      ← {label}
    </button>
  );
}

/** The pale terracotta circle with three short bars (Figma "Voice indicator"). */
export function StillOrb() {
  return (
    <div className="er-orb" aria-hidden="true">
      <div className="er-orb__core">
        <span className="er-orb__bar" style={{ height: 12 }} />
        <span className="er-orb__bar" style={{ height: 24 }} />
        <span className="er-orb__bar" style={{ height: 12 }} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Icons (24px, stroke)

const iconProps = {
  width: 22,
  height: 22,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export function MicIcon({ off = false }: { off?: boolean }) {
  return (
    <svg {...iconProps}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  );
}

/** A worksheet with ticked lines: the Studio. */
export function SheetIcon() {
  return (
    <svg {...iconProps}>
      <rect x="4.5" y="3" width="15" height="18" rx="2.5" />
      <path d="M8 8.5l1.5 1.5L12 7.5M8 14.5l1.5 1.5 2.5-2.5M14.5 9h2M14.5 15h2" />
    </svg>
  );
}

export function CaptionsIcon() {
  return (
    <svg {...iconProps}>
      <rect x="2.5" y="5" width="19" height="14" rx="3" />
      <path d="M10.5 10.2a2.4 2.4 0 1 0 0 3.6M17.5 10.2a2.4 2.4 0 1 0 0 3.6" />
    </svg>
  );
}

export function HangUpIcon() {
  return (
    <svg {...iconProps}>
      <path d="M3 14.5c5-4.7 13-4.7 18 0l-2.2 2.3-3.3-1.4V13c-2.3-.8-4.7-.8-7 0v2.4l-3.3 1.4z" />
    </svg>
  );
}
