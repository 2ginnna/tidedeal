import type { Metadata } from "next";
import CompletedDemo from "@/components/completed-demo";
import recorded from "../../../../public/demo/local-settlement.json";

export const metadata: Metadata = { title: "TideDeal | Completed Settlement Demo", robots: { index: false } };

export default function OriginalSettlementReceiptPage() {
  return <CompletedDemo recorded={{
    address: recorded.address,
    signature: recorded.signature,
    decimals: recorded.decimals,
    ownerBefore: recorded.ownerBefore,
    chartererBefore: recorded.chartererBefore,
    deposit: recorded.deposit,
    compensation: recorded.compensation,
    fee: recorded.fee,
    refund: recorded.refund,
  }} />;
}
