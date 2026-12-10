import { parseDatabaseJson } from './db-json.mjs';
import { restoreSmtpRecovery, smtpRecoverySnapshot, smtpRetryState } from './mail.mjs';

// This connection serializes SMTP jobs and admin probes without locking bookings.
const lockName = "CONCAT('smtp:',SHA2(DATABASE(),224))";
const readRecovery = 'SELECT recovery FROM smtp_delivery_state WHERE id=1';

export function smtpCoordinator(pool, query) {
  async function run(task, { failIfBusy = false } = {}) {
    const connection = await pool.getConnection();
    let locked = false;
    try {
      const [[row]] = await connection.query(`SELECT GET_LOCK(${lockName},0) AS acquired`);
      if (row.acquired === null) throw new Error('Unable to acquire the email worker lock');
      locked = Number(row.acquired) === 1;
      if (!locked) {
        if (failIfBusy) throw Object.assign(new Error('The email worker is running. Try the SMTP connection test again shortly.'), { status: 503 });
        return false;
      }
      const [[saved]] = await connection.query(readRecovery);
      const previous = saved ? parseDatabaseJson(saved.recovery) : null;
      restoreSmtpRecovery(previous);
      try {
        return await task();
      } finally {
        const current = smtpRecoverySnapshot();
        if (current !== previous) await connection.execute(
          'INSERT INTO smtp_delivery_state (id,recovery) VALUES (1,?) ON DUPLICATE KEY UPDATE recovery=?',
          [JSON.stringify(current), JSON.stringify(current)],
        );
      }
    } finally {
      if (locked) {
        try {
          await connection.query(`SELECT RELEASE_LOCK(${lockName})`);
        } catch (error) {
          connection.destroy();
          throw error;
        }
      }
      connection.release();
    }
  }
  async function status() {
    const [saved] = await query(readRecovery);
    return smtpRetryState(saved ? parseDatabaseJson(saved.recovery) : null);
  }
  return { run, status };
}
