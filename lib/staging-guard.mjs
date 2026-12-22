// Prevent an unconfigured Netlify preview from inheriting production credentials.
export function assertStagingIsolation(env = process.env) {
 const staging = env.SADROSVET_ENV === 'staging';
 const netlifyNonMain = Boolean(env.CONTEXT && (env.CONTEXT !== 'production' || (env.BRANCH && env.BRANCH !== 'main')));
 if (netlifyNonMain && !staging) throw new Error('Non-production Netlify deploy requires isolated staging configuration');
 if (!staging) return false;
 const ref = env.SADROSVET_STAGING_DB_REF;
 if (!ref || !/^[a-z0-9]{20}$/.test(ref)) throw new Error('Staging database project ref is required');
 let url;
 try { url = new URL(env.SUPABASE_DATABASE_URL || ''); } catch { throw new Error('Staging database URL is required'); }
 const direct = url.hostname === 'db.' + ref + '.supabase.co' && url.username === 'sadrosvet_staging';
 const pooled = url.hostname.endsWith('.pooler.supabase.com') && url.username === 'sadrosvet_staging.' + ref;
 if (!direct && !pooled) throw new Error('Staging database URL must match the dedicated staging project');
 if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname !== '/postgres' || url.password || url.search || url.hash) throw new Error('Use a password-free staging URL with no connection overrides');
 if ((env.SADROSVET_STAGING_DB_PASSWORD || '').length < 8) throw new Error('Dedicated staging database password is required');
 if ((env.STAGING_HTTP_PASSWORD || '').length < 20) throw new Error('Staging access password is required');
 const forbidden = ['RESEND_API_KEY','COMGATE_MERCHANT','COMGATE_SECRET','PACKETA_API_PASSWORD','GSC_PRIVATE_KEY','GSC_SERVICE_ACCOUNT_EMAIL'];
 if (forbidden.some(key => Boolean(env[key]?.trim())) || env.COMGATE_TEST === 'false') throw new Error('Live integration credentials must not be used in staging');
 return true;
}

// Password is stored separately so the dashboard user never needs to URL-encode it.
export function stagingDatabaseConnectionString(env = process.env) {
 if (!assertStagingIsolation(env)) throw new Error('Staging connection requires staging environment');
 const url = new URL(env.SUPABASE_DATABASE_URL);
 url.password = encodeURIComponent(env.SADROSVET_STAGING_DB_PASSWORD);
 return url.toString();
}
