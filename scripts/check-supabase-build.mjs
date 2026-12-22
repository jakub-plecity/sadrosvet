import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {assertStagingIsolation} from '../lib/staging-guard.mjs';
if(['SUPABASE_MIGRATION_APPLY','SUPABASE_MIGRATION_STATUS','SUPABASE_MIGRATION_CHECK'].some(key=>process.env[key]==='true'))throw Error('Initial migration is complete; disable legacy migration flags');
const staging=assertStagingIsolation();
if(staging){
 const {getDatabase}=await import('../lib/database-pool.mjs');
 const pool=getDatabase().pool;
 try{
  await pool.query('SELECT 1 FROM public.products LIMIT 1');
  await pool.query('SELECT 1 FROM public.customer_orders LIMIT 1');
  console.log('Isolated staging database verified');
 }finally{await pool.end();}
}else if(process.env.CONTEXT==='production'){
 const result=spawnSync(process.execPath,[fileURLToPath(new URL('./verify-supabase-production.mjs',import.meta.url))],{stdio:'inherit'});
 if(result.error||result.status!==0)process.exit(result.status||1);
}
