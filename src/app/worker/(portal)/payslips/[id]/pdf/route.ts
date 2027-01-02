import { z } from "zod";
import { loadMyPayslips } from "@/lib/payslip-data";
import { payslipsPdf } from "@/lib/payslip";
import { loadCompanies } from "@/lib/reference-data";
import { createServiceClient, LOGO_BUCKET } from "@/lib/supabase/service";
import { requireWorker } from "@/lib/worker-session";

/** A worker's own payslip, made here because phones do not all save files that a page makes. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const worker = await requireWorker();
  const id = z.uuid().safeParse((await params).id);
  const [found] = id.success ? await loadMyPayslips(worker.id, id.data) : [];
  if (!found) return new Response("This payslip is not there any more.", { status: 404, headers: { "Cache-Control": "no-store" } });
  const path = (await loadCompanies()).find((c) => c.name === found.slip.company)?.logo;
  const logo = path ? await createServiceClient().storage.from(LOGO_BUCKET).download(path) : null;
  if (logo?.error) console.error("Could not load the logo for a payslip", logo.error);
  const file = await payslipsPdf([{ slip: found.slip, paidOn: found.paidOn, logo: logo?.data ? new Uint8Array(await logo.data.arrayBuffer()) : undefined }]);
  return new Response(file as BodyInit, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="payslip-${found.slip.month}.pdf"`, "Cache-Control": "private, no-store" },
  });
}
