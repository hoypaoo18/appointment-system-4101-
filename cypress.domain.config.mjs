import { defineConfig } from 'cypress';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export default defineConfig({
  viewportWidth: 1440, viewportHeight: 1000, video: false,
  screenshotsFolder: path.join(process.env.SQA_DOMAIN_OUTPUT, 'screenshots'),
  e2e: {
    baseUrl: 'https://appointment.servease-portal.com',
    specPattern: 'cypress/domain/appointment-domain.cy.js',
    supportFile: false,
    defaultCommandTimeout: 10000,
    setupNodeEvents(on) {
      on('task', {
        domainBuildEvidence() {
          const outputsRoot = path.resolve('..', 'outputs');
          const shortHead = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
          const candidates = [
            path.join(outputsRoot, `hostinger-${shortHead}`, 'package-verification.json'),
            ...readdirSync(outputsRoot)
              .filter(name => name.startsWith('hostinger-'))
              .map(name => path.join(outputsRoot, name, 'package-verification.json'))
              .filter(file => existsSync(file))
              .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs),
          ];
          const verificationFile = candidates.find(file => existsSync(file));
          if (!verificationFile) throw Error('No Hostinger package-verification.json found in ../outputs/hostinger-*');
          const verification = JSON.parse(readFileSync(verificationFile, 'utf8').replace(/^\uFEFF/, ''));
          const actualHash = createHash('sha256').update(readFileSync(verification.zip)).digest('hex');
          if (actualHash !== verification.sha256) throw Error('Deployment archive changed after validation');
          return verification;
        },
        async domainEmailEvidence(deployment) {
          const directory=path.resolve('outputs');
          const target='https://appointment.servease-portal.com';
          const explicit=process.env.SQA_DOMAIN_EMAIL_EVIDENCE;
          const folders=explicit?[path.resolve(explicit)]:existsSync(directory)
            ?readdirSync(directory).filter(name=>/^QA-SMTP-\d+$/.test(name)).sort().reverse().map(name=>path.join(directory,name))
            :[];
          const attachments=['email-evidence.json','inbox-qa-results.png','inbox-reminder.png','inbox-reminder-schedule.png','inbox-qa-observation.txt'];
          const invalid=[];
          let selected;
          for(const folder of folders) {
            const missing=attachments.find(file=>!existsSync(path.join(folder,file)));
            if(missing){invalid.push(`${path.basename(folder)}: missing ${missing}`);continue;}
            let record;
            try{record=JSON.parse(readFileSync(path.join(folder,'email-evidence.json'),'utf8').replace(/^\uFEFF/,''));}
            catch{invalid.push(`${path.basename(folder)}: unreadable JSON`);continue;}
            const age=Date.now()-Date.parse(record?.inboxVerifiedUtc);
            if(record?.status!=='verified'||record.inboxVerified!==true||!Number.isFinite(age)||age<0||age>6*3600000){
              invalid.push(`${path.basename(folder)}: inbox verification is missing, invalid, or older than six hours`);continue;
            }
            if(typeof record.target!=='string'||record.target.replace(/\/$/,'')!==target||record.deployment?.build!==deployment?.build||
               (deployment?.commit&&record.deployment?.commit!==deployment.commit)){
              invalid.push(`${path.basename(folder)}: evidence does not match the live deployment`);continue;
            }
            selected={folder,record};break;
          }
          if(!selected)throw Error(`TC-41 needs a fresh verified inbox evidence bundle for this deployment. ${invalid[0]??'No QA-SMTP evidence folder was found. Set SQA_DOMAIN_EMAIL_EVIDENCE to the folder containing the evidence files.'}`);
          const {folder,record}=selected;
          for(const file of attachments)await copyFile(path.join(folder,file),path.join(process.env.SQA_DOMAIN_OUTPUT,file));
          return record;
        },
        async domainSaveSummary(tests) {
          const counts={passed:0,failed:0,pending:0,unknown:0};
          for(const test of tests)counts[test.state in counts?test.state:'unknown']++;
          const output=process.env.SQA_DOMAIN_OUTPUT;
          const summary={target:'https://appointment.servease-portal.com/',completedUtc:new Date().toISOString(),...counts,tests};
          await writeFile(path.join(output,'interactive-results.json'),JSON.stringify(summary,null,2));
          await writeFile(path.join(output,'CYPRESS-SUMMARY.md'),['# Domain Cypress Results','',`Target: ${summary.target}`,`Completed: ${summary.completedUtc}`,`Passed: ${counts.passed}; Failed: ${counts.failed}; Pending: ${counts.pending}`,'','| Test | Result |','|---|---|',...tests.map(t=>`| ${t.title.replaceAll('|','/')} | ${t.state} |`),'','Partial titles identify incomplete coverage. TC-39 requires manual accessibility testing.'].join('\n'));
          return null;
        },
        domainAccountLogin(name) {
          const file = path.resolve('..', 'outputs', 'hostinger-6fd1696', 'production-account-fix', 'PRIVATE-Production-Logins.txt');
          const text = readFileSync(file, 'utf8');
          if (!['Sarah Mitchell', 'Margaret Chen', 'James Alderton'].includes(name)) throw new Error('Unknown QA account');
          const index = text.indexOf(name);
          const match = index < 0 ? null : /^.*?Email:\s*([^\r\n]+)[\s\S]*?Password:\s*([^\r\n]+)/s.exec(text.slice(index));
          if (!match) throw new Error('Account credentials unavailable in the private QA file.');
          return { email: match[1].trim(), password: match[2].trim() };
        },
      });
    },
  },
});
