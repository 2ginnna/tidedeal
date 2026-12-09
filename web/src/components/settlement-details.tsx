import { formatBaseUnits, type OutcomeAmounts } from "@/lib/deal-review";
import type { Translate } from "@/lib/translations";
import { usd } from "@/lib/voyage-model";

export function SettlementComparison({ amounts, decimals, modeledUsd = false, t }: {
  amounts: OutcomeAmounts; decimals: number; modeledUsd?: boolean; t: Translate;
}) {
  const { ownerBefore, chartererBefore, compensation, fee } = amounts;
  const format = (amount: bigint) => modeledUsd ? usd(Number(amount) / 10 ** decimals)
    : t("{amount} test tokens", { amount: formatBaseUnits(amount, decimals) });
  return <div className="settlement-detail">
    <h3>{t("Net benefit before and after settlement")}</h3>
    {modeledUsd && <p className="muted">{t("Modeled USD amounts for this simulated voyage.")}</p>}
    <table className="settlement-comparison">
      <thead><tr><th scope="col">{t("Party")}</th><th scope="col">{t("Before settlement")}</th><th scope="col">{t("After settlement")}</th></tr></thead>
      <tbody>
        <tr><th scope="row">{t("Shipowner")}</th><td>{format(ownerBefore)}</td><td>{format(ownerBefore + compensation)}</td></tr>
        <tr><th scope="row">{t("Charterer")}</th><td>{format(chartererBefore)}</td><td>{format(chartererBefore - compensation - fee)}</td></tr>
      </tbody>
    </table>
  </div>;
}

export type EscrowDistribution = { compensation: bigint; fee: bigint; refund: bigint };

export function EscrowPayout({ deposit, distribution, decimals, estimated = false, t }: {
  deposit: bigint; distribution: EscrowDistribution; decimals: number; estimated?: boolean; t: Translate;
}) {
  const amounts = [
    { label: t("Escrow deposit"), amount: deposit },
    { label: t("Paid to the shipowner"), amount: distribution.compensation },
    { label: t("Paid in fees"), amount: distribution.fee },
    { label: t("Returned to the charterer"), amount: distribution.refund },
  ];
  return <div className="settlement-detail">
    <h3>{t(estimated ? "Estimated escrow distribution" : "Escrow payout")}</h3>
    <dl className="settlement-values">{amounts.map(({ label, amount }) => <div key={label}>
      <dt>{label}</dt><dd>{t("{amount} test tokens", { amount: formatBaseUnits(amount, decimals) })}</dd>
    </div>)}</dl>
  </div>;
}
