"use client";

import { Maximize2 } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { BAD } from "@/components/admin/badge-tones";
import type { BubbleMap as Map, MapFence } from "@/components/admin/leaflet-map";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { recordsHref } from "@/lib/attendance-report";
import { formatTime } from "@/lib/dates";
import { countBy, type MapRecord, workersIn } from "@/lib/headcount-map";
import { cn } from "@/lib/utils";

const BubbleMap = dynamic(() => import("@/components/admin/leaflet-map").then((m) => m.BubbleMap), {
  ssr: false,
  loading: () => <div className="h-full rounded-lg border bg-muted" />,
});

const people = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;

/** Where workers clocked in on the day, with a filter by package that changes only the map. */
export function HeadcountMap({ records, unplaced, fences }: { records: MapRecord[]; unplaced: number; fences: MapFence[] }) {
  // Those that are off, so that a package with its first clock-in of the day comes on by itself.
  const [off, setOff] = useState<string[]>([]);
  const [onlyIn, setOnlyIn] = useState(false);
  const [large, setLarge] = useState(false);
  const [listed, setListed] = useState<MapRecord[] | null>(null);
  const place = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  // The map and its pictures load only once someone scrolls towards them.
  useEffect(() => {
    if (!place.current) return;
    const seen = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "200px" });
    seen.observe(place.current);
    return () => seen.disconnect();
  }, []);

  const counted = onlyIn ? records.filter((r) => r.stillIn) : records;
  // A package stays in the filter while the switch leaves nobody in it.
  const packages = countBy(records, "package").map((p) => ({ ...p, workers: workersIn(counted.filter((r) => r.packageId === p.value)) }));
  const shown = counted.filter((r) => !off.includes(r.packageId));
  const used = new Set(shown.map((r) => r.packageId));

  const view = (inPage: boolean) => (
    <div className={cn("grid gap-4 md:grid-cols-[13rem_minmax(0,1fr)]", !inPage && "min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] md:grid-rows-1")}>
      <div className={cn("min-w-0 space-y-3", !inPage && "md:overflow-y-auto")}>
        <label className="flex min-h-9 cursor-pointer items-center gap-2.5 font-medium">
          <Switch checked={onlyIn} onCheckedChange={setOnlyIn} /> Still clocked in
        </label>
        <fieldset>
          <legend className="sr-only">Packages on the map</legend>
          <div className="flex max-h-40 flex-wrap gap-x-4 overflow-y-auto md:max-h-none md:flex-col">
            {packages.length > 1 && (
              <Tick label="All packages" workers={workersIn(counted)} checked={off.length === 0} onChange={(on) => setOff(on ? [] : packages.map((p) => p.value))} />
            )}
            {packages.map((p) => (
              <Tick
                key={p.value} label={p.name} workers={p.workers} checked={!off.includes(p.value)}
                onChange={(on) => setOff(on ? off.filter((id) => id !== p.value) : [...off, p.value])}
              />
            ))}
          </div>
        </fieldset>
      </div>
      <MapWithTap
        records={shown} fences={fences.filter((f) => used.has(f.id))} inPage={inPage} onList={setListed}
        className={inPage ? "h-80 md:h-[28rem]" : "h-full min-h-0"}
      />
    </div>
  );

  return (
    <Card role="region" aria-label="Where workers clocked in">
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-heading text-lg font-semibold">Where workers clocked in</h2>
            <p aria-live="polite" className="text-muted-foreground">
              {people(workersIn(shown))} on the map.
              {unplaced > 0 && ` ${people(unplaced)} without a position.`}
            </p>
          </div>
          {records.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setLarge(true)}><Maximize2 aria-hidden /> Enlarge</Button>
          )}
        </div>
        <div ref={place}>
          {records.length === 0 ? (
            <p className="rounded-lg border py-12 text-center text-muted-foreground">No clock-in with a position to show.</p>
          ) : near ? (
            view(true)
          ) : (
            <div className="h-80 rounded-lg border bg-muted md:h-[28rem]" />
          )}
        </div>
      </CardContent>
      {large && (
        <Dialog open onOpenChange={(open) => !open && setLarge(false)}>
          <DialogContent className="flex h-[94dvh] flex-col sm:max-w-[96vw]">
            <DialogHeader>
              <DialogTitle className="text-xl font-semibold">Where workers clocked in</DialogTitle>
              <DialogDescription>{people(workersIn(shown))} on the map. Click a bubble to look closer.</DialogDescription>
            </DialogHeader>
            {view(false)}
          </DialogContent>
        </Dialog>
      )}
      {listed && <WorkerList records={listed} onClose={() => setListed(null)} />}
    </Card>
  );
}

function Tick({ label, workers, checked, onChange }: { label: string; workers: number; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg md:px-1 md:hover:bg-muted">
      <input type="checkbox" className="size-4 shrink-0 accent-primary" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0 break-words">{label}</span>
      <span className="text-muted-foreground tabular-nums md:ml-auto">{workers}</span>
    </label>
  );
}

type Tapped = Parameters<ComponentProps<typeof Map>["onTap"]>[0];

/** The map, and on a phone what the last tapped bubble holds. */
function MapWithTap({ className, ...map }: Omit<ComponentProps<typeof Map>, "onTap">) {
  const [tapped, setTapped] = useState<Tapped>(null);
  return (
    <div className={cn("relative min-w-0", className)}>
      <BubbleMap {...map} className="h-full" onTap={setTapped} />
      {tapped && (
        <div role="status" className="absolute inset-x-2 bottom-7 z-10 flex items-center justify-between gap-3 rounded-lg border bg-card p-3">
          <div className="min-w-0">
            <p className="font-medium">{people(workersIn(tapped.records))}</p>
            <p>{countBy(tapped.records, "package").map((c) => `${c.name} ${c.workers}`).join(", ")}</p>
            <p className="text-muted-foreground">{countBy(tapped.records, "shift").map((c) => `${c.name} ${c.workers}`).join(", ")}</p>
          </div>
          <Button size="sm" onClick={() => { tapped.next(); setTapped(null); }}>{tapped.splits ? "Zoom in" : "See who"}</Button>
        </div>
      )}
    </div>
  );
}

function WorkerList({ records, onClose }: { records: MapRecord[]; onClose: () => void }) {
  const sorted = [...records].sort((a, b) => a.name.localeCompare(b.name) || a.at.localeCompare(b.at));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">{people(workersIn(records))} clocked in here</DialogTitle>
          <DialogDescription>Where they clocked in, not where they are now.</DialogDescription>
        </DialogHeader>
        <ul className="max-h-[60dvh] divide-y overflow-y-auto">
          {sorted.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <Link href={recordsHref("", { from: r.day, to: r.day, q: r.code })} className="font-medium underline-offset-4 hover:underline">{r.name} ({r.code})</Link>
                <p className="text-muted-foreground">{r.package}, {r.shift}. In at {formatTime(r.at)}</p>
              </div>
              {r.outside && <Badge variant="outline" className={BAD}>Outside the site</Badge>}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
