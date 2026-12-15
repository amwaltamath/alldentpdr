import { isSupabaseEnabled, supabase } from './supabaseClient';
import { normalizeAllowedZips } from '../../lib/serviceArea';

const VEHICLES_KEY = 'alldentpdr_vehicles';
const SESSION_KEY = 'alldentpdr_portal_session';
const PRICING_KEY = 'alldentpdr_pricing_v1';

function parseJson(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function parseJobNotes(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  return [];
}

function mapRemoteVehicle(item) {
  return {
    id: item.id,
    customerName: item.customer_name,
    email: item.email,
    phone: item.phone || '',
    homePhone: item.home_phone || '',
    address: item.address || '',
    city: item.city || '',
    state: item.state || '',
    zip: item.zip || '',
    howHeardAboutUs: item.how_heard || item.how_heard_about_us || '',
    insuranceCompany: item.insurance_company || '',
    deductible: item.deductible || '',
    claimNumber: item.claim_number || '',
    year: item.year,
    make: item.make,
    model: item.model,
    vin: item.vin || '',
    color: item.color || '',
    plate: item.plate,
    status: item.status,
    notes: item.notes || '',
    jobNotes: parseJobNotes(item.job_notes),
    notificationsEnabled: Boolean(item.notifications_enabled),
    notificationChannel: item.notification_channel || 'email',
    directionToPaySigned: Boolean(item.direction_to_pay_signed),
    repairAuthSigned: Boolean(item.repair_auth_signed),
    insuranceAuthName: item.insurance_auth_name || '',
    signatureName: item.signature_name || '',
    signedAt: item.signed_at || null,
    releaseFormData: item.release_form_data || null,
    lastNotifiedAt: item.last_notified_at || null,
    createdAt: item.created_at,
    updatedAt: item.updated_at
  };
}

function getLocalVehicles() {
  if (typeof window === 'undefined') return [];
  return parseJson(localStorage.getItem(VEHICLES_KEY) || '[]', []);
}

function saveLocalVehicles(vehicles) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(VEHICLES_KEY, JSON.stringify(vehicles));
}

function normalizeLocalVehicle(vehicle) {
  return {
    ...vehicle,
    notificationsEnabled: Boolean(vehicle.notificationsEnabled),
    notificationChannel: vehicle.notificationChannel || 'email'
  };
}

function buildVehicleRecord(vehicle) {
  const now = new Date().toISOString();
  const id = `AD-${Date.now().toString().slice(-6)}`;
  return {
    id,
    customerName: vehicle.customerName.trim(),
    email: vehicle.email.trim().toLowerCase(),
    phone: (vehicle.phone || '').trim(),
    homePhone: (vehicle.homePhone || '').trim(),
    address: (vehicle.address || '').trim(),
    city: (vehicle.city || '').trim(),
    state: (vehicle.state || '').trim().toUpperCase(),
    zip: (vehicle.zip || '').trim(),
    howHeardAboutUs: (vehicle.howHeardAboutUs || '').trim(),
    insuranceCompany: (vehicle.insuranceCompany || '').trim(),
    deductible: (vehicle.deductible || '').trim(),
    claimNumber: (vehicle.claimNumber || '').trim(),
    year: vehicle.year.trim(),
    make: vehicle.make.trim(),
    model: vehicle.model.trim(),
    vin: (vehicle.vin || '').trim().toUpperCase(),
    color: (vehicle.color || '').trim(),
    plate: vehicle.plate.trim().toUpperCase(),
    status: vehicle.status || 'Registered',
    notes: (vehicle.notes || '').trim(),
    notificationsEnabled: Boolean(vehicle.notificationsEnabled),
    notificationChannel: vehicle.notificationChannel || 'email',
    createdAt: now,
    updatedAt: now
  };
}

function mapRemotePayload(vehicle) {
  return {
    id: vehicle.id,
    customer_name: vehicle.customerName,
    email: vehicle.email,
    phone: vehicle.phone,
    home_phone: vehicle.homePhone,
    address: vehicle.address,
    city: vehicle.city,
    state: vehicle.state,
    zip: vehicle.zip,
    how_heard_about_us: vehicle.howHeardAboutUs,
    insurance_company: vehicle.insuranceCompany,
    deductible: vehicle.deductible,
    claim_number: vehicle.claimNumber,
    year: vehicle.year,
    make: vehicle.make,
    model: vehicle.model,
    vin: vehicle.vin,
    color: vehicle.color,
    plate: vehicle.plate,
    status: vehicle.status,
    notes: vehicle.notes,
    notifications_enabled: vehicle.notificationsEnabled,
    notification_channel: vehicle.notificationChannel,
    created_at: vehicle.createdAt,
    updated_at: vehicle.updatedAt
  };
}

export function isRemotePortalEnabled() {
  return isSupabaseEnabled();
}

export async function signInRemoteAdmin(email, password) {
  if (!isSupabaseEnabled()) {
    return { user: null };
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password
  });

  if (error) throw error;
  return data;
}

export async function signOutRemoteAdmin() {
  if (!isSupabaseEnabled()) return;
  await supabase.auth.signOut();
}

export async function getRemoteAuthUser() {
  if (!isSupabaseEnabled()) return null;
  const { data, error } = await supabase.auth.getUser();
  if (error) return null;
  return data.user || null;
}

export async function isRemoteAdmin() {
  if (!isSupabaseEnabled()) return false;
  const { data, error } = await supabase.rpc('is_portal_admin');
  if (error) return false;
  return Boolean(data);
}

export async function isRemoteVendor() {
  if (!isSupabaseEnabled()) return false;
  const { data, error } = await supabase.rpc('is_portal_vendor');
  if (error) return false;
  return Boolean(data);
}

export async function getVehicles() {
  if (isSupabaseEnabled()) {
    const { data, error } = await supabase
      .from('vehicle_jobs')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw error;
    return (data || []).map(mapRemoteVehicle);
  }

  return getLocalVehicles().map(normalizeLocalVehicle);
}

export async function getVehicleById(id) {
  if (isSupabaseEnabled()) {
    const { data, error } = await supabase
      .from('vehicle_jobs')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    return data ? mapRemoteVehicle(data) : null;
  }

  return getLocalVehicles().find((item) => item.id === id) || null;
}

export async function registerVehicle(vehicle) {
  const clean = buildVehicleRecord(vehicle);

  if (isSupabaseEnabled()) {
    const { data, error } = await supabase
      .from('vehicle_jobs')
      .insert(mapRemotePayload(clean))
      .select('*')
      .single();

    if (error) throw error;
    return mapRemoteVehicle(data);
  }

  const list = getLocalVehicles();
  list.unshift(clean);
  saveLocalVehicles(list);
  return clean;
}

export async function updateVehicle(id, updates) {
  const nextUpdates = {
    ...updates,
    updatedAt: new Date().toISOString()
  };

  if (isSupabaseEnabled()) {
    const remoteUpdates = {};
    if (nextUpdates.status !== undefined) remoteUpdates.status = nextUpdates.status;
    if (nextUpdates.notes !== undefined) remoteUpdates.notes = nextUpdates.notes;
    if (nextUpdates.jobNotes !== undefined) remoteUpdates.job_notes = nextUpdates.jobNotes;
    if (nextUpdates.notificationsEnabled !== undefined) remoteUpdates.notifications_enabled = Boolean(nextUpdates.notificationsEnabled);
    if (nextUpdates.notificationChannel !== undefined) remoteUpdates.notification_channel = nextUpdates.notificationChannel;
    if (nextUpdates.lastNotifiedAt !== undefined) remoteUpdates.last_notified_at = nextUpdates.lastNotifiedAt;
    if (nextUpdates.releaseFormData !== undefined) remoteUpdates.release_form_data = nextUpdates.releaseFormData;
    remoteUpdates.updated_at = nextUpdates.updatedAt;

    const { data, error } = await supabase
      .from('vehicle_jobs')
      .update(remoteUpdates)
      .eq('id', id)
      .select('*')
      .single();

    if (error) throw error;
    return mapRemoteVehicle(data);
  }

  const list = getLocalVehicles();
  const next = list.map((item) => {
    if (item.id !== id) return item;
    return {
      ...item,
      ...nextUpdates
    };
  });
  saveLocalVehicles(next);
  return next.find((item) => item.id === id) || null;
}

export async function updateVehicleStatus(id, status) {
  return updateVehicle(id, { status, lastNotifiedAt: new Date().toISOString() });
}

export async function appendJobNote(jobId, { body, visibility, author, notifiedAt = null }) {
  const trimmed = String(body || '').trim();
  if (!trimmed) throw new Error('Note cannot be empty');

  const current = await getVehicleById(jobId);
  if (!current) throw new Error('Job not found');

  const note = {
    id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    body: trimmed,
    visibility: visibility === 'customer' ? 'customer' : 'internal',
    author: String(author || 'Staff').trim() || 'Staff',
    createdAt: new Date().toISOString(),
    notifiedAt: notifiedAt || null,
  };

  const jobNotes = [...(current.jobNotes || []), note];
  return updateVehicle(jobId, { jobNotes });
}

export async function markJobNoteNotified(jobId, noteId) {
  const current = await getVehicleById(jobId);
  if (!current) throw new Error('Job not found');

  const jobNotes = (current.jobNotes || []).map((note) =>
    note.id === noteId ? { ...note, notifiedAt: new Date().toISOString() } : note
  );

  return updateVehicle(jobId, {
    jobNotes,
    lastNotifiedAt: new Date().toISOString(),
  });
}

export async function saveReleaseForm(id, releaseData) {
  return updateVehicle(id, { releaseFormData: releaseData });
}

export async function deleteVehicle(id) {
  if (isSupabaseEnabled()) {
    const { error } = await supabase
      .from('vehicle_jobs')
      .delete()
      .eq('id', id);

    if (error) throw error;
    return;
  }

  const list = getLocalVehicles().filter((item) => item.id !== id);
  saveLocalVehicles(list);
}

export async function getLeads() {
  if (!isSupabaseEnabled()) return [];
  const { data, error } = await supabase
    .from('leads')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function updateLeadStatus(id, status) {
  if (!isSupabaseEnabled()) return;
  const { error } = await supabase
    .from('leads')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

export async function deleteLead(id) {
  if (!isSupabaseEnabled()) return;
  const { error } = await supabase
    .from('leads')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

export function isServiceAreaSchemaMissing(error) {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();
  return code === '42P01' || code === 'PGRST205'
    || (msg.includes('service_area') && (msg.includes('does not exist') || msg.includes('schema cache') || msg.includes('could not find')));
}

export async function getServiceAreaSettings() {
  if (!isSupabaseEnabled()) return { enforcement_enabled: false };
  const { data, error } = await supabase
    .from('service_area_settings')
    .select('id, enforcement_enabled, updated_at')
    .eq('id', 1)
    .maybeSingle();
  if (error) throw error;
  return data || { id: 1, enforcement_enabled: false };
}

export async function setServiceAreaEnforcement(enabled) {
  if (!isSupabaseEnabled()) throw new Error('Supabase is not configured.');
  const { error } = await supabase
    .from('service_area_settings')
    .upsert({
      id: 1,
      enforcement_enabled: Boolean(enabled),
      updated_at: new Date().toISOString(),
    });
  if (error) throw error;
}

export async function getServiceAreas() {
  if (!isSupabaseEnabled()) return [];
  const { data, error } = await supabase
    .from('service_areas')
    .select('id, label, center_lat, center_lng, radius_miles, active, allowed_zips, created_at, updated_at')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveServiceArea(area) {
  if (!isSupabaseEnabled()) throw new Error('Supabase is not configured.');
  const radius = Number(area.radiusMiles);
  const row = {
    label: String(area.label || '').trim(),
    center_lat: Number(area.centerLat),
    center_lng: Number(area.centerLng),
    radius_miles: Number.isFinite(radius) && radius > 0 ? radius : 25,
    active: area.active !== false,
    allowed_zips: normalizeAllowedZips(area.allowedZips),
    updated_at: new Date().toISOString(),
  };
  const query = area.id
    ? supabase.from('service_areas').update(row).eq('id', area.id).select('*').single()
    : supabase.from('service_areas').insert(row).select('*').single();
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function deleteServiceArea(id) {
  if (!isSupabaseEnabled()) return;
  const { error } = await supabase.from('service_areas').delete().eq('id', id);
  if (error) throw error;
}

export function subscribeLeadChanges(onChange) {
  if (!isSupabaseEnabled()) return () => {};
  const channel = supabase
    .channel('admin-leads')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'leads' }, onChange)
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

// ===== Chat (admin) =====

export async function getChatConversations() {
  if (!isSupabaseEnabled()) return [];
  const { data, error } = await supabase
    .from('chat_conversations')
    .select('*')
    .order('last_message_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function getChatMessages(conversationId) {
  if (!isSupabaseEnabled() || !conversationId) return [];
  const { data, error } = await supabase
    .from('chat_messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function sendChatReply(conversationId, body, senderName) {
  if (!isSupabaseEnabled() || !conversationId) return;
  const { error } = await supabase.rpc('chat_admin_reply', {
    p_conversation_id: conversationId,
    p_body: body,
    p_sender_name: senderName || null
  });
  if (error) throw error;
}

export async function markChatRead(conversationId) {
  if (!isSupabaseEnabled() || !conversationId) return;
  const { error } = await supabase.rpc('chat_admin_mark_read', {
    p_conversation_id: conversationId
  });
  if (error) throw error;
}

export function subscribeChatChanges(onChange) {
  if (!isSupabaseEnabled()) return () => {};
  const channel = supabase
    .channel('admin-chat')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_conversations' }, onChange)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, onChange)
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}

export function setSession(session) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function getSession() {
  if (typeof window === 'undefined') return null;
  return parseJson(localStorage.getItem(SESSION_KEY) || 'null', null);
}

export function clearSession() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(SESSION_KEY);
}

export async function findCustomerVehicle(email, plate) {
  const cleanEmail = email.trim().toLowerCase();
  const cleanPlate = plate.trim().toUpperCase();

  if (isSupabaseEnabled()) {
    const { data, error } = await supabase.rpc('customer_lookup_vehicle', {
      p_email: cleanEmail,
      p_plate: cleanPlate
    });

    if (error) throw error;
    if (!data || !data.length) return null;
    return mapRemoteVehicle(data[0]);
  }

  return getLocalVehicles().find((item) => item.email === cleanEmail && item.plate === cleanPlate) || null;
}

export async function getCustomerVehicleStatus(email, plate) {
  return findCustomerVehicle(email, plate);
}

export async function registerVehiclePublic(data) {
  if (isSupabaseEnabled()) {
    const { data: result, error } = await supabase.rpc('register_vehicle_public', {
      p_customer_name:           data.customerName,
      p_email:                   data.email,
      p_phone:                   data.phone            || '',
      p_address:                 data.address          || '',
      p_city:                    data.city             || '',
      p_state:                   data.state            || '',
      p_zip:                     data.zip              || '',
      p_home_phone:              data.homePhone        || '',
      p_how_heard:               data.howHeard         || '',
      p_year:                    data.year,
      p_make:                    data.make,
      p_model:                   data.model,
      p_plate:                   data.plate,
      p_vin:                     data.vin              || '',
      p_color:                   data.color            || '',
      p_insurance_company:       data.insuranceCompany || '',
      p_deductible:              data.deductible       || '',
      p_claim_number:            data.claimNumber      || '',
      p_notes:                   data.notes            || '',
      p_direction_to_pay_signed: Boolean(data.directionToPaySigned),
      p_repair_auth_signed:      Boolean(data.repairAuthSigned),
      p_insurance_auth_name:     data.insuranceAuthName || '',
      p_signature_name:          data.signatureName    || '',
      p_signed_at:               data.signedAt         || new Date().toISOString(),
      p_requires_loaner:         Boolean(data.requiresLoaner),
      p_dl_number:               data.dlNumber         || '',
      p_dl_state:                data.dlState          || '',
      p_dl_expiration:           data.dlExpiration     || '',
      p_loaner_agreement_signed: Boolean(data.loanerAgreementSigned),
    });
    if (error) throw error;
    return result;
  }

  // Local fallback
  const id = `AD-${Date.now().toString().slice(-6)}`;
  const now = new Date().toISOString();
  const list = typeof window !== 'undefined'
    ? JSON.parse(localStorage.getItem('alldentpdr_vehicles') || '[]')
    : [];
  list.unshift({ id, ...data, status: 'Registered', createdAt: now, updatedAt: now });
  if (typeof window !== 'undefined') {
    localStorage.setItem('alldentpdr_vehicles', JSON.stringify(list));
  }
  return id;
}

/* ============================================================
   Pricing Matrix (per-tier � panel � size) � local-only for now
   ============================================================ */
export function getPricing() {
  if (typeof window === 'undefined') return null;
  return parseJson(localStorage.getItem(PRICING_KEY) || 'null', null);
}

export function savePricing(pricing) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(PRICING_KEY, JSON.stringify(pricing));
}

/* ============================================================
   Leads (contact form submissions with ad attribution)
   ============================================================ */

function mapRemoteLead(item) {
  return {
    id: item.id,
    name: item.name,
    email: item.email,
    phone: item.phone || '',
    location: item.location || '',
    vehicle: item.vehicle || '',
    message: item.message,
    status: item.status || 'New',
    utmSource: item.utm_source || '',
    utmMedium: item.utm_medium || '',
    utmCampaign: item.utm_campaign || '',
    utmContent: item.utm_content || '',
    utmTerm: item.utm_term || '',
    referrer: item.referrer || '',
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  };
}

export async function updateLead(id, updates) {
  if (isSupabaseEnabled()) {
    const payload = { updated_at: new Date().toISOString() };
    if (updates.status) payload.status = updates.status;
    const { error } = await supabase.from('leads').update(payload).eq('id', id);
    if (error) throw error;
  }
}

export async function getVendors() {
  if (!isSupabaseEnabled()) return [];
  const { data, error } = await supabase
    .from('vendors')
    .select('*')
    .order('company_name', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveVendor(vendor) {
  if (!isSupabaseEnabled()) throw new Error('Supabase is not configured.');
  const payload = {
    company_name: vendor.companyName.trim(),
    contact_name: vendor.contactName.trim() || null,
    email: vendor.email.trim().toLowerCase(),
    phone: vendor.phone.trim() || null,
    city: vendor.city.trim() || null,
    notes: vendor.notes.trim() || null,
    active: vendor.active !== false,
  };
  const query = vendor.id
    ? supabase.from('vendors').update(payload).eq('id', vendor.id).select('*').single()
    : supabase.from('vendors').insert(payload).select('*').single();
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

export async function setVendorActive(id, active) {
  if (!isSupabaseEnabled()) return;
  const { error } = await supabase.from('vendors').update({ active }).eq('id', id);
  if (error) throw error;
}

export async function assignLeadToVendor(id, vendorId) {
  if (!isSupabaseEnabled()) return;
  const assigned = Boolean(vendorId);
  const { error } = await supabase
    .from('leads')
    .update({
      assigned_vendor_id: assigned ? vendorId : null,
      assignment_status: assigned ? 'offered' : null,
      assignment_note: null,
      vendor_response_note: null,
      assigned_at: assigned ? new Date().toISOString() : null,
      status: assigned ? 'Referred' : 'New',
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);
  if (error) throw error;
}

export async function getVendorLeads() {
  if (!isSupabaseEnabled()) return [];
  const { data, error } = await supabase
    .from('vendor_assigned_leads')
    .select('*')
    .order('assigned_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function respondToVendorLead(id, status, note = '') {
  if (!isSupabaseEnabled()) return;
  const { error } = await supabase.rpc('vendor_respond_to_lead', {
    p_lead_id: id,
    p_status: status,
    p_note: note || null,
  });
  if (error) throw error;
}

/* ============================================================
   Our Work / Projects gallery
   ============================================================ */

const PROJECT_PHOTOS_BUCKET = 'project-photos';

function mapRemoteProject(item) {
  const images = (item.project_images || [])
    .slice()
    .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0) || String(a.created_at).localeCompare(String(b.created_at)));

  return {
    id: item.id,
    title: item.title,
    description: item.description || '',
    vehicle: item.vehicle || '',
    category: item.category || '',
    imageUrl: item.image_url || '',
    beforeUrl: item.before_url || '',
    displayOrder: item.display_order ?? 0,
    isPublished: Boolean(item.is_published),
    createdAt: item.created_at,
    updatedAt: item.updated_at,
    images: images.map((img) => ({
      id: img.id,
      projectId: img.project_id,
      imageUrl: img.image_url,
      displayOrder: img.display_order ?? 0,
      createdAt: img.created_at,
    })),
  };
}

function mapProjectPayload(payload) {
  const row = {};
  if (payload.title !== undefined) row.title = payload.title;
  if (payload.description !== undefined) row.description = payload.description;
  if (payload.vehicle !== undefined) row.vehicle = payload.vehicle;
  if (payload.category !== undefined) row.category = payload.category;
  if (payload.displayOrder !== undefined) row.display_order = payload.displayOrder;
  if (payload.isPublished !== undefined) row.is_published = Boolean(payload.isPublished);
  if (payload.imageUrl !== undefined) row.image_url = payload.imageUrl;
  if (payload.beforeUrl !== undefined) row.before_url = payload.beforeUrl;
  row.updated_at = new Date().toISOString();
  return row;
}

function getProjectPhotoStoragePath(projectId, fileName) {
  return `${projectId}/${fileName}`;
}

function getStoragePathFromPublicUrl(url) {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${PROJECT_PHOTOS_BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  return decodeURIComponent(url.slice(idx + marker.length));
}

export async function getProjects() {
  if (!isSupabaseEnabled()) return [];
  const { data, error } = await supabase
    .from('projects')
    .select('*, project_images(id, project_id, image_url, display_order, created_at)')
    .order('display_order', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(mapRemoteProject);
}

export async function createProject(payload) {
  if (!isSupabaseEnabled()) throw new Error('Our Work requires Supabase.');
  const { data, error } = await supabase
    .from('projects')
    .insert({
      title: payload.title,
      description: payload.description || '',
      vehicle: payload.vehicle || '',
      category: payload.category || '',
      display_order: payload.displayOrder ?? 0,
      is_published: Boolean(payload.isPublished),
      image_url: payload.imageUrl || null,
      before_url: payload.beforeUrl || null,
    })
    .select('*, project_images(id, project_id, image_url, display_order, created_at)')
    .single();
  if (error) throw error;
  return mapRemoteProject(data);
}

export async function updateProject(id, updates) {
  if (!isSupabaseEnabled()) throw new Error('Our Work requires Supabase.');
  const { data, error } = await supabase
    .from('projects')
    .update(mapProjectPayload(updates))
    .eq('id', id)
    .select('*, project_images(id, project_id, image_url, display_order, created_at)')
    .single();
  if (error) throw error;
  return mapRemoteProject(data);
}

export async function deleteProject(id) {
  if (!isSupabaseEnabled()) throw new Error('Our Work requires Supabase.');

  const { data: images, error: imagesError } = await supabase
    .from('project_images')
    .select('image_url')
    .eq('project_id', id);
  if (imagesError) throw imagesError;

  const paths = (images || [])
    .map((img) => getStoragePathFromPublicUrl(img.image_url))
    .filter(Boolean);

  if (paths.length) {
    const { error: storageError } = await supabase.storage.from(PROJECT_PHOTOS_BUCKET).remove(paths);
    if (storageError) throw storageError;
  }

  const { error } = await supabase.from('projects').delete().eq('id', id);
  if (error) throw error;
}

export async function uploadProjectPhoto(projectId, file, displayOrder = 0) {
  if (!isSupabaseEnabled()) throw new Error('Our Work requires Supabase.');
  if (!projectId || !file) throw new Error('Project and file are required.');

  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const fileName = `${crypto.randomUUID()}.${ext}`;
  const storagePath = getProjectPhotoStoragePath(projectId, fileName);

  const { error: uploadError } = await supabase.storage
    .from(PROJECT_PHOTOS_BUCKET)
    .upload(storagePath, file, { upsert: false, contentType: file.type || 'image/jpeg' });
  if (uploadError) throw uploadError;

  const { data: publicData } = supabase.storage.from(PROJECT_PHOTOS_BUCKET).getPublicUrl(storagePath);
  const imageUrl = publicData.publicUrl;

  const { data, error } = await supabase
    .from('project_images')
    .insert({
      project_id: projectId,
      image_url: imageUrl,
      display_order: displayOrder,
    })
    .select('*')
    .single();
  if (error) throw error;

  const { data: projectRow } = await supabase
    .from('projects')
    .select('image_url')
    .eq('id', projectId)
    .maybeSingle();

  if (!projectRow?.image_url) {
    await supabase.from('projects').update({ image_url: imageUrl }).eq('id', projectId);
  }

  return {
    id: data.id,
    projectId: data.project_id,
    imageUrl: data.image_url,
    displayOrder: data.display_order ?? 0,
    createdAt: data.created_at,
  };
}

export async function deleteProjectPhoto(imageId) {
  if (!isSupabaseEnabled()) throw new Error('Our Work requires Supabase.');

  const { data: image, error: fetchError } = await supabase
    .from('project_images')
    .select('id, project_id, image_url')
    .eq('id', imageId)
    .maybeSingle();
  if (fetchError) throw fetchError;
  if (!image) return;

  const storagePath = getStoragePathFromPublicUrl(image.image_url);
  if (storagePath) {
    const { error: storageError } = await supabase.storage.from(PROJECT_PHOTOS_BUCKET).remove([storagePath]);
    if (storageError) throw storageError;
  }

  const { error } = await supabase.from('project_images').delete().eq('id', imageId);
  if (error) throw error;

  const { data: remaining } = await supabase
    .from('project_images')
    .select('image_url')
    .eq('project_id', image.project_id)
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(1);

  await supabase
    .from('projects')
    .update({ image_url: remaining?.[0]?.image_url || null })
    .eq('id', image.project_id);
}

export async function reorderProjectPhotos(projectId, orderedIds) {
  if (!isSupabaseEnabled()) throw new Error('Our Work requires Supabase.');
  if (!projectId || !orderedIds?.length) return;

  await Promise.all(
    orderedIds.map((id, index) =>
      supabase
        .from('project_images')
        .update({ display_order: index })
        .eq('id', id)
        .eq('project_id', projectId)
    )
  );
}
