/** App name and logo. */
export const APP_NAME = "StockSprout";
export const TAGLINE = "Investing for kids";
export const START_BALANCE = "100,000";

const TILE = "#15803d";

/** A rising price line that ends in a leaf. Keep in sync with index.html (favicon) and the icon generator. */
export function Logo({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill={TILE} />
      <path d="M5.5 24l6-6 4 3.5 6-6.9" fill="none" stroke="#fff" strokeWidth="2.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M20.4 15.4c-1.2-5.4 1.6-9.3 7.2-10.2 1.2 5.4-1.6 9.3-7.2 10.2z" fill="#fff" />
      <path d="M21.3 14.2l4.3-6.2" stroke={TILE} strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}
