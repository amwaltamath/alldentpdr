import http2 from 'node:http2';
import { createSign } from 'node:crypto';
import { getServiceSupabase } from './supabaseAdmin';

export interface AdminPushNotice {
  title: string;
  body: string;
  url: string;
}

interface ApnsConfig {
  keyId: string;
  teamId: string;
  privateKey: string;
  bundleId: string;
  production: boolean;
}

const DASHBOARD = 'https://www.alldentpdr.com/portal/admin-dashboard';
let cachedJwt = { token: '', exp: 0 };

function readEnv(name: string): string {
  return String(process.env[name] || import.meta.env[name] || '').trim();
}

function normalizePrivateKey(raw: string): string {
  let key = raw.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1);
  }
  key = key.replace(/\\n/g, '\n');
  if (!key.includes('BEGIN PRIVATE KEY')) {
    try {
      const decoded = Buffer.from(key.replace(/\s/g, ''), 'base64').toString('utf8');
      if (decoded.includes('BEGIN PRIVATE KEY')) key = decoded;
    } catch {
      // keep the original value
    }
  }
  return key;
}

function readApnsConfig(): ApnsConfig | null {
  const keyId = readEnv('APNS_KEY_ID');
  const teamId = readEnv('APNS_TEAM_ID');
  const privateKey = readEnv('APNS_PRIVATE_KEY');
  const bundleId = readEnv('APNS_BUNDLE_ID') || 'com.alldentpdr.app';
  const productionRaw = readEnv('APNS_PRODUCTION').toLowerCase();
  const anySet = Boolean(keyId || teamId || privateKey || readEnv('APNS_BUNDLE_ID') || productionRaw);
  if (!keyId || !teamId || !privateKey) {
    if (anySet) console.warn('[admin-push] APNs env is incomplete; skipping');
    return null;
  }
  const production = productionRaw === '1' || productionRaw === 'true' || productionRaw === 'yes';
  return {
    keyId,
    teamId,
    privateKey: normalizePrivateKey(privateKey),
    bundleId,
    production,
  };
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function apnsJwt(config: ApnsConfig): string {
  const now = Math.floor(Date.now() / 1000);
  if (cachedJwt.token && cachedJwt.exp - 60 > now) return cachedJwt.token;
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }));
  const payload = base64url(JSON.stringify({ iss: config.teamId, iat: now }));
  const unsigned = `${header}.${payload}`;
  const signer = createSign('SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign({ key: config.privateKey, dsaEncoding: 'ieee-p1363' });
  const token = `${unsigned}.${signature.toString('base64url')}`;
  cachedJwt = { token, exp: now + 50 * 60 };
  return token;
}

function sendOne(host: string, jwt: string, topic: string, deviceToken: string, body: string): Promise<number> {
  return new Promise((resolve) => {
    const client = http2.connect(`https://${host}`);
    let settled = false;
    const finish = (status: number) => {
      if (settled) return;
      settled = true;
      client.close();
      resolve(status);
    };
    client.on('error', () => finish(0));
    const req = client.request({
      ':method': 'POST',
      ':path': `/3/device/${deviceToken}`,
      authorization: `bearer ${jwt}`,
      'apns-topic': topic,
      'apns-push-type': 'alert',
      'apns-priority': '10',
    });
    req.setTimeout(7000, () => {
      req.close();
      finish(0);
    });
    let status = 0;
    req.on('response', (headers) => {
      status = Number(headers[':status'] || 0);
    });
    req.on('error', () => finish(0));
    req.on('end', () => finish(status));
    req.end(body);
  });
}

async function deliverAdminPush(notice: AdminPushNotice): Promise<void> {
  const config = readApnsConfig();
  if (!config) return;
  const supabase = getServiceSupabase();
  if (!supabase) return;

  const { data, error } = await supabase
    .from('push_devices')
    .select('token')
    .eq('platform', 'ios');
  if (error) {
    console.warn('[admin-push] device lookup failed', error.message);
    return;
  }
  const tokens = (data || []).map((row) => String(row.token || '')).filter(Boolean);
  if (!tokens.length) return;

  const host = config.production ? 'api.push.apple.com' : 'api.sandbox.push.apple.com';
  const jwt = apnsJwt(config);
  const payload = JSON.stringify({
    aps: {
      alert: {
        title: notice.title.slice(0, 120),
        body: notice.body.slice(0, 180),
      },
      sound: 'default',
    },
    url: notice.url || DASHBOARD,
  });

  await Promise.all(tokens.map(async (token) => {
    const status = await sendOne(host, jwt, config.bundleId, token, payload);
    if (status === 410) {
      const { error: deleteError } = await supabase.from('push_devices').delete().eq('token', token);
      if (deleteError) console.warn('[admin-push] prune failed', deleteError.message);
    } else if (status && status !== 200) {
      console.warn('[admin-push] delivery status', status);
    }
  }));
}

/** Never throws. Push failures must not block a lead save or Resend email. */
export async function notifyAdmins(notice: AdminPushNotice): Promise<void> {
  try {
    await Promise.race([
      deliverAdminPush(notice),
      new Promise((resolve) => setTimeout(resolve, 8000)),
    ]);
  } catch (err) {
    console.error('[admin-push]', err instanceof Error ? err.message : 'failed');
  }
}

export function adminRecordUrl(view: string, id = ''): string {
  const url = new URL(DASHBOARD);
  if (view) url.searchParams.set('view', view);
  if (id) url.searchParams.set('id', id);
  return url.toString();
}
