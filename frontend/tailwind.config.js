import colors from "tailwindcss/colors";
import plugin from "tailwindcss/plugin";

/*
 * Dark mode: palette colours used by the UI are CSS variables (RGB triples), so
 * one `.dark` class on <html> re-maps every bg-/text-/border- utility at once.
 * Light values are Tailwind's defaults; dark values mirror the scale.
 */
const SHADES = ["50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"];
const TINTED = ["amber", "rose", "emerald", "sky", "orange", "indigo", "fuchsia", "violet", "teal"];
// Brand: a friendly grape purple (the logo and "money growing" accents are green).
const brand = { 50: "#f5f3ff", 100: "#ede9fe", 200: "#ddd6fe", 500: "#8b5cf6", 600: "#7c3aed", 700: "#6d28d9", 800: "#5b21b6" };
const brandDark = { 50: "#1e1538", 100: "#2a1d52", 200: "#3b2a73", 500: "#a78bfa", 600: "#7c3aed", 700: "#c4b5fd", 800: "#ddd6fe" };

const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};
const slateDark = {
  50: colors.slate[950], 100: colors.slate[800], 200: colors.slate[700], 300: colors.slate[600], 400: colors.slate[500],
  500: colors.slate[400], 600: colors.slate[300], 700: colors.slate[200], 800: colors.slate[100], 900: colors.slate[50],
  950: "#ffffff",
};
const tintDark = (c) => ({
  50: c[950], 100: c[900], 200: c[800], 300: c[700], 400: c[400], 500: c[500], 600: c[600], 700: c[300], 800: c[200],
  900: c[100], 950: c[50],
});

function vars(dark) {
  const out = {};
  for (const s of SHADES) out[`--slate-${s}`] = rgb(dark ? slateDark[s] : colors.slate[s]);
  for (const name of TINTED) {
    const pal = dark ? tintDark(colors[name]) : colors[name];
    for (const s of SHADES) out[`--${name}-${s}`] = rgb(pal[s]);
  }
  for (const [s, v] of Object.entries(dark ? brandDark : brand)) out[`--brand-${s}`] = rgb(v);
  out["--surface"] = rgb(dark ? colors.slate[900] : "#ffffff");
  return out;
}
const scale = (name, shades) => Object.fromEntries(shades.map((s) => [s, `rgb(var(--${name}-${s}) / <alpha-value>)`]));

/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: { sans: ["Nunito Variable", "Nunito", "ui-rounded", "ui-sans-serif", "system-ui", "sans-serif"] },
      colors: {
        slate: scale("slate", SHADES),
        ...Object.fromEntries(TINTED.map((n) => [n, scale(n, SHADES)])),
        brand: scale("brand", Object.keys(brand)),
        surface: "rgb(var(--surface) / <alpha-value>)",
      },
    },
  },
  plugins: [
    plugin(({ addBase }) => {
      addBase({ ":root": { ...vars(false), colorScheme: "light" }, ":root.dark": { ...vars(true), colorScheme: "dark" } });
    }),
  ],
};
