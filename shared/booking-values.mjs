// Match the server's booking validation. Notes are deliberately not trimmed.
const trimmed=new Set(['clientName','clientOrg','clientEmail','clientPhone','purpose','executiveId','date','startTime']);
export function sameBookingValue(field,saved,submitted){
  return saved===(trimmed.has(field)&&typeof submitted==='string'?submitted.trim():submitted);
}
