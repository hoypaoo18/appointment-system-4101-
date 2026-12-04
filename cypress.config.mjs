import { defineConfig } from 'cypress';
import mysql from 'mysql2/promise';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export default defineConfig({
  viewportWidth: 1440,
  viewportHeight: 1000,
  video: false,
  retries: 0,
  defaultCommandTimeout: 8000,
  screenshotsFolder: process.env.SQA_CYPRESS_OUTPUT ? path.join(process.env.SQA_CYPRESS_OUTPUT, 'screenshots') : 'outputs/cypress/screenshots',
  e2e: {
    baseUrl: process.env.SQA_CYPRESS_URL || 'http://127.0.0.1:5175',
    supportFile: false,
    specPattern: 'cypress/e2e/**/*.cy.js',
    testIsolation: true,
    async setupNodeEvents(on, config) {
      // This task can only reset the newly generated database from run-cypress.mjs.
      const name = process.env.SQA_CYPRESS_DATABASE;
      if (!/^appointment_qa_[a-f0-9]{32}$/.test(name || '')) throw new Error('Use npm run test:cypress:open (interactive) or npm run test:cypress; an isolated Cypress database is required');
      const db = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.DB_PORT || 3307), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', database: name, dateStrings: true });
      const [tables] = await db.query('SHOW TABLES');
      const fixtures = [];
      for (const record of tables) {
        const table = Object.values(record)[0];
        const [rows] = await db.query('SELECT * FROM ' + mysql.escapeId(table));
        fixtures.push({ table, rows });
      }
      on('task', {
        async saveInteractiveSummary(tests) {
          if (process.env.SQA_CYPRESS_INTERACTIVE !== 'true') throw new Error('Interactive summary is only available in open mode');
          const output = process.env.SQA_CYPRESS_OUTPUT;
          const counts = { passed: 0, failed: 0, pending: 0, unknown: 0 };
          for (const test of tests) counts[test.state in counts ? test.state : 'unknown']++;
          const content = ['# Cypress Interactive Test Summary', '', `Saved: ${new Date().toISOString()} UTC`, 'Environment: local isolated QA database', `Passed: ${counts.passed}`, `Failed: ${counts.failed}`, `Pending: ${counts.pending}`, `Unknown: ${counts.unknown}`, '', '| Test | Result |', '|---|---|', ...tests.map(test => `| ${test.title.replaceAll('|', '/')} | ${test.state || 'unknown'} |`), '', 'TC-39 requires manual accessibility testing. Some test cases have partial automated coverage.'].join('\n');
          await writeFile(path.join(output, 'CYPRESS-SUMMARY.md'), content);
          await writeFile(path.join(output, 'interactive-results.json'), JSON.stringify({ savedUtc: new Date().toISOString(), counts, tests }, null, 2));
          console.log('Interactive summary saved to:', output);
          return null;
        },
        async seedTodayCounterFixture(id) {
          if (process.env.SQA_CYPRESS_DATABASE !== name) throw new Error('QA database identity changed');
          const [rows] = await db.execute('SELECT data FROM appointments WHERE id = ?', [id]);
          const appointment = rows.length ? JSON.parse(rows[0].data) : null;
          if (appointment?.clientName !== 'Today count') throw new Error('Expected dedicated counter fixture');
          // A pre-existing appointment today remains countable after office hours.
          // Seed this fixture directly instead of submitting a past-time booking.
          appointment.date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
          await db.execute('UPDATE appointments SET date = ?, data = ? WHERE id = ?', [appointment.date, JSON.stringify(appointment), id]);
          return null;
        },
        async getTestInbox() {
          const inbox = process.env.SQA_CYPRESS_INBOX;
          if (!inbox) return [];
          try { return JSON.parse(await readFile(inbox, 'utf8')); }
          catch { return []; }
        },
        async clearTestInbox() {
          const inbox = process.env.SQA_CYPRESS_INBOX;
          if (inbox) await writeFile(inbox, '[]');
          return null;
        },
        async setPasswordResetExpiry({ email, expiresAt }) {
          if (process.env.SQA_CYPRESS_DATABASE !== name) throw new Error('QA database identity changed');
          const [rows] = await db.execute('SELECT id FROM users WHERE email = ?', [email.toLowerCase()]);
          if (!rows.length) throw new Error('QA client not found for reset expiry update');
          await db.execute('UPDATE password_reset_tokens SET expires_at = ? WHERE user_id = ?', [expiresAt, rows[0].id]);
          return null;
        },
        async resetQaDatabase() {
          if (process.env.SQA_CYPRESS_DATABASE !== name) throw new Error('QA database identity changed');
          if (process.env.SQA_CYPRESS_INBOX) await writeFile(process.env.SQA_CYPRESS_INBOX, '[]');
          await db.query('SET FOREIGN_KEY_CHECKS=0');
          await db.beginTransaction();
          try {
            for (const { table } of fixtures) await db.query('DELETE FROM ' + mysql.escapeId(table));
            for (const { table, rows } of fixtures) for (const row of rows) {
              const keys = Object.keys(row);
              await db.execute('INSERT INTO ' + mysql.escapeId(table) + ' (' + keys.map(mysql.escapeId).join(',') + ') VALUES (' + keys.map(() => '?').join(',') + ')', keys.map(k => row[k]));
            }
            await db.commit();
          } catch (error) { await db.rollback(); throw error; }
          finally { await db.query('SET FOREIGN_KEY_CHECKS=1'); }
          return null;
        },
      });
      on('after:spec', async (_spec, results) => {
        if (!results) return;
        const output = process.env.SQA_CYPRESS_OUTPUT || 'outputs/cypress';
        await mkdir(output, { recursive: true });
        await writeFile(path.join(output, 'spec-results.json'), JSON.stringify(results, null, 2));
      });
      on('after:run', async () => { await db.end(); });
      return config;
    },
  },
});
