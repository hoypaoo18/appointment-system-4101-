# Past appointments and meeting outcomes

Implemented and validated locally on 14 November 2026.

## Workflow

1. A client submits a Pending appointment request for a selected Executive.
2. The selected Executive or an Admin approves or declines it. Approval is blocked at or after the scheduled start.
3. A Pending request at/after its start receives a **Past due** indicator. An Assistant may reschedule/cancel it; the selected Executive or an Admin may decline it. The Client is directed to contact the office.
4. A Confirmed or Rescheduled appointment at/after its end receives an **Awaiting completion** indicator.
5. The Assistant records the actual outcome: Completed if the meeting happened, No-show if the client did not attend, Cancelled if it did not proceed, or a future reschedule when agreed.
6. Completed, Cancelled and No-show appointments remain in history. Their schedule, ownership, activity and audit records are retained. Closed appointments cannot be edited, rescheduled, completed again or marked No-show again.

Passing a scheduled time never automatically marks an appointment Completed, No-show or Cancelled. Past due and Awaiting completion are calculated indicators, rather than additional stored statuses. All timing rules use Asia/Manila.

Completion strictly requires Confirmed or Rescheduled status and a reached scheduled end time. A Pending booking, including one created by an Assistant, remains blocked even if the Executive's approval policy is subsequently disabled. Changing that policy does not approve existing requests. The API rejects the operation without changing the record; the completion dialog stays disabled and directs staff to approval or reschedule/decline/cancel handling.

## Interface

- The dashboard has an **Appointments needing attention** panel with counts and up to five links to relevant records.
- Appointments has **Past due**, **Awaiting completion** and **No-show** filters. The follow-up filters show the oldest scheduled start first.
- Appointment details explain the next action according to the viewer's role.
- The Assistant's **Record No-show** action is available only after the end of a Confirmed or Rescheduled appointment. Its confirmation requires notes, prevents repeat clicks, and retains the existing request timeout/recovery mechanism.
- Cancellation requires a reason. Rescheduling through the interface also requires a reason. Existing API clients that omit a rescheduling reason remain compatible; supplied reasons must be nonempty and at most 2,000 characters.
- Reasons appear in appointment details, activity history and audit changes. Clients can see the outcome of their own appointments; other Executives remain unable to access unassigned appointments.
- No-show appears in the status summary, appointment/history filters, activity timeline and schedule styling. It does not reserve an availability slot or count as Upcoming.

## Database and startup

Migration **9** adds `no-show` to the appointment status enum. It preserves existing records and safely skips an already-upgraded column. No existing appointment is automatically reclassified.

- **Local development:** stop the development server and start it again with `npm.cmd run dev`. Development initialization applies pending migrations. Keep MySQL running. The existing database account needs ALTER permission.
- **Production:** apply the existing deployment procedure, including `npm.cmd run db:deploy` with the production environment configured, before starting the updated application. Production startup detects a missing migration.
- No database export/import or additional `.env.local` setting is required. Keep a normal database backup before deployment.

Email transports, email trigger rules and email configuration were not changed. No new email notification type was added for No-show.

## Validation

- `npm.cmd run build`: passed.
- `npm.cmd run typecheck`: passed.
- `npm.cmd test`: 48 tests passed, 0 failed, including new Manila boundary and closed No-show rules.
- `npm.cmd run test:outcomes`: also covers a staff booking created while approval is required, a later switch to approval disabled, and an elapsed scheduled end. Both the API and UI must still reject completion, preserve the Pending record, and avoid depending on a schedule-policy fetch. The suite also covers an existing-database upgrade and repeat startup; Assistant-only access; future/Pending rejection; required notes; stale versions; closed-record protection; manual completion; all four roles' scoped filters; reschedule/reapproval; cancellation and decline; client history; audit notes; and mobile layouts.
- Existing client-booking and role-navigation regression suites passed. The prior eight-fix regression suite is also retained through `npm.cmd run test:workflow-fixes`.

The browser/API suites create and remove randomly named disposable QA databases, with email sending disabled only inside their test processes. No tests write to the user's application database or modify `.env.local`. Local screenshots and results are saved under the ignored `qa/evidence-appointment-outcomes/` directory.

No known issue remains in these tested outcome workflows. Production deployment and live email delivery were outside this validation. Changes remain uncommitted and unpushed.
