import mysql from 'mysql2/promise';
import { readFileSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { accountStore } from './accounts.mjs';
import { auditStore } from './audit.mjs';
import { parseDatabaseJson } from './db-json.mjs';
import { isProduction, validateProductionConfig } from './config.mjs';
import { notificationStore } from './notifications.mjs';
import { smtpCoordinator } from './smtp-coordinator.mjs';
import { schedulingStore } from './scheduling.mjs';
import { businessDate, canApproveAppointment, canCompleteAppointment, canMarkNoShow, isClosedAppointment, requiresAppointmentApproval, slotAvailability } from '../shared/appointment-rules.mjs';
import { creationRequest } from './creation-request.mjs';

export const today = () => businessDate();
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const minutes = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const normalizeBookingText = value => (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export async function openDatabase(options = {}) {
  validateProductionConfig();
  const initialize = options.initialize ?? !isProduction();
  const name = options.database || process.env.DB_NAME || 'appointment';
  if (!/^[a-zA-Z0-9_]{1,64}$/.test(name)) throw new Error('Invalid database name');
  if (process.env.APP_ENV === 'test' && !/^(appointment_test|appointment_qa_[a-f0-9]{32})$/.test(name)) throw new Error('Test environment cannot connect to the main database');
  const config = { host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '', charset: 'utf8mb4', dateStrings: true };
  if (process.env.DB_SSL_CA_FILE) config.ssl = { ca: readFileSync(process.env.DB_SSL_CA_FILE, 'utf8'), rejectUnauthorized: true };
  if (!isProduction()) {
  const admin = await mysql.createConnection(config);
  try { await admin.query('CREATE DATABASE IF NOT EXISTS '+mysql.escapeId(name)+' CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'); }
  finally { await admin.end(); }
  }
  const pool = mysql.createPool({ ...config, database: name, connectionLimit: 5 });
  const context = new AsyncLocalStorage();
  const query = async (sql, params = []) => (await (context.getStore() || pool).execute(sql, params))[0];
  const db = {
    prepare: sql => ({
      run: (...params) => query(sql, params),
      all: (...params) => query(sql, params),
      get: async (...params) => (await query(sql, params))[0],
    }),
    close: () => pool.end(),
  };
  try {
    const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
    if (initialize) for (const sql of schema.split(';').map(part => part.trim()).filter(Boolean)) await pool.query(sql);
    const insert = async a => await db.prepare('INSERT INTO appointments VALUES (?, ?, ?, ?, ?, ?, ?)').run(a.id, a.executiveId, a.date, minutes(a.startTime), a.duration, a.status, JSON.stringify(a));
    const log = async (a, action, actor, note) => {
      const entry = { id: `ACT-${randomUUID()}`, aptId: a.id, action, user: actor, timestamp: new Date().toISOString(), clientName: a.clientName, ...(note ? { note } : {}) };
      await db.prepare('INSERT INTO activity (id, appointment_id, data) VALUES (?, ?, ?)').run(entry.id, a.id, JSON.stringify(entry));
    };
    const transaction = async fn => {
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        // Serialize writes so concurrent bookings cannot pass the same conflict check.
        await connection.query('SELECT id FROM write_lock WHERE id = 1 FOR UPDATE');
        const result = await context.run(connection, fn);
        await connection.commit();
        return result;
      } catch (error) { await connection.rollback(); throw error; }
      finally { connection.release(); }
    };
    if (initialize) await transaction(async () => {
      if (await db.prepare('SELECT version FROM migrations WHERE version = 1').get()) return;
      const seed = options.seed || JSON.parse(readFileSync(new URL('./seed.json', import.meta.url), 'utf8'));
      for (const e of seed.EXECUTIVES) await db.prepare('INSERT INTO executives VALUES (?, ?, ?, ?)').run(e.id, e.name, e.title, e.initials);
      if (!isProduction()) {
      for (const a of seed.INITIAL_APPOINTMENTS) await insert(a);
      for (const e of seed.INITIAL_ACTIVITY) await db.prepare('INSERT INTO activity (id, appointment_id, data) VALUES (?, ?, ?)').run(e.id, e.aptId, JSON.stringify(e));
      }
      await query('INSERT INTO migrations VALUES (1)');
    });
    const audit = auditStore(query);
    const accounts = accountStore(query, transaction, audit);
    const notifications = notificationStore(query, transaction, audit, smtpCoordinator(pool, query));
    const scheduling = schedulingStore(query, transaction, audit);
    if (initialize) await accounts.seed(isProduction() ? [] : JSON.parse(readFileSync(new URL('./seed.json', import.meta.url), 'utf8')).INITIAL_USERS);
    if (initialize) await transaction(async () => {
      if ((await query('SELECT version FROM migrations WHERE version = 3')).length) return;
      const users = await accounts.users();
      for (const row of await query('SELECT data FROM activity ORDER BY sequence')) {
        const entry = parseDatabaseJson(row.data);
        await audit.record({ user: users.find(user => user.name === entry.user), actorName: entry.user, action: 'appointment.' + entry.action, entityType: 'appointment', entityId: entry.aptId, timestamp: entry.timestamp, details: { source: 'existing_appointment_history' } });
      }
      await audit.record({ action: 'system.audit_enabled', actorName: 'System', details: { importedAppointmentHistory: true } });
      await query('INSERT INTO migrations VALUES (3)');
    });
    if (initialize) await query('INSERT IGNORE INTO migrations VALUES (4)');
    if (initialize) await query('INSERT IGNORE INTO migrations VALUES (5)');
    if (initialize) await query('INSERT IGNORE INTO migrations VALUES (6)');
    if (initialize && !(await query('SELECT version FROM migrations WHERE version=7')).length) {
      const role = await query("SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='users' AND COLUMN_NAME='role'", [name]);
      if (!role[0]?.COLUMN_TYPE.includes("'client'")) await query("ALTER TABLE users MODIFY COLUMN role ENUM('assistant','executive','admin','client') NOT NULL");
      await query('INSERT IGNORE INTO migrations VALUES (7)');
    }
    if (initialize && !(await query('SELECT version FROM migrations WHERE version=8')).length) {
      const columns=await query("SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='notification_outbox' AND COLUMN_NAME='retry_count'",[name]);
      if(!columns.length)await query('ALTER TABLE notification_outbox ADD COLUMN retry_count INT UNSIGNED NOT NULL DEFAULT 0');
      await query("ALTER TABLE notification_outbox MODIFY COLUMN status ENUM('pending','sending','sent','failed','skipped','uncertain') NOT NULL DEFAULT 'pending'");
      await query('INSERT IGNORE INTO migrations VALUES (8)');
    }
    if (initialize && !(await query('SELECT version FROM migrations WHERE version=9')).length) {
      const columns=await query("SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME='appointments' AND COLUMN_NAME='status'",[name]);
      if(!columns[0]?.COLUMN_TYPE.includes("'no-show'"))await query("ALTER TABLE appointments MODIFY COLUMN status ENUM('pending','confirmed','rescheduled','completed','cancelled','no-show') NOT NULL");
      await query('INSERT IGNORE INTO migrations VALUES (9)');
    }
    if (initialize) await query('INSERT IGNORE INTO migrations VALUES (10)');
    if (!initialize && (await query('SELECT version FROM migrations WHERE version IN (1,2,3,4,5,6,7,8,9,10)')).length !== 10) throw new Error('Run db:deploy before starting production');
    const notificationTimer = options.notificationTimer !== false && process.env.NOTIFICATION_MODE !== 'cron'
      ? setInterval(() => void notifications.tick().catch(() => console.error('Notification worker failed; will retry')), Math.max(1000, Number(process.env.NOTIFICATION_INTERVAL_MS) || 10000))
      : null;
    notificationTimer?.unref();
    const get = async id => {
      const row = await db.prepare('SELECT data FROM appointments WHERE id = ?').get(id);
      if (!row) fail('Appointment not found', 404);
      return parseDatabaseJson(row.data);
    };
    const getForUser = async (id, user) => {
      if (user?.role === 'client' && !(await query('SELECT user_id FROM client_appointments WHERE appointment_id=? AND user_id=?', [id,user.id])).length) fail('Appointment not found',404);
      const appointment = await get(id);
      if (user?.role === 'executive' && (!user.executiveId || appointment.executiveId !== user.executiveId)) fail('Appointment not found',404);
      return appointment;
    };
    const state = async user => {
      if (user?.role === 'executive') {
        const executiveId = user.executiveId || null;
        return {
          executives: await query('SELECT id,name,title,initials FROM executives WHERE id=?', [executiveId]),
          appointments: (await query('SELECT data FROM appointments WHERE executive_id=? ORDER BY date,start_min,id', [executiveId])).map(row => parseDatabaseJson(row.data)),
          activityLog: (await query('SELECT h.data FROM activity h JOIN appointments a ON a.id=h.appointment_id WHERE a.executive_id=? ORDER BY h.sequence', [executiveId])).map(row => parseDatabaseJson(row.data)),
        };
      }
      if (user?.role === 'client') {
        const owned = await query('SELECT a.data FROM appointments a JOIN client_appointments c ON c.appointment_id=a.id WHERE c.user_id=? ORDER BY a.date,a.start_min,a.id', [user.id]);
        const activity = await query('SELECT a.data FROM activity a JOIN client_appointments c ON c.appointment_id=a.appointment_id WHERE c.user_id=? ORDER BY a.sequence', [user.id]);
        const busy = await query("SELECT a.executive_id,a.date,a.start_min,a.duration FROM appointments a LEFT JOIN client_appointments c ON c.appointment_id=a.id WHERE (c.user_id IS NULL OR c.user_id<>?) AND a.date>=? AND a.status NOT IN ('cancelled','completed','no-show') ORDER BY a.date,a.start_min", [user.id,today()]);
        return {
          executives: await query('SELECT id,name,title,initials FROM executives ORDER BY id'),
          appointments: owned.map(row => parseDatabaseJson(row.data)), activityLog: activity.map(row => parseDatabaseJson(row.data)),
          busySlots: busy.map(row => ({ executiveId:row.executive_id,date:row.date,startTime:`${Math.floor(row.start_min/60)}`.padStart(2,'0')+':'+`${row.start_min%60}`.padStart(2,'0'),duration:row.duration,status:'confirmed' })),
        };
      }
      return {
      executives: await query('SELECT id,name,title,initials FROM executives ORDER BY id'),
      appointments: (await db.prepare('SELECT data FROM appointments ORDER BY date, start_min, id').all()).map(r => parseDatabaseJson(r.data)),
      activityLog: (await db.prepare('SELECT data FROM activity ORDER BY sequence').all()).map(r => parseDatabaseJson(r.data)),
      };
    };
    const validate = async (a, old = null, user = null) => {
      for (const field of ['clientName','clientOrg','clientEmail','clientPhone','purpose','executiveId','date','startTime']) {
        if (typeof a[field] !== 'string' || !a[field].trim() || a[field].length > 500) fail(`Invalid ${field}`);
        a[field] = a[field].trim();
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.clientEmail)) fail('Invalid email address');
      if (!/^[+\d\s().-]+$/.test(a.clientPhone) || a.clientPhone.replace(/\D/g, '').length < 7) fail('Invalid phone number');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date) || !Number.isFinite(Date.parse(a.date)) || new Date(a.date).toISOString().slice(0,10) !== a.date || a.date < today()) fail('Choose a valid date today or later');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(a.startTime) || ![15,30,45,60,90,120].includes(a.duration)) fail('Invalid time or duration');
      if (minutes(a.startTime) < 480 || minutes(a.startTime) + a.duration > 1080) fail('Appointments must fit within 8:00 AM–6:00 PM (Asia/Manila)');
      if ((!old || old.date !== a.date || old.startTime !== a.startTime) && Date.parse(`${a.date}T${a.startTime}:00+08:00`) <= Date.now()) fail('Choose a start time in the future (Asia/Manila)');
      if (typeof a.notes !== 'string' || a.notes.length > 10000) fail('Invalid notes');
      if (!(await db.prepare('SELECT id FROM executives WHERE id = ?').get(a.executiveId))) fail('Invalid executive');
      const policy = await scheduling.get(a.executiveId);
      const rows = await db.prepare("SELECT data FROM appointments WHERE executive_id = ? AND date = ? AND status NOT IN ('cancelled','completed','no-show')").all(a.executiveId, a.date);
      const existing = rows.map(row => parseDatabaseJson(row.data));
      if (!old) {
        const purpose = normalizeBookingText(a.purpose);
        const email = normalizeBookingText(a.clientEmail);
        const duplicate = existing.some(record => record.startTime === a.startTime && normalizeBookingText(record.purpose) === purpose &&
          (user?.role === 'client' ? record.clientUserId === user.id : normalizeBookingText(record.clientEmail) === email));
        if (duplicate) fail('An appointment with the same purpose is already booked for this executive at this time. Open the existing appointment or choose another time.', 409);
      }
      const availability = slotAvailability(a, policy, existing, {
        allowPast: !!old && old.date === a.date && old.startTime === a.startTime,
      });
      if (!availability.available) fail(user?.role === 'client' && availability.conflictId ? 'This time is unavailable. Choose another time.' : availability.reason, availability.status);
    };
    const requireFutureClientAction = (appointment, user) => {
      if (user?.role === 'client' && Date.parse(`${appointment.date}T${appointment.startTime}:00+08:00`) <= Date.now()) fail('Contact the office to change an appointment that has already started.',409);
    };
    const write = async a => await db.prepare('UPDATE appointments SET executive_id=?, date=?, start_min=?, duration=?, status=?, data=? WHERE id=?').run(a.executiveId,a.date,minutes(a.startTime),a.duration,a.status,JSON.stringify(a),a.id);
    return {
      state, get, accounts, audit, notifications, scheduling, close: () => {clearInterval(notificationTimer);notifications.close();return db.close();},
      async availability(input,user) {
        const old=input.id?await getForUser(input.id,user):null;
        if(user?.role==='executive' && (!user.executiveId || input.executiveId!==user.executiveId)) fail('You can only check your own executive schedule',403);
        await validate({...input,id:input.id||'new-appointment',notes:input.notes||''},old,user);
        return {available:true,requireApproval:requiresAppointmentApproval(old || {clientUserId:user?.role==='client'?user.id:undefined},await scheduling.get(input.executiveId))};
      },
      async save(input, id, actor = 'Sarah Mitchell', meta = {}) {
        return transaction(async () => {
          const request=!id?creationRequest(input,meta.user):null;
          if(request){
            const existing=await query('SELECT data FROM appointments WHERE id=?',[request.id]);
            if(existing.length){
              const appointment=await getForUser(request.id,meta.user);
              if(appointment.creationRequestHash!==request.hash)fail('This booking request was already used for different details. Refresh and review the saved appointment.',409);
              return {appointment,...await state(meta.user)};
            }
          }
          const old = id ? await getForUser(id,meta.user) : null;
          if (old) requireFutureClientAction(old,meta.user);
          if (old && isClosedAppointment(old)) fail('Closed appointments cannot be edited', 409);
          if (old && input.updatedAt !== old.updatedAt) fail('This appointment changed. Refresh and try again.', 409);
          const now = new Date(Math.max(Date.now(), old ? Date.parse(old.updatedAt) + 1 : 0)).toISOString();
          const a = { ...old, ...Object.fromEntries(['clientName','clientOrg','clientEmail','clientPhone','purpose','notes','executiveId','date','startTime','duration'].map(k => [k,input[k]])),
            id: id || request?.id || `APT-${randomUUID()}`, status: old?.status || 'confirmed', createdAt: old?.createdAt || now, createdBy: old?.createdBy || actor, updatedAt: now, updatedBy: actor,
            ...(request?{creationRequestHash:request.hash,creationRequestKey:input.requestKey}:{}) };
          if (meta.user?.role === 'client') {
            a.clientUserId = meta.user.id; a.clientName = meta.user.name; a.clientEmail = meta.user.email;
          }
          await validate(a,old,meta.user);
          const policy=await scheduling.get(a.executiveId);
          const scheduleChange = Boolean(old && (old.executiveId!==a.executiveId || old.date!==a.date || old.startTime!==a.startTime || old.duration!==a.duration));
          if ((!old || scheduleChange) && requiresAppointmentApproval(a,policy)) a.status='pending';
          if (old) await write(a); else await insert(a);
          if (!old && meta.user?.role === 'client') await query('INSERT INTO client_appointments (appointment_id,user_id) VALUES (?,?)', [a.id,meta.user.id]);
          await log(a, old ? 'updated' : 'created', actor);
          if (!old && a.status==='confirmed') await log(a, 'confirmed', actor);
          await notifications.event(a,a.status==='pending'?'pending':old?'updated':'confirmed',null,{scheduleChange});
          await audit.record({ ...meta, actorName: actor, action: old ? 'appointment.updated' : 'appointment.created', entityType: 'appointment', entityId: a.id, details: { before: old ? { date: old.date, startTime: old.startTime, duration: old.duration, executiveId: old.executiveId, status: old.status } : null, after: { date: a.date, startTime: a.startTime, duration: a.duration, executiveId: a.executiveId, status: a.status } } });
          return { appointment: a, ...await state(meta.user) };
        });
      },
      async action(id, action, input, actor = 'Sarah Mitchell', meta = {}) {
        return transaction(async () => {
          const old = await getForUser(id,meta.user);
          if (meta.user?.role === 'client' && !['cancel','reschedule'].includes(action)) fail('You cannot perform this appointment action',403);
          requireFutureClientAction(old,meta.user);
          if (isClosedAppointment(old)) fail('Appointment is already closed', 409);
          if (input.updatedAt !== old.updatedAt) fail('This appointment changed. Refresh and try again.', 409);
          const a = { ...old, updatedAt: new Date(Math.max(Date.now(), Date.parse(old.updatedAt) + 1)).toISOString(), updatedBy: actor };
          if (action === 'cancel') {
            if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 2000) fail('Provide a cancellation reason (up to 2000 characters)');
            a.status = 'cancelled'; a.cancellationReason = input.reason.trim();
          } else if (action === 'approve' || action === 'decline') {
            if(meta.user?.role!=='admin' && (meta.user?.role!=='executive'||meta.user.executiveId!==a.executiveId))fail('Only the assigned executive or administrator can decide this request',403);
            if(a.status!=='pending')fail('Only pending requests can be approved or declined',409);
            if(action==='decline'){
              if(typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>2000)fail('Provide a decline reason (up to 2000 characters)');
              a.status='cancelled';a.cancellationReason='Declined: '+input.reason.trim();
            }else{
              const checkStart=()=>{if(!canApproveAppointment(a))fail('This appointment has already started. Reschedule it to a future time or decline the request.',409);};
              checkStart();await validate(a,old);checkStart();a.status='confirmed';
            }
          } else if (action === 'complete') {
            if(a.status==='pending')fail('Approve the appointment before completing it. If its start time has passed, reschedule or decline/cancel the request.',409);
            if (!canCompleteAppointment(a)) fail('Appointments can only be completed after their scheduled end time', 409);
            a.status = 'completed';
          } else if (action === 'no-show') {
            if(meta.user?.role!=='assistant')fail('Only assistants can record a no-show',403);
            if(!canMarkNoShow(a))fail('Only confirmed or rescheduled appointments can be marked No-show after their scheduled end time',409);
            if(typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>2000)fail('Provide a no-show reason (up to 2000 characters)');
            a.status='no-show';a.noShowReason=input.reason.trim();
          } else if (action === 'reschedule') {
            if(input.reason!==undefined&&(typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>2000))fail('Provide a rescheduling reason (up to 2000 characters)');
            a.rescheduleReason=input.reason?.trim()||'';
            a.previousDate = old.date; a.previousStartTime = old.startTime;
            a.date = input.date; a.startTime = input.startTime; a.duration = input.duration; a.status = 'rescheduled';
            await validate(a,null,meta.user);
            if(requiresAppointmentApproval(a,await scheduling.get(a.executiveId)))a.status='pending';
          } else fail('Unknown action', 404);
          const outcomeReason=action==='no-show'?a.noShowReason:action==='reschedule'?a.rescheduleReason:a.cancellationReason;
          await write(a); await log(a, a.status, actor, action==='reschedule'?`Moved from ${old.date} ${old.startTime} to ${a.date} ${a.startTime}${outcomeReason?'. Reason: '+outcomeReason:''}`:outcomeReason);
          await notifications.event(a,a.status,null,{scheduleChange:action==='reschedule'});
          await audit.record({ ...meta, actorName: actor, action: 'appointment.' + a.status, entityType: 'appointment', entityId: a.id, details: { before: { date: old.date, startTime: old.startTime, duration: old.duration, status: old.status }, after: { date: a.date, startTime: a.startTime, duration: a.duration, status: a.status }, ...(outcomeReason?{reason:outcomeReason}:{}) } });
          return { appointment: a, ...await state(meta.user) };
        });
      },
    };
  } catch (error) { await pool.end(); throw error; }
}
