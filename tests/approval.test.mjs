import test from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import { openDatabase } from '../server/database.mjs';
import { scheduleDefaults } from '../shared/appointment-rules.mjs';

test('The actual approval transaction rejects elapsed starts and a start crossed during validation while retaining decline',async()=>{
  const original={pool:mysql.createPool,connection:mysql.createConnection,now:Date.now,node:process.env.NODE_ENV,app:process.env.APP_ENV};
  const start=Date.parse('2030-01-08T10:00:00+08:00');let now=start-1,crossStart=false,record,database,writes=0;
  const reset=()=>{record={id:'test',executiveId:'exec-1',date:'2030-01-08',startTime:'10:00',duration:30,status:'pending',clientName:'QA',clientOrg:'QA',clientEmail:'qa@example.test',clientPhone:'09171234567',purpose:'QA',notes:'',updatedAt:new Date(start-1000).toISOString()};writes=0;now=start-1;crossStart=false;};
  const execute=async(sql,params=[])=>{
    let result=[];
    if(sql.startsWith('SELECT version FROM migrations'))result=Array.from({length:10},(_,index)=>({version:index+1}));
    else if(sql.startsWith('SELECT data FROM appointments WHERE id'))result=[{data:JSON.stringify(record)}];
    else if(sql.startsWith('SELECT data FROM executive_schedules'))result=[{data:JSON.stringify(scheduleDefaults)}];
    else if(sql.startsWith('SELECT id FROM executives'))result=[{id:'exec-1'}];
    else if(sql.startsWith('SELECT data FROM appointments WHERE executive_id')){if(crossStart)now=start;result=[{data:JSON.stringify(record)}];}
    else if(sql.startsWith('UPDATE appointments SET')){record=JSON.parse(params[5]);writes++;result={affectedRows:1};}
    else if(sql.startsWith('INSERT INTO'))result={affectedRows:1};
    return [result,[]];
  };
  const connection={execute,query:async()=>[[],[]],beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){}};
  mysql.createConnection=async()=>({query:async()=>[[],[]],end:async()=>{}});mysql.createPool=()=>({execute,getConnection:async()=>connection,end:async()=>{}});
  Date.now=()=>now;process.env.NODE_ENV='development';process.env.APP_ENV='unit';
  try{
    reset();database=await openDatabase({initialize:false,database:'appointment_approval_unit'});
    const act=(action='approve')=>database.action(record.id,action,{updatedAt:record.updatedAt,reason:'Not available'},'QA',{user:{id:'executive',role:'executive',executiveId:'exec-1'}});
    for(const instant of [start,start+1]){reset();now=instant;await assert.rejects(act(),/Reschedule/);assert.equal(writes,0);}
    reset();crossStart=true;await assert.rejects(act(),/Reschedule/);assert.equal(writes,0);
    reset();assert.equal((await act()).appointment.status,'confirmed');assert.equal(writes,1);
    reset();now=start;assert.equal((await act('decline')).appointment.status,'cancelled');
  }finally{if(database)await database.close();mysql.createConnection=original.connection;mysql.createPool=original.pool;Date.now=original.now;for(const [key,value]of [['NODE_ENV',original.node],['APP_ENV',original.app]])value===undefined?delete process.env[key]:process.env[key]=value;}
});
