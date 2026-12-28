import assert from 'node:assert/strict';
import {sensors} from './app/src/main/assets/obd.mjs';

const nodes=new Map(),intervals=new Map(),store=new Map(),saved=new Map();
let nextTimer=1, tabButtons, pages, exported=[],commands=[];
const tick=ms=>new Promise(r=>setTimeout(r,ms));
function node(id){
 if(nodes.has(id))return nodes.get(id);
 const o={id,textContent:'',innerHTML:'',hidden:false,disabled:false,checked:false,indeterminate:false,dataset:{},attrs:{},
 classList:{values:new Set(),toggle(key,flag){if(flag===undefined)flag=!this.values.has(key);flag?this.values.add(key):this.values.delete(key);return flag;}},
 setAttribute(k,v){this.attrs[k]=v;},
 querySelectorAll(selector){
  if(selector==='[data-id]'){
   this.buttons=[...this.innerHTML.matchAll(/data-id="([^"]+)"/g)].map(m=>({dataset:{id:m[1]}}));return this.buttons;
  }
  return [];
 }};
 nodes.set(id,o);return o;
}
function mockDOM(){
 nodes.clear();
 tabButtons=['monitor','sensors','diag','logs'].map(id=>({...node('nav-'+id),dataset:{tab:id}}));
 pages=['monitor','sensors','diag','logs'].map(id=>node(id));
 globalThis.document={querySelector(sel){return node(sel.slice(1));},querySelectorAll(sel){return sel==='[data-tab]'?tabButtons:sel==='.screen'?pages:[];},addEventListener(){}};
}
mockDOM();
globalThis.localStorage={getItem(k){return store.get(k)||null;},setItem(k,v){store.set(k,v);}};
globalThis.setInterval=(fn,ms)=>{const id=nextTimer++;intervals.set(id,fn);return id;};
globalThis.clearInterval=id=>intervals.delete(id);
function mask(base,pids){
 const b=[0,0,0,0];for(const pid of pids){const i=pid-base-1;if(i>=0&&i<32)b[Math.floor(i/8)]|=1<<(7-i%8);}
 return '41'+base.toString(16).padStart(2,'0')+b.map(x=>x.toString(16).padStart(2,'0')).join('');
}
const replies={'0100':mask(0,[5,12,13,32]),'0120':mask(32,[35]),'010C':'410C0B98','010D':'410D00','0105':'410584','0123':'412301F4'};
globalThis.window={addEventListener(){},NativeMini:{
 connect(){queueMicrotask(()=>window.miniNativeEvent('ready',''));},
 send(cmd){commands.push(cmd);const resp=cmd==='ATZ'?'OBDLink CX':cmd.startsWith('AT')?'OK':replies[cmd]??'NO DATA';queueMicrotask(()=>{if(window.miniNativeEvent){window.miniNativeEvent('data',resp+'\r>');window.miniNativeEvent('written','');}});},
 close(){},keepAwake(){},saveCsv(name,csv){exported.push({name,csv});}
}};
globalThis.indexedDB={open(){
 const req={result:{transaction(){const tx={objectStore(){return{put(v){saved.set(v.id,structuredClone(v));queueMicrotask(()=>tx.oncomplete?.());},getAll(){const req={result:[...saved.values()]};queueMicrotask(()=>req.onsuccess?.());return req;}};}};return tx;}}};
 queueMicrotask(()=>req.onsuccess?.());return req;
}};
await import('./app/src/main/assets/app.mjs');
const el=id=>node(id), choose=(pid,key,yes)=>{const e=el('sensor-'+pid+'-'+key);e.checked=yes;e.onchange();};
const bulk=(key,yes)=>{const e=el('all'+key);e.checked=yes;e.onchange();};
const demoTick=()=>{const f=[...intervals.values()].find(fn=>fn.name==='demoStep');assert.ok(f,'demo timer');f();};
const readRows=csv=>csv.split('\n').filter(row=>row.includes('"reading"'));
assert.match(el('sensorRows').innerHTML,/High-pressure fuel/);
assert.equal((el('sensorRows').innerHTML.match(/type="checkbox"/g)||[]).length,sensors.length*3);
assert.equal(el('rpmTile').hidden,false);assert.equal(el('speedTile').hidden,false);
assert.equal(el('sensor-12-graph').checked,true);
bulk('Monitor',false);bulk('Graph',false);bulk('Record',false);
assert.equal(el('emptyMonitor').hidden,false);assert.equal(el('emptyGraphs').hidden,false);
choose(5,'monitor',true); // Monitor-only.
choose(7,'graph',true); // Graph-only.
choose(35,'record',true); // Record-only.
assert.equal(el('sensor-35-monitor').checked,false);
assert.equal(el('sensor-35-graph').checked,false);
el('demo').onclick();demoTick();
assert.equal(el('rpmTile').hidden,true);assert.equal(el('speedTile').hidden,true);
assert.match(el('metrics').innerHTML,/Coolant temperature/);
assert.doesNotMatch(el('metrics').innerHTML,/High-pressure fuel|Learned fuel correction/);
assert.match(el('graphs').innerHTML,/Learned fuel correction/);
assert.match(el('graphs').innerHTML,/<svg/);
assert.doesNotMatch(el('graphs').innerHTML,/High-pressure fuel|Coolant temperature/);
assert.equal(el('record').disabled,false,'hidden speed still permits stationary record');
await el('record').onclick();
assert.equal(el('sensor-35-record').disabled,true,'settings locked during recording');
el('simulate').onclick();
for(let i=0;i<9;i++)demoTick();
assert.match(el('events').innerHTML,/Engine stopped/);
el('record').onclick();await tick(10);
el('loglist').buttons[0].onclick();
assert.equal(exported.length,1);
assert.match(exported[0].csv,/Selected sensors/);
const demoRows=readRows(exported[0].csv);assert.ok(demoRows.length>0);
assert.ok(demoRows.every(r=>r.includes('"High-pressure fuel"')), 'record-only pressure is the sole reading');
assert.ok(!demoRows.some(r=>r.includes('"Coolant temperature"')||r.includes('"Learned fuel correction"')||r.includes('"Engine speed"')));
assert.match(exported[0].csv,/"event","Engine stopped"/);
assert.equal(el('sensor-35-record').disabled,false);
el('disconnect').onclick();
const prefs=JSON.parse(store.get('mini-monitor-sensors-v2'));
assert.deepEqual(prefs[35],{monitor:false,graph:false,record:true});
assert.deepEqual(prefs[7],{monitor:false,graph:true,record:false});
assert.deepEqual(prefs[5],{monitor:true,graph:false,record:false});

// App reload restores individual choices.
mockDOM();
await import('./app/src/main/assets/app.mjs?reload=1');
assert.equal(el('sensor-35-record').checked,true);
assert.equal(el('sensor-35-monitor').checked,false);
assert.equal(el('sensor-7-graph').checked,true);
// A mock CX advertises only four compatible PIDs. Record-only PID is not
// polled before capture, then receives samples during capture.
await el('connect').onclick();await tick(420);
assert.match(el('sensorStatus').textContent,/4 of 18 readings available to query/);
assert.equal(el('sensor-7-graph').disabled,true);
assert.equal(el('sensor-35-record').disabled,false);
assert.ok(commands.includes('0105'),'monitor-only sensor queried');
assert.ok(!commands.includes('0123'),'record-only sensor not queried before capture');
assert.equal(el('record').disabled,false);
await el('record').onclick();await tick(420);
assert.ok(commands.includes('0123'),'record-only sensor queried during capture');
el('record').onclick();await tick(10);
el('loglist').buttons[0].onclick();
const liveRows=readRows(exported[1].csv);
assert.ok(liveRows.length>0&&liveRows.every(r=>r.includes('"High-pressure fuel"')));
el('disconnect').onclick();
el('resetSensors').onclick();
assert.equal(el('sensor-12-monitor').checked,true);
assert.equal(el('sensor-12-graph').checked,true);
assert.equal(el('sensor-12-record').checked,true);
assert.equal(el('sensor-7-graph').checked,false);
// Second mock MINI advertises low-range pressure, tank level and all four misfire
// monitors. Cylinder 3 returns no count; cylinder 4 reports a not-ready test.
Object.assign(replies,{'0100':mask(0,[5,10,12,13,32]),'0120':mask(32,[35,47]),
 '010A':'410AA6','012F':'412F80','06A0':'46A078000000',
 '06A2':'013\r0:46A20B240000\r1:0000FFFFA20C24\r2:00070000FFFF',
 '06A3':'46A30C2400000000FFFF','06A4':'NO DATA','06A5':'46A50C24000000000000'});
commands.length=0;bulk('Monitor',false);bulk('Graph',false);bulk('Record',false);
choose(10,'monitor',true);choose(47,'record',true);choose(0x1a2,'record',true);
choose(0x1a3,'monitor',true);choose(0x1a3,'graph',true);choose(0x1a4,'monitor',true);choose(0x1a5,'record',true);
await el('connect').onclick();await tick(750);
assert.match(el('sensorStatus').textContent,/10 of 18 readings available to query/);
assert.match(el('metrics').innerHTML,/Fuel pressure \(low-range gauge\)/);
assert.match(el('metrics').innerHTML,/Cylinder 2 misfires \(cycle count\)/);
assert.match(el('metrics').innerHTML,/Count awaiting \/ not reported/);
assert.match(el('graphs').innerHTML,/ECU cycle result/);
assert.ok(commands.includes('06A0'));
assert.ok(commands.includes('06A3'));
assert.ok(!commands.includes('06A2'),'record-only cylinder not queried before capture');
assert.ok(!commands.includes('012F'),'record-only tank level not queried before capture');
await el('record').onclick();await tick(900);
assert.ok(commands.includes('06A2'));assert.ok(commands.includes('012F'));assert.ok(commands.includes('06A5'));
el('record').onclick();await tick(20);
el('loglist').buttons[0].onclick();
const fuelRows=readRows(exported[2].csv);
assert.ok(fuelRows.some(r=>r.includes('"Cylinder 1 misfires (cycle count)","7.000","counts"')));
assert.ok(fuelRows.some(r=>r.includes('"Fuel tank level"')));
assert.ok(fuelRows.every(r=>!r.includes('"Cylinder 4 misfires (cycle count)"')&&!r.includes('"Cylinder 2 misfires (cycle count)"')&&!r.includes('"Fuel pressure (low-range gauge)"')));
el('disconnect').onclick();
await tick(100);
console.log('PASS: 54 independent checks, monitor-only/graph-only/record-only visibility and CSV, stall observation, persistence, supported-sensor masking, record-only live polling, defaults, fuel and misfire count polling/export, unavailable results.');
