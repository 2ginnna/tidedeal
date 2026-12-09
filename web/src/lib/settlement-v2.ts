import { BN, Program, type Idl } from "@anchor-lang/core";
import { ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync,
  getMint, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram, type Connection, type TransactionInstruction } from "@solana/web3.js";
import idl from "@/idl/tidedeal_v2.json";
import { demoEconomics, hashDocument, hex, type Economics } from "@/lib/deal-review";
import { CLUSTER, DEVNET_HASH, isLocalEndpoint } from "@/lib/solana";

const configuredProgram = process.env.NEXT_PUBLIC_TIDEDEAL_V2_DEVNET_PROGRAM;
export const V2_TEST_MINT = process.env.NEXT_PUBLIC_TIDEDEAL_V2_TEST_MINT ?? "";
export const V2_ENABLED = CLUSTER === "localnet" || Boolean(configuredProgram && V2_TEST_MINT);
export const V2_PARTIAL_ENABLED = CLUSTER === "localnet" || process.env.NEXT_PUBLIC_TIDEDEAL_V2_PARTIAL === "1";
export const V2_PROGRAM = new PublicKey(CLUSTER === "devnet" && configuredProgram ? configuredProgram : idl.address);
const LOCAL_HASH = "ArFC4mz3qsuzPn1Q3onaZREKJGJyZ1uaGvpGJSCtFjcU";
const programFor = (connection: Connection) => new Program({ ...idl, address: V2_PROGRAM.toBase58() } as Idl, { connection });

export const V2_ROLES = ["owner", "charterer", "verifier", "feeRecipient", "backupVerifier", "arbitrator", "backupArbitrator"] as const;
export type Role = typeof V2_ROLES[number];
type Keys = Record<Role, PublicKey>;
export type RoleInputs = Record<Exclude<Role, "owner">, string>;
export type LocalV2 = { roles: Record<Role, Keypair>; mint: string };
export type V2Status = "draft" | "signed" | "funded" | "review" | "disputed" | "resolution" | "payable" | "refundable" | "settled" | "refunded";

export type TermsV2 = Economics & Keys & {
  mint: PublicKey; reportDeadline: number; reviewSeconds: number; resolutionDeadline: number; primarySeconds: number;
};

export type VoyageV2 = Record<Role | "mint" | "reviewer" | "decisionBy", PublicKey> & {
  status: Record<V2Status, object>; termsHash: number[]; reportHash: number[]; disputeHash: number[];
  disputeReportHash: number[]; decisionHash: number[];
  reportVersion: number; disputeVersion: number; termsApprovals: number; outcomeApprovals: number; refundApprovals: number;
  reviewSeconds: number; primarySeconds: number; ownerShareBps: number; feeBps: number;
  reportDeadline: BN; reviewDeadline: BN; resolutionDeadline: BN; fallbackAt: BN;
  depositCap: BN; feeCap: BN; ownerMin: BN; chartererMin: BN;
  reportOwnerBefore: BN; reportChartererBefore: BN; ownerBefore: BN; chartererBefore: BN;
  compensation: BN; fee: BN;
};
type PartialSettlement = { paid: bigint; proposalId: bigint; proposed: bigint; proposer: number };
export type V2Record = { address: PublicKey; voyage: VoyageV2; decimals: number; partial: PartialSettlement };
export type DocumentKind = "report" | "dispute" | "decision";
export type V2Action = "acceptTerms" | "fund" | "submitReport" | "acceptOutcome" | "dispute" | "escalate" |
  "resolve" | "acceptRefund" | "settle" | "refund" | "proposePartial" | "acceptPartial" | "withdrawPartial";

export function statusV2(voyage: VoyageV2) {
  return Object.keys(voyage.status)[0] as V2Status;
}

export async function checkV2Network(connection: Connection) {
  if (!V2_ENABLED) throw new Error("Set up the v2 program on a test network first.");
  const genesis = await connection.getGenesisHash();
  const allowed = CLUSTER === "localnet"
    ? isLocalEndpoint(connection.rpcEndpoint) && genesis === LOCAL_HASH
    : genesis === DEVNET_HASH;
  if (!allowed || !(await connection.getAccountInfo(V2_PROGRAM, "confirmed"))?.executable) {
    throw new Error("The v2 program is unavailable on this test network.");
  }
}

export async function prepareLocalV2(connection: Connection): Promise<LocalV2> {
  await checkV2Network(connection);
  if (CLUSTER !== "localnet") throw new Error("Demo wallets require the local runtime.");
  const roles = Object.fromEntries(V2_ROLES.map((role) => [role, Keypair.generate()])) as Record<Role, Keypair>;
  const response = await fetch(connection.rpcEndpoint, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tidedeal_prepareDemo",
      params: [V2_ROLES.map((role) => roles[role].publicKey.toBase58())] }) });
  const rpc = await response.json();
  if (!response.ok || typeof rpc.result !== "string") throw new Error(rpc.error?.message ?? "The local runtime could not prepare v2 wallets.");
  return { roles, mint: new PublicKey(rpc.result).toBase58() };
}

export async function fetchV2(connection: Connection, address: PublicKey): Promise<V2Record> {
  const account = await connection.getAccountInfo(address, "confirmed");
  if (!account?.owner.equals(V2_PROGRAM)) throw new Error("This address is not a v2 agreement on the selected test network.");
  const coder = programFor(connection).coder.accounts;
  const voyage = coder.decode<VoyageV2>("voyage", account.data);
  const ledger = account.data.subarray(coder.size("voyage"));
  // The program appends this Borsh ledger only when a partial payment is first proposed.
  if (ledger.length !== 0 && ledger.length !== 25) throw new Error("The partial payment ledger has an invalid format.");
  const partial = ledger.length === 0 ? { paid: 0n, proposalId: 0n, proposed: 0n, proposer: 0 } : {
    paid: ledger.readBigUInt64LE(0), proposalId: ledger.readBigUInt64LE(8),
    proposed: ledger.readBigUInt64LE(16), proposer: ledger[24],
  };
  const { decimals } = await getMint(connection, voyage.mint, "confirmed", TOKEN_PROGRAM_ID);
  return { address, voyage, decimals, partial };
}

export function termsForV2(voyage: VoyageV2): TermsV2 {
  return { ...voyage, reportDeadline: voyage.reportDeadline.toNumber(), resolutionDeadline: voyage.resolutionDeadline.toNumber(),
    depositCap: BigInt(voyage.depositCap.toString()), feeCap: BigInt(voyage.feeCap.toString()),
    ownerMin: BigInt(voyage.ownerMin.toString()), chartererMin: BigInt(voyage.chartererMin.toString()) };
}

export function termsDocumentV2(address: PublicKey, terms: TermsV2) {
  return JSON.stringify({
    version: 2, policy: "TideDeal test settlement v2", program: V2_PROGRAM.toBase58(), contract: address.toBase58(),
    roles: Object.fromEntries(V2_ROLES.map((name) => [name, terms[name].toBase58()])), mint: terms.mint.toBase58(),
    reportDeadline: terms.reportDeadline, reviewSeconds: terms.reviewSeconds, resolutionDeadline: terms.resolutionDeadline,
    primarySeconds: terms.primarySeconds, depositCap: terms.depositCap.toString(), feeCap: terms.feeCap.toString(),
    ownerMin: terms.ownerMin.toString(), chartererMin: terms.chartererMin.toString(),
    ownerShareBps: terms.ownerShareBps, feeBps: terms.feeBps,
  }, null, 2);
}

export async function createV2(connection: Connection, owner: PublicKey, roles: RoleInputs, mintText: string, deposit: string,
  schedule: Pick<TermsV2, "reportDeadline" | "reviewSeconds" | "resolutionDeadline" | "primarySeconds">) {
  const keys = { owner, ...Object.fromEntries(Object.entries(roles).map(([key, value]) => [key, new PublicKey(value.trim())])) } as Keys;
  const addresses = V2_ROLES.map((role) => keys[role]);
  if (new Set(addresses.map(String)).size !== addresses.length ||
    addresses.some((key) => key.equals(PublicKey.default) || !PublicKey.isOnCurve(key.toBytes()))) {
    throw new Error("Use seven distinct wallets that can sign test transactions.");
  }
  const mint = new PublicKey(mintText.trim());
  if (CLUSTER === "devnet" && (!V2_TEST_MINT || !mint.equals(new PublicKey(V2_TEST_MINT)))) throw new Error("Use the configured v2 test token mint.");
  const { decimals } = await getMint(connection, mint, "confirmed", TOKEN_PROGRAM_ID);
  const terms = { ...keys, ...demoEconomics(deposit, decimals), ...schedule, mint };
  const voyageId = crypto.getRandomValues(new Uint8Array(16));
  const [address] = PublicKey.findProgramAddressSync([new TextEncoder().encode("voyage"), owner.toBytes(), voyageId], V2_PROGRAM);
  const document = termsDocumentV2(address, terms);
  const instruction = await programFor(connection).methods.createVoyage({
    ...terms, voyageId: Array.from(voyageId), termsHash: await hashDocument(document),
    reportDeadline: new BN(terms.reportDeadline), resolutionDeadline: new BN(terms.resolutionDeadline),
    depositCap: new BN(terms.depositCap.toString()), feeCap: new BN(terms.feeCap.toString()),
    ownerMin: new BN(terms.ownerMin.toString()), chartererMin: new BN(terms.chartererMin.toString()),
  }).accountsStrict({ owner, mint, voyage: address, systemProgram: SystemProgram.programId }).instruction();
  return { address, instruction };
}

export function evidenceDocument(record: V2Record, kind: DocumentKind, data: Record<string, string | number>) {
  return JSON.stringify({ kind, contract: record.address.toBase58(), terms: hex(record.voyage.termsHash), ...data }, null, 2);
}

export async function checkReportV2(record: V2Record, document: string) {
  const { voyage, address } = record;
  if (!document || hex(await hashDocument(document)) !== hex(voyage.reportHash)) {
    throw new Error("Import the report for the current version before approving.");
  }
  const report = JSON.parse(document);
  if (!report || typeof report !== "object" || report.kind !== "report" || report.contract !== address.toBase58() || report.terms !== hex(voyage.termsHash)
    || report.version !== voyage.reportVersion || report.ownerBefore !== voyage.reportOwnerBefore.toString()
    || report.chartererBefore !== voyage.reportChartererBefore.toString() || typeof report.summary !== "string" || !report.summary.trim()) {
    throw new Error("The report details differ from the on-chain record.");
  }
}

export async function instructionsV2(connection: Connection, record: V2Record, signer: PublicKey,
  action: V2Action, input: { document?: string; ownerBefore?: bigint; chartererBefore?: bigint; pay?: boolean; amount?: bigint } = {}): Promise<TransactionInstruction[]> {
  const { address: voyage, voyage: data, partial } = record;
  const methods = programFor(connection).methods;
  const party = { party: signer, voyage };
  const actor = { actor: signer, voyage };
  const { charterer, mint, reportVersion, reportHash } = data;
  const [vault] = PublicKey.findProgramAddressSync([new TextEncoder().encode("vault"), voyage.toBytes()], V2_PROGRAM);
  const ata = (wallet: PublicKey) => getAssociatedTokenAddressSync(mint, wallet);
  const refundDestination = ata(charterer);
  const escrow = { voyage, charterer, mint, vault, refundDestination, tokenProgram: TOKEN_PROGRAM_ID };
  const createAta = (wallet: PublicKey) => createAssociatedTokenAccountIdempotentInstruction(
    signer, ata(wallet), wallet, mint, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);
  const digest = () => {
    if (!input.document) throw new Error("A document is required for this action.");
    return hashDocument(input.document);
  };
  const gains = () => {
    if (input.ownerBefore === undefined || input.chartererBefore === undefined) throw new Error("Enter both parties’ gains.");
    return { ownerBefore: new BN(input.ownerBefore.toString()), chartererBefore: new BN(input.chartererBefore.toString()) };
  };

  switch (action) {
    case "acceptTerms": {
      const document = termsDocumentV2(voyage, termsForV2(data));
      if (hex(await hashDocument(document)) !== hex(data.termsHash)) throw new Error("The agreement does not match the approved terms format.");
      return [await methods.acceptTerms(data.termsHash).accountsStrict(party).instruction()];
    }
    case "fund": return [await methods.fund().accountsStrict({ charterer, voyage, mint, vault, source: refundDestination,
      tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId }).instruction()];
    case "submitReport": return [await methods.submitReport({
      version: reportVersion + 1, digest: await digest(), ...gains(),
    }).accountsStrict(actor).instruction()];
    case "acceptOutcome":
      await checkReportV2(record, input.document ?? "");
      return [await methods.acceptOutcome(reportVersion, reportHash).accountsStrict(party).instruction()];
    case "proposePartial":
      if (input.amount === undefined) throw new Error("Enter the partial payment amount.");
      return [await methods.proposePartial(reportVersion, reportHash, new BN(partial.proposalId.toString()), new BN(input.amount.toString()))
        .accountsStrict({ ...party, systemProgram: SystemProgram.programId }).instruction()];
    case "acceptPartial":
      return [createAta(data.owner), await methods.acceptPartial(reportVersion, reportHash, new BN(partial.proposalId.toString()),
        new BN(partial.proposed.toString())).accountsStrict({ party: signer, escrow, ownerDestination: ata(data.owner) }).instruction()];
    case "withdrawPartial":
      return [await methods.withdrawPartial(new BN(partial.proposalId.toString())).accountsStrict(party).instruction()];
    case "dispute": return [await methods.dispute(reportVersion, reportHash, await digest()).accountsStrict(party).instruction()];
    case "escalate": return [await methods.escalate().accountsStrict(actor).instruction()];
    case "resolve": return [await methods.resolve({ version: reportVersion, reportHash, digest: await digest(),
      outcome: input.pay ? { pay: gains() } : { refund: {} } }).accountsStrict(actor).instruction()];
    case "acceptRefund": return [await methods.acceptRefund(reportVersion, reportHash).accountsStrict(party).instruction()];
    case "settle": return [createAta(charterer), createAta(data.owner), createAta(data.feeRecipient),
      await methods.settle().accountsStrict({ escrow, ownerDestination: ata(data.owner), feeDestination: ata(data.feeRecipient) }).instruction()];
    case "refund": return [createAta(charterer), await methods.refund().accountsStrict(escrow).instruction()];
  }
}
