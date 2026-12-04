# Meridian appointment email templates

Appointment notifications use a compact, reusable HTML email with a matching plain-text alternative. The design follows the existing Meridian blue palette and calendar branding. Appointment processing, notification preferences, recipient selection, SMTP credentials and delivery/retry rules are unchanged.

## Content and design

- Meridian calendar/check logo, wordmark and system name.
- A short, event-specific heading and status badge.
- Recipient greeting and one short explanatory paragraph.
- Appointment date, start/end time, executive and purpose when an event snapshot is available.
- Cancellation/decline/rescheduling reason when applicable, bounded for readability.
- Full appointment reference and a short footer; internal appointment notes and contact details are excluded.
- All appointment times use Asia/Manila (UTC+08:00).

Templates cover Pending requests, Confirmed, Rescheduled, Cancelled, Declined, Reminders, Updated details and existing conflict notifications. Client and office recipients receive appropriate wording. A declined request uses the existing `Declined:` cancellation-reason convention; no appointment status or approval rule is changed.

Client rescheduling continues to follow the existing approval policy. When a schedule change returns to Pending, the client receives **Schedule change received — awaiting approval** with the proposed date and time.

## Files

| File | Purpose |
| --- | --- |
| `server/appointment-email.mjs` | Event snapshots, wording, HTML/plain-text rendering and inline-logo attachment. |
| `server/assets/meridian-mark.svg` | Editable vector logo master. |
| `server/assets/meridian-mark.png` | 240×240 transparent PNG embedded at 42×42 in emails. Commit/deploy this asset with the template. |
| `server/notifications.mjs` | Stores email snapshots and passes rendered content to the existing delivery worker. |
| `qa/email-template-preview.mjs` | Generates synthetic HTML/text previews without loading SMTP settings or sending mail. |
| `qa/email-template-delivery.mjs` | Exercises the real queue and worker with a disposable schema and localhost SMTP capture. |

The PNG is supplied as an in-memory CID attachment, compatible with the existing disabled file/URL access in Nodemailer. Emails do not depend on public logo hosting, external fonts, API keys or new environment variables. Displaying inline images still depends on the recipient email client's settings; the brand name also appears as text.

## Event snapshots and older messages

New notifications preserve the appointment details and recipient identity at the time of the event. A delayed confirmation therefore retains its original schedule even if the appointment was edited afterward. The existing event version, in-app title/body and deduplication key remain intact.

Older queued notifications without snapshots still receive the branded layout, inline logo and plain-text alternative using their original summary. Their missing structured fields are not invented or filled from a potentially newer appointment. Already-sent emails are not modified or resent.

## Preview and validation

```powershell
npm.cmd run preview:emails
npm.cmd run build
node --test tests/appointment-email.test.mjs tests/notification-routing.test.mjs tests/reliability.test.mjs
npm.cmd run test:email-templates
```

Open `outputs/email-templates/index.html` for the client/status variants, Executive request and legacy preview. The previews contain synthetic data. No external email is sent by either preview generation or the template delivery test. The delivery test requires local MySQL; it creates and removes a random `appointment_qa_*` database and does not modify application records or `.env.local`.

Validation completed locally:

- Full test suite: 60 passed, 0 failed.
- Four local SMTP integration groups passed, covering actual booking/approval/rescheduling, cancellation/decline, reminders/preferences, duplicate suppression and legacy messages.
- Generated MIME includes plain text, HTML and the inline PNG logo.
- Desktop and mobile HTML previews rendered without horizontal overflow; desktop confirmation and mobile decline layouts were visually reviewed.
- TypeScript typecheck and production build passed.

Restart the backend after pulling these changes. Existing SMTP settings remain valid. The new template has not been sent to a live inbox as part of this change; local browser previews and SMTP capture do not certify rendering in every Gmail/Outlook version.
