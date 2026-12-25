export type LatLng = { lat: number; lng: number };
/** `accuracy` is the radius in metres that the phone is confident about, if it says. */
export type Position = LatLng & { accuracy: number | null };

/** Great-circle distance in metres (Haversine). */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Packages without coordinates have no geofence, so they always pass. A vague
 * reading that could be on either side is uncertain, and not counted as outside.
 */
export function checkGeofence(
  position: Position,
  site: { site_lat: number | null; site_lng: number | null; geofence_radius_m: number },
): { distance: number | null; within: boolean; uncertain: boolean } {
  if (site.site_lat === null || site.site_lng === null) return { distance: null, within: true, uncertain: false };
  const distance = distanceMeters(position, { lat: site.site_lat, lng: site.site_lng });
  const radius = site.geofence_radius_m;
  const accuracy = position.accuracy ?? 0;
  const uncertain = distance > radius ? distance - accuracy <= radius : accuracy > radius;
  return { distance: Math.round(distance * 10) / 10, within: distance <= radius || uncertain, uncertain };
}

/** Takes "1.4491, 103.7950", as copied from a map. Latitude comes first. */
export function parseCoordinates(text: string): LatLng | null {
  const [, lat, lng] = text.trim().match(/^\(?\s*(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*\)?$/)?.map(Number) ?? [];
  return lat !== undefined && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** The point this many metres due east. */
export function pointEast({ lat, lng }: LatLng, metres: number): LatLng {
  return { lat, lng: lng + metres / (111_194.93 * Math.cos((lat * Math.PI) / 180)) };
}

export const mapsUrl = (lat: number, lng: number) =>
  `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

export const formatDistance = (m: number) =>
  m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
