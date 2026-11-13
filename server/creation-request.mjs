import { createHash } from 'node:crypto';
export const bookingFields=['clientName','clientOrg','clientEmail','clientPhone','purpose','notes','executiveId','date','startTime','duration'];
// A stable, user-scoped creation ID makes a repeated request safe after a lost
// response. Existing callers without a request key retain the original behavior.
export function creationRequest(input,user){
  if(input.requestKey===undefined)return null;
  if(!user?.id||typeof input.requestKey!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.requestKey))throw Object.assign(new Error('Invalid booking request key'),{status:400});
  const key=createHash('sha256').update(JSON.stringify([user.id,input.requestKey])).digest('hex').slice(0,32);
  return {id:`APT-${key.slice(0,8)}-${key.slice(8,12)}-${key.slice(12,16)}-${key.slice(16,20)}-${key.slice(20)}`,hash:createHash('sha256').update(JSON.stringify(bookingFields.map(field=>input[field]??''))).digest('hex')};
}
