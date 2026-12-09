"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Connection, PublicKey } from "@solana/web3.js";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, FileText, Scale, Waves } from "lucide-react";
import { LanguageButton, useAppLanguage } from "@/components/language";
import { EscrowPayout, SettlementComparison } from "@/components/settlement-details";
import { Button } from "@/components/ui/button";
import publicDemo from "@/lib/devnet-demo.json";
import { DEVNET_HASH, DEVNET_PROGRAM, DEVNET_RPC, fetchVoyage, readSettlementTransfers, shortKey } from "@/lib/solana";
import { VOYAGE } from "@/lib/voyage-model";

type DemoSummary = {
  address: string;
  signature: string;
  decimals: number;
  ownerBefore: string;
  chartererBefore: string;
  deposit: string;
  compensation: string;
  fee: string;
  refund: string;
};

const customAddress = process.env.NEXT_PUBLIC_TIDEDEAL_DEMO_VOYAGE;
const customSignature = process.env.NEXT_PUBLIC_TIDEDEAL_DEMO_SIGNATURE;
const devnetDemo = customAddress && customSignature
  ? { address: customAddress, signature: customSignature, program: DEVNET_PROGRAM } : publicDemo;

async function verifyDevnetDemo(address: string, signature: string, programId: string): Promise<DemoSummary> {
  const connection = new Connection(DEVNET_RPC, { commitment: "confirmed", disableRetryOnRateLimit: true });
  if (await connection.getGenesisHash() !== DEVNET_HASH) throw new Error("Not connected to Devnet.");
  const program = new PublicKey(programId);
  const voyageAddress = new PublicKey(address);
  const { voyage, decimals } = await fetchVoyage(connection, voyageAddress, program);
  const transfers = await readSettlementTransfers(connection, signature, voyageAddress, voyage, program);
  if (!transfers) throw new Error("Settlement transaction could not be verified.");
  return {
    address, signature, decimals,
    ownerBefore: voyage.ownerBefore.toString(), chartererBefore: voyage.chartererBefore.toString(),
    deposit: voyage.depositCap.toString(), compensation: transfers.compensation.toString(),
    fee: transfers.fee.toString(), refund: transfers.refund.toString(),
  };
}

type Verification = { state: "devnet"; summary: DemoSummary } | { state: "devnet-unavailable" };

export default function CompletedDemo({ recorded }: { recorded: DemoSummary }) {
  const { language, t } = useAppLanguage("TideDeal | Completed Settlement Demo");
  const [verification, setVerification] = useState<Verification>();

  useEffect(() => {
    let active = true;
    void verifyDevnetDemo(devnetDemo.address, devnetDemo.signature, devnetDemo.program)
      .then((summary) => { if (active) setVerification({ state: "devnet", summary }); })
      .catch(() => { if (active) setVerification({ state: "devnet-unavailable" }); });
    return () => { active = false; };
  }, []);

  const devnet = verification?.state === "devnet";
  const summary = devnet ? verification.summary : recorded;
  const payout = {
    compensation: BigInt(summary.compensation), fee: BigInt(summary.fee), refund: BigInt(summary.refund),
  };
  const signatureLink = devnet ? `https://explorer.solana.com/tx/${summary.signature}?cluster=devnet` : undefined;
  const status = devnet ? t("Public Devnet settlement verified")
    : !verification ? t("Checking the public Devnet settlement…")
      : t("Devnet settlement could not be verified. The recorded local demo is shown below.");

  return <div className="demo-page">
    <header className="topbar">
      <Link href="/" className="demo-brand"><Waves size={21} /> TideDeal</Link>
      <div className="top-actions">
        <LanguageButton language={language} />
        <Button asChild variant="outline" size="sm"><Link href="/#overview"><ArrowLeft size={14} /> {t("Back to voyage")}</Link></Button>
      </div>
    </header>
    <main className="main-content">
      <div className="hero"><div>
        <div className="voyage-id"><span>{VOYAGE.id}</span><span className="simulation">{t("SIMULATED VOYAGE")}</span></div>
        <h1>{t("Completed settlement demo")}</h1>
        <p>{VOYAGE.vessel}<span className="hero-divider">/</span>{t(VOYAGE.origin)}<ArrowRight size={15} />{t(VOYAGE.destination)}</p>
      </div></div>
      <section className="panel settlement" aria-labelledby="completed-settlement">
        <div className="panel-head"><div><h2 id="completed-settlement">{t("Settlement")}</h2>
          <p role="status">{status}</p></div><Scale size={20} /></div>
        <SettlementComparison
          amounts={{ ...payout, ownerBefore: BigInt(summary.ownerBefore), chartererBefore: BigInt(summary.chartererBefore) }}
          decimals={summary.decimals} modeledUsd t={t}
        />
        <EscrowPayout deposit={BigInt(summary.deposit)} distribution={payout} decimals={summary.decimals} t={t} />
        <div className="receipt demo-receipt">
          <span><Check size={15} /> {t("Settled")} · <code title={summary.address}>{shortKey(summary.address)}</code></span>
          <div className="action-row">
            {signatureLink && <Button asChild variant="outline" size="sm"><a href={signatureLink} target="_blank" rel="noreferrer">
              {t("View on Solana Explorer")} <ArrowUpRight size={14} />
            </a></Button>}
            {!devnet && <Button asChild variant="ghost" size="sm"><a href="/demo/local-settlement.json" target="_blank" rel="noreferrer">
              {t("View saved receipt")} <FileText size={14} />
            </a></Button>}
          </div>
        </div>
      </section>
    </main>
  </div>;
}
