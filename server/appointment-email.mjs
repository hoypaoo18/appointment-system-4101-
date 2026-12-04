import { readFileSync } from 'node:fs';
import { formatBusinessDate } from '../shared/date-time.mjs';

const logo = readFileSync(new URL('./assets/meridian-mark.png', import.meta.url));
const logoCid = 'meridian-mark@appointment.local';
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[character]);
const short = (value, limit = 200) => {
  const text = typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return text.length > limit ? text.slice(0, limit - 1).trimEnd() + '…' : text;
};

// Store event-time details so a delayed email never borrows a later booking's schedule.
export function snapshotAppointmentEmail(appointment, recipient, executiveName) {
  return {
    schemaVersion: 1,
    recipientName: recipient.name,
    recipientRole: recipient.role,
    executiveName,
    appointment: Object.fromEntries(['id', 'clientName', 'purpose', 'date', 'startTime', 'duration', 'cancellationReason', 'rescheduleReason'].map(key => [key, appointment[key]])),
  };
}

function scheduleDetails(appointment) {
  const start = new Date(`${appointment.date}T${appointment.startTime}:00+08:00`);
  if (!Number.isFinite(start.getTime())) return [];
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone:'Asia/Manila', hour:'numeric', minute:'2-digit' });
  const duration = Number(appointment.duration);
  const end = Number.isFinite(duration) && duration > 0 && duration <= 1440 ? new Date(start.getTime() + duration * 60000) : null;
  return [
    ['Date', formatBusinessDate(appointment.date, { weekday:'long' })],
    ['Time', formatter.format(start) + (end ? ' – ' + formatter.format(end) : '')],
  ];
}

function copyFor(action, client, name, reason) {
  const declined = action === 'cancelled' && /^Declined:/i.test(reason);
  const kind = declined ? 'declined' : action;
  const copies = {
    pending: { title: client ? 'Appointment request received' : 'New appointment request', label:'Pending approval', color:'#b45309', background:'#fff5df', body:client ? 'Your request has been received and is awaiting approval. We will notify you once a decision is made.' : `${name} has submitted an appointment request. View the request in your dashboard.` },
    confirmed: { title:'Appointment confirmed', label:'Confirmed', color:'#047857', background:'#e8f7ef', body:client ? 'Your appointment is confirmed. We look forward to meeting with you.' : `The appointment with ${name} has been confirmed.` },
    rescheduled: { title:'Appointment rescheduled', label:'Rescheduled', color:'#6d28d9', background:'#f1ebff', body:client ? 'Your appointment has been rescheduled. Please review the updated details below.' : `The appointment with ${name} has been rescheduled. Please review the updated details below.` },
    cancelled: { title:'Appointment cancelled', label:'Cancelled', color:'#b91c1c', background:'#fff0ef', body:client ? 'Your appointment has been cancelled. You may submit a new request for another available time.' : `The appointment with ${name} has been cancelled.` },
    declined: { title:'Appointment request declined', label:'Declined', color:'#b91c1c', background:'#fff0ef', body:client ? 'Your appointment request could not be approved. You may submit a new request for another available time.' : `The appointment request from ${name} has been declined.` },
    reminder: { title:'Upcoming appointment reminder', label:'Reminder', color:'#3157c9', background:'#edf2ff', body:client ? 'This is a reminder of your upcoming appointment. Please review the details below.' : `This is a reminder of the upcoming appointment with ${name}.` },
    updated: { title:'Appointment details updated', label:'Updated', color:'#3157c9', background:'#edf2ff', body:client ? 'Your appointment details have been updated. Please review the information below.' : `The appointment details for ${name} have been updated.` },
    conflict: { title:'Appointment schedule conflict', label:'Schedule conflict', color:'#b45309', background:'#fff5df', body:'A scheduling conflict was detected. Please review the appointment in your dashboard.' },
  };
  return copies[kind] || { title:'Appointment update', label:'Update', color:'#3157c9', background:'#edf2ff', body:'Please review your appointment in your dashboard.' };
}

export function renderAppointmentEmail(message) {
  const snapshot = message.email?.schemaVersion === 1 && message.email.appointment ? message.email : null;
  const appointment = snapshot?.appointment;
  const reason = short(appointment?.cancellationReason, 240);
  const client = snapshot?.recipientRole === 'client';
  const copy = copyFor(message.action, client, short(appointment?.clientName, 100) || 'the client', reason);
  if (client && message.action === 'pending' && snapshot.scheduleChange === true) {
    copy.title = 'Schedule change received — awaiting approval';
    copy.body = 'We received your request to change the schedule. The proposed date and time below are awaiting approval.';
  }
  const greeting = short(snapshot?.recipientName, 100) ? `Hello ${short(snapshot.recipientName, 100)},` : 'Hello,';
  const body = snapshot ? copy.body : short(message.body, 450) || copy.body;
  const details = appointment ? [...scheduleDetails(appointment), ['Executive', short(snapshot.executiveName, 100) || 'Assigned executive'], ['Purpose', short(appointment.purpose) || 'Appointment']] : [];
  const explanation = message.action === 'cancelled' ? reason.replace(/^Declined:\s*/i, '') : message.action === 'rescheduled' ? short(appointment?.rescheduleReason, 240) : '';
  const reference = short(appointment?.id || message.appointmentId, 100);
  const text = [
    'MERIDIAN | Executive Appointment System', '', copy.title, '', greeting, body, '',
    ...details.map(([label, value]) => `${label}: ${value}`),
    ...(details.length ? ['Timezone: Asia/Manila (UTC+08:00)'] : []),
    ...(explanation ? [`Reason: ${explanation}`] : []),
    ...(reference ? [`Reference: ${reference}`] : []), '',
    'For details or changes, sign in to your appointment account.',
    'This is an automated notification from Meridian.',
  ].join('\n');
  const rows = details.map(([label, value], index) => `<tr><th scope="row" align="left" valign="top" style="width:82px;padding:12px 14px;font-size:12px;font-weight:500;color:#63718a;${index ? 'border-top:1px solid #e7ecf4;' : ''}">${escapeHtml(label)}</th><td valign="top" style="padding:12px 14px 12px 0;font-size:14px;line-height:21px;color:#1d2d4c;overflow-wrap:anywhere;word-break:break-word;${index ? 'border-top:1px solid #e7ecf4;' : ''}">${escapeHtml(value)}</td></tr>`).join('');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(copy.title)}</title></head>
<body style="margin:0;padding:0;background:#f3f6fc;color:#243452;font-family:Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${escapeHtml(short(body, 130))}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3f6fc;"><tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e1e8f3;border-radius:18px;">
<tr><td style="padding:26px 24px 22px;border-bottom:1px solid #edf1f7;">
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td width="42" valign="middle"><img src="cid:${logoCid}" width="42" height="42" alt="Meridian calendar logo" style="display:block;border:0;border-radius:11px;"></td><td valign="middle" style="padding-left:12px;"><div style="font-size:23px;line-height:28px;font-weight:700;letter-spacing:-.6px;color:#172544;">Meridian<span style="color:#4767dc;">.</span></div><div style="font-size:9px;line-height:16px;letter-spacing:.6px;color:#6b7890;">EXECUTIVE APPOINTMENT SYSTEM</div></td></tr></table>
</td></tr>
<tr><td style="padding:26px 24px;">
<span style="display:inline-block;padding:6px 10px;border-radius:20px;background:${copy.background};color:${copy.color};font-size:11px;line-height:15px;font-weight:700;">${escapeHtml(copy.label)}</span>
<h1 style="margin:16px 0 20px;font-size:24px;line-height:31px;letter-spacing:-.5px;font-weight:700;color:#172544;">${escapeHtml(copy.title)}</h1>
<p style="margin:0 0 8px;font-size:14px;line-height:23px;color:#243452;">${escapeHtml(greeting)}</p>
<p style="margin:0 0 22px;font-size:14px;line-height:23px;color:#52617a;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(body)}</p>
${rows ? `<table width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;table-layout:fixed;background:#f7f9fd;border:1px solid #e7ecf4;border-radius:12px;">${rows}</table><p style="margin:10px 0 0;font-size:11px;line-height:17px;color:#77849a;">All times are in Asia/Manila (UTC+08:00).</p>` : ''}
${explanation ? `<p style="margin:18px 0 0;font-size:13px;line-height:21px;color:#52617a;overflow-wrap:anywhere;word-break:break-word;"><strong style="color:#243452;">Reason:</strong> ${escapeHtml(explanation)}</p>` : ''}
${reference ? `<p style="margin:18px 0 0;font-size:10px;line-height:17px;color:#77849a;overflow-wrap:anywhere;word-break:break-all;">Reference: ${escapeHtml(reference)}</p>` : ''}
<p style="margin:22px 0 0;font-size:12px;line-height:20px;color:#63718a;">For details or changes, sign in to your appointment account.</p>
</td></tr>
<tr><td align="center" style="padding:18px 24px;background:#fafbfe;border-top:1px solid #edf1f7;border-radius:0 0 18px 18px;font-size:10px;line-height:17px;color:#7b879c;">This is an automated notification from Meridian.</td></tr>
</table></td></tr></table></body></html>`;
  return {
    subject: `${copy.title} | Meridian`, text, html,
    attachments: [{ filename:'meridian-mark.png', content:logo, contentType:'image/png', contentDisposition:'inline', cid:logoCid }],
  };
}
