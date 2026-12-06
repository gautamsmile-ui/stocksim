import { Link } from "react-router-dom";
import { APP_NAME } from "../lib/brand";

const SECTIONS: { title: string; body: string[] }[] = [
  {
    title: "This is a simulation",
    body: [
      `${APP_NAME} is a stock market simulator. Every balance, price paid, profit and loss in the app is virtual.`,
      "The virtual balance is not money. It has no cash value and cannot be bought, topped up, withdrawn, transferred or exchanged for anything.",
    ],
  },
  {
    title: "No real trading",
    body: [
      "Buying and selling in the app does not place any order with a broker or on any exchange. You do not own shares of any company shown in the app.",
      "There are no payments, in-app purchases, brokerage accounts or identity checks.",
    ],
  },
  {
    title: "About the prices",
    body: [
      "Prices are taken from public sources (NSE India and Yahoo Finance): daily closing prices, and 5-minute prices for the latest trading day where available. They may be delayed, incomplete or wrong.",
      "Prices are shown as plain numbers, exactly as the market quotes them, and the virtual balance uses the same numbers. No currency is shown and no currency conversion is made.",
      'A few instruments may use simulated prices when real ones are unavailable; these are labelled "Practice price".',
    ],
  },
  {
    title: "Not investment advice",
    body: [
      "Nothing in the app, including lists of companies, top movers or charts, is a recommendation to buy, sell or hold any security.",
      "Results in a simulator do not predict real results. Real investing involves the risk of losing money, as well as fees and taxes, and minors need a parent or guardian to take part.",
    ],
  },
  {
    title: "Names and trademarks",
    body: [
      `Company names, tickers and index names belong to their owners. ${APP_NAME} is not affiliated with, sponsored or endorsed by any company, exchange, index provider or data provider shown in the app.`,
    ],
  },
  {
    title: "Children and privacy",
    body: [
      `${APP_NAME} is meant to be used by children together with a parent or teacher. It has no ads and no purchases, and profiles are stored only on the device.`,
    ],
  },
  {
    title: "No warranty",
    body: [
      `${APP_NAME} is provided "as is", without warranties of any kind. We are not liable for any decision made, or loss suffered, based on anything shown in the app.`,
    ],
  },
];

export default function Disclaimer() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl">Disclaimer</h1>
        <p className="text-slate-500">Please read this before using {APP_NAME}. Last updated 6 December 2026.</p>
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
