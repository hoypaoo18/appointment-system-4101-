# Appointment workflow fixes — implementation and validation

Validated locally on 13 November 2026. Scope: the eight requested workflow and interface improvements. All eight are complete in the local working tree.

## Completed improvements

| Priority | Issue | Implemented behavior | Validation |
| --- | --- | --- | --- |
| High | Inconsistent upcoming appointments | The dashboard counter, dashboard panel and Upcoming tab share one rule: Pending, Confirmed or Rescheduled appointments whose Manila start instant is strictly in the future. Later today is included, started appointments are excluded, and the closest start appears first. | Boundary and sorting unit tests; browser comparisons for Client, Assistant, Executive and Admin. |
| High | Approval after the start time | Approval is blocked in both the interface and the server transaction. The server checks again after availability validation in case the appointment starts during that check. Staff see instructions to reschedule or decline; decline remains available. | Actual transaction tests before, at and after the boundary, including crossing the boundary during validation; Executive and Admin API and browser checks. |
| High | Preferences enabled after a loading failure | Controls stay disabled until the saved preferences load and validate successfully. An inline error and Retry button allow recovery. Failed saves also require a successful reload before further changes. | Simulated loading failure; every toggle disabled; Retry restores previously saved false values; changing one preference preserves the others. |
| High | Lost unsaved booking/availability changes | In-app navigation asks “Discard unsaved changes?” with Keep editing and Discard changes. Browser unload protection is registered while drafts or requests are active. Switching executives also protects availability drafts. | Client/Assistant booking and Executive/Admin availability browser checks; draft retention, discard navigation and beforeunload cancellation verified. Browsers control the wording of their native unload prompt. |
| High | Requests hanging indefinitely or duplicate retries | Shared requests have a 15-second deadline covering both fetch and response parsing. Uncertain appointment, approval and availability writes are followed by reads before another mutation is allowed. A stable, user-bound booking key prevents duplicate creation. A failed booking recovery read keeps submission disabled and offers Check saved result; a recovered booking has a review link. Older-session responses cannot replace current workspace data. | Fetch/body timeout and session-epoch unit tests; duplicate-key API replay; real saves and approvals with deliberately lost responses; recovery-read failure followed by manual recovery. No automatic mutation replay. |
| Medium | Only 50 notifications accessible | In-app notification history supports Load More and an Unread filter. Cursor pagination handles equal timestamps, keeps loaded pages and retains the full unread count and existing recipient restrictions. | 63 synthetic notifications across two pages, including timestamp ties and older unread entries; no duplicates; recipient-scope checks; desktop/mobile dialog, filtering and Mark all as read. |
| Medium | Immediate account deactivation | Activation/deactivation opens a confirmation naming the affected account. The dialog shows a processing state, blocks dismissal and disables repeat actions until the request finishes. | Cancel sends no mutation; confirmed deactivation sends one request; busy controls disabled; activation and self-account restrictions preserved. |
| Medium | Device-dependent activity timestamps | Shared Asia/Manila formatters now serve activity/timeline, record dates, notification history, system history and workspace sync timestamps. | Formatter unit tests and real browser checks using a device timezone of America/New_York. |

## Results

| Command | Result |
| --- | --- |
| `npm.cmd run build` | Passed; production assets generated. |
| `npm.cmd run typecheck` | Passed. |
| `npm.cmd test` | 45 passed, 0 failed. |
| `npm.cmd run test:workflow-fixes` | Passed all 12 browser/API check groups; no uncaught browser errors. |
| `npm.cmd run test:clients` | Passed existing client access, registration, booking, privacy, concurrency and mobile regression checks. |
| `npm.cmd run test:navigation` | Passed all four roles, API permissions, desktop/mobile navigation, keyboard operation and account-access controls. |
| `npm.cmd run test:executives` | Passed selected-executive routing, sidebar badges, reassignment and recipient isolation. |
| `git diff --check` | Passed. |

## Scope and operating notes

- No known unresolved issue remains among these eight items in the tested local workflows. This validation is not a production deployment or load test.
- No SMTP/email transport, sending rules, provider integration or email configuration was changed. The notification-store change is limited to listing in-app notifications. Existing automated regression tests remain intact; no live external delivery test was performed.
- Browser/API suites use generated disposable QA databases and remove them afterward. SMTP variables are removed only from the isolated QA process. The application's database and `.env.local` are not edited by these suites.
- No schema migration, dependency installation, database export or additional environment setting is required by these fixes. Restart the development server to load backend changes.
- Changes have not been committed or pushed.

To reproduce the new end-to-end checks, start local MySQL, retain your normal ignored database configuration, run `npm.cmd run build`, then `npm.cmd run test:workflow-fixes`. The script requires the existing Playwright dependency and Chrome, or a browser path supplied through `BROWSER_EXECUTABLE`.

Local screenshots and detailed machine-readable results are written to the ignored `qa/evidence-workflow-fixes/` directory.
