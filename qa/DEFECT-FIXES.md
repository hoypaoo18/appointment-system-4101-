# QA defect fixes: R01–R12

Scope: the twelve requested non-email defects, implemented in the local working tree. SMTP, email APIs, delivery rules, credentials and environment files were not changed. Existing uncommitted project changes were retained.

## Changes and evidence

| ID | Resulting behavior | Regression coverage |
| --- | --- | --- |
| R01 | Requests belong to the session and screen that started them. Changing sessions aborts outstanding shared requests, and responses are checked again after JSON parsing. Profile updates also require the displayed account ID to match. | Successful old-session response and delayed-body unit tests; real profile commit with held response, forced session expiry and a new Assistant sign-in. The Assistant identity remains displayed. |
| R02 | Availability carries a numeric revision. The transaction rejects a missing or stale revision with HTTP 409 before writing. The editor retains the draft and blocks saving until the user explicitly loads the latest policy. Reload keeps the selected executive. | Concurrent-editor store test; real database/API stale update; browser conflict warning, disabled save and guarded reload. |
| R03 | Every role is prevented from choosing the reserved demo password. Rejection happens before updating the hash or revoking sessions. Existing client minimum-length rules remain enforced. | Actual account service with an in-memory query adapter: all four roles reject the reserved password; a unique staff password can be changed and used under production login rules. |
| R04 | Account and settings requests use a 15-second deadline covering fetch and response-body parsing. Login, registration, profile, password change, logout, personal preferences, registration settings and audit history are bounded. Mutations are never automatically replayed. | Deadline/no-replay unit tests across all these paths; browser login/profile/audit stalls and interrupted profile/password/preference responses; existing lost-booking/approval recovery checks. |
| R05 | Interrupted booking recovery compares fields using the server's whitespace rules. Required text is trimmed for comparison; notes and numeric types retain their original meaning. | Normalization unit tests; a real saved booking with surrounding purpose whitespace and a deliberately lost response is recovered, with exactly one record and one submission. |
| R06 | In-app notification read actions are queued and deduplicated per notice instead of discarded behind a global busy flag. Read failures are visible and can be retried. Open notification lists refresh after reads. | Two different notices opened while the first write is held both receive persisted read timestamps. Existing pagination, unread filter and Mark all as read tests also pass. |
| R07 | Profile drafts participate in the shared unsaved-changes guard for sidebar navigation, sign-out, Settings tab changes and browser unload. Pending profile saves block in-app navigation. | Browser draft-retention tests for Keep editing and explicit discard, including Settings tab changes. The shared unload guard remains covered by the existing workflow suite. |
| R08 | Cancellation/rescheduling Close buttons have accessible names. The preference duration select has an associated label. Calendar preference buttons expose their group name and selected state. | Browser role/label queries and no unnamed cancellation-dialog button; TypeScript validation; existing keyboard/mobile workflow checks. This is targeted accessibility coverage, not a full WCAG certification. |
| R09 | Login failure budgets are scoped to normalized account + socket IP. Concurrent attempts reserve budget before authentication finishes. One account reaching its limit no longer prevents another account on that IP from signing in. | Unit tests for normalized addresses, concurrent attempts and account isolation; real HTTP requests sharing the loopback IP. Proxy headers are not implicitly trusted. |
| R10 | The inert Forgot password button is replaced with working sign-in help. The dialog explains how to seek office/admin assistance and clearly states that self-service recovery is unavailable. | Browser open/close test. No password-recovery or email feature was introduced. |
| R11 | Started-request guidance tells the Executive/Admin to ask the Assistant to reschedule, or decline the request. It no longer directs the Client to an action the API forbids. | Elapsed Pending request displayed to its assigned Executive: correct guidance and disabled Approve. Existing reschedule/decline tests remain passing. |
| R12 | Personal preferences have a synchronous in-flight lock, disabled controls, busy text, inline errors and unsaved-edit protection. Interrupted writes are reconciled with saved preferences; failed reconciliation locks resubmission until Check saved preferences succeeds. Older workspace refreshes cannot replace an acknowledged preference save. | Browser held-response single-submit test; successful read-back after a lost response; failed read-back followed by explicit recovery with no repeat write. |

## Recovery behavior

- **Profile and preferences:** retain the draft, read the saved record and accept a matching result. If the read also fails, disable another save and offer an explicit check. If the saved record differs, show that result and ask the user to review the draft before saving.
- **Password change:** an interrupted response cannot prove which password was committed. Return to login with a persistent explanation, suggesting the new password first. Do not resubmit the change automatically.
- **Login and registration:** check the current session after an uncertain response. Registration cannot be repeated from the uncertain form; the user is directed to check their account through sign-in.
- **Logout:** check the session after an uncertain response. Clear the local workspace once sign-out is verified; otherwise show an error.

## Availability API compatibility

`GET /api/executive-schedules` returns `policy.revision` (zero for previously unversioned/default policies). Send that revision back with the edited policy to `PUT /api/executive-schedules/:id`. Each accepted save increments it. On HTTP 409, obtain and review the latest policy before saving again. Existing QA callers were updated to use this contract. No new database table or migration is needed for the revision stored in the policy JSON.

## Reproducing validation

Final local results:

| Check | Result |
| --- | --- |
| TypeScript typecheck | Passed |
| Production build | Passed |
| Selected non-email unit/transaction/deployment checks | 43 passed, 0 failed |
| New defect browser/API regression suite | 18 groups passed, 0 failed; no uncaught browser errors |
| Existing workflow-fix browser/API suite | 12 groups passed |
| Existing appointment-outcome browser/API suite | 9 groups passed |
| `git diff --check` | Passed |

No known unresolved defect remains among R01–R12 in the tested local workflows. The deployment limits below still apply.

Start local MySQL and build the project, then run:

```powershell
npm.cmd run typecheck
npm.cmd run build
node --test tests/appointment-rules.test.mjs tests/appointment-outcomes.test.mjs tests/approval.test.mjs tests/completion.test.mjs tests/db-json.test.mjs tests/navigation.test.mjs tests/scheduling.test.mjs tests/workflow-fixes.test.mjs tests/deployment-smoke.test.mjs tests/qa-defects.test.mjs
npm.cmd run test:defects
npm.cmd run test:workflow-fixes
npm.cmd run test:outcomes
```

The browser/API suites create and remove uniquely named disposable databases; application data is not used for fixtures. They require the existing Playwright package and Google Chrome. The new suite writes results to ignored `qa/evidence-defect-fixes/results.json` and a screenshot if a check fails. External email delivery is disabled only within these QA processes.

## Limits and rollout

- These changes require no new dependency or environment setting. Restart the development server to load backend changes; rebuild the frontend for deployment.
- Actual production reverse-proxy/network behavior still needs a deployment smoke test. Local account isolation is verified; arbitrary forwarded-IP headers remain ignored.
- Email functionality and production load testing were excluded. No production-readiness guarantee is inferred from local tests.
- No changes were committed, pushed or deployed as part of this task.
