export const BUSINESS_TIME_ZONE='Asia/Manila';
export function formatBusinessTimestamp(value,options={}) {
  if(value===null||value===undefined||value==='')return 'Not available';
  const date=new Date(value);
  return Number.isNaN(date.getTime())?'Not available':new Intl.DateTimeFormat('en-US',{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',...options,timeZone:BUSINESS_TIME_ZONE}).format(date);
}
export const formatBusinessTime = value => formatBusinessTimestamp(value,{year:undefined,month:undefined,day:undefined,hour:'numeric',minute:'2-digit',second:'2-digit'});
export function formatBusinessDate(value,options={}) {
  return formatBusinessTimestamp(`${value}T12:00:00+08:00`,{weekday:'short',year:'numeric',month:'short',day:'numeric',hour:undefined,minute:undefined,...options});
}
