"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { ConnectionProvider, WalletProvider, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { Anchor, ArrowDownToLine, ArrowRight, ArrowUpRight, Check, ChevronRight, CircleAlert, ClipboardList, FileCheck2, FileText,
  Landmark, Layers2, Link2, LockKeyhole, Radar, RefreshCw, Scale, ShieldCheck, Wallet, Waves, X } from "lucide-react";
import { LanguageButton, useAppLanguage } from "@/components/language";
import { EscrowPayout, SettlementComparison, type EscrowDistribution } from "@/components/settlement-details";
import { Button } from "@/components/ui/button";
import { PortCallRecord, VoyageMetrics, VoyageVisuals } from "@/components/voyage-visuals";
import { actionInstructions, checkNetwork, CLUSTER, contractTerms, explorer, FEE_RECIPIENT, fetchVoyage, findFinalSignature,
  formatUnits, outcomeAmounts, prepareAttestation, prepareDraft, prepareLocalWallets, readableError, readSettlementTransfers, RPC, shortKey, statusOf,
  TEST_MINT, waitForConfirmation, type Action, type Draft, type Outcome } from "@/lib/solana";
import { demoEconomics, formatBaseUnits, hex, parseUnits, quoteSettlement, reviewReport, reviewTerms, type Scenario } from "@/lib/deal-review";
import { PORT_CALL } from "@/lib/port-call";
import { displayError, type Language, type Message, type Translate } from "@/lib/translations";
import { analyzeVoyage, usd, VOYAGE } from "@/lib/voyage-model";

const NETWORK = CLUSTER === "devnet" ? "Devnet" : "Localnet";
const INITIAL_DRAFT: Draft = { charterer: "", verifier: "", feeRecipient: FEE_RECIPIENT, mint: TEST_MINT, deposit: "5000", deadline: "" };
const ACTION_LABELS: Record<Action, Message> = { acceptTerms: "Sign terms", fund: "Fund escrow", attest: "Attest outcome",
  acceptOutcome: "Approve outcome", settle: "Settle contract", dispute: "Open dispute", acceptRefund: "Approve refund", refund: "Release refund" };
const STATUS_LABELS = { draft: "Draft", signed: "Signed", funded: "Funded", attested: "Attested",
  settled: "Settled", disputed: "Disputed", cancelled: "Cancelled" } as const satisfies Record<ReturnType<typeof statusOf>, Message>;
const STAGES = [{ status: "draft", icon: FileText }, { status: "signed", icon: FileCheck2 }, { status: "funded", icon: LockKeyhole },
  { status: "attested", icon: ShieldCheck }, { status: "settled", icon: Landmark }] as const;
const walletAdapters: [] = [];
type RecordWithAddress = Awaited<ReturnType<typeof fetchVoyage>> & { address: PublicKey };
type Receipt = { label: Message; signature: string; address: string; status: "submitted" | "confirmed" | "failed" };
type RecoveredReceipt = { address: string; action: "settle" | "refund"; signature?: string; error?: string };
type Review<T> = { address: string; source: string; value?: T; error?: string };
type ImportedFile = { address: string; text: string };
type Notice = { kind: "error"; text: string } | { kind: "success"; message: Message; action?: Message };
type LocalWallets = Awaited<ReturnType<typeof prepareLocalWallets>>;
type DemoRole = keyof LocalWallets["roles"];

function saveLocal(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* The on-chain transaction can still be used without local storage. */ }
}

function readLocal(key: string) {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}

const PREVIEW_DECIMALS = 6;

function draftQuote(deposit: string, ownerBefore: number, chartererBefore: number) {
  try {
    const terms = demoEconomics(deposit, PREVIEW_DECIMALS);
    const quote = quoteSettlement(parseUnits(String(ownerBefore), PREVIEW_DECIMALS, true),
      parseUnits(String(chartererBefore), PREVIEW_DECIMALS, true), terms);
    const issue = quote.issue ?? (terms.depositCap < terms.feeCap ? "The escrow cap must cover the 1,000-test-token fee cap." : undefined);
    return { cap: terms.depositCap, quote, issue };
  } catch {
    return { issue: "Enter a valid escrow cap in test tokens." };
  }
}

function WalletControl({ language, networkName, t }: { language: Language; networkName: string; t: Translate }) {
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
    <Button variant={publicKey ? "outline" : "primary"} className="wallet-button" onClick={() => dialog.current?.showModal()}>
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

function FormField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

function Workflow({ status, record, t }: { status: string; record: RecordWithAddress | undefined; t: Translate }) {
  const current = STAGES.findIndex((stage) => stage.status === status);
  const stoppedAt = record ? record.voyage.evidenceHash.some(Boolean) ? 3 : 2 : -1;
  const active = current >= 0 ? current : stoppedAt;
  return <div className="workflow" aria-label={t("On-chain contract stages")}>
    {STAGES.map(({ status, icon: Icon }, index) => <div className={`workflow-step ${active === index ? "current" : ""} ${active > index ? "past" : ""}`} key={status}>
      <div className="step-symbol">{active > index ? <Check size={15} /> : <Icon size={15} />}</div><span>{t(STATUS_LABELS[status])}</span>
      {index < STAGES.length - 1 && <ChevronRight className="step-chevron" size={14} />}
    </div>)}
  </div>;
}

function nextContractStep(voyage: RecordWithAddress["voyage"] | undefined, expired: boolean, prepareDemo: boolean): Message {
  if (!voyage) return prepareDemo ? "Prepare demo wallets and create the draft." : "The shipowner creates the draft.";
  const status = statusOf(voyage);
  if (status === "settled") return "Settlement completed. Review the payout and transaction receipt.";
  if (status === "cancelled") return "The escrow was refunded. Review the transaction receipt.";
  const funded = status === "funded" || status === "attested" || status === "disputed";
  if (funded && voyage.refundApprovals === 3) return "Both parties approved the refund. Either party can release it.";
  if (expired) return funded ? "The agreement expired. The charterer can reclaim the escrow."
    : "The agreement expired. The shipowner can start a new draft.";

  switch (status) {
    case "draft":
      if (voyage.termsApprovals === 1) return "Shipowner signed. Waiting for the charterer to sign.";
      if (voyage.termsApprovals === 2) return "Charterer signed. Waiting for the shipowner to sign.";
      return "The shipowner and charterer both need to sign the terms.";
    case "signed": return "The charterer funds the escrow.";
    case "funded": return "The verifier reviews the agreed voyage and submits the outcome.";
    case "attested":
      if (voyage.outcomeApprovals === 1) return "Shipowner approved. Waiting for the charterer to approve.";
      if (voyage.outcomeApprovals === 2) return "Charterer approved. Waiting for the shipowner to approve.";
      if (voyage.outcomeApprovals === 3) return "Both parties approved. Either party can settle the contract.";
      return "The shipowner and charterer both need to approve the verified outcome.";
    case "disputed":
      if (voyage.refundApprovals === 1) return "Shipowner approved the refund. Waiting for the charterer to approve.";
      if (voyage.refundApprovals === 2) return "Charterer approved the refund. Waiting for the shipowner to approve.";
      return "The dispute pauses settlement. Both parties can approve an early refund.";
  }
}

function Deadline({ deadline, language }: { deadline: number; language: Language }) {
  return <time dateTime={new Date(deadline * 1000).toISOString()}>{new Intl.DateTimeFormat(language === "ko" ? "ko-KR" : "en-GB", {
    dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
  }).format(deadline * 1000)} UTC</time>;
}

function Operations() {
  const { language, t } = useAppLanguage("TideDeal | Voyage Operations");
  const networkName = NETWORK === "Localnet" ? t("Localnet") : NETWORK;
  const { connection } = useConnection();
  const wallet = useWallet();
  const [demo, setDemo] = useState<LocalWallets>();
  const [demoRole, setDemoRole] = useState<DemoRole>("Shipowner");
  const demoSigner = demo?.roles[demoRole];
  const publicKey = demoSigner?.publicKey ?? wallet.publicKey;
  const [wait, setWait] = useState<number>(VOYAGE.defaultWait);
  const [draft, setDraft] = useState<Draft>(INITIAL_DRAFT);
  const [outcome, setOutcome] = useState<Outcome>({ ownerBefore: "", chartererBefore: "", evidence: "" });
  const [addressText, setAddressText] = useState("");
  const [record, setRecord] = useState<RecordWithAddress>();
  const [termsFile, setTermsFile] = useState<ImportedFile>();
  const [evidenceFile, setEvidenceFile] = useState<ImportedFile>();
  const [termsCheck, setTermsCheck] = useState<Review<Scenario>>();
  const [evidenceCheck, setEvidenceCheck] = useState<Review<string>>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [settlementTransfers, setSettlementTransfers] = useState<{ signature: string; distribution: EscrowDistribution }>();
  const [recoveredReceipt, setRecoveredReceipt] = useState<RecoveredReceipt>();
  const [receiptRetry, setReceiptRetry] = useState(0);
  const [busy, setBusy] = useState<Message>();
  const [network, setNetwork] = useState<{ ready: boolean; demo: boolean; error?: string }>({ ready: false, demo: false });
  const [notice, setNotice] = useState<Notice>();
  const [activeNav, setActiveNav] = useState("overview");
  const [now, setNow] = useState(0);
  const inFlight = useRef(false);
  const analysis = analyzeVoyage(wait);
  const draftEstimate = draftQuote(draft.deposit, analysis.ownerBefore, analysis.chartererBefore);
  const voyage = record?.voyage;
  const address = record?.address;
  const addressKey = address?.toBase58();
  const terms = useMemo(() => record && contractTerms(record.address, record.voyage, record.decimals), [record]);
  const attestedAmounts = useMemo(() => voyage && outcomeAmounts(voyage), [voyage]);
  const termsDocument = termsFile?.address === addressKey ? termsFile?.text ?? "" : "";
  const evidenceDocument = evidenceFile?.address === addressKey ? evidenceFile?.text ?? "" : "";
  const termsReview = termsCheck?.address === addressKey && termsCheck?.source === termsDocument ? termsCheck : undefined;
  const scenario = termsReview?.value;
  const evidenceReview = evidenceCheck?.address === addressKey && evidenceCheck?.source === evidenceDocument && scenario ? evidenceCheck : undefined;
  const termsMatch = Boolean(scenario);
  const evidenceMatch = Boolean(evidenceReview?.value);
  const agreedHash = terms?.termsHash ?? "";
  const evidenceHash = voyage?.evidenceHash.some(Boolean) ? hex(voyage.evidenceHash) : "";
  const status = voyage ? statusOf(voyage) : "";
  const isOwner = Boolean(publicKey && voyage?.owner.equals(publicKey));
  const isCharterer = Boolean(publicKey && voyage?.charterer.equals(publicKey));
  const isVerifier = Boolean(publicKey && voyage?.verifier.equals(publicKey));
  const role = isOwner ? "Shipowner" : isCharterer ? "Charterer" : isVerifier ? "Verifier" : "Observer";
  const partyBit = isOwner ? 1 : isCharterer ? 2 : 0;
  const expired = Boolean(terms && now >= Number(terms.deadline));
  const holdsDeposit = ["funded", "attested", "disputed"].includes(status);
  const buttonsEnabled = Boolean(publicKey && network.ready && !busy);
  const terminalAction = status === "settled" ? "settle" : status === "cancelled" ? "refund" : undefined;
  const terminalReceipt = recoveredReceipt?.address === addressKey && recoveredReceipt?.action === terminalAction ? recoveredReceipt : undefined;
  const receiptForRecord = receipt && (!record || receipt.address === addressKey) &&
    (!terminalAction || receipt.label === ACTION_LABELS[terminalAction]) ? receipt
    : terminalAction && terminalReceipt?.signature && addressKey ? { address: addressKey, signature: terminalReceipt.signature,
      label: ACTION_LABELS[terminalAction], status: "confirmed" as const } : undefined;
  const settledSignature = status === "settled" ? terminalReceipt?.signature
    ?? (receiptForRecord?.status === "confirmed" ? receiptForRecord.signature : undefined) : undefined;
  const verifiedPayout = settlementTransfers?.signature === settledSignature ? settlementTransfers?.distribution : undefined;
  const explorerLink = (kind: "tx" | "address", value: string) => explorer(kind, value, network.demo);
  const networkText = network.error ? displayError(language, network.error)
    : !network.ready ? t("Checking test network…")
    : network.demo ? t("Local LiteSVM program verified") : t("{network} program verified", { network: networkName });
  const noticeText = notice?.kind === "error" ? displayError(language, notice.text)
    : notice && t(notice.message, { action: notice.action ? t(notice.action) : "", network: networkName });

  useEffect(() => {
    const update = () => setNow(Math.floor(Date.now() / 1000));
    const initial = window.setTimeout(update, 0);
    const timer = window.setInterval(update, 10_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    let active = true;
    const verify = () => void checkNetwork(connection)
      .then((demo) => { if (active) setNetwork({ ready: true, demo }); })
      .catch((error) => { if (active) setNetwork({ ready: false, demo: false, error: readableError(error) }); });
    verify();
    const interval = window.setInterval(verify, 30_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [connection]);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("voyage");
    if (!value) return;
    let active = true;
    void Promise.resolve().then(async () => {
      const address = new PublicKey(value);
      const data = await fetchVoyage(connection, address);
      if (active) {
        setRecord({ ...data, address }); setAddressText(value);
        setTermsFile({ address: value, text: readLocal(`tidedeal:terms:${value}`) });
        setEvidenceFile({ address: value, text: readLocal(`tidedeal:evidence:${value}`) });
      }
    }).catch((error) => { if (active) setNotice({ text: readableError(error), kind: "error" }); });
    return () => { active = false; };
  }, [connection]);

  useEffect(() => {
    const address = record?.address;
    if (!address) return;
    let active = true;
    const interval = window.setInterval(() => void fetchVoyage(connection, address).then((data) => {
      if (active) setRecord({ ...data, address });
    }).catch(() => {}), 15_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [connection, record?.address]);

  useEffect(() => {
    if (!terms || !termsDocument) return;
    let active = true;
    const review = { address: terms.address, source: termsDocument };
    void reviewTerms(termsDocument, terms)
      .then((value) => { if (active) setTermsCheck({ ...review, value }); })
      .catch((error) => { if (active) setTermsCheck({ ...review, error: readableError(error) }); });
    return () => { active = false; };
  }, [terms, termsDocument]);

  useEffect(() => {
    if (!terms || !scenario || !attestedAmounts || !evidenceHash || !evidenceDocument) return;
    let active = true;
    const review = { address: terms.address, source: evidenceDocument };
    void reviewReport(evidenceDocument, terms, scenario, attestedAmounts, evidenceHash)
      .then((value) => { if (active) setEvidenceCheck({ ...review, value }); })
      .catch((error) => { if (active) setEvidenceCheck({ ...review, error: readableError(error) }); });
    return () => { active = false; };
  }, [attestedAmounts, evidenceDocument, evidenceHash, scenario, terms]);

  useEffect(() => {
    if (!address || !addressKey || !terminalAction) return;
    const controller = new AbortController();
    const recovery: RecoveredReceipt = { address: addressKey, action: terminalAction };
    void findFinalSignature(connection, address, terminalAction, controller.signal)
      .then((signature) => { if (!controller.signal.aborted) setRecoveredReceipt({ ...recovery, signature }); })
      .catch(() => { if (!controller.signal.aborted) setRecoveredReceipt({ ...recovery, error: "Transaction history is temporarily unavailable." }); });
    return () => controller.abort();
  }, [address, addressKey, connection, receiptRetry, terminalAction]);

  useEffect(() => {
    if (!settledSignature || !address || !voyage || settlementTransfers?.signature === settledSignature) return;
    let active = true;
    void readSettlementTransfers(connection, settledSignature, address, voyage).then((distribution) => {
      if (active && distribution) setSettlementTransfers({ signature: settledSignature, distribution });
    }).catch(() => {});
    return () => { active = false; };
  }, [connection, settledSignature, address, voyage, settlementTransfers]);

  async function perform(label: Message, task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(label);
    setNotice(undefined);
    try { await task(); } catch (error) { setNotice({ kind: "error", text: readableError(error) }); }
    finally { inFlight.current = false; setBusy(undefined); }
  }

  async function load(address: PublicKey, keepDocument = false) {
    const value = address.toBase58();
    const data = await fetchVoyage(connection, address);
    if (!keepDocument) {
      setTermsFile({ address: value, text: readLocal(`tidedeal:terms:${value}`) });
      setEvidenceFile({ address: value, text: readLocal(`tidedeal:evidence:${value}`) });
      setOutcome({ ownerBefore: "", chartererBefore: "", evidence: "" });
    }
    setRecord({ ...data, address });
    setAddressText(value);
    const url = new URL(window.location.href);
    url.searchParams.set("voyage", value);
    window.history.replaceState(null, "", url);
  }

  async function sign(instructions: TransactionInstruction[], label: Message, address: PublicKey) {
    if (!publicKey) throw new Error("Connect the wallet for this role first.");
    const localRuntime = await checkNetwork(connection);
    const block = await connection.getLatestBlockhash("confirmed");
    const transaction = new Transaction({ ...block, feePayer: publicKey }).add(...instructions);
    const sendOptions = { preflightCommitment: "confirmed", maxRetries: 3 } as const;
    let signature: string;
    if (demoSigner) {
      if (!localRuntime) throw new Error("Demo wallets only sign with TideDeal's loopback LiteSVM runtime.");
      transaction.sign(demoSigner);
      signature = await connection.sendRawTransaction(transaction.serialize(), sendOptions);
    } else {
      signature = await wallet.sendTransaction(transaction, connection, sendOptions);
    }
    const entry: Receipt = { label, signature, address: address.toBase58(), status: "submitted" };
    setReceipt(entry);
    const confirmation = await waitForConfirmation(connection, signature, block.lastValidBlockHeight);
    if (confirmation === "pending") {
      throw new Error("Confirmation is pending or the blockhash expired. Check the Explorer receipt before retrying.");
    }
    setReceipt({ ...entry, status: confirmation });
    if (confirmation === "failed") throw new Error("The transaction failed on-chain. Open Explorer for details.");
    try { await load(address, true); }
    catch { setNotice({ kind: "success", message: "{action} confirmed. Refresh the contract to read the updated account.", action: label }); return; }
    setNotice({ kind: "success", message: "{action} confirmed on {network}.", action: label });
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!publicKey) return;
    void perform("Create draft", async () => {
      await checkNetwork(connection);
      const prepared = await prepareDraft(connection, publicKey, draft, { ...VOYAGE, baselineWaitHours: wait, baselineFuelTons: VOYAGE.baselineFuel,
        modeledFuelTons: analysis.jitFuel, ownerBefore: analysis.ownerBefore, chartererBefore: analysis.chartererBefore });
      const key = prepared.address.toBase58();
      saveLocal(`tidedeal:terms:${key}`, prepared.document);
      setTermsFile({ address: key, text: prepared.document });
      await sign([prepared.instruction], "Create draft", prepared.address);
    });
  }

  function run(action: Action) {
    if (!record || !publicKey || !terms) return;
    void perform(ACTION_LABELS[action], async () => {
      if (action === "acceptTerms") await reviewTerms(termsDocument, terms);
      if (action === "acceptOutcome") {
        const approvedScenario = await reviewTerms(termsDocument, terms);
        await reviewReport(evidenceDocument, terms, approvedScenario, outcomeAmounts(record.voyage), hex(record.voyage.evidenceHash));
      }
      if (action === "attest") {
        const approvedScenario = await reviewTerms(termsDocument, terms);
        const prepared = await prepareAttestation(connection, publicKey, terms, approvedScenario, outcome);
        saveLocal(`tidedeal:evidence:${terms.address}`, prepared.document);
        setEvidenceFile({ address: terms.address, text: prepared.document });
        await sign([prepared.instruction], ACTION_LABELS[action], record.address);
        return;
      }
      const instructions = await actionInstructions(connection, publicKey, record.address, record.voyage, action);
      await sign(instructions, ACTION_LABELS[action], record.address);
    });
  }

  function downloadDocument(kind: "terms" | "evidence") {
    if (!record || (kind === "terms" ? !termsMatch : !evidenceMatch)) return;
    const body = kind === "terms" ? termsDocument : evidenceDocument;
    const url = URL.createObjectURL(new Blob([body], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = `tidedeal-${kind}-${shortKey(record.address.toBase58()).replace("…", "-")}.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  function importDocument(kind: "terms" | "evidence", file: File | undefined) {
    if (!record || !file) return;
    if (file.size > 32_768) { setNotice({ text: "Choose a document smaller than 32 KB.", kind: "error" }); return; }
    const key = record.address.toBase58();
    const update = kind === "terms" ? setTermsFile : setEvidenceFile;
    update({ address: key, text: "" });
    void file.text().then((text) => { update({ address: key, text }); saveLocal(`tidedeal:${kind}:${key}`, text); })
      .catch((error) => setNotice({ text: readableError(error), kind: "error" }));
  }

  function startDemo() {
    void perform("Prepare local demo wallets", async () => {
      const prepared = await prepareLocalWallets(connection);
      const day = new Date(Date.now() + 86_400_000);
      const deadline = new Date(day.getTime() - day.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
      setDraft({ charterer: prepared.roles.Charterer.publicKey.toBase58(), verifier: prepared.roles.Verifier.publicKey.toBase58(),
        mint: prepared.mint, feeRecipient: prepared.feeRecipient, deposit: "5000", deadline });
      setDemo(prepared);
      setDemoRole("Shipowner");
    });
  }

  function newDraft() {
    setRecord(undefined); setAddressText(""); setTermsFile(undefined); setReceipt(undefined); setNotice(undefined);
    setEvidenceFile(undefined); setOutcome({ ownerBefore: "", chartererBefore: "", evidence: "" });
    const url = new URL(window.location.href);
    url.searchParams.delete("voyage");
    window.history.replaceState(null, "", url);
  }

  const nav = [{ id: "overview", title: t("Voyage overview"), icon: Radar }, { id: "contract", title: t("Contracts"), icon: ClipboardList },
    { id: "settlement", title: t("Settlement"), icon: Layers2 }];
  const setDraftField = (field: keyof Draft) => (event: React.ChangeEvent<HTMLInputElement>) => setDraft((value) => ({ ...value, [field]: event.target.value }));
  const testTokens = (value: Parameters<typeof formatUnits>[0]) => formatUnits(value, record?.decimals ?? 0);
  const previewTokens = (value: bigint) => formatBaseUnits(value, PREVIEW_DECIMALS);
  const agreedQuote = terms && scenario ? quoteSettlement(parseUnits(String(scenario.ownerBefore), terms.decimals, true),
    parseUnits(String(scenario.chartererBefore), terms.decimals, true), terms) : undefined;
  const preview = draftEstimate.quote && !draftEstimate.quote.issue ? draftEstimate.quote : undefined;

  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#overview" onClick={() => setActiveNav("overview")}><span className="brand-mark"><Waves size={24} strokeWidth={2.4} /></span><span>TideDeal<small>{t("MARITIME SETTLEMENT")}</small></span></a>
      <nav className="sidebar-nav" aria-label={t("Primary")}><span className="nav-label">{t("WORKSPACE")}</span>{nav.map(({ id, title, icon: Icon }) => <a key={id} href={`#${id}`} aria-current={activeNav === id ? "location" : undefined} className={activeNav === id ? "nav-active" : ""} onClick={() => setActiveNav(id)}><Icon size={17} /><span>{title}</span></a>)}</nav>
      <div className="sidebar-bottom"><span className={`network-dot ${network.ready ? "online" : ""}`} /><div><strong>Solana {networkName}</strong><small>{t("Test assets only")}</small></div></div>
    </aside>

    <div className="main-shell">
      <header className="topbar"><div className="breadcrumbs"><Anchor size={16} /><span>{t("Operations")}</span><ChevronRight size={13} /><strong>{t("Voyage overview")}</strong></div>
        <div className="top-actions"><span className="cluster-pill"><span className={`network-dot ${network.ready ? "online" : ""}`} />{networkName}</span>
          <LanguageButton language={language} />
          {demo ? <label className="demo-wallet"><Wallet size={15} /><select aria-label={t("Local demo wallet role")} value={demoRole} disabled={Boolean(busy)} onChange={(event) => setDemoRole(event.target.value as DemoRole)}>
            <option value="Shipowner">{t("Shipowner demo wallet")}</option><option value="Charterer">{t("Charterer demo wallet")}</option><option value="Verifier">{t("Verifier demo wallet")}</option>
          </select></label> : <WalletControl language={language} networkName={networkName} t={t} />}</div></header>
      <main className="main-content" id="overview">
        <div className="hero"><div><div className="voyage-id">{t("Bulk carrier · Vessel key {key}", { key: PORT_CALL.vesselKey })}</div>
          <h1>{t("Voyage overview")}</h1><p>{t(PORT_CALL.origin)}<ArrowRight size={15} />{t(PORT_CALL.destination)}</p></div>
          <div className="hero-actions">
            <Button asChild className="hero-button"><Link href="/demo" target="_blank" rel="noreferrer">{t("View completed demo")} <ArrowUpRight size={16} /></Link></Button>
            <Button asChild variant="outline" className="hero-button"><a href="#contract" onClick={() => setActiveNav("contract")}>{t("Open simulated contract")} <ArrowRight size={16} /></a></Button>
          </div>
        </div>
        <PortCallRecord t={t} />

        <section aria-labelledby="cost-estimates-title">
          <header className="estimate-heading">
            <h2 id="cost-estimates-title">{t("Fuel and demurrage estimates")}</h2>
            <p>{t("Scenario assumptions: fuel {fuelPrice}/t and demurrage {demurrageRate}/day. The model treats all assumed waiting hours as billable.", {
              fuelPrice: usd(VOYAGE.fuelPrice), demurrageRate: usd(VOYAGE.demurragePerDay),
            })}</p>
          </header>
          <VoyageMetrics analysis={analysis} t={t} />
          <VoyageVisuals analysis={analysis} onWait={setWait} t={t} />
        </section>

        <section className="panel lifecycle" id="contract" aria-labelledby="lifecycle-title">
          <div className="panel-head"><div><h2 id="lifecycle-title">{t("Simulated contract lifecycle")}</h2><p>{record ? t("{role} view · {address}", { role: t(role), address: shortKey(record.address.toBase58()) }) : t("Both parties agree to terms before the charterer funds escrow.")}</p></div>
            <span className={`status-pill ${status}`}>{status ? (language === "en" ? status : t(STATUS_LABELS[status])) : t("No contract loaded")}</span></div>
          <Workflow status={status} record={record} t={t} />
          <p className="contract-next" aria-live="polite"><strong>{t("Next step")}</strong>
            <span>{t(nextContractStep(voyage, expired, network.demo && !demo))}</span></p>
          <div className="network-message"><span className={`network-dot ${network.ready ? "online" : ""}`} /><span>{networkText}</span></div>
          <div className="contract-columns">
            <div>
              <h3>{t("Open an existing contract")}</h3>
              <form className="lookup" onSubmit={(event) => {
                event.preventDefault(); void perform("Load contract", async () => { await load(new PublicKey(addressText.trim())); });
              }}><input aria-label={t("Contract address")} placeholder={t("Paste Solana contract address")} value={addressText} required onChange={(event) => setAddressText(event.target.value)} /><Button variant="outline" disabled={Boolean(busy)}>{t("Load")}</Button></form>
              {network.demo && !demo && <div className="local-demo"><p className="muted form-note">{t("Use three temporary wallets to sign real transactions in the local Solana runtime. Keep this tab open to retain wallet access.")}</p><Button variant="outline" size="sm" onClick={startDemo} disabled={Boolean(busy)}>{t("Prepare local demo wallets")}</Button></div>}
              {busy && <p className="notice" role="status">{t(busy)}…</p>}
              {notice && <p className={`notice ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>{notice.kind === "error" ? <CircleAlert size={15} /> : <Check size={15} />}{noticeText}</p>}
              {record && voyage && <>
                <dl className="contract-details"><div><dt>{t("Shipowner")}</dt><dd title={voyage.owner.toBase58()}>{shortKey(voyage.owner.toBase58())}</dd></div><div><dt>{t("Charterer")}</dt><dd title={voyage.charterer.toBase58()}>{shortKey(voyage.charterer.toBase58())}</dd></div>
                  <div><dt>{t("Verifier")}</dt><dd title={voyage.verifier.toBase58()}>{shortKey(voyage.verifier.toBase58())}</dd></div><div><dt>{t("Test token mint")}</dt><dd><a href={explorerLink("address", voyage.mint.toBase58())} target="_blank" rel="noreferrer">{shortKey(voyage.mint.toBase58())} <ArrowUpRight size={12} /></a></dd></div>
                  <div><dt>{t("Escrow cap")}</dt><dd>{t("{amount} test tokens", { amount: testTokens(voyage.depositCap) })}</dd></div><div><dt>{t("Settlement deadline")}</dt><dd><Deadline deadline={Number(voyage.deadline.toString())} language={language} /></dd></div></dl>
                <div className="action-row"><Button asChild variant="outline" size="sm"><a href={explorerLink("address", record.address.toBase58())} target="_blank" rel="noreferrer">{t("Contract on Explorer")} <ArrowUpRight size={13} /></a></Button>
                  <Button variant="outline" size="sm" onClick={() => void perform("Copy contract link", async () => {
                    await navigator.clipboard.writeText(window.location.toString()); setNotice({ kind: "success", message: "Contract link copied. Share the terms file with both parties." });
                  })}><Link2 size={14} /> {t("Copy link")}</Button>
                  <Button variant="ghost" size="sm" onClick={() => void perform("Refresh contract", () => load(record.address, true))} disabled={Boolean(busy)}><RefreshCw size={14} /> {t("Refresh")}</Button>
                  <Button variant="ghost" size="sm" onClick={newDraft} disabled={Boolean(busy)}>{t("New draft")}</Button></div>
              </>}
            </div>
            <div>
              {!record && <form className="draft-form" onSubmit={create}>
                <h3>{t("Create a savings-sharing agreement")}</h3><p className="muted form-note">{t("Connected wallet becomes the shipowner. Demo terms use a 50:50 split, 10% fee and a 1,000-token fee cap.")}</p>
                <div className="form-grid">
                  <FormField label={t("Charterer wallet")}><input required value={draft.charterer} onChange={setDraftField("charterer")} placeholder={t("Wallet address")} /></FormField>
                  <FormField label={t("Verifier wallet")}><input required value={draft.verifier} onChange={setDraftField("verifier")} placeholder={t("Wallet address")} /></FormField>
                  <FormField label={t("Test SPL mint")}><input required value={draft.mint} onChange={setDraftField("mint")} readOnly={Boolean(TEST_MINT)} placeholder={t("Token mint address")} /></FormField>
                  <FormField label={t("Fee recipient wallet")}><input required value={draft.feeRecipient} onChange={setDraftField("feeRecipient")} placeholder={t("Wallet address")} /></FormField>
                  <FormField label={t("Escrow cap (test tokens)")}><input required inputMode="decimal" value={draft.deposit} onChange={setDraftField("deposit")} /></FormField>
                  <FormField label={t("Deadline (your local time)")}><input type="datetime-local" required value={draft.deadline} onChange={setDraftField("deadline")} /></FormField>
                </div>
                <div className="escrow-preview" aria-live="polite">
                  {draftEstimate.quote && !draftEstimate.quote.issue && <dl>
                    <div><dt>{t("Expected total payout")}</dt><dd>{t("{amount} test tokens", { amount: previewTokens(draftEstimate.quote.total) })}</dd></div>
                    <div><dt>{t("Escrow cap")}</dt><dd>{t("{amount} test tokens", { amount: previewTokens(draftEstimate.cap) })}</dd></div>
                    <div><dt>{t("Funding shortfall")}</dt><dd className={draftEstimate.quote.shortfall > 0n ? "error-text" : undefined}>{t("{amount} test tokens", { amount: previewTokens(draftEstimate.quote.shortfall) })}</dd></div>
                  </dl>}
                  {draftEstimate.issue ? <p className="error-text">{displayError(language, draftEstimate.issue)}</p> : draftEstimate.quote && draftEstimate.quote.shortfall > 0n &&
                    <p className="error-text">{t("Increase the escrow cap to cover the compensation and fee.")}</p>}
                </div>
                <Button disabled={!buttonsEnabled || Boolean(draftEstimate.issue) || Boolean(draftEstimate.quote && draftEstimate.quote.shortfall > 0n)}>{t("Create draft")} <ArrowRight size={15} /></Button>
              </form>}

              {record && voyage && <div className="deal-actions">
                <h3>{t("Agreement and approvals")}</h3>
                <p className="muted form-note">{t("Terms signatures: {owner} · {charterer}.", {
                  owner: t(voyage.termsApprovals & 1 ? "shipowner signed" : "shipowner pending"),
                  charterer: t(voyage.termsApprovals & 2 ? "charterer signed" : "charterer pending"),
                })}</p>
                <code className="digest wrap-key" title={t("Terms SHA-256 hash")}>{agreedHash}</code>
                <div className="document-actions"><label className="file-label">{t("Import terms file")}<input type="file" accept=".json,application/json" onChange={(event) => importDocument("terms", event.target.files?.[0])} /></label><Button variant="outline" size="sm" onClick={() => downloadDocument("terms")} disabled={!termsMatch}><ArrowDownToLine size={14} /> {t("Download terms")}</Button></div>
                {termsDocument && <details><summary className={termsMatch ? "verified-text" : termsReview?.error ? "error-text" : "muted"}>{termsMatch ? t("Terms match the on-chain contract · view document")
                  : termsReview?.error ? displayError(language, termsReview.error) : t("Checking the terms file…")}</summary><pre>{termsDocument}</pre></details>}
                <dl className="contract-details signature-details" aria-label={t("On-chain agreement terms")}>
                  <div><dt>{t("Shipowner share / fee")}</dt><dd>{voyage.ownerShareBps / 100}% / {voyage.feeBps / 100}%</dd></div>
                  <div><dt>{t("Escrow cap / fee cap")}</dt><dd>{t("{amount} test tokens", { amount: `${testTokens(voyage.depositCap)} / ${testTokens(voyage.feeCap)}` })}</dd></div>
                  <div><dt>{t("Minimum gain · shipowner / charterer")}</dt><dd>{t("{amount} test tokens", { amount: `${testTokens(voyage.ownerMin)} / ${testTokens(voyage.chartererMin)}` })}</dd></div>
                  <div><dt>{t("Fee recipient")}</dt><dd className="wrap-key">{voyage.feeRecipient.toBase58()}</dd></div>
                  {scenario && <div><dt>{t("Agreed baseline anchorage wait")}</dt><dd>{t("{hours} h", { hours: scenario.baselineWaitHours })}</dd></div>}
                </dl>
                {status === "draft" && partyBit > 0 && !(voyage.termsApprovals & partyBit) && <Button disabled={!buttonsEnabled || !termsMatch || expired} onClick={() => run("acceptTerms")}>{t("Sign terms")} <FileCheck2 size={15} /></Button>}
                {status === "signed" && isCharterer && <Button disabled={!buttonsEnabled || expired} onClick={() => run("fund")}>{t("Fund escrow")} <LockKeyhole size={15} /></Button>}
                {status === "funded" && isVerifier && <form className="outcome-form" onSubmit={(event) => { event.preventDefault(); run("attest"); }}>
                  <h4>{t("Verify voyage outcome")}</h4><div className="form-grid"><FormField label={t("Shipowner gain before payout")}><input required inputMode="decimal" value={outcome.ownerBefore} onChange={(event) => setOutcome({ ...outcome, ownerBefore: event.target.value })} /></FormField>
                    <FormField label={t("Charterer gain before payout")}><input required inputMode="decimal" value={outcome.chartererBefore} onChange={(event) => setOutcome({ ...outcome, chartererBefore: event.target.value })} /></FormField></div>
                  <FormField label={t("Verification report summary (hashed)")}><textarea required maxLength={8_000} value={outcome.evidence} onChange={(event) => setOutcome({ ...outcome, evidence: event.target.value })} placeholder={t("Describe the verified fuel usage and arrival evidence")} /></FormField>
                  {!scenario && <p className="muted form-note">{t("Import the agreed terms file to attest against its voyage scenario.")}</p>}
                  <Button variant="outline" type="button" size="sm" disabled={!scenario} onClick={() => {
                    if (scenario) setOutcome({ ownerBefore: String(scenario.ownerBefore), chartererBefore: String(scenario.chartererBefore),
                      evidence: [
                        t("SIMULATED VOYAGE {id}", { id: scenario.id }),
                        t("Agreed baseline anchorage wait: {hours} h.", { hours: scenario.baselineWaitHours }),
                        t("Baseline fuel: {baseline} t. Modeled JIT fuel: {modeled} t.", { baseline: scenario.baselineFuelTons, modeled: scenario.modeledFuelTons }),
                      ].join("\n") });
                  }}>{t("Use simulated report")}</Button>
                  <Button disabled={!buttonsEnabled || !scenario || expired}>{t("Attest outcome")} <ShieldCheck size={15} /></Button>
                </form>}
                {status === "attested" && <p className="muted form-note">{t("Outcome approvals: {owner} · {charterer}.", {
                  owner: t(voyage.outcomeApprovals & 1 ? "shipowner approved" : "shipowner pending"),
                  charterer: t(voyage.outcomeApprovals & 2 ? "charterer approved" : "charterer pending"),
                })}</p>}
                {evidenceHash && <><div className="document-actions"><label className="file-label">{t("Import verification report")}<input type="file" accept=".json,application/json,.txt,text/plain" onChange={(event) => importDocument("evidence", event.target.files?.[0])} /></label><Button variant="outline" size="sm" onClick={() => downloadDocument("evidence")} disabled={!evidenceMatch}><ArrowDownToLine size={14} /> {t("Download report")}</Button></div>
                  {evidenceDocument && <details><summary className={evidenceMatch ? "verified-text" : evidenceReview?.error ? "error-text" : "muted"}>{evidenceMatch ? t("Report and amounts verified · view report")
                    : evidenceReview?.error ? displayError(language, evidenceReview.error)
                    : t(scenario ? "Checking the report…" : "Import and verify the agreement to check this report.")}</summary><pre>{evidenceDocument}</pre></details>}
                  <dl className="contract-details signature-details" aria-label={t("On-chain settlement outcome")}>
                    <div><dt>{t("Shipowner / charterer gain before payout")}</dt><dd>{testTokens(voyage.ownerBefore)} / {testTokens(voyage.chartererBefore)}</dd></div>
                    <div><dt>{t("Compensation / fee")}</dt><dd>{t("{amount} test tokens", { amount: `${testTokens(voyage.compensation)} / ${testTokens(voyage.fee)}` })}</dd></div>
                  </dl></>}
                {status === "attested" && partyBit > 0 && !(voyage.outcomeApprovals & partyBit) && <Button disabled={!buttonsEnabled || !evidenceMatch || expired} onClick={() => run("acceptOutcome")}>{t("Approve verified outcome")} <Check size={15} /></Button>}
                {status === "attested" && partyBit > 0 && voyage.outcomeApprovals === 3 && voyage.refundApprovals !== 3 && <Button disabled={!buttonsEnabled || expired} onClick={() => run("settle")}>{t("Settle contract")} <Landmark size={15} /></Button>}
                {holdsDeposit && partyBit > 0 && <div className="action-row">
                  {status !== "disputed" && !expired && <Button variant="danger" size="sm" disabled={!buttonsEnabled} onClick={() => run("dispute")}>{t("Open dispute")}</Button>}
                  {!(voyage.refundApprovals & partyBit) && <Button variant="outline" size="sm" disabled={!buttonsEnabled} onClick={() => run("acceptRefund")}>{t("Approve refund")}</Button>}
                  {(voyage.refundApprovals === 3 || (expired && isCharterer)) && <Button variant="outline" size="sm" disabled={!buttonsEnabled} onClick={() => run("refund")}>{t("Release refund")}</Button>}
                </div>}
                {holdsDeposit && <p className="muted form-note">{t("Both parties can approve an early refund. At expiry the charterer can reclaim the deposit, including after a dispute.")}</p>}
              </div>}
            </div>
          </div>
        </section>

        <section className="panel settlement" id="settlement" aria-labelledby="settlement-title">
          <div className="panel-head"><div><h2 id="settlement-title">{t("Settlement")}</h2><p>{t(evidenceHash ? "Verified figures recorded by the designated verifier" : record ? "Estimated sharing for the agreement" : "Estimated sharing for this simulated voyage")}</p></div><Scale size={20} /></div>
          {record && terms && evidenceHash && attestedAmounts ? <>
            <SettlementComparison amounts={attestedAmounts} decimals={record.decimals} t={t} />
            {verifiedPayout
              ? <EscrowPayout deposit={terms.depositCap} distribution={verifiedPayout} decimals={record.decimals} t={t} />
              : status === "settled" ? <p className="evidence-note">{t("The payout breakdown is available when the settlement transaction is verified.")}</p>
                : status === "attested" && !expired && voyage?.refundApprovals !== 3 && <EscrowPayout deposit={terms.depositCap} distribution={{
                  ...attestedAmounts, refund: terms.depositCap - attestedAmounts.compensation - attestedAmounts.fee,
                }} decimals={record.decimals} estimated t={t} />}
            <p className="evidence-note">{t("Test token units · Evidence SHA-256")} <code className="wrap-key">{evidenceHash}</code></p>
          </> : record ? <p className="evidence-note">{terms && agreedQuote
            ? agreedQuote.issue ? displayError(language, agreedQuote.issue)
              : t("Expected total payout under the agreed scenario: {amount} test tokens.", { amount: formatBaseUnits(agreedQuote.total, terms.decimals) })
            : t("Import the agreed terms file to view this contract's estimate.")}</p>
            : preview && draftEstimate.cap !== undefined ? <>
              <SettlementComparison amounts={{
                ownerBefore: parseUnits(String(analysis.ownerBefore), PREVIEW_DECIMALS, true),
                chartererBefore: parseUnits(String(analysis.chartererBefore), PREVIEW_DECIMALS, true),
                compensation: preview.compensation, fee: preview.fee,
              }} decimals={PREVIEW_DECIMALS} modeledUsd t={t} />
              {preview.shortfall === 0n && <EscrowPayout deposit={draftEstimate.cap} distribution={{
                compensation: preview.compensation, fee: preview.fee, refund: draftEstimate.cap - preview.total,
              }} decimals={PREVIEW_DECIMALS} estimated t={t} />}
            </> : <p className="evidence-note">{draftEstimate.issue && displayError(language, draftEstimate.issue)}</p>}
          <div className="receipt">{receiptForRecord ? <><span><strong>{t(receiptForRecord.label)}</strong> · {t(receiptForRecord.status)}</span><a href={explorerLink("tx", receiptForRecord.signature)} title={receiptForRecord.signature} target="_blank" rel="noreferrer">{shortKey(receiptForRecord.signature)} <span>{t("View transaction")}</span><ArrowUpRight size={15} /></a></>
            : terminalAction ? <><span>{terminalReceipt?.error ? displayError(language, terminalReceipt.error)
              : t(terminalReceipt ? "The RPC returned no matching final transaction." : "Looking up the final transaction…")}</span>{terminalReceipt && <Button variant="outline" size="sm" onClick={() => { setRecoveredReceipt(undefined); setReceiptRetry((count) => count + 1); }}>{t("Retry lookup")}</Button>}</>
              : <span>{t("Transaction receipts appear after the wallet submits a signed transaction.")}</span>}</div>
        </section>
        <footer className="main-footer"><span>{t("TideDeal · Just-in-time arrival and settlement")}</span><span>{t("Cost estimates · Solana test assets")}</span></footer>
      </main>
    </div>
  </div>;
}

export default function ContractConsole() {
  return <ConnectionProvider endpoint={RPC} config={{ commitment: "confirmed" }}><WalletProvider wallets={walletAdapters}><Operations /></WalletProvider></ConnectionProvider>;
}
