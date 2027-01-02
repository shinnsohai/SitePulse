import type { Metadata } from "next";
import { MyPayslips } from "@/components/worker/my-payslips";
import { loadMyPayslips } from "@/lib/payslip-data";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "My payslips" };

export default async function WorkerPayslipsPage() {
  const worker = await requireWorker();
  return <MyPayslips payslips={await loadMyPayslips(worker.id)} />;
}
