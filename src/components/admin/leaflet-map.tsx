"use client";

import "leaflet/dist/leaflet.css";
import type { Circle, LayerGroup, Map as LeafletMap, Marker } from "leaflet";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type LatLng, distanceMeters, pointEast } from "@/lib/geo";
import { type Bubble, bubbleRadius, bubblesAt, countBy, type MapRecord, splitZoom } from "@/lib/headcount-map";
import { cn } from "@/lib/utils";

type Leaflet = typeof import("leaflet");
type Drawn = { L: Leaflet; map: LeafletMap };

// Free Singapore maps from the Singapore Land Authority, which asks for this credit line.
const TILES = "https://www.onemap.gov.sg/maps/tiles/Default/{z}/{x}/{y}.png";
const CREDIT =
  '<a href="https://www.onemap.gov.sg/" target="_blank" rel="noreferrer">OneMap</a> &copy; contributors | <a href="https://www.sla.gov.sg/" target="_blank" rel="noreferrer">Singapore Land Authority</a>';
const SINGAPORE: [number, number] = [1.3521, 103.8198];

const INSIDE = "#1ba673";
const OUTSIDE = "#b93a3a";

const dot = (L: Leaflet, kind: "pin" | "edge") =>
  L.divIcon({
    className: "",
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<span class="map-handle map-handle-${kind}"></span>`,
  });

/** An empty map of Singapore. Leaflet only runs in a browser, so it loads after the page has. */
function BaseMap({ onReady, label, className }: { onReady: (drawn: Drawn) => void; label: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const ready = useEffectEvent(onReady);
  useEffect(() => {
    let map: LeafletMap | undefined;
    let resized: ResizeObserver | undefined;
    let stopped = false;
    import("leaflet")
      .then((module) => {
        if (stopped || !box.current) return;
        const L = module.default ?? module;
        const current = (map = L.map(box.current, { center: SINGAPORE, zoom: 11, minZoom: 10, maxZoom: 19 }));
        current.attributionControl.setPrefix(false);
        L.tileLayer(TILES, { attribution: CREDIT, maxZoom: 19 }).addTo(current);
        // A dialog grows while it opens, which would leave part of the map grey.
        resized = new ResizeObserver(() => current.invalidateSize());
        resized.observe(box.current);
        ready({ L, map: current });
      })
      .catch(() => !stopped && setFailed(true));
    return () => {
      stopped = true;
      resized?.disconnect();
      map?.remove();
    };
  }, []);
  if (failed) {
    return <p role="alert" className="rounded-lg border p-4 text-sm">The map could not load. Check your connection and open this again.</p>;
  }
  return <div ref={box} role="region" aria-label={label} className={cn("isolate z-0 h-80 w-full rounded-lg border bg-muted", className)} />;
}

type EditorProps = {
  centre: LatLng | null;
  radius: number;
  onCentre: (centre: LatLng) => void;
  onRadius: (metres: number) => void;
};

/** Tap to place the site, drag the pin to move it, drag the white dot to change the distance. */
export function GeofenceEditor({ centre, radius, onCentre, onRadius }: EditorProps) {
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const shown = useRef<{ circle: Circle; pin: Marker; edge: Marker } | null>(null);
  const resizing = useRef(false);
  const moveTo = useEffectEvent((p: LatLng) => onCentre({ lat: Number(p.lat.toFixed(6)), lng: Number(p.lng.toFixed(6)) }));
  const resizeTo = useEffectEvent((metres: number) => onRadius(Math.min(50_000, Math.max(10, Math.round(metres / 5) * 5))));

  useEffect(() => {
    if (!drawn) return;
    const { map } = drawn;
    map.on("click", (e) => moveTo(e.latlng));
    return () => void map.off("click");
  }, [drawn]);

  useEffect(() => {
    if (!drawn) return;
    const { L, map } = drawn;
    if (!centre) {
      if (shown.current) for (const layer of Object.values(shown.current)) layer.remove();
      shown.current = null;
      return;
    }
    const edgeAt = pointEast(centre, radius);
    if (!shown.current) {
      const circle = L.circle(centre, { radius, color: INSIDE, weight: 2, fillOpacity: 0.15 }).addTo(map);
      const pin = L.marker(centre, { icon: dot(L, "pin"), draggable: true, title: "Site position", keyboard: false }).addTo(map);
      const edge = L.marker(edgeAt, { icon: dot(L, "edge"), draggable: true, title: "Drag to change the distance", keyboard: false }).addTo(map);
      // While the pin moves, the circle follows. The form changes when it is let go.
      pin.on("drag", () => {
        circle.setLatLng(pin.getLatLng());
        edge.setLatLng(pointEast(pin.getLatLng(), circle.getRadius()));
      });
      pin.on("dragend", () => moveTo(pin.getLatLng()));
      edge.on("dragstart", () => void (resizing.current = true));
      edge.on("drag", () => {
        circle.setRadius(Math.max(10, distanceMeters(pin.getLatLng(), edge.getLatLng())));
        resizeTo(circle.getRadius());
      });
      edge.on("dragend", () => {
        resizing.current = false;
        edge.setLatLng(pointEast(pin.getLatLng(), circle.getRadius()));
      });
      shown.current = { circle, pin, edge };
      map.fitBounds(circle.getBounds(), { padding: [24, 24], animate: false });
      return;
    }
    const { circle, pin, edge } = shown.current;
    pin.setLatLng(centre);
    circle.setLatLng(centre);
    // Moving the dot under someone's finger would make it jump.
    if (!resizing.current) {
      circle.setRadius(radius);
      edge.setLatLng(edgeAt);
      if (!map.getBounds().contains(circle.getBounds())) map.fitBounds(circle.getBounds(), { padding: [24, 24], animate: false });
    }
  }, [drawn, centre, radius]);

  // The map goes away with the component, and so does what is on it.
  useEffect(() => () => void (shown.current = null), []);

  return <BaseMap onReady={setDrawn} label="Map of the site and the allowed distance" />;
}

export type ClockPoint = LatLng & {
  label: string;
  /** Metres. Drawn as a light circle around the point. */
  accuracy: number | null;
  outside: boolean;
};

/** Where someone clocked, beside the package's circle. */
export function LocationMap({ centre, radius, points }: { centre: LatLng | null; radius: number; points: ClockPoint[] }) {
  const draw = ({ L, map }: Drawn) => {
    const bounds = L.latLngBounds(points);
    if (centre) {
      const circle = L.circle(centre, { radius, color: INSIDE, weight: 2, fillOpacity: 0.15 }).addTo(map);
      circle.bindTooltip("Allowed area");
      bounds.extend(circle.getBounds());
    }
    for (const [i, p] of points.entries()) {
      const color = p.outside ? OUTSIDE : "#0a0a0a";
      if (p.accuracy) L.circle(p, { radius: p.accuracy, color, weight: 1, dashArray: "4", fillOpacity: 0.05, interactive: false }).addTo(map);
      if (centre && p.outside) L.polyline([centre, p], { color, weight: 2, dashArray: "6", interactive: false }).addTo(map);
      L.circleMarker(p, { radius: 8, color: "#ffffff", weight: 3, fillColor: color, fillOpacity: 1 })
        .addTo(map)
        .bindTooltip(p.label, { permanent: true, direction: i === 0 ? "top" : "bottom", offset: [0, i === 0 ? -8 : 8] });
    }
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 18, animate: false });
  };
  return <BaseMap onReady={draw} label="Map of the clocking and the allowed area" className="h-96" />;
}

export type MapFence = LatLng & { id: string; radius: number };

/** What a bubble holds, for a mouse over it. Built as text, since package names are typed by people. */
function bubbleTip(b: Bubble, action: string): HTMLElement {
  const box = document.createElement("div");
  const line = (text: string, strong = false) => {
    const p = box.appendChild(document.createElement(strong ? "strong" : "div"));
    p.style.display = "block";
    p.textContent = text;
  };
  const outside = b.records.filter((r) => r.outside);
  line(`${b.workers} ${b.workers === 1 ? "worker" : "workers"}`, true);
  for (const c of countBy(b.records, "package")) line(`${c.name}: ${c.workers}`);
  line(countBy(b.records, "shift").map((c) => `${c.name} ${c.workers}`).join(", "));
  if (outside.length) line(`Outside the site: ${new Set(outside.map((r) => r.workerId)).size}`);
  line(action);
  return box;
}

type BubbleMapProps = {
  records: MapRecord[];
  fences: MapFence[];
  /** In the page, where scrolling past the map must not zoom it. */
  inPage?: boolean;
  className?: string;
  /** For a bubble that cannot be split any more. */
  onList: (records: MapRecord[]) => void;
  /** For a tap, since a finger cannot hover. `next` does what a click does. */
  onTap: (bubble: { records: MapRecord[]; next: () => void; splits: boolean } | null) => void;
};

/** Headcounts as bubbles that join when zoomed out and split when zoomed in. */
export function BubbleMap({ records, fences, inPage = false, className, onList, onTap }: BubbleMapProps) {
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const layer = useRef<LayerGroup | null>(null);
  const list = useEffectEvent(onList);
  const tap = useEffectEvent(onTap);

  function ready({ L, map }: Drawn) {
    if (records.length) map.fitBounds(L.latLngBounds(records), { padding: [48, 48], maxZoom: 16, animate: false });
    map.on("zoomend", () => setZoom(map.getZoom()));
    map.on("click", () => onTap(null));
    if (inPage) {
      map.scrollWheelZoom.disable();
      map.on("click focus", () => map.scrollWheelZoom.enable());
      map.on("mouseout blur", () => map.scrollWheelZoom.disable());
      // One finger scrolls the page, and two move and zoom the map.
      if (window.matchMedia("(hover: none)").matches) map.dragging.disable();
    }
    layer.current = L.layerGroup().addTo(map);
    setZoom(map.getZoom());
    setDrawn({ L, map });
  }

  // The page reloads its figures every minute. Drawing the same bubbles again would close an open tooltip.
  const shown = JSON.stringify([records, fences]);
  useEffect(() => {
    if (!drawn || !layer.current || zoom === null) return;
    const [now, areas] = JSON.parse(shown) as [MapRecord[], MapFence[]];
    const { L, map } = drawn;
    const group = layer.current;
    group.clearLayers();
    tap(null);
    for (const f of areas) L.circle(f, { radius: f.radius, color: INSIDE, weight: 2, dashArray: "6", fill: false, interactive: false }).addTo(group);
    for (const b of bubblesAt(now, zoom)) {
      const closer = splitZoom(b.records, zoom);
      const next = () => (closer === null ? list(b.records) : map.setView(L.latLngBounds(b.records).getCenter(), closer));
      const action = closer === null ? "Click to see who" : "Click to zoom in";
      const size = 2 * bubbleRadius(b.workers);
      const outside = b.records.some((r) => r.outside);
      const marker = L.marker(b, {
        icon: L.divIcon({ className: cn("map-bubble", outside && "map-bubble-outside"), iconSize: [size, size], html: String(b.workers) }),
        zIndexOffset: b.workers,
      }).addTo(group);
      marker.getElement()?.setAttribute("aria-label", `${b.workers} ${b.workers === 1 ? "worker" : "workers"}${outside ? ", some outside the site" : ""}. ${action}`);
      if (window.matchMedia("(hover: none)").matches) {
        marker.on("click", () => tap({ records: b.records, next, splits: closer !== null }));
      } else {
        marker.bindTooltip(bubbleTip(b, action), { direction: "top", offset: [0, -size / 2], opacity: 1 });
        marker.on("click", next);
      }
    }
  }, [drawn, zoom, shown]);

  return (
    <div className={cn("relative", className)}>
      <BaseMap onReady={ready} label="Map of where workers clocked in" className="h-full" />
      {drawn && records.length > 0 && (
        <button
          type="button"
          className="absolute top-2.5 right-2.5 z-10 min-h-9 rounded-full border bg-card px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring"
          onClick={() => drawn.map.fitBounds(drawn.L.latLngBounds(records), { padding: [48, 48], maxZoom: 16 })}
        >
          Show all
        </button>
      )}
    </div>
  );
}
