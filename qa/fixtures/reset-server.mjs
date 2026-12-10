import { createServer } from 'node:http';
import { openDatabase } from '../../server/database.mjs';
import { webHandler } from '../../server/web-handler.mjs';

if (process.env.APP_ENV !== 'test' || process.env.SMTP_HOST !== '127.0.0.1' ||
    !/^appointment_qa_[a-f0-9]{32}$/.test(process.env.DB_NAME || '')) {
  throw new Error('Expected a disposable QA database and local SMTP capture');
}

// Open the test-only database, then serve requests using production origin and cookie rules.
process.env.NODE_ENV = 'development';
const database = await openDatabase({ initialize:false, notificationTimer:false });
process.env.NODE_ENV = 'production';
const server = createServer(webHandler(database));
server.listen(0,'127.0.0.1',()=>process.send(server.address().port));
