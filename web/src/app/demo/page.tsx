import type { Metadata } from "next";
import ProtectedSettlement from "@/components/protected-settlement";

export const metadata: Metadata = { title: "TideDeal | Settlement Demo" };

export default function DemoPage() {
  return <ProtectedSettlement />;
}
