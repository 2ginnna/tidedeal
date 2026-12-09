"use client";

import { useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { ArrowUpRight, Wallet, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readableError, shortKey } from "@/lib/solana";
import { displayError, type Language, type Translate } from "@/lib/translations";

export function WalletControl({ language, networkName, t, variant = "primary" }: {
  language: Language; networkName: string; t: Translate; variant?: "primary" | "outline";
}) {
  const { publicKey, wallet, wallets, select, connect, disconnect, connecting } = useWallet();
  const dialog = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState<string>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!chosen || chosen !== wallet?.adapter.name) return;
    void connect().then(() => dialog.current?.close()).catch((err) => setError(readableError(err)))
      .finally(() => setChosen(undefined));
  }, [chosen, connect, wallet]);

  return <>
    <Button variant={publicKey ? "outline" : variant} className="wallet-button" onClick={() => dialog.current?.showModal()}>
      <Wallet size={16} /> <span>{publicKey ? shortKey(publicKey.toBase58()) : t("Connect wallet")}</span>
    </Button>
    <dialog className="wallet-dialog panel" ref={dialog}>
      <div className="panel-head"><div><h2>{t(publicKey ? "Connected wallet" : "Connect a wallet")}</h2><p>{t("Transactions use {network} test assets.", { network: networkName })}</p></div>
        <Button type="button" variant="ghost" size="icon" aria-label={t("Close wallet dialog")} onClick={() => dialog.current?.close()}><X size={18} /></Button></div>
      <div className="dialog-body">
        {publicKey ? <><code className="wrap-key">{publicKey.toBase58()}</code><Button variant="outline" onClick={() => void disconnect().then(() => dialog.current?.close()).catch((err) => setError(readableError(err)))}>{t("Disconnect wallet")}</Button></>
          : wallets.length ? wallets.map(({ adapter, readyState }) => <Button key={adapter.name} variant="outline" disabled={connecting || chosen !== undefined} onClick={() => {
            setError(""); select(adapter.name); setChosen(adapter.name);
          }}><span>{adapter.name}</span><span className="muted">{t(readyState)}</span></Button>)
            : <><p>{t("No browser wallet detected. Install a Solana Wallet Standard extension and reopen TideDeal.")}</p><Button asChild variant="outline"><a href="https://phantom.com/download" target="_blank" rel="noreferrer">{t("Get Phantom")} <ArrowUpRight size={14} /></a></Button></>}
        {error && <p className="notice error" role="alert">{displayError(language, error)}</p>}
      </div>
    </dialog>
  </>;
}
