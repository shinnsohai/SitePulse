"use client";

import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, MapPin, ScanFace, TriangleAlert, UserRound } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SortKey } from "@/lib/attendance-report";
import type { AttendanceReportRow, AttendanceStatus } from "@/lib/database.types";
import { formatDateTime, formatDay, formatTime, sgDate } from "@/lib/dates";
import { isFaceMatch, MATCH_THRESHOLD } from "@/lib/face-match";
import { formatDistance, mapsUrl } from "@/lib/geo";
import { cn } from "@/lib/utils";

type Props = {
  rows: AttendanceReportRow[];
  photos: Record<string, string>;
  total: number;
  page: number;
  pages: number;
  sort: SortKey;
  ascending: boolean;
  query: string;
};

const STATUS_STYLE: Record<AttendanceStatus, string> = {
  "Clocked In": "border-transparent bg-secondary",
  Completed: GOOD,
  Flagged: BAD,
};

export function AttendanceTable({ rows, photos, total, page, pages, sort, ascending, query }: Props) {
  const [selected, setSelected] = useState<AttendanceReportRow | null>(null);
  const [open, setOpen] = useState(false);

  const link = (changes: Record<string, string>) => {
    const params = new URLSearchParams(query);
    for (const [key, value] of Object.entries(changes)) params.set(key, value);
    return `/admin/attendance?${params}`;
  };

  const head = (key: SortKey, label: string, className?: string) => {
    const active = sort === key;
    const Arrow = ascending ? ArrowUp : ArrowDown;
    return (
      <TableHead aria-sort={active ? (ascending ? "ascending" : "descending") : "none"} className={className}>
        <Link
          href={link({ sort: key, dir: active && ascending ? "desc" : "asc" })}
          scroll={false}
          className="inline-flex h-10 items-center gap-1 font-semibold hover:underline"
        >
          {label}
          <Arrow aria-hidden className={cn("size-3.5", !active && "invisible")} />
        </Link>
      </TableHead>
    );
  };

  return (
    <>
      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              {head("worker", "Worker")}
              {head("date", "Date")}
              {head("shift", "Shift")}
              {head("package", "Package / sub-package")}
              {head("in", "In")}
              {head("out", "Out")}
              {head("hours", "Hours", "text-right")}
              <TableHead>Location</TableHead>
              <TableHead>Face match</TableHead>
              <TableHead>Photos</TableHead>
              {head("status", "Status")}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={11} className="h-40 text-center text-base text-muted-foreground">
                  No attendance for these filters.
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell>
                  <p className="font-semibold">{r.worker_name}</p>
                  <p className="text-muted-foreground">
                    {r.worker_code}
                    {r.trade && `, ${r.trade}`}
                  </p>
                </TableCell>
                <TableCell>{formatDay(r.attendance_date)}</TableCell>
                <TableCell>{r.shift}</TableCell>
                <TableCell>
                  <p>{r.package_name}</p>
                  <p className="text-muted-foreground">{r.sub_package_name}</p>
                </TableCell>
                <TableCell><Time iso={r.clock_in_at} date={r.attendance_date} /></TableCell>
                <TableCell>
                  {r.clock_out_at ? <Time iso={r.clock_out_at} date={r.attendance_date} /> : <Missing />}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  {r.total_hours?.toFixed(2) ?? <Missing />}
                </TableCell>
                <TableCell>
                  <Pair>
                    <GpsBadge
                      label="In"
                      lat={r.clock_in_lat}
                      lng={r.clock_in_lng}
                      distance={r.clock_in_distance_m}
                      within={r.clock_in_within_fence}
                    />
                    {r.clock_out_lat !== null && r.clock_out_lng !== null && (
                      <GpsBadge
                        label="Out"
                        lat={r.clock_out_lat}
                        lng={r.clock_out_lng}
                        distance={r.clock_out_distance_m}
                        within={r.clock_out_within_fence ?? true}
                      />
                    )}
                  </Pair>
                </TableCell>
                <TableCell>
                  <Pair>
                    <FaceBadge label="In" score={r.clock_in_face_match_score} />
                    {r.clock_out_at && <FaceBadge label="Out" score={r.clock_out_face_match_score} />}
                  </Pair>
                </TableCell>
                <TableCell>
                  <button
                    type="button"
                    aria-label={`Compare photos of ${r.worker_name}`}
                    className="flex gap-1.5 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring"
                    onClick={() => {
                      setSelected(r);
                      setOpen(true);
                    }}
                  >
                    <Photo src={photos[r.clock_in_photo_url ?? ""]} alt="" className="size-12 rounded-lg" />
                    <Photo src={photos[r.clock_out_photo_url ?? ""]} alt="" className="size-12 rounded-lg" />
                  </button>
                </TableCell>
                <TableCell>
                  <Badge className={STATUS_STYLE[r.status]} variant="outline">
                    {r.status === "Flagged" && <TriangleAlert aria-hidden />}
                    {r.status}
                  </Badge>
                  {r.flag_reason && (
                    <p className="mt-1 max-w-48 text-xs whitespace-normal text-muted-foreground">{r.flag_reason}</p>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm">
          <p>
            {total.toLocaleString("en-SG")} {total === 1 ? "record" : "records"}
          </p>
          {pages > 1 && (
            <div className="flex items-center gap-2">
              <PageLink href={page > 1 ? link({ page: String(page - 1) }) : null} label="Previous page">
                <ChevronLeft aria-hidden />
              </PageLink>
              <span>Page {page} of {pages}</span>
              <PageLink href={page < pages ? link({ page: String(page + 1) }) : null} label="Next page">
                <ChevronRight aria-hidden />
              </PageLink>
            </div>
          )}
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle className="text-xl font-semibold">
                  {selected.worker_name} ({selected.worker_code})
                </DialogTitle>
                <DialogDescription>
                  {formatDay(selected.attendance_date)}, {selected.shift} shift, {selected.package_name},{" "}
                  {selected.sub_package_name}. A face distance below {MATCH_THRESHOLD} is a match.
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 sm:grid-cols-3">
                <Figure title="Enrolled face" src={photos[selected.face_reference_url ?? ""]} />
                <Figure
                  title="Clock in"
                  src={photos[selected.clock_in_photo_url ?? ""]}
                  note={formatDateTime(selected.clock_in_at)}
                >
                  <FaceBadge label="Face" score={selected.clock_in_face_match_score} />
                </Figure>
                <Figure
                  title="Clock out"
                  src={photos[selected.clock_out_photo_url ?? ""]}
                  note={selected.clock_out_at ? formatDateTime(selected.clock_out_at) : "Not clocked out"}
                >
                  {selected.clock_out_at && <FaceBadge label="Face" score={selected.clock_out_face_match_score} />}
                </Figure>
              </div>
              {selected.flag_reason && (
                <p className="flex items-center gap-2 font-medium">
                  <TriangleAlert aria-hidden className="size-4 text-destructive" /> {selected.flag_reason}
                </p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

const Missing = () => <span className="text-muted-foreground">–</span>;

const Pair = ({ children }: { children: React.ReactNode }) => (
  <div className="flex flex-col items-start gap-1.5">{children}</div>
);

/** Shows the day as well when a night shift crosses midnight. */
function Time({ iso, date }: { iso: string; date: string }) {
  const day = sgDate(new Date(iso));
  return (
    <>
      <p className="tabular-nums">{formatTime(iso)}</p>
      {day !== date && <p className="text-xs text-muted-foreground">{formatDay(day)}</p>}
    </>
  );
}

function GpsBadge(p: { label: string; lat: number; lng: number; distance: number | null; within: boolean }) {
  const Icon = p.within ? MapPin : TriangleAlert;
  return (
    <Badge
      variant="outline"
      className={cn("h-6 hover:underline", p.distance === null ? "bg-secondary" : p.within ? GOOD : BAD)}
      render={
        <a
          href={mapsUrl(p.lat, p.lng)}
          target="_blank"
          rel="noreferrer"
          title={p.distance === null ? "No geofence set" : p.within ? "Inside geofence" : "Outside geofence"}
        />
      }
    >
      <Icon aria-hidden /> {p.label} {p.distance === null ? "map" : formatDistance(p.distance)}
    </Badge>
  );
}

function FaceBadge({ label, score }: { label: string; score: number | null }) {
  const matched = isFaceMatch(score);
  const Icon = matched ? ScanFace : TriangleAlert;
  return (
    <Badge
      variant="outline"
      className={cn("h-6", matched ? GOOD : BAD)}
      title={score === null ? "No face detected" : matched ? "Face matched" : "Face did not match"}
    >
      <Icon aria-hidden /> {label} {score === null ? "no face" : score.toFixed(2)}
    </Badge>
  );
}

function Photo({ src, alt, className }: { src: string | undefined; alt: string; className?: string }) {
  return (
    <span className={cn("relative flex shrink-0 items-center justify-center overflow-hidden bg-muted", className)}>
      {src ? (
        <Image src={src} alt={alt} fill unoptimized sizes="240px" className="object-cover" />
      ) : (
        <UserRound aria-hidden className="size-1/2 text-muted-foreground/60" />
      )}
    </span>
  );
}

function Figure(p: { title: string; src: string | undefined; note?: string; children?: React.ReactNode }) {
  return (
    <figure className="space-y-2">
      <Photo src={p.src} alt={p.title} className="aspect-square w-full rounded-xl" />
      <figcaption className="space-y-1">
        <p className="font-semibold">{p.title}</p>
        {p.note && <p className="text-muted-foreground">{p.note}</p>}
        {p.children}
      </figcaption>
    </figure>
  );
}

function PageLink({ href, label, children }: { href: string | null; label: string; children: React.ReactNode }) {
  const className = cn(buttonVariants({ variant: "outline", size: "icon" }));
  return href ? (
    <Link href={href} aria-label={label} className={className}>{children}</Link>
  ) : (
    <span aria-hidden className={cn(className, "opacity-40")}>{children}</span>
  );
}
