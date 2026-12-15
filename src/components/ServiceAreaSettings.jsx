import { useEffect, useState } from 'react';
import {
  deleteServiceArea,
  getServiceAreaSettings,
  getServiceAreas,
  isServiceAreaSchemaMissing,
  saveServiceArea,
  setServiceAreaEnforcement,
} from './portal/storage';
import { readCurrentPosition } from '../lib/nativeGeo';
import { supabase } from './portal/supabaseClient';

const EMPTY = {
  id: null,
  label: '',
  query: '',
  placeLabel: '',
  lat: null,
  lng: null,
  radius: '25',
  active: true,
  zips: '',
};

function formatMiles(value) {
  const miles = Number(value);
  if (!Number.isFinite(miles)) return '25';
  return String(miles);
}

export default function ServiceAreaSettings() {
  const [enforced, setEnforced] = useState(false);
  const [areas, setAreas] = useState([]);
  const [draft, setDraft] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [schemaNote, setSchemaNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [finding, setFinding] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    setLoading(true);
    setSchemaNote('');
    try {
      const [settings, next] = await Promise.all([getServiceAreaSettings(), getServiceAreas()]);
      setEnforced(Boolean(settings?.enforcement_enabled));
      setAreas(next);
    } catch (err) {
      if (isServiceAreaSchemaMissing(err)) {
        setSchemaNote('Service areas are not in the database yet. Ask Drew to run supabase/service-area-migration.sql. Until then, the site keeps accepting everyone.');
      } else {
        setError(err?.message || 'Could not load service areas.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const onToggleEnforcement = async (event) => {
    const next = event.target.checked;
    setEnforced(next);
    setError('');
    setNotice('');
    try {
      await setServiceAreaEnforcement(next);
      setNotice(next
        ? 'Service area limit is on. People outside the active areas go to the waitlist.'
        : 'Service area limit is off. Anyone can request an inspection or register.');
    } catch (err) {
      setEnforced(!next);
      if (isServiceAreaSchemaMissing(err)) {
        setSchemaNote('Service areas are not in the database yet. Ask Drew to run supabase/service-area-migration.sql.');
      } else {
        setError(err?.message || 'Could not update the switch.');
      }
    }
  };

  const findPlace = async () => {
    const query = draft.query.trim();
    if (query.length < 3) {
      setError('Type a city, address, or ZIP code.');
      return;
    }
    setFinding(true);
    setError('');
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const res = await fetch('/api/geocode', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ query }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'We could not find that place.');
      setDraft((prev) => ({ ...prev, lat: json.lat, lng: json.lng, placeLabel: json.label || query }));
    } catch (err) {
      setError(err.message || 'We could not find that place. Try a ZIP code.');
    } finally {
      setFinding(false);
    }
  };

  const useMyLocation = async () => {
    setLocating(true);
    setError('');
    try {
      const pos = await readCurrentPosition();
      setDraft((prev) => ({
        ...prev,
        lat: pos.lat,
        lng: pos.lng,
        placeLabel: 'Your current location',
      }));
    } catch (err) {
      setError(err.message || 'We could not read this location. Type a city or ZIP instead.');
    } finally {
      setLocating(false);
    }
  };

  const onSave = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!draft.label.trim()) {
      setError('Give this area a name, like “Dallas, TX storm”.');
      return;
    }
    if (!Number.isFinite(Number(draft.lat)) || !Number.isFinite(Number(draft.lng))) {
      setError('Set a center point with a city, address, ZIP, or your current location.');
      return;
    }
    const radius = Number(draft.radius);
    if (!Number.isFinite(radius) || radius <= 0 || radius > 500) {
      setError('Radius should be between 1 and 500 miles.');
      return;
    }
    setSaving(true);
    try {
      await saveServiceArea({
        id: draft.id,
        label: draft.label,
        centerLat: Number(draft.lat),
        centerLng: Number(draft.lng),
        radiusMiles: radius,
        active: draft.active,
        allowedZips: draft.zips,
      });
      setDraft(EMPTY);
      setNotice('Service area saved.');
      await load();
    } catch (err) {
      if (isServiceAreaSchemaMissing(err)) {
        setSchemaNote('Service areas are not in the database yet. Ask Drew to run supabase/service-area-migration.sql.');
      } else {
        setError(err?.message || 'Could not save this area.');
      }
    } finally {
      setSaving(false);
    }
  };

  const onEdit = (area) => {
    setError('');
    setDraft({
      id: area.id,
      label: area.label || '',
      query: '',
      placeLabel: 'Saved center',
      lat: area.center_lat,
      lng: area.center_lng,
      radius: formatMiles(area.radius_miles),
      active: area.active !== false,
      zips: (area.allowed_zips || []).join(', '),
    });
  };

  const onDelete = async (area) => {
    if (!window.confirm(`Remove “${area.label}”?`)) return;
    setError('');
    try {
      await deleteServiceArea(area.id);
      if (draft.id === area.id) setDraft(EMPTY);
      await load();
    } catch (err) {
      setError(err?.message || 'Could not remove that area.');
    }
  };

  const onActive = async (area, active) => {
    setError('');
    try {
      await saveServiceArea({
        id: area.id,
        label: area.label,
        centerLat: area.center_lat,
        centerLng: area.center_lng,
        radiusMiles: Number(area.radius_miles) || 25,
        active,
        allowedZips: area.allowed_zips || [],
      });
      await load();
    } catch (err) {
      setError(err?.message || 'Could not update that area.');
    }
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>Service area</h3>
          <p className="meta" style={{ margin: '2px 0 0' }}>
            Set the town you are working in. Customers outside the circle are saved on the waitlist instead of booked.
          </p>
        </div>
      </div>
      <div className="panel-body service-area-layout">
        {schemaNote && <p className="portal-error">{schemaNote}</p>}
        {loading && <p className="kanban-empty">Loading service areas…</p>}
        {!loading && !schemaNote && (
          <>
            <form className="vendor-form" onSubmit={onSave}>
              <label className="service-area-master">
                <input type="checkbox" checked={enforced} onChange={onToggleEnforcement} />
                <span>
                  <strong>Only take customers in the service area</strong>
                  <span className="cell-sub">Turn this off between storms so anyone can request an inspection or register. While it is on, and at least one area is active, people outside those areas are saved to the waitlist. They do not get a new-lead alert.</span>
                </span>
              </label>

              <h4 className="form-section-label">{draft.id ? 'Edit area' : 'Add an area'}</h4>
              <label>
                Name
                <input
                  value={draft.label}
                  onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                  placeholder="Dallas, TX storm"
                  required
                />
              </label>
              <label>
                City, address, or ZIP
                <input
                  value={draft.query}
                  onChange={(e) => setDraft({ ...draft, query: e.target.value })}
                  placeholder="75201 or 1500 Marilla St, Dallas, TX"
                />
              </label>
              <div className="vendor-form-actions">
                <button className="button ghost sm" type="button" onClick={findPlace} disabled={finding}>
                  {finding ? 'Looking…' : 'Find this place'}
                </button>
                <button className="button ghost sm" type="button" onClick={useMyLocation} disabled={locating}>
                  {locating ? 'Finding you…' : 'Set to my current location'}
                </button>
              </div>
              {draft.placeLabel && Number.isFinite(Number(draft.lat)) && (
                <p className="cell-sub">
                  Center: {draft.placeLabel} ({Number(draft.lat).toFixed(4)}, {Number(draft.lng).toFixed(4)})
                </p>
              )}
              <label>
                Radius in miles
                <input
                  type="number"
                  min="1"
                  max="500"
                  step="1"
                  value={draft.radius}
                  onChange={(e) => setDraft({ ...draft, radius: e.target.value })}
                />
              </label>
              <label>
                Extra ZIP codes
                <textarea
                  rows={2}
                  value={draft.zips}
                  onChange={(e) => setDraft({ ...draft, zips: e.target.value })}
                  placeholder="Optional. These ZIPs count as in the area even if they sit outside the circle."
                />
              </label>
              <label className="service-area-check">
                <input
                  type="checkbox"
                  checked={draft.active}
                  onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
                />
                This area is active
              </label>
              {error && <p className="portal-error">{error}</p>}
              {notice && <p className="service-area-notice">{notice}</p>}
              <div className="vendor-form-actions">
                <button className="button primary" type="submit" disabled={saving}>
                  {saving ? 'Saving…' : draft.id ? 'Save area' : 'Add area'}
                </button>
                {draft.id && (
                  <button className="button ghost" type="button" onClick={() => setDraft(EMPTY)}>Cancel</button>
                )}
              </div>
            </form>

            <div className="vendor-list">
              {!areas.length && <p className="kanban-empty">No service areas yet. Add the town you are set up in. Nothing is blocked until you turn the limit on and mark an area active.</p>}
              {areas.map((area) => (
                <article key={area.id} className={`vendor-row${area.active ? '' : ' is-inactive'}`}>
                  <div>
                    <strong>{area.label}</strong>
                    <div className="cell-sub">
                      {Number(area.radius_miles)} mile radius
                      {' · '}
                      {area.active ? 'Active' : 'Off'}
                      {area.allowed_zips?.length ? ` · ZIP override ${area.allowed_zips.join(', ')}` : ''}
                    </div>
                    <div className="cell-sub">
                      {Number(area.center_lat).toFixed(4)}, {Number(area.center_lng).toFixed(4)}
                    </div>
                  </div>
                  <div className="vendor-row-actions">
                    <button type="button" className="button ghost sm" onClick={() => onEdit(area)}>Edit</button>
                    <button type="button" className="button ghost sm" onClick={() => onActive(area, !area.active)}>
                      {area.active ? 'Turn off' : 'Turn on'}
                    </button>
                    <button type="button" className="button ghost sm" onClick={() => onDelete(area)}>Remove</button>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
