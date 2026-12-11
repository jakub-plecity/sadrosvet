import {readFile} from 'node:fs/promises';
import {getDatabase} from '../lib/database-pool.mjs';
import {verifyPhotoObjects} from './migrate-photo-objects.mjs';
let pool;
let step='load configuration';
try{
 pool=getDatabase().pool;
 step='connect to database';
 await pool.query('SELECT 1');
 step='verify photo schema';
 const schema=await readFile(new URL('../db/migrations/20261029140000_photo_objects.sql',import.meta.url),'utf8');
 await pool.query(schema);
 await pool.query('REVOKE ALL ON photo_objects FROM anon, authenticated');
 step='verify Packeta schema';
 const packetaSchema=await readFile(new URL('../db/migrations/20261110130000_packeta_auto.sql',import.meta.url),'utf8');
 await pool.query(packetaSchema+'\nREVOKE ALL ON packeta_auto_jobs FROM PUBLIC, anon, authenticated;');
 step='verify Search Console schema';
 const trafficSchema=await readFile(new URL('../db/migrations/20261111110000_search_console_traffic.sql',import.meta.url),'utf8');
 await pool.query(trafficSchema+'\nREVOKE ALL ON search_console_sync, search_console_daily FROM PUBLIC, anon, authenticated;');
 step='check database size';
 const before=Number((await pool.query('SELECT pg_database_size(current_database()) AS size')).rows[0].size);
 if(before>400*1024*1024)throw Error('Database size requires review before photo import');
 step='verify stored photos';
 const photos=await verifyPhotoObjects(pool);
 step='verify catalog and backup';
 const summary=(await pool.query("SELECT (SELECT count(*)::int FROM products) AS products,(SELECT count(*)::int FROM customer_orders) AS orders,EXISTS(SELECT 1 FROM sadrosvet_backups.exports) AS backup")).rows[0];
 if(!summary.backup)throw Error('Verified private migration backup is missing');
 console.log(JSON.stringify({provider:'supabase',...summary,...photos,databaseBytes:Number((await pool.query('SELECT pg_database_size(current_database()) AS size')).rows[0].size)}));
}catch(error){
 const code=/^[A-Z0-9_]{2,40}$/.test(error?.code??'')?error.code:'VALIDATION_FAILED';
 const message=error instanceof Error?error.message:'';
 const knownErrors=[
  [/tenant or user not found|tenant not found/i,'pooler cannot find the project or database user'],
  [/password authentication failed|wrong password|invalid password/i,'database authentication failed'],
  [/maxclientsinsessionmode|too many (clients|connections)|remaining connection slots/i,'database connection limit reached'],
  [/project is paused|database is paused|project is inactive/i,'database project is paused or inactive'],
  [/circuit breaker|authentication attempts/i,'pooler temporarily blocks authentication attempts']
 ];
 const reason=knownErrors.find(([pattern])=>pattern.test(message))?.[1];
 // Driver messages may include connection details. Log only the matched diagnostic.
 console.error(`Supabase production validation failed at ${step}: ${code}${reason?` (${reason})`:''}`);
 process.exitCode=1;
}
finally{await pool?.end();}
