export const prerender = false;

import type { APIRoute } from 'astro';
import { areaColumns, decideServiceArea, insertLead, shouldHoldForArea } from '../../lib/serviceAreaGate';
import { getAnonSupabase, getServiceSupabase } from '../../lib/supabaseAdmin';
import { isRateLimited } from '../../lib/spam-guard';

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function flag(value: unknown): boolean {
  return value === true || value === 'true' || value === 'on' || value === 'yes';
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (isRateLimited(`register:${clientAddress}`, 5, 10 * 60 * 1000)) {
    return new Response(JSON.stringify({ error: 'Too many registrations. Please wait a few minutes and try again.' }), { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid request body' }), { status: 400 });
  }

  const customerName = text(body.customerName);
  const email = text(body.email).toLowerCase();
  const phone = text(body.phone);
  const address = text(body.address);
  const city = text(body.city);
  const state = text(body.state);
  const zip = text(body.zip);
  const year = text(body.year);
  const make = text(body.make);
  const model = text(body.model);
  const plate = text(body.plate);

  if (!customerName || !email) {
    return new Response(JSON.stringify({ error: 'Name and email are required.' }), { status: 422 });
  }

  const decision = await decideServiceArea({ address, city, state, zip });
  const leadClient = getAnonSupabase() || getServiceSupabase();

  if (decision.enforced && !decision.inArea && leadClient) {
    const leadId = `LD-${Date.now().toString().slice(-8)}`;
    const vehicle = [year, make, model].filter(Boolean).join(' ');
    const location = [address, city, state, zip].filter(Boolean).join(', ');
    const saved = await insertLead(leadClient, {
      id: leadId,
      name: customerName,
      email,
      phone: phone || null,
      location: location || null,
      vehicle: vehicle || null,
      message: [
        'Out-of-area vehicle registration.',
        decision.message,
        text(body.notes),
      ].filter(Boolean).join('\n\n'),
      status: 'Waitlist',
      ...areaColumns(decision),
    });

    if (shouldHoldForArea(decision, saved)) {
      return new Response(JSON.stringify({
        ok: true,
        waitlist: true,
        message: decision.message,
      }), { status: 200 });
    }
  }

  if (!year || !make || !model || !plate) {
    return new Response(JSON.stringify({ error: 'Vehicle year, make, model, and plate are required.' }), { status: 422 });
  }

  const rpcClient = getServiceSupabase() || getAnonSupabase();
  if (!rpcClient) {
    return new Response(JSON.stringify({ error: 'Registration is unavailable right now. Please email admin@alldentpdr.com.' }), { status: 503 });
  }

  const { data, error } = await rpcClient.rpc('register_vehicle_public', {
    p_customer_name: customerName,
    p_email: email,
    p_phone: phone,
    p_address: address,
    p_city: city,
    p_state: state,
    p_zip: zip,
    p_home_phone: text(body.homePhone),
    p_how_heard: text(body.howHeard),
    p_year: year,
    p_make: make,
    p_model: model,
    p_plate: plate,
    p_vin: text(body.vin),
    p_color: text(body.color),
    p_insurance_company: text(body.insuranceCompany),
    p_deductible: text(body.deductible),
    p_claim_number: text(body.claimNumber),
    p_notes: text(body.notes),
    p_requires_loaner: flag(body.requiresLoaner),
    p_dl_number: text(body.dlNumber),
    p_dl_state: text(body.dlState),
    p_dl_expiration: text(body.dlExpiration),
    p_loaner_agreement_signed: flag(body.loanerAgreementSigned),
    p_direction_to_pay_signed: flag(body.directionToPaySigned),
    p_repair_auth_signed: flag(body.repairAuthSigned),
    p_insurance_auth_name: text(body.insuranceAuthName),
    p_signature_name: text(body.signatureName),
    p_signed_at: text(body.signedAt) || new Date().toISOString(),
  });

  if (error) {
    console.error('[register] Could not create the job:', error.message);
    if (String(error.message).includes('service_area_enforced')) {
      return new Response(JSON.stringify({
        error: 'We could not confirm this registration is in the service area. Please try again, or email admin@alldentpdr.com.',
      }), { status: 409 });
    }
    return new Response(JSON.stringify({ error: 'There was a problem submitting your registration. Please try again or email admin@alldentpdr.com.' }), { status: 500 });
  }

  return new Response(JSON.stringify({ ok: true, jobId: data }), { status: 200 });
};
