"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { Anchor, ArrowDownToLine, ArrowRight, ArrowUpRight, Check, ChevronRight, CircleAlert, ClipboardList, FileCheck2, FileText,
  Landmark, Layers2, Link2, LockKeyhole, Radar, RefreshCw, Scale, ShieldCheck, Wallet, Waves, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { VoyageMetrics, VoyageVisuals } from "@/components/voyage-visuals";
import { actionInstructions, checkNetwork, CLUSTER, contractTerms, explorer, FEE_RECIPIENT, fetchVoyage, findFinalSignature,
  formatUnits, outcomeAmounts, prepareAttestation, prepareDraft, prepareLocalWallets, readableError, RPC, shortKey, statusOf,
  TEST_MINT, waitForConfirmation, type Action, type Draft, type Outcome } from "@/lib/solana";
import { demoEconomics, formatBaseUnits, hex, parseUnits, quoteSettlement, reviewReport, reviewTerms, type Scenario } from "@/lib/deal-review";
import { analyzeVoyage, usd, VOYAGE } from "@/lib/voyage-model";

const NETWORK = CLUSTER === "devnet" ? "Devnet" : "Localnet";
const INITIAL_DRAFT: Draft = { charterer: "", verifier: "", feeRecipient: FEE_RECIPIENT, mint: TEST_MINT, deposit: "5000", deadline: "" };
const ACTION_LABELS: Record<Action, string> = { acceptTerms: "Sign terms", fund: "Fund escrow", attest: "Attest outcome",
  acceptOutcome: "Approve outcome", settle: "Settle contract", dispute: "Open dispute", acceptRefund: "Approve refund", refund: "Release refund" };
const STAGES = [{ title: "Draft", icon: FileText }, { title: "Signed", icon: FileCheck2 }, { title: "Funded", icon: LockKeyhole },
  { title: "Attested", icon: ShieldCheck }, { title: "Settled", icon: Landmark }];
const walletAdapters: [] = [];
type RecordWithAddress = Awaited<ReturnType<typeof fetchVoyage>> & { address: PublicKey };
type Receipt = { label: string; signature: string; address: string; status: "submitted" | "confirmed" | "failed" };
type RecoveredReceipt = { address: string; action: "settle" | "refund"; signature?: string; error?: string };
type Review<T> = { address: string; source: string; value?: T; error?: string };
type ImportedFile = { address: string; text: string };
type Notice = { text: string; kind: "error" | "success" };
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

function WalletControl() {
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
      <Wallet size={16} /> <span>{publicKey ? shortKey(publicKey.toBase58()) : "Connect wallet"}</span>
    </Button>
    <dialog className="wallet-dialog panel" ref={dialog}>
      <div className="panel-head"><div><h2>{publicKey ? "Connected wallet" : "Connect a wallet"}</h2><p>Transactions use {NETWORK} test assets.</p></div>
        <Button type="button" variant="ghost" size="icon" aria-label="Close wallet dialog" onClick={() => dialog.current?.close()}><X size={18} /></Button></div>
      <div className="dialog-body">
        {publicKey ? <><code className="wrap-key">{publicKey.toBase58()}</code><Button variant="outline" onClick={() => void disconnect().then(() => dialog.current?.close()).catch((err) => setError(readableError(err)))}>Disconnect wallet</Button></>
          : wallets.length ? wallets.map(({ adapter, readyState }) => <Button key={adapter.name} variant="outline" disabled={connecting || chosen !== undefined} onClick={() => {
            setError(""); select(adapter.name); setChosen(adapter.name);
          }}><span>{adapter.name}</span><span className="muted">{readyState}</span></Button>)
            : <><p>No browser wallet detected. Install a Solana Wallet Standard extension and reopen TideDeal.</p><Button asChild variant="outline"><a href="https://phantom.com/download" target="_blank" rel="noreferrer">Get Phantom <ArrowUpRight size={14} /></a></Button></>}
        {error && <p className="notice error" role="alert">{error}</p>}
      </div>
    </dialog>
  </>;
}

function FormField({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

function Workflow({ status, record }: { status: string; record: RecordWithAddress | undefined }) {
  const current = STAGES.findIndex((stage) => stage.title.toLowerCase() === status);
  const stoppedAt = record ? record.voyage.evidenceHash.some(Boolean) ? 3 : 2 : -1;
  const active = current >= 0 ? current : stoppedAt;
  return <div className="workflow" aria-label="On-chain contract stages">
    {STAGES.map(({ title, icon: Icon }, index) => <div className={`workflow-step ${active === index ? "current" : ""} ${active > index ? "past" : ""}`} key={title}>
      <div className="step-symbol">{active > index ? <Check size={15} /> : <Icon size={15} />}</div><span>{title}</span>
      {index < STAGES.length - 1 && <ChevronRight className="step-chevron" size={14} />}
    </div>)}
  </div>;
}

function Deadline({ deadline }: { deadline: number }) {
  return <time dateTime={new Date(deadline * 1000).toISOString()}>{new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
  }).format(deadline * 1000)} UTC</time>;
}

function Operations() {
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
  const [recoveredReceipt, setRecoveredReceipt] = useState<RecoveredReceipt>();
  const [receiptRetry, setReceiptRetry] = useState(0);
  const [busy, setBusy] = useState("");
  const [network, setNetwork] = useState({ ready: false, demo: false, text: "Checking test network…" });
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
  const explorerLink = (kind: "tx" | "address", value: string) => explorer(kind, value, network.demo);

  useEffect(() => {
    const update = () => setNow(Math.floor(Date.now() / 1000));
    const initial = window.setTimeout(update, 0);
    const timer = window.setInterval(update, 10_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    let active = true;
    const verify = () => void checkNetwork(connection)
      .then((demo) => { if (active) setNetwork({ ready: true, demo, text: demo ? "Local LiteSVM program verified" : `${NETWORK} program verified` }); })
      .catch((error) => { if (active) setNetwork({ ready: false, demo: false, text: readableError(error) }); });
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

  async function perform(label: string, task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(label);
    setNotice(undefined);
    try { await task(); } catch (error) { setNotice({ kind: "error", text: readableError(error) }); }
    finally { inFlight.current = false; setBusy(""); }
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

  async function sign(instructions: TransactionInstruction[], label: string, address: PublicKey) {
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
    catch { setNotice({ kind: "success", text: `${label} confirmed. Refresh the contract to read the updated account.` }); return; }
    setNotice({ kind: "success", text: `${label} confirmed on ${NETWORK}.` });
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

  const nav = [{ id: "overview", title: "Voyage overview", icon: Radar }, { id: "contract", title: "Contracts", icon: ClipboardList },
    { id: "settlement", title: "Settlement", icon: Layers2 }];
  const setDraftField = (field: keyof Draft) => (event: React.ChangeEvent<HTMLInputElement>) => setDraft((value) => ({ ...value, [field]: event.target.value }));
  const testTokens = (value: Parameters<typeof formatUnits>[0]) => formatUnits(value, record?.decimals ?? 0);
  const previewTokens = (value: bigint) => formatBaseUnits(value, PREVIEW_DECIMALS);
  const agreedQuote = terms && scenario ? quoteSettlement(parseUnits(String(scenario.ownerBefore), terms.decimals, true),
    parseUnits(String(scenario.chartererBefore), terms.decimals, true), terms) : undefined;

  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#overview" onClick={() => setActiveNav("overview")}><span className="brand-mark"><Waves size={24} strokeWidth={2.4} /></span><span>TideDeal<small>MARITIME SETTLEMENT</small></span></a>
      <nav className="sidebar-nav" aria-label="Primary"><span className="nav-label">WORKSPACE</span>{nav.map(({ id, title, icon: Icon }) => <a key={id} href={`#${id}`} aria-current={activeNav === id ? "location" : undefined} className={activeNav === id ? "nav-active" : ""} onClick={() => setActiveNav(id)}><Icon size={17} /><span>{title}</span></a>)}</nav>
      <div className="sidebar-bottom"><span className={`network-dot ${network.ready ? "online" : ""}`} /><div><strong>Solana {NETWORK}</strong><small>Test assets only</small></div></div>
    </aside>

    <div className="main-shell">
      <header className="topbar"><div className="breadcrumbs"><Anchor size={16} /><span>Operations</span><ChevronRight size={13} /><strong>Voyage overview</strong></div>
        <div className="top-actions"><span className="cluster-pill"><span className={`network-dot ${network.ready ? "online" : ""}`} />{NETWORK}</span>
          {demo ? <label className="demo-wallet"><Wallet size={15} /><select aria-label="Local demo wallet role" value={demoRole} disabled={Boolean(busy)} onChange={(event) => setDemoRole(event.target.value as DemoRole)}>
            <option value="Shipowner">Shipowner demo wallet</option><option value="Charterer">Charterer demo wallet</option><option value="Verifier">Verifier demo wallet</option>
          </select></label> : <WalletControl />}</div></header>
      <main className="main-content" id="overview">
        <div className="hero"><div><div className="voyage-id"><span>{VOYAGE.id}</span><span className="simulation">SIMULATED VOYAGE</span></div>
          <h1>Voyage overview</h1><p>{VOYAGE.vessel}<span className="hero-divider">/</span>{VOYAGE.origin}<ArrowRight size={15} />{VOYAGE.destination}</p></div>
          <Button asChild variant="outline" className="hero-button"><a href="#contract" onClick={() => setActiveNav("contract")}>Manage contract <ArrowUpRight size={16} /></a></Button>
        </div>
        <VoyageMetrics analysis={analysis} />
        <VoyageVisuals analysis={analysis} onWait={setWait} />

        <section className="panel lifecycle" id="contract" aria-labelledby="lifecycle-title">
          <div className="panel-head"><div><h2 id="lifecycle-title">Contract lifecycle</h2><p>{record ? `${role} view · ${shortKey(record.address.toBase58())}` : "Both parties agree to terms before the charterer funds escrow."}</p></div>
            <span className={`status-pill ${status}`}>{status || "No contract loaded"}</span></div>
          <Workflow status={status} record={record} />
          <div className="network-message"><span className={`network-dot ${network.ready ? "online" : ""}`} /><span>{network.text}</span></div>
          <div className="contract-columns">
            <div>
              <h3>Open an existing contract</h3>
              <form className="lookup" onSubmit={(event) => {
                event.preventDefault(); void perform("Load contract", async () => { await load(new PublicKey(addressText.trim())); });
              }}><input aria-label="Contract address" placeholder="Paste Solana contract address" value={addressText} required onChange={(event) => setAddressText(event.target.value)} /><Button variant="outline" disabled={Boolean(busy)}>Load</Button></form>
              {network.demo && !demo && <div className="local-demo"><p className="muted form-note">Use three temporary wallets to sign real transactions in the local Solana runtime. Keep this tab open to retain wallet access.</p><Button variant="outline" size="sm" onClick={startDemo} disabled={Boolean(busy)}>Prepare local demo wallets</Button></div>}
              {busy && <p className="notice" role="status">{busy}…</p>}
              {notice && <p className={`notice ${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>{notice.kind === "error" ? <CircleAlert size={15} /> : <Check size={15} />}{notice.text}</p>}
              {record && voyage && <>
                <dl className="contract-details"><div><dt>Shipowner</dt><dd title={voyage.owner.toBase58()}>{shortKey(voyage.owner.toBase58())}</dd></div><div><dt>Charterer</dt><dd title={voyage.charterer.toBase58()}>{shortKey(voyage.charterer.toBase58())}</dd></div>
                  <div><dt>Verifier</dt><dd title={voyage.verifier.toBase58()}>{shortKey(voyage.verifier.toBase58())}</dd></div><div><dt>Test token mint</dt><dd><a href={explorerLink("address", voyage.mint.toBase58())} target="_blank" rel="noreferrer">{shortKey(voyage.mint.toBase58())} <ArrowUpRight size={12} /></a></dd></div>
                  <div><dt>Escrow cap</dt><dd>{testTokens(voyage.depositCap)} test tokens</dd></div><div><dt>Settlement deadline</dt><dd><Deadline deadline={Number(voyage.deadline.toString())} /></dd></div></dl>
                <div className="action-row"><Button asChild variant="outline" size="sm"><a href={explorerLink("address", record.address.toBase58())} target="_blank" rel="noreferrer">Contract on Explorer <ArrowUpRight size={13} /></a></Button>
                  <Button variant="outline" size="sm" onClick={() => void perform("Copy contract link", async () => {
                    await navigator.clipboard.writeText(window.location.toString()); setNotice({ kind: "success", text: "Contract link copied. Share the terms file with both parties." });
                  })}><Link2 size={14} /> Copy link</Button>
                  <Button variant="ghost" size="sm" onClick={() => void perform("Refresh contract", () => load(record.address, true))} disabled={Boolean(busy)}><RefreshCw size={14} /> Refresh</Button>
                  <Button variant="ghost" size="sm" onClick={newDraft} disabled={Boolean(busy)}>New draft</Button></div>
              </>}
            </div>
            <div>
              {!record && <form className="draft-form" onSubmit={create}>
                <h3>Create a savings-sharing agreement</h3><p className="muted form-note">Connected wallet becomes the shipowner. Demo terms use a 50:50 split, 10% fee and a 1,000-token fee cap.</p>
                <div className="form-grid">
                  <FormField label="Charterer wallet"><input required value={draft.charterer} onChange={setDraftField("charterer")} placeholder="Wallet address" /></FormField>
                  <FormField label="Verifier wallet"><input required value={draft.verifier} onChange={setDraftField("verifier")} placeholder="Wallet address" /></FormField>
                  <FormField label="Test SPL mint"><input required value={draft.mint} onChange={setDraftField("mint")} readOnly={Boolean(TEST_MINT)} placeholder="Token mint address" /></FormField>
                  <FormField label="Fee recipient wallet"><input required value={draft.feeRecipient} onChange={setDraftField("feeRecipient")} placeholder="Wallet address" /></FormField>
                  <FormField label="Escrow cap (test tokens)"><input required inputMode="decimal" value={draft.deposit} onChange={setDraftField("deposit")} /></FormField>
                  <FormField label="Deadline (your local time)"><input type="datetime-local" required value={draft.deadline} onChange={setDraftField("deadline")} /></FormField>
                </div>
                <div className="escrow-preview" aria-live="polite">
                  {draftEstimate.quote && !draftEstimate.quote.issue && <dl>
                    <div><dt>Expected total payout</dt><dd>{previewTokens(draftEstimate.quote.total)} test tokens</dd></div>
                    <div><dt>Escrow cap</dt><dd>{previewTokens(draftEstimate.cap)} test tokens</dd></div>
                    <div><dt>Funding shortfall</dt><dd className={draftEstimate.quote.shortfall > 0n ? "error-text" : undefined}>{previewTokens(draftEstimate.quote.shortfall)} test tokens</dd></div>
                  </dl>}
                  {draftEstimate.issue ? <p className="error-text">{draftEstimate.issue}</p> : draftEstimate.quote && draftEstimate.quote.shortfall > 0n &&
                    <p className="error-text">Increase the escrow cap to cover the compensation and fee.</p>}
                </div>
                <Button disabled={!buttonsEnabled || Boolean(draftEstimate.issue) || Boolean(draftEstimate.quote && draftEstimate.quote.shortfall > 0n)}>Create draft <ArrowRight size={15} /></Button>
              </form>}

              {record && voyage && <div className="deal-actions">
                <h3>Agreement and approvals</h3>
                <p className="muted form-note">Terms signatures: {Boolean(voyage.termsApprovals & 1) ? "shipowner signed" : "shipowner pending"} · {Boolean(voyage.termsApprovals & 2) ? "charterer signed" : "charterer pending"}.</p>
                <code className="digest wrap-key" title="Terms SHA-256 hash">{agreedHash}</code>
                <div className="document-actions"><label className="file-label">Import terms file<input type="file" accept=".json,application/json" onChange={(event) => importDocument("terms", event.target.files?.[0])} /></label><Button variant="outline" size="sm" onClick={() => downloadDocument("terms")} disabled={!termsMatch}><ArrowDownToLine size={14} /> Download terms</Button></div>
                {termsDocument && <details><summary className={termsMatch ? "verified-text" : termsReview?.error ? "error-text" : "muted"}>{termsMatch ? "Terms match the on-chain contract · view document" : termsReview?.error ?? "Checking the terms file…"}</summary><pre>{termsDocument}</pre></details>}
                <dl className="contract-details signature-details" aria-label="On-chain agreement terms">
                  <div><dt>Shipowner share / fee</dt><dd>{voyage.ownerShareBps / 100}% / {voyage.feeBps / 100}%</dd></div>
                  <div><dt>Escrow cap / fee cap</dt><dd>{testTokens(voyage.depositCap)} / {testTokens(voyage.feeCap)} test tokens</dd></div>
                  <div><dt>Minimum gain · shipowner / charterer</dt><dd>{testTokens(voyage.ownerMin)} / {testTokens(voyage.chartererMin)} test tokens</dd></div>
                  <div><dt>Fee recipient</dt><dd className="wrap-key">{voyage.feeRecipient.toBase58()}</dd></div>
                  {scenario && <div><dt>Agreed baseline anchorage wait</dt><dd>{scenario.baselineWaitHours} h</dd></div>}
                </dl>
                {status === "draft" && partyBit > 0 && !(voyage.termsApprovals & partyBit) && <Button disabled={!buttonsEnabled || !termsMatch || expired} onClick={() => run("acceptTerms")}>Sign terms <FileCheck2 size={15} /></Button>}
                {status === "signed" && isCharterer && <Button disabled={!buttonsEnabled || expired} onClick={() => run("fund")}>Fund escrow <LockKeyhole size={15} /></Button>}
                {status === "funded" && isVerifier && <form className="outcome-form" onSubmit={(event) => { event.preventDefault(); run("attest"); }}>
                  <h4>Verify voyage outcome</h4><div className="form-grid"><FormField label="Shipowner gain before payout"><input required inputMode="decimal" value={outcome.ownerBefore} onChange={(event) => setOutcome({ ...outcome, ownerBefore: event.target.value })} /></FormField>
                    <FormField label="Charterer gain before payout"><input required inputMode="decimal" value={outcome.chartererBefore} onChange={(event) => setOutcome({ ...outcome, chartererBefore: event.target.value })} /></FormField></div>
                  <FormField label="Verification report summary (hashed)"><textarea required maxLength={8_000} value={outcome.evidence} onChange={(event) => setOutcome({ ...outcome, evidence: event.target.value })} placeholder="Describe the verified fuel usage and arrival evidence" /></FormField>
                  {!scenario && <p className="muted form-note">Import the agreed terms file to attest against its voyage scenario.</p>}
                  <Button variant="outline" type="button" size="sm" disabled={!scenario} onClick={() => {
                    if (scenario) setOutcome({ ownerBefore: String(scenario.ownerBefore), chartererBefore: String(scenario.chartererBefore),
                      evidence: `SIMULATED VOYAGE ${scenario.id}\nAgreed baseline anchorage wait: ${scenario.baselineWaitHours} h.\nBaseline fuel: ${scenario.baselineFuelTons} t. Modeled JIT fuel: ${scenario.modeledFuelTons} t.` });
                  }}>Use simulated report</Button>
                  <Button disabled={!buttonsEnabled || !scenario || expired}>Attest outcome <ShieldCheck size={15} /></Button>
                </form>}
                {status === "attested" && <p className="muted form-note">Outcome approvals: {Boolean(voyage.outcomeApprovals & 1) ? "shipowner approved" : "shipowner pending"} · {Boolean(voyage.outcomeApprovals & 2) ? "charterer approved" : "charterer pending"}.</p>}
                {evidenceHash && <><div className="document-actions"><label className="file-label">Import verification report<input type="file" accept=".json,application/json,.txt,text/plain" onChange={(event) => importDocument("evidence", event.target.files?.[0])} /></label><Button variant="outline" size="sm" onClick={() => downloadDocument("evidence")} disabled={!evidenceMatch}><ArrowDownToLine size={14} /> Download report</Button></div>
                  {evidenceDocument && <details><summary className={evidenceMatch ? "verified-text" : evidenceReview?.error ? "error-text" : "muted"}>{evidenceMatch ? "Report and amounts verified · view report" : evidenceReview?.error ?? (scenario ? "Checking the report…" : "Import and verify the agreement to check this report.")}</summary><pre>{evidenceDocument}</pre></details>}
                  <dl className="contract-details signature-details" aria-label="On-chain settlement outcome">
                    <div><dt>Shipowner / charterer gain before payout</dt><dd>{testTokens(voyage.ownerBefore)} / {testTokens(voyage.chartererBefore)}</dd></div>
                    <div><dt>Compensation / fee</dt><dd>{testTokens(voyage.compensation)} / {testTokens(voyage.fee)} test tokens</dd></div>
                  </dl></>}
                {status === "attested" && partyBit > 0 && !(voyage.outcomeApprovals & partyBit) && <Button disabled={!buttonsEnabled || !evidenceMatch || expired} onClick={() => run("acceptOutcome")}>Approve verified outcome <Check size={15} /></Button>}
                {status === "attested" && partyBit > 0 && voyage.outcomeApprovals === 3 && voyage.refundApprovals !== 3 && <Button disabled={!buttonsEnabled || expired} onClick={() => run("settle")}>Settle contract <Landmark size={15} /></Button>}
                {holdsDeposit && partyBit > 0 && <div className="action-row">
                  {status !== "disputed" && !expired && <Button variant="danger" size="sm" disabled={!buttonsEnabled} onClick={() => run("dispute")}>Open dispute</Button>}
                  {!(voyage.refundApprovals & partyBit) && <Button variant="outline" size="sm" disabled={!buttonsEnabled} onClick={() => run("acceptRefund")}>Approve refund</Button>}
                  {(voyage.refundApprovals === 3 || (expired && isCharterer)) && <Button variant="outline" size="sm" disabled={!buttonsEnabled} onClick={() => run("refund")}>Release refund</Button>}
                </div>}
                {holdsDeposit && <p className="muted form-note">Both parties can approve an early refund. At expiry the charterer can reclaim the deposit, including after a dispute.</p>}
              </div>}
            </div>
          </div>
        </section>

        <section className="panel settlement" id="settlement" aria-labelledby="settlement-title">
          <div className="panel-head"><div><h2 id="settlement-title">Settlement</h2><p>{evidenceHash ? "Verified figures recorded by the designated verifier" : record ? "Estimated sharing for the agreement" : "Estimated sharing for this simulated voyage"}</p></div><Scale size={20} /></div>
          {voyage && evidenceHash ? <>
            <div className="settlement-values"><div><span>Shipowner gain before payout</span><strong>{testTokens(voyage.ownerBefore)}</strong></div><div><span>Charterer gain before payout</span><strong>{testTokens(voyage.chartererBefore)}</strong></div><div><span>Contract compensation</span><strong>{testTokens(voyage.compensation)}</strong></div><div><span>Contract fee</span><strong>{testTokens(voyage.fee)}</strong></div></div>
            <p className="evidence-note">Test token units · Evidence SHA-256 <code className="wrap-key">{hex(voyage.evidenceHash)}</code></p>
          </> : record ? <p className="evidence-note">{terms && agreedQuote ? agreedQuote.issue ?? `Expected total payout under the agreed scenario: ${formatBaseUnits(agreedQuote.total, terms.decimals)} test tokens.` : "Import the agreed terms file to view this contract's estimate."}</p>
            : <div className="settlement-values"><div><span>Shipowner net benefit</span><strong>{usd(analysis.ownerNet)}</strong></div><div><span>Charterer net benefit</span><strong>{usd(analysis.chartererNet)}</strong></div><div><span>Performance fee</span><strong>{draftEstimate.quote?.issue ? "—" : usd(analysis.fee)}</strong></div><div><span>Charterer to shipowner</span><strong>{draftEstimate.quote?.issue ? "—" : usd(analysis.compensation)}</strong></div></div>}
          <div className="receipt">{receiptForRecord ? <><span><strong>{receiptForRecord.label}</strong> · {receiptForRecord.status}</span><a href={explorerLink("tx", receiptForRecord.signature)} title={receiptForRecord.signature} target="_blank" rel="noreferrer">{shortKey(receiptForRecord.signature)} <span>View transaction</span><ArrowUpRight size={15} /></a></>
            : terminalAction ? <><span>{terminalReceipt?.error ?? (terminalReceipt ? "The RPC returned no matching final transaction." : "Looking up the final transaction…")}</span>{terminalReceipt && <Button variant="outline" size="sm" onClick={() => { setRecoveredReceipt(undefined); setReceiptRetry((count) => count + 1); }}>Retry lookup</Button>}</>
              : <span>Transaction receipts appear after the wallet submits a signed transaction.</span>}</div>
        </section>
        <footer className="main-footer"><span>TideDeal · Just-in-time arrival and settlement</span><span>Fictional voyage data · Solana test assets</span></footer>
      </main>
    </div>
  </div>;
}

export default function ContractConsole() {
  return <ConnectionProvider endpoint={RPC} config={{ commitment: "confirmed" }}><WalletProvider wallets={walletAdapters}><Operations /></WalletProvider></ConnectionProvider>;
}
