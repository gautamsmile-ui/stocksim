/** App name, logo and the "coins" unit used everywhere in the kid-friendly edition. */
export const APP_NAME = "StockSprout";
export const TAGLINE = "Investing for kids";
export const START_COINS = "100,000";

export function Logo({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="#16a34a" />
      <circle cx="16" cy="25.5" r="3.6" fill="#facc15" stroke="#ca8a04" strokeWidth="1" />
      <path d="M16 22V14" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M16 15.5c0-4.6 3.2-7.6 8.6-7.6 0 5.1-3.3 7.9-8.6 7.6z" fill="#bbf7d0" />
      <path d="M16 18c0-3.9-2.8-6.3-7.4-6.3 0 4.2 2.8 6.4 7.4 6.3z" fill="#fff" />
    </svg>
  );
}

/** A little gold coin, shown next to amounts. */
export function Coin({ className = "h-[1em] w-[1em]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={`inline-block shrink-0 align-[-0.125em] ${className}`} aria-hidden="true">
      <circle cx="10" cy="10" r="9" fill="#facc15" stroke="#ca8a04" strokeWidth="1.5" />
      <circle cx="10" cy="10" r="5.6" fill="none" stroke="#ca8a04" strokeWidth="1.2" />
    </svg>
  );
}
