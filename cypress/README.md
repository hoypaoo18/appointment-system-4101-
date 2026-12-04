# Cypress local QA

Run from the project folder:

```powershell
npm run test:cypress
```

This opens a visible Cypress browser and automatically runs the scripted tests. Watch the app click, type and navigate alongside the Cypress command log. Some checks call the API directly and have no visible UI action. The browser closes when the run finishes; results and screenshots remain in the output folder. For a run without a visible browser, use `npm run test:cypress:headless`.

The runner builds the app, creates a new database named `appointment_qa_<random ID>`, starts a temporary loopback web server, and runs Cypress against it. It reads the database port from `.env.local` (3307 in the current QA setup). On this Windows QA setup, if port 3307 is stopped, it automatically starts the project's existing private MariaDB instance using `C:\xampp\mysql\bin\mysqld.exe`. The database stays running for the next test command. It does not initialize, replace or reset the private server's data directory. Test accounts are the local seeded demo accounts.

If a different database port is configured, start that server yourself through Laragon or XAMPP. A missing server, incorrect credentials or missing private QA setup now produces a readable setup message and `setup-error.txt` in the run output folder. If automatic startup fails, check `database-startup.log` in that same folder.

Before every test, Cypress restores the initial data **only inside that run's generated database**. Its reset task refuses to connect without the generated QA database identifier. The existing `appointment_test` manual QA appointment records are hashed before and after the run and must stay unchanged. SMTP configuration is removed from the test process.

TC-07 seeds a dedicated existing appointment dated today directly in that isolated database so dashboard counting works even after office hours. TC-15 expects a past 9 AM slot today to be rejected when run after 9 AM Manila time, and separately verifies a future date. Application date validation remains active.

Results are saved in `outputs/cypress-<run timestamp>/`:

- `CYPRESS-RESULTS.md`: readable case results and remaining coverage.
- `results.json`: browser/version, checks, errors and preservation check.
- `spec-results.json`: detailed Cypress execution data.
- `screenshots/`: selected evidence and failure screenshots.

The temporary application server stops after the run. The generated database is retained for investigation. No application source fixes, deployment, or Excel changes are performed by this runner.

## Excel traceability

The spec uses the Excel log IDs TC-01 through TC-41. A passing automated assertion certifies the described automated scope. It does not certify every manual subcheck in the corresponding Excel row.

- TC-30: one runner timezone; separate UTC browser comparison remains pending.
- TC-38: viewport emulation; native 200 percent zoom and physical devices remain manual.
- TC-39: full keyboard and assistive-technology audit is explicitly pending.
- TC-41: session/persistence/concurrency/notification checks; SMTP reminders, external inbox delivery and a database service restart remain pending.

The cached Cypress 16.1.0 Electron browser is used by default on this laptop. To select an installed browser, set `SQA_CYPRESS_BROWSER` before running, for example `chrome` when Chrome is installed. The same tests and isolation rules apply.
