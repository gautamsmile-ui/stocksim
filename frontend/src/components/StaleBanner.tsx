import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { date, dateTime } from "../lib/format";
import { TRADING_RULES, tradingDaysBehind } from "../lib/tradingConfig";

const NAMES: Record<string, string> = { IN: "Indian", US: "U.S." };

/** Warns when a market's prices are more than TRADING_RULES.staleAfterTradingDays trading days old. */
export default function StaleBanner() {
  const { data } = useQuery({ queryKey: ["market-status"], queryFn: api.marketStatus, refetchInterval: 15 * 60_000 });
  if (!data) return null;
  const stale = data.markets
    .filter((m) => NAMES[m.market])
    .map((m) => ({ ...m, behind: tradingDaysBehind(m.latest_trade_date, m.market) }))
    .filter((m) => m.behind > TRADING_RULES.staleAfterTradingDays);
  if (!stale.length) return null;
  return (
    <div role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-sm font-semibold text-amber-900">
      Prices may be out of date:{" "}
      {stale.map((m) => `${NAMES[m.market]} prices are from ${date(m.latest_trade_date)} (${m.behind} trading days behind)`).join("; ")}.
      {data.generated_at && ` Last updated ${dateTime(data.generated_at)}.`} Trades use these prices.
    </div>
  );
}
