// Local synthetic UI fixture only. Never connects to live Supabase.
import http from 'node:http';
import {readFileSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import { migrate } from './migrations.mjs';
const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite(); const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
const org='10000000-0000-0000-0000-000000000001', joiner='10000000-0000-0000-0000-000000000003';
await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
create table auth.users(id uuid primary key,raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;`);
await migrate(db);
await db.query('insert into auth.users(id) values ($1),($2)',[org,joiner]);
await db.query("update profiles set role='organizer',organizer_status='approved',name='Test Organizer',org='Local Trail Test',phone='+63 917 000 1111' where id=$1",[org]);
await db.query("update profiles set name='Test Joiner',phone='synthetic' where id=$1",[joiner]);
// Synthetic trip content (the built-in sample trips were removed in #95).
const details={itinerary:[],about:['A local test hike.'],gallery:[['https://images.unsplash.com/photo-1681287622401-9a77374ce790?w=900','Ridge']],hoursNote:'Day hike',groupNote:'One van',trailNote:'Some rope',bring:'Water',who:'Beginners',tags:['Sea of clouds','Beginner-friendly'],title:'Local receipt test hike',place:'Nasugbu, Batangas',province:'Batangas',level:'moderate',score:4,masl:811,trailClass:'3',kind:'day',typeLabel:'Day hike',hours:'5–6 hrs',
  fee:1499,dp:500,group:10,meet:'2:00 AM',photo:'1681287622401-9a77374ce790',alt:'Mountain ridge',pickups:[{place:'Cubao',time:'2:00 AM'}],incl:[],excl:[],reviews:0,rating:0,reviewList:[]};
await db.query('insert into trips(id,organizer_id,org_name,details) values ($1,$2,$3,$4)',['receipt-test',org,'Local Trail Test',details]);
await db.exec(`insert into departures(trip_id,date,capacity) values ('receipt-test','2099-01-01',10);
insert into bookings(ref,trip_id,date,user_id,size,pickup,pickup_time,dp,balance,wallet,wallet_number,hold_until)
values ('TP-LOCAL','receipt-test','2099-01-01','${joiner}',2,'Cubao','2 AM',1000,1998,'GCash','synthetic',now() + interval '6 hours'),
       ('TP-LATE','receipt-test','2099-01-01','${joiner}',1,'Cubao','2 AM',500,999,'GCash','synthetic',now() - interval '1 hour');
insert into bookings(ref,trip_id,date,user_id,size,pickup,pickup_time,dp,balance,wallet,wallet_number,companions,emergency)
values ('TP-PART','receipt-test','2099-01-01','${joiner}',3,'Greenfield','2 AM',1500,2997,'GCash','synthetic','[{"name":"Ben Cruz","age":"adult"}]','{"name":"Mom","phone":"+63 917 000 0000"}');
-- a trip 31 days ago: its joiner details are deleted when the page runs expire_holds (TP-017)
insert into departures(trip_id,date,capacity) values ('receipt-test',ph_today()-31,10);
insert into bookings(ref,trip_id,date,user_id,size,pickup,pickup_time,dp,balance,wallet,wallet_number,dp_sent_at,companions,emergency,names)
values ('TP-OLD','receipt-test',ph_today()-31,'${joiner}',2,'Cubao','2 AM',1000,1998,'GCash','synthetic',now(),'[{"name":"Old Friend","age":"adult"}]','{"name":"Dad","phone":"+63 917 000 0000"}','Old Friend');
-- the synthetic trip is decades away, so make its details "due" to show the overdue state
update app_settings set value = 40000 where key = 'details_due_days';
-- trip status (TP-053): a draft and an archived trip for the dashboard
insert into trips(id,organizer_id,org_name,details,status) values ('draft-test','${org}','Local Trail Test',jsonb_set('${JSON.stringify(details).replace(/'/g,"''")}'::jsonb,'{title}','"Draft test hike"'),'draft');
insert into departures(trip_id,date,capacity) values ('draft-test','2099-02-01',10);
insert into trips(id,organizer_id,org_name,details) values ('old-test','${org}','Local Trail Test',jsonb_set('${JSON.stringify(details).replace(/'/g,"''")}'::jsonb,'{title}','"Old test hike"'));
update trips set status='archived' where id='old-test';
insert into outside_bookings(request_id,trip_id,date,created_by,name,size,pickup,pickup_time,source)
values (gen_random_uuid(),'receipt-test','2099-01-01','${org}','Tset Booker',2,'Cubao','2 AM','messenger');`);
// A date to cancel (TP-068): the joiner's booking has its DP recorded; there's an outside booking too.
await db.exec(`insert into departures(trip_id,date,capacity) values ('receipt-test','2099-04-04',10);
insert into bookings(ref,trip_id,date,user_id,size,pickup,pickup_time,dp,balance,wallet,wallet_number,dp_sent_at,dp_reference,emergency)
values ('TP-CXD','receipt-test','2099-04-04','${joiner}',1,'Cubao','2 AM',500,999,'GCash','synthetic',now(),'1012345678','{"name":"Mom","phone":"+63 917 000 0000"}');
insert into dp_receipts(request_id,booking_ref,trip_id,amount,method,received_at,recorded_by,reason)
values (gen_random_uuid(),'TP-CXD','receipt-test',500,'GCash',now(),'${org}','Checked wallet');
insert into outside_bookings(request_id,trip_id,date,created_by,name,size,pickup,pickup_time,source)
values (gen_random_uuid(),'receipt-test','2099-04-04','${org}','Rain Check',1,'Cubao','2 AM','messenger');`);
// Organizer activity (TP-072): 8 older items, so with the fixture's own the dashboard has more
// than one page. Four are about the archived trip, whose date isn't on the dashboard (no
// "View joiners", so they get "Mark as read").
await db.query(`insert into organizer_activity(organizer_id,trip_id,date,kind,summary,created_at)
  select $1,case when i<=4 then 'old-test' else 'receipt-test' end,case when i<=4 then date '2099-05-01' else date '2099-01-01' end,'booked',
         'Older test activity '||i||': a joiner booked.',now()-make_interval(days=>i)
    from generate_series(8,1,-1) i`,[org]);
// Joiner updates (TP-067): 13 older ones, so with the "DP received" the dashboard test adds (and
// the expired hold and overdue details the page's own tidy-up adds) there are more than one page. Three are about a booking that isn't in My trips
// (no "View booking", so they get "Mark as read").
await db.query(`insert into joiner_activity(user_id,trip_id,date,booking_ref,kind,summary,created_at)
  select $1,'receipt-test','2099-01-01',case when i<=3 then 'TP-GONE' else 'TP-LOCAL' end,'dp_recorded',
         'Older test update '||i||': the organizer recorded part of your DP.',now()-make_interval(hours=>i)
    from generate_series(13,1,-1) i`,[joiner]);
// Hostile mode (tests/e2e/xss.e2e.mjs): every piece of text people can type becomes an attack string.
if(process.env.PREVIEW_HOSTILE){
 const X=`x'"><img src=x data-xss=1 onerror=window.__xss=1>`;
 const keep=new Set();
 const evil=(v,k)=>keep.has(k)?v:typeof v==='string'?X:Array.isArray(v)?v.map(i=>evil(i)):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([a,b])=>[a,evil(b,a)])):v;
 const bad={...evil(details),level:X,kind:X,score:X,masl:X,group:X,fee:X,dp:X,reviews:X,rating:X,page:'javascript:window.__xss=1',photoUrl:X,contact:X,notice:['alert',X],peaks:[{title:X,place:X,masl:500,score:9,own:true}],extras:[{name:X,price:300}],itinerary:[[X,X]],guide:{name:X,exp:X},reviewList:[[X,'2026-01-01',5,X]]};
 await db.query("update trips set org_name=$1,details=$2",[X,bad]);
 await db.query("update profiles set name=$1,org=case when org is null then null else $1 end",[X]);
 await db.query("update bookings set pickup=$1,pickup_time=$1,display_name=$1,listed=true,note=$1,names=$1,companions=$2::jsonb,emergency=$3::jsonb",[X,JSON.stringify([{name:X,age:'minor',guardian:1,relation:X,phone:X}]),JSON.stringify({name:X,relation:X,phone:X})]);
 await db.query("update bookings set extras=$1::jsonb,extras_total=300",[JSON.stringify([{name:X,price:300,qty:1}])]);
 await db.query("update outside_bookings set name=$1,pickup=$1,pickup_time=$1",[X]);
 await db.query("update organizer_activity set summary=$1",[X]);
 await db.query("update joiner_activity set summary=$1",[X]);
 await db.query("insert into reviews(booking_ref,trip_id,user_id,stars,body,display_name) values ('TP-OLD','receipt-test',$1,5,$2,$2) on conflict do nothing",[joiner,X]);
}
const bridge=`window.TRAILPEAK_SUPABASE={url:'local-test',anonKey:'local-test'};
const testJoiner=new URLSearchParams(location.search).get('testRole')==='joiner';
const testId=testJoiner?'${joiner}':'${org}';
if(JSON.parse(localStorage.getItem('trailpeak.user')||'null')?.id!==testId)localStorage.setItem('trailpeak.user',JSON.stringify({id:testId,name:testJoiner?'Test Joiner':'Test Organizer',role:testJoiner?'joiner':'organizer',org:'Local Trail Test'}));
async function request(payload){return (await fetch('/test-api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,user:testId})})).json();}
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{user:{id:testId,email:'synthetic@example.test'}}}})},rpc:async(name,args)=>request({name,args}),from:(table)=>{const q={table,filters:[]};const b={select:(cols,opt)=>{if(opt?.count)q.count=true;return b},update:(vals)=>{q.update=vals;return b},insert:(vals)=>{q.insert=vals;return b},eq:(key,value)=>{q.filters.push([key,value]);return b},order:(key,opt)=>{(q.orders||=[]).push([key,opt?.ascending===false]);return b},is:(key)=>{q.isNull=key;return b},limit:()=>b,range:(from,to)=>{q.range=[from,to];return b},single:()=>{q.single=true;return b},then:(yes,no)=>request(q).then(yes,no)};return b}})};`;
let queue=Promise.resolve();
const server=http.createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/test-api'){
  let text='';for await(const chunk of req)text+=chunk;
  const q=JSON.parse(text);
  const task=async()=>{await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[q.user]);try{
   let result;
   if(q.name){
    if(!['all_slots','closed_departures','all_reviews','organizer_bookings','record_dp_receipt','mark_activity_read','mark_joiner_activity_read','send_dp_reference','expire_holds','rebook_expired','edit_outside_booking','cancel_outside_booking','my_booking_contacts','organizer_overdue','release_overdue_booking','log_departure_check','log_event','add_outside_booking','cancel_booking','move_booking','update_booking_details','add_review','whos_going'].includes(q.name))throw Error('Unexpected fixture RPC '+q.name);
    const args=Object.entries(q.args||{});result=await db.query(`select * from ${q.name}(${args.map(([k],i)=>k+'=> $'+(i+1)).join(',')})`,args.map(([,v])=>v));
   }else if(q.insert){
    // Publishing a trip (TP-071 test): the trip row, then its dates. Row-level security still applies.
    const rows=Array.isArray(q.insert)?q.insert:[q.insert];
    if(q.table==='trips'){const r=rows[0];if(rows.length!==1)throw Error('Unexpected insert');result=await db.query('insert into trips(id,organizer_id,org_name,details,status) values ($1,$2,$3,$4,$5) returning *',[r.id,r.organizer_id,r.org_name,r.details,r.status||'published']);}
    else if(q.table==='departures'){result={rows:[]};for(const r of rows)result.rows.push(...(await db.query('insert into departures(trip_id,date,capacity) values ($1,$2,$3) returning *',[r.trip_id,r.date,r.capacity])).rows);}
    else throw Error('Unexpected insert');
   }else if(q.update){
    // Status and slot changes only (TP-053 archive/publish, TP-012 close/reopen).
    const allowed={trips:['status'],departures:['status','capacity']}[q.table];
    if(!allowed)throw Error('Unexpected update');
    const sets=Object.keys(q.update);for(const k of sets)if(!allowed.includes(k))throw Error('Unexpected column');
    const filters=q.filters||[];for(const[k]of filters)if(!['id','trip_id','date'].includes(k))throw Error('Unexpected filter');
    result=await db.query('update '+q.table+' set '+sets.map((k,i)=>k+'=$'+(i+1)).join(',')+' where '+filters.map(([k],i)=>k+'=$'+(sets.length+i+1)).join(' and ')+' returning *',[...sets.map(k=>q.update[k]),...filters.map(([,v])=>v)]);
   }else{
    if(!['profiles','trips','departures','bookings','reviews','outside_bookings','dp_receipts','organizer_activity','joiner_activity','app_settings','outside_booking_changes','departure_checks'].includes(q.table))throw Error('Unexpected table');
    const filters=q.filters||[];for(const[k]of filters)if(!['id','user_id','status','outside_id'].includes(k))throw Error('Unexpected filter');
    const orders=q.orders||[];for(const[k]of orders)if(!['revision','created_at','date','id'].includes(k))throw Error('Unexpected order');
    const range=q.range&&!q.count?q.range.map(Number):null;if(range&&!range.every(Number.isInteger))throw Error('Unexpected range');
    result=await db.query('select * from '+q.table+(filters.length?' where '+filters.map(([k],i)=>k+'=$'+(i+1)).join(' and '):'')+(orders.length?' order by '+orders.map(([k,d])=>k+(d?' desc':'')).join(','):' ')+(range?` offset ${range[0]} limit ${range[1]-range[0]+1}`:''),filters.map(([,v])=>v));
   }
   if(q.count)return {data:null,count:result.rows.filter(r=>!q.isNull||r[q.isNull]==null).length,error:null};
   return {data:q.single||['record_dp_receipt','add_outside_booking','edit_outside_booking','cancel_outside_booking'].includes(q.name)?result.rows[0]:result.rows,error:null};
  }catch(e){return {data:null,error:{message:e.message}};}finally{await db.exec('reset role');}};
  const result=queue.then(task);queue=result.catch(()=>{});res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await result,(key,value)=>key==='date'&&typeof value==='string'?value.slice(0,10):value));return;
 }
 if(url.pathname==='/config.js'){res.setHeader('Content-Type','text/javascript');res.end(bridge);return;}
 const f=path.resolve(root,'.'+(url.pathname==='/'?'/dashboard.html':url.pathname));
 if(!f.startsWith(root+'/')||!existsSync(f)){res.writeHead(404);res.end();return;}
 const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'}[path.extname(f)]||'application/octet-stream';res.setHeader('Content-Type',type);
 let data=readFileSync(f);if(f.endsWith('.html'))data=data.toString().replace(/<script src="https:\/\/cdn.jsdelivr.net[^>]+><\/script>/,'');
 res.end(data);
}catch(e){res.writeHead(500);res.end(e.message);}});
const port=Number(process.env.PREVIEW_PORT)||8015;
server.listen(port,'127.0.0.1',()=>console.log(`Synthetic preview: http://127.0.0.1:${port}/dashboard.html ; My trips: /mytrips.html?testRole=joiner`));
