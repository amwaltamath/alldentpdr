export const prerender = false;

import type { APIRoute } from 'astro';
import { geocodePlace } from '../../lib/geocodePlace.js';
import { requirePortalAdmin } from '../../lib/requireAdmin';
import { isRateLimited } from '../../lib/spam-guard';

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const admin = await requirePortalAdmin(request);
  if (!admin.ok) return admin.response;

  if (isRateLimited(`geocode:${clientAddress}`, 40, 10 * 60 * 1000)) {
    return new Response(JSON.stringify({ error: 'Too many lookups. Wait a minute and try again.' }), { status: 429 });
  }

  let body: { query?: string };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid request body' }), { status: 400 });
  }

  const query = String(body.query || '').trim();
  if (query.length < 3) {
    return new Response(JSON.stringify({ error: 'Type a city, address, or ZIP code.' }), { status: 422 });
  }

  const place = await geocodePlace(query);
  if (!place) {
    return new Response(JSON.stringify({ error: 'We could not find that place. Try a ZIP code.' }), { status: 404 });
  }

  return new Response(JSON.stringify({
    ok: true,
    lat: place.lat,
    lng: place.lng,
    label: place.label,
    source: place.source,
  }), { status: 200 });
};
