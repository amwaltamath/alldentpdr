export const prerender = false;

import type { APIRoute } from 'astro';
import { createClient } from '@supabase/supabase-js';
import { getServiceSupabase } from '../../../lib/supabaseAdmin';

function readEnv(name: string): string {
  return String(process.env[name] || import.meta.env[name] || '').trim();
}

export const POST: APIRoute = async ({ request }) => {
  const header = request.headers.get('authorization') || '';
  const accessToken = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (!accessToken) {
    return new Response(JSON.stringify({ error: 'Sign in as an admin first.' }), { status: 401 });
  }

  let body: { token?: string; platform?: string };
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid request body' }), { status: 400 });
  }

  const token = String(body.token || '').replace(/\s+/g, '');
  const platform = String(body.platform || 'ios').toLowerCase();
  if (!/^[a-fA-F0-9]{32,256}$/.test(token)) {
    return new Response(JSON.stringify({ error: 'Invalid device token' }), { status: 422 });
  }
  if (platform !== 'ios' && platform !== 'android') {
    return new Response(JSON.stringify({ error: 'Unsupported platform' }), { status: 422 });
  }

  const url = readEnv('PUBLIC_SUPABASE_URL');
  const anon = readEnv('PUBLIC_SUPABASE_ANON_KEY');
  const admin = getServiceSupabase();
  if (!url || !anon || !admin) {
    return new Response(JSON.stringify({ error: 'Push registration is not configured.' }), { status: 503 });
  }

  const userClient = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });

  const { data: userData, error: userError } = await userClient.auth.getUser(accessToken);
  if (userError || !userData.user) {
    return new Response(JSON.stringify({ error: 'Sign in as an admin first.' }), { status: 401 });
  }

  const { data: isAdmin, error: adminError } = await userClient.rpc('is_portal_admin');
  if (adminError || !isAdmin) {
    return new Response(JSON.stringify({ error: 'Admin access is required.' }), { status: 403 });
  }

  const now = new Date().toISOString();
  const { error } = await admin.from('push_devices').upsert(
    { token, platform, last_seen: now },
    { onConflict: 'token' },
  );
  if (error) {
    console.error('[push/register]', error.message);
    return new Response(JSON.stringify({ error: 'Could not save this device.' }), { status: 500 });
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200 });
};
