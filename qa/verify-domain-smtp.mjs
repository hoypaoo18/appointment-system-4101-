import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

const BASE = 'https://appointment.servease-portal.com';
const RECIPIENT = 'mcninay@gmail.com';
const root = path.resolve(import.meta.dirname, '..');

function readProductionLogin(name) {
  const file = path.resolve(root, '..', 'outputs', 'hostinger-6fd1696', 'production-account-fix', 'PRIVATE-Production-Logins.txt');
  const text = readFileSync(file, 'utf8');
  const index = text.indexOf(name);
  const match = index < 0 ? null : /^.*?Email:\s*([^\r\n]+)[\s\S]*?Password:\s*([^\r\n]+)/s.exec(text.slice(index));
  if (!match) throw new Error(`Credentials unavailable for ${name} in PRIVATE-Production-Logins.txt`);
  return { email: match[1].trim(), password: match[2].trim() };
}

function createSession() {
  let cookieHeader = '';
  return async function req(method, pathname, body) {
    const headers = { Origin: BASE };
    if (cookieHeader) headers.Cookie = cookieHeader;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + pathname, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      if (pair.startsWith('appointment_session=')) {
        cookieHeader = pair.endsWith('=') ? '' : pair;
      }
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    return { status: res.status, ok: res.ok, json, text };
  };
}

function manilaParts(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Manila',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now).map(p => [p.type, p.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function chooseReminderSlot() {
  const { date, minutes } = manilaParts();
  // Needs to be in the future, within 60 minutes for immediate reminder, and end <= 18:00 (1080) with 15-min duration.
  const candidates = ['08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30', '17:00', '17:30', '17:45'];
  const valid = candidates.filter(slot => {
    const [h, m] = slot.split(':').map(Number);
    const slotMin = h * 60 + m;
    return slotMin >= minutes + 3 && slotMin <= minutes + 58 && slotMin + 15 <= 1080;
  });
  if (valid.length) return { date, startTime: valid.at(-1), duration: 15 };
  throw new Error(`No 15-minute slot within the next 60 minutes inside 8:00 AM–6:00 PM Asia/Manila (current Manila minutes=${minutes}).`);
}

async function pollSentDeliveries(adminReq, notificationIds, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await adminReq('GET', '/api/admin/email-delivery?status=sent&page=1');
    if (res.ok && res.json?.entries) {
      const found = notificationIds.map(id => res.json.entries.find(e => e.id === id && e.status === 'sent')).filter(Boolean);
      if (found.length === notificationIds.length) {
        return { smtp: res.json.smtp, entries: found };
      }
    }
    await delay(3000);
  }
  const latest = await adminReq('GET', '/api/admin/email-delivery?page=1');
  throw new Error('Timed out waiting for SMTP sent status. Latest outbox: ' + JSON.stringify(latest.json?.entries?.slice(0, 6) || latest.text));
}

const started = new Date();
const tag = 'QA-SMTP-' + started.toISOString().replaceAll(/[-:TZ.]/g, '').slice(0, 14);
const folder = path.join(root, 'outputs', tag);

const rl = readline.createInterface({ input, output });
const adminReq = createSession();
const assistantReq = createSession();
const clientReq = createSession();
let qaClientId = null;
let deactivatedAtEnd = false;

try {
  console.log(`\n=== Live Domain SMTP Verification (${tag}) ===`);
  const depRes = await fetch(`${BASE}/deployment.json`, { cache: 'no-store' });
  if (!depRes.ok) throw new Error(`/deployment.json returned HTTP ${depRes.status}`);
  const deployment = await depRes.json();
  console.log('Live deployment:', deployment.build, 'commit:', deployment.commit);

  // 1. Admin & Assistant login (separate sessions)
  const adminCreds = readProductionLogin('James Alderton');
  const assistantCreds = readProductionLogin('Sarah Mitchell');
  const adminLogin = await adminReq('POST', '/api/auth/login', adminCreds);
  if (!adminLogin.ok) throw new Error('Admin login failed: ' + adminLogin.text);
  const assistantLogin = await assistantReq('POST', '/api/auth/login', assistantCreds);
  if (!assistantLogin.ok) throw new Error('Assistant login failed: ' + assistantLogin.text);

  const adminMe = await adminReq('GET', '/api/auth/me');
  const assistantMe = await assistantReq('GET', '/api/auth/me');
  if (adminMe.json?.user?.role !== 'admin' || assistantMe.json?.user?.role !== 'assistant') {
    throw new Error('Independent session verification failed');
  }
  console.log('1/6 Admin & Assistant sessions verified.');

  // 2. Find & activate QA client (mcninay@gmail.com)
  const adminState = await adminReq('GET', '/api/state');
  const qaUser = adminState.json?.users?.find(u => u.email.toLowerCase() === RECIPIENT);
  if (!qaUser) throw new Error(`Client account ${RECIPIENT} not found in live users.`);
  qaClientId = qaUser.id;
  if (!qaUser.active) {
    const act = await adminReq('PUT', `/api/users/${qaClientId}/active`, { active: true });
    if (!act.ok) throw new Error('Failed to activate QA client: ' + act.text);
    console.log(`Activated QA client ${RECIPIENT} (${qaClientId}).`);
  }

  // 3. Use live Forgot Password (fdc0f45) to set a fresh temporary password for mcninay@gmail.com
  const forgot = await clientReq('POST', '/api/auth/forgot-password', { email: RECIPIENT });
  if (forgot.status !== 202) throw new Error('Forgot password request failed: ' + forgot.text);
  console.log(`\n2/6 Password reset email sent to ${RECIPIENT}!`);
  console.log('    Buksan ang Gmail (mcninay@gmail.com), hanapin ang "Reset your Meridian password",');
  console.log('    i-copy ang reset link (https://appointment.servease-portal.com/#reset=...) at i-paste dito.');
  const rawLink = (await rl.question('\nPaste reset link (or 64-char token): ')).trim();
  const token = /([a-f0-9]{64})/i.exec(rawLink)?.[1];
  if (!token) throw new Error('No 64-character reset token found in input.');

  const tempPassword = 'QaSmtp!' + randomBytes(12).toString('hex');
  const reset = await clientReq('POST', '/api/auth/reset-password', { token, password: tempPassword });
  if (!reset.ok) throw new Error('Password reset failed: ' + reset.text);
  const clientLogin = await clientReq('POST', '/api/auth/login', { email: RECIPIENT, password: tempPassword });
  if (!clientLogin.ok) throw new Error('Client login failed after reset: ' + clientLogin.text);
  console.log('3/6 Client password reset + login verified (live fdc0f45 Forgot Password works!).');

  // 4. Enable reminders preference and book appointment
  const slot = chooseReminderSlot();
  console.log(`Target slot (Asia/Manila): ${slot.date} at ${slot.startTime} (${slot.duration} min)`);
  const pref = await clientReq('PUT', '/api/notification-preferences', {
    confirmations: true,
    rescheduling: true,
    cancellations: true,
    reminders: true,
    conflicts: true,
  });
  if (!pref.ok) throw new Error('Failed to enable reminders preference: ' + pref.text);

  let booked = null;
  for (const executiveId of ['exec-1', 'exec-2', 'exec-3']) {
    const createRes = await clientReq('POST', '/api/appointments', {
      clientName: 'Cypress SMTP QA ' + tag,
      clientOrg: 'Meridian QA',
      clientEmail: RECIPIENT,
      clientPhone: '09171234567',
      purpose: tag,
      notes: 'Live SMTP verification on ' + deployment.build,
      executiveId,
      date: slot.date,
      startTime: slot.startTime,
      duration: slot.duration,
    });
    if (createRes.status === 201) {
      booked = createRes.json.appointment;
      break;
    }
    if (createRes.status !== 409) throw new Error('Booking failed: ' + createRes.text);
  }
  if (!booked) throw new Error(`All executives busy at ${slot.date} ${slot.startTime}.`);
  console.log(`4/6 Booked appointment ${booked.id} (${booked.executiveId}, ${booked.date} ${booked.startTime}).`);

  // Verify multi-user visibility & stale write rejection
  const afterBookState = await adminReq('GET', '/api/state');
  const visibleToAdmin = afterBookState.json?.appointments?.find(a => a.id === booked.id);
  if (!visibleToAdmin || visibleToAdmin.status !== 'pending') throw new Error('Admin did not see pending appointment');

  const staleRes = await adminReq('POST', `/api/appointments/${booked.id}/approve`, { updatedAt: '2000-01-01T00:00:00.000Z' });
  if (staleRes.status !== 409) throw new Error(`Expected 409 for stale write, got ${staleRes.status}`);

  // 5. Approve -> wait for confirmed + reminder SMTP delivery -> Cancel -> wait for cancelled SMTP delivery
  const approveRes = await adminReq('POST', `/api/appointments/${booked.id}/approve`, { updatedAt: booked.updatedAt });
  if (!approveRes.ok) throw new Error('Approve failed: ' + approveRes.text);
  const approved = approveRes.json.appointment;
  console.log('5/6 Approved appointment. Waiting for confirmed + reminder notifications to be sent via SMTP...');

  let clientNotifs = [];
  const notifDeadline = Date.now() + 90000;
  while (Date.now() < notifDeadline) {
    const nRes = await clientReq('GET', '/api/notifications');
    clientNotifs = (nRes.json?.entries || []).filter(n => n.appointmentId === booked.id);
    if (clientNotifs.some(n => n.action === 'confirmed') && clientNotifs.some(n => n.action === 'reminder')) break;
    await delay(3000);
  }
  const confirmedN = clientNotifs.find(n => n.action === 'confirmed');
  const reminderN = clientNotifs.find(n => n.action === 'reminder');
  if (!confirmedN || !reminderN) throw new Error('Missing confirmed or reminder notification: ' + JSON.stringify(clientNotifs));

  await pollSentDeliveries(adminReq, [confirmedN.id, reminderN.id], 90000);
  console.log('    Confirmed & Reminder emails accepted by SMTP!');

  const cancelRes = await clientReq('POST', `/api/appointments/${booked.id}/cancel`, {
    updatedAt: approved.updatedAt,
    reason: 'QA SMTP verification cleanup ' + tag,
  });
  if (!cancelRes.ok) throw new Error('Cancel failed: ' + cancelRes.text);

  let cancelledN = null;
  const cancelNotifDeadline = Date.now() + 30000;
  while (Date.now() < cancelNotifDeadline) {
    const nRes = await clientReq('GET', '/api/notifications');
    clientNotifs = (nRes.json?.entries || []).filter(n => n.appointmentId === booked.id);
    cancelledN = clientNotifs.find(n => n.action === 'cancelled');
    if (cancelledN) break;
    await delay(2000);
  }
  if (!cancelledN) throw new Error('Missing cancelled notification');

  const finalOutbox = await pollSentDeliveries(adminReq, [confirmedN.id, reminderN.id, cancelledN.id], 90000);
  console.log('6/6 Cancelled email accepted by SMTP! All 3 emails are marked SENT on Hostinger.');

  // Deactivate QA client again
  const deact = await adminReq('PUT', `/api/users/${qaClientId}/active`, { active: false });
  deactivatedAtEnd = deact.ok;

  const notifications = clientNotifs.map(n => ({ id: n.id, action: n.action, timestamp: n.timestamp }));
  const deliveries = finalOutbox.entries.map(e => ({
    id: e.id,
    title: e.title,
    status: e.status,
    attempts: e.attempts,
    sentAt: e.sent_at,
  }));

  await mkdir(folder, { recursive: true });
  console.log(`\n=== GMAIL INBOX CHECK REQUIRED ===`);
  console.log(`1. Sa Gmail (${RECIPIENT}), mag-search ng: "${tag}"`);
  console.log(`2. I-verify na dumating ang 3 emails: Appointment confirmed, Upcoming appointment reminder (match sa ${slot.date} ${slot.startTime}), at Appointment cancelled.`);
  console.log(`3. Mag-save ng screenshots sa folder na ito:\n   ${folder}`);
  console.log(`   - inbox-qa-results.png`);
  console.log(`   - inbox-reminder.png`);
  console.log(`   - inbox-reminder-schedule.png`);

  const requiredPngs = ['inbox-qa-results.png', 'inbox-reminder.png', 'inbox-reminder-schedule.png'];
  while (true) {
    const ans = (await rl.question('\nDumating ba ang 3 emails at naka-save na ang 3 PNG screenshots sa folder? (yes/no): ')).trim().toLowerCase();
    if (ans !== 'yes' && ans !== 'y') throw new Error('Inbox verification not confirmed by user.');
    const missing = requiredPngs.filter(name => !existsSync(path.join(folder, name)));
    if (!missing.length) break;
    console.log('Kulang pa ang PNG file(s) sa folder:', missing.join(', '));
    console.log('I-save muna sa:', folder);
  }

  const verifiedAt = new Date().toISOString();
  await writeFile(
    path.join(folder, 'inbox-qa-observation.txt'),
    [
      `Tag: ${tag}`,
      `Recipient: ${RECIPIENT}`,
      `Deployment build: ${deployment.build}`,
      `Appointment: ${booked.id} (${slot.date} ${slot.startTime}, ${slot.duration} min)`,
      `Verified UTC: ${verifiedAt}`,
      `Confirmed in Gmail inbox: Appointment confirmed, Upcoming appointment reminder (matching schedule), and Appointment cancelled.`,
    ].join('\n') + '\n'
  );

  const evidence = {
    tag,
    target: BASE,
    recipient: RECIPIENT,
    startedUtc: started.toISOString(),
    status: 'verified',
    checks: {
      realCredentials: true,
      independentSessionPersistence: true,
      multiUserState: true,
      staleWriteRejected: true,
      remindersEnabled: true,
      confirmationSmtpAccepted: true,
      reminderSmtpAccepted: true,
      cancellationSmtpAccepted: true,
      confirmationInboxVerified: true,
      reminderInboxVerified: true,
      cancellationInboxVerified: true,
      reminderContentMatchesAppointment: true,
    },
    deployment,
    clientId: qaClientId,
    appointment: {
      id: booked.id,
      date: booked.date,
      startTime: booked.startTime,
      duration: booked.duration,
    },
    smtp: finalOutbox.smtp,
    notifications,
    deliveries,
    failures: [],
    lastCheckedUtc: verifiedAt,
    inboxVerified: true,
    qaClientInactive: deactivatedAtEnd,
    completedUtc: verifiedAt,
    inboxVerifiedUtc: verifiedAt,
    inboxEvidence: ['inbox-qa-results.png', 'inbox-reminder.png', 'inbox-reminder-schedule.png', 'inbox-qa-observation.txt'],
  };

  await writeFile(path.join(folder, 'email-evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log('\nSUCCESS! Saved verified evidence to:', path.join(folder, 'email-evidence.json'));
  console.log('Now run: npm run test:cypress:domain');
} finally {
  if (qaClientId && !deactivatedAtEnd) {
    try { await adminReq('PUT', `/api/users/${qaClientId}/active`, { active: false }); } catch {}
  }
  rl.close();
}
