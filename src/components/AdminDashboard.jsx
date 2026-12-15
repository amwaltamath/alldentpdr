import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearSession,
  appendJobNote,
  createProject,
  assignLeadToVendor,
  deleteLead,
  deleteProject,
  deleteProjectPhoto,
  deleteVehicle,
  getChatConversations,
  getChatMessages,
  getLeads,
  getPricing,
  getProjects,
  getRemoteAuthUser,
  getSession,
  getVehicles,
  getVendors,
  isRemoteAdmin,
  isRemotePortalEnabled,
  markJobNoteNotified,
  markChatRead,
  registerVehicle,
  reorderProjectPhotos,
  saveReleaseForm,
  savePricing,
  saveVendor,
  sendChatReply,
  setSession,
  setVendorActive,
  signInRemoteAdmin,
  signOutRemoteAdmin,
  subscribeChatChanges,
  subscribeLeadChanges,
  updateLeadStatus,
  updateProject,
  updateVehicle,
  updateVehicleStatus,
  uploadProjectPhoto,
} from './portal/storage';
import { decodeVin, normalizeVin } from '../lib/vin';
import { compressImages } from '../lib/image';
import { getNotificationPermission, playChime, requestNotificationPermission, showBrowserNotification } from '../lib/notify';
import { isNativeApp } from '../lib/nativePlatform';
import { printHtmlDocument } from '../lib/nativePrint';
import VinScanner from './VinScanner';
import ServiceAreaSettings from './ServiceAreaSettings';

const STATUS_OPTIONS = ['Registered', 'Estimate', 'Pending Insurance', 'In Progress', 'In Repair', 'On Hold', 'Complete'];
const STATUS_COLUMNS = STATUS_OPTIONS;
const PROJECT_CATEGORIES = ['Hail Damage', 'Door Ding', 'Crease', 'Bumper', 'Other'];

const emptyProjectForm = {
  title: '',
  description: '',
  vehicle: '',
  category: 'Hail Damage',
  displayOrder: 0,
  isPublished: true,
};

const initialForm = {
  // Customer Information
  customerName: '',
  email: '',
  phone: '',
  homePhone: '',
  address: '',
  city: '',
  state: '',
  zip: '',
  howHeardAboutUs: '',
  // Insurance / Vehicle Information
  insuranceCompany: '',
  deductible: '',
  claimNumber: '',
  year: '',
  make: '',
  model: '',
  vin: '',
  color: '',
  plate: '',
  // Job Settings
  status: 'Registered',
  notes: '',
  notificationsEnabled: true,
  notificationChannel: 'email'
};

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview',          icon: '◧' },
  { id: 'pipeline', label: 'Pipeline',          icon: '▦' },
  { id: 'jobs',     label: 'All Jobs',          icon: '☰' },
  { id: 'leads',    label: 'Leads',             icon: '◎' },
  { id: 'waitlist', label: 'Waitlist',          icon: '◷' },
  { id: 'service-area', label: 'Service area',  icon: '⌖' },
  { id: 'vendors',  label: 'Vendors',           icon: '⧉' },
  { id: 'messages', label: 'Messages',          icon: '✉' },
  { id: 'analytics',label: 'Analytics',          icon: '📈' },
  { id: 'quote',    label: 'New Quote',         icon: '$' },
  { id: 'pricing',  label: 'Pricing Matrix',    icon: '☰£' },
  { id: 'register', label: 'Register Vehicle',  icon: '+' },
  { id: 'our-work', label: 'Our Work',          icon: '◫' },
  { id: 'cards',    label: 'Business Cards',    icon: '▣' },
];

function statusBadge(status) {
  if (status === 'Complete') return 'badge complete';
  if (status === 'In Progress' || status === 'In Repair') return 'badge progress';
  return 'badge registered';
}

function initials(email = '') {
  if (!email) return 'A';
  const name = email.split('@')[0] || 'A';
  return name.slice(0, 2).toUpperCase();
}

export default function AdminDashboard() {
  const [session, setLocalSession] = useState(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [view, setView] = useState('overview');
  const [navOpen, setNavOpen] = useState(false);
  const [pipelineMode, setPipelineMode] = useState('kanban');
  const [form, setForm] = useState(initialForm);
  const [vehicles, setVehicles] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [saveMessage, setSaveMessage] = useState('');
  const [releaseJob, setReleaseJob] = useState(null);
  const [leads, setLeads] = useState([]);
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [vendors, setVendors] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [activeConvId, setActiveConvId] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatLoading, setChatLoading] = useState(false);
  const [projects, setProjects] = useState([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [focusJobId, setFocusJobId] = useState('');
  const [focusLeadId, setFocusLeadId] = useState('');
  const launchHandled = useRef(false);
  const [nativeApp, setNativeApp] = useState(false);
  const [lockChecked, setLockChecked] = useState(false);
  const [locked, setLocked] = useState(false);
  const [faceIdOn, setFaceIdOn] = useState(false);
  const [faceIdNote, setFaceIdNote] = useState('');
  const [showPushCard, setShowPushCard] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  const remoteMode = isRemotePortalEnabled();

  // Admin access is Supabase Auth plus is_portal_admin(). A stored local flag is not enough.
  useEffect(() => {
    let active = true;

    async function bootstrap() {
      try {
        if (!remoteMode) {
          clearSession();
          if (active) {
            setLocalSession(null);
            setAuthError('Admin sign-in is unavailable because Supabase is not configured.');
          }
          return;
        }

        const user = await getRemoteAuthUser();
        if (!active) return;
        if (!user) {
          clearSession();
          setLocalSession(null);
          return;
        }

        const allowed = await isRemoteAdmin();
        if (!allowed) {
          await signOutRemoteAdmin();
          if (!active) return;
          clearSession();
          setLocalSession(null);
          setAuthError('Your account is authenticated but not approved for admin access.');
          return;
        }

        const next = { role: 'admin', email: user.email, loggedInAt: new Date().toISOString() };
        setSession(next);
        if (active) setLocalSession(next);
      } finally {
        if (active) setSessionReady(true);
      }
    }

    bootstrap();
    return () => { active = false; };
  }, [remoteMode]);

  useEffect(() => {
    let cancelWatch = () => {};
    let active = true;
    setNativeApp(isNativeApp());
    (async () => {
      if (!isNativeApp()) {
        if (active) setLockChecked(true);
        return;
      }
      const { isFaceIdEnabled, shouldLockDashboard, watchBackgroundLock } = await import('../lib/nativeLock');
      const enabled = await isFaceIdEnabled();
      const needsLock = await shouldLockDashboard();
      if (!active) return;
      setFaceIdOn(enabled);
      setLocked(needsLock);
      setLockChecked(true);
      cancelWatch = await watchBackgroundLock(() => setLocked(true));
    })().catch(() => {
      if (active) setLockChecked(true);
    });
    return () => {
      active = false;
      cancelWatch();
    };
  }, []);

  // Load data once authenticated
  useEffect(() => {
    let active = true;

    async function load() {
      if (!lockChecked || locked || (remoteMode && (!session || session.role !== 'admin')) || !session) {
        if (active) setLoading(false);
        return;
      }
      setLoading(true);
      setLeadsLoading(true);
      setProjectsLoading(true);
      try {
        const [next, leadsNext, convNext, projectsNext, vendorsNext] = await Promise.all([
          getVehicles(),
          getLeads(),
          getChatConversations().catch(() => []),
          getProjects().catch(() => []),
          getVendors().catch(() => []),
        ]);
        if (active) {
          setVehicles(next);
          setLeads(leadsNext);
          setConversations(convNext);
          setProjects(projectsNext);
          setVendors(vendorsNext);
        }
      } catch {
        if (active) setAuthError('Unable to load vehicle data.');
      } finally {
        if (active) {
          setLoading(false);
          setLeadsLoading(false);
          setProjectsLoading(false);
        }
      }
    }

    load();
    return () => { active = false; };
  }, [remoteMode, session, locked, lockChecked]);

  useEffect(() => {
    if (launchHandled.current || !session || session.role !== 'admin') return;
    const params = new URLSearchParams(window.location.search);
    const view = params.get('view') || '';
    const id = params.get('id') || '';
    const known = NAV_ITEMS.some((item) => item.id === view);
    if (!known && !id) return;
    launchHandled.current = true;
    if (known) setView(view);
    if (view === 'messages' && id) setActiveConvId(id);
    if (view === 'jobs' && id) {
      setSearch('');
      setFocusJobId(id);
    }
    if ((view === 'leads' || view === 'waitlist') && id) setFocusLeadId(id);
  }, [session]);

  // Desktop notification permission (for new leads + new chat messages)
  const [notifPermission, setNotifPermission] = useState('default');
  useEffect(() => { setNotifPermission(getNotificationPermission()); }, []);
  const handleEnableNotifications = async () => {
    const result = await requestNotificationPermission();
    setNotifPermission(result);
  };

  // Realtime chat updates for admin
  useEffect(() => {
    if (remoteMode && (!session || session.role !== 'admin')) return;
    const unsub = subscribeChatChanges(async (payload) => {
      try {
        const list = await getChatConversations();
        setConversations(list);
        if (activeConvId) {
          const msgs = await getChatMessages(activeConvId);
          setChatMessages(msgs);
        }
        const isNewVisitorMessage =
          payload?.table === 'chat_messages' &&
          payload?.eventType === 'INSERT' &&
          payload?.new?.sender === 'visitor';
        if (isNewVisitorMessage && payload.new.conversation_id !== activeConvId) {
          playChime();
          showBrowserNotification('New live chat message', {
            body: (payload.new.body || '').slice(0, 140) || 'A visitor sent a new message.',
            tag: `chat-${payload.new.conversation_id}`,
            onClick: () => { setView('messages'); setActiveConvId(payload.new.conversation_id); },
          });
        }
      } catch {
        // Ignore transient realtime refresh errors.
      }
    });
    return unsub;
  }, [remoteMode, session, activeConvId]);

  // Realtime new-lead notifications for admin
  useEffect(() => {
    if (remoteMode && (!session || session.role !== 'admin')) return;
    const unsub = subscribeLeadChanges((payload) => {
      if (payload?.eventType !== 'INSERT' || !payload.new) return;
      const lead = payload.new;
      setLeads((prev) => (prev.some((l) => l.id === lead.id) ? prev : [lead, ...prev]));
      if (lead.status === 'Spam') return; // don't alert on auto-flagged spam
      if (lead.status === 'Waitlist' || lead.is_waitlist || lead.area_status === 'out_of_area') return;
      playChime();
      showBrowserNotification('New lead received', {
        body: `${lead.name || 'Someone'} — ${(lead.message || '').slice(0, 120)}`,
        tag: `lead-${lead.id}`,
        onClick: () => setView('leads'),
      });
    });
    return unsub;
  }, [remoteMode, session]);

  // Load messages when opening a conversation
  useEffect(() => {
    if (!activeConvId) { setChatMessages([]); return; }
    let active = true;
    (async () => {
      setChatLoading(true);
      try {
        const msgs = await getChatMessages(activeConvId);
        if (active) setChatMessages(msgs);
        await markChatRead(activeConvId);
        if (active) {
          setConversations((prev) => prev.map((c) =>
            c.id === activeConvId ? { ...c, unread_admin: 0 } : c
          ));
        }
      } finally {
        if (active) setChatLoading(false);
      }
    })();
    return () => { active = false; };
  }, [activeConvId]);

  const handleChatReply = async (body) => {
    if (!activeConvId || !body.trim()) return;
    const senderName = session?.email?.split('@')[0] || 'All Dent PDR';
    await sendChatReply(activeConvId, body.trim(), senderName);
    const msgs = await getChatMessages(activeConvId);
    setChatMessages(msgs);
    const list = await getChatConversations();
    setConversations(list);
  };

  const totalUnreadChat = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.unread_admin || 0), 0),
    [conversations]
  );
  const waitlistCount = useMemo(
    () => leads.filter((lead) => lead.is_waitlist || lead.area_status === 'out_of_area' || lead.status === 'Waitlist').length,
    [leads]
  );

  const filteredVehicles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vehicles;
    return vehicles.filter((v) =>
      v.customerName.toLowerCase().includes(q) ||
      v.email.toLowerCase().includes(q) ||
      v.plate.toLowerCase().includes(q) ||
      v.id.toLowerCase().includes(q) ||
      `${v.year} ${v.make} ${v.model}`.toLowerCase().includes(q)
    );
  }, [search, vehicles]);

  const metrics = useMemo(() => {
    const total = vehicles.length;
    const registered = vehicles.filter((v) => v.status === 'Registered').length;
    const inProgress = vehicles.filter((v) => v.status === 'In Progress').length;
    const complete = vehicles.filter((v) => v.status === 'Complete').length;
    const completionRate = total ? Math.round((complete / total) * 100) : 0;
    return { total, registered, inProgress, complete, completionRate };
  }, [vehicles]);

  const grouped = useMemo(() => {
    const buckets = Object.fromEntries(STATUS_COLUMNS.map((status) => [status, []]));

    for (const vehicle of filteredVehicles) {
      const bucket = STATUS_COLUMNS.includes(vehicle.status) ? vehicle.status : 'Registered';
      buckets[bucket].push(vehicle);
    }

    return buckets;
  }, [filteredVehicles]);

  const recent = useMemo(() => filteredVehicles.slice(0, 5), [filteredVehicles]);

  // ---- handlers
  const handleAdminLogin = async (event) => {
    event.preventDefault();
    setAuthError('');
    setAuthLoading(true);

    if (!remoteMode) {
      setAuthError('Admin sign-in is unavailable because Supabase is not configured.');
      setAuthLoading(false);
      return;
    }

    try {
      const data = await signInRemoteAdmin(username, password);
      if (!data?.user) {
        setAuthError('Login failed. Please verify your Supabase admin credentials.');
        return;
      }
      const allowed = await isRemoteAdmin();
      if (!allowed) {
        await signOutRemoteAdmin();
        setAuthError('This account is authenticated but not approved for admin access.');
        return;
      }
      const next = { role: 'admin', email: data.user.email, loggedInAt: new Date().toISOString() };
      setSession(next);
      setLocalSession(next);
      setUsername('');
      setPassword('');
      if (isNativeApp()) {
        const { shouldOfferPushExplainer } = await import('../lib/nativePush');
        if (await shouldOfferPushExplainer()) setShowPushCard(true);
      }
    } catch {
      setAuthError('Login failed. Please verify your Supabase admin credentials.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleUsePasswordInstead = async () => {
    if (remoteMode) await signOutRemoteAdmin().catch(() => {});
    clearSession();
    setLocalSession(null);
    setLocked(false);
    setAuthError('Sign in with your Supabase admin email.');
  };

  const handleFaceUnlock = async () => {
    setFaceIdNote('');
    try {
      const { unlockWithFaceId } = await import('../lib/nativeLock');
      await unlockWithFaceId();
      setLocked(false);
    } catch {
      await handleUsePasswordInstead();
    }
  };

  const handleFaceIdToggle = async (event) => {
    const next = event.target.checked;
    setFaceIdNote('');
    if (!next) {
      const { setFaceIdEnabled } = await import('../lib/nativeLock');
      await setFaceIdEnabled(false);
      setFaceIdOn(false);
      setLocked(false);
      return;
    }
    try {
      const { faceIdAvailable, setFaceIdEnabled, unlockWithFaceId } = await import('../lib/nativeLock');
      if (!(await faceIdAvailable())) {
        setFaceIdNote('Face ID is not available on this device.');
        return;
      }
      await unlockWithFaceId();
      await setFaceIdEnabled(true);
      setFaceIdOn(true);
    } catch {
      setFaceIdNote('Face ID was not enabled. You can keep signing in with your password.');
    }
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    try {
      const { enableAdminPush } = await import('../lib/nativePush');
      const result = await enableAdminPush();
      if (result.ok) setShowPushCard(false);
      else setFaceIdNote(result.denied ? 'Notifications stay off until you allow them in iOS Settings.' : 'Could not enable alerts.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleDismissPush = async () => {
    const { dismissPushExplainer } = await import('../lib/nativePush');
    await dismissPushExplainer();
    setShowPushCard(false);
  };

  const handleReopenPush = async () => {
    const { reopenPushExplainer, shouldOfferPushExplainer } = await import('../lib/nativePush');
    await reopenPushExplainer();
    if (await shouldOfferPushExplainer()) setShowPushCard(true);
    else setFaceIdNote('Lead alerts are already allowed for this device.');
  };

  const handleRegister = async (event) => {
    event.preventDefault();
    setSaveMessage('');
    try {
      await registerVehicle(form);
      setVehicles(await getVehicles());
      setForm(initialForm);
      setSaveMessage('Vehicle registered successfully.');
      setView('jobs');
    } catch {
      setSaveMessage('Unable to save the vehicle right now.');
    }
  };

  const handleStatusChange = async (id, nextStatus) => {
    await updateVehicleStatus(id, nextStatus);
    const updated = await getVehicles();
    setVehicles(updated);

    // Send customer email if notifications are enabled
    const vehicle = updated.find((v) => v.id === id);
    if (vehicle?.notificationsEnabled && vehicle?.email) {
      fetch('/api/send-status-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: vehicle.id,
          customerName: vehicle.customerName,
          email: vehicle.email,
          status: nextStatus,
          year: vehicle.year,
          make: vehicle.make,
          model: vehicle.model,
          plate: vehicle.plate,
        }),
      }).catch((err) => console.warn('[status email]', err));
    }
  };

  const handleNotificationChange = async (id, field, value) => {
    await updateVehicle(id, { [field]: value });
    setVehicles(await getVehicles());
  };

  const handleJobUpdated = (updated) => {
    setVehicles((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
  };

  const handleReleaseSaved = (updatedJob) => {
    setVehicles((prev) => prev.map((v) => v.id === updatedJob.id ? { ...v, releaseFormData: updatedJob.releaseFormData } : v));
    setReleaseJob(null);
  };

  const handleLeadStatusChange = async (id, status) => {
    await updateLeadStatus(id, status);
    setLeads((prev) => prev.map((l) => l.id === id ? { ...l, status } : l));
  };

  const handleLeadAssign = async (id, vendorId) => {
    try {
      await assignLeadToVendor(id, vendorId);
      const vendor = vendors.find((v) => v.id === vendorId);
      setLeads((prev) => prev.map((l) => (
        l.id === id
          ? {
              ...l,
              assigned_vendor_id: vendorId || null,
              assignment_status: vendorId ? 'offered' : null,
              vendor_response_note: null,
              assigned_at: vendorId ? new Date().toISOString() : null,
              status: vendorId ? 'Referred' : 'New',
              vendor_company: vendor?.company_name || '',
            }
          : l
      )));
    } catch (err) {
      const msg = err?.message || 'Unknown error';
      alert(
        msg.includes('assigned_vendor') || msg.includes('schema') || msg.includes('vendors')
          ? `Assign failed: ${msg}\n\nRun supabase/vendor-portal-migration.sql in the Supabase SQL editor.`
          : `Assign lead failed: ${msg}`
      );
    }
  };

  const handleVendorSave = async (vendor) => {
    const saved = await saveVendor(vendor);
    setVendors((prev) => {
      const without = prev.filter((v) => v.id !== saved.id);
      return [...without, saved].sort((a, b) => a.company_name.localeCompare(b.company_name));
    });
    return saved;
  };

  const handleVendorActive = async (id, active) => {
    await setVendorActive(id, active);
    setVendors((prev) => prev.map((v) => (v.id === id ? { ...v, active } : v)));
  };

  const handleLeadDelete = async (id) => {
    if (!window.confirm('Delete this lead? This cannot be undone.')) return;
    try {
      await deleteLead(id);
      setLeads((prev) => prev.filter((l) => l.id !== id));
      setSelectedId((cur) => (cur === id ? null : cur));
    } catch (err) {
      const msg = err?.message || 'Unknown error';
      alert(
        msg.includes('row-level security') || msg.includes('permission')
          ? `Delete failed: ${msg}\n\nIf this keeps happening, run supabase/leads-delete-migration.sql in the Supabase SQL editor.`
          : `Delete lead failed: ${msg}`
      );
    }
  };

  const refreshProjects = async () => {
    const next = await getProjects();
    setProjects(next);
  };

  const handleProjectSave = async (payload, pendingFiles = []) => {
    let project;
    if (payload.id) {
      project = await updateProject(payload.id, payload);
    } else {
      project = await createProject(payload);
    }

    if (pendingFiles.length) {
      for (let i = 0; i < pendingFiles.length; i += 1) {
        await uploadProjectPhoto(project.id, pendingFiles[i], (project.images?.length || 0) + i);
      }
    }

    await refreshProjects();
    return project;
  };

  const handleProjectDelete = async (id) => {
    if (!window.confirm('Delete this Our Work post and all photos?')) return;
    try {
      await deleteProject(id);
      await refreshProjects();
    } catch (err) {
      alert('Delete project failed: ' + err.message);
    }
  };

  const handleProjectTogglePublish = async (project) => {
    try {
      await updateProject(project.id, { isPublished: !project.isPublished });
      await refreshProjects();
    } catch (err) {
      alert('Update failed: ' + err.message);
    }
  };

  const handleProjectPhotoDelete = async (imageId) => {
    try {
      await deleteProjectPhoto(imageId);
      await refreshProjects();
    } catch (err) {
      alert('Delete photo failed: ' + err.message);
    }
  };

  const handleProjectPhotoReorder = async (projectId, orderedIds) => {
    try {
      await reorderProjectPhotos(projectId, orderedIds);
      await refreshProjects();
    } catch (err) {
      alert('Reorder failed: ' + err.message);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Permanently delete this job? This cannot be undone.')) return;
    try {
      await deleteVehicle(id);
      setVehicles((prev) => prev.filter((v) => v.id !== id));
    } catch (err) {
      alert('Delete failed: ' + err.message);
    }
  };

  const handleLogout = () => {
    if (remoteMode) signOutRemoteAdmin();
    clearSession();
    setLocalSession(null);
  };

  if (!sessionReady || !lockChecked) {
    return <section className="panel"><div className="kanban-empty">Loading dashboard…</div></section>;
  }

  // ---- LOGIN screen
  if (!session || session.role !== 'admin') {
    return (
      <section className="portal-shell">
        <div className="portal-wrap">
          <div className="portal-card portal-login-card">
            <span className="section-label">Admin Sign-in</span>
            <h2>Welcome back</h2>
            <p className="muted">Sign in with your Supabase admin email. Access also requires the admin allowlist.</p>
            <form onSubmit={handleAdminLogin}>
              <label htmlFor="ad-user">Admin email</label>
              <input
                id="ad-user"
                type="email"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin@alldentpdr.com"
                required
                disabled={!remoteMode}
              />
              <label htmlFor="ad-pass">Password</label>
              <input
                id="ad-pass"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                disabled={!remoteMode}
              />
              {authError && <p className="portal-error">{authError}</p>}
              <button className="button primary" type="submit" disabled={authLoading || !remoteMode} style={{ width: '100%', marginTop: 4 }}>
                {authLoading ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
            <p className="portal-note">
              <a href="/">← Back to alldentpdr.com</a>
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (locked) {
    return (
      <section className="portal-shell">
        <div className="portal-wrap">
          <div className="portal-card portal-login-card">
            <span className="section-label">Alldent PDR</span>
            <h2>Unlock with Face ID</h2>
            <p className="muted">The dashboard stays locked after the app has been in the background for more than 5 minutes.</p>
            {faceIdNote ? <p className="portal-error">{faceIdNote}</p> : null}
            <button type="button" className="button primary" style={{ width: '100%' }} onClick={handleFaceUnlock}>
              Unlock with Face ID
            </button>
            <button type="button" className="button ghost" style={{ width: '100%', marginTop: 8 }} onClick={handleUsePasswordInstead}>
              Use password instead
            </button>
          </div>
        </div>
      </section>
    );
  }

  // ---- DASHBOARD shell
  const userInitials = initials(session.email);
  const userLabel = session.email || 'Admin';

  return (
    <div className="dash">
      {releaseJob && (
        <VehicleReleaseModal
          job={releaseJob}
          onClose={() => setReleaseJob(null)}
          onSaved={handleReleaseSaved}
        />
      )}
      {navOpen && <div className="dash-overlay" onClick={() => setNavOpen(false)} aria-hidden="true" />}
      <aside className={`dash-aside${navOpen ? ' is-open' : ''}`}>
        <a href="/" className="dash-brand" title="Back to site">
          <img src="/images/logo.jpg" alt="" />
          <div>
            <strong>AllDent</strong>
            <span>Admin</span>
          </div>
        </a>

        <div className="dash-nav-label">Workspace</div>
        <nav className="dash-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={view === item.id ? 'is-active' : ''}
              onClick={() => { setView(item.id); setNavOpen(false); }}
            >
              <span aria-hidden="true" style={{ width: 16, opacity: .7 }}>{item.icon}</span>
              {item.label}
              {item.id === 'messages' && totalUnreadChat > 0 && (
                <span className="nav-badge">{totalUnreadChat}</span>
              )}
              {item.id === 'waitlist' && waitlistCount > 0 && (
                <span className="nav-badge">{waitlistCount}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="dash-nav-label">Account</div>
        <nav className="dash-nav">
          <a href="/" target="_blank" rel="noreferrer" onClick={() => setNavOpen(false)}>↗ View public site</a>
          <a href="/register" target="_blank" rel="noreferrer" onClick={() => setNavOpen(false)}>📋 Vehicle registration</a>
          <button type="button" onClick={() => { handleLogout(); setNavOpen(false); }}>↩ Sign out</button>
        </nav>

        {nativeApp ? (
          <div className="dash-native-settings">
            <div className="dash-nav-label">This iPhone</div>
            <label className="dash-native-toggle">
              <input type="checkbox" checked={faceIdOn} onChange={handleFaceIdToggle} />
              Unlock with Face ID
            </label>
            <button type="button" className="dash-native-link" onClick={handleReopenPush}>
              Lead alerts
            </button>
            {faceIdNote ? <p className="dash-native-note">{faceIdNote}</p> : null}
          </div>
        ) : null}

        <div className="dash-aside-bottom">
          <p>{remoteMode ? 'Live · Supabase connected' : 'Demo · local-only data'}</p>
          <div className="dash-aside-user">
            <span className="dash-avatar" style={{ width: 28, height: 28, fontSize: 11 }}>{userInitials}</span>
            <span className="dash-aside-user-label">{userLabel}</span>
          </div>
        </div>
      </aside>

      <div className="dash-main">
        <header className="dash-topbar">
          <button
            type="button"
            className="dash-hamburger"
            aria-label="Open navigation"
            aria-expanded={navOpen}
            onClick={() => setNavOpen(true)}
          >
            <span /><span /><span />
          </button>
          <div>
            <p className="crumb">Admin</p>
            <h1>{NAV_ITEMS.find((n) => n.id === view)?.label || 'Dashboard'}</h1>
          </div>
          <div className="dash-search">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by customer, plate, or job ID…"
            />
          </div>
          {notifPermission !== 'unsupported' && notifPermission !== 'granted' && (
            <button
              type="button"
              className="button ghost sm dash-notif-btn"
              onClick={handleEnableNotifications}
              disabled={notifPermission === 'denied'}
              title={notifPermission === 'denied'
                ? 'Notifications are blocked in your browser settings for this site'
                : 'Get desktop alerts for new leads and chat messages'}
            >
              🔔 {notifPermission === 'denied' ? 'Notifications blocked' : 'Enable notifications'}
            </button>
          )}
          <div className="dash-user">
            <span className="dash-avatar">{userInitials}</span>
            <span>{userLabel}</span>
          </div>
        </header>

        <main className="dash-content">
          {showPushCard ? (
            <section className="native-explainer" role="region" aria-label="Push alerts">
              <div>
                <strong>Get alerts for new leads, registrations, and quotes</strong>
                <p>We'll ask iOS for permission only if you turn this on.</p>
              </div>
              <div className="native-explainer-actions">
                <button type="button" className="button primary sm" onClick={handleEnablePush} disabled={pushBusy}>
                  {pushBusy ? 'Enabling…' : 'Enable'}
                </button>
                <button type="button" className="button ghost sm" onClick={handleDismissPush} disabled={pushBusy}>
                  Not now
                </button>
              </div>
            </section>
          ) : null}
          {view === 'overview' && (
            <OverviewView
              metrics={metrics}
              recent={recent}
              loading={loading}
              onJump={setView}
              remoteMode={remoteMode}
            />
          )}

          {view === 'pipeline' && (
            <PipelineView
              grouped={grouped}
              mode={pipelineMode}
              setMode={setPipelineMode}
              onStatusChange={handleStatusChange}
              onNotificationChange={handleNotificationChange}
              onRelease={setReleaseJob}
              onDelete={handleDelete}
              onJobUpdated={handleJobUpdated}
              adminEmail={session.email}
              loading={loading}
            />
          )}

          {view === 'jobs' && (
            <JobsView
              vehicles={filteredVehicles}
              loading={loading}
              focusJobId={focusJobId}
              onStatusChange={handleStatusChange}
              onNotificationChange={handleNotificationChange}
              onRelease={setReleaseJob}
              onDelete={handleDelete}
              onJobUpdated={handleJobUpdated}
              adminEmail={session.email}
            />
          )}

          {view === 'register' && (
            <RegisterView
              form={form}
              setForm={setForm}
              onSubmit={handleRegister}
              saveMessage={saveMessage}
            />
          )}

          {view === 'quote' && (
            <QuoteView vehicles={vehicles} />
          )}

          {view === 'pricing' && (
            <PricingView />
          )}

          {view === 'service-area' && <ServiceAreaSettings />}
          {view === 'waitlist' && (
            <LeadsView
              mode="waitlist"
              leads={leads}
              vendors={vendors}
              loading={leadsLoading}
              focusLeadId={focusLeadId}
              onStatusChange={handleLeadStatusChange}
              onAssign={handleLeadAssign}
              onDelete={handleLeadDelete}
            />
          )}
          {view === 'leads' && (
            <LeadsView
              leads={leads}
              vendors={vendors}
              loading={leadsLoading}
              focusLeadId={focusLeadId}
              onStatusChange={handleLeadStatusChange}
              onAssign={handleLeadAssign}
              onDelete={handleLeadDelete}
            />
          )}

          {view === 'vendors' && (
            <VendorsView
              vendors={vendors}
              onSave={handleVendorSave}
              onActiveChange={handleVendorActive}
            />
          )}

          {view === 'messages' && (
            <MessagesView
              conversations={conversations}
              activeId={activeConvId}
              onSelect={setActiveConvId}
              messages={chatMessages}
              loading={chatLoading}
              onReply={handleChatReply}
            />
          )}

          {view === 'analytics' && <AnalyticsView />}

          {view === 'our-work' && (
            <OurWorkView
              projects={projects}
              loading={projectsLoading}
              remoteMode={remoteMode}
              onSave={handleProjectSave}
              onDelete={handleProjectDelete}
              onTogglePublish={handleProjectTogglePublish}
              onPhotoDelete={handleProjectPhotoDelete}
              onPhotoReorder={handleProjectPhotoReorder}
            />
          )}

          {view === 'cards' && <CardsView />}
        </main>
      </div>
    </div>
  );
}

/* ----------------- subviews ----------------- */

function OverviewView({ metrics, recent, loading, onJump, remoteMode }) {
  return (
    <>
      <div className="kpi-grid">
        <div className="kpi"><span className="kpi-label">Total jobs</span><span className="kpi-value">{metrics.total}</span><div className="kpi-sub">{remoteMode ? 'Live across all admins' : 'Local-only data'}</div></div>
        <div className="kpi kpi-accent"><span className="kpi-label">Registered</span><span className="kpi-value">{metrics.registered}</span><div className="kpi-sub">Awaiting work</div></div>
        <div className="kpi kpi-warn"><span className="kpi-label">In progress</span><span className="kpi-value">{metrics.inProgress}</span><div className="kpi-sub">Active right now</div></div>
        <div className="kpi kpi-ok"><span className="kpi-label">Completed</span><span className="kpi-value">{metrics.complete}</span><div className="kpi-sub">{metrics.completionRate}% completion rate</div></div>
      </div>

      <div className="dash-grid-2">
        <section className="panel">
          <div className="panel-head">
            <h3>Recent jobs</h3>
            <button type="button" className="button ghost sm" onClick={() => onJump('jobs')}>View all →</button>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Vehicle</th>
                  <th>Customer</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((v) => (
                  <tr key={v.id}>
                    <td><div className="cell-strong">{v.id}</div><div className="cell-sub">{v.plate}</div></td>
                    <td><div className="cell-strong">{v.year} {v.make} {v.model}</div></td>
                    <td><div className="cell-strong">{v.customerName}</div><div className="cell-sub">{v.email}</div></td>
                    <td><span className={statusBadge(v.status)}>{v.status}</span></td>
                  </tr>
                ))}
                {!loading && !recent.length && (
                  <tr><td colSpan={4} className="kanban-empty">No jobs yet. Register your first vehicle to get started.</td></tr>
                )}
                {loading && (
                  <tr><td colSpan={4} className="kanban-empty">Loading…</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}


const PIPELINE_STAGE_META = {
  Registered: { hint: 'New intake forms', short: 'Registered', accent: 'stage-info' },
  Estimate: { hint: 'Quotes & inspections', short: 'Estimate', accent: 'stage-indigo' },
  'Pending Insurance': { hint: 'Waiting on carrier', short: 'Insurance', accent: 'stage-purple' },
  'In Progress': { hint: 'Scheduled / queued', short: 'In Progress', accent: 'stage-warn' },
  'In Repair': { hint: 'On the bench now', short: 'In Repair', accent: 'stage-rust' },
  'On Hold': { hint: 'Paused jobs', short: 'On Hold', accent: 'stage-muted' },
  Complete: { hint: 'Ready for pickup', short: 'Complete', accent: 'stage-ok' },
};

const PIPELINE_NEXT_STATUS = {
  Registered: 'Estimate',
  Estimate: 'Pending Insurance',
  'Pending Insurance': 'In Progress',
  'In Progress': 'In Repair',
  'In Repair': 'Complete',
  'On Hold': 'In Progress',
};

function daysWaiting(updatedAt) {
  const ms = Date.now() - new Date(updatedAt).getTime();
  return Math.max(0, Math.floor(ms / (1000 * 60 * 60 * 24)));
}

function formatDaysWaiting(updatedAt) {
  const days = daysWaiting(updatedAt);
  if (days === 0) return 'Today';
  if (days === 1) return '1 day';
  return `${days} days`;
}

function getNextPipelineStatus(status) {
  return PIPELINE_NEXT_STATUS[status] || null;
}

function PipelineView({
  grouped,
  mode,
  setMode,
  onStatusChange,
  onNotificationChange,
  onRelease,
  onDelete,
  onJobUpdated,
  adminEmail,
  loading,
}) {
  const [selectedId, setSelectedId] = useState(null);
  const [draggingId, setDraggingId] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);

  const findJob = (jobId) => {
    for (const col of STATUS_COLUMNS) {
      const match = grouped[col].find((v) => v.id === jobId);
      if (match) return match;
    }
    return null;
  };

  const totals = useMemo(() => {
    const active = STATUS_COLUMNS.slice(0, -1).reduce((sum, col) => sum + grouped[col].length, 0);
    const inRepair = grouped['In Repair'].length + grouped['In Progress'].length;
    const onHold = grouped['On Hold'].length;
    const complete = grouped.Complete.length;
    const registered = grouped.Registered.length;
    return { active, inRepair, onHold, complete, registered };
  }, [grouped]);

  const selectedJob = useMemo(() => {
    if (!selectedId) return null;
    return findJob(selectedId);
  }, [grouped, selectedId]);

  const handleDragStart = (event, job) => {
    setDraggingId(job.id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', job.id);
    event.dataTransfer.setData('application/x-alldent-status', job.status);
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setDropTarget(null);
  };

  const handleColumnDragOver = (event, col) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(col);
  };

  const handleColumnDragLeave = (event, col) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setDropTarget((current) => (current === col ? null : current));
  };

  const handleColumnDrop = (event, col) => {
    event.preventDefault();
    const jobId = event.dataTransfer.getData('text/plain') || draggingId;
    setDraggingId(null);
    setDropTarget(null);
    if (!jobId) return;

    const job = findJob(jobId);
    if (job && job.status !== col) {
      onStatusChange(job.id, col);
    }
  };

  const handleAdvance = (job) => {
    const next = getNextPipelineStatus(job.status);
    if (next) onStatusChange(job.id, next);
  };

  const toggleDetails = (id) => {
    setSelectedId((current) => (current === id ? null : id));
  };

  return (
    <section className="panel pipeline-panel">
      <div className="pipeline-head">
        <div>
          <h3>Repair pipeline</h3>
          <p className="meta">Drag cards between stages, or use → Advance to move jobs forward.</p>
        </div>
        <div className="tabs pipeline-tabs">
          <button type="button" className={mode === 'kanban' ? 'is-active' : ''} onClick={() => setMode('kanban')}>Board</button>
          <button type="button" className={mode === 'list' ? 'is-active' : ''} onClick={() => setMode('list')}>List</button>
        </div>
      </div>

      <div className="pipeline-summary">
        <div className="pipeline-stat">
          <span className="pipeline-stat-val">{totals.active}</span>
          <span className="pipeline-stat-lbl">Active jobs</span>
        </div>
        <div className="pipeline-stat accent-info">
          <span className="pipeline-stat-val">{totals.registered}</span>
          <span className="pipeline-stat-lbl">New / registered</span>
        </div>
        <div className="pipeline-stat accent-warn">
          <span className="pipeline-stat-val">{totals.inRepair}</span>
          <span className="pipeline-stat-lbl">In shop</span>
        </div>
        <div className="pipeline-stat accent-muted">
          <span className="pipeline-stat-val">{totals.onHold}</span>
          <span className="pipeline-stat-lbl">On hold</span>
        </div>
        <div className="pipeline-stat accent-ok">
          <span className="pipeline-stat-val">{totals.complete}</span>
          <span className="pipeline-stat-lbl">Complete</span>
        </div>
      </div>

      {mode === 'kanban' ? (
        <>
          <div className="kanban-board" aria-label="Repair pipeline board">
            <div className="kanban-track">
              {STATUS_COLUMNS.map((col) => {
                const meta = PIPELINE_STAGE_META[col] || { hint: '', short: col, accent: 'stage-info' };
                return (
                  <section key={col} className={`kanban-col ${meta.accent}`} data-col={col}>
                    <div className="kanban-col-head">
                      <div className="kanban-col-title">
                        <strong>{meta.short}</strong>
                        <span className="kanban-col-hint">{meta.hint}</span>
                      </div>
                      <span className="count">{grouped[col].length}</span>
                    </div>

                    <div
                      className={`kanban-col-body${dropTarget === col ? ' is-drop-target' : ''}`}
                      onDragOver={(event) => handleColumnDragOver(event, col)}
                      onDragLeave={(event) => handleColumnDragLeave(event, col)}
                      onDrop={(event) => handleColumnDrop(event, col)}
                    >
                      {grouped[col].length === 0 && (
                        <div className={`kanban-empty${dropTarget === col ? ' is-drop-hint' : ''}`}>
                          {dropTarget === col ? 'Drop here' : 'No jobs in this stage.'}
                        </div>
                      )}
                      {grouped[col].map((v) => {
                        const next = getNextPipelineStatus(v.status);
                        const waiting = daysWaiting(v.updatedAt);
                        const isSelected = selectedId === v.id;
                        const isDragging = draggingId === v.id;
                        return (
                          <article
                            key={v.id}
                            className={`kanban-card${isSelected ? ' is-selected' : ''}${waiting >= 5 ? ' is-stale' : ''}${isDragging ? ' is-dragging' : ''}`}
                          >
                            <div className="kanban-card-top">
                              <div
                                role="button"
                                tabIndex={0}
                                className="kc-drag-handle"
                                draggable
                                onDragStart={(event) => handleDragStart(event, v)}
                                onDragEnd={handleDragEnd}
                                aria-label={`Drag ${v.id} to another stage`}
                                title="Drag to move"
                              >
                                ⠿
                              </div>
                              <button
                                type="button"
                                className="kanban-card-main"
                                onClick={() => toggleDetails(v.id)}
                                aria-expanded={isSelected}
                              >
                                <div className="kc-top">
                                  <span className="kc-id">{v.id}</span>
                                  <span className={`kc-age${waiting >= 5 ? ' is-stale' : ''}`}>{formatDaysWaiting(v.updatedAt)}</span>
                                </div>
                                <div className="kc-title">{v.year} {v.make} {v.model}</div>
                                <div className="kc-meta">{v.customerName}</div>
                                <div className="kc-sub">{v.plate}{v.insuranceCompany ? ` · ${v.insuranceCompany}` : ''}</div>
                              </button>
                            </div>

                            <div className="kc-actions">
                              {v.phone ? (
                                <a className="button ghost sm kc-call" href={`tel:${v.phone.replace(/\D/g, '')}`} onClick={(e) => e.stopPropagation()}>
                                  Call
                                </a>
                              ) : null}
                              {next ? (
                                <button
                                  type="button"
                                  className="button primary sm kc-advance"
                                  onClick={() => handleAdvance(v)}
                                >
                                  → {PIPELINE_STAGE_META[next]?.short || next}
                                </button>
                              ) : null}
                              <label className="kc-move">
                                <span className="sr-only">Move {v.id}</span>
                                <select
                                  value={v.status}
                                  onChange={(e) => onStatusChange(v.id, e.target.value)}
                                  aria-label={`Move ${v.id} to another stage`}
                                >
                                  {STATUS_COLUMNS.map((s) => <option key={s} value={s}>{s}</option>)}
                                </select>
                              </label>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>

          {selectedJob && (
            <div className="pipeline-detail">
              <JobDetail
                v={selectedJob}
                onClose={() => setSelectedId(null)}
                onStatusChange={onStatusChange}
                onNotificationChange={onNotificationChange}
                onRelease={onRelease}
                onDelete={onDelete}
                onJobUpdated={onJobUpdated}
                adminEmail={adminEmail}
              />
            </div>
          )}
        </>
      ) : (
        <div className="pipeline-list">
          {STATUS_COLUMNS.map((col) => {
            if (!grouped[col].length) return null;
            const meta = PIPELINE_STAGE_META[col] || { short: col, hint: '' };
            return (
              <section key={col} className="pipeline-list-section">
                <div className="pipeline-list-head">
                  <div>
                    <h4>{meta.short}</h4>
                    <p>{meta.hint}</p>
                  </div>
                  <span className="count">{grouped[col].length}</span>
                </div>
                <div className="table-scroll">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Job</th>
                        <th>Vehicle</th>
                        <th>Customer</th>
                        <th>Waiting</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grouped[col].map((v) => {
                        const next = getNextPipelineStatus(v.status);
                        return (
                          <tr key={v.id}>
                            <td><div className="cell-strong">{v.id}</div><div className="cell-sub">{v.plate}</div></td>
                            <td>{v.year} {v.make} {v.model}</td>
                            <td>
                              <div className="cell-strong">{v.customerName}</div>
                              <div className="cell-sub">{v.email}</div>
                            </td>
                            <td>{formatDaysWaiting(v.updatedAt)}</td>
                            <td className="pipeline-list-actions">
                              {next ? (
                                <button type="button" className="button primary sm" onClick={() => handleAdvance(v)}>
                                  → {PIPELINE_STAGE_META[next]?.short || next}
                                </button>
                              ) : null}
                              <select value={v.status} onChange={(e) => onStatusChange(v.id, e.target.value)}>
                                {STATUS_COLUMNS.map((s) => <option key={s} value={s}>{s}</option>)}
                              </select>
                              <button type="button" className="button ghost sm" onClick={() => toggleDetails(v.id)}>
                                Details
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}

          {!loading && STATUS_COLUMNS.every((col) => grouped[col].length === 0) && (
            <div className="kanban-empty">No jobs in the pipeline yet.</div>
          )}

          {selectedJob && (
            <div className="pipeline-detail">
              <JobDetail
                v={selectedJob}
                onClose={() => setSelectedId(null)}
                onStatusChange={onStatusChange}
                onNotificationChange={onNotificationChange}
                onRelease={onRelease}
                onDelete={onDelete}
                onJobUpdated={onJobUpdated}
                adminEmail={adminEmail}
              />
            </div>
          )}
        </div>
      )}

      {loading && <div className="kanban-empty">Loading pipeline…</div>}
    </section>
  );
}

function escFormHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function openPrintWindow(html) {
  printHtmlDocument(html);
}

function getLoanerAgreement(job) {
  const nested = job.releaseFormData?.loanerAgreement;
  if (nested) return nested;
  if (job.requiresLoaner || job.loanerAgreementSigned) {
    return {
      loanerProvided: Boolean(job.requiresLoaner),
      termsAccepted: Boolean(job.loanerAgreementSigned),
      dlNumber: job.dlNumber || '',
      dlState: job.dlState || '',
      dlExpiration: job.dlExpiration || '',
      signatureName: job.signatureName || '',
      signedAt: job.signedAt || null,
    };
  }
  return null;
}

function hasVehicleRelease(job) {
  const data = job.releaseFormData;
  return Boolean(data && (data.custSig || data.paid || data.witnessedBy));
}

const FORM_PRINT_STYLES = `
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:system-ui,-apple-system,sans-serif;font-size:13px;color:#1a1410;background:#fff;padding:28px 34px}
  .hd{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:16px;border-bottom:3px solid #b0522b;margin-bottom:20px}
  .hd-brand strong{font-size:22px;font-weight:800;color:#b0522b}
  .hd-brand span{display:block;font-size:12px;color:#666;margin-top:2px}
  .hd-meta{text-align:right;font-size:12px;color:#555;line-height:1.7}
  .hd-meta .title{font-size:18px;font-weight:800;color:#1a1410;display:block;margin-bottom:4px}
  .info{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:18px}
  .cell{border:1px solid #e8e2db;border-radius:8px;padding:8px 10px}
  .lbl{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9e8f84;display:block;margin-bottom:3px}
  .val{font-size:13px;color:#1a1410}
  .section{border:1px solid #e8e2db;border-left:3px solid #b0522b;border-radius:0 8px 8px 0;padding:12px 14px;background:#fffbf6;margin-bottom:14px}
  .section h3{font-size:14px;font-weight:800;margin-bottom:8px;color:#1a1410}
  .section p,.section li{font-size:13px;line-height:1.65;color:#1a1410;margin-bottom:10px}
  .section p:last-child,.section ul:last-child{margin-bottom:0}
  .section ul{margin:0 0 10px 18px}
  .status{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0 16px}
  .badge{display:inline-block;padding:6px 10px;border-radius:999px;border:1px solid #e8e2db;background:#fff;font-weight:700;font-size:12px}
  .ok{color:#2f7a4a;border-color:#c9e6d5;background:#eefaf3}
  .no{color:#8f2d2d;border-color:#efc8c8;background:#fff3f3}
  .sig{margin-top:10px;border-top:1px solid #d9d2ca;padding-top:10px;display:grid;grid-template-columns:1fr 1fr;gap:18px}
  .sig-line{border-top:1.5px solid #1a1410;padding-top:6px;margin-top:34px;font-size:11px;color:#666}
  .sig-val{display:block;font-size:16px;font-style:italic;color:#1a1410;margin-top:-26px;margin-bottom:6px}
  .footer{font-size:11px;color:#9e8f84;text-align:center;padding-top:14px;border-top:1px solid #e8e2db;line-height:1.8;margin-top:10px}
  @media print { body{padding:14px 18px} }
`;

function wrapFormDocument({ title, job, formTitle, bodyHtml, signedBadge }) {
  const esc = escFormHtml;
  const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  const insuranceName = job.insuranceAuthName || job.insuranceCompany || '[ Insurance Company ]';
  const signedDisplay = job.signedAt ? new Date(job.signedAt).toLocaleString() : '—';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>${esc(title)} - ${esc(job.id)}</title>
  <style>${FORM_PRINT_STYLES}</style>
</head>
<body>
  <div class="hd">
    <div class="hd-brand">
      <strong>AllDent PDR</strong>
      <span>${esc(formTitle)}</span>
      <span>1-855-425-5336 · alldentpdr@gmail.com</span>
    </div>
    <div class="hd-meta">
      <span class="title">${esc(formTitle.toUpperCase())}</span>
      <span>Job #${esc(job.id)}</span><br/>
      <span>Date: ${esc(dateStr)}</span>
    </div>
  </div>

  <div class="info">
    <div class="cell"><span class="lbl">Customer</span><span class="val">${esc(job.customerName || '—')}</span></div>
    <div class="cell"><span class="lbl">Vehicle</span><span class="val">${esc([job.year, job.make, job.model].filter(Boolean).join(' ') || '—')}</span></div>
    <div class="cell"><span class="lbl">Plate</span><span class="val">${esc(job.plate || '—')}</span></div>
    <div class="cell"><span class="lbl">VIN</span><span class="val" style="font-family:monospace">${esc(job.vin || '—')}</span></div>
    <div class="cell"><span class="lbl">Insurance Company</span><span class="val">${esc(insuranceName)}</span></div>
    <div class="cell"><span class="lbl">Signed At</span><span class="val">${esc(signedDisplay)}</span></div>
  </div>

  ${signedBadge ? `<div class="status">${signedBadge}</div>` : ''}

  ${bodyHtml}

  <div class="sig">
    <div class="sig-line">
      ${job.signatureName ? `<span class="sig-val">${esc(job.signatureName)}</span>` : ''}
      Customer Signature
    </div>
    <div class="sig-line">
      ${job.signedAt ? `<span class="sig-val">${esc(signedDisplay)}</span>` : ''}
      Date Signed
    </div>
  </div>

  <div class="footer">
    <strong>AllDent PDR · Paintless Dent Repair Shop</strong><br/>
    1-855-425-5336 · alldentpdr.com · alldentpdr@gmail.com
  </div>

  <script>window.onload = function(){ window.print(); }<\/script>
</body>
</html>`;
}

function buildRegistrationHtml(job) {
  const esc = escFormHtml;
  const insuranceName = job.insuranceAuthName || job.insuranceCompany || '[ Insurance Company ]';
  const directionMark = job.directionToPaySigned ? '✓ Agreed' : '✗ Not signed';
  const repairMark = job.repairAuthSigned ? '✓ Agreed' : '✗ Not signed';

  return wrapFormDocument({
    title: 'Registration Form',
    job,
    formTitle: 'Vehicle Registration Agreement',
    signedBadge: `
      <span class="badge ${job.directionToPaySigned ? 'ok' : 'no'}">${esc(directionMark)} · Direction to Pay</span>
      <span class="badge ${job.repairAuthSigned ? 'ok' : 'no'}">${esc(repairMark)} · Repair Authorization</span>
    `,
    bodyHtml: `
      <section class="section">
        <h3>Direction to Pay</h3>
        <p>
          I authorize <strong>${esc(insuranceName)}</strong> Insurance Company to pay All Dent PDR directly for repairs done to my vehicle and ANY rental charges during the time my vehicle is at the shop being repaired.
        </p>
        <p>
          I do hereby appoint All Dent PDR to accept on my behalf, any and all checks/drafts and to endorse all such checks/drafts for deposit to All Dent PDR account for payment for repairs to said vehicle, which have been accepted and released. The total amount of repair charges must be paid in full before the vehicle can be released for delivery or picked up. If insurance coverage pays either a portion of or the total amount due, I acknowledge that the insurance check/draft must be obtained by me or sent in advance by the insurance company and received by All Dent PDR. I also acknowledge that I must make arrangements with any lien holder or other payees to endorse the insurance check/draft prior to the release of the above repaired vehicle. I authorize any and all supplements payable directly to All Dent PDR for the consideration of repairs made to the vehicle. If I remove my vehicle from the shop prior to the completion of repairs, I agree to pay for parts, labor, handling fees, service charges, and rental car fees associated with the repair. To secure payment in amount of repairs, an expressed mechanics lien on the vehicle is acknowledged and I further agree to pay reasonable attorney's fees and court costs in the event legal action becomes necessary to enforce this contract. All Dent PDR may repossess my vehicle if payment is not secured.
        </p>
      </section>
      <section class="section">
        <h3>Repair Authorization</h3>
        <p>
          I hereby authorize All Dent PDR employees/contractors to operate my vehicle for the purpose of testing, inspection, delivery to and from for repairs. I acknowledge and agree that All Dent PDR will not be held responsible for loss or damage to the vehicle or articles left in the vehicle in case of fire, theft, vehicle accident, or any other cause beyond the control of All Dent PDR. Further, I acknowledge, that if closer analysis reveals additional repairs are necessary, either I or my insurance company will be contacted for authorization of any additional repair charges. If new parts listed in the insurance estimate are not available or replaceable by All Dent PDR, I authorize All Dent PDR to repair such parts when possible. Old parts will be disposed of unless otherwise instructed. I authorize All Dent PDR to manufacture access to dents that may not be accessible due to their location on the vehicle. And as such, All Dent PDR is not responsible for any unrelated prior damage (UPD) noted in the estimate or damage caused by prior work performed on the vehicle.
        </p>
        <p><strong>I authorize All Dent PDR to perform repairs on my vehicle per All Dent PDR estimate.</strong></p>
      </section>
    `,
  });
}

function buildLoanerAgreementHtml(job, loaner) {
  const esc = escFormHtml;
  const data = loaner || getLoanerAgreement(job) || {};
  const signedDisplay = data.signedAt ? new Date(data.signedAt).toLocaleString() : (job.signedAt ? new Date(job.signedAt).toLocaleString() : '—');
  const loanerMark = data.termsAccepted ? '✓ Agreed' : '✗ Not signed';
  const address = [job.address, job.city, job.state, job.zip].filter(Boolean).join(', ') || '—';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>AllDent PDR - Loaner Agreement - ${esc(job.id)}</title>
  <style>${FORM_PRINT_STYLES}</style>
</head>
<body>
  <div class="hd">
    <div class="hd-brand">
      <strong>AllDent PDR</strong>
      <span>Loaner Vehicle Agreement</span>
      <span>1-855-425-5336 · alldentpdr@gmail.com</span>
    </div>
    <div class="hd-meta">
      <span class="title">LOANER AGREEMENT</span>
      <span>Job #${esc(job.id)}</span><br/>
      <span>Date: ${esc(new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }))}</span>
    </div>
  </div>

  <div class="info">
    <div class="cell"><span class="lbl">Customer</span><span class="val">${esc(job.customerName || '—')}</span></div>
    <div class="cell"><span class="lbl">Vehicle</span><span class="val">${esc([job.year, job.make, job.model].filter(Boolean).join(' ') || '—')}</span></div>
    <div class="cell"><span class="lbl">Plate</span><span class="val">${esc(job.plate || '—')}</span></div>
    <div class="cell"><span class="lbl">Phone</span><span class="val">${esc(job.phone || '—')}</span></div>
    <div class="cell"><span class="lbl">Driver's License</span><span class="val">${esc(data.dlNumber || '—')} · ${esc(data.dlState || '—')}</span></div>
    <div class="cell"><span class="lbl">DL Expiration</span><span class="val">${esc(data.dlExpiration || '—')}</span></div>
  </div>

  <div class="status">
    <span class="badge ${data.termsAccepted ? 'ok' : 'no'}">${esc(loanerMark)} · Loaner Agreement</span>
  </div>

  <section class="section">
    <h3>Customer &amp; Driver Information</h3>
    <p><strong>Name:</strong> ${esc(job.customerName || '—')}</p>
    <p><strong>Address:</strong> ${esc(address)}</p>
    <p><strong>Phone:</strong> ${esc(job.phone || '—')}</p>
    <p><strong>Driver's License:</strong> ${esc(data.dlNumber || '—')} &nbsp;|&nbsp; <strong>State:</strong> ${esc(data.dlState || '—')} &nbsp;|&nbsp; <strong>Expires:</strong> ${esc(data.dlExpiration || '—')}</p>
    <p>
      Customer has requested the use of a loaner vehicle while customer's vehicle is being repaired;
      and All Dent PDR is willing to loan customer a vehicle at no charge, used as a courtesy vehicle
      and not a rental, subject to the terms and conditions of this Agreement.
    </p>
  </section>

  <section class="section">
    <h3>Driver &amp; Use</h3>
    <p>
      Only the customer listed above is authorized to operate the loaner vehicle unless prior written
      approval is given by the repair facility. The customer confirms they are at least 25 years of age
      and hold a valid driver's license.
    </p>
    <p>The loaner vehicle is <strong>PROHIBITED</strong> to be used for:</p>
    <ul>
      <li>Commercial purposes (rideshare, delivery, etc.)</li>
      <li>Racing, off-road use, or illegal activities</li>
      <li>Towing or hauling</li>
      <li>Transporting hazardous or illegal materials</li>
      <li>Allowing unauthorized drivers to operate the vehicle</li>
    </ul>
  </section>

  <section class="section">
    <h3>Insurance &amp; Responsibility</h3>
    <p>
      The Customer confirms they carry valid automobile insurance that includes liability and collision
      coverage ($60,000.00 bodily injury each person / $120,000.00 per accident / $20,000.00 property damage).
    </p>
    <p>
      The Customer's insurance will be primary in the event of any traffic/driving violation, accident,
      damage, theft, or loss.
    </p>
    <p>
      The Customer agrees to be financially responsible for all damages, traffic infractions, insurance
      deductibles, loss of use, towing, impound fees, and diminished value.
    </p>
  </section>

  <section class="section">
    <h3>Condition &amp; Return</h3>
    <p>
      The Customer acknowledges receipt of the loaner vehicle in good operating condition, except existing
      damage as noted at time of vehicle assignment.
    </p>
    <p>
      The Customer agrees that if any mechanical trouble with the vehicle including, but not limited to,
      warning lights, smoke or strange noises, Customer will pull over as soon as it is reasonable and
      practical to do so and call for assistance. If Customer fails to do so and damage occurs to the
      vehicle, the Customer may be held responsible for said damage.
    </p>
    <p>
      The Customer is expected to return the vehicle immediately upon completion of repairs or upon
      request by the Repair Facility and return vehicle in the same condition as provided. Failure to
      return the vehicle as agreed may result in daily charges and/or reporting the vehicle as unauthorized use.
    </p>
    <p>
      The vehicle must be returned with the same fuel level as provided. Excessive mileage, smoking,
      pet damage, cleaning, or misuse may result in additional charges. The Repair Facility is not
      responsible for personal items left in the loaner vehicle.
    </p>
  </section>

  <section class="section">
    <h3>Liability</h3>
    <p>
      The Customer agrees to indemnify and hold harmless the repair facility from any claims, losses,
      damages, or expenses arising from the use or operation of the loaner vehicle.
    </p>
  </section>

  <div class="sig">
    <div class="sig-line">
      ${data.signatureName || job.signatureName ? `<span class="sig-val">${esc(data.signatureName || job.signatureName)}</span>` : ''}
      Customer Signature
    </div>
    <div class="sig-line">
      ${signedDisplay !== '—' ? `<span class="sig-val">${esc(signedDisplay)}</span>` : ''}
      Date Signed
    </div>
  </div>

  <div class="footer">
    <strong>AllDent PDR · Paintless Dent Repair Shop</strong><br/>
    1-855-425-5336 · alldentpdr.com · alldentpdr@gmail.com
  </div>

  <script>window.onload = function(){ window.print(); }<\/script>
</body>
</html>`;
}

function JobNotesPanel({ job, adminEmail, onUpdated }) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  const notes = [...(job.jobNotes || [])]
    .filter((note) => note.visibility !== 'customer')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const saveNote = async () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setMessage({ type: 'err', text: 'Enter a note before saving.' });
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      const updated = await appendJobNote(job.id, {
        body: trimmed,
        visibility: 'internal',
        author: adminEmail || 'Staff',
      });
      setDraft('');
      onUpdated(updated);
      setMessage({ type: 'ok', text: 'Note saved.' });
    } catch (err) {
      setMessage({ type: 'err', text: err.message || 'Unable to save note.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="job-notes-panel">
      <p className="cell-sub" style={{ margin: '0 0 8px' }}>Internal notes for your team — not visible to the customer.</p>
      <div className="job-notes-list" aria-label="Job notes">
        {!notes.length && (
          <p className="cell-sub" style={{ margin: 0 }}>No internal notes yet.</p>
        )}
        {notes.map((note) => (
          <article key={note.id} className="job-note-item is-internal">
            <div className="job-note-head">
              <span className="job-note-badge is-internal">Internal</span>
              <span className="cell-sub" style={{ margin: 0 }}>
                {note.author || 'Staff'} · {new Date(note.createdAt).toLocaleString()}
              </span>
            </div>
            <p className="job-note-body">{note.body}</p>
          </article>
        ))}
      </div>

      <div className="job-notes-compose">
        <label htmlFor={`job-note-${job.id}`}>Add internal note</label>
        <textarea
          id={`job-note-${job.id}`}
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Parts on order, panel access issue, tech assignment…"
        />
        <div className="job-notes-actions">
          <button type="button" className="button primary sm" onClick={saveNote} disabled={saving}>
            {saving ? 'Saving…' : 'Save note'}
          </button>
        </div>
        {message && (
          <p className={`job-notes-msg ${message.type === 'ok' ? 'is-ok' : 'is-err'}`}>{message.text}</p>
        )}
      </div>
    </div>
  );
}

function CustomerNotificationsPanel({ job, adminEmail, onUpdated, onNotificationChange }) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [pushingId, setPushingId] = useState(null);
  const [sendingStatus, setSendingStatus] = useState(false);
  const [message, setMessage] = useState(null);

  const notifications = [...(job.jobNotes || [])]
    .filter((note) => note.visibility === 'customer')
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const sendNoteEmail = async (noteBody) => {
    const res = await fetch('/api/send-job-note-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: job.id,
        customerName: job.customerName,
        email: job.email,
        status: job.status,
        year: job.year,
        make: job.make,
        model: job.model,
        plate: job.plate,
        note: noteBody,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Email failed');
  };

  const sendStatusEmail = async (customNote = '') => {
    const res = await fetch('/api/send-status-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jobId: job.id,
        customerName: job.customerName,
        email: job.email,
        status: job.status,
        year: job.year,
        make: job.make,
        model: job.model,
        plate: job.plate,
        customNote: customNote.trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Email failed');
  };

  const postToPortal = async () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setMessage({ type: 'err', text: 'Enter a message before posting.' });
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      const updated = await appendJobNote(job.id, {
        body: trimmed,
        visibility: 'customer',
        author: adminEmail || 'Staff',
      });
      setDraft('');
      onUpdated(updated);
      setMessage({ type: 'ok', text: 'Posted to customer portal (email not sent).' });
    } catch (err) {
      setMessage({ type: 'err', text: err.message || 'Unable to post update.' });
    } finally {
      setSaving(false);
    }
  };

  const sendToCustomer = async () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setMessage({ type: 'err', text: 'Enter a message before sending.' });
      return;
    }
    if (!job.email) {
      setMessage({ type: 'err', text: 'No customer email on file.' });
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      let updated = await appendJobNote(job.id, {
        body: trimmed,
        visibility: 'customer',
        author: adminEmail || 'Staff',
      });
      await sendNoteEmail(trimmed);
      const newNote = updated.jobNotes[updated.jobNotes.length - 1];
      if (newNote?.id) {
        updated = await markJobNoteNotified(job.id, newNote.id);
      }
      setDraft('');
      onUpdated(updated);
      setMessage({ type: 'ok', text: `Update posted and emailed to ${job.email}.` });
    } catch (err) {
      setMessage({ type: 'err', text: err.message || 'Unable to send update.' });
    } finally {
      setSaving(false);
    }
  };

  const pushNotification = async (note) => {
    if (!job.email) {
      setMessage({ type: 'err', text: 'No customer email on file.' });
      return;
    }
    setPushingId(note.id);
    setMessage(null);
    try {
      await sendNoteEmail(note.body);
      const updated = await markJobNoteNotified(job.id, note.id);
      onUpdated(updated);
      setMessage({ type: 'ok', text: `Email sent to ${job.email}.` });
    } catch (err) {
      setMessage({ type: 'err', text: err.message || 'Unable to notify customer.' });
    } finally {
      setPushingId(null);
    }
  };

  const handleStatusPush = async () => {
    if (!job.email) {
      setMessage({ type: 'err', text: 'No customer email on file.' });
      return;
    }
    setSendingStatus(true);
    setMessage(null);
    try {
      await sendStatusEmail(draft);
      const updated = await updateVehicle(job.id, { lastNotifiedAt: new Date().toISOString() });
      onUpdated(updated);
      setMessage({ type: 'ok', text: `Status update (${job.status}) sent to ${job.email}.` });
    } catch (err) {
      setMessage({ type: 'err', text: err.message || 'Unable to send status update.' });
    } finally {
      setSendingStatus(false);
    }
  };

  return (
    <div className="customer-notifications-panel">
      <div className="customer-notifications-settings">
        <label className="checkbox-row" style={{ margin: 0 }}>
          <input
            type="checkbox"
            checked={Boolean(job.notificationsEnabled)}
            onChange={(e) => onNotificationChange(job.id, 'notificationsEnabled', e.target.checked)}
          />
          <span style={{ fontSize: 13 }}>Auto status alerts enabled</span>
        </label>
        <select
          value={job.notificationChannel || 'email'}
          onChange={(e) => onNotificationChange(job.id, 'notificationChannel', e.target.value)}
          aria-label="Notification channel"
        >
          <option value="email">Email</option>
          <option value="web-push">Web Push</option>
        </select>
      </div>
      <p className="cell-sub" style={{ margin: '8px 0 0' }}>
        {job.email ? <>Customer email: <strong>{job.email}</strong></> : 'No customer email on file.'}
        {job.lastNotifiedAt ? <> · Last emailed {new Date(job.lastNotifiedAt).toLocaleString()}</> : ''}
      </p>

      <div className="job-notes-list" aria-label="Customer notifications" style={{ marginTop: 14 }}>
        {!notifications.length && (
          <p className="cell-sub" style={{ margin: 0 }}>No customer updates posted yet.</p>
        )}
        {notifications.map((note) => (
          <article key={note.id} className="job-note-item is-customer">
            <div className="job-note-head">
              <span className="job-note-badge is-customer">Customer update</span>
              <span className="cell-sub" style={{ margin: 0 }}>
                {note.author || 'Staff'} · {new Date(note.createdAt).toLocaleString()}
                {note.notifiedAt ? ' · Emailed' : ' · Portal only'}
              </span>
            </div>
            <p className="job-note-body">{note.body}</p>
            {!note.notifiedAt && (
              <button
                type="button"
                className="button primary sm"
                onClick={() => pushNotification(note)}
                disabled={pushingId === note.id || !job.email}
              >
                {pushingId === note.id ? 'Sending…' : 'Email customer'}
              </button>
            )}
          </article>
        ))}
      </div>

      <div className="job-notes-compose" style={{ marginTop: 14 }}>
        <label htmlFor={`customer-notif-${job.id}`}>New customer update</label>
        <textarea
          id={`customer-notif-${job.id}`}
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Repair progress update the customer should see…"
        />
        <div className="job-notes-actions">
          <button type="button" className="button ghost sm" onClick={postToPortal} disabled={saving}>
            {saving ? 'Saving…' : 'Post to portal only'}
          </button>
          <button type="button" className="button primary sm" onClick={sendToCustomer} disabled={saving || !job.email}>
            {saving ? 'Sending…' : 'Post & email customer'}
          </button>
          <button
            type="button"
            className="button ghost sm"
            onClick={handleStatusPush}
            disabled={sendingStatus || !job.email}
            title={`Send the standard ${job.status} status email`}
          >
            {sendingStatus ? 'Sending…' : `Send status email (${job.status})`}
          </button>
        </div>
        {message && (
          <p className={`job-notes-msg ${message.type === 'ok' ? 'is-ok' : 'is-err'}`}>{message.text}</p>
        )}
      </div>
    </div>
  );
}

function JobDetail({ v, onClose, onStatusChange, onNotificationChange, onRelease, onDelete, onJobUpdated, adminEmail }) {
  const loaner = getLoanerAgreement(v);
  const hasLoaner = Boolean(loaner?.loanerProvided || v.requiresLoaner);
  const hasRegistrationData = Boolean(
    v.directionToPaySigned ||
    v.repairAuthSigned ||
    v.signatureName ||
    v.signedAt ||
    v.insuranceAuthName
  );

  const handlePrintRegistration = () => {
    openPrintWindow(buildRegistrationHtml(v));
  };

  const handlePrintLoanerAgreement = () => {
    openPrintWindow(buildLoanerAgreementHtml(v, loaner));
  };

  return (
    <div className="job-inline-detail">
      <div className="jid-header">
        <div>
          <p className="crumb" style={{ margin: 0 }}>{v.id} &nbsp;·&nbsp; {v.plate}</p>
          <h3 style={{ margin: '2px 0 0' }}>{v.year} {v.make} {v.model}</h3>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" className="button ghost sm jid-delete" onClick={() => onDelete(v.id)} title="Delete this job">🗑 Delete job</button>
          <button type="button" className="job-drawer-close" onClick={onClose} aria-label="Collapse detail">✕ Close</button>
        </div>
      </div>

      <div className="jid-body">
        {/* Left column */}
        <div className="jid-col">
          <h4 className="form-section-label">Status</h4>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className={statusBadge(v.status)}>{v.status}</span>
            <select value={v.status} onChange={(e) => onStatusChange(v.id, e.target.value)}>
              {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>

          <h4 className="form-section-label" style={{ marginTop: 18 }}>Job Notes</h4>
          <JobNotesPanel job={v} adminEmail={adminEmail} onUpdated={onJobUpdated} />

          <h4 className="form-section-label" style={{ marginTop: 18 }}>Customer Notifications</h4>
          <CustomerNotificationsPanel
            job={v}
            adminEmail={adminEmail}
            onUpdated={onJobUpdated}
            onNotificationChange={onNotificationChange}
          />

          <h4 className="form-section-label" style={{ marginTop: 18 }}>Registration Form</h4>
          <div className="job-form-card">
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: v.directionToPaySigned ? 'var(--sage,#4a7a5c)' : 'var(--muted,#9e8f84)' }}>
                {v.directionToPaySigned ? '✓' : '✗'} Direction to Pay
              </span>
              <span style={{ fontSize: 12, fontWeight: 600, color: v.repairAuthSigned ? 'var(--sage,#4a7a5c)' : 'var(--muted,#9e8f84)' }}>
                {v.repairAuthSigned ? '✓' : '✗'} Repair Authorization
              </span>
            </div>
            <div style={{ display: 'grid', gap: 4, marginBottom: 10 }}>
              <span className="cell-sub" style={{ margin: 0 }}>
                Signature: {v.signatureName || '—'}
              </span>
              <span className="cell-sub" style={{ margin: 0 }}>
                Insurance: {v.insuranceAuthName || v.insuranceCompany || '—'}
              </span>
              {v.signedAt && (
                <span className="cell-sub" style={{ margin: 0 }}>
                  Signed: {new Date(v.signedAt).toLocaleString()}
                </span>
              )}
            </div>
            <button
              type="button"
              className="button primary sm"
              onClick={handlePrintRegistration}
            >
              View / Print Registration
            </button>
            {!hasRegistrationData && (
              <p className="cell-sub" style={{ margin: '8px 0 0' }}>No signed registration data on this job yet.</p>
            )}
          </div>

          <h4 className="form-section-label" style={{ marginTop: 18 }}>Loaner Agreement</h4>
          <div className="job-form-card job-form-card--loaner">
            <div className="job-form-card-head">
              <span style={{ fontSize: 12, fontWeight: 600, color: hasLoaner && loaner?.termsAccepted ? 'var(--sage,#4a7a5c)' : 'var(--muted,#9e8f84)' }}>
                {hasLoaner
                  ? `${loaner?.termsAccepted ? '✓' : '✗'} Loaner vehicle requested`
                  : 'Loaner agreement (optional)'}
              </span>
            </div>
            {hasLoaner ? (
              <div style={{ display: 'grid', gap: 4, marginBottom: 10 }}>
                <span className="cell-sub" style={{ margin: 0 }}>
                  Driver&apos;s license: {loaner?.dlNumber || '—'} · {loaner?.dlState || '—'} · Exp {loaner?.dlExpiration || '—'}
                </span>
                {loaner?.signedAt && (
                  <span className="cell-sub" style={{ margin: 0 }}>
                    Agreement signed: {new Date(loaner.signedAt).toLocaleString()}
                  </span>
                )}
              </div>
            ) : (
              <p className="cell-sub" style={{ margin: '0 0 10px' }}>No loaner requested at registration. You can still issue or print the agreement in shop.</p>
            )}
            <button type="button" className="button primary sm" onClick={handlePrintLoanerAgreement}>
              View / Print Loaner Agreement
            </button>
          </div>

          <h4 className="form-section-label" style={{ marginTop: 18 }}>Vehicle Release</h4>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {hasVehicleRelease(v) && (
              <span style={{ fontSize: 12, color: 'var(--sage,#4a7a5c)', fontWeight: 600 }}>✓ Signed {v.releaseFormData.signedAt || ''}</span>
            )}
            <button type="button" className="button primary sm" onClick={() => onRelease(v)}>
              {hasVehicleRelease(v) ? '📋 View / Re-sign Release' : '📋 Issue Vehicle Release'}
            </button>
          </div>
          {v.releaseFormData?.notes && (
            <div style={{ marginTop: 10 }}>
              <span className="jd-label">Release Notes</span>
              <p style={{ fontSize: 14, lineHeight: 1.6, margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{v.releaseFormData.notes}</p>
            </div>
          )}

          <h4 className="form-section-label" style={{ marginTop: 18 }}>Customer</h4>
          <div className="job-drawer-grid">
            <div><span className="jd-label">Name</span><span className="jd-val">{v.customerName || '—'}</span></div>
            <div><span className="jd-label">Email</span><span className="jd-val">{v.email || '—'}</span></div>
            <div><span className="jd-label">Cell phone</span><span className="jd-val">{v.phone || '—'}</span></div>
            <div><span className="jd-label">Home phone</span><span className="jd-val">{v.homePhone || '—'}</span></div>
            <div><span className="jd-label">Address</span><span className="jd-val">{[v.address, v.city, v.state, v.zip].filter(Boolean).join(', ') || '—'}</span></div>
            <div><span className="jd-label">How heard</span><span className="jd-val">{v.howHeardAboutUs || '—'}</span></div>
          </div>
        </div>

        {/* Right column */}
        <div className="jid-col">
          <h4 className="form-section-label">Vehicle</h4>
          <div className="job-drawer-grid">
            <div><span className="jd-label">Year / Make / Model</span><span className="jd-val">{v.year} {v.make} {v.model}</span></div>
            <div><span className="jd-label">Color</span><span className="jd-val">{v.color || '—'}</span></div>
            <div><span className="jd-label">Plate</span><span className="jd-val">{v.plate || '—'}</span></div>
            <div><span className="jd-label">VIN</span><span className="jd-val" style={{ fontFamily: 'monospace', fontSize: 13 }}>{v.vin || '—'}</span></div>
          </div>

          <h4 className="form-section-label" style={{ marginTop: 18 }}>Insurance</h4>
          <div className="job-drawer-grid">
            <div><span className="jd-label">Company</span><span className="jd-val">{v.insuranceCompany || '—'}</span></div>
            <div><span className="jd-label">Deductible</span><span className="jd-val">{v.deductible || '—'}</span></div>
            <div><span className="jd-label">Claim #</span><span className="jd-val">{v.claimNumber || '—'}</span></div>
          </div>

          {v.notes && (
            <>
              <h4 className="form-section-label" style={{ marginTop: 18 }}>Intake Notes</h4>
              <p style={{ fontSize: 14, lineHeight: 1.6, margin: 0, whiteSpace: 'pre-wrap' }}>{v.notes}</p>
            </>
          )}

          <p className="cell-sub" style={{ marginTop: 16 }}>
            Registered {new Date(v.createdAt).toLocaleDateString()} · Updated {new Date(v.updatedAt).toLocaleDateString()}
          </p>
        </div>
      </div>
    </div>
  );
}

function JobsView({ vehicles, loading, focusJobId, onStatusChange, onNotificationChange, onRelease, onDelete, onJobUpdated, adminEmail }) {
  const [selectedId, setSelectedId] = useState(null);
  const [queue, setQueue] = useState('open');

  useEffect(() => {
    if (!focusJobId) return;
    const job = vehicles.find((item) => item.id === focusJobId);
    if (!job) return;
    setQueue(job.status === 'Complete' ? 'closed' : 'open');
    setSelectedId(job.id);
  }, [focusJobId, vehicles]);

  const toggle = (id) => setSelectedId((cur) => cur === id ? null : id);

  const openJobs   = vehicles.filter((v) => v.status !== 'Complete');
  const closedJobs = vehicles.filter((v) => v.status === 'Complete');
  const shown      = queue === 'open' ? openJobs : closedJobs;
  const emptyCopy  = queue === 'open' ? 'No open jobs.' : 'No closed jobs yet.';

  return (
    <section className="panel jobs-view">
      <div className="panel-head">
        <div>
          <h3>All jobs</h3>
          <p className="meta" style={{ margin: '2px 0 0' }}>{shown.length} {shown.length === 1 ? 'job' : 'jobs'} &mdash; tap a job to expand details</p>
        </div>
      </div>
      <div className="queue-tabs jobs-filter-tabs">
        <button
          type="button"
          className={`queue-tab${queue === 'open' ? ' active' : ''}`}
          onClick={() => { setQueue('open'); setSelectedId(null); }}
        >Open <span className="queue-count">{openJobs.length}</span></button>
        <button
          type="button"
          className={`queue-tab${queue === 'closed' ? ' active' : ''}`}
          onClick={() => { setQueue('closed'); setSelectedId(null); }}
        >Closed <span className="queue-count">{closedJobs.length}</span></button>
      </div>
      <div className="jobs-desktop-table table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: 28 }}></th>
              <th>Job</th>
              <th>Vehicle</th>
              <th>Customer</th>
              <th>Status</th>
              <th>Notifications</th>
              <th>Release</th>
              <th style={{ width: 48 }}></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((v) => {
              const isOpen = selectedId === v.id;
              return (
                <Fragment key={v.id}>
                  <tr
                    className={`job-row-clickable${isOpen ? ' is-expanded' : ''}`}
                    onClick={() => toggle(v.id)}
                  >
                    <td style={{ textAlign: 'center', color: 'var(--muted)', fontSize: 10, paddingRight: 0 }}>
                      {isOpen ? '▼' : '▶'}
                    </td>
                    <td>
                      <div className="cell-strong">{v.id}</div>
                      <div className="cell-sub">{v.plate}</div>
                    </td>
                    <td>
                      <div className="cell-strong">{v.year} {v.make} {v.model}</div>
                      <div className="cell-sub">Updated {new Date(v.updatedAt).toLocaleDateString()}</div>
                    </td>
                    <td>
                      <div className="cell-strong">{v.customerName}</div>
                      <div className="cell-sub">{v.email}</div>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <select value={v.status} onChange={(e) => onStatusChange(v.id, e.target.value)}>
                        {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="row-actions">
                        <label className="checkbox-row" style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={Boolean(v.notificationsEnabled)}
                            onChange={(e) => onNotificationChange(v.id, 'notificationsEnabled', e.target.checked)}
                          />
                          <span style={{ fontSize: 13 }}>Alerts</span>
                        </label>
                        <select
                          value={v.notificationChannel || 'email'}
                          onChange={(e) => onNotificationChange(v.id, 'notificationChannel', e.target.value)}
                        >
                          <option value="email">Email</option>
                          <option value="web-push">Web Push</option>
                        </select>
                      </div>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className={`button sm ${hasVehicleRelease(v) ? 'ghost' : 'primary'}`}
                        onClick={() => onRelease(v)}
                        title={hasVehicleRelease(v) ? 'View signed release' : 'Issue vehicle release form'}
                      >
                        {hasVehicleRelease(v) ? '✓ Release' : '📋 Release'}
                      </button>
                    </td>
                    <td onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center' }}>
                      <button
                        type="button"
                        className="btn-delete-job"
                        onClick={() => onDelete(v.id)}
                        title="Delete job"
                        aria-label="Delete job"
                      >🗑</button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="job-detail-tr">
                      <td colSpan={8} className="job-detail-td">
                        <JobDetail
                          v={v}
                          onClose={() => setSelectedId(null)}
                          onStatusChange={onStatusChange}
                          onNotificationChange={onNotificationChange}
                          onRelease={(job) => { setSelectedId(null); onRelease(job); }}
                          onDelete={(id) => { setSelectedId(null); onDelete(id); }}
                          onJobUpdated={onJobUpdated}
                          adminEmail={adminEmail}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!loading && !shown.length && (
              <tr><td colSpan={8} className="kanban-empty">{emptyCopy}</td></tr>
            )}
            {loading && (
              <tr><td colSpan={8} className="kanban-empty">Loading…</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="jobs-mobile-list">
        {loading && <p className="kanban-empty">Loading…</p>}
        {!loading && !shown.length && <p className="kanban-empty">{emptyCopy}</p>}
        {shown.map((v) => {
          const isOpen = selectedId === v.id;
          const phoneHref = leadPhoneHref(v.phone);
          const vehicleLabel = [v.year, v.make, v.model].filter(Boolean).join(' ') || 'Vehicle';
          return (
            <article key={v.id} className={`job-card${isOpen ? ' is-open' : ''}`}>
              <button type="button" className="job-card-main" onClick={() => toggle(v.id)} aria-expanded={isOpen}>
                <div className="job-card-top">
                  <strong>{vehicleLabel}</strong>
                  <span className={statusBadge(v.status)}>{v.status}</span>
                </div>
                <div className="job-card-meta">
                  <span>{v.id}</span>
                  {v.plate && <span>{v.plate}</span>}
                  <span>{formatLeadDate(v.updatedAt)}</span>
                </div>
                <p className="job-card-customer">{v.customerName || '—'}</p>
              </button>
              <div className="job-card-actions">
                {phoneHref ? (
                  <a className="job-card-link" href={phoneHref}>{v.phone}</a>
                ) : (
                  <span className="job-card-link is-muted">No phone</span>
                )}
                {v.email && <a className="job-card-link" href={`mailto:${v.email}`}>{v.email}</a>}
                <select
                  className="job-card-status"
                  value={v.status}
                  onChange={(e) => onStatusChange(v.id, e.target.value)}
                  aria-label={`Status for ${vehicleLabel}`}
                >
                  {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <button
                  type="button"
                  className={`button sm ${hasVehicleRelease(v) ? 'ghost' : 'primary'}`}
                  onClick={() => onRelease(v)}
                  title={hasVehicleRelease(v) ? 'View signed release' : 'Issue vehicle release form'}
                >
                  {hasVehicleRelease(v) ? '✓ Release' : 'Release'}
                </button>
                <button
                  type="button"
                  className="btn-delete-job"
                  onClick={() => onDelete(v.id)}
                  title="Delete job"
                  aria-label="Delete job"
                >🗑</button>
              </div>
              {isOpen && (
                <div className="job-card-detail">
                  <JobDetail
                    v={v}
                    onClose={() => setSelectedId(null)}
                    onStatusChange={onStatusChange}
                    onNotificationChange={onNotificationChange}
                    onRelease={(job) => { setSelectedId(null); onRelease(job); }}
                    onDelete={(id) => { setSelectedId(null); onDelete(id); }}
                    onJobUpdated={onJobUpdated}
                    adminEmail={adminEmail}
                  />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

const LEAD_STATUSES = ['New', 'Contacted', 'Quoted', 'Referred', 'Converted', 'Closed', 'Waitlist', 'Spam'];

const ASSIGNMENT_LABELS = {
  offered: 'Offered',
  accepted: 'Accepted',
  declined: 'Declined',
  completed: 'Completed',
};

function assignmentLabel(status) {
  return ASSIGNMENT_LABELS[status] || 'Offered';
}

function sourceLabel(src) {
  if (!src) return 'Organic';
  const s = src.toLowerCase();
  if (s.includes('google')) return 'Google';
  if (s.includes('facebook') || s.includes('meta') || s.includes('fb') || s.includes('instagram') || s.includes('ig')) return 'Meta';
  return src.charAt(0).toUpperCase() + src.slice(1);
}

function sourceBadgeClass(src) {
  const lbl = sourceLabel(src);
  if (lbl === 'Google') return 'source-badge google';
  if (lbl === 'Meta') return 'source-badge meta';
  if (!src) return 'source-badge organic';
  return 'source-badge other';
}

function leadPhoneHref(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits ? `tel:+1${digits.replace(/^1/, '')}` : null;
}

function formatLeadDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function LeadAssignControl({ lead, vendors, onAssign }) {
  const choices = vendors.filter((v) => v.active || v.id === lead.assigned_vendor_id);
  const vendor = vendors.find((v) => v.id === lead.assigned_vendor_id);
  return (
    <label className="lead-assign">
      <span>Send to vendor</span>
      <select
        value={lead.assigned_vendor_id || ''}
        onChange={(e) => onAssign(lead.id, e.target.value)}
        aria-label={`Assign ${lead.name || 'lead'} to a vendor`}
      >
        <option value="">Keep in house</option>
        {choices.map((v) => (
          <option key={v.id} value={v.id}>
            {v.company_name}{v.city ? ` · ${v.city}` : ''}{v.active ? '' : ' (inactive)'}
          </option>
        ))}
      </select>
      {vendor && (
        <span className="cell-sub">
          {vendor.company_name} · {assignmentLabel(lead.assignment_status)}
          {lead.vendor_response_note ? ` — ${lead.vendor_response_note}` : ''}
        </span>
      )}
    </label>
  );
}

function LeadDetailFields({ lead: l, vendors, onAssign }) {
  return (
    <div className="lead-detail-fields">
      <div><span className="jd-label">Vehicle</span> <span className="jd-val">{l.vehicle || '—'}</span></div>
      {l.location && <div><span className="jd-label">Location</span> <span className="jd-val">{l.location}</span></div>}
      {(l.area_status || l.is_waitlist) && (
        <div>
          <span className="jd-label">Service area</span>{' '}
          <span className="jd-val">
            <AreaBadge lead={l} />
            {l.area_label ? ` ${l.area_label}` : ''}
          </span>
        </div>
      )}
      {(l.utm_campaign || l.utm_term || l.utm_content) && (
        <div>
          <span className="jd-label">Campaign</span>{' '}
          <span className="jd-val">{[l.utm_campaign, l.utm_term, l.utm_content].filter(Boolean).join(' · ') || '—'}</span>
        </div>
      )}
      <LeadAssignControl lead={l} vendors={vendors} onAssign={onAssign} />
      <div><span className="jd-label">Full Note</span></div>
      <p className="lead-detail-note">{l.message || '—'}</p>
    </div>
  );
}

function isWaitlistLead(lead) {
  return Boolean(lead?.is_waitlist || lead?.area_status === 'out_of_area' || lead?.status === 'Waitlist');
}

function AreaBadge({ lead }) {
  if (lead?.area_status === 'in_area') return <span className="area-badge in">In area</span>;
  if (lead?.area_status === 'out_of_area' || lead?.is_waitlist) return <span className="area-badge out">Out of area</span>;
  return null;
}

function LeadsView({ leads, vendors, loading, focusLeadId, onStatusChange, onAssign, onDelete, mode = 'leads' }) {
  const [filter, setFilter] = useState('all');
  const [areaFilter, setAreaFilter] = useState('all');
  const [selectedId, setSelectedId] = useState(null);
  const waitlistMode = mode === 'waitlist';
  const sourceLeads = waitlistMode ? leads.filter(isWaitlistLead) : leads;

  useEffect(() => {
    if (!focusLeadId) return;
    if (!sourceLeads.some((lead) => lead.id === focusLeadId)) return;
    setFilter('all');
    setAreaFilter('all');
    setSelectedId(focusLeadId);
  }, [focusLeadId, leads]);

  const toggle = (id) => setSelectedId((cur) => cur === id ? null : id);

  const areaNames = [...new Set(sourceLeads.map((lead) => lead.area_label).filter(Boolean))];
  const areaScoped = areaFilter === 'all'
    ? sourceLeads
    : sourceLeads.filter((lead) => (lead.area_label || 'Unlabeled') === areaFilter);

  const total = areaScoped.length;
  const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0]));
  areaScoped.forEach((l) => { if (byStatus[l.status] !== undefined) byStatus[l.status]++; });

  const googleCount = areaScoped.filter((l) => sourceLabel(l.utm_source) === 'Google').length;
  const metaCount   = areaScoped.filter((l) => sourceLabel(l.utm_source) === 'Meta').length;
  const organicCount = areaScoped.filter((l) => !l.utm_source).length;
  const otherCount  = total - googleCount - metaCount - organicCount;

  const shown = filter === 'all' ? areaScoped : areaScoped.filter((l) => l.status === filter);
  const emptyCopy = waitlistMode
    ? (areaFilter === 'all'
      ? 'No one is on the waitlist yet. People outside the current service area will show up here.'
      : `No waitlist entries for ${areaFilter}.`)
    : (filter === 'all'
      ? 'No leads yet — contact form submissions will appear here.'
      : `No leads with status "${filter}".`);

  return (
    <section className="panel leads-view">
      <div className="panel-head">
        <div>
          <h3>{waitlistMode ? 'Waitlist' : 'Leads & Analytics'}</h3>
          <p className="meta" style={{ margin: '2px 0 0' }}>
            {waitlistMode
              ? 'People outside the town you are in now. Filter by area when you move, so the next storm town is ready to hear from you.'
              : `${total} total leads from website & Meta Lead Ads · tap a status to filter`}
          </p>
        </div>
      </div>
      {waitlistMode && (
        <label className="waitlist-area-filter">
          Area
          <select value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)}>
            <option value="all">All areas</option>
            {areaNames.map((name) => <option key={name} value={name}>{name}</option>)}
            {sourceLeads.some((lead) => !lead.area_label) && <option value="Unlabeled">No area name</option>}
          </select>
        </label>
      )}

      <div className="leads-kpi-row">
        <div className="leads-kpi"><span className="leads-kpi-val">{total}</span><span className="leads-kpi-lbl">{waitlistMode ? 'On the waitlist' : 'Total Leads'}</span></div>
        <div className="leads-kpi accent-rust"><span className="leads-kpi-val">{byStatus['New']}</span><span className="leads-kpi-lbl">New</span></div>
        <div className="leads-kpi accent-sage"><span className="leads-kpi-val">{byStatus['Converted']}</span><span className="leads-kpi-lbl">Converted</span></div>
        <div className="leads-kpi accent-google"><span className="leads-kpi-val">{googleCount}</span><span className="leads-kpi-lbl">Google Ads</span></div>
        <div className="leads-kpi accent-meta"><span className="leads-kpi-val">{metaCount}</span><span className="leads-kpi-lbl">Meta / FB</span></div>
        <div className="leads-kpi accent-muted"><span className="leads-kpi-val">{organicCount}</span><span className="leads-kpi-lbl">Organic / Direct</span></div>
        {byStatus['Spam'] > 0 && <div className="leads-kpi accent-warn"><span className="leads-kpi-val">{byStatus['Spam']}</span><span className="leads-kpi-lbl">Auto-flagged Spam</span></div>}
        {otherCount > 0 && <div className="leads-kpi"><span className="leads-kpi-val">{otherCount}</span><span className="leads-kpi-lbl">Other</span></div>}
      </div>

      <div className="queue-tabs leads-filter-tabs">
        <button type="button" className={`queue-tab${filter === 'all' ? ' active' : ''}`} onClick={() => setFilter('all')}>
          All <span className="queue-count">{total}</span>
        </button>
        {LEAD_STATUSES.map((s) => (
          <button key={s} type="button" className={`queue-tab${filter === s ? ' active' : ''}`} onClick={() => setFilter(s)}>
            {s} <span className="queue-count">{byStatus[s]}</span>
          </button>
        ))}
      </div>

      <div className="leads-desktop-table table-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th style={{ width: 28 }}></th>
              <th>Date</th>
              <th>Name</th>
              <th>Contact</th>
              <th>Vehicle / Note</th>
              <th>Source</th>
              <th>Campaign / Keyword</th>
              <th>Status</th>
              <th style={{ width: 48 }}></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => {
              const isOpen = selectedId === l.id;
              return (
                <Fragment key={l.id}>
                  <tr
                    className={`job-row-clickable${isOpen ? ' is-expanded' : ''}`}
                    onClick={() => toggle(l.id)}
                    title="Click to view full vehicle and note"
                  >
                    <td style={{ textAlign: 'center', color: 'var(--muted)', fontSize: 10, paddingRight: 0 }}>
                      {isOpen ? '▼' : '▶'}
                    </td>
                    <td>
                      <div className="cell-strong">{new Date(l.created_at).toLocaleDateString()}</div>
                      <div className="cell-sub">{l.id}</div>
                    </td>
                    <td>
                      <div className="cell-strong">{l.name} <AreaBadge lead={l} /></div>
                      <div className="cell-sub">{l.location || l.area_label || '—'}</div>
                    </td>
                    <td>
                      <div className="cell-strong">{l.email}</div>
                      <div className="cell-sub">{l.phone || '—'}</div>
                    </td>
                    <td>
                      <div className="cell-strong">{l.vehicle || '—'}</div>
                      <div className="cell-sub" title={l.message}>{l.message?.slice(0, 55)}{l.message?.length > 55 ? '…' : ''}</div>
                    </td>
                    <td>
                      <span className={sourceBadgeClass(l.utm_source)}>{sourceLabel(l.utm_source)}</span>
                      {l.utm_medium && <div className="cell-sub">{l.utm_medium}</div>}
                      {l.referrer && !l.utm_source && <div className="cell-sub" title={l.referrer} style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.referrer.replace(/^https?:\/\//, '')}</div>}
                    </td>
                    <td>
                      <div className="cell-strong">{l.utm_campaign || '—'}</div>
                      {l.utm_term && <div className="cell-sub">🔑 {l.utm_term}</div>}
                      {l.utm_content && <div className="cell-sub">{l.utm_content}</div>}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <select value={l.status} onChange={(e) => onStatusChange(l.id, e.target.value)}>
                        {LEAD_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                      {l.assigned_vendor_id && (
                        <div className="cell-sub">{assignmentLabel(l.assignment_status)}</div>
                      )}
                    </td>
                    <td onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center' }}>
                      <button
                        type="button"
                        className="btn-delete-job"
                        onClick={() => onDelete(l.id)}
                        title="Delete spam lead"
                        aria-label="Delete lead"
                      >🗑</button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="job-detail-tr">
                      <td colSpan={9} className="job-detail-td" style={{ padding: '12px 20px' }}>
                        <LeadDetailFields lead={l} vendors={vendors} onAssign={onAssign} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {!loading && !shown.length && (
              <tr><td colSpan={9} className="kanban-empty">{emptyCopy}</td></tr>
            )}
            {loading && (
              <tr><td colSpan={9} className="kanban-empty">Loading…</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="leads-mobile-list">
        {loading && <p className="kanban-empty">Loading…</p>}
        {!loading && !shown.length && <p className="kanban-empty">{emptyCopy}</p>}
        {shown.map((l) => {
          const isOpen = selectedId === l.id;
          const phoneHref = leadPhoneHref(l.phone);
          return (
            <article key={l.id} className={`lead-card${isOpen ? ' is-open' : ''}`}>
              <button type="button" className="lead-card-main" onClick={() => toggle(l.id)} aria-expanded={isOpen}>
                <div className="lead-card-top">
                  <strong>{l.name || '—'} <AreaBadge lead={l} /></strong>
                  <span className={sourceBadgeClass(l.utm_source)}>{sourceLabel(l.utm_source)}</span>
                </div>
                <div className="lead-card-meta">
                  <span>{formatLeadDate(l.created_at)}</span>
                  {l.location && <span>{l.location}</span>}
                  {l.vehicle && <span>{l.vehicle}</span>}
                </div>
                {l.message && (
                  <p className="lead-card-preview">{l.message.slice(0, 90)}{l.message.length > 90 ? '…' : ''}</p>
                )}
              </button>
              <div className="lead-card-actions">
                {phoneHref ? (
                  <a className="lead-card-link" href={phoneHref}>{l.phone}</a>
                ) : (
                  <span className="lead-card-link is-muted">No phone</span>
                )}
                {l.email && <a className="lead-card-link" href={`mailto:${l.email}`}>{l.email}</a>}
                <select
                  className="lead-card-status"
                  value={l.status}
                  onChange={(e) => onStatusChange(l.id, e.target.value)}
                  aria-label={`Status for ${l.name}`}
                >
                  {LEAD_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <button
                  type="button"
                  className="btn-delete-job"
                  onClick={() => onDelete(l.id)}
                  title="Delete spam lead"
                  aria-label="Delete lead"
                >🗑</button>
              </div>
              {isOpen && (
                <div className="lead-card-detail">
                  <LeadDetailFields lead={l} vendors={vendors} onAssign={onAssign} />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

const emptyVendorForm = {
  companyName: '',
  contactName: '',
  email: '',
  phone: '',
  city: '',
  notes: '',
  active: true,
};

function VendorsView({ vendors, onSave, onActiveChange }) {
  const [form, setForm] = useState(emptyVendorForm);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const startEdit = (vendor) => {
    setEditingId(vendor.id);
    setForm({
      companyName: vendor.company_name || '',
      contactName: vendor.contact_name || '',
      email: vendor.email || '',
      phone: vendor.phone || '',
      city: vendor.city || '',
      notes: vendor.notes || '',
      active: vendor.active !== false,
    });
    setError('');
  };

  const reset = () => {
    setEditingId(null);
    setForm(emptyVendorForm);
    setError('');
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSave({ ...form, id: editingId });
      reset();
    } catch (err) {
      const msg = err?.message || 'Could not save vendor.';
      setError(
        msg.includes('vendors') || msg.includes('schema') || msg.includes('row-level')
          ? `${msg} Run supabase/vendor-portal-migration.sql in the Supabase SQL editor.`
          : msg
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>Vendor shops</h3>
          <p className="meta" style={{ margin: '2px 0 0' }}>
            Shops that can take repairs All Dent does not want. They sign in at /portal/vendor.
          </p>
        </div>
      </div>
      <div className="panel-body vendor-layout">
        <form className="vendor-form" onSubmit={onSubmit}>
          <h4 className="form-section-label">{editingId ? 'Edit vendor' : 'Add vendor'}</h4>
          <label>Company<input value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} required /></label>
          <label>Contact name<input value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} /></label>
          <label>Login email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
          <label>Phone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
          <label>City<input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></label>
          <label>Notes<textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={3} /></label>
          {error && <p className="portal-error">{error}</p>}
          <div className="vendor-form-actions">
            <button className="button primary" type="submit" disabled={saving}>{saving ? 'Saving…' : editingId ? 'Save vendor' : 'Add vendor'}</button>
            {editingId && <button className="button ghost" type="button" onClick={reset}>Cancel</button>}
          </div>
          <p className="cell-sub">
            Create a Supabase Auth user with this same email before the shop can sign in. Assign leads from the Leads tab.
          </p>
        </form>
        <div className="vendor-list">
          {!vendors.length && <p className="kanban-empty">No vendor shops yet.</p>}
          {vendors.map((vendor) => (
            <article key={vendor.id} className={`vendor-row${vendor.active ? '' : ' is-inactive'}`}>
              <div>
                <strong>{vendor.company_name}</strong>
                <div className="cell-sub">
                  {[vendor.contact_name, vendor.city, vendor.email, vendor.phone].filter(Boolean).join(' · ')}
                </div>
                {vendor.notes && <p className="vendor-notes">{vendor.notes}</p>}
              </div>
              <div className="vendor-row-actions">
                <button type="button" className="button ghost sm" onClick={() => startEdit(vendor)}>Edit</button>
                <button
                  type="button"
                  className="button ghost sm"
                  onClick={() => onActiveChange(vendor.id, !vendor.active)}
                >
                  {vendor.active ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function AnalyticsView() {
  const [data, setData]       = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/analytics');
        const json = await res.json();
        if (!res.ok) throw new Error(json.message || json.error || 'Failed to load analytics');
        if (active) setData(json);
      } catch (e) {
        if (active) setError(e.message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  if (loading) return <section className="panel"><div className="kanban-empty">Loading analytics…</div></section>;
  if (error === 'not_configured') return (
    <section className="panel">
      <div className="panel-head"><h3>Analytics</h3></div>
      <div className="analytics-setup-notice">
        <p><strong>GA4 not configured yet.</strong> To connect Google Analytics:</p>
        <ol>
          <li>In <a href="https://console.cloud.google.com" target="_blank" rel="noopener">Google Cloud Console</a> — enable the <strong>Google Analytics Data API</strong> and create a <strong>Service Account</strong>. Download its JSON key.</li>
          <li>In <a href="https://analytics.google.com" target="_blank" rel="noopener">GA4 Admin</a> → Property Access Management — add the service account email as <strong>Viewer</strong>.</li>
          <li>In <a href="https://vercel.com" target="_blank" rel="noopener">Vercel</a> → Project Settings → Environment Variables — add either:<br /><code>GA4_SERVICE_ACCOUNT_KEY</code> = full service account JSON (one line)<br />or<br /><code>GA_CLIENT_EMAIL</code> + <code>GA_PRIVATE_KEY</code> (with escaped \n newlines), plus <code>GA4_PROPERTY_ID</code> = <code>484524259</code></li>
          <li><strong>Important:</strong> <code>GA4_PROPERTY_ID</code> is <em>not</em> the website Measurement ID (<code>G-T7RLXD05RW</code>). In GA4 go to <strong>Admin → Property settings</strong> and copy the numeric <strong>Property ID</strong>.</li>
          <li>Add the service account email (from the JSON key, looks like <code>something@project-id.iam.gserviceaccount.com</code>) in GA4 <strong>Admin → Property access management</strong> as <strong>Viewer</strong>. Your personal Google login access does not count for the API.</li>
          <li>Redeploy — analytics will appear here automatically.</li>
        </ol>
      </div>
    </section>
  );
  if (error) return (
    <section className="panel">
      <div className="panel-head"><h3>Analytics</h3></div>
      <div className="analytics-setup-notice">
        <p><strong>Could not load GA4 analytics.</strong></p>
        <p style={{ color: '#c0392b' }}>{error}</p>
        <p>If the error mentions property ID, double-check Vercel env var <code>GA4_PROPERTY_ID</code>:</p>
        <ul>
          <li>Use the numeric Property ID from GA4 Admin → Property settings</li>
          <li>Do <strong>not</strong> use the Measurement ID from the website tag (<code>G-T7RLXD05RW</code>)</li>
          <li>Grant the <strong>service account email</strong> Viewer access in GA4 — not just your personal Google account</li>
        </ul>
      </div>
    </section>
  );

  // Parse summary KPIs
  const kpiRow  = data?.summary?.rows?.[0]?.metricValues || [];
  const sessions   = parseInt(kpiRow[0]?.value || 0).toLocaleString();
  const users      = parseInt(kpiRow[1]?.value || 0).toLocaleString();
  const pageviews  = parseInt(kpiRow[2]?.value || 0).toLocaleString();
  const bounceRaw  = parseFloat(kpiRow[3]?.value || 0);
  const bounce     = (bounceRaw * 100).toFixed(1) + '%';
  const durRaw     = parseFloat(kpiRow[4]?.value || 0);
  const dur        = durRaw >= 60 ? `${Math.floor(durRaw/60)}m ${Math.round(durRaw%60)}s` : `${Math.round(durRaw)}s`;

  // Traffic sources
  const sourceRows = data?.sources?.rows || [];

  // Top pages
  const pageRows = data?.pages?.rows || [];

  // Daily sparkline (simple bar chart via CSS)
  const dailyRows = data?.daily?.rows || [];
  const maxSessions = Math.max(...dailyRows.map(r => parseInt(r.metricValues[0].value)), 1);

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>Analytics</h3>
          <p className="meta" style={{ margin: '2px 0 0' }}>Last 30 days · Google Analytics 4</p>
        </div>
      </div>

      {/* KPI strip */}
      <div className="leads-kpi-row">
        <div className="leads-kpi accent-google"><span className="leads-kpi-val">{sessions}</span><span className="leads-kpi-lbl">Sessions</span></div>
        <div className="leads-kpi accent-sage"><span className="leads-kpi-val">{users}</span><span className="leads-kpi-lbl">Users</span></div>
        <div className="leads-kpi"><span className="leads-kpi-val">{pageviews}</span><span className="leads-kpi-lbl">Page Views</span></div>
        <div className="leads-kpi accent-muted"><span className="leads-kpi-val">{bounce}</span><span className="leads-kpi-lbl">Bounce Rate</span></div>
        <div className="leads-kpi"><span className="leads-kpi-val">{dur}</span><span className="leads-kpi-lbl">Avg Session</span></div>
      </div>

      {/* Daily sparkline */}
      {dailyRows.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <p className="cell-sub" style={{ marginBottom: 8 }}>Daily sessions (last 30 days)</p>
          <div className="analytics-sparkline">
            {dailyRows.map((r) => {
              const val = parseInt(r.metricValues[0].value);
              const h   = Math.max(4, Math.round((val / maxSessions) * 48));
              const d   = r.dimensionValues[0].value;
              const label = `${d.slice(4,6)}/${d.slice(6,8)}: ${val} sessions`;
              return (
                <div key={d} className="spark-bar-wrap" title={label}>
                  <div className="spark-bar" style={{ height: h + 'px' }} />
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="analytics-two-col">
        {/* Traffic sources */}
        <div>
          <h4 style={{ marginBottom: 10 }}>Traffic by Channel</h4>
          <table className="data-table">
            <thead>
              <tr><th>Channel</th><th>Sessions</th><th>Users</th><th>Conversions</th></tr>
            </thead>
            <tbody>
              {sourceRows.map((r) => {
                const ch = r.dimensionValues[0].value;
                return (
                  <tr key={ch}>
                    <td><span className={`source-badge ${channelClass(ch)}`}>{ch}</span></td>
                    <td>{parseInt(r.metricValues[0].value).toLocaleString()}</td>
                    <td>{parseInt(r.metricValues[1].value).toLocaleString()}</td>
                    <td>{parseInt(r.metricValues[2].value).toLocaleString()}</td>
                  </tr>
                );
              })}
              {!sourceRows.length && <tr><td colSpan={4} className="kanban-empty">No data</td></tr>}
            </tbody>
          </table>
        </div>

        {/* Top pages */}
        <div>
          <h4 style={{ marginBottom: 10 }}>Top Pages</h4>
          <table className="data-table">
            <thead>
              <tr><th>Page</th><th>Views</th><th>Users</th><th>Avg Time</th></tr>
            </thead>
            <tbody>
              {pageRows.map((r, i) => {
                const path  = r.dimensionValues[0].value;
                const title = r.dimensionValues[1].value;
                const dur2  = parseFloat(r.metricValues[2].value);
                const t     = dur2 >= 60 ? `${Math.floor(dur2/60)}m ${Math.round(dur2%60)}s` : `${Math.round(dur2)}s`;
                return (
                  <tr key={i}>
                    <td>
                      <div className="cell-strong" style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={title}>{title || path}</div>
                      <div className="cell-sub">{path}</div>
                    </td>
                    <td>{parseInt(r.metricValues[0].value).toLocaleString()}</td>
                    <td>{parseInt(r.metricValues[1].value).toLocaleString()}</td>
                    <td>{t}</td>
                  </tr>
                );
              })}
              {!pageRows.length && <tr><td colSpan={4} className="kanban-empty">No data</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function channelClass(ch) {
  if (!ch) return 'other';
  const c = ch.toLowerCase();
  if (c.includes('paid search') || c.includes('google')) return 'google';
  if (c.includes('paid social') || c.includes('organic social')) return 'meta';
  if (c.includes('organic')) return 'organic';
  return 'other';
}

function OurWorkView({
  projects,
  loading,
  remoteMode,
  onSave,
  onDelete,
  onTogglePublish,
  onPhotoDelete,
  onPhotoReorder,
}) {
  const [form, setForm] = useState(emptyProjectForm);
  const [editingId, setEditingId] = useState(null);
  const [pendingFiles, setPendingFiles] = useState([]);
  const [pendingPreviews, setPendingPreviews] = useState([]);
  const [saving, setSaving] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [message, setMessage] = useState('');
  const fileInputRef = useRef(null);
  const pendingPreviewsRef = useRef([]);

  pendingPreviewsRef.current = pendingPreviews;

  useEffect(() => () => {
    pendingPreviewsRef.current.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const editingProject = useMemo(
    () => projects.find((p) => p.id === editingId) || null,
    [projects, editingId]
  );

  const resetForm = () => {
    pendingPreviews.forEach((url) => URL.revokeObjectURL(url));
    setForm(emptyProjectForm);
    setEditingId(null);
    setPendingFiles([]);
    setPendingPreviews([]);
    setMessage('');
  };

  const startEdit = (project) => {
    pendingPreviews.forEach((url) => URL.revokeObjectURL(url));
    setEditingId(project.id);
    setForm({
      title: project.title || '',
      description: project.description || '',
      vehicle: project.vehicle || '',
      category: project.category || 'Hail Damage',
      displayOrder: project.displayOrder ?? 0,
      isPublished: Boolean(project.isPublished),
    });
    setPendingFiles([]);
    setPendingPreviews([]);
    setMessage('');
  };

  const addFiles = async (files) => {
    if (!files.length) return;
    setCompressing(true);
    setMessage('');
    try {
      const compressed = await compressImages(files);
      setPendingFiles((prev) => [...prev, ...compressed]);
      setPendingPreviews((prev) => [...prev, ...compressed.map((f) => URL.createObjectURL(f))]);
    } finally {
      setCompressing(false);
    }
  };

  const handleFilesSelected = (event) => {
    const files = Array.from(event.target.files || []).filter((f) => f.type.startsWith('image/'));
    event.target.value = '';
    addFiles(files);
  };

  const removePendingFile = (index) => {
    setPendingFiles((prev) => prev.filter((_, i) => i !== index));
    setPendingPreviews((prev) => {
      const next = [...prev];
      const [removed] = next.splice(index, 1);
      if (removed) URL.revokeObjectURL(removed);
      return next;
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!form.title.trim() || !form.description.trim()) {
      setMessage('Title and job description are required.');
      return;
    }

    const hasExistingPhotos = (editingProject?.images?.length || 0) > 0;
    if (!hasExistingPhotos && pendingFiles.length === 0) {
      setMessage('Add at least one photo for this project.');
      return;
    }

    setSaving(true);
    setMessage('');
    try {
      const wasEdit = Boolean(editingId);
      await onSave(
        {
          id: editingId || undefined,
          title: form.title.trim(),
          description: form.description.trim(),
          vehicle: form.vehicle.trim(),
          category: form.category,
          displayOrder: Number(form.displayOrder) || 0,
          isPublished: Boolean(form.isPublished),
        },
        pendingFiles
      );
      resetForm();
      setMessage(wasEdit ? 'Project updated.' : 'Project published to Our Work.');
    } catch (err) {
      setMessage(err.message || 'Unable to save project.');
    } finally {
      setSaving(false);
    }
  };

  const moveExistingPhoto = async (project, imageId, direction) => {
    const ids = (project.images || []).map((img) => img.id);
    const index = ids.indexOf(imageId);
    if (index === -1) return;
    const swap = direction === 'up' ? index - 1 : index + 1;
    if (swap < 0 || swap >= ids.length) return;
    [ids[index], ids[swap]] = [ids[swap], ids[index]];
    await onPhotoReorder(project.id, ids);
  };

  if (!remoteMode) {
    return (
      <section className="panel">
        <div className="panel-head">
          <h3>Our Work Gallery</h3>
        </div>
        <div className="panel-body">
          <p className="meta">
            Photo uploads require the live Supabase connection (database + <code>project-photos</code> storage).
            Sign in with your Supabase admin account on the deployed site—not demo mode—to see the upload form.
          </p>
        </div>
      </section>
    );
  }

  return (
    <div className="our-work-admin">
      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>{editingId ? 'Edit Our Work Post' : 'New Our Work Post'}</h3>
            <p className="meta" style={{ margin: '2px 0 0' }}>
              Every post uses the same format on the public gallery: title, vehicle, description, and photo carousel.
            </p>
          </div>
          {editingId && (
            <button type="button" className="button ghost sm" onClick={resetForm}>Cancel edit</button>
          )}
        </div>

        <div className="panel-body">
        <form className="ow-admin-form" onSubmit={handleSubmit}>
          <div className="ow-admin-grid">
            <label className="ow-admin-field ow-admin-field--full">
              <span>Title</span>
              <input
                type="text"
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="Hail damage — 2022 Toyota Camry"
                required
              />
            </label>
          </div>

          <div className="ow-admin-photos">
            <span className="ow-admin-photos-label">Photos</span>
            <input
              ref={fileInputRef}
              id="ow-admin-photo-input"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/*"
              multiple
              className="ow-admin-file-input"
              onChange={handleFilesSelected}
            />
            <div
              className="ow-admin-upload-zone"
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.currentTarget.classList.add('is-dragover');
              }}
              onDragLeave={(e) => {
                e.currentTarget.classList.remove('is-dragover');
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.currentTarget.classList.remove('is-dragover');
                const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'));
                addFiles(files);
              }}
            >
              <span className="ow-admin-upload-icon" aria-hidden="true">📷</span>
              <strong>Upload photos</strong>
              <p className="meta" style={{ margin: '6px 0 12px' }}>
                {compressing
                  ? 'Compressing photos…'
                  : 'Click here or drag images from your phone or computer. Add before/after shots for the gallery carousel. Photos are automatically compressed before upload.'}
              </p>
              <button
                type="button"
                className="button primary sm"
                disabled={compressing}
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
              >
                {compressing ? 'Compressing…' : 'Choose files'}
              </button>
            </div>

            {editingProject?.images?.length > 0 && (
              <div className="ow-admin-photo-grid">
                {editingProject.images.map((img, index) => (
                  <div key={img.id} className="ow-admin-photo-card">
                    <img src={img.imageUrl} alt="" />
                    <div className="ow-admin-photo-actions">
                      <button type="button" className="button ghost sm" disabled={index === 0} onClick={() => moveExistingPhoto(editingProject, img.id, 'up')}>↑</button>
                      <button type="button" className="button ghost sm" disabled={index === editingProject.images.length - 1} onClick={() => moveExistingPhoto(editingProject, img.id, 'down')}>↓</button>
                      <button type="button" className="button ghost sm" onClick={() => onPhotoDelete(img.id)}>Remove</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {pendingPreviews.length > 0 && (
              <div className="ow-admin-photo-grid">
                {pendingPreviews.map((src, index) => (
                  <div key={src} className="ow-admin-photo-card is-pending">
                    <img src={src} alt="" />
                    <div className="ow-admin-photo-actions">
                      <span className="cell-sub">New</span>
                      <button type="button" className="button ghost sm" onClick={() => removePendingFile(index)}>Remove</button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!editingProject?.images?.length && pendingPreviews.length === 0 && (
              <p className="meta ow-admin-photos-empty">No photos selected yet.</p>
            )}
          </div>

          <div className="ow-admin-grid" style={{ marginTop: 16 }}>
            <label className="ow-admin-field">
              <span>Vehicle (optional)</span>
              <input
                type="text"
                value={form.vehicle}
                onChange={(e) => setForm((prev) => ({ ...prev, vehicle: e.target.value }))}
                placeholder="2022 Toyota Camry"
              />
            </label>
            <label className="ow-admin-field">
              <span>Category</span>
              <select
                value={form.category}
                onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
              >
                {PROJECT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </label>
            <label className="ow-admin-field">
              <span>Display order</span>
              <input
                type="number"
                value={form.displayOrder}
                onChange={(e) => setForm((prev) => ({ ...prev, displayOrder: e.target.value }))}
                min="0"
              />
            </label>
          </div>

          <label className="ow-admin-field">
            <span>About this job</span>
            <textarea
              rows={4}
              value={form.description}
              onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="Describe the damage, repair approach, and outcome."
              required
            />
          </label>

          <label className="ow-admin-check">
            <input
              type="checkbox"
              checked={form.isPublished}
              onChange={(e) => setForm((prev) => ({ ...prev, isPublished: e.target.checked }))}
            />
            <span>Published on public Our Work page</span>
          </label>

          <div className="button-row" style={{ marginTop: 16 }}>
            <button type="submit" className="button primary" disabled={saving || compressing}>
              {saving ? 'Saving…' : editingId ? 'Save changes' : 'Publish post'}
            </button>
            {message && <span className="cell-sub" style={{ alignSelf: 'center' }}>{message}</span>}
          </div>
        </form>
        </div>
      </section>

      <section className="panel" style={{ marginTop: 18 }}>
        <div className="panel-head">
          <div>
            <h3>Published posts</h3>
            <p className="meta" style={{ margin: '2px 0 0' }}>{projects.length} total · visible at /our-work when published</p>
          </div>
        </div>

        {loading ? (
          <div className="kanban-empty">Loading projects…</div>
        ) : projects.length === 0 ? (
          <div className="kanban-empty">No Our Work posts yet.</div>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Preview</th>
                  <th>Title</th>
                  <th>Category</th>
                  <th>Photos</th>
                  <th>Status</th>
                  <th>Updated</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((project) => {
                  const thumb = project.images?.[0]?.imageUrl || project.imageUrl || project.beforeUrl;
                  return (
                    <tr key={project.id}>
                      <td>
                        {thumb ? (
                          <img src={thumb} alt="" className="ow-admin-thumb" />
                        ) : (
                          <span className="cell-sub">—</span>
                        )}
                      </td>
                      <td>
                        <div className="cell-strong">{project.title}</div>
                        {project.vehicle && <div className="cell-sub">{project.vehicle}</div>}
                      </td>
                      <td>{project.category || '—'}</td>
                      <td>{project.images?.length || (project.imageUrl ? 1 : 0)}</td>
                      <td>
                        <span className={project.isPublished ? 'badge complete' : 'badge registered'}>
                          {project.isPublished ? 'Published' : 'Draft'}
                        </span>
                      </td>
                      <td>{project.updatedAt ? new Date(project.updatedAt).toLocaleDateString() : '—'}</td>
                      <td>
                        <div className="button-row" style={{ gap: 6 }}>
                          <button type="button" className="button ghost sm" onClick={() => startEdit(project)}>Edit</button>
                          <button type="button" className="button ghost sm" onClick={() => onTogglePublish(project)}>
                            {project.isPublished ? 'Unpublish' : 'Publish'}
                          </button>
                          <button type="button" className="button ghost sm" onClick={() => onDelete(project.id)}>Delete</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

const TEAM_CARDS = [
  { slug: 'zachary', name: 'Zachary', title: 'PDR Specialist', email: 'zachary@alldentpdr.com' },
  { slug: 'kevin',   name: 'Kevin',   title: 'PDR Specialist', email: 'kevin@alldentpdr.com' },
  { slug: 'patrick', name: 'Patrick', title: 'PDR Specialist', email: 'patrick@alldentpdr.com' },
];

function CardsView() {
  const base = 'https://alldentpdr.com';
  return (
    <div>
      <div className="panel-head" style={{ marginBottom: 18, background: 'transparent', border: 'none', padding: 0 }}>
        <div>
          <h3 style={{ marginBottom: 4 }}>Digital Business Cards</h3>
          <p className="meta" style={{ margin: 0 }}>Share your card link or let customers scan the QR code.</p>
        </div>
      </div>
      <div className="cards-grid">
        {TEAM_CARDS.map((c) => {
          const url = `${base}/card/${c.slug}`;
          const qr = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(url)}&color=b0522b&bgcolor=ffffff&margin=8`;
          return (
            <div key={c.slug} className="biz-preview-card">
              <div className="bpc-header">
                <img src="/images/logo.jpg" alt="" />
                <div>
                  <strong>{c.name}</strong>
                  <span>{c.title}</span>
                </div>
              </div>
              <img src={qr} alt={`QR for ${c.name}`} className="bpc-qr" width="80" height="80" />
              <p className="bpc-url">{url.replace('https://', '')}</p>
              <div className="bpc-actions">
                <a href={url} target="_blank" rel="noreferrer" className="button ghost sm">Preview ↗</a>
                <button
                  type="button"
                  className="button primary sm"
                  onClick={() => navigator.clipboard.writeText(url)}
                >
                  Copy link
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   Quote Builder
───────────────────────────────────────────────────────────── */
const PDR_PANELS = [
  // Front
  { id: 'hood',          label: 'Hood',               section: 'Front' },
  { id: 'lf_fender',    label: 'LF Fender',           section: 'Front' },
  { id: 'rf_fender',    label: 'RF Fender',            section: 'Front' },
  { id: 'front_bumper', label: 'Front Bumper Cover',   section: 'Front' },
  // Left Side
  { id: 'lf_door',      label: 'LF Door',              section: 'Left Side' },
  { id: 'lr_door',      label: 'LR Door',              section: 'Left Side' },
  { id: 'lr_quarter',   label: 'LR Quarter Panel',     section: 'Left Side' },
  { id: 'lf_rocker',   label: 'LF Rocker Panel',      section: 'Left Side' },
  // Right Side
  { id: 'rf_door',      label: 'RF Door',              section: 'Right Side' },
  { id: 'rr_door',      label: 'RR Door',              section: 'Right Side' },
  { id: 'rr_quarter',   label: 'RR Quarter Panel',     section: 'Right Side' },
  { id: 'rf_rocker',   label: 'RF Rocker Panel',      section: 'Right Side' },
  // Top
  { id: 'roof',         label: 'Roof',                 section: 'Top' },
  // Rear
  { id: 'trunk',        label: 'Trunk / Liftgate',     section: 'Rear' },
  { id: 'rear_bumper',  label: 'Rear Bumper Cover',    section: 'Rear' },
  // Other
  { id: 'lf_mirror',   label: 'LF Mirror Cap',        section: 'Other' },
  { id: 'rf_mirror',   label: 'RF Mirror Cap',        section: 'Other' },
];

const PANEL_SECTIONS = ['Front', 'Left Side', 'Right Side', 'Top', 'Rear', 'Other'];
const PANEL_METHODS  = ['PDR', 'R&I', 'R&R'];
const PANEL_SIZES    = ['Small', 'Medium', 'Large', 'Oversized'];

function buildBlankPanels() {
  const panels = {};
  PDR_PANELS.forEach((p) => {
    panels[p.id] = { checked: false, method: 'PDR', dents: '', size: 'Small', price: '' };
  });
  return panels;
}

const BLANK_QUOTE = {
  vin: '', year: '', make: '', model: '', color: '', plate: '',
  customerName: '', customerEmail: '', insuranceCompany: '', claimNumber: '',
  panels: buildBlankPanels(),
  notes: '',
};

/* ─────────────────────────────────────────────────────────────
   Pricing Matrix shared helpers
───────────────────────────────────────────────────────────── */
const DEFAULT_TIERS = ['Cash', 'Insurance Standard'];

// Industry-average starting suggestions (USD). Fully editable per shop.
const PRICING_DEFAULTS = {
  Small:     { hood: 75,  fender: 60, door: 65,  quarter: 80,  roof: 90,  trunk: 70,  bumper: 90,  rocker: 70,  mirror: 50 },
  Medium:    { hood: 150, fender: 110, door: 130, quarter: 160, roof: 180, trunk: 140, bumper: 175, rocker: 130, mirror: 90 },
  Large:     { hood: 275, fender: 200, door: 240, quarter: 290, roof: 325, trunk: 260, bumper: 320, rocker: 240, mirror: 150 },
  Oversized: { hood: 450, fender: 325, door: 395, quarter: 475, roof: 550, trunk: 425, bumper: 525, rocker: 395, mirror: 225 },
};

function panelCategory(panelId) {
  if (panelId === 'hood')                             return 'hood';
  if (panelId.endsWith('fender'))                     return 'fender';
  if (panelId.endsWith('door'))                       return 'door';
  if (panelId.endsWith('quarter'))                    return 'quarter';
  if (panelId === 'roof')                             return 'roof';
  if (panelId === 'trunk')                            return 'trunk';
  if (panelId.endsWith('bumper'))                     return 'bumper';
  if (panelId.endsWith('rocker'))                     return 'rocker';
  if (panelId.endsWith('mirror'))                     return 'mirror';
  return 'door';
}

function buildDefaultPricing() {
  const tiers = {};
  DEFAULT_TIERS.forEach((tier) => {
    const isInsurance = tier !== 'Cash';
    const mult = isInsurance ? 1.15 : 1; // insurance tier slightly higher by default
    tiers[tier] = {
      panels: {},
      riAddons: {},
    };
    PDR_PANELS.forEach((p) => {
      const cat = panelCategory(p.id);
      tiers[tier].panels[p.id] = {
        Small:     Math.round((PRICING_DEFAULTS.Small[cat]     || 75)  * mult),
        Medium:    Math.round((PRICING_DEFAULTS.Medium[cat]    || 150) * mult),
        Large:     Math.round((PRICING_DEFAULTS.Large[cat]     || 275) * mult),
        Oversized: Math.round((PRICING_DEFAULTS.Oversized[cat] || 450) * mult),
      };
      tiers[tier].riAddons[p.id] = 75; // flat R&I labor add-on
    });
  });
  return { tiers, activeTier: 'Cash' };
}

function loadPricing() {
  const saved = getPricing();
  if (saved && saved.tiers) return saved;
  return buildDefaultPricing();
}

function calculatePanelPrice(pricing, tierName, panelId, method, size) {
  if (!pricing || !pricing.tiers || !pricing.tiers[tierName]) return '';
  const tier = pricing.tiers[tierName];
  const base = tier.panels?.[panelId]?.[size] ?? 0;
  if (method === 'R&R') return ''; // manual entry
  if (method === 'R&I') return String(base + (tier.riAddons?.[panelId] ?? 0));
  return String(base); // PDR
}

/* ─────────────────────────────────────────────────────────────
   Pricing Matrix view
───────────────────────────────────────────────────────────── */
function PricingView() {
  const [pricing, setPricing]   = useState(() => loadPricing());
  const [activeTier, setActive] = useState(() => loadPricing().activeTier || 'Cash');
  const [savedMsg, setSavedMsg] = useState('');
  const [newTier,  setNewTier]  = useState('');

  const tier = pricing.tiers[activeTier];

  const setCell = (panelId, size, value) => {
    const num = value === '' ? 0 : Math.max(0, parseFloat(value) || 0);
    setPricing((p) => ({
      ...p,
      tiers: {
        ...p.tiers,
        [activeTier]: {
          ...p.tiers[activeTier],
          panels: {
            ...p.tiers[activeTier].panels,
            [panelId]: { ...p.tiers[activeTier].panels[panelId], [size]: num },
          },
        },
      },
    }));
  };

  const setRI = (panelId, value) => {
    const num = value === '' ? 0 : Math.max(0, parseFloat(value) || 0);
    setPricing((p) => ({
      ...p,
      tiers: {
        ...p.tiers,
        [activeTier]: {
          ...p.tiers[activeTier],
          riAddons: { ...p.tiers[activeTier].riAddons, [panelId]: num },
        },
      },
    }));
  };

  const handleSave = () => {
    const next = { ...pricing, activeTier };
    savePricing(next);
    setSavedMsg('Saved!');
    setTimeout(() => setSavedMsg(''), 2000);
  };

  const handleAddTier = () => {
    const name = newTier.trim();
    if (!name) return;
    if (pricing.tiers[name]) {
      alert('A tier with that name already exists.');
      return;
    }
    // Clone from current active tier as starting point
    setPricing((p) => ({
      ...p,
      tiers: {
        ...p.tiers,
        [name]: JSON.parse(JSON.stringify(p.tiers[activeTier])),
      },
    }));
    setActive(name);
    setNewTier('');
  };

  const handleDeleteTier = () => {
    if (Object.keys(pricing.tiers).length <= 1) {
      alert('You must keep at least one pricing tier.');
      return;
    }
    if (!window.confirm(`Delete pricing tier "${activeTier}"?`)) return;
    const next = { ...pricing.tiers };
    delete next[activeTier];
    const remaining = Object.keys(next)[0];
    setPricing((p) => ({ ...p, tiers: next }));
    setActive(remaining);
  };

  const handleResetDefaults = () => {
    if (!window.confirm('Reset all tiers to industry-average defaults? Your custom rates will be lost.')) return;
    const fresh = buildDefaultPricing();
    setPricing(fresh);
    setActive(fresh.activeTier);
    savePricing(fresh);
  };

  return (
    <div>
      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>Pricing Matrix</h3>
            <p className="meta">Set per-panel rates for each customer tier or insurance carrier</p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="button ghost sm" onClick={handleResetDefaults}>Reset to defaults</button>
            <button type="button" className="button primary sm" onClick={handleSave}>Save changes</button>
          </div>
        </div>

        <div className="panel-body">
          {/* Tier selector */}
          <div className="pricing-tier-bar">
            <label style={{ marginBottom: 0 }}>Active tier</label>
            <select value={activeTier} onChange={(e) => setActive(e.target.value)} style={{ flex: 1, maxWidth: 280, marginBottom: 0 }}>
              {Object.keys(pricing.tiers).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <button type="button" className="button ghost sm" onClick={handleDeleteTier}>Delete tier</button>

            <span style={{ flex: 1 }} />

            <input
              type="text"
              value={newTier}
              onChange={(e) => setNewTier(e.target.value)}
              placeholder="e.g. State Farm DRP"
              style={{ marginBottom: 0, maxWidth: 220 }}
            />
            <button type="button" className="button primary sm" onClick={handleAddTier}>+ Add tier</button>
          </div>

          {savedMsg && <p className="portal-note" style={{ color: 'var(--sage,#4a7a5c)', marginBottom: 12 }}>✓ {savedMsg}</p>}

          {/* Pricing grid */}
          <div className="table-scroll">
            <table className="pricing-table">
              <thead>
                <tr>
                  <th>Panel</th>
                  {PANEL_SIZES.map((s) => <th key={s} style={{ textAlign: 'right' }}>{s}</th>)}
                  <th style={{ textAlign: 'right', borderLeft: '2px solid var(--line,#e8e2db)' }}>R&amp;I add-on</th>
                </tr>
              </thead>
              <tbody>
                {PANEL_SECTIONS.map((section) => (
                  <Fragment key={section}>
                    <tr className="pricing-section-row">
                      <td colSpan={PANEL_SIZES.length + 2}>{section}</td>
                    </tr>
                    {PDR_PANELS.filter((p) => p.section === section).map((p) => (
                      <tr key={p.id}>
                        <td className="pricing-panel-name">{p.label}</td>
                        {PANEL_SIZES.map((size) => (
                          <td key={size} style={{ textAlign: 'right' }}>
                            <div className="pricing-cell">
                              <span className="pricing-cell-prefix">$</span>
                              <input
                                type="number"
                                min="0"
                                step="5"
                                value={tier.panels[p.id]?.[size] ?? 0}
                                onChange={(e) => setCell(p.id, size, e.target.value)}
                                className="pricing-cell-input"
                              />
                            </div>
                          </td>
                        ))}
                        <td style={{ textAlign: 'right', borderLeft: '2px solid var(--line,#e8e2db)' }}>
                          <div className="pricing-cell">
                            <span className="pricing-cell-prefix">$</span>
                            <input
                              type="number"
                              min="0"
                              step="5"
                              value={tier.riAddons[p.id] ?? 0}
                              onChange={(e) => setRI(p.id, e.target.value)}
                              className="pricing-cell-input"
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>

          <p className="meta" style={{ marginTop: 14, fontSize: 12 }}>
            <strong>How it works:</strong> When building a quote, select a tier — prices auto-fill as you check panels and pick a size.
            <br/>
            <strong>R&amp;I add-on</strong> = labor cost added on top of the PDR price when method is set to R&amp;I (Remove &amp; Install).
            <br/>
            <strong>R&amp;R</strong> (Remove &amp; Replace) is always entered manually since part costs vary by vehicle.
          </p>
        </div>
      </div>
    </div>
  );
}

function QuoteView({ vehicles }) {
  const [quote, setQuote]       = useState(BLANK_QUOTE);
  const [scanning, setScanning] = useState(false);
  const [pricing, setPricingState] = useState(() => loadPricing());
  const [activeTier, setActiveTier] = useState(() => loadPricing().activeTier || 'Cash');
  const [sending, setSending]   = useState(false);
  const [sendMsg, setSendMsg]   = useState(null); // { type: 'ok'|'err', text }
  const [vinLookupStatus, setVinLookupStatus] = useState('idle');
  const [vinLookupMessage, setVinLookupMessage] = useState('');
  const lastDecodedVin = useRef('');
  const lookupRequestId = useRef(0);

  // Refresh pricing whenever this view mounts (in case admin updated it)
  useEffect(() => {
    const fresh = loadPricing();
    setPricingState(fresh);
    if (!fresh.tiers[activeTier]) setActiveTier(Object.keys(fresh.tiers)[0]);
  }, []);

  const setField = (key) => (e) => {
    const value = key === 'vin' ? String(e.target.value || '').toUpperCase() : e.target.value;
    setQuote((q) => ({ ...q, [key]: value }));
  };

  const applyVinData = (vehicleData) => {
    setQuote((prev) => ({
      ...prev,
      vin: vehicleData.vin || prev.vin,
      year: vehicleData.year || prev.year,
      make: vehicleData.make || prev.make,
      model: vehicleData.model || prev.model,
    }));
  };

  const lookupVin = async (rawVin) => {
    const vin = normalizeVin(rawVin);
    if (!vin) {
      setVinLookupStatus('idle');
      setVinLookupMessage('');
      lastDecodedVin.current = '';
      return;
    }

    setQuote((prev) => ({ ...prev, vin }));

    if (vin.length !== 17) {
      setVinLookupStatus('idle');
      setVinLookupMessage('');
      lastDecodedVin.current = '';
      return;
    }

    if (vin === lastDecodedVin.current) return;

    const requestId = ++lookupRequestId.current;
    setVinLookupStatus('loading');
    setVinLookupMessage('Looking up vehicle details...');

    try {
      const data = await decodeVin(vin);
      if (requestId !== lookupRequestId.current) return;

      applyVinData(data.vehicle || {});
      lastDecodedVin.current = vin;
      setVinLookupStatus('success');
      setVinLookupMessage(data.message || 'Vehicle details loaded from VIN.');
    } catch (err) {
      if (requestId !== lookupRequestId.current) return;
      console.error('[VIN decode]', err);
      lastDecodedVin.current = '';
      setVinLookupStatus('error');
      setVinLookupMessage(err instanceof Error ? err.message : 'Unable to decode that VIN right now.');
    }
  };

  useEffect(() => {
    const vin = normalizeVin(quote.vin);
    if (vin.length === 17) {
      lookupVin(vin);
    }
  }, [quote.vin]);

  const setPanel = (id, field, value) =>
    setQuote((q) => {
      const current = q.panels[id];
      const next    = { ...current, [field]: value };

      // Auto-fill price when checking, or when method/size changes
      const recompute =
        (field === 'checked' && value === true) ||
        (current.checked && (field === 'method' || field === 'size'));

      if (recompute && next.method !== 'R&R') {
        const auto = calculatePanelPrice(pricing, activeTier, id, next.method, next.size);
        if (auto) next.price = auto;
      }

      return { ...q, panels: { ...q.panels, [id]: next } };
    });

  const reapplyAllPrices = (tierName) => {
    setQuote((q) => {
      const nextPanels = { ...q.panels };
      Object.keys(nextPanels).forEach((id) => {
        const p = nextPanels[id];
        if (p.checked && p.method !== 'R&R') {
          const auto = calculatePanelPrice(pricing, tierName, id, p.method, p.size);
          if (auto) nextPanels[id] = { ...p, price: auto };
        }
      });
      return { ...q, panels: nextPanels };
    });
  };

  const handleTierChange = (e) => {
    const t = e.target.value;
    setActiveTier(t);
    reapplyAllPrices(t);
  };

  const total = Object.values(quote.panels).reduce((sum, p) => {
    if (!p.checked) return sum;
    return sum + (parseFloat(p.price) || 0);
  }, 0);

  const affectedCount = Object.values(quote.panels).filter((p) => p.checked).length;

  const handleVinScan = async (vin) => {
    setScanning(false);
    await lookupVin(vin);
  };

  const handleScannerManual = (message) => {
    setScanning(false);
    setVinLookupStatus('idle');
    setVinLookupMessage(message || 'Enter your 17-character VIN below.');
  };

  const handleLinkJob = (e) => {
    const v = vehicles.find((veh) => veh.id === e.target.value);
    if (!v) return;
    setQuote((q) => ({
      ...q,
      vin: v.vin || '',
      year: v.year || '',
      make: v.make || '',
      model: v.model || '',
      color: v.color || '',
      plate: v.plate || '',
      customerName: v.customerName || '',
      insuranceCompany: v.insuranceCompany || '',
      claimNumber: v.claimNumber || '',
    }));
    e.target.value = '';
  };

  const handleClear = () => {
    if (window.confirm('Clear this quote and start over?')) {
      setQuote(BLANK_QUOTE);
      setSendMsg(null);
    }
  };

  const handleSendToCustomer = async () => {
    if (!quote.customerEmail) {
      setSendMsg({ type: 'err', text: 'Enter a customer email address first.' });
      return;
    }
    setSending(true);
    setSendMsg(null);
    try {
      const affected = PDR_PANELS.filter((p) => quote.panels[p.id].checked);
      const res = await fetch('/api/send-quote-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: quote.customerName,
          customerEmail: quote.customerEmail,
          year: quote.year, make: quote.make, model: quote.model,
          color: quote.color, plate: quote.plate, vin: quote.vin,
          insuranceCompany: quote.insuranceCompany, claimNumber: quote.claimNumber,
          notes: quote.notes,
          total,
          panels: affected.map((p) => ({
            label: p.label,
            method: quote.panels[p.id].method,
            dents: quote.panels[p.id].dents,
            size: quote.panels[p.id].size,
            price: quote.panels[p.id].price,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Send failed');
      setSendMsg({ type: 'ok', text: `Quote sent to ${quote.customerEmail}` });
    } catch (err) {
      setSendMsg({ type: 'err', text: err.message || 'Failed to send — try again.' });
    } finally {
      setSending(false);
    }
  };

  const handleExportPDF = () => {
    const affected = PDR_PANELS.filter((p) => quote.panels[p.id].checked);
    const dateStr  = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    const quoteNum = `AQ-${Date.now().toString().slice(-6)}`;
    const vehicle  = [quote.year, quote.make, quote.model].filter(Boolean).join(' ') || '—';

    const methodBadge = (m) => {
      const colors = { PDR: '#2d6b47', 'R&I': '#b56a00', 'R&R': '#c0392b' };
      const bg     = { PDR: '#e6f2ec', 'R&I': '#fff3e0', 'R&R': '#fdecea' };
      return `<span style="display:inline-block;background:${bg[m]||'#f0f0f0'};color:${colors[m]||'#333'};padding:2px 8px;border-radius:12px;font-size:11px;font-weight:700;letter-spacing:.03em">${m}</span>`;
    };

    const panelRows = affected.map((p) => {
      const pv = quote.panels[p.id];
      const isRR = pv.method === 'R&R';
      return `
        <tr>
          <td>${p.label}</td>
          <td style="text-align:center">${methodBadge(pv.method)}</td>
          <td style="text-align:center">${!isRR && pv.dents ? pv.dents : '—'}</td>
          <td style="text-align:center">${!isRR && pv.size ? pv.size : '—'}</td>
          <td style="text-align:right;font-weight:600">${pv.price ? `$${parseFloat(pv.price).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}` : '—'}</td>
        </tr>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>AllDent PDR Estimate – ${quoteNum}</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:system-ui,-apple-system,sans-serif;font-size:13px;color:#1a1410;background:#fff;padding:32px 40px}
    /* Header */
    .hd{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:20px;border-bottom:3px solid #b0522b;margin-bottom:24px}
    .hd-brand{display:flex;flex-direction:column;gap:2px}
    .hd-brand strong{font-size:22px;font-weight:800;color:#b0522b;letter-spacing:-.5px}
    .hd-brand span{font-size:12px;color:#888}
    .hd-meta{text-align:right;line-height:1.6}
    .hd-meta .q-num{font-size:18px;font-weight:700;color:#b0522b}
    /* Info grid */
    .info-grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-bottom:24px}
    .info-box{background:#fffbf6;border:1px solid #e8e2db;border-radius:8px;padding:12px 14px}
    .info-box h4{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#9e8f84;margin-bottom:6px}
    .info-box p{font-size:12.5px;line-height:1.6;color:#1a1410}
    .info-box p span{color:#9e8f84}
    /* Table */
    h3.section{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#9e8f84;padding-bottom:6px;border-bottom:1px solid #e8e2db;margin-bottom:0}
    table{width:100%;border-collapse:collapse;margin-bottom:20px;font-size:12.5px}
    thead th{background:#b0522b;color:#fff;padding:8px 10px;text-align:left;font-size:11px;font-weight:700;letter-spacing:.05em}
    thead th:last-child{text-align:right}
    tbody tr:nth-child(even) td{background:#fffbf6}
    tbody td{padding:7px 10px;border-bottom:1px solid #e8e2db;vertical-align:middle}
    .total-row td{font-weight:700;font-size:14px;background:#fff3ee!important;border-top:2px solid #b0522b;padding:10px}
    .total-row td:last-child{color:#b0522b;font-size:18px}
    /* Footer */
    .notes-box{background:#fffbf6;border:1px solid #e8e2db;border-radius:8px;padding:14px;margin-bottom:24px}
    .notes-box h4{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:#9e8f84;margin-bottom:6px}
    .sig-grid{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-bottom:24px}
    .sig-line{border-top:1px solid #1a1410;padding-top:6px;font-size:11px;color:#888;margin-top:40px}
    .footer{font-size:11px;color:#9e8f84;text-align:center;padding-top:16px;border-top:1px solid #e8e2db;line-height:1.7}
    @media print{body{padding:16px 20px}}
  </style>
</head>
<body>
  <div class="hd">
    <div class="hd-brand">
      <strong>AllDent PDR</strong>
      <span>Paintless Dent Repair Shop</span>
      <span style="margin-top:4px;color:#555">1-855-425-5336 · alldentpdr.com</span>
    </div>
    <div class="hd-meta">
      <div class="q-num">ESTIMATE #${quoteNum}</div>
      <div style="font-size:12px;color:#555;margin-top:4px">Date: ${dateStr}</div>
      <div style="font-size:12px;color:#555">Valid for 30 days</div>
    </div>
  </div>

  <div class="info-grid">
    <div class="info-box">
      <h4>Customer</h4>
      <p>${quote.customerName || '<span>—</span>'}</p>
    </div>
    <div class="info-box">
      <h4>Vehicle</h4>
      <p>${vehicle}</p>
      ${quote.color  ? `<p><span>Color: </span>${quote.color}</p>` : ''}
      ${quote.plate  ? `<p><span>Plate: </span>${quote.plate}</p>` : ''}
      ${quote.vin    ? `<p style="font-family:monospace;font-size:11px"><span>VIN: </span>${quote.vin}</p>` : ''}
    </div>
    <div class="info-box">
      <h4>Insurance</h4>
      <p>${quote.insuranceCompany || '<span>—</span>'}</p>
      ${quote.claimNumber ? `<p><span>Claim #: </span>${quote.claimNumber}</p>` : ''}
    </div>
  </div>

  <h3 class="section">Panel Assessment — Affected Panels Only</h3>
  <table>
    <thead>
      <tr>
        <th>Panel</th>
        <th style="text-align:center">Method</th>
        <th style="text-align:center">Dents</th>
        <th style="text-align:center">Size</th>
        <th style="text-align:right">Price</th>
      </tr>
    </thead>
    <tbody>
      ${panelRows || '<tr><td colspan="5" style="text-align:center;color:#9e8f84;padding:20px">No panels marked as affected.</td></tr>'}
      <tr class="total-row">
        <td colspan="4">Estimated Total</td>
        <td style="text-align:right">$${total.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</td>
      </tr>
    </tbody>
  </table>

  ${quote.notes ? `
  <div class="notes-box">
    <h4>Notes / Exclusions</h4>
    <p style="font-size:12.5px;line-height:1.6;white-space:pre-wrap">${quote.notes.replace(/</g,'&lt;').replace(/>/g,'&gt;')}</p>
  </div>` : ''}

  <div class="sig-grid">
    <div>
      <div class="sig-line">Customer Signature</div>
    </div>
    <div>
      <div class="sig-line">Date</div>
    </div>
    <div>
      <div class="sig-line">AllDent PDR Technician</div>
    </div>
    <div>
      <div class="sig-line">Date</div>
    </div>
  </div>

  <div class="footer">
    <strong>AllDent PDR · Paintless Dent Repair Shop</strong><br/>
    1-855-425-5336 · alldentpdr.com · alldentpdr@gmail.com<br/>
    This estimate is valid for 30 days from the date above. Prices subject to change upon physical inspection.<br/>
    Method key: PDR = Paintless Dent Repair &nbsp;|&nbsp; R&amp;I = Remove &amp; Install &nbsp;|&nbsp; R&amp;R = Remove &amp; Replace
  </div>

  <script>window.onload = function(){ window.print(); }<\/script>
</body>
</html>`;

    openPrintWindow(html);
  };

  return (
    <div className="quote-wrap" id="quote-print-area">
      {scanning && (
        <VinScanner
          onScan={handleVinScan}
          onClose={() => setScanning(false)}
          onManualEntry={handleScannerManual}
        />
      )}

      {/* ── Vehicle / Header ── */}
      <div className="panel">
        <div className="panel-head">
          <div>
            <h3>New Quote</h3>
            <p className="meta">Damage assessment &amp; price estimate</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {sendMsg && (
              <span style={{ fontSize: 13, color: sendMsg.type === 'ok' ? 'var(--sage,#4a7a5c)' : 'var(--rust,#b0522b)' }}>
                {sendMsg.text}
              </span>
            )}
            <button type="button" className="button ghost sm" onClick={handleClear}>Clear</button>
            <button type="button" className="button ghost sm" onClick={handleExportPDF}>Export PDF</button>
            <button type="button" className="button primary sm" onClick={handleSendToCustomer} disabled={sending}>
              {sending ? 'Sending…' : '✉ Send to Customer'}
            </button>
          </div>
        </div>

        <div className="panel-body">
          {/* Pricing tier — drives auto-fill of panel prices */}
          <div className="quote-tier-row">
            <div style={{ flex: 1 }}>
              <label>Pricing tier</label>
              <select value={activeTier} onChange={handleTierChange}>
                {Object.keys(pricing.tiers).map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <p className="meta" style={{ margin: '0 0 12px', alignSelf: 'flex-end', fontSize: 12, paddingBottom: 10 }}>
              Prices auto-fill when you check a panel · Manage tiers in <strong>Pricing Matrix</strong>
            </p>
          </div>

          {vehicles.length > 0 && (
            <div style={{ marginBottom: 18 }}>
              <label>Auto-fill from existing job</label>
              <select defaultValue="" onChange={handleLinkJob}>
                <option value="">— Select a job to pre-fill —</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.id} · {v.year} {v.make} {v.model} · {v.customerName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* VIN row */}
          <div className="quote-vin-row">
            <div style={{ flex: 1 }}>
              <label>VIN #</label>
              <input
                type="text"
                value={quote.vin}
                onChange={setField('vin')}
                onBlur={(e) => lookupVin(e.target.value)}
                maxLength={17}
                placeholder="17-character VIN"
                className="quote-vin-input"
              />
              {vinLookupMessage && (
                <p
                  aria-live="polite"
                  style={{
                    margin: '8px 0 0',
                    fontSize: 13,
                    lineHeight: 1.4,
                    color: vinLookupStatus === 'error' ? 'var(--rust, #b0522b)' : 'var(--muted)',
                  }}
                >
                  {vinLookupMessage}
                </p>
              )}
            </div>
            <button
              type="button"
              className="button primary btn-scan-vin"
              onClick={() => setScanning(true)}
              aria-label="Use phone camera to scan VIN"
              title="Use phone camera"
            >
              📷 Use Camera
            </button>
          </div>

          <div className="form-grid-3" style={{ marginTop: 10 }}>
            <div><label>Year</label><input type="text" value={quote.year} onChange={setField('year')} placeholder="2022" /></div>
            <div><label>Make</label><input type="text" value={quote.make} onChange={setField('make')} placeholder="Honda" /></div>
            <div><label>Model</label><input type="text" value={quote.model} onChange={setField('model')} placeholder="Accord" /></div>
          </div>
          <div className="form-grid-3" style={{ marginTop: 8 }}>
            <div><label>Color</label><input type="text" value={quote.color} onChange={setField('color')} /></div>
            <div><label>Plate</label><input type="text" value={quote.plate} onChange={setField('plate')} style={{ textTransform: 'uppercase' }} /></div>
            <div><label>Customer name</label><input type="text" value={quote.customerName} onChange={setField('customerName')} /></div>
          </div>
          <div style={{ marginTop: 8 }}>
            <label>Customer email <span style={{ color: 'var(--muted)', fontWeight: 400, fontSize: 12 }}>(required to send quote)</span></label>
            <input type="email" value={quote.customerEmail} onChange={setField('customerEmail')} placeholder="customer@example.com" />
          </div>
          <div className="form-grid-2" style={{ marginTop: 8 }}>
            <div><label>Insurance company</label><input type="text" value={quote.insuranceCompany} onChange={setField('insuranceCompany')} /></div>
            <div><label>Claim #</label><input type="text" value={quote.claimNumber} onChange={setField('claimNumber')} /></div>
          </div>
        </div>
      </div>

      {/* ── Panel Assessment ── */}
      <div className="panel" style={{ marginTop: 20 }}>
        <div className="panel-head">
          <div>
            <h3>Panel Assessment</h3>
            <p className="meta">{affectedCount} panel{affectedCount !== 1 ? 's' : ''} affected · Check each damaged panel</p>
          </div>
          <div className="quote-method-legend">
            <span className="qlabel pdr">PDR</span>
            <span className="qlabel ri">R&amp;I</span>
            <span className="qlabel rr">R&amp;R</span>
          </div>
        </div>

        <div className="quote-panel-wrap">
          {PANEL_SECTIONS.map((section) => {
            const sectionPanels = PDR_PANELS.filter((p) => p.section === section);
            return (
              <div key={section} className="quote-panel-section">
                <div className="quote-section-label">{section}</div>
                <div className="table-scroll">
                  <table className="quote-panel-table">
                    <thead>
                      <tr>
                        <th style={{ width: 36 }}></th>
                        <th>Panel</th>
                        <th style={{ width: 100 }}>Method</th>
                        <th style={{ width: 72 }}>Dents</th>
                        <th style={{ width: 110 }}>Size</th>
                        <th style={{ width: 100 }}>Price</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sectionPanels.map((p) => {
                        const pv = quote.panels[p.id];
                        const isRR = pv.method === 'R&R';
                        return (
                          <tr key={p.id} className={`quote-panel-row${pv.checked ? ' is-affected' : ''}`}>
                            <td style={{ textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                checked={pv.checked}
                                onChange={(e) => setPanel(p.id, 'checked', e.target.checked)}
                                aria-label={`Mark ${p.label} affected`}
                              />
                            </td>
                            <td className="quote-panel-name">{p.label}</td>
                            <td>
                              {pv.checked && (
                                <select value={pv.method} onChange={(e) => setPanel(p.id, 'method', e.target.value)} className="quote-select">
                                  {PANEL_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                                </select>
                              )}
                            </td>
                            <td>
                              {pv.checked && !isRR && (
                                <input
                                  type="number"
                                  value={pv.dents}
                                  onChange={(e) => setPanel(p.id, 'dents', e.target.value)}
                                  min="0"
                                  className="quote-num-input"
                                  placeholder="0"
                                />
                              )}
                            </td>
                            <td>
                              {pv.checked && !isRR && (
                                <select value={pv.size} onChange={(e) => setPanel(p.id, 'size', e.target.value)} className="quote-select">
                                  {PANEL_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
                                </select>
                              )}
                            </td>
                            <td>
                              {pv.checked && (
                                <div className="quote-price-cell">
                                  <span className="quote-price-prefix">$</span>
                                  <input
                                    type="number"
                                    value={pv.price}
                                    onChange={(e) => setPanel(p.id, 'price', e.target.value)}
                                    min="0"
                                    step="5"
                                    className="quote-price-input"
                                    placeholder="0"
                                  />
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Total + Notes ── */}
      <div className="panel quote-footer-panel" style={{ marginTop: 20 }}>
        <div className="quote-footer-inner">
          <div style={{ flex: 1 }}>
            <label>Notes / Exclusions</label>
            <textarea rows="4" value={quote.notes} onChange={setField('notes')} placeholder="Repair conditions, exclusions, special instructions…" />
          </div>
          <div className="quote-total-box">
            <div className="quote-total-label">Estimated Total</div>
            <div className="quote-total-amount">${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
            <div className="quote-total-meta">{affectedCount} panel{affectedCount !== 1 ? 's' : ''} · AllDent PDR</div>
            <button type="button" className="button ghost" style={{ width: '100%', marginTop: 14 }} onClick={handleExportPDF}>
              Export PDF
            </button>
            <button type="button" className="button primary" style={{ width: '100%', marginTop: 8 }} onClick={handleSendToCustomer} disabled={sending}>
              {sending ? 'Sending…' : '✉ Send to Customer'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────────
   Vehicle Release Form Modal
───────────────────────────────────────────────────────────── */
function buildReleaseHtml(job, data) {
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const vehicle = [job.year, job.make, job.model].filter(Boolean).join(' ') || '—';
  const dateStr = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>AllDent PDR — Vehicle Release — ${esc(job.id)}</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:system-ui,-apple-system,sans-serif;font-size:13px;color:#1a1410;background:#fff;padding:32px 40px}
    .hd{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:18px;border-bottom:3px solid #b0522b;margin-bottom:24px}
    .hd-brand strong{font-size:22px;font-weight:800;color:#b0522b}
    .hd-brand span{display:block;font-size:12px;color:#888;margin-top:2px}
    .hd-meta{text-align:right;font-size:12px;color:#555;line-height:1.7}
    .hd-meta .title{font-size:18px;font-weight:800;color:#1a1410;display:block;margin-bottom:4px}
    .info-row{display:flex;gap:0;border:1px solid #e8e2db;border-radius:8px;overflow:hidden;margin-bottom:20px}
    .info-cell{flex:1;padding:10px 14px;border-right:1px solid #e8e2db}
    .info-cell:last-child{border-right:none}
    .info-cell .lbl{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9e8f84;display:block;margin-bottom:3px}
    .info-cell .val{font-size:13px;color:#1a1410}
    .agreement{background:#fffbf6;border:1px solid #e8e2db;border-left:3px solid #b0522b;border-radius:0 8px 8px 0;padding:14px 16px;font-size:13px;line-height:1.7;margin-bottom:24px}
    .notes-box{background:#fffbf6;border:1px solid #e8e2db;border-radius:8px;padding:12px 14px;margin-bottom:20px}
    .notes-box .lbl{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#9e8f84;margin-bottom:6px}
    .sig-grid{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-bottom:28px}
    .sig-line{border-top:1.5px solid #1a1410;padding-top:6px;font-size:11px;color:#888;margin-top:44px}
    .sig-line .sig-val{display:block;font-size:16px;font-style:italic;color:#1a1410;margin-bottom:6px;margin-top:-36px}
    .footer{font-size:11px;color:#9e8f84;text-align:center;padding-top:14px;border-top:1px solid #e8e2db;line-height:1.8}
    @media print{body{padding:16px 20px}}
  </style>
</head>
<body>
  <div class="hd">
    <div class="hd-brand">
      <strong>AllDent PDR</strong>
      <span>Paintless Dent Repair Shop</span>
      <span style="margin-top:2px;color:#555">1-855-425-5336 &nbsp;·&nbsp; alldentpdr@gmail.com</span>
    </div>
    <div class="hd-meta">
      <span class="title">VEHICLE RELEASE FORM</span>
      <span>Job #${esc(job.id)}</span><br/>
      <span>Date: ${esc(dateStr)}</span>
    </div>
  </div>

  <div class="info-row">
    <div class="info-cell"><span class="lbl">Customer</span><span class="val">${esc(job.customerName)}</span></div>
    <div class="info-cell"><span class="lbl">Year</span><span class="val">${esc(job.year)}</span></div>
    <div class="info-cell"><span class="lbl">Make</span><span class="val">${esc(job.make)}</span></div>
    <div class="info-cell"><span class="lbl">Model</span><span class="val">${esc(job.model)}</span></div>
  </div>
  <div class="info-row">
    <div class="info-cell" style="flex:3"><span class="lbl">VIN</span><span class="val" style="font-family:monospace">${esc(job.vin || '—')}</span></div>
    <div class="info-cell"><span class="lbl">Deductible</span><span class="val">${esc(job.deductible || '—')}</span></div>
    <div class="info-cell"><span class="lbl">Paid</span><span class="val">${esc(data.paid || '—')}</span></div>
  </div>

  ${data.notes ? `<div class="notes-box"><div class="lbl">Repair Notes</div><p style="font-size:13px;line-height:1.6;white-space:pre-wrap">${esc(data.notes)}</p></div>` : ''}

  <p class="agreement">
    The repairs on the vehicle listed above have been completed, as explained to me by All Dent PDR.
    I am fully satisfied with the outcome of the repairs on the vehicle listed above. I understand
    the limited lifetime warranty, and payment for the work has been paid in full.
  </p>

  <div class="sig-grid">
    <div>
      <div class="sig-line">
        ${data.custSig ? `<span class="sig-val">${esc(data.custSig)}</span>` : ''}
        Customer Signature &nbsp;&nbsp; Date: ${esc(data.signedAt || '')}
      </div>
    </div>
    <div>
      <div class="sig-line">
        ${data.witnessedBy ? `<span class="sig-val">${esc(data.witnessedBy)}</span>` : ''}
        Witnessed By (AllDent PDR) &nbsp;&nbsp; Date: ${esc(data.witnessedAt || '')}
      </div>
    </div>
  </div>

  <div class="footer">
    <strong>AllDent PDR · Paintless Dent Repair Shop</strong><br/>
    1-855-425-5336 · alldentpdr.com · alldentpdr@gmail.com
  </div>

  <script>window.onload = function(){ window.print(); }<\/script>
</body>
</html>`;
}

function VehicleReleaseModal({ job, onClose, onSaved }) {
  const existing = job.releaseFormData || {};
  const today = new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });

  const [paid, setPaid]             = useState(existing.paid    || job.deductible || '');
  const [notes, setNotes]           = useState(existing.notes   || '');
  const [custSig, setCustSig]       = useState(existing.custSig || '');
  const [signedAt, setSignedAt]     = useState(existing.signedAt || '');
  const [witnessedBy, setWitnessBy] = useState(existing.witnessedBy || '');
  const [witnessedAt, setWitnessAt] = useState(existing.witnessedAt || '');
  const [saving, setSaving]         = useState(false);
  const [sending, setSending]       = useState(false);
  const [sendMsg, setSendMsg]       = useState(null);

  const handleCustSig = (e) => {
    setCustSig(e.target.value);
    if (e.target.value && !signedAt) setSignedAt(today);
  };

  const handleWitness = (e) => {
    setWitnessBy(e.target.value);
    if (e.target.value && !witnessedAt) setWitnessAt(today);
  };

  const releaseData = {
    ...(existing.loanerAgreement ? { loanerAgreement: existing.loanerAgreement } : {}),
    paid,
    notes: notes.trim(),
    custSig,
    signedAt:    signedAt    || today,
    witnessedBy,
    witnessedAt: witnessedAt || today,
    savedAt:     new Date().toISOString(),
  };

  const handleExportPDF = () => {
    const html = buildReleaseHtml(job, releaseData);
    openPrintWindow(html);
  };

  const handleSendEmail = async () => {
    if (!job.email) {
      setSendMsg({ type: 'err', text: 'No customer email on file for this job.' });
      return;
    }
    setSending(true);
    setSendMsg(null);
    try {
      const res = await fetch('/api/send-release-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId:        job.id,
          customerName: job.customerName,
          email:        job.email,
          year:         job.year,
          make:         job.make,
          model:        job.model,
          vin:          job.vin,
          deductible:   job.deductible,
          paid,
          notes:        releaseData.notes,
          custSig,
          signedAt:     releaseData.signedAt,
          witnessedBy,
          witnessedAt:  releaseData.witnessedAt,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Send failed');
      setSendMsg({ type: 'ok', text: `Release form sent to ${job.email}` });
    } catch (err) {
      setSendMsg({ type: 'err', text: err.message || 'Failed to send — try again.' });
    } finally {
      setSending(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveReleaseForm(job.id, releaseData);
      onSaved({ ...job, releaseFormData: releaseData });
    } catch (err) {
      console.error('[saveRelease]', err);
      setSaving(false);
    }
  };

  return (
    <div className="release-modal-overlay" onClick={onClose}>
      <div className="release-modal" onClick={(e) => e.stopPropagation()}>

        {/* Header */}
        <div className="release-modal-head">
          <div>
            <p className="crumb" style={{ margin: 0 }}>Job {job.id} · {job.year} {job.make} {job.model}</p>
            <h3 style={{ margin: '2px 0 0' }}>Vehicle Release Form</h3>
          </div>
          <button type="button" className="job-drawer-close" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {/* Body */}
        <div className="release-modal-body">

          {/* Contact header */}
          <div style={{ textAlign: 'center', marginBottom: 16, paddingBottom: 14, borderBottom: '1px solid var(--line,#e8e2db)' }}>
            <p style={{ fontSize: 13, color: 'var(--muted,#9e8f84)', marginBottom: 4 }}>
              855-425-5336 &nbsp;·&nbsp; alldentpdr@gmail.com
            </p>
            <p style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.1em', color: 'var(--rust,#b0522b)' }}>
              Vehicle Release Form
            </p>
          </div>

          {/* Pre-filled vehicle / customer info (read-only) */}
          <div className="release-info-grid">
            <div className="release-info-row">
              <span className="release-info-label">Customer</span>
              <span className="release-info-val">{job.customerName}</span>
            </div>
            <div className="release-info-row three">
              <div><span className="release-info-label">Year</span><span className="release-info-val">{job.year}</span></div>
              <div><span className="release-info-label">Make</span><span className="release-info-val">{job.make}</span></div>
              <div><span className="release-info-label">Model</span><span className="release-info-val">{job.model}</span></div>
            </div>
            <div className="release-info-row">
              <span className="release-info-label">VIN</span>
              <span className="release-info-val" style={{ fontFamily: 'monospace', fontSize: 13 }}>{job.vin || '—'}</span>
            </div>
          </div>

          {/* Deductible / Paid */}
          <div className="form-grid-2" style={{ marginTop: 14 }}>
            <div>
              <label>Deductible</label>
              <input type="text" value={job.deductible || ''} readOnly tabIndex={-1}
                style={{ background: 'var(--sky,#eef5fb)', color: 'var(--muted)' }} />
            </div>
            <div>
              <label>Paid <span aria-hidden>*</span></label>
              <input type="text" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder="$500.00" />
            </div>
          </div>

          {/* Notes */}
          {job.notes && (
            <div style={{ marginTop: 12 }}>
              <label>Customer Intake Notes</label>
              <textarea rows={2} value={job.notes} readOnly tabIndex={-1}
                style={{ background: 'var(--sky,#eef5fb)', color: 'var(--muted)', resize: 'none' }} />
            </div>
          )}

          <div style={{ marginTop: 12 }}>
            <label>Repair Notes</label>
            <textarea
              rows={4}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Additional notes about the repair — panels worked, paint condition, warranty details, etc."
            />
          </div>

          {/* Agreement text */}
          <div className="reg-legal-box" style={{ marginTop: 14 }}>
            <p className="reg-legal" style={{ marginBottom: 0 }}>
              The repairs on the vehicle listed above have been completed, as explained to me by All Dent PDR.
              I am fully satisfied with the outcome of the repairs on the vehicle listed above. I understand
              the limited lifetime warranty, and payment for the work has been paid in full.
            </p>
          </div>

          {/* Signature row */}
          <div className="form-grid-2" style={{ marginTop: 16 }}>
            <div>
              <label>Customer Signature — type full name <span aria-hidden>*</span></label>
              <input
                type="text"
                value={custSig}
                onChange={handleCustSig}
                placeholder="Customer full name"
                className="reg-sig-input"
              />
            </div>
            <div>
              <label>Date Signed</label>
              <input type="text" value={signedAt || today} readOnly
                style={{ fontFamily: 'monospace', fontSize: 13, background: 'var(--sky,#eef5fb)' }} />
            </div>
          </div>

          {/* Witness row */}
          <div className="form-grid-2" style={{ marginTop: 10 }}>
            <div>
              <label>Witnessed By (AllDent PDR Rep) <span aria-hidden>*</span></label>
              <input
                type="text"
                value={witnessedBy}
                onChange={handleWitness}
                placeholder="Technician / representative name"
              />
            </div>
            <div>
              <label>Date Witnessed</label>
              <input type="text" value={witnessedAt || today} readOnly
                style={{ fontFamily: 'monospace', fontSize: 13, background: 'var(--sky,#eef5fb)' }} />
            </div>
          </div>

          {sendMsg && (
            <p style={{ marginTop: 12, fontSize: 13, fontWeight: 600,
              color: sendMsg.type === 'ok' ? 'var(--sage,#4a7a5c)' : 'var(--rust,#b0522b)' }}>
              {sendMsg.text}
            </p>
          )}
        </div>

        {/* Footer actions */}
        <div className="release-modal-foot">
          <button type="button" className="button ghost sm" onClick={onClose}>Cancel</button>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="button ghost sm" onClick={handleExportPDF}>
              Export PDF / Print
            </button>
            <button type="button" className="button ghost sm" onClick={handleSendEmail} disabled={sending}>
              {sending ? 'Sending…' : '✉ Send Email'}
            </button>
            <button
              type="button"
              className="button primary sm"
              onClick={handleSave}
              disabled={saving || !custSig.trim() || !witnessedBy.trim()}
            >
              {saving ? 'Saving…' : '✓ Save & Sign'}
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}

function RegisterView({ form, setForm, onSubmit, saveMessage }) {
  const [scannerOpen, setScannerOpen] = useState(false);
  const [vinLookupMessage, setVinLookupMessage] = useState('');
  const lastDecodedVin = useRef('');

  const onField = (key) => (e) => {
    const value = key === 'vin' ? String(e.target.value || '').toUpperCase() : e.target.value;
    setForm({ ...form, [key]: value });
  };

  const applyVehicleFromVin = (vehicleData = {}) => {
    setForm((prev) => ({
      ...prev,
      vin: vehicleData.vin || prev.vin,
      year: vehicleData.year || prev.year,
      make: vehicleData.make || prev.make,
      model: vehicleData.model || prev.model,
    }));
  };

  const lookupVin = async (rawVin) => {
    const vin = normalizeVin(rawVin);
    if (!vin) return;
    setForm((prev) => ({ ...prev, vin }));
    if (vin.length !== 17) {
      setVinLookupMessage('Enter all 17 characters to look up year, make, and model.');
      return;
    }
    if (vin === lastDecodedVin.current) return;

    setVinLookupMessage('Looking up VIN…');
    try {
      const data = await decodeVin(vin);
      applyVehicleFromVin({ ...data.vehicle, vin });
      lastDecodedVin.current = vin;
      setVinLookupMessage(data.message || 'Vehicle details loaded.');
    } catch (err) {
      lastDecodedVin.current = '';
      setVinLookupMessage(err.message || 'VIN lookup failed.');
    }
  };

  useEffect(() => {
    const vin = normalizeVin(form.vin);
    if (vin.length === 17) lookupVin(vin);
  }, [form.vin]);

  const handleVinScan = async (vin) => {
    setScannerOpen(false);
    await lookupVin(vin);
  };

  const handleScannerManual = (message) => {
    setScannerOpen(false);
    setVinLookupMessage(message || 'Enter your 17-character VIN below.');
  };

  return (
    <section className="panel" style={{ maxWidth: 800 }}>
      {scannerOpen && (
        <VinScanner
          onScan={handleVinScan}
          onClose={() => setScannerOpen(false)}
          onManualEntry={handleScannerManual}
        />
      )}
      <div className="panel-head">
        <div>
          <h3>Register a vehicle</h3>
          <p className="meta" style={{ margin: '2px 0 0' }}>Creates a customer-visible job in the portal.</p>
        </div>
      </div>
      <div className="panel-body">
        <form onSubmit={onSubmit}>

          {/* ── Customer Information ── */}
          <h4 className="form-section-label">Customer Information</h4>

          <label>Customer name</label>
          <input type="text" value={form.customerName} onChange={onField('customerName')} required />

          <div className="form-grid-2">
            <div>
              <label>Cell phone</label>
              <input type="tel" value={form.phone} onChange={onField('phone')} />
            </div>
            <div>
              <label>Home phone</label>
              <input type="tel" value={form.homePhone} onChange={onField('homePhone')} />
            </div>
          </div>

          <div className="form-grid-2">
            <div>
              <label>Customer email</label>
              <input type="email" value={form.email} onChange={onField('email')} required />
            </div>
            <div>
              <label>How did you hear about us?</label>
              <input type="text" value={form.howHeardAboutUs} onChange={onField('howHeardAboutUs')} />
            </div>
          </div>

          <label>Address</label>
          <input type="text" value={form.address} onChange={onField('address')} />

          <div className="form-grid-3">
            <div>
              <label>City</label>
              <input type="text" value={form.city} onChange={onField('city')} />
            </div>
            <div>
              <label>State</label>
              <input type="text" value={form.state} onChange={onField('state')} maxLength={2} style={{ textTransform: 'uppercase' }} />
            </div>
            <div>
              <label>ZIP</label>
              <input type="text" value={form.zip} onChange={onField('zip')} maxLength={10} />
            </div>
          </div>

          {/* ── Insurance / Vehicle Information ── */}
          <h4 className="form-section-label" style={{ marginTop: 28 }}>Insurance / Vehicle Information</h4>

          <div className="form-grid-3">
            <div>
              <label>Insurance company</label>
              <input type="text" value={form.insuranceCompany} onChange={onField('insuranceCompany')} />
            </div>
            <div>
              <label>Deductible</label>
              <input type="text" value={form.deductible} onChange={onField('deductible')} placeholder="$" />
            </div>
            <div>
              <label>Claim #</label>
              <input type="text" value={form.claimNumber} onChange={onField('claimNumber')} />
            </div>
          </div>

          <div className="form-grid-3">
            <div>
              <label>Year</label>
              <input type="text" value={form.year} onChange={onField('year')} required />
            </div>
            <div>
              <label>Make</label>
              <input type="text" value={form.make} onChange={onField('make')} required />
            </div>
            <div>
              <label>Model</label>
              <input type="text" value={form.model} onChange={onField('model')} required />
            </div>
          </div>

          <div className="form-grid-3">
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <label style={{ marginBottom: 0 }}>VIN #</label>
                <button type="button" className="button ghost btn-scan-vin" onClick={() => setScannerOpen(true)}>
                  Scan VIN
                </button>
              </div>
              <input type="text" value={form.vin} onChange={onField('vin')} maxLength={17} style={{ textTransform: 'uppercase' }} />
              {vinLookupMessage && (
                <p className="cell-sub" style={{ margin: '6px 0 0', fontSize: 12 }}>{vinLookupMessage}</p>
              )}
            </div>
            <div>
              <label>Color</label>
              <input type="text" value={form.color} onChange={onField('color')} />
            </div>
            <div>
              <label>License plate</label>
              <input type="text" value={form.plate} onChange={onField('plate')} required style={{ textTransform: 'uppercase' }} />
            </div>
          </div>

          {/* ── Job Settings ── */}
          <h4 className="form-section-label" style={{ marginTop: 28 }}>Job Settings</h4>

          <div className="form-grid-2">
            <div>
              <label>Initial status</label>
              <select value={form.status} onChange={onField('status')}>
                {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label>Notification channel</label>
              <select value={form.notificationChannel} onChange={onField('notificationChannel')}>
                <option value="email">Email</option>
                <option value="web-push">Web Push (future)</option>
              </select>
            </div>
          </div>

          <label>Repair notes (visible to customer)</label>
          <textarea rows="3" value={form.notes} onChange={onField('notes')} placeholder="Brief notes about the repair plan…" />

          <div className="checkbox-row">
            <input
              id="reg-notify"
              type="checkbox"
              checked={form.notificationsEnabled}
              onChange={(e) => setForm({ ...form, notificationsEnabled: e.target.checked })}
            />
            <label htmlFor="reg-notify">Enable status notifications for this customer</label>
          </div>

          {saveMessage && <p className="portal-note" style={{ marginBottom: 12 }}>{saveMessage}</p>}

          <button className="button primary" type="submit">Create job</button>
        </form>
      </div>
    </section>
  );
}

/* ----------------- MessagesView ----------------- */

function formatChatTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
    ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function MessagesView({ conversations, activeId, onSelect, messages, loading, onReply }) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const scrollerRef = useRef(null);
  const active = conversations.find((c) => c.id === activeId) || null;

  useEffect(() => { setDraft(''); setErr(''); }, [activeId]);

  useEffect(() => {
    if (scrollerRef.current) {
      scrollerRef.current.scrollTop = scrollerRef.current.scrollHeight;
    }
  }, [messages.length, activeId]);

  async function submitReply(e) {
    e.preventDefault();
    if (!draft.trim() || sending) return;
    setSending(true);
    setErr('');
    try {
      await onReply(draft);
      setDraft('');
    } catch (e2) {
      setErr(e2.message || 'Could not send');
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel chat-admin">
      <div className="chat-admin-grid">
        <aside className="chat-admin-list">
          <div className="chat-admin-list-head">
            <strong>Conversations</strong>
            <span className="meta">{conversations.length}</span>
          </div>
          {!conversations.length && (
            <div className="kanban-empty" style={{ padding: 24 }}>
              No messages yet. When a visitor opens the website chat box, their conversation appears here.
            </div>
          )}
          {conversations.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`chat-admin-row${activeId === c.id ? ' is-active' : ''}`}
              onClick={() => onSelect(c.id)}
            >
              <div className="chat-admin-row-top">
                <span className="cell-strong">{c.visitor_name || c.visitor_email || 'Anonymous visitor'}</span>
                <span className="cell-sub">{formatChatTime(c.last_message_at)}</span>
              </div>
              <div className="chat-admin-row-preview">
                {c.last_message_preview || '--'}
              </div>
              <div className="chat-admin-row-foot">
                {c.visitor_email && <span className="cell-sub">{c.visitor_email}</span>}
                {c.unread_admin > 0 && <span className="chat-admin-unread">{c.unread_admin}</span>}
              </div>
            </button>
          ))}
        </aside>

        <div className="chat-admin-thread">
          {!active && (
            <div className="kanban-empty" style={{ padding: 32 }}>
              {conversations.length ? 'Select a conversation to start replying.' : 'Waiting for the first visitor message...'}
            </div>
          )}
          {active && (
            <>
              <header className="chat-admin-thread-head">
                <div>
                  <strong>{active.visitor_name || 'Anonymous visitor'}</strong>
                  <div className="cell-sub">
                    {[active.visitor_email, active.visitor_phone].filter(Boolean).join(' | ') || '--'}
                  </div>
                  {active.page_url && (
                    <div className="cell-sub" title={active.page_url}>
                      From: {active.page_url.length > 60 ? active.page_url.slice(0, 60) + '...' : active.page_url}
                    </div>
                  )}
                </div>
              </header>
              <div className="chat-admin-log" ref={scrollerRef}>
                {loading && <div className="kanban-empty">Loading...</div>}
                {!loading && messages.map((m) => (
                  <div key={m.id} className={`chat-msg chat-msg-${m.sender === 'admin' ? 'admin-out' : 'visitor-in'}`}>
                    <div className="chat-bubble">{m.body}</div>
                    <div className="chat-meta">
                      {m.sender === 'admin' ? (m.sender_name || 'You') : (m.sender_name || 'Visitor')} | {formatChatTime(m.created_at)}
                    </div>
                  </div>
                ))}
                {!loading && !messages.length && (
                  <div className="kanban-empty">No messages in this conversation.</div>
                )}
              </div>
              <form className="chat-composer" onSubmit={submitReply}>
                {err && <div className="chat-error">{err}</div>}
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Type your reply..."
                  rows={2}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      submitReply(e);
                    }
                  }}
                />
                <button type="submit" className="button primary" disabled={sending || !draft.trim()}>
                  {sending ? 'Sending...' : 'Send reply'}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
