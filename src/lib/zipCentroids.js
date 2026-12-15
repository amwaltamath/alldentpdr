/**
 * US ZIP Code Tabulation Area centroids from the US Census Bureau
 * 2024 Gazetteer (public domain). Rounded to 4 decimal places.
 * Used to check a customer's ZIP without a paid geocoding key.
 */
import centroids from '../data/zip-centroids.json' with { type: 'json' };
import { normalizeZip } from './serviceArea.js';

export function lookupZip(value) {
  const zip = normalizeZip(value);
  if (!zip) return null;
  const pair = centroids[zip];
  if (!pair) return null;
  return { lat: pair[0], lng: pair[1] };
}
