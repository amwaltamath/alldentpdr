import { createClient } from '@supabase/supabase-js';

function readEnv(name: string): string {
  return String(process.env[name] || import.meta.env[name] || '').trim();
}

/** Supabase auth plus is_portal_admin(). */
export async function requirePortalAdmin(request: Request): Promise<{ ok: true } | { ok: false; response: Response }> {
  const header = request.headers.get('authorization') || '';
  const accessToken = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  const deny = (status: number, error: string) => ({
    ok: false as const,
    response: new Response(JSON.stringify({ error }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  });

  if (!accessToken) return deny(401, 'Sign in as an admin first.');

  const url = readEnv('PUBLIC_SUPABASE_URL');
  const anon = readEnv('PUBLIC_SUPABASE_ANON_KEY');
  if (!url || !anon) return deny(503, 'Admin tools are not configured.');

  const userClient = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });

  const { data: userData, error: userError } = await userClient.auth.getUser(accessToken);
  if (userError || !userData.user) return deny(401, 'Sign in as an admin first.');

  const { data: isAdmin, error: adminError } = await userClient.rpc('is_portal_admin');
  if (adminError || !isAdmin) return deny(403, 'Admin access is required.');

  return { ok: true };
}
