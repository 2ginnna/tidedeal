import { AnchorError, BN, BorshInstructionCoder, type Idl, Program, utils } from "@anchor-lang/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync, getMint, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, type ParsedInstruction, type PartiallyDecodedInstruction,
  type TransactionInstruction } from "@solana/web3.js";
import idl from "@/idl/tidedeal.json";
import devnetDemo from "@/lib/devnet-demo.json";
import { buildReport, DEMO_TERMS, demoEconomics, formatBaseUnits, hashDocument, hex, parseUnits, quoteSettlement,
  REFUND_TERMS, type ContractTerms, type OutcomeAmounts, type Scenario } from "@/lib/deal-review";

export const CLUSTER = process.env.NEXT_PUBLIC_TIDEDEAL_CLUSTER === "localnet" ? "localnet" : "devnet";
export const DEVNET_RPC = "https://api.devnet.solana.com";
export const DEVNET_PROGRAM = process.env.NEXT_PUBLIC_TIDEDEAL_DEVNET_PROGRAM || devnetDemo.program;
export const PROGRAM = new PublicKey(CLUSTER === "devnet" ? DEVNET_PROGRAM : idl.address);
export const RPC = process.env.NEXT_PUBLIC_TIDEDEAL_RPC || (CLUSTER === "localnet" ? "http://127.0.0.1:8899" : DEVNET_RPC);
export const TEST_MINT = process.env.NEXT_PUBLIC_TIDEDEAL_TEST_MINT ?? "";
export const FEE_RECIPIENT = process.env.NEXT_PUBLIC_TIDEDEAL_FEE_RECIPIENT ?? "";
export const isLocalEndpoint = (url: string) => /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(url);
export const makeProgram = (connection: Connection, program = PROGRAM) =>
  new Program({ ...idl, address: program.toBase58() } as Idl, { connection });

export const DEVNET_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const MAINNET_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const TESTNET_HASH = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const DEMO_HASH = "ArFC4mz3qsuzPn1Q3onaZREKJGJyZ1uaGvpGJSCtFjcU";

export async function prepareLocalWallets(connection: Connection) {
  if (CLUSTER !== "localnet" || !isLocalEndpoint(connection.rpcEndpoint) || await connection.getGenesisHash() !== DEMO_HASH) {
    throw new Error("Local demo wallets require TideDeal's loopback LiteSVM runtime.");
  }
  const roles = { Shipowner: Keypair.generate(), Charterer: Keypair.generate(), Verifier: Keypair.generate() };
  const feeRecipient = Keypair.generate().publicKey.toBase58();
  const addresses = [...Object.values(roles).map((key) => key.publicKey.toBase58()), feeRecipient];
  const response = await fetch(connection.rpcEndpoint, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tidedeal_prepareDemo", params: [addresses] }) });
  if (!response.ok) throw new Error("The local runtime could not prepare the demo wallets.");
  const rpc = await response.json();
  if (!rpc.result) throw new Error(rpc.error?.message ?? "The local runtime did not return a test mint.");
  const mint = new PublicKey(rpc.result).toBase58();
  return { roles, mint, feeRecipient };
}

export async function checkNetwork(connection: Connection) {
  const hash = await connection.getGenesisHash();
  const allowed = CLUSTER === "devnet" ? hash === DEVNET_HASH
    : isLocalEndpoint(connection.rpcEndpoint) && ![DEVNET_HASH, MAINNET_HASH, TESTNET_HASH].includes(hash);
  if (!allowed) throw new Error("The RPC does not match the selected test network. Signing is disabled.");
  const account = await connection.getAccountInfo(PROGRAM, "confirmed");
  if (!account?.executable) throw new Error(`TideDeal's program is unavailable on ${CLUSTER === "localnet" ? "the local network" : "Devnet"}.`);
  return hash === DEMO_HASH;
}

export function explorer(kind: "tx" | "address", value: string, localDemo = false) {
  if (localDemo && CLUSTER === "localnet" && isLocalEndpoint(RPC)) return new URL(`/${kind}/${value}`, RPC).toString();
  const cluster = CLUSTER === "devnet" ? "cluster=devnet" : `cluster=custom&customUrl=${encodeURIComponent(RPC)}`;
  return `https://explorer.solana.com/${kind}/${value}?${cluster}`;
}

export const shortKey = (key: string) => `${key.slice(0, 4)}…${key.slice(-4)}`;
export const vaultAddress = (voyage: PublicKey, program = PROGRAM) =>
  PublicKey.findProgramAddressSync([new TextEncoder().encode("vault"), voyage.toBytes()], program)[0];

type Status = "draft" | "signed" | "funded" | "attested" | "settled" | "disputed" | "cancelled";

export type Voyage = {
  owner: PublicKey; charterer: PublicKey; verifier: PublicKey; feeRecipient: PublicKey; mint: PublicKey;
  status: Record<Status, object>; termsHash: number[]; evidenceHash: number[]; deadline: BN;
  depositCap: BN; feeCap: BN; ownerMin: BN; chartererMin: BN; ownerShareBps: number; feeBps: number;
  termsApprovals: number; refundApprovals: number; outcomeApprovals: number; ownerBefore: BN;
  chartererBefore: BN; compensation: BN; fee: BN;
};

export function statusOf(voyage: Voyage): Status {
  return Object.keys(voyage.status)[0] as Status;
}

export async function fetchVoyage(connection: Connection, address: PublicKey, program = PROGRAM) {
  const info = await connection.getAccountInfo(address, "confirmed");
  if (!info || !info.owner.equals(program)) throw new Error("No TideDeal contract was found at this address on this network.");
  const voyage = makeProgram(connection, program).coder.accounts.decode<Voyage>("voyage", info.data);
  const mint = await getMint(connection, voyage.mint, "confirmed", TOKEN_PROGRAM_ID);
  return { voyage, decimals: mint.decimals };
}

export function contractTerms(address: PublicKey, voyage: Voyage, decimals: number): ContractTerms {
  return { address: address.toBase58(), owner: voyage.owner.toBase58(), charterer: voyage.charterer.toBase58(),
    verifier: voyage.verifier.toBase58(), feeRecipient: voyage.feeRecipient.toBase58(), mint: voyage.mint.toBase58(), decimals,
    deadline: voyage.deadline.toString(), termsHash: hex(voyage.termsHash), ownerShareBps: voyage.ownerShareBps, feeBps: voyage.feeBps,
    depositCap: BigInt(voyage.depositCap.toString()), feeCap: BigInt(voyage.feeCap.toString()),
    ownerMin: BigInt(voyage.ownerMin.toString()), chartererMin: BigInt(voyage.chartererMin.toString()) };
}

export function outcomeAmounts(voyage: Voyage): OutcomeAmounts {
  return { ownerBefore: BigInt(voyage.ownerBefore.toString()), chartererBefore: BigInt(voyage.chartererBefore.toString()),
    compensation: BigInt(voyage.compensation.toString()), fee: BigInt(voyage.fee.toString()) };
}

export const formatUnits = (value: BN, decimals: number) => formatBaseUnits(BigInt(value.toString()), decimals);

export type Draft = { charterer: string; verifier: string; mint: string; feeRecipient: string; deposit: string; deadline: string };

export async function prepareDraft(connection: Connection, owner: PublicKey, draft: Draft, scenario: Scenario) {
  const charterer = new PublicKey(draft.charterer.trim());
  const verifier = new PublicKey(draft.verifier.trim());
  const mint = new PublicKey(draft.mint.trim());
  const feeRecipient = new PublicKey(draft.feeRecipient.trim());
  const roles = [owner, charterer, verifier, feeRecipient];
  if (new Set(roles.map(String)).size !== roles.length || roles.some((key) => key.equals(PublicKey.default) || !PublicKey.isOnCurve(key.toBytes()))) {
    throw new Error("Use four distinct wallet addresses for the shipowner, charterer, verifier, and fee recipient.");
  }
  if (TEST_MINT && !mint.equals(new PublicKey(TEST_MINT))) throw new Error("Use the configured test token mint.");
  const { decimals } = await getMint(connection, mint, "confirmed", TOKEN_PROGRAM_ID);
  const deadline = Math.floor(new Date(draft.deadline).getTime() / 1000);
  if (!Number.isFinite(deadline) || deadline <= Date.now() / 1000) throw new Error("Choose a future settlement deadline.");
  const economics = demoEconomics(draft.deposit, decimals);
  if (economics.depositCap < economics.feeCap) throw new Error("The escrow cap must cover the 1,000-test-token fee cap.");
  const quote = quoteSettlement(parseUnits(String(scenario.ownerBefore), decimals, true),
    parseUnits(String(scenario.chartererBefore), decimals, true), economics);
  if (quote.issue) throw new Error(quote.issue);
  if (quote.shortfall > 0n) throw new Error(`Increase the escrow cap to at least ${formatBaseUnits(quote.total, decimals)} test tokens.`);
  const voyageId = crypto.getRandomValues(new Uint8Array(16));
  const address = PublicKey.findProgramAddressSync([new TextEncoder().encode("voyage"), owner.toBytes(), voyageId], PROGRAM)[0];
  const document = JSON.stringify({ version: 1, simulation: "Fictional voyage", contract: address.toBase58(), scenario,
    owner: owner.toBase58(), charterer: charterer.toBase58(), verifier: verifier.toBase58(), feeRecipient: feeRecipient.toBase58(),
    mint: mint.toBase58(), deadline: new Date(deadline * 1000).toISOString(), depositCap: draft.deposit,
    ownerShareBps: DEMO_TERMS.ownerShareBps, feeBps: DEMO_TERMS.feeBps, feeCap: DEMO_TERMS.feeCap,
    ownerMin: DEMO_TERMS.minimum, chartererMin: DEMO_TERMS.minimum, refunds: REFUND_TERMS,
  }, null, 2);
  const termsHash = await hashDocument(document);
  const instruction = await makeProgram(connection).methods.createVoyage({ voyageId: Array.from(voyageId), termsHash, charterer, verifier,
    feeRecipient, deadline: new BN(deadline), depositCap: new BN(economics.depositCap.toString()), feeCap: new BN(economics.feeCap.toString()),
    ownerMin: new BN(economics.ownerMin.toString()), chartererMin: new BN(economics.chartererMin.toString()),
    ownerShareBps: economics.ownerShareBps, feeBps: economics.feeBps,
  }).accountsStrict({ owner, mint, voyage: address, systemProgram: SystemProgram.programId }).instruction();
  return { address, document, instruction };
}

export type Action = "acceptTerms" | "fund" | "attest" | "acceptOutcome" | "settle" | "dispute" | "acceptRefund" | "refund";
export type Outcome = { ownerBefore: string; chartererBefore: string; evidence: string };

export async function prepareAttestation(connection: Connection, verifier: PublicKey, terms: ContractTerms, scenario: Scenario, outcome: Outcome) {
  if (!outcome.evidence.trim()) throw new Error("Enter the verification report summary before attesting.");
  const ownerBefore = parseUnits(outcome.ownerBefore, terms.decimals, true);
  const chartererBefore = parseUnits(outcome.chartererBefore, terms.decimals, true);
  const quote = quoteSettlement(ownerBefore, chartererBefore, terms);
  if (quote.issue) throw new Error(quote.issue);
  if (quote.shortfall > 0n) throw new Error("The verified payout and fee exceed the escrow cap.");
  const document = buildReport(terms, scenario, { ownerBefore, chartererBefore, compensation: quote.compensation, fee: quote.fee }, outcome.evidence);
  const instruction = await makeProgram(connection).methods.attest({ evidenceHash: await hashDocument(document),
    ownerBefore: new BN(ownerBefore.toString()), chartererBefore: new BN(chartererBefore.toString()),
  }).accountsStrict({ verifier, voyage: new PublicKey(terms.address) }).instruction();
  return { document, instruction };
}

export async function actionInstructions(connection: Connection, party: PublicKey, address: PublicKey,
  voyage: Voyage, action: Exclude<Action, "attest">): Promise<TransactionInstruction[]> {
  const method = makeProgram(connection).methods;
  const partyAccounts = { party, voyage: address };
  const vault = vaultAddress(address);
  const { mint, charterer } = voyage;
  const tokenProgram = TOKEN_PROGRAM_ID;
  const ata = (owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner);
  const createAta = (owner: PublicKey, destination: PublicKey) => createAssociatedTokenAccountIdempotentInstruction(
    party, destination, owner, mint, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
  const refundDestination = ata(charterer);
  const escrow = { ...partyAccounts, charterer, mint, vault, refundDestination, tokenProgram };

  switch (action) {
    case "acceptTerms": return [await method.acceptTerms(voyage.termsHash).accountsStrict(partyAccounts).instruction()];
    case "acceptOutcome": return [await method.acceptOutcome(voyage.evidenceHash).accountsStrict(partyAccounts).instruction()];
    case "acceptRefund": return [await method.acceptRefund().accountsStrict(partyAccounts).instruction()];
    case "dispute": return [await method.dispute().accountsStrict(partyAccounts).instruction()];
    case "fund": return [await method.fund().accountsStrict({ charterer, voyage: address, mint, vault,
      source: refundDestination, tokenProgram, systemProgram: SystemProgram.programId }).instruction()];
    case "refund": return [createAta(charterer, refundDestination), await method.refund().accountsStrict(escrow).instruction()];
    case "settle": {
      const ownerDestination = ata(voyage.owner);
      const feeDestination = ata(voyage.feeRecipient);
      return [createAta(charterer, refundDestination), createAta(voyage.owner, ownerDestination), createAta(voyage.feeRecipient, feeDestination),
        await method.settle().accountsStrict({ escrow, ownerDestination, feeDestination }).instruction()];
    }
  }
}

const instructionCoder = new BorshInstructionCoder(idl as Idl);
const receiptOptions = { commitment: "confirmed", maxSupportedTransactionVersion: 0 } as const;

function isFinalAction(instruction: ParsedInstruction | PartiallyDecodedInstruction | undefined, address: PublicKey,
  action: "settle" | "refund", program: PublicKey) {
  // Both final instructions place the voyage after the acting party in the IDL.
  return instruction && "data" in instruction && instruction.programId.equals(program)
    && instruction.accounts[1]?.equals(address) && instructionCoder.decode(instruction.data, "base58")?.name === action;
}

export async function findFinalSignature(connection: Connection, address: PublicKey, action: "settle" | "refund", signal: AbortSignal) {
  const limit = 20;
  let before: string | undefined;
  while (!signal.aborted) {
    const signatures = await connection.getSignaturesForAddress(address, { before, limit }, "confirmed");
    for (const { signature, err } of signatures) {
      if (signal.aborted) return;
      if (err) continue;
      const transaction = await connection.getParsedTransaction(signature, receiptOptions);
      if (!transaction?.meta || transaction.meta.err) continue;
      const instructions = [...transaction.transaction.message.instructions, ...(transaction.meta.innerInstructions ?? []).flatMap((group) => group.instructions)];
      if (instructions.some((instruction) => isFinalAction(instruction, address, action, PROGRAM))) return signature;
    }
    if (signatures.length < limit) return;
    const next = signatures.at(-1)?.signature;
    if (!next || next === before) return;
    before = next;
  }
}

function splTransfer(instruction: ParsedInstruction | PartiallyDecodedInstruction) {
  if (!instruction.programId.equals(TOKEN_PROGRAM_ID)) return;
  if ("parsed" in instruction) {
    const { type, info } = instruction.parsed;
    if (type !== "transferChecked") return;
    return { source: info.source, mint: info.mint, destination: info.destination, amount: BigInt(info.tokenAmount.amount) };
  }
  // LiteSVM returns raw SPL instructions when serving the parsed transaction endpoint.
  const data = utils.bytes.bs58.decode(instruction.data);
  if (data.length !== 10 || data[0] !== 12) return;
  const [source, mint, destination] = instruction.accounts;
  if (!source || !mint || !destination) return;
  return { source: source.toBase58(), mint: mint.toBase58(), destination: destination.toBase58(),
    amount: new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(1, true) };
}

export async function readSettlementTransfers(connection: Connection, signature: string, address: PublicKey, voyage: Voyage, program = PROGRAM) {
  if (statusOf(voyage) !== "settled") return;
  const transaction = await connection.getParsedTransaction(signature, receiptOptions);
  if (!transaction?.meta || transaction.meta.err) return;
  const topLevel = transaction.transaction.message.instructions;
  const groups = transaction.meta.innerInstructions ?? [];
  const scope = groups.find((group) =>
    isFinalAction(topLevel[group.index], address, "settle", program)
      || group.instructions.some((instruction) => isFinalAction(instruction, address, "settle", program)));
  if (!scope) return;
  const { owner, charterer, feeRecipient, mint } = voyage;
  const vault = vaultAddress(address, program).toBase58();
  const mintAddress = mint.toBase58();
  const ata = (wallet: PublicKey) => getAssociatedTokenAddressSync(mint, wallet).toBase58();
  const payouts = new Map([[ata(owner), 0n], [ata(feeRecipient), 0n], [ata(charterer), 0n]]);
  for (const instruction of scope.instructions) {
    const transfer = splTransfer(instruction);
    if (!transfer || transfer.source !== vault || transfer.mint !== mintAddress) continue;
    const amount = payouts.get(transfer.destination);
    if (amount !== undefined) payouts.set(transfer.destination, amount + transfer.amount);
  }
  const compensation = payouts.get(ata(owner)) ?? 0n;
  const fee = payouts.get(ata(feeRecipient)) ?? 0n;
  const refund = payouts.get(ata(charterer)) ?? 0n;
  if (compensation !== BigInt(voyage.compensation.toString()) || fee !== BigInt(voyage.fee.toString())
    || compensation + fee + refund < BigInt(voyage.depositCap.toString())) return;
  return { compensation, fee, refund };
}

export async function waitForConfirmation(connection: Connection, signature: string, lastValidBlockHeight: number) {
  const limit = Date.now() + 65_000;
  while (Date.now() < limit) {
    const { value: [confirmation] } = await connection.getSignatureStatuses([signature], { searchTransactionHistory: true });
    if (confirmation?.err) return "failed";
    if (confirmation?.confirmationStatus === "confirmed" || confirmation?.confirmationStatus === "finalized") return "confirmed";
    if (await connection.getBlockHeight("confirmed") > lastValidBlockHeight) break;
    await new Promise((resolve) => setTimeout(resolve, 1_200));
  }
  return "pending";
}

export function readableError(error: unknown) {
  if (error && typeof error === "object" && "logs" in error && Array.isArray(error.logs)) {
    const anchor = AnchorError.parse(error.logs);
    if (anchor) return anchor.error.errorMessage;
  }
  return error instanceof Error ? error.message : "The request failed. Try again after checking the wallet and network.";
}
