export type LatLng = { lat: number; lng: number };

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

/** Packages without coordinates have no geofence, so they always pass. */
export function checkGeofence(
  position: LatLng,
  site: { site_lat: number | null; site_lng: number | null; geofence_radius_m: number },
): { distance: number | null; within: boolean } {
  if (site.site_lat === null || site.site_lng === null) return { distance: null, within: true };
  const distance = distanceMeters(position, { lat: site.site_lat, lng: site.site_lng });
  return { distance: Math.round(distance * 10) / 10, within: distance <= site.geofence_radius_m };
}

export const mapsUrl = (lat: number, lng: number) =>
  `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;

export const formatDistance = (m: number) =>
  m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
