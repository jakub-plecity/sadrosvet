import test from 'node:test';
import assert from 'node:assert/strict';
import {assertStagingIsolation, stagingDatabaseConnectionString} from '../lib/staging-guard.mjs';
const ref='abcdefghijklmnopqrst';
const env={SADROSVET_ENV:'staging',SADROSVET_STAGING_DB_REF:ref,STAGING_HTTP_PASSWORD:'x'.repeat(24),SADROSVET_STAGING_DB_PASSWORD:'test-only-password',SUPABASE_DATABASE_URL:'postgresql://sadrosvet_staging.'+ref+'@aws-0-eu-west-1.pooler.supabase.com:6543/postgres',COMGATE_TEST:'true'};
test('staging accepts only its own DB and never live integration credentials',()=>{
 assert.equal(assertStagingIsolation(env),true);
 assert.equal(assertStagingIsolation({CONTEXT:'production',BRANCH:'main'}),false);
 assert.throws(()=>assertStagingIsolation({CONTEXT:'branch-deploy',BRANCH:'develop'}),/isolated/);
 assert.throws(()=>assertStagingIsolation({...env,SUPABASE_DATABASE_URL:'postgresql://postgres.other:secret@aws-0-eu-west-1.pooler.supabase.com/postgres'}),/match/);
 assert.throws(()=>assertStagingIsolation({...env,SUPABASE_DATABASE_URL:env.SUPABASE_DATABASE_URL.replace('sadrosvet_staging.','postgres.')}),/match/);
 assert.throws(()=>assertStagingIsolation({...env,SADROSVET_STAGING_DB_PASSWORD:''}),/password/);
 assert.throws(()=>assertStagingIsolation({...env,SUPABASE_DATABASE_URL:env.SUPABASE_DATABASE_URL+'?user=postgres'}),/overrides/);
 assert.throws(()=>assertStagingIsolation({...env,COMGATE_TEST:'false'}),/Live/);
 assert.throws(()=>assertStagingIsolation({...env,RESEND_API_KEY:'secret'}),/Live/);
 assert.throws(()=>assertStagingIsolation({...env,STAGING_HTTP_PASSWORD:''}),/password/);
});

test('staging DB password is URL encoded exactly once',()=>{
 const raw='staging/%@#?s: ecret';
 const result=new URL(stagingDatabaseConnectionString({...env,SADROSVET_STAGING_DB_PASSWORD:raw}));
 assert.equal(decodeURIComponent(result.password),raw);
 assert.equal(result.username,'sadrosvet_staging.'+ref);
});
