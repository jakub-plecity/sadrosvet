import test from 'node:test';
import assert from 'node:assert/strict';
import {assertStagingIsolation} from '../lib/staging-guard.mjs';
const ref='abcdefghijklmnopqrst';
const env={SADROSVET_ENV:'staging',SADROSVET_STAGING_DB_REF:ref,STAGING_HTTP_PASSWORD:'x'.repeat(24),SUPABASE_DATABASE_URL:'postgresql://postgres.'+ref+':test@aws-0-eu-west-1.pooler.supabase.com:6543/postgres',COMGATE_TEST:'true'};
test('staging accepts only its own DB and never live integration credentials',()=>{
 assert.equal(assertStagingIsolation(env),true);
 assert.equal(assertStagingIsolation({CONTEXT:'production',BRANCH:'main'}),false);
 assert.throws(()=>assertStagingIsolation({CONTEXT:'branch-deploy',BRANCH:'develop'}),/isolated/);
 assert.throws(()=>assertStagingIsolation({...env,SUPABASE_DATABASE_URL:'postgresql://postgres.other:secret@aws-0-eu-west-1.pooler.supabase.com/postgres'}),/match/);
 assert.throws(()=>assertStagingIsolation({...env,COMGATE_TEST:'false'}),/Live/);
 assert.throws(()=>assertStagingIsolation({...env,RESEND_API_KEY:'secret'}),/Live/);
 assert.throws(()=>assertStagingIsolation({...env,STAGING_HTTP_PASSWORD:''}),/password/);
});
