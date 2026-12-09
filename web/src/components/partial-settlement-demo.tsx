"use client";

import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import demos from "@/lib/devnet-partial-demo.json";
import { explorer } from "@/lib/solana";
import type { Language, Message, Translate } from "@/lib/translations";

const cases = [
  { id: "recalculatedFee", label: "Fee recalculation" },
  { id: "cappedFee", label: "Fee cap applied" },
] as const satisfies { id: keyof typeof demos; label: Message }[];

export default function PartialSettlementDemo({ language, t }: { language: Language; t: Translate }) {
  const [selected, setSelected] = useState<keyof typeof demos>("recalculatedFee");
  const demo = demos[selected];
  const format = new Intl.NumberFormat(language === "ko" ? "ko-KR" : "en-US");
  const tokens = (value: number) => t("{amount} test tokens", { amount: format.format(value) });
  const steps: { title: Message; summary: string; transaction: Message; signature: string }[] = [
    {
      title: "Partial payment executed",
      summary: t("Both parties agreed to pay the shipowner {amount} early from a deposit of {deposit}.", {
        amount: tokens(demo.partialPaid), deposit: tokens(demo.deposit),
      }),
      transaction: "View partial payment transaction",
      signature: demo.signatures.partial,
    },
    {
      title: "Revised report submitted",
      summary: t("The verifier submitted report version {version} with a joint net gain of {gain}.", {
        version: demo.reportVersion, gain: tokens(demo.jointGain),
      }),
      transaction: "View revised report transaction",
      signature: demo.signatures.revision,
    },
    {
      title: "Revised report approved by both parties",
      summary: t("Both parties approved version {version}. The contract finalized {compensation} in total compensation and a fee of {fee} using a {rate}% rate and a cap of {cap}.", {
        version: demo.reportVersion, compensation: tokens(demo.partialPaid + demo.finalPayment),
        fee: tokens(demo.fee), rate: format.format(demo.feeBps / 100), cap: tokens(demo.feeCap),
      }),
      transaction: "View reapproval transaction",
      signature: demo.signatures.reapproval,
    },
    {
      title: "Remaining balance settled",
      summary: t("The final transaction deducted the partial payment and distributed the remaining escrow."),
      transaction: "View final settlement transaction",
      signature: demo.signatures.settlement,
    },
  ];
  const payouts = [
    ["Additional payment to the shipowner", demo.finalPayment],
    ["Paid in fees", demo.fee],
    ["Returned to the charterer", demo.refund],
  ] as const;

  return <section className="panel v2-panel partial-demo" aria-labelledby="partial-demo-title">
    <div className="partial-demo-head">
      <div>
        <h2 id="partial-demo-title">{t("Partial settlement transactions")}</h2>
        <p>{t("Follow finalized Solana Devnet transactions for a simulated voyage without connecting a wallet.")}</p>
      </div>
      <a className="port-call-source" href={explorer("address", demo.address)} target="_blank" rel="noreferrer">
        {t("Contract on Explorer")} <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </div>
    <div className="v2-row" role="group" aria-label={t("Demo case")}>
      {cases.map(({ id, label }) => <Button key={id} type="button" size="sm"
        variant={selected === id ? "primary" : "outline"} aria-pressed={selected === id}
        onClick={() => setSelected(id)}>{t(label)}</Button>)}
    </div>
    <ol className="partial-demo-steps">
      {steps.map(({ title, summary, transaction, signature }) => <li key={title}>
        <div className="partial-demo-step">
          <div><h3>{t(title)}</h3><p>{summary}</p></div>
          <a className="port-call-source" href={explorer("tx", signature)} target="_blank" rel="noreferrer">
            {t(transaction)} <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </div>
      </li>)}
    </ol>
    <dl className="settlement-values partial-demo-payout">
      {payouts.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{tokens(value)}</dd></div>)}
    </dl>
  </section>;
}
