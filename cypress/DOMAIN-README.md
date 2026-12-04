# Cypress testing against the deployed domain

From the project folder:

- `npm run test:cypress:domain`: visible automated run, with results and screenshots saved.
- `npm run test:cypress:domain:open`: interactive runner; select `appointment-domain.cy.js`. Keep the terminal open. The suite saves `CYPRESS-SUMMARY.md` and `interactive-results.json` when its after hook finishes.

Target: https://appointment.servease-portal.com/

The 41 TC identifiers are retained. Read each title for its verified scope: a title marked partial does not certify all steps in the original Excel case. TC-02 uses production accounts instead of the local demo selector. TC-37 creates its own QA client, verifies deactivation/reactivation, and leaves that QA client inactive. TC-39 remains manual.

TC-41 needs a verified inbox evidence bundle from the current deployment, recorded within six hours. It searches `outputs/QA-SMTP-*` for a matching completed bundle. To use a specific bundle, set `SQA_DOMAIN_EMAIL_EVIDENCE` to its folder before starting Cypress. The test checks the exact notification IDs across the sent outbox pages and matches the reminder to its recipient. SMTP acceptance and inbox receipt require separate evidence.

Appointment tests create names starting with a unique QA run tag. Cleanup cancels only appointments registered to that run and never resets the hosted database. Test appointments, audit events and notifications remain as evidence. TC-36 restores the account's previous preferences. Do not run two domain suites concurrently against the same account/calendar.

Credentials are loaded from the existing private production-login file outside the repository and are not embedded in the test script. Treat screenshots, database records and saved results as QA evidence.

Outputs are created in `outputs/cypress-domain-<timestamp>/`. The script does not update Excel or Word automatically.
