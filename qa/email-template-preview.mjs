import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {renderAppointmentEmail,snapshotAppointmentEmail} from '../server/appointment-email.mjs';

// Synthetic, offline previews only: does not load .env.local or contact SMTP.
const output=new URL('../outputs/email-templates/',import.meta.url);
await mkdir(output,{recursive:true});
const appointment={id:'APT-12345678-1234-4567-8123-123456789012',clientName:'Juan Dela Cruz',purpose:'Project consultation',date:'2030-01-08',startTime:'13:30',duration:30};
const recipient={name:'Juan Dela Cruz',role:'client'};
const variants=[['pending','pending'],['confirmed','confirmed'],['rescheduled','rescheduled'],['cancelled','cancelled'],['declined','cancelled',{cancellationReason:'Declined: The executive is unavailable at the requested time.'}],['reminder','reminder'],['updated','updated'],['executive-request','pending',{}, {name:'Margaret Chen',role:'executive'}],['legacy','pending',null]];
for(const [name,action,changes={},user=recipient]of variants){
 const message=changes===null?{action,body:'Juan Dela Cruz: Project consultation. 2030-01-08 at 13:30 (Asia/Manila), 30 minutes.'}:{action,email:snapshotAppointmentEmail({...appointment,...changes},user,'Margaret Chen')};
 const email=renderAppointmentEmail(message),embedded='data:image/png;base64,'+email.attachments[0].content.toString('base64');
 await writeFile(new URL(name+'.html',output),email.html.replace('cid:meridian-mark@appointment.local',embedded));
 await writeFile(new URL(name+'.txt',output),email.subject+'\n\n'+email.text);
}
await writeFile(new URL('index.html',output),`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Meridian email previews</title><body style="font:16px Arial,sans-serif;padding:32px;background:#f3f6fc;color:#172544"><h1>Meridian email templates</h1><p>Synthetic previews — no emails sent.</p><ul>${variants.map(([name])=>`<li style="margin:14px 0"><a href="${name}.html">${name.replaceAll('-',' ')}</a> · <a href="${name}.txt">Plain text</a></li>`).join('')}</ul></body></html>`);
console.log('Created '+variants.length+' offline email previews in '+fileURLToPath(output));
