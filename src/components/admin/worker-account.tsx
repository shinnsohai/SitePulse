"use client";

import { type ReactNode, useEffect, useState } from "react";
import { deleteWorker, getWorkerRecords, resetPin, type WorkerRecords } from "@/app/admin/actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { formatDateTime } from "@/lib/dates";
import { finLooksWrong } from "@/lib/fin";

type Person = { id: string; worker_code: string; full_name: string };
type SignIn = { failed_attempts: number; locked_until: string | null; must_change_pin: boolean };

/** Submits "fin" and "worker_code". The Worker ID follows the FIN for as long as the two are the same. */
export function IdFields({ fin: finNow, code: codeNow }: { fin: string; code: string }) {
  const [fin, setFin] = useState(finNow);
  const [code, setCode] = useState(codeNow);
  return (
    <>
      <div className="space-y-1.5">
        <Field
          label="FIN" name="fin" required maxLength={9} placeholder="G1234567X" value={fin}
          onChange={(e) => {
            if (code === fin) setCode(e.target.value);
            setFin(e.target.value);
          }}
        />
        {finLooksWrong(fin) && <p role="status" className="text-sm font-medium text-destructive">The last letter does not fit the numbers. Check the FIN on the pass.</p>}
      </div>
      <Field
        label="Worker ID" name="worker_code" required maxLength={40} value={code} onChange={(e) => setCode(e.target.value)}
        hint={codeNow && code.trim().toUpperCase() !== codeNow ? "The worker must sign in with this new ID from now on." : "The worker signs in with it. Usually the FIN."}
      />
    </>
  );
}

function signInNote(w: SignIn): string {
  if (w.locked_until && new Date(w.locked_until) > new Date()) {
    return `Locked until ${formatDateTime(w.locked_until)} after 5 wrong PINs. A new PIN unlocks them now.`;
  }
  if (w.failed_attempts > 0) {
    return `${w.failed_attempts} wrong ${w.failed_attempts === 1 ? "PIN" : "PINs"} typed since they last signed in. The Worker ID was right.`;
  }
  if (w.must_change_pin) {
    return "They have not chosen their own PIN yet, and no wrong PIN is counted now. If they cannot sign in, they may be typing another Worker ID: compare the ID above with their pass.";
  }
  return "They use a PIN of their own, and no wrong PIN is counted now.";
}

export function ResetPinDialog({ worker: w, onClose }: { worker: Person & SignIn; onClose: () => void }) {
  const { pending, run } = useAction();
  return (
    <FormDialog
      title="Reset PIN"
      description={`Give ${w.full_name} the Worker ID and the new PIN. At the next sign-in they must choose a different PIN of their own.`}
      submitLabel="Save new PIN"
      pending={pending}
      onClose={onClose}
      onSubmit={(v) => run(() => resetPin(w.id, v.pin), `New PIN saved for ${w.worker_code}`, onClose)}
    >
      <p>
        Worker ID to sign in with
        <span className="block font-mono text-2xl font-semibold tracking-wider">{w.worker_code}</span>
      </p>
      <p className="rounded-lg bg-muted p-3 text-sm">{signInNote(w)}</p>
      <Field label="New PIN" name="pin" inputMode="numeric" pattern="[0-9]{4,8}" maxLength={8} required autoFocus hint="4 to 8 digits" />
    </FormDialog>
  );
}

const some = (n: number, one: string, many: string) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : []);

export function DeleteWorkerDialog({ worker: w, onClose }: { worker: Person; onClose: () => void }) {
  const { pending, run } = useAction();
  const [records, setRecords] = useState<WorkerRecords | "failed" | null>(null);
  const [typed, setTyped] = useState("");
  useEffect(() => {
    let current = true;
    getWorkerRecords(w.id)
      .catch(() => "failed" as const)
      .then((found) => current && setRecords(found));
    return () => {
      current = false;
    };
  }, [w.id]);
  const known = records !== null && records !== "failed" ? records : null;
  const approved = (known?.approvedMonths ?? 0) > 0;

  let what: ReactNode = "Checking their records…";
  if (records === "failed") what = "Could not check their records. Close this and try again.";
  else if (approved) what = "They have an approved timecard, so they cannot be deleted. A Super Admin must open it first, or switch the worker off instead.";
  else if (known) {
    const list = [
      ...some(known.attendance, "attendance record", "attendance records"),
      ...some(known.leave, "leave request", "leave requests"),
      ...some(known.certificates, "certificate", "certificates"),
      ...some(known.ppe, "PPE record", "PPE records"),
    ];
    what = list.length > 0
      ? <>Also deleted, with their photos, timecards and e-sign: <strong>{list.join(", ")}</strong>. Export the attendance first if you need it for payroll.</>
      : "They have no attendance, leave, certificates or PPE.";
  }
  return (
    <FormDialog
      title={`Delete ${w.full_name}?`}
      description="This cannot be undone. For someone who left, switch them off instead: they can no longer sign in, and their records stay."
      submitLabel="Delete worker"
      destructive
      pending={pending}
      pendingLabel="Deleting…"
      disabled={!known || approved || typed.trim().toUpperCase() !== w.worker_code}
      onClose={onClose}
      onSubmit={() => run(() => deleteWorker(w.id, typed), `${w.full_name} deleted`, onClose)}
    >
      <p role="status" className="rounded-lg bg-muted p-3 text-sm">{what}</p>
      {known && !approved && (
        <Field label={`Type ${w.worker_code} to confirm`} name="code" required maxLength={40} value={typed} onChange={(e) => setTyped(e.target.value)} />
      )}
    </FormDialog>
  );
}
