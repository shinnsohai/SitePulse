import { FileText } from "lucide-react";
import { ExpiryBadge } from "@/components/admin/expiry";
import { type Expiry, expiryLabel, isPdf } from "@/lib/certificates";

/** "31 Dec 2027" with a warning once that is near, "No expiry" or "Not recorded". */
export function CertificateExpiry({ certificate: c, today }: { certificate: Expiry; today: string }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className={c.expires_on || c.no_expiry ? undefined : "text-muted-foreground"}>{expiryLabel(c)}</span>
      {c.expires_on && <ExpiryBadge date={c.expires_on} today={today} />}
    </span>
  );
}

/** Small previews. Each opens the whole photo or PDF in a new tab. */
export function CertificateFiles({ name, files, links }: { name: string; files: string[]; links: Record<string, string> | null }) {
  if (files.length === 0) return <p className="text-muted-foreground">No file</p>;
  return (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      {files.map((path, i) => {
        const label = `${name}, ${isPdf(path) ? "PDF" : "photo"} ${i + 1}`;
        return (
          <li key={path} className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg border bg-muted text-center text-xs text-muted-foreground">
            {links?.[path] ? (
              <a href={links[path]} target="_blank" rel="noreferrer" aria-label={label} className="flex size-full items-center justify-center outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset">
                {isPdf(path) ? (
                  <span className="flex flex-col items-center gap-1 font-semibold text-foreground"><FileText aria-hidden className="size-6" /> PDF</span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised
                  <img src={links[path]} alt="" loading="lazy" className="size-full object-cover" />
                )}
              </a>
            ) : links ? (
              "Could not load"
            ) : (
              "Loading…"
            )}
          </li>
        );
      })}
    </ul>
  );
}
