import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
if (process.platform === 'win32') {
  const system = process.env.SystemRoot || 'C:\\Windows';
  process.env.PATH = [path.join(system, 'System32'), path.join(system, 'System32', 'WindowsPowerShell', 'v1.0'), process.env.PATH || ''].join(path.delimiter);
}
const output = path.join(root, 'outputs', 'cypress-domain-' + new Date().toISOString().replaceAll(/[:.]/g, '-'));
await mkdir(output, { recursive: true });
process.env.SQA_DOMAIN_OUTPUT = output;
const target = 'https://appointment.servease-portal.com/';
const preflight = { checkedUtc: new Date().toISOString(), target, localCommit: execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), hostedCommitVerified: false };
try {
  const response = await fetch(target,{signal:AbortSignal.timeout(20000)});
  const html = await response.text();
  preflight.httpStatus = response.status;
  preflight.hostedAssets = [...html.matchAll(/(?:src|href)=["']([^"']*\/assets\/[^"']+)["']/g)].map(m=>m[1]);
  try {
    const markerResponse = await fetch(new URL('deployment.json', target), { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (markerResponse.ok) {
      preflight.deployment = await markerResponse.json();
      preflight.hostedCommitVerified = preflight.deployment.commit === preflight.localCommit;
    }
  } catch (error) { preflight.markerError = error.message; }
  try { const localHtml=await readFile(path.join(root,'dist','index.html'),'utf8');preflight.localAssets=[...localHtml.matchAll(/(?:src|href)=["']([^"']*\/assets\/[^"']+)["']/g)].map(m=>m[1]);preflight.assetNamesMatchLocalBuild=JSON.stringify(preflight.hostedAssets)===JSON.stringify(preflight.localAssets); } catch {}
} catch(error) { preflight.error=error.message; }
await writeFile(path.join(output,'deployment-check.json'),JSON.stringify(preflight,null,2));
const { default: cypress } = await import('cypress');
const configFile = path.join(root, 'cypress.domain.config.mjs');
console.log('Domain: https://appointment.servease-portal.com/\nEvidence:', output);
if (process.argv.includes('--open')) {
  console.log('Select E2E Testing, a browser, then appointment-domain.cy.js. Keep this terminal open.');
  await cypress.open({ configFile, e2e: true });
} else {
  const result = await cypress.run({ configFile, spec: 'cypress/domain/appointment-domain.cy.js', headed: !process.argv.includes('--headless'), browser: process.env.SQA_DOMAIN_BROWSER || 'electron' });
  if (result.status === 'failed' || result.failures) {
    await writeFile(path.join(output, 'setup-error.txt'), result.message || 'Cypress could not start.');
    process.exitCode = 1;
  } else {
    const summary = { target, completedUtc: new Date().toISOString(), localCommit: preflight.localCommit, hostedCommitVerified: preflight.hostedCommitVerified, deployment: preflight.deployment, browser: result.browserName, browserVersion:result.browserVersion, cypressVersion:result.cypressVersion, passed: result.totalPassed, failed: result.totalFailed, pending: result.totalPending, skipped:result.totalSkipped, tests: result.runs.flatMap(run => run.tests.map(t => ({ title: t.title.join(' > '), state: t.state, error:t.displayError || t.attempts?.find(a=>a.error)?.error?.message || null }))) };
    await writeFile(path.join(output, 'results.json'), JSON.stringify(summary, null, 2));
    await writeFile(path.join(output, 'CYPRESS-RESULTS.md'), ['# Hostinger Cypress Test Results', '', `Target: ${summary.target}`, `Completed: ${summary.completedUtc}`, `Hosted commit verified: ${summary.hostedCommitVerified}`, `Passed: ${summary.passed}; Failed: ${summary.failed}; Pending: ${summary.pending}`, '', ...summary.tests.map(t => `- ${t.title}: ${t.state}`), '', 'Partial cases cover only the described checks. TC-39 requires manual accessibility testing.'].join('\n'));
    if (summary.failed) process.exitCode = 1;
  }
}
