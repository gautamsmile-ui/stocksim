import { useState } from "react";
import { Link } from "react-router-dom";
import { LESSONS, doneLessons, markDone, type Lesson } from "../lib/lessons";

function LessonCard({ lesson, done, onDone }: { lesson: Lesson; done: boolean; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<number | null>(null);
  const right = pick === lesson.quiz.answer;
  return (
    <div className={`card transition ${done ? "border-emerald-200" : ""}`}>
      <button className="flex w-full items-center gap-3 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-50 text-2xl" aria-hidden>{lesson.emoji}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-extrabold">{lesson.title}</span>
          <span className="text-xs font-semibold text-slate-500">{done ? "✅ Quiz passed" : "1-minute read + quiz"}</span>
        </span>
        <span className="text-slate-400" aria-hidden>{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-3">
          {lesson.body.map((p) => <p key={p} className="text-slate-700">{p}</p>)}
          <div className="rounded-2xl bg-slate-50 p-4">
            <p className="mb-2 font-bold">🧠 Quick quiz: {lesson.quiz.q}</p>
            <div className="grid gap-2">
              {lesson.quiz.options.map((o, i) => (
                <button key={o} disabled={right}
                  className={`rounded-xl border px-3 py-2 text-left text-sm font-semibold transition ${
                    pick === i ? (right ? "border-emerald-500 bg-emerald-50 text-emerald-800" : "border-rose-400 bg-rose-50 text-rose-700")
                    : "border-slate-300 bg-surface hover:bg-slate-100"}`}
                  onClick={() => { setPick(i); if (i === lesson.quiz.answer) onDone(); }}>
                  {o}
                </button>
              ))}
            </div>
            {pick !== null && (
              <p className={`mt-2 text-sm font-semibold ${right ? "text-emerald-700" : "text-rose-700"}`}>
                {right ? `🎉 Correct! ${lesson.quiz.why}` : "Not quite — try another answer!"}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function Learn() {
  const [done, setDone] = useState(doneLessons);
  const count = LESSONS.filter((l) => done.has(l.id)).length;
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl">Learn 🎓</h1>
        <p className="text-slate-500">Short lessons about how investing works. Pass each quiz to collect a star!</p>
      </div>
      <div className="card flex items-center gap-4 bg-gradient-to-r from-brand-50 to-emerald-50">
        <div className="text-3xl" aria-hidden>{count === LESSONS.length ? "🏆" : "⭐"}</div>
        <div className="flex-1">
          <div className="font-extrabold">{count} of {LESSONS.length} stars</div>
          <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-slate-200">
            <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${(count / LESSONS.length) * 100}%` }} />
          </div>
          {count === LESSONS.length && <p className="mt-1 text-sm font-semibold text-emerald-700">You finished every lesson. Investing champion! 🏆</p>}
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {LESSONS.map((l) => (
          <LessonCard key={l.id} lesson={l} done={done.has(l.id)} onDone={() => { markDone(l.id); setDone(doneLessons()); }} />
        ))}
      </div>
      <p className="text-center text-sm text-slate-500">
        Ready to try it? <Link to="/markets" className="font-bold text-brand-700 hover:underline">Explore stocks →</Link>
      </p>
    </div>
  );
}
