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
    await client.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claims',$2,false)",[user,JSON.stringify({sub:user,role:'authenticated'})]);
    await client.query('set role authenticated');
    try {return (await client.query('select public.shop_api($1,$2::jsonb,null) as result',[action,JSON.stringify(payload)])).rows[0].result;}
    finally {await client.query('reset role');}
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
    await writer.query('begin');
    let settled,original;
    try {
      original=await invoke(writer,a);
      settled=invoke(contender,b).then(value=>({value}),error=>({error}));
      let blocked=false;
      for(let i=0;i<100&&!blocked;i++){
        blocked=(await observer.query('select $1::int=any(pg_blocking_pids($2::int)) as blocked',[writer.processID,contender.processID])).rows[0].blocked;
        if(!blocked)await sleep(20);
      }
      assert(blocked,'Two independent transactions must overlap at the stock lock');
    } finally {await writer.query(s.rollback?'rollback':'commit');}
    const result=await settled;
    if(s.error)assert.match(result.error?.message||'',s.error);else assert.ifError(result.error);
    if(s.replay)assert.equal(result.value.id,original.id);
    for(const d of new Set([date,other])){
      assert.equal(Number(await h.scalar('select elio.booked_boxes($1::date)',[d])),1);
      assert.equal(await h.remaining(flavor,d),s.pieces-3);
    }
    console.log('PASS concurrent '+s.first+' / '+s.second+' '+(s.rollback?'rollback':s.replay?'same-request retry':s.anotherDate?'independent dates':s.error));
  }
} finally {
  for(const c of clients)await c.end().catch(()=>{});
  if(started)await run(bin('pg_ctl'),['-D',data,'-w','-m','fast','stop'],opts);
  assert.equal(path.dirname(path.resolve(dir)),scratch);
  await rm(dir,{recursive:true,force:true});
}
