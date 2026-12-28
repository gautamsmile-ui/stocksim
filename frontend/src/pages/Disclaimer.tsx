import { Link } from "react-router-dom";
import { APP_NAME } from "../lib/brand";

const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: "This is practice",
    body: [
      `${APP_NAME} lets you practise buying and selling shares. All the money in the app is pretend money.`,
      "You cannot pay money in or take money out. The pretend money cannot be swapped for anything.",
    ],
  },
  {
    title: "No real buying or selling",
    body: [
      "When you buy or sell in the app, nothing happens in the real world. You do not own any real shares.",
      "There are no payments, no in-app purchases and no bank or broker accounts.",
    ],
  },
  {
    title: "Where the prices come from",
    body: [
      "Prices come from public sources (NSE India and Yahoo Finance). They are the price at the end of each trading day, and every 5 minutes on the latest day when we have it. They can be late or wrong.",
      "For Indian shares, the app uses the official closing price from the National Stock Exchange. It also shows the price of the last trade of the day, which is what Google and many other websites show. The two can be different on a busy day.",
      "Your pretend money is in Indian rupees (₹). U.S. share prices are in dollars ($). When you buy a U.S. share, the app changes dollars into rupees using the latest exchange rate, and shows you both.",
      "To make numbers easier, the app rounds most amounts to whole rupees and describes changes in words. The exact numbers are still used for all the sums behind the scenes.",
      'If a real price is missing, a few items may use a made-up practice price. These say "Practice price".',
    ],
  },
  {
    title: "This is not advice",
    body: [
      "Nothing in the app tells you what to buy, sell or keep. This includes lists, charts and examples.",
      "Doing well in practice does not mean you will do well with real money. Real investing can lose money and has fees and taxes.",
    ],
  },
  {
    title: "Names and trademarks",
    body: [
      `Company and index names belong to their owners. ${APP_NAME} is not connected to, or approved by, any company, stock exchange or data provider shown in the app.`,
    ],
  },
  {
    title: "Privacy",
    body: [
      "There are no ads and no purchases. Your profile and your practice trades are saved only on your device.",
    ],
  },
  {
    title: "No promises",
    body: [
      `${APP_NAME} is provided "as is". We are not responsible for any choice you make, or any money you lose, because of something you saw in the app.`,
    ],
  },
];

export default function Disclaimer() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl">About this app</h1>
        <p className="text-slate-500">Please read this before using {APP_NAME}. Last updated 28 December 2026.</p>
      </div>
      <div className="card space-y-5">
        {SECTIONS.map((s, i) => (
          <section key={s.title}>
            <h2 className="text-lg">{i + 1}. {s.title}</h2>
            {s.body.map((p) => <p key={p} className="mt-1.5 text-slate-600">{p}</p>)}
          </section>
        ))}
        <p className="border-t border-slate-200 pt-4 text-sm text-slate-500">
          See also the <a href={`${import.meta.env.BASE_URL}privacy.html`} className="font-semibold text-brand-700 hover:underline">privacy policy</a>.
          Questions: <a href="https://github.com/gautamsmile-ui/stocksim/issues" className="font-semibold text-brand-700 hover:underline">open an issue on GitHub</a>.
        </p>
      </div>
      <p className="text-center text-sm"><Link to="/" className="font-bold text-brand-700 hover:underline">Back to {APP_NAME}</Link></p>
    </div>
  );
}
