import { unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { planZip, type ZipCertificate, zipList } from "@/lib/certificate-zip";
import { makeZips } from "@/lib/make-zip";

vi.mock("@/lib/table-file", () => ({ excelBlob: async (rows: unknown) => new Blob([JSON.stringify(rows)]) }));
afterEach(() => vi.unstubAllGlobals());

const TODAY = "2026-12-28";
const cert = (worker: string, certificate: string, more: Partial<ZipCertificate> = {}): ZipCertificate => ({
  worker_id: worker, worker_code: worker, worker_name: "Tan Wei Ming", trade: "Rigger", certificate, expires_on: "2027-06-30", no_expiry: false,
  files: [`${worker}/${certificate}.pdf`], status: "Accepted", ...more,
});
const names = (certificates: ZipCertificate[]) => planZip(certificates, TODAY).map((w) => [w.folder, w.files.map((f) => f.name)]);

describe("names in the ZIP", () => {
  it("has a folder ID_NAME for each worker, in the order of their IDs", () => {
    expect(names([cert("W10", "Hot Work"), cert("W2", "Hot Work")])).toEqual([
      ["W2_Tan Wei Ming", ["Hot Work_exp 2027-06-30.pdf"]],
      ["W10_Tan Wei Ming", ["Hot Work_exp 2027-06-30.pdf"]],
    ]);
  });
  it("says what the expiry is, and numbers several files", () => {
    expect(names([
      cert("W1", "A", { expires_on: "2026-12-27" }),
      cert("W1", "B", { expires_on: "2026-12-28" }),
      cert("W1", "C", { expires_on: null, no_expiry: true }),
      cert("W1", "D", { expires_on: null, files: ["x.jpg", "y.pdf"] }),
    ])[0][1]).toEqual(["A_EXPIRED 2026-12-27.pdf", "B_exp 2026-12-28.pdf", "C_no expiry.pdf", "D_expiry not recorded_1.jpg", "D_expiry not recorded_2.pdf"]);
  });
  it("makes names that Windows accepts, and never the same one twice", () => {
    expect(names([
      cert("W/1", "Lifting: A/B", { worker_name: "Ravi s/o Kumar. " }),
      cert("W/1", "Lifting- a-b"),
    ])).toEqual([["W-1_Ravi s-o Kumar", ["Lifting- A-B_exp 2027-06-30.pdf", "Lifting- a-b_exp 2027-06-30 (2).pdf"]]]);
    expect(names([cert("a", "X", { worker_id: "1", worker_code: "W/1" }), cert("b", "X", { worker_id: "2", worker_code: "W:1" })]).map(([folder]) => folder))
      .toEqual(["W-1_Tan Wei Ming", "W-1_Tan Wei Ming (2)"]);
  });
  it("cannot leave its folder", () => {
    const [[folder, [file]]] = names([cert("W1", "../../x", { worker_code: "..", worker_name: ".." })]) as [string, string[]][];
    expect(`${folder}${file}`).not.toMatch(/[\\/]/);
  });
  it("leaves out what waits for a check, and lists what has no file", () => {
    const plan = planZip([cert("W1", "A", { status: "Waiting" }), cert("W2", "B", { files: [] })], TODAY);
    expect(plan.map((w) => w.certificates[0].worker_code)).toEqual(["W2"]);
    expect(zipList(plan, new Set(), TODAY)[1]).toEqual(["W2", "Tan Wei Ming", "Rigger", "B", "30 Jun 2027", "", 0, "", "No file"]);
  });
});

describe("making the ZIP", () => {
  const make = async (certificates: ZipCertificate[], broken: string[] = [], partBytes?: number) => {
    vi.stubGlobal("fetch", async (url: string) => (broken.includes(url) ? new Response(null, { status: 404 }) : new Response(`file ${url}`)));
    const zips: { part: number | null; files: Record<string, string> }[] = [];
    const blobs: Promise<void>[] = [];
    const workers = planZip(certificates, TODAY);
    const result = await makeZips({
      workers, today: TODAY, partBytes, signal: new AbortController().signal, onProgress: () => {},
      links: Object.fromEntries(workers.flatMap((w) => w.files.map((f) => [f.path, f.path]))),
      onZip: (zip, part) => blobs.push(zip.arrayBuffer().then((data) => {
        const files = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(data))).map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]));
        zips.push({ part, files });
      })),
    });
    await Promise.all(blobs);
    return { ...result, zips: zips.sort((a, b) => (a.part ?? 0) - (b.part ?? 0)) };
  };

  it("puts the right file under each name, with names in any script", async () => {
    const { zips, missing } = await make([cert("W1", "Hot Work", { worker_name: "陈伟明" })]);
    expect(missing).toBe(0);
    expect(zips).toHaveLength(1);
    expect(zips[0].part).toBeNull();
    expect(Object.keys(zips[0].files).sort()).toEqual(["Certificate list.xlsx", "W1_陈伟明/Hot Work_exp 2027-06-30.pdf"]);
    expect(zips[0].files["W1_陈伟明/Hot Work_exp 2027-06-30.pdf"]).toBe("file W1/Hot Work.pdf");
  });
  it("goes on without a file that cannot be fetched, and says so in the list", async () => {
    const { zips, missing } = await make([cert("W1", "A"), cert("W1", "B")], ["W1/A.pdf"]);
    expect(missing).toBe(1);
    expect(Object.keys(zips[0].files)).toEqual(["W1_Tan Wei Ming/B_exp 2027-06-30.pdf", "Certificate list.xlsx"]);
    expect(zips[0].files["Certificate list.xlsx"]).toContain("1 could not be downloaded");
  }, 10_000);
  it("splits a large download between workers, each part with its own list", async () => {
    const { zips } = await make([cert("W1", "A"), cert("W1", "B"), cert("W2", "A")], [], 10);
    expect(zips.map((z) => [z.part, Object.keys(z.files).length])).toEqual([[1, 3], [2, 2]]);
    expect(zips[1].files["Certificate list.xlsx"]).toContain("W2");
    expect(zips[1].files["Certificate list.xlsx"]).not.toContain("W1");
  });
});
