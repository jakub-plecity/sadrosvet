import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {PGlite} from '@electric-sql/pglite';
import {randomUUID} from 'node:crypto';
import {planPacketaParcels, productWeightGrams} from '../lib/packeta-parcels.mjs';

const postgres = new PGlite();
const files = new Map();
const state = globalThis.__netlifyTest = {cookie: '', files, sent: []};
state.pool = {
  async query(sql, values = []) {
    const r = await postgres.query(sql, values);
    return {rows: r.rows, rowCount: r.affectedRows ?? r.rows.length};
  },
  async connect() {return {...this, release() {}};}
};
for (const migration of (await readdir('db/migrations')).sort()) {
  await postgres.exec(await readFile('db/migrations/' + migration, 'utf8'));
}
process.env.LOCAL_ADMIN_USERNAME = 'test-admin';
process.env.LOCAL_ADMIN_PASSWORD = randomUUID();
process.env.ADMIN_SESSION_SECRET = randomUUID() + randomUUID();
process.env.ORDER_EMAIL_FROM = 'SádroSvět <objednavky@sadrosvet.cz>';
process.env.RESEND_API_KEY = 'test-only';
process.env.SITE_ORIGIN = 'https://shop.example.test';
const output = await build({
  stdin: {contents: `
    export * as catalog from './lib/server';
    export * as checkoutPrices from './lib/checkout';
    export * as login from './app/api/admin/login/route';
    export * as logout from './app/api/admin/logout/route';
    export * as products from './app/api/products/route';
    export * as product from './app/api/products/[id]/route';
    export * as photos from './app/api/photos/route';
    export * as upload from './app/api/upload/route';
    export * as images from './app/api/images/[key]/route';
    export * as orders from './app/api/orders/route';
    export {createRealOrder} from './lib/order-transactions';
    export * as comgateNotify from './app/api/comgate/notify/route';
    export * as packetaReview from './app/api/admin/real-orders/[id]/packeta-review/route';
    export {default as runPacketaWorker} from './netlify/functions/packeta-worker.mjs';
    export * as realCheckout from './app/api/checkout/route';
    export * as resume from './app/api/checkout/resume/route';
    export {orderIdForToken} from './lib/checkout-attempt';
    export * as realAdminList from './app/api/admin/real-orders/route';
    export * as realAdminStatus from './app/api/admin/real-orders/[id]/route';
    export * as packetaShipment from './app/api/admin/real-orders/[id]/shipment/route';
    export * as packetaReadiness from './app/api/admin/packeta-readiness/route';
    export * as launchAudit from './app/api/admin/comgate-launch-audit/route';
    export * as contact from './app/api/contact/route';
    export * as email from './app/api/admin/email/route';
    export * as session from './lib/admin-session';
    export {Database} from './lib/database';
  `, resolveDir: process.cwd()},
  bundle: true, write: false, platform: 'node', format: 'esm',
  plugins: [{name: 'netlify-platform-fixture', setup(b) {
    b.onResolve({filter:/database-pool\.mjs$/},()=>({path:'database-pool',namespace:'fixture'}));
    b.onResolve({filter: /^(server-only|next\/headers|next\/cache|pg|@netlify\/blobs)$/}, a => ({path: a.path, namespace: 'fixture'}));
    b.onLoad({filter: /.*/, namespace: 'fixture'}, a => ({loader: 'js', contents:
      a.path === 'database-pool' ? `export const getDatabase=()=>({pool:globalThis.__netlifyTest.pool});` :
      a.path === 'pg' ? `export default {Pool:class {}};` :
      a.path === 'server-only' ? '' :
      a.path === 'next/cache' ? `export function unstable_cache(fn){return fn;} export function revalidateTag(){}` :
      a.path === 'next/headers' ? `export async function cookies(){return {get:()=>globalThis.__netlifyTest.cookie?{value:globalThis.__netlifyTest.cookie}:undefined};}` :
      `export function getStore(){const files=globalThis.__netlifyTest.files;return {
        async set(key,data,options){files.set(key,{data,metadata:options.metadata});},
        async getWithMetadata(key){return files.get(key)||null;},async delete(key){files.delete(key);}
      };}`
    }));
  }}]
});
const app = await import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].text).toString('base64'));
const origin = 'https://shop.example.test';
function request(path, body, extra = {}) {
  return new Request(origin + path, {method: 'POST', headers: {origin, 'content-type': 'application/json', 'x-nf-client-connection-ip': '192.0.2.1', ...extra}, body: JSON.stringify(body)});
}
async function signedIn() {state.cookie = (await app.session.createSession()).split(';')[0].split('=').slice(1).join('=');}
after(async () => {await postgres.close();});

test('Postgres migrations preserve the current 21 products, gallery order, categories and photo records', async () => {
  const products = await app.catalog.readProducts();
  assert.equal(products.length, 21);
  assert.equal(products.find(p => p.name === 'Vánoční ozdoby').images.length, 3);
  assert.ok((await app.catalog.readCategories()).includes('test kategorie'));
  await signedIn();
  const response = await app.photos.GET();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).photos.length, 3);
});

test('transactions roll back all preceding writes after a constraint violation', async () => {
  const db = new app.Database(state.pool);
  await assert.rejects(() => db.batch([
    db.prepare('INSERT INTO settings (key,value) VALUES ($1,$2)').bind('rollback-test','first'),
    db.prepare('INSERT INTO settings (key,value) VALUES ($1,$2)').bind('rollback-test','duplicate')
  ]));
  assert.equal(await db.prepare('SELECT * FROM settings WHERE key=$1').bind('rollback-test').first(), null);
});

test('admin requires a signed session; spoofed old hosting identity headers grant no access', async () => {
  state.cookie = '';
  assert.equal(await app.catalog.isAdmin(), false);
  const response = await app.products.GET(new Request(origin + '/api/products?all=1', {headers: {'oai-authenticated-user-email':'owner@example.test','oai-authenticated-user-id':'owner'}}));
  assert.equal(response.status, 403);
  await signedIn(); assert.equal(await app.catalog.isAdmin(), true);
  state.cookie += 'tampered'; assert.equal(await app.catalog.isAdmin(), false);
});

test('login accepts the public hostname forwarded by Netlify, but blocks cross-origin submissions', async () => {
 const credentials = {username: process.env.LOCAL_ADMIN_USERNAME,password: process.env.LOCAL_ADMIN_PASSWORD};
 const forwarded = new Request(origin + '/api/admin/login', {method:'POST',headers:{origin:'https://sadrosvet.cz','x-forwarded-host':'sadrosvet.cz','content-type':'application/json'},body:JSON.stringify(credentials)});
 assert.equal((await app.login.POST(forwarded)).status,200);
 const forged = new Request(origin + '/api/admin/login', {method:'POST',headers:{origin:'https://evil.example.test','x-forwarded-host':'sadrosvet.cz','content-type':'application/json'},body:JSON.stringify(credentials)});
 assert.equal((await app.login.POST(forged)).status,403);
});

test('login enforces origin, password, HttpOnly secure cookies, logout and persistent rate limits on Netlify client IP', async () => {
  const credentials = {username: process.env.LOCAL_ADMIN_USERNAME, password: process.env.LOCAL_ADMIN_PASSWORD};
  assert.equal((await app.login.POST(request('/api/admin/login', credentials, {origin:'https://evil.example.test'}))).status, 403);
  assert.equal((await app.login.POST(request('/api/admin/login', {...credentials,password:'wrong'}))).status, 401);
  const response = await app.login.POST(request('/api/admin/login', credentials));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await app.logout.POST(request('/api/admin/logout', {}))).status, 200);
  for(let i=0; i<10; i++) assert.equal((await app.login.POST(request('/api/admin/login', {...credentials,password:'wrong'}))).status,401);
  assert.equal((await app.login.POST(request('/api/admin/login', credentials))).status,429);
});

test('product editing retains PostgreSQL optimistic concurrency and rejects cross-origin writes', async () => {
  await signedIn();
  const p = {name:'Test výrobku',description:'Popis',category:'Vázy',priceMinor:10000,stock:3,image:'/collection.png',images:['/collection.png'],status:'draft',sample:0};
  assert.equal((await app.products.POST(request('/api/products',p,{origin:'https://evil.example.test'}))).status,403);
  const response = await app.products.POST(request('/api/products',p)); assert.equal(response.status,201);
  const {id} = await response.json();
  const params = {params:Promise.resolve({id})};
  assert.equal((await app.product.PUT(request('/api/products/'+id,{...p,revision:1}),params)).status,200);
  assert.equal((await app.product.PUT(request('/api/products/'+id,{...p,revision:1}),params)).status,409);
  assert.equal((await app.product.DELETE(request('/api/products/'+id,{revision:2,permanent:true}),params)).status,200);
});

test('multipart photo upload persists bytes and metadata; migrated photo URLs resolve without the old host', async () => {
  await signedIn();
  const form = new FormData();
  form.append('file',new File([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ioAAAAASUVORK5CYII=','base64')],'test.png',{type:'image/png'}));
  const response = await app.upload.POST(new Request(origin+'/api/upload',{method:'POST',headers:{origin},body:form}));
  assert.equal(response.status,200); const {image} = await response.json();
  const key=image.split('/').pop(); assert.equal((await postgres.query('SELECT content_type FROM photo_objects WHERE key=$1',[key])).rows[0].content_type,'image/png');
  const served=await app.images.GET(new Request(origin+image),{params:Promise.resolve({key})});
  assert.equal(served.status,200);assert.equal(served.headers.get('content-type'),'image/png');
  const imported=await app.images.GET(new Request(origin+'/api/images/3039ba8c-f8b3-4fe2-89ec-ff89cb5e91cf'),{params:Promise.resolve({key:'3039ba8c-f8b3-4fe2-89ec-ff89cb5e91cf'})});
  assert.equal(imported.status,302);assert.equal(new URL(imported.headers.get('location')).origin,origin);
});

test('checkout remains explicitly demo-only, price checked, idempotent and rejects DPD and real customer fields', async () => {
  const p={id:randomUUID(),items:[{id:'sample-vase',quantity:1}],delivery:{service:'personal-pickup',payment:'cash',point:null},expectedTotalMinor:29000};
  assert.equal((await app.orders.POST(request('/api/orders',p))).status,201);
  const retry=await app.orders.POST(request('/api/orders',p));assert.equal(retry.status,200);assert.equal((await retry.json()).demo,true);
  assert.equal((await app.orders.POST(request('/api/orders',{...p,delivery:{service:'dpd-address',payment:'cod',point:null}}))).status,400);
  assert.equal((await app.orders.POST(request('/api/orders',{...p,customer:{email:'person@example.test'}}))).status,400);
  assert.equal((await app.orders.POST(request('/api/orders',{...p,id:randomUUID(),expectedTotalMinor:1}))).status,409);
});

test('contact form and admin email use Resend server settings and fixed recipient; no mail is sent in tests', async () => {
  const savedFetch=globalThis.fetch;
  globalThis.fetch=async (url,options) => {assert.equal(url,'https://api.resend.com/emails');state.sent.push(JSON.parse(options.body));return Response.json({id:'mock-resend-id'});};
  try {
    const r=await app.contact.POST(request('/api/contact',{id:randomUUID(),name:'Test návštěvníka',email:'visitor@example.test',_subject:'Dotaz k výrobku',message:'Prosím o informace k váze.',website:''}));
    assert.equal(r.status,200);
    assert.deepEqual(state.sent[0].to,['sadrosvet@seznam.cz']);
    assert.equal(state.sent[0].from,'SádroSvět <objednavky@sadrosvet.cz>');
    assert.equal(state.sent[0].reply_to,'visitor@example.test');
    await signedIn();
    assert.equal((await app.email.POST(request('/api/admin/email',{}))).status,200);
    assert.equal((await app.email.POST(request('/api/admin/email',{}))).status,429);
  } finally {globalThis.fetch=savedFetch;}
});

test('real checkout remains disabled by default and never stores customer details', async () => {
 const id=randomUUID();
 const payload={id,contact:{name:'Test Zákazník',email:'customer@example.com',phone:'777123456'},shippingAddress:null,billingAddress:{street:'Testová',house:'1',city:'Chrudim',zip:'53701'},company:null,note:'',items:[{id:'sample-vase',quantity:1}],delivery:{service:'personal-pickup',payment:'cash',point:null},expectedTotalMinor:29000};
 delete process.env.ENABLE_REAL_CHECKOUT;
 const response=await app.realCheckout.POST(request('/api/checkout',payload));
 assert.equal(response.status,503);
 const rows=await postgres.query('SELECT * FROM customer_orders WHERE id=$1',[id]);
 assert.equal(rows.rows.length,0);
});

test('real order stores items, decrements stock once and cancellation returns stock', async () => {
 const product=randomUUID(),id=randomUUID();
 await postgres.query("INSERT INTO products(id,name,description,category,price_minor,stock,image,images,status,sample,revision,updated_at) VALUES ($1,'Testovací produkt','Test','Dekorace',15000,1,'/collection.png','[]','active',0,1,$2)",[product,new Date().toISOString()]);
 const payload={id,contact:{name:'Test Zákazník',email:'customer@example.com',phone:'777123456'},shippingAddress:null,billingAddress:{street:'Testová',house:'1',city:'Chrudim',zip:'53701'},company:null,note:'',items:[{id:product,quantity:1}],delivery:{service:'personal-pickup',payment:'cash',point:null},expectedTotalMinor:15000};
 process.env.ENABLE_REAL_CHECKOUT='true';
 try{
  const response=await app.realCheckout.POST(request('/api/checkout',payload));
  assert.equal(response.status,201,await response.text());
  assert.equal((await postgres.query('SELECT stock FROM products WHERE id=$1',[product])).rows[0].stock,0);
  const retry=await app.realCheckout.POST(request('/api/checkout',payload));
  assert.equal(retry.status,200);
  assert.equal((await postgres.query('SELECT stock FROM products WHERE id=$1',[product])).rows[0].stock,0);
  const modified=await app.realCheckout.POST(request('/api/checkout',{...payload,note:'changed'}));
  assert.equal(modified.status,409);
  const other=await app.realCheckout.POST(request('/api/checkout',{...payload,id:randomUUID()}));
  assert.equal(other.status,409);
  await signedIn();
  const cancelled=await app.realAdminStatus.PATCH(request('/api/admin/real-orders/'+id,{status:'cancelled'}),{params:Promise.resolve({id})});
  assert.equal(cancelled.status,200,await cancelled.text());
  assert.equal((await postgres.query('SELECT stock FROM products WHERE id=$1',[product])).rows[0].stock,1);
  const again=await app.realAdminStatus.PATCH(request('/api/admin/real-orders/'+id,{status:'cancelled'}),{params:Promise.resolve({id})});
  assert.equal(again.status,200);
  assert.equal((await postgres.query('SELECT stock FROM products WHERE id=$1',[product])).rows[0].stock,1);
  assert.equal((await postgres.query('SELECT count(*)::int AS n FROM order_email_outbox WHERE order_id=$1',[id])).rows[0].n,3);
 }finally{delete process.env.ENABLE_REAL_CHECKOUT;}
});

test('approved Packeta retail prices are consistently calculated server-side', () => {
 const d={payment:'cod',point:{id:'123',name:'Výdejna',address:'Chrudim',zip:'53701'}};
 const point=app.checkoutPrices.quote(25000,{...d,service:'packeta-point'});
 assert.equal(point.shippingMinor,8900);
 assert.equal(point.codMinor,2900);
 assert.equal(point.totalMinor,36800);
 assert.equal(point.rateKind,'published-tariff');
 const address=app.checkoutPrices.quote(25000,{service:'packeta-address',payment:'cod',point:null});
 assert.equal(address.shippingMinor,12900);
 assert.equal(address.codMinor,2900);
 assert.equal(address.totalMinor,40800);
 for(const id of ['packeta-point','packeta-address'])assert.equal(app.checkoutPrices.shippingServices.find(s=>s.id===id).available,true);
});

test('Packeta cannot be marked as handed to carrier without a prepared shipment', async () => {
 const id=randomUUID();
 await postgres.query(`INSERT INTO customer_orders
  (id,payment_method,service,customer_name,customer_email,customer_phone,
  subtotal_minor,shipping_minor,cod_minor,total_minor,status)
  VALUES ($1,'cod','packeta-address','Test','test@example.com','777123456',10000,12900,2900,25800,'processing')`,[id]);
 await signedIn();
 const shipped=()=>app.realAdminStatus.PATCH(request('/api/admin/real-orders/'+id,{status:'shipped'}),{params:Promise.resolve({id})});
 assert.equal((await shipped()).status,409);
 const prepared=await app.packetaShipment.PUT(request('/api/admin/real-orders/'+id+'/shipment',{trackingCode:'Z123456789',weightGrams:625,note:''}),{params:Promise.resolve({id})});
 assert.equal(prepared.status,200,await prepared.text());
 assert.equal((await postgres.query('SELECT handed_over_at FROM order_shipments WHERE order_id=$1',[id])).rows[0].handed_over_at,null);
 assert.equal((await shipped()).status,200);
 assert.ok((await postgres.query('SELECT handed_over_at FROM order_shipments WHERE order_id=$1',[id])).rows[0].handed_over_at);
 assert.equal((await app.packetaShipment.PUT(request('/api/admin/real-orders/'+id+'/shipment',{trackingCode:'Z987654321',weightGrams:500,note:''}),{params:Promise.resolve({id})})).status,409);
});

test('Packeta readiness reveals only booleans to signed admin and never creates packets', async () => {
 const previous=state.cookie;
 state.cookie='';
 const denied=await app.packetaReadiness.GET(request('/api/admin/packeta-readiness',{}));
 assert.notEqual(denied.status,200);
 await signedIn();
 const response=await app.packetaReadiness.GET(request('/api/admin/packeta-readiness',{}));
 assert.equal(response.status,200);
 const output=await response.json();
 assert.equal(output.pickupApiReadyForLiveTest,false);
 assert.equal(output.homeDeliveryAutomaticLabelsReady,false);
 assert.equal(output.liveApiAuthenticationTested,false);
 assert.equal(JSON.stringify(output).includes('test-only'),false);
 state.cookie=previous;
});

test('public storefront never offers a test-only Comgate payment even if legacy flags are enabled', async () => {
 const before = [process.env.ENABLE_REAL_CHECKOUT,process.env.ENABLE_COMGATE_CHECKOUT,process.env.COMGATE_TEST];
 try {
  process.env.ENABLE_REAL_CHECKOUT='true';
  process.env.ENABLE_COMGATE_CHECKOUT='true';
  process.env.COMGATE_TEST='true';
  const result=await app.realCheckout.GET();
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{enabled:true,comgateEnabled:false});
 } finally {
  [process.env.ENABLE_REAL_CHECKOUT,process.env.ENABLE_COMGATE_CHECKOUT,process.env.COMGATE_TEST]=before;
 }
});

test('live Comgate visibility follows public and admin-only settings without creating a payment', async () => {
 const keys=['ENABLE_REAL_CHECKOUT','ENABLE_COMGATE_CHECKOUT','COMGATE_TEST','COMGATE_ADMIN_ONLY','COMGATE_MERCHANT','COMGATE_SECRET'];
 const before=Object.fromEntries(keys.map(key=>[key,process.env[key]])); const cookie=state.cookie;
 try {
  Object.assign(process.env,{ENABLE_REAL_CHECKOUT:'true',ENABLE_COMGATE_CHECKOUT:'true',COMGATE_TEST:'false',COMGATE_ADMIN_ONLY:'true',COMGATE_MERCHANT:'fixture-merchant',COMGATE_SECRET:'fixture-secret'});
  state.cookie='';
  assert.deepEqual(await (await app.realCheckout.GET()).json(),{enabled:true,comgateEnabled:false});
  await signedIn();
  assert.deepEqual(await (await app.realCheckout.GET()).json(),{enabled:true,comgateEnabled:true});
  state.cookie='';process.env.COMGATE_ADMIN_ONLY='false';
  assert.deepEqual(await (await app.realCheckout.GET()).json(),{enabled:true,comgateEnabled:true});
  delete process.env.COMGATE_SECRET;
  assert.deepEqual(await (await app.realCheckout.GET()).json(),{enabled:true,comgateEnabled:false});
 } finally {
  for(const key of keys){if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key];}
  state.cookie=cookie;
 }
});


test('operational audit requires admin, reports public payment flags and never changes orders',async()=>{
 const keys=['ENABLE_REAL_CHECKOUT','ENABLE_COMGATE_CHECKOUT','COMGATE_TEST','COMGATE_ADMIN_ONLY','COMGATE_MERCHANT','COMGATE_SECRET'];
 const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));const oldCookie=state.cookie;
 try{
  state.cookie='';assert.equal((await app.launchAudit.GET()).status,403);
  state.cookie=(await app.session.createSession()).split(';')[0].split('=').slice(1).join('=');
  Object.assign(process.env,{ENABLE_REAL_CHECKOUT:'true',ENABLE_COMGATE_CHECKOUT:'true',COMGATE_TEST:'false',COMGATE_ADMIN_ONLY:'false',COMGATE_MERCHANT:'test-merchant',COMGATE_SECRET:'never-return-this-secret'});
  const before=(await postgres.query('SELECT count(*)::int AS count FROM customer_orders')).rows[0].count;
  const r=await app.launchAudit.GET();assert.equal(r.status,200);const data=await r.json();
  assert.equal(data.publicComgateEnabled,true);assert.equal(data.databaseAccessible,true);assert.equal(data.emailConfigured,true);
  assert.equal(typeof data.failedEmails,'number');assert.equal(JSON.stringify(data).includes('never-return-this-secret'),false);
  process.env.COMGATE_ADMIN_ONLY='true';assert.equal((await (await app.launchAudit.GET()).json()).publicComgateEnabled,false);
  assert.equal((await postgres.query('SELECT count(*)::int AS count FROM customer_orders')).rows[0].count,before);
 }finally{state.cookie=oldCookie;for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
});

test('verified Comgate payment splits Packeta parcels, preserves weights and recovers an ambiguous second submission', async () => {
 const id=randomUUID(), product=randomUUID();
 await postgres.query(`INSERT INTO products(id,name,description,category,price_minor,stock,image,images,status,sample,revision,updated_at,weight)
  VALUES ($1,'Těžká dekorace','Test','Dekorace',15000,3,'/collection.png','[]','active',0,1,$2,'7 kg')`,[product,new Date().toISOString()]);
 const delivery={service:'packeta-point',payment:'comgate',point:{id:'123',name:'Výdejna',address:'Chrudim',zip:'53701'}};
 const amount=app.checkoutPrices.quote(45000,delivery).totalMinor;
 const order=await app.createRealOrder({id,contact:{name:'Test Zákazník',email:'customer@example.com',phone:'777123456'},shippingAddress:null,billingAddress:null,company:null,note:'',items:[{id:product,quantity:3}],delivery,expectedTotalMinor:amount},'packeta-test');
 await postgres.query("UPDATE products SET weight='2 g' WHERE id=$1",[product]);
 const transId='TEST-123';
 await postgres.query("INSERT INTO comgate_payments(id,order_id,trans_id,amount_minor,ref_id,test) VALUES ($1,$2,$3,$4,$5,false)",[randomUUID(),id,transId,amount,order.orderNumber]);
 const originalFetch=globalThis.fetch;
 const env={COMGATE_MERCHANT:'test-merchant',COMGATE_SECRET:'test-only',PACKETA_API_PASSWORD:'test-only',PACKETA_SENDER_INDICATION:'test-sender',ENABLE_REAL_CHECKOUT:'true'};
 const originalEnv=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
 Object.assign(process.env,env);
 const calls=[];
 globalThis.fetch=async (url,options)=>{
  if(url==='https://payments.comgate.cz/v1.0/status')return new Response(new URLSearchParams({code:'0',merchant:env.COMGATE_MERCHANT,price:String(amount),test:'false',transId,status:'PAID',refId:order.orderNumber,curr:'CZK'}));
  assert.equal(url,'https://www.zasilkovna.cz/api/rest');
  calls.push(options.body);
  if(calls.length===2)throw new Error('Response lost');
  return new Response('<response><status>ok</status><result><id>123456789</id><barcode>Z123456789</barcode></result></response>');
 };
 try{
  const notify=()=>app.comgateNotify.POST(new Request(origin+'/api/comgate/notify',{method:'POST',body:new URLSearchParams({transId,merchant:env.COMGATE_MERCHANT,status:'PAID'})}));
  const readJob=async()=>(await postgres.query('SELECT * FROM packeta_auto_jobs WHERE order_id=$1',[id])).rows[0];
  for(let attempt=0;attempt<2;attempt++)assert.equal((await notify()).status,200);
  const planned=await readJob();
  assert.deepEqual(planned.parcels.map(p=>[p.weightGrams,p.valueMinor,p.items[0].quantity]),[[15000,30000,2],[8000,15000,1]]);
  assert.equal(calls.length,0);
  await app.runPacketaWorker();
  assert.match(calls[0],/<cod>0\.00<\/cod>.*<weight>15\.000<\/weight>/);
  assert.match(calls[0],/<value>300\.00<\/value>/);
  assert.equal((await readJob()).next_parcel,1);
  await app.runPacketaWorker();
  await app.runPacketaWorker();
  assert.equal(calls.length,2);
  assert.equal((await readJob()).state,'review');
  await signedIn();
  const response=await app.packetaReview.POST(request('/api/admin/real-orders/'+id+'/packeta-review',{parcel:2,barcode:'Z987654321'}),{params:Promise.resolve({id})});
  assert.equal(response.status,200,await response.text());
  const completed=await readJob();
  assert.equal(completed.state,'created');
  assert.deepEqual(completed.parcels.map(p=>p.barcode),['Z123456789','Z987654321']);
  const list=await app.realAdminList.GET();
  assert.equal(list.status,200);
  assert.deepEqual((await list.json()).orders.find(order=>order.id===id).tracking_codes,['Z123456789','Z987654321']);
 }finally{
  globalThis.fetch=originalFetch;
  for(const [key,value] of Object.entries(originalEnv)){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
 }
});


test('Packeta packing adds 1 kg to each parcel and sends invalid or indivisible weights to manual review', () => {
 const item={weight_grams:productWeightGrams('12,5 kg'),quantity:3,name:'Dekorace',unit_price_minor:1000};
 assert.deepEqual(planPacketaParcels([item]).parcels.map(p=>p.weightGrams),[13500,13500,13500]);
 assert.equal(planPacketaParcels([{...item,weight_grams:14001}]).reason,'oversize-item');
 assert.equal(planPacketaParcels([{...item,weight_grams:productWeightGrams('100')}]).reason,'missing-weight');
});

test('checkout warns about a new ID with the same recent basket and accepts an intentional repeat',async()=>{
 const token=randomUUID(),id=await app.orderIdForToken(token),product=randomUUID();
 await postgres.query("INSERT INTO products(id,name,description,category,price_minor,stock,image,images,status,sample,revision,updated_at) VALUES ($1,'Test','Test','Dekorace',15000,3,'/collection.png','[]','active',0,1,NOW())",[product]);
 const payload={id,contact:{name:'Test Zákazník',email:'repeat@example.com',phone:'777123456'},shippingAddress:null,billingAddress:{street:'Testová',house:'1',city:'Chrudim',zip:'53701'},company:null,note:'',items:[{id:product,quantity:1}],delivery:{service:'personal-pickup',payment:'cash',point:null},expectedTotalMinor:15000};
 process.env.ENABLE_REAL_CHECKOUT='true';
 try{
  const send=(extra={})=>app.realCheckout.POST(request('/api/checkout',payload,extra));
  assert.equal((await send()).status,201);
  assert.equal((await send()).status,200);
  const resumed=await app.resume.POST(request('/api/checkout/resume',token));
  assert.equal((await resumed.json()).status,'pending');
  assert.equal(await (await app.resume.POST(request('/api/checkout/resume',id))).json(),null);
  payload.id=randomUUID();
  const warning=await send();
  assert.equal(warning.status,409);
  assert.equal((await warning.json()).similar,true);
  assert.equal((await send({'x-confirm-similar':'true'})).status,201);
  assert.equal((await send()).status,200);
  assert.equal((await postgres.query('SELECT stock FROM products WHERE id=$1',[product])).rows[0].stock,1);
 }finally{delete process.env.ENABLE_REAL_CHECKOUT;}
});

test('admin verifies and cancels pending Comgate payment once, then tolerates duplicate callback',async()=>{
 const id=randomUUID(),transId='STORNO-TEST';
 const {rows:[order]}=await postgres.query("INSERT INTO customer_orders(id,payment_method,service,customer_name,customer_email,customer_phone,subtotal_minor,shipping_minor,cod_minor,total_minor) VALUES($1,'comgate','personal-pickup','Test','storno@example.test','777123456',15000,0,0,15000) RETURNING order_number",[id]);
 await postgres.query("INSERT INTO comgate_payments(id,order_id,trans_id,state,amount_minor,ref_id,test) VALUES($1,$2,$3,'pending',15000,$4,false)",[randomUUID(),id,transId,String(order.order_number)]);
 await signedIn();
 const original=globalThis.fetch;
 const env={COMGATE_MERCHANT:'test-merchant',COMGATE_SECRET:'test-only'};
 const previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
 Object.assign(process.env,env);
 let cancelCount=0;
 globalThis.fetch=async url=>{
  if(String(url).endsWith('/cancel')){cancelCount++;return new Response('code=0');}
  assert.equal(url,'https://payments.comgate.cz/v1.0/status');
  return new Response(new URLSearchParams({code:'0',merchant:env.COMGATE_MERCHANT,price:'15000',test:'false',transId,status:cancelCount?'CANCELLED':'PENDING',refId:String(order.order_number),curr:'CZK'}));
 };
 try{
  const patch=verifyOnly=>app.realAdminStatus.PATCH(request('/api/admin/real-orders/'+id,{status:'cancelled',verifyOnly}),{params:Promise.resolve({id})});
  assert.equal((await (await patch(true)).json()).status,'pending');
  assert.equal(cancelCount,0);
  assert.equal((await (await patch(false)).json()).status,'cancelled');
  assert.equal((await (await patch(false)).json()).status,'cancelled');
  const notify=await app.comgateNotify.POST(new Request(origin+'/api/comgate/notify',{method:'POST',body:new URLSearchParams({transId,merchant:env.COMGATE_MERCHANT,status:'CANCELLED'})}));
  assert.equal(notify.status,200);
  assert.equal(cancelCount,1);
  assert.equal((await postgres.query("SELECT COUNT(*)::int AS n FROM order_email_outbox WHERE order_id=$1 AND event_type='cancelled'",[id])).rows[0].n,1);
 }finally{globalThis.fetch=original;for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
