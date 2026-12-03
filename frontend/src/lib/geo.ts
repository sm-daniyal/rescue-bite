const JNNCE_LAT = 13.9299
const JNNCE_LNG = 75.5681
const EARTH_RADIUS_KM = 6371

function toRad(deg: number): number {
  return (deg * Math.PI) / 180
}

/**
 * Compute straight-line + road-factor distance (km) from JNNCE Campus centroid.
 */
export function calcCampusDistanceKm(lat?: number | null, lng?: number | null): number {
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return 2.1
  }
  const dLat = toRad(lat - JNNCE_LAT)
  const dLng = toRad(lng - JNNCE_LNG)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(JNNCE_LAT)) * Math.cos(toRad(lat)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  // Apply 1.25x road-winding factor over straight-line Haversine
  const roadKm = EARTH_RADIUS_KM * c * 1.25
  return Math.max(0.4, Math.round(roadKm * 10) / 10)
}

/**
 * Estimate two-wheeler round-trip fuel cost in INR (~₹5/km round trip, min ₹6).
 */
export function calcFuelCostInr(distanceKm: number): number {
  return Math.max(6, Math.round(distanceKm * 5))
}
