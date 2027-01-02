"use client";

import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, CircleHelp, MapPin, CloudOff, MonitorSmartphone, Pencil, Plus, ScanFace, Smartphone, Trash2, TriangleAlert, UserRound } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { LocationDialog, type ShownLocation } from "@/components/admin/location-dialog";
import { DeleteRecordDialog, type EditedRecord, type Places, RecordDialog } from "@/components/admin/record-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { clockedWords } from "@/lib/attendance-changes";
import type { SortKey } from "@/lib/attendance-report";
import type { AttendanceReportRow, AttendanceStatus, ClockDevice } from "@/lib/database.types";
import { formatDateTime, formatDay, formatTime, sgDate } from "@/lib/dates";
import { shortDeviceId } from "@/lib/device-info";
import { isFaceMatch, MATCH_THRESHOLD } from "@/lib/face-match";
import { formatDistance } from "@/lib/geo";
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
  places: Places;
  today: string;
};

const STATUS_STYLE: Record<AttendanceStatus, string> = {
  "Clocked In": "border-transparent bg-secondary",
  Completed: GOOD,
  Flagged: BAD,
};

export function AttendanceTable({ rows, photos, total, page, pages, sort, ascending, query, places, today }: Props) {
  const [selected, setSelected] = useState<AttendanceReportRow | null>(null);
  const [open, setOpen] = useState(false);
  const [location, setLocation] = useState<ShownLocation | null>(null);
  const [change, setChange] = useState<{ what: "edit" | "delete"; record: EditedRecord } | null>(null);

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
              <TableHead className="sticky right-0 bg-card"><span className="sr-only">Change</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={12} className="h-40 text-center text-base text-muted-foreground">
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
                  {r.role && r.role !== r.trade && <p className="text-xs text-muted-foreground">Worked as {r.role}</p>}
                  {r.rostered && !r.role && <p className="text-xs text-muted-foreground">Role to confirm</p>}
                </TableCell>
                <TableCell>{formatDay(r.attendance_date)}</TableCell>
                <TableCell>{r.shift}</TableCell>
                <TableCell>
                  <p>{r.package_name}</p>
                  <p className="text-muted-foreground">
                    {r.sub_package_name}
                    {r.site && `, ${r.site}`}
                  </p>
                  {r.package_unassigned && <p className="text-xs text-muted-foreground">Not one of their packages</p>}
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
                    {r.clock_in_lat === null ? <Missing /> : (
                      <GpsBadge
                        label="In"
                        distance={r.clock_in_distance_m}
                        within={r.clock_in_within_fence}
                        uncertain={r.clock_in_location_uncertain}
                        onOpen={() => setLocation(locationOf(r))}
                      />
                    )}
                    {r.clock_out_lat !== null && r.clock_out_lng !== null && (
                      <GpsBadge
                        label="Out"
                        distance={r.clock_out_distance_m}
                        within={r.clock_out_within_fence ?? true}
                        uncertain={r.clock_out_location_uncertain}
                        onOpen={() => setLocation(locationOf(r))}
                      />
                    )}
                  </Pair>
                </TableCell>
                <TableCell>
                  <Pair>
                    {r.clock_in_lat === null ? <Missing /> : <FaceBadge label="In" score={r.clock_in_face_match_score} />}
                    {r.clock_out_lat !== null && <FaceBadge label="Out" score={r.clock_out_face_match_score} />}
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
                  {r.corrected_at && (
                    <p className="mt-1"><Badge variant="outline"><Pencil aria-hidden /> Corrected</Badge></p>
                  )}
                  {(r.clock_in_device?.kiosk || r.clock_out_device?.kiosk) && (
                    <p className="mt-1"><Badge variant="outline" title={kioskWords(r)}><MonitorSmartphone aria-hidden /> Kiosk</Badge></p>
                  )}
                  {(r.clock_in_device?.received_at || r.clock_out_device?.received_at) && (
                    <p className="mt-1"><Badge variant="outline" title={offlineWords(r)}><CloudOff aria-hidden /> Saved offline</Badge></p>
                  )}
                  {(r.clock_in_device?.is_new || r.clock_out_device?.is_new) && (
                    <p className="mt-1"><Badge variant="outline"><Smartphone aria-hidden /> New phone</Badge></p>
                  )}
                </TableCell>
                <TableCell className="sticky right-0 space-x-2 border-l bg-card text-right whitespace-nowrap">
                  <Button variant="outline" size="icon-sm" title="Change" aria-label={`Change the clocking of ${r.worker_name}, ${formatDay(r.attendance_date)}`} onClick={() => setChange({ what: "edit", record: r })}><Pencil aria-hidden /></Button>
                  <Button variant="outline" size="icon-sm" title="Delete" aria-label={`Delete the clocking of ${r.worker_name}, ${formatDay(r.attendance_date)}`} onClick={() => setChange({ what: "delete", record: r })}><Trash2 aria-hidden /></Button>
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
              <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
                <Evidence
                  title="Clock in"
                  time={formatDateTime(selected.clock_in_at)}
                  live={photos[selected.clock_in_photo_url ?? ""]}
                  enrolled={photos[selected.clock_in_reference_url ?? ""]}
                  device={selected.clock_in_device}
                >
                  {selected.clock_in_lat !== null && <FaceBadge label="Face" score={selected.clock_in_face_match_score} />}
                </Evidence>
                <Evidence
                  title="Clock out"
                  time={selected.clock_out_at ? formatDateTime(selected.clock_out_at) : "Not clocked out"}
                  live={photos[selected.clock_out_photo_url ?? ""]}
                  enrolled={photos[selected.clock_out_reference_url ?? ""]}
                  device={selected.clock_out_device}
                >
                  {selected.clock_out_lat !== null && <FaceBadge label="Face" score={selected.clock_out_face_match_score} />}
                </Evidence>
              </div>
              {selected.last_change && <ChangeNote record={selected} change={selected.last_change} />}
              {selected.flag_reason && (
                <p className="flex items-center gap-2 font-medium">
                  <TriangleAlert aria-hidden className="size-4 text-destructive" /> {selected.flag_reason}
                </p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
      {location && <LocationDialog location={location} onClose={() => setLocation(null)} />}
      {change?.what === "edit" && <RecordDialog {...places} record={change.record} day={today} today={today} onClose={() => setChange(null)} />}
      {change?.what === "delete" && <DeleteRecordDialog record={change.record} onClose={() => setChange(null)} />}
    </>
  );
}

const offlineWords = (r: AttendanceReportRow) =>
  [["In", r.clock_in_device] as const, ["Out", r.clock_out_device] as const].flatMap(([side, d]) => (d?.received_at ? [`${side}: sent ${formatDateTime(d.received_at)}`] : [])).join(", ");

const kioskWords = (r: AttendanceReportRow) =>
  [r.clock_in_device?.kiosk && `In: ${r.clock_in_device.kiosk}`, r.clock_out_device?.kiosk && `Out: ${r.clock_out_device.kiosk}`].filter(Boolean).join(", ");

function locationOf(r: AttendanceReportRow): ShownLocation {
  const points: ShownLocation["points"] = [];
  if (r.clock_in_lat !== null && r.clock_in_lng !== null) {
    points.push({ lat: r.clock_in_lat, lng: r.clock_in_lng, accuracy: r.clock_in_accuracy_m, outside: !r.clock_in_within_fence, label: "Clock in" });
  }
  if (r.clock_out_lat !== null && r.clock_out_lng !== null) {
    const outside = r.clock_out_within_fence === false;
    points.push({ lat: r.clock_out_lat, lng: r.clock_out_lng, accuracy: r.clock_out_accuracy_m, outside, label: "Clock out" });
  }
  return { title: `${r.worker_name}, ${formatDay(r.attendance_date)}`, packageName: r.package_name, fence: r, points };
}

const CHANGED = { Added: "Added by an admin", Changed: "Changed by an admin", Deleted: "Deleted", "Brought back": "Deleted once and brought back" };
/** What the record said before, and who changed it. */
function ChangeNote({ record: r, change: c }: { record: AttendanceReportRow; change: NonNullable<AttendanceReportRow["last_change"]> }) {
  return (
    <section aria-label="Change" className="space-y-1 rounded-lg border p-3">
      <h3 className="flex items-center gap-2 font-semibold"><Pencil aria-hidden className="size-4" /> {CHANGED[c.kind]}</h3>
      {c.before && <p>Before: {clockedWords(c.before)}.{c.before.flag && ` Flagged as: ${c.before.flag}.`}</p>}
      {c.reason && <p>{c.asked ? "The worker asked" : "Reason"}: {c.reason}</p>}
      <p className="text-muted-foreground">
        {c.admin_name}, {formatDateTime(c.at)}.{" "}
        <Link href={`/admin/attendance/changes?${new URLSearchParams({ from: r.attendance_date, to: r.attendance_date, q: r.worker_code })}`} className="underline underline-offset-4">All changes of this day</Link>
      </p>
    </section>
  );
}

/** Opens the form for a clocking that is not there. */
export function AddRecord({ day, today, ...places }: Places & { day: string; today: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><Plus aria-hidden /> Add clocking</Button>
      {open && <RecordDialog {...places} record={null} day={day > today ? today : day} today={today} onClose={() => setOpen(false)} />}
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

/** Opens the map. */
function GpsBadge(p: { label: string; distance: number | null; within: boolean; uncertain: boolean; onOpen: () => void }) {
  const unclear = p.distance === null || p.uncertain;
  const Icon = p.uncertain ? CircleHelp : p.within ? MapPin : TriangleAlert;
  const meaning = p.distance === null ? "No location set for the package" : p.uncertain ? "Location uncertain: weak GPS" : p.within ? "On site" : "Outside the site";
  return (
    <Badge
      variant="outline"
      className={cn("h-6 cursor-pointer hover:underline", unclear ? "bg-secondary" : p.within ? GOOD : BAD)}
      render={<button type="button" title={`${meaning}. Show on the map`} onClick={p.onOpen} />}
    >
      <Icon aria-hidden /> {p.label} {p.distance === null ? "map" : formatDistance(p.distance)}
      {p.uncertain && " unsure"}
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

export function Photo({ src, alt, className }: { src: string | undefined; alt: string; className?: string }) {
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

/** The photo taken at the time, beside the enrolled face it was compared with. */
function Evidence(p: {
  title: string;
  time: string;
  live: string | undefined;
  enrolled: string | undefined;
  device: ClockDevice | null;
  children: React.ReactNode;
}) {
  return (
    <section aria-label={p.title} className="space-y-2">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className="font-semibold">{p.title}</h3>
        {p.children}
      </div>
      <p className="text-muted-foreground">{p.time}</p>
      <div className="grid grid-cols-2 gap-2">
        <Figure caption="Photo taken" src={p.live} alt={`${p.title}: photo taken`} />
        <Figure caption="Enrolled face" src={p.enrolled} alt={`${p.title}: enrolled face it was compared with`} />
      </div>
      {p.device && (
        <p className="flex items-start gap-1.5">
          <Smartphone aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {p.device.kiosk && <strong className="font-semibold">Kiosk: {p.device.kiosk}. </strong>}
            {p.device.received_at && <strong className="font-semibold">Saved offline, sent {formatDateTime(p.device.received_at)}. </strong>}
            {p.device.is_new && <strong className="font-semibold">New phone. </strong>}
            {p.device.device_type}, {p.device.browser}
            <span className="block text-xs text-muted-foreground">
              {[`Phone ID ${shortDeviceId(p.device.device_id)}`, p.device.screen && `screen ${p.device.screen}`, p.device.ip && `IP ${p.device.ip}`]
                .filter(Boolean)
                .join(", ")}
            </span>
          </span>
        </p>
      )}
    </section>
  );
}

function Figure({ caption, src, alt }: { caption: string; src: string | undefined; alt: string }) {
  return (
    <figure className="space-y-1">
      <Photo src={src} alt={alt} className="aspect-square w-full rounded-lg" />
      <figcaption className="text-xs text-muted-foreground">{src ? caption : `${caption}: none`}</figcaption>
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
