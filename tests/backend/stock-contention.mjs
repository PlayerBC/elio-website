// Run on a workstation with initdb/pg_ctl and node-postgres. This test always
// creates a fresh loopback cluster and never accepts a database connection URL.
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,readFile,readdir,rm,unlink,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import net from 'node:net';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {makeHarness} from './helpers.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),project=path.resolve(here,'../..');
const require=createRequire(process.env.ELIO_TEST_PG_MODULES?path.join(path.resolve(process.env.ELIO_TEST_PG_MODULES),'package.json'):import.meta.url);
const {Client}=require('pg');
const bin=name=>path.join(process.env.ELIO_TEST_PG_BIN||'',name+(process.platform==='win32'?'.exe':''));
const scratch=path.join(project,'test-results','stock-contention');
await mkdir(scratch,{recursive:true});
const dir=await mkdtemp(path.join(scratch,'isolated-')),data=path.join(dir,'data');
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.toUpperCase().startsWith('PG')));
const opts={cwd:dir,env,windowsHide:true,timeout:60000};
const run=promisify(execFile),pwfile=path.join(dir,'password');
const password=randomBytes(24).toString('hex');
let started=false;
const clients=[];
try {
  const socket=net.createServer();
  await new Promise((ok,fail)=>socket.once('error',fail).listen(0,'127.0.0.1',ok));
  const {port}=socket.address();await new Promise(ok=>socket.close(ok));
  await writeFile(pwfile,password+'\n',{flag:'wx',mode:0o600});
  try {await run(bin('initdb'),['-D',data,'--encoding=UTF8','--locale=C','--auth=scram-sha-256','--username=postgres','--pwfile='+pwfile],opts);}
  finally {await unlink(pwfile);}
  await new Promise((ok,fail)=>{
    const proc=spawn(bin('pg_ctl'),['-D',data,'-l',path.join(dir,'postgres.log'),'-o','-h 127.0.0.1 -p '+port,'-w','-t','30','start'],{...opts,stdio:'ignore'});
    proc.once('error',fail);proc.once('exit',code=>code===0?ok():fail(Error('Could not start isolated PostgreSQL')));
  });
  started=true;
  for(let i=0;i<3;i++){
    const client=new Client({host:'127.0.0.1',port,user:'postgres',password,database:'postgres',ssl:false,connectionTimeoutMillis:5000});
    await client.connect();clients.push(client);
  }
  const [writer,contender,observer]=clients;
  const actual=(await writer.query('show data_directory')).rows[0].data_directory;
  assert.equal(path.resolve(actual).toLowerCase(),path.resolve(data).toLowerCase());
  await writer.query(await readFile(path.join(here,'bootstrap.sql'),'utf8'));
  const migrations=path.join(project,'supabase/migrations');
  for(const name of (await readdir(migrations)).filter(n=>n.endsWith('.sql')).sort()){
    const sql=await readFile(path.join(migrations,name),'utf8');
    if(!sql.startsWith('-- Hosted infrastructure: pg_cron, pg_net, and Supabase Vault.'))await writer.query(sql);
  }
  const h=await makeHarness({query:writer.query.bind(writer),exec:sql=>writer.query(sql)});
  const {api,ids}=h;
  await api('save_settings',{settings:{paused:false,payment_instructions:'Local test',pickup_address:'Local pickup',contact_email:'owner@example.test',site_url:'https://example.test'}},ids.owner);
  const flavor=await h.product({kind:'flavor',price_cents:0,lead_days:0});
  const product=await h.product({kind:'set',box_flavors:[flavor.id,flavor.id,flavor.id],lead_days:0});
  async function request(source,date){
    if(source==='website')return ['create_order',h.checkout(product,date),ids.customer];
    const payload={items:[h.item(product)],fulfillment_date:date,order_source:'direct',method:'pickup',paid:false,buyer:{name:'Stock test',phone:'09170000000'}};
    return ['pos_create_order',{...payload,expected_quote:await api('pos_quote',payload,ids.staff),idempotency_key:randomUUID()},ids.staff];
  }
  async function invoke(client,[action,payload,user]){
    const role=user?'authenticated':'anon';
    const claims={sub:user,role,...(user===ids.owner?{aal:'aal2',session_id:h.ownerSession}:{})};
    await client.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.jwt.claims',$3,false)",[user||'',role,JSON.stringify(claims)]);
    await client.query(user?'set role authenticated':'set role anon');
    try {return (await client.query('select public.shop_api($1,$2::jsonb,null) as result',[action,JSON.stringify(payload)])).rows[0].result;}
    finally {await client.query('reset role');}
  }
  async function collide(first,second,rollback=false){
    await writer.query('begin');
    let original,pending;
    try {
      original=await invoke(writer,first);
      pending=invoke(contender,second).then(value=>({value}),error=>({error}));
      let blocked=false;
      for(let i=0;i<100&&!blocked;i++){
        blocked=(await observer.query('select $1::int=any(pg_blocking_pids($2::int)) as blocked',[writer.processID,contender.processID])).rows[0].blocked;
        if(!blocked)await sleep(20);
      }
      assert(blocked,'Two independent transactions must overlap at the stock lock');
    } finally {await writer.query(rollback?'rollback':'commit');}
    return {original,result:await pending};
  }
  const now=await h.day(0);
  const next=await h.scalar("select (date_trunc('month',$1::date)+interval '1 month')::date::text",[now]);
  let previous=null;
  const scenarios=[
    {first:'website',second:'direct',boxes:1,pieces:9,error:/box limit/i},
    {first:'direct',second:'website',boxes:5,pieces:3,error:/Only 0 pieces/i},
    {first:'website',second:'website',boxes:1,pieces:3,error:/box limit/i},
    {first:'direct',second:'direct',boxes:2,pieces:3,error:/Only 0 pieces/i},
    {first:'direct',second:'website',boxes:1,pieces:3,rollback:true},
    {first:'website',second:'website',boxes:1,pieces:3,replay:true},
    {first:'website',second:'direct',boxes:1,pieces:3,anotherDate:true},
  ];
  for(const [index,s] of scenarios.entries()){
    const date=next.slice(0,7)+'-'+String(2+index).padStart(2,'0');
    const other=s.anotherDate?next.slice(0,7)+'-20':date;
    await api('save_monthly_box_default',{month:next,capacity:s.boxes,expected:previous},ids.owner);previous=s.boxes;
    await h.inventory(flavor,date,s.pieces);if(other!==date)await h.inventory(flavor,other,s.pieces);
    const a=await request(s.first,date),b=s.replay?a:await request(s.second,other);
    const {original,result}=await collide(a,b,s.rollback);
    if(s.error)assert.match(result.error?.message||'',s.error);else assert.ifError(result.error);
    if(s.replay)assert.equal(result.value.id,original.id);
    for(const d of new Set([date,other])){
      assert.equal(Number(await h.scalar('select elio.booked_boxes($1::date)',[d])),1);
      assert.equal(await h.remaining(flavor,d),s.pieces-3);
    }
    console.log('PASS concurrent '+s.first+' / '+s.second+' '+(s.rollback?'rollback':s.replay?'same-request retry':s.anotherDate?'independent dates':s.error));
  }
  const day=next.slice(0,7)+'-24';
  await h.inventory(flavor,day,6);
  const monthly=(capacity,expected)=>['save_monthly_box_default',{month:next,capacity,expected},ids.owner];
  const pieces=capacity=>['save_inventory',{rows:[{product_id:flavor.id,date:day,capacity,available:true}]},ids.staff];
  const sales=()=>h.scalar('select elio.booked_boxes($1::date)::integer',[day]);
  const beforeBooking=await collide(monthly(0,1),await request('website',day));
  assert.match(beforeBooking.result.error?.message||'',/box limit/i);
  assert.equal(await sales(),0);assert.equal(await h.remaining(flavor,day),6);
  console.log('PASS lowering the monthly box cap before checkout blocks the waiting order');
  const competingEdits=await collide(monthly(2,0),monthly(3,0));
  assert.match(competingEdits.result.error?.message||'',/default changed/i);
  assert.equal(await h.scalar('select elio.effective_box_limit($1::date)',[day]),2);
  console.log('PASS concurrent edits of the same monthly default report the stale save');
  const stalePos=await request('direct',day);
  const beforePos=await collide(pieces(2),stalePos);
  assert.match(beforePos.result.error?.message||'',/Only 2 pieces/i);
  assert.equal(await sales(),0);assert.equal(await h.remaining(flavor,day),2);
  console.log('PASS lowering a flavor limit invalidates a waiting prequoted direct sale');
  await h.inventory(flavor,day,6);
  const beforeLimit=await collide(await request('website',day),monthly(0,2));
  assert.ifError(beforeLimit.result.error);
  assert.equal(await sales(),1);assert.equal(await h.remaining(flavor,day),3);
  assert.equal((await api('catalog')).settings.daily_box_remaining[day],0);
  console.log('PASS lowering the box limit after checkout preserves the booked box and pieces');
  const editFlavor=capacity=>['save_inventory',{rows:[{product_id:flavor.id,date:day,capacity,available:true,
    expected:{capacity:6,available:true,configured:true}}]},ids.staff];
  const competingFlavorEdits=await collide(editFlavor(5),editFlavor(9));
  assert.match(competingFlavorEdits.result.error?.message||'',/flavor quantity changed/i);
  assert.equal(await h.remaining(flavor,day),2);
  console.log('PASS concurrent flavor edits retain the first capacity and the existing reservation');

  const guestDay=next.slice(0,7)+'-25';
  await api(...monthly(null,0));
  await h.inventory(flavor,guestDay,30);
  const buyer=h.checkout(product,guestDay).buyer;
  const guest=()=>['create_order',h.checkout(product,guestDay,{buyer}),null];
  await api(...guest());await api(...guest());
  const third=guest(),fourth=guest();
  const rolledBack=await collide(guest(),third,true);
  assert.ifError(rolledBack.result.error);
  assert.equal(await h.remaining(flavor,guestDay),21);
  const atLimit=await collide(third,fourth);
  assert.equal(atLimit.original.id,rolledBack.result.value.id);
  assert.equal(atLimit.result.error?.code,'PGRST');
  assert.equal(JSON.parse(atLimit.result.error.detail).status,429);
  assert.equal(await h.remaining(flavor,guestDay),21);
  console.log('PASS overlapping guest rollback and replay preserve the three-order limit and stock');

  const otherBuyer=h.checkout(product,guestDay).buyer;
  const otherGuest=()=>['create_order',h.checkout(product,guestDay,{buyer:otherBuyer}),null];
  await api(...otherGuest());await api(...otherGuest());
  const race=await collide(otherGuest(),otherGuest());
  assert.equal(JSON.parse(race.result.error.detail).status,429);
  assert.equal(await h.remaining(flavor,guestDay),12);
  assert.equal(Number(await h.scalar('select elio.booked_boxes($1::date)',[guestDay])),6);
  console.log('PASS simultaneous guest orders for the final allowance create exactly one reservation');
} finally {
  for(const c of clients)await c.end().catch(()=>{});
  if(started)await run(bin('pg_ctl'),['-D',data,'-w','-m','fast','stop'],opts);
  assert.equal(path.dirname(path.resolve(dir)),scratch);
  await rm(dir,{recursive:true,force:true});
}
