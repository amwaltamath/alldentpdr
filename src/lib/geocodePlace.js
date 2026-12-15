/**
 * Turn a ZIP, city, or street address into a point.
 * ZIP codes use the bundled Census centroid file.
 * Street addresses use the free Census geocoder (no key).
 * City names use OpenStreetMap Nominatim (no key).
 */
import { extractZip } from './serviceArea.js';
import { lookupZip } from './zipCentroids.js';

const cache = new Map();
const CACHE_LIMIT = 200;

function remember(key, value) {
  if (cache.size > CACHE_LIMIT) cache.clear();
  cache.set(key, value);
  return value;
}

async function fetchJson(url, headers) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) return null;
  return response.json();
}

async function censusGeocode(query) {
  const url = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${encodeURIComponent(query)}&benchmark=Public_AR_Current&format=json`;
  const data = await fetchJson(url);
  const match = data?.result?.addressMatches?.[0];
  const lat = Number(match?.coordinates?.y);
  const lng = Number(match?.coordinates?.x);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    lat,
    lng,
    label: match.matchedAddress || query,
    source: 'census',
  };
}

async function nominatimGeocode(query) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1&countrycodes=us`;
  const data = await fetchJson(url, {
    'User-Agent': 'AlldentPDR/1.0 (https://alldentpdr.com)',
    Accept: 'application/json',
  });
  const match = Array.isArray(data) ? data[0] : null;
  const lat = Number(match?.lat);
  const lng = Number(match?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const label = match.display_name || match.name || query;
  return { lat, lng, label, source: 'nominatim' };
}

function zipResult(zip) {
  const hit = lookupZip(zip);
  if (!hit) return null;
  return { lat: hit.lat, lng: hit.lng, label: `ZIP ${zip}`, source: 'zip' };
}

/** Geocode an admin-typed city, address, or ZIP. */
export async function geocodePlace(query) {
  const text = String(query || '').trim();
  if (!text) return null;
  const key = text.toLowerCase();
  if (cache.has(key)) return cache.get(key);

  const zip = extractZip(text);
  const zipOnly = /^\d{5}(?:-\d{4})?$/.test(text);
  if (zipOnly) return remember(key, zipResult(zip));

  const hasStreetNumber = /^\d+\s+\S+/.test(text);
  try {
    if (hasStreetNumber) {
      const census = await censusGeocode(text);
      if (census) return remember(key, census);
    } else {
      const place = await nominatimGeocode(text);
      if (place) return remember(key, place);
      const census = await censusGeocode(text);
      if (census) return remember(key, census);
    }
  } catch {
    console.warn('[service-area] Geocoding failed.');
  }
  if (zip) {
    const fromZip = zipResult(zip);
    if (fromZip) return remember(key, fromZip);
  }
  if (hasStreetNumber) {
    try {
      const place = await nominatimGeocode(text);
      if (place) return remember(key, place);
    } catch {
      console.warn('[service-area] Geocoding failed.');
    }
  }
  return remember(key, null);
}

const PLACEHOLDER_LOCATION = /^(website popup lead|popup lead|website)$/i;

/** Text we can geocode from a customer form. Skips placeholder locations. */
export function customerPlaceText(place = {}) {
  const parts = [];
  const address = String(place.address || '').trim();
  const city = String(place.city || '').trim();
  const state = String(place.state || '').trim();
  const zip = String(place.zip || '').trim();
  const location = String(place.location || '').trim();
  if (address) parts.push(address);
  if (city) parts.push(city);
  if (state) parts.push(state);
  if (zip) parts.push(zip);
  if (location && !PLACEHOLDER_LOCATION.test(location)) parts.push(location);
  return parts.join(', ');
}

/**
 * Customer checks prefer the bundled ZIP centroid so a paid key is never required.
 * City-only text falls through to geocodePlace.
 */
export async function geocodeCustomerPlace(place = {}) {
  const zip = extractZip(place.zip)
    || extractZip(place.location)
    || extractZip(place.address)
    || extractZip(`${place.city || ''} ${place.state || ''}`);
  if (zip) {
    const fromZip = zipResult(zip);
    if (fromZip) return { ...fromZip, zip };
  }
  const text = customerPlaceText(place);
  if (!text) return null;
  const found = await geocodePlace(text);
  if (!found) return null;
  return { ...found, zip: zip || extractZip(found.label) || '' };
}
