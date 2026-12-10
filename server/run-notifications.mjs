import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { openDatabase } from './database.mjs';
import { smtpStatus } from './mail.mjs';

let database;
try {
  try {
    loadEnvFile(fileURLToPath(new URL('../.env.production', import.meta.url)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  process.env.NODE_ENV ||= 'production';
  const smtp = smtpStatus();
  if (!smtp.configured) console.warn('SMTP email is unavailable. Appointment reminders remain in-app until SMTP is configured.');
  database = await openDatabase({ initialize: false, notificationTimer: false });
  const ran = await database.notifications.tick();
  console.log(ran ? 'Notification queue pass completed.' : 'Notification queue pass skipped because another worker or SMTP test is running.');
} catch {
  console.error('Notification queue pass failed. Verify the production environment, database access and schema before retrying.');
  process.exitCode = 1;
} finally {
  await database?.close();
}
