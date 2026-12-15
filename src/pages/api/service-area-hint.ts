export const prerender = false;

import type { APIRoute } from 'astro';
import { hintFromDevice } from '../../lib/serviceAreaGate';
import { isRateLimited } from '../../lib/spam-guard';

/** Optional early hint from the device. The form submit still checks the address on the server. */
export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (isRateLimited(`area-hint:${clientAddress}`, 30, 10 * 60 * 1000)) {
    return new Response(JSON.stringify({ enforced: false, inArea: true, hint: true }), { status: 200 });
  }

  let body: { lat?: unknown; lng?: unknown };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid request body' }), { status: 400 });
  }

  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return new Response(JSON.stringify({ error: 'Location was not usable.' }), { status: 422 });
  }

  const decision = await hintFromDevice(lat, lng);
  return new Response(JSON.stringify({
    hint: true,
    enforced: decision.enforced,
    inArea: decision.inArea,
    label: decision.label,
    message: decision.message,
  }), { status: 200 });
};
