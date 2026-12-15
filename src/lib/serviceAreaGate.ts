import type { SupabaseClient } from '@supabase/supabase-js';
import { geocodeCustomerPlace } from './geocodePlace.js';
import { checkServiceArea, outOfAreaMessage } from './serviceArea.js';
import { getAnonSupabase, getServiceSupabase } from './supabaseAdmin';

interface AreaCheck {
  enforced: boolean;
  inArea: boolean;
  status: 'open' | 'in_area' | 'out_of_area';
  label: string | null;
  areaId: string | null;
  miles: number | null;
  via: string;
}

export interface CustomerPlace {
  zip?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  location?: string | null;
}

export interface AreaDecision extends AreaCheck {
  message: string | null;
  zip: string | null;
  lat: number | null;
  lng: number | null;
}

const OPEN_DECISION: AreaDecision = {
  enforced: false,
  inArea: true,
  status: 'open',
  label: null,
  areaId: null,
  miles: null,
  via: 'open',
  message: null,
  zip: null,
  lat: null,
  lng: null,
};

const AREA_COLUMNS = [
  'area_status',
  'area_label',
  'service_area_id',
  'is_waitlist',
  'customer_zip',
  'customer_lat',
  'customer_lng',
];

let warnedMissingSchema = false;

export function isMissingServiceAreaSchema(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  if (code === '42P01' || code === 'PGRST205') return true;
  if ((msg.includes('service_area') || msg.includes('area_status') || msg.includes('is_waitlist'))
    && (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('could not find'))) {
    return true;
  }
  return false;
}

export function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  if (code === 'PGRST204' || code === '42703') return true;
  return msg.includes('schema cache') || (msg.includes('column') && msg.includes('does not exist'));
}

function warnMissing(message: string) {
  if (warnedMissingSchema) return;
  warnedMissingSchema = true;
  console.warn(message);
}

function client(): SupabaseClient | null {
  return getServiceSupabase() || getAnonSupabase();
}

async function loadAreas(supabase: SupabaseClient): Promise<{ enforced: boolean; areas: Record<string, unknown>[] }> {
  const settings = await supabase
    .from('service_area_settings')
    .select('enforcement_enabled')
    .eq('id', 1)
    .maybeSingle();

  if (settings.error) {
    if (isMissingServiceAreaSchema(settings.error)) {
      warnMissing('[service-area] service_area_settings is not available yet. Enforcement is off until Drew runs supabase/service-area-migration.sql.');
    } else {
      console.warn('[service-area] Could not read settings. Enforcement is off.', settings.error.message);
    }
    return { enforced: false, areas: [] };
  }

  if (!settings.data?.enforcement_enabled) return { enforced: false, areas: [] };

  const areas = await supabase
    .from('service_areas')
    .select('id, label, center_lat, center_lng, radius_miles, active, allowed_zips');

  if (areas.error) {
    if (isMissingServiceAreaSchema(areas.error)) {
      warnMissing('[service-area] service_areas is not available yet. Enforcement is off until Drew runs supabase/service-area-migration.sql.');
    } else {
      console.warn('[service-area] Could not read service areas. Enforcement is off.', areas.error.message);
    }
    return { enforced: false, areas: [] };
  }

  return { enforced: true, areas: areas.data || [] };
}

function toDecision(
  result: AreaCheck,
  geo: { lat?: number; lng?: number; zip?: string } | null,
): AreaDecision {
  return {
    ...result,
    message: result.enforced && !result.inArea ? outOfAreaMessage(result.label) : null,
    zip: geo?.zip || null,
    lat: geo?.lat ?? null,
    lng: geo?.lng ?? null,
  };
}

/** Server-side decision from the customer's address or ZIP. Device GPS is not accepted here. */
export async function decideServiceArea(place: CustomerPlace): Promise<AreaDecision> {
  const supabase = client();
  if (!supabase) {
    warnMissing('[service-area] Supabase is not configured. Enforcement is off.');
    return { ...OPEN_DECISION };
  }

  try {
    const policy = await loadAreas(supabase);
    if (!policy.enforced) return { ...OPEN_DECISION };
    const geo = await geocodeCustomerPlace(place);
    const result = checkServiceArea({
      enforcementEnabled: true,
      areas: policy.areas,
      lat: geo?.lat ?? null,
      lng: geo?.lng ?? null,
      zip: geo?.zip || place.zip || '',
    }) as AreaCheck;
    return toDecision(result, geo);
  } catch (err) {
    console.warn('[service-area] Area check failed. Enforcement is off.', err);
    return { ...OPEN_DECISION };
  }
}

/** Early hint from the device. Never use this as the only check before saving a lead. */
export async function hintFromDevice(lat: number, lng: number): Promise<AreaDecision> {
  const supabase = client();
  if (!supabase) return { ...OPEN_DECISION };
  try {
    const policy = await loadAreas(supabase);
    const result = checkServiceArea({
      enforcementEnabled: policy.enforced,
      areas: policy.areas,
      lat,
      lng,
    }) as AreaCheck;
    return toDecision(result, { lat, lng });
  } catch (err) {
    console.warn('[service-area] Location hint failed.', err);
    return { ...OPEN_DECISION };
  }
}

export function areaColumns(decision: AreaDecision): Record<string, unknown> {
  if (!decision.enforced) return {};
  return {
    area_status: decision.inArea ? 'in_area' : 'out_of_area',
    area_label: decision.label,
    service_area_id: decision.areaId,
    is_waitlist: !decision.inArea,
    customer_zip: decision.zip,
    customer_lat: decision.lat,
    customer_lng: decision.lng,
  };
}

export interface LeadInsertResult {
  error: { message?: string; code?: string } | null;
  failOpen: boolean;
  saved: boolean;
}

/**
 * Insert a lead. If the area columns are not in the database yet, save the
 * lead the old way and report failOpen so callers still send the normal alerts.
 */
export async function insertLead(
  supabase: SupabaseClient,
  row: Record<string, unknown>,
): Promise<LeadInsertResult> {
  const first = await supabase.from('leads').insert(row);
  if (!first.error) return { error: null, failOpen: false, saved: true };
  if (!isMissingColumnError(first.error)) {
    console.error('[service-area] Lead insert error:', first.error.message);
    return { error: first.error, failOpen: false, saved: false };
  }

  warnMissing('[service-area] Lead area columns are missing. Run supabase/service-area-migration.sql. Saving this lead the same way as before.');
  const plain: Record<string, unknown> = { ...row };
  for (const key of AREA_COLUMNS) delete plain[key];
  if (plain.status === 'Waitlist') plain.status = 'New';
  const second = await supabase.from('leads').insert(plain);
  if (second.error) {
    console.error('[service-area] Lead insert error:', second.error.message);
    return { error: second.error, failOpen: true, saved: false };
  }
  return { error: null, failOpen: true, saved: true };
}

export function shouldHoldForArea(decision: AreaDecision, saved: LeadInsertResult): boolean {
  return decision.enforced && !decision.inArea && !saved.failOpen;
}
