/** Distance and service-area checks. No network and no database. */

export const DEFAULT_RADIUS_MILES = 25;

const EARTH_RADIUS_MILES = 3958.7613;

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance in miles. */
export function haversineMiles(lat1, lng1, lat2, lng2) {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** First 5-digit ZIP in a string, or ''. */
export function normalizeZip(value) {
  const match = String(value ?? '').match(/(\d{5})/);
  return match ? match[1] : '';
}

export function extractZip(value) {
  return normalizeZip(value);
}

/** Unique 5-digit ZIPs from a string, array, or comma/newline list. */
export function normalizeAllowedZips(value) {
  const raw = Array.isArray(value) ? value.join(' ') : String(value ?? '');
  return [...new Set(raw.match(/\d{5}/g) || [])];
}

function areaLabel(area) {
  const label = String(area?.label || '').trim();
  return label || 'our current';
}

function normalizeArea(area) {
  const radius = Number(area?.radiusMiles ?? area?.radius_miles ?? DEFAULT_RADIUS_MILES);
  return {
    id: area?.id || null,
    label: areaLabel(area),
    centerLat: Number(area?.centerLat ?? area?.center_lat),
    centerLng: Number(area?.centerLng ?? area?.center_lng),
    radiusMiles: Number.isFinite(radius) && radius > 0 ? radius : DEFAULT_RADIUS_MILES,
    allowedZips: normalizeAllowedZips(area?.allowedZips ?? area?.allowed_zips),
    active: area?.active !== false,
  };
}

function finiteCoord(value, max) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= max ? number : null;
}

/**
 * Decide whether a customer is inside an active service area.
 * When enforcement is off, or no area is active, everyone is allowed.
 */
export function checkServiceArea({
  enforcementEnabled = false,
  areas = [],
  lat = null,
  lng = null,
  zip = '',
} = {}) {
  const active = (areas || [])
    .filter((area) => area && area.active !== false)
    .map(normalizeArea)
    .filter((area) => Number.isFinite(area.centerLat) && Number.isFinite(area.centerLng));

  if (!enforcementEnabled || active.length === 0) {
    return {
      enforced: false,
      inArea: true,
      status: 'open',
      label: null,
      areaId: null,
      miles: null,
      via: 'open',
    };
  }

  const normalizedZip = normalizeZip(zip);
  if (normalizedZip) {
    const listed = active.find((area) => area.allowedZips.includes(normalizedZip));
    if (listed) {
      return {
        enforced: true,
        inArea: true,
        status: 'in_area',
        label: listed.label,
        areaId: listed.id,
        miles: null,
        via: 'zip_list',
      };
    }
  }

  const latitude = finiteCoord(lat, 90);
  const longitude = finiteCoord(lng, 180);
  const fallbackLabel = active[0].label;

  if (latitude == null || longitude == null) {
    return {
      enforced: true,
      inArea: false,
      status: 'out_of_area',
      label: fallbackLabel,
      areaId: null,
      miles: null,
      via: 'unlocated',
    };
  }

  let containing = null;
  let closest = null;
  for (const area of active) {
    const miles = haversineMiles(latitude, longitude, area.centerLat, area.centerLng);
    if (!closest || miles < closest.miles) closest = { area, miles };
    if (miles <= area.radiusMiles && (!containing || miles < containing.miles)) {
      containing = { area, miles };
    }
  }

  if (containing) {
    return {
      enforced: true,
      inArea: true,
      status: 'in_area',
      label: containing.area.label,
      areaId: containing.area.id,
      miles: containing.miles,
      via: 'radius',
    };
  }

  return {
    enforced: true,
    inArea: false,
    status: 'out_of_area',
    label: closest?.area.label || fallbackLabel,
    areaId: null,
    miles: closest?.miles ?? null,
    via: 'radius',
  };
}

export function outOfAreaMessage(label) {
  const name = String(label || '').trim() || 'our current';
  return `We're currently serving the ${name} area. Leave your info and we'll let you know when we're near you.`;
}
