import { useMemo } from "react";

const COLORS = ["#7c3aed", "#16a34a", "#facc15", "#f43f5e", "#0ea5e9", "#f97316"];

/** A one-off burst of falling confetti (skipped when the device asks for reduced motion). */
export default function Confetti({ pieces = 90 }: { pieces?: number }) {
  const bits = useMemo(
    () =>
      Array.from({ length: pieces }, (_, i) => ({
        left: Math.random() * 100,
        dx: `${(Math.random() - 0.5) * 30}vw`,
        dur: `${2.2 + Math.random() * 1.8}s`,
        delay: `${Math.random() * 0.6}s`,
        color: COLORS[i % COLORS.length],
        round: Math.random() < 0.3,
      })),
    [pieces],
  );
  return (
    <div aria-hidden="true">
      {bits.map((b, i) => (
        <span key={i} className="confetti-piece"
          style={{ left: `${b.left}vw`, background: b.color, borderRadius: b.round ? "50%" : undefined,
            ["--dx" as string]: b.dx, ["--dur" as string]: b.dur, ["--delay" as string]: b.delay }} />
      ))}
    </div>
  );
}
