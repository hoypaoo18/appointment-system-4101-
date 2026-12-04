import { randomUUID, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { connectCypressDatabase } from './cypress-database.mjs';

const root = path.resolve(import.meta.dirname, '..');
const headed = process.argv.includes('--headed');
const interactive = process.argv.includes('--open');
process.chdir(root);
if (process.platform === 'win32') {
  const system = process.env.SystemRoot || 'C:\\Windows';
  process.env.PATH = [path.join(system, 'System32'), path.join(system, 'System32', 'WindowsPowerShell', 'v1.0'), process.env.PATH || ''].join(path.delimiter);
}
const runId = new Date().toISOString().replaceAll(/[:.]/g, '-');
const output = path.join(root, 'outputs', 'cypress-' + runId);
await mkdir(output, { recursive: true });
const dbName = 'appointment_qa_' + randomUUID().replaceAll('-', '');
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT ||= '3307';
process.env.DB_NAME = dbName;
process.env.SQA_CYPRESS_DATABASE = dbName;
process.env.APP_ENV = 'test';
process.env.NODE_ENV = 'development';
process.env.SQA_CYPRESS_OUTPUT = output;
process.env.SQA_CYPRESS_INTERACTIVE = interactive ? 'true' : 'false';
process.env.NOTIFICATION_INTERVAL_MS = '1000';
for (const key of Object.keys(process.env)) if (key.startsWith('SMTP_')) delete process.env[key];
const inboxFile = path.join(output, 'test-inbox.json');
await writeFile(inboxFile, '[]');
process.env.SQA_CYPRESS_INBOX = inboxFile;
const smtpSockets = new Set();
let smtpQueue = Promise.resolve();
const smtpServer = net.createServer(socket => {
  smtpSockets.add(socket);
  socket.on('close', () => smtpSockets.delete(socket));
  socket.setEncoding('utf8');
  socket.write('220 localhost Cypress SMTP capture\r\n');
  let buffer = '', dataMode = false, to = [];
  socket.on('data', chunk => {
    buffer += chunk;
    while (buffer.length) {
      if (dataMode) {
        const end = buffer.indexOf('\r\n.\r\n');
        if (end < 0) return;
        const entry = { to: [...to], raw: buffer.slice(0, end), receivedAt: new Date().toISOString() };
        buffer = buffer.slice(end + 5);
        to = [];
        dataMode = false;
        smtpQueue = smtpQueue.then(async () => {
          let current = [];
          try { current = JSON.parse(await readFile(inboxFile, 'utf8')); } catch {}
          current.push(entry);
          await writeFile(inboxFile, JSON.stringify(current, null, 2));
        });
        socket.write('250 accepted\r\n');
        continue;
      }
      const end = buffer.indexOf('\r\n');
      if (end < 0) return;
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (/^(EHLO|HELO)/i.test(line)) socket.write('250-localhost\r\n250 8BITMIME\r\n');
      else if (/^MAIL FROM:/i.test(line)) socket.write('250 OK\r\n');
      else if (/^RCPT TO:/i.test(line)) { to.push(line.slice(8).trim()); socket.write('250 OK\r\n'); }
      else if (/^DATA$/i.test(line)) { dataMode = true; socket.write('354 End with dot\r\n'); }
      else if (/^QUIT$/i.test(line)) { socket.end('221 Bye\r\n'); return; }
      else socket.write('250 OK\r\n');
    }
  });
  socket.on('error', () => {});
});
await new Promise((resolve, reject) => { smtpServer.once('error', reject); smtpServer.listen(0, '127.0.0.1', resolve); });
Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpServer.address().port), SMTP_SECURE: 'false', SMTP_FROM: 'Meridian QA <office@example.test>' });
let connection;
try { connection = await connectCypressDatabase(root, output); }
catch (error) {
  console.error('\nCypress could not start: ' + error.message);
  process.exitCode = 1;
  // Database availability is a setup failure, before any browser tests run.
  await writeFile(path.join(output, 'setup-error.txt'), error.message + '\n');
}
if (!connection) process.exit(1);
const manualDigest = async () => {
  const [exists] = await connection.query("SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='appointment_test'");
  if (!exists.length) return null;
  const [rows] = await connection.query('SELECT id, data FROM appointment_test.appointments ORDER BY id');
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
};
const before = await manualDigest();
let database, server;
try {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { cwd: root, stdio: 'inherit', windowsHide: true });
    child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(new Error('Build failed: ' + code)));
  });
  const { openDatabase } = await import('../server/database.mjs');
  const { webHandler } = await import('../server/web-handler.mjs');
  database = await openDatabase({ database: dbName });
  server = createServer(webHandler(database, path.join(root, 'dist')));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  process.env.SQA_CYPRESS_URL = 'http://127.0.0.1:' + server.address().port;
  console.log('Isolated Cypress target:', process.env.SQA_CYPRESS_URL, '\nDatabase:', dbName, '\nResults:', output);
  const { default: cypress } = await import('cypress');
  if (interactive) {
    console.log('Opening Cypress Test Runner. Keep this terminal open until you finish testing.');
    await cypress.open({ configFile: path.join(root, 'cypress.config.mjs'), e2e: true });
    console.log('Cypress Test Runner closed.');
  } else {
  console.log(headed ? 'Opening the visible Cypress browser. Tests will click and type automatically.' : 'Running Cypress without a visible browser.');
  const result = await cypress.run({ browser: process.env.SQA_CYPRESS_BROWSER || 'electron', configFile: path.join(root, 'cypress.config.mjs'), headed });
  const unchanged = before === await manualDigest();
  const metadata = { executionUtc: new Date().toISOString(), timezone: 'Asia/Manila', baseUrl: process.env.SQA_CYPRESS_URL, database: dbName, browser: result.browserName, browserVersion: result.browserVersion, cypressVersion: result.cypressVersion, manualQaAppointmentsUnchanged: unchanged, build: 'Pass', totals: { tests: result.totalTests, passed: result.totalPassed, failed: result.totalFailed, pending: result.totalPending, skipped: result.totalSkipped }, tests: (result.runs || []).flatMap(run => (run.tests || []).map(test => ({ title: test.title.join(' > '), state: test.state, error: test.displayError || test.attempts?.find(a => a.error)?.error?.message || null }))), limitations: ['TC-30 tests stored date placement in the runner timezone; separate UTC browser run remains pending.', 'TC-38 tests viewport widths; native browser 200% zoom and physical devices remain manual.', 'TC-39 full keyboard/screen-reader audit remains manual.', 'TC-41 SMTP reminders, external email delivery and database restart remain pending. No external email is configured.'] };
  await writeFile(path.join(output, 'results.json'), JSON.stringify(metadata, null, 2));
  const report = ['# Cypress QA Results', '', `Execution UTC: ${metadata.executionUtc}`, `Cypress: ${metadata.cypressVersion}; browser: ${metadata.browser} ${metadata.browserVersion}`, `Build: Pass. Manual QA appointment records unchanged: ${unchanged}.`, '', `Passed: ${result.totalPassed}; failed: ${result.totalFailed}; pending: ${result.totalPending}; skipped: ${result.totalSkipped}.`, '', '| Excel case and automated scope | Result |', '|---|---|', ...metadata.tests.map(t => `| ${t.title.replaceAll('|', '/')} | ${t.state} |`), '', '## Coverage limitations', ...metadata.limitations.map(s => '- ' + s), '', 'Automated success applies to the assertions listed in each test. Partial/manual labels do not certify the entire Excel case. Database is retained locally for investigation; the temporary app server stops after the run.'].join('\n');
  await writeFile(path.join(output, 'CYPRESS-RESULTS.md'), report);
  console.log(JSON.stringify({ output, ...metadata.totals, manualQaAppointmentsUnchanged: unchanged }, null, 2));
  if (!unchanged || result.totalFailed || result.status === 'failed' || result.failures) process.exitCode = 1;
  }
} finally {
  if (server) await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
  if (database) await database.close();
  for (const socket of smtpSockets) socket.destroy();
  await new Promise(resolve => smtpServer.close(resolve));
  await connection.end();
}
