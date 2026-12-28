import {sensors,commandFor,pidData,mode06Support,decodeSensor,decodeDTC,meanings,CX} from './obd.mjs';
import {NativeCX} from './native.mjs';
const native=!!window.NativeMini;
const $=s=>document.querySelector(s), sleep=ms=>new Promise(r=>setTimeout(r,ms)), byPid=new Map(sensors.map(s=>[s.pid,s]));
const choiceKeys=['monitor','graph','record'], featuredPids=new Set([0x0c,0x0d]),
 defaultMonitor=new Set([0x0c,0x0d,0x05,0x23,0x06,0x07,0x42,0x0b,0x0a,0x1a2,0x1a3,0x1a4,0x1a5]), preferenceKey='mini-monitor-sensors-v2';
const readings=new Map(),graphTrends=new Map(),events=[],cooldowns=new Map(),completed=new Map();
let preferencesStorageError=false;
function defaults(){return Object.fromEntries(sensors.map(s=>[s.pid,{monitor:defaultMonitor.has(s.pid),graph:s.pid===0x0c,record:true}]));}
function loadPrefs(){
 const result=defaults();
 try{const saved=JSON.parse(localStorage.getItem(preferenceKey)||'null');
  if(saved&&typeof saved==='object')for(const s of sensors)for(const key of choiceKeys)if(typeof saved[s.pid]?.[key]==='boolean')result[s.pid][key]=saved[s.pid][key];
 }catch{preferencesStorageError=true;}
 return result;
}
let prefs=loadPrefs();
function savePrefs(){try{localStorage.setItem(preferenceKey,JSON.stringify(prefs));preferencesStorageError=false;}catch{preferencesStorageError=true;}}

let mode='off',adapter=null,generation=0,supported=new Set(),known=false,detail='Park safely. Plug in the adapter, turn on ignition, and close other OBD apps.',scanRequested=false,scanActive=false,codeResults=[],demoTimer=null,demoPhase=0,demoSequence=null,demoMisfires=[0,0,0,0],fuelStatus=null,mil=null,priorRPM=null,currentLog=null,wakeLock=null,storageError='',db=null;
let sessionTask=Promise.resolve();
function escape(v){return String(v).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));}
function fresh(pid,maxAge=pid===0x0c||pid===0x0d?5:18){const r=readings.get(pid);return r&&Date.now()-r.t<=maxAge*1000&&(mode==='live'||mode==='demo')?r.v:null;}
const stationary=()=>fresh(0x0d,5)===0, moving=()=>{let v=fresh(0x0d,5);return v!==null&&v>0;};
const active=()=>mode==='live'||mode==='demo';
const available=pid=>!known||supported.has(pid);
const settingsLocked=()=>!!currentLog||mode==='connecting'||(mode==='live'&&!stationary());
const recordPids=()=>sensors.filter(s=>available(s.pid)&&prefs[s.pid].record).map(s=>s.pid);
const requested=pid=>featuredPids.has(pid)||prefs[pid].monitor||prefs[pid].graph||!!currentLog?.recordPids.includes(pid);
function setChoice(pid,key,value){
 if(settingsLocked()||!available(pid)||!byPid.has(pid)||!choiceKeys.includes(key))return;
 prefs[pid][key]=!!value;if(key==='graph'&&!value)graphTrends.delete(pid);savePrefs();render();
}
function selectColumn(key,value){
 if(settingsLocked()||!choiceKeys.includes(key))return;
 for(const sensor of sensors)if(available(sensor.pid)){
  prefs[sensor.pid][key]=!!value;if(key==='graph'&&!value)graphTrends.delete(sensor.pid);
 }
 savePrefs();render();
}
function resetPrefs(){
 if(settingsLocked())return;
 prefs=defaults();graphTrends.clear();savePrefs();render();
}
function format(v,s){if(v===null)return '—';return ((s.pid===0x06||s.pid===0x07)&&v>0?'+':'')+v.toFixed(s.digits);}
function observe(title,description,cooldown=0){
 const now=Date.now();if(cooldowns.has(title)&&now-cooldowns.get(title)<cooldown*1000)return;
 cooldowns.set(title,now);events.unshift({title,description,t:now});if(events.length>100)events.pop();append('event',title,description);renderEvents();
}
function receive(pid,v){
 const s=byPid.get(pid),t=Date.now();if(!s||!Number.isFinite(v))return;
 readings.set(pid,{v,t});
 if(currentLog?.recordPids.includes(pid))append('reading',s.name,v.toFixed(3),s.unit);
 if(prefs[pid].graph){
  const history=graphTrends.get(pid)||[];history.push({t,v});
  while(history.length&&(history[0].t<t-65000||history.length>300))history.shift();
  graphTrends.set(pid,history);
 }
 if(pid===0x0c){
  if(priorRPM&&t-priorRPM.t<5000&&priorRPM.v>50&&v<=50)observe('Engine stopped','RPM changed from '+Math.round(priorRPM.v)+' to '+Math.round(v)+'. Possible stall or intentional shutdown; verify context.',10);
  if(v>50&&v<500&&stationary())observe('Very low idle','Reported engine speed below 500 RPM near a stop.',20);
  priorRPM={t,v};
 }
 if(pid===0x05&&v>=235)observe('High coolant reading','Reported '+Math.round(v)+' °F. Follow factory warnings; if overheating, stop safely.',60);
 if(pid===0x06&&Math.abs(v)>=20&&fuelStatus?.closed&&t-fuelStatus.t<15000)observe('Large fuel correction','Immediate fuel correction exceeded 20% in closed loop. Investigate in context; not a diagnosis.',45);
}
function resetData(){readings.clear();graphTrends.clear();events.length=0;cooldowns.clear();supported=new Set();known=false;fuelStatus=null;mil=null;priorRPM=null;codeResults=[];scanActive=false;scanRequested=false;storageError='';renderEvents();renderCodes();}
function disconnect(reason='Disconnected. Reconnect while safely parked.'){
 if(currentLog){append('event','Capture ended',reason);stopLog();}
 generation++;if(adapter){adapter.close();adapter=null;}if(demoTimer){clearInterval(demoTimer);demoTimer=null;}
 mode='off';known=false;supported.clear();readings.clear();graphTrends.clear();priorRPM=null;fuelStatus=null;mil=null;scanRequested=false;scanActive=false;demoSequence=null;detail=reason;render();
}
async function connect(){
 if(mode!=='off')return;resetData();const token=++generation;mode='connecting';detail='Choose your OBDLink CX. Allow Nearby devices and accept Bluetooth pairing if prompted.';render();
 try{
  adapter=new (native?NativeCX:CX)(()=>{if(token===generation)disconnect('Bluetooth link lost. Missing readings are not evidence of an engine stall.');});
  await adapter.selectAndConnect();
  if(token!==generation)return;
  detail='Connected to Bluetooth. Initializing read-only OBD-II and checking supported sensors.';render();
  supported=await adapter.init();
  if(token!==generation)return;
  if(!supported.has(0x0c))throw Error('Engine speed is not supported or not detected. Cannot monitor stalls.');
  detail='Checking which standard per-cylinder misfire monitors the ECU advertises.';render();
  const mode06=mode06Support(await adapter.send('06A0'));
  if(token!==generation)return;
  if(mode06)for(const pid of mode06)if(byPid.has(pid))supported.add(pid);
  known=true;
  mode='live';detail='Read-only OBD-II connected. Configure display and recording in Sensors.';observe('Live connection','CX connected to standard OBD-II.');render();poll(token);
 }catch(e){if(token===generation)disconnect(e?.name==='NotFoundError'?'No adapter selected. Try again with the ignition on and other OBD apps closed.':String(e.message||e));}
}
async function pollSensor(pid){const s=byPid.get(pid),raw=await adapter.send(commandFor(pid)),v=decodeSensor(raw,s);if(v!==null)receive(pid,v);else if(s.source==='mode06')readings.delete(pid);}
async function poll(token){
 let i=0;const fast=[0x0d,0x0c].filter(p=>supported.has(p)),lastQuery=new Map();
 const supporting=sensors.filter(s=>!featuredPids.has(s.pid)&&supported.has(s.pid)).map(s=>s.pid);
 try{
  while(token===generation&&mode==='live'){
   for(const p of fast){if(token!==generation)return;await pollSensor(p);}
   if(token!==generation)return;
   if(scanRequested){scanRequested=false;await scanLive(token);}
   if(token!==generation)return;
   // Prioritize RPM/speed for internal safety; rotate other selected sensors fairly.
   // Record-only sensors are included while capturing, even when never displayed.
   const eligible=supporting.filter(p=>requested(p)&&(byPid.get(p).source!=='mode06'||Date.now()-(lastQuery.get(p)||0)>=4000)).sort((a,b)=>(lastQuery.get(a)||0)-(lastQuery.get(b)||0));
   if(eligible.length){const pid=eligible[0];lastQuery.set(pid,Date.now());await pollSensor(pid);}
   if(token!==generation)return;
   if(i%6===0&&supported.has(0x03)){const b=pidData(await adapter.send('0103'),0x03);fuelStatus=b?{closed:b[0]===2,t:Date.now()}:null;}
   if(i%9===0&&supported.has(0x01)){const b=pidData(await adapter.send('0101'),0x01);mil=b?{on:!!(b[0]&128),t:Date.now()}:null;}
   i++;render();await sleep(85);
  }
 }catch(e){if(token===generation)disconnect('Polling stopped: '+e.message);}
}
async function scanLive(token){
 if(!stationary()){scanActive=false;observe('Scan skipped','Stationary speed was not confirmed.');render();return;}
 scanActive=true;codeResults=[];renderCodes();render();
 for(const [cmd,service,label] of [['03',0x43,'Stored'],['07',0x47,'Pending'],['0A',0x4a,'Permanent']]){
  if(token!==generation)return;
  await pollSensor(0x0d);
  if(token!==generation)return;
  if(!stationary()){observe('Scan stopped','Stationary speed was no longer confirmed.');break;}
  const raw=await adapter.send(cmd);const parsed=decodeDTC(raw,service);codeResults.push({...parsed,label,raw});append('code_scan',label,raw.replace(/[\r\n]+/g,' '),'raw');renderCodes();
 }
 if(token===generation){scanActive=false;observe('Code scan finished','Review decoded generic codes and raw replies. This is not a full MINI module scan.');render();}
}
function scan(){
 if(!stationary()||scanActive||scanRequested)return;
 if(mode==='live'){scanRequested=true;render();}
 if(mode==='demo'){codeResults=[{label:'Stored',codes:['P0171'],valid:true,raw:'43 01 01 71'},{label:'Pending',codes:[],valid:true,raw:'47 00'}];renderCodes();observe('Demo fault scan','Fictional P0171 only. It is not your MINI’s fault code.');}
}
function startDemo(){
 if(mode!=='off')return;resetData();++generation;mode='demo';known=true;supported=new Set(sensors.map(x=>x.pid));detail='Simulated data only. No connection to your vehicle.';demoPhase=0;demoSequence=null;demoMisfires=[0,0,0,0];demoStep();demoTimer=setInterval(demoStep,700);render();
}
function demoStep(){
 if(mode!=='demo')return;
 demoPhase++;let rpm=740+Math.round(Math.sin(demoPhase*.7)*25),rail=735,trim=3,volt=14.1;
 if(demoSequence!==null){
   const p=++demoSequence;
   if(p<=4){rpm=740-p*90;rail=735-p*50;trim=5+p*4;demoMisfires[1]+=p;}
   else if(p<=7){rpm=0;rail=370;trim=22;volt=12.3;}
   else{demoSequence=null;observe('Demo restart','Simulation returned to idle.');}
 }
 fuelStatus={closed:true,t:Date.now()};mil={on:false,t:Date.now()};
 receive(0x0d,0);receive(0x0c,rpm);
 for(const [p,v] of [[0x05,198],[0x23,rail],[0x06,trim],[0x07,8],[0x42,volt],[0x0b,8.2],[0x04,23],[0x11,13],[0x0e,8],[0x0f,95],[0x0a,72],[0x2f,42],...demoMisfires.map((v,i)=>[0x1a2+i,v])])if(requested(p))receive(p,v);
 render();
}
function append(type,name,value,unit=''){
 if(!currentLog)return;
 currentLog.rows.push([new Date().toISOString(),currentLog.source,type,name,String(value),unit]);
 if(currentLog.rows.length>=100000){storageError='Recording reached 100,000 rows and ended. Download the log and start a new session.';stopLog();}
}
function openDB(){
 return new Promise((resolve,reject)=>{const req=indexedDB.open('mini-monitor-local',1);req.onupgradeneeded=()=>req.result.createObjectStore('sessions',{keyPath:'id'});req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
}
function putLocal(s){
 if(!db)return Promise.reject(Error('Local browser storage is unavailable.'));
 const record={id:s.id,name:s.name,source:s.source,started:s.started,finished:s.finished,rows:s.rows.slice()};
 return new Promise((resolve,reject)=>{const tx=db.transaction('sessions','readwrite');tx.objectStore('sessions').put(record);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Storage aborted.'));});
}
function persist(s){
 sessionTask=sessionTask.catch(()=>{}).then(()=>putLocal(s)).catch(()=>{storageError='Local storage could not save the log. Download it before closing this page.';render();});
 return sessionTask;
}
async function readSaved(){
 if(!db)return [];
 return new Promise(resolve=>{const req=db.transaction('sessions','readonly').objectStore('sessions').getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>resolve([]);});
}
async function startLog(){
 const selected=recordPids();
 if(currentLog||!stationary()||!active()||!selected.length)return;
 storageError='';const started=Date.now(),source=mode.toUpperCase();currentLog={id:String(started)+'-'+Math.random().toString(36).slice(2,7),name:source+'-MINI-'+new Date(started).toISOString().replaceAll(':','-')+'.csv',source,started,finished:null,rows:[],recordPids:selected};
 append('session','Recording started','2013 MINI Cooper Clubman S; standard OBD-II Modes 01/06; Mode 06 counts may reflect last/current cycle');
 append('session','Selected sensors',selected.map(pid=>byPid.get(pid).name+' ('+byPid.get(pid).unit+')').join('; '));
 persist(currentLog);render();
 if(native){window.NativeMini.keepAwake(true);}
 else if('wakeLock' in navigator){try{const lock=await navigator.wakeLock.request('screen');if(!currentLog)lock.release();else wakeLock=lock;}catch{storageError='Screen wake lock unavailable. Keep MINI Monitor visible and the screen awake.';render();}}
 else {storageError='Screen wake lock unavailable. Keep MINI Monitor visible and the screen awake.';render();}
}
function stopLog(){
 if(!currentLog)return;const s=currentLog;currentLog=null;s.rows.push([new Date().toISOString(),s.source,'session','Recording ended','','']);s.finished=Date.now();completed.set(s.id,s);persist(s).then(renderLogs);if(native)window.NativeMini.keepAwake(false);if(wakeLock){wakeLock.release().catch(()=>{});wakeLock=null;}render();renderLogs();
}
async function renderLogs(){
 const saved=new Map((await readSaved()).map(s=>[s.id,s]));for(const [id,s] of completed)saved.set(id,s);
 const list=[...saved.values()].filter(s=>s.id!==currentLog?.id).sort((a,b)=>b.started-a.started);
 const root=$('#loglist');root.className='';root.innerHTML=list.length?list.map(s=>'<div class="logline"><div><strong>'+escape(s.name)+'</strong><p class="small">'+s.rows.length+' rows · '+(s.finished?'Completed':'Recovered partial session')+'</p></div><button class="btn alt" data-id="'+escape(s.id)+'" '+(moving()?'disabled':'')+'>CSV</button></div>').join(''):'<p class="empty">No completed recordings. Start and stop a session from Monitor.</p>';
 root.querySelectorAll('[data-id]').forEach(b=>b.onclick=()=>{if(moving())return;const s=saved.get(b.dataset.id);if(!s)return;const csv=[['timestamp_utc','source','type','parameter','value','unit'],...s.rows].map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(',')).join('\n');if(native){window.NativeMini.saveCsv(s.name,csv);return;}const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.download=s.name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);});
}
function renderEvents(){
 $('#events').innerHTML=events.length?events.slice(0,12).map(e=>'<div class="event"><time>'+new Date(e.t).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',second:'2-digit'})+'</time><div><b>'+escape(e.title)+'</b><p>'+escape(e.description)+'</p></div></div>').join(''):'<p class="small">No observations yet.</p>';
}
function renderCodes(){
 $('#results').innerHTML=codeResults.length?codeResults.map(r=>'<div class="event"><div><b>'+escape(r.label)+'</b>'+(r.codes.length?r.codes.map(c=>'<p class="code">'+escape(c)+'</p><p>'+escape(meanings[c]||'Code recorded. Exact MINI interpretation needs verification.')+'</p>').join(''):'<p>'+ (r.valid?'No codes decoded in complete generic response.':'No complete valid reply; status unknown.')+'</p>')+'<details><summary>Raw adapter reply</summary><pre class="code-raw">'+escape(r.raw)+'</pre></details></div></div>').join(''):'No scan performed.';
}
function sensorNote(pid){
 const v=fresh(pid),counter=byPid.get(pid).source==='mode06';
 return v!==null?(mode==='demo'?'Simulated':counter?'ECU cycle result':'Received'):known&&!supported.has(pid)?(counter?'Monitor not reported':'Not supported'):mode==='live'?(counter?'Count awaiting / not reported':'Awaiting / stale'):'Not connected';
}
function metric(pid){
 const s=byPid.get(pid),v=fresh(pid);
 return '<div class="metric"><p class="label">'+escape(s.name)+'</p><div class="num">'+format(v,s)+'<span class="unit">'+escape(s.unit)+'</span></div><p class="received '+(v===null?'off':'')+'">'+sensorNote(pid)+'</p></div>';
}
function graphCard(pid){
 const s=byPid.get(pid),now=Date.now(),points=(graphTrends.get(pid)||[]).filter(p=>now-p.t<=60000);
 const header='<div class="chart-header"><strong>'+escape(s.name)+'</strong><span>'+escape(s.unit)+'</span></div>';
 if(!active()||!available(pid)||!points.length)return '<div class="chart-card">'+header+'<div class="chart-unavailable">'+(known&&!available(pid)?(s.source==='mode06'?'Monitor not reported':'Not supported by vehicle'):active()?(s.source==='mode06'?'Waiting for ECU cycle count':'Waiting for sampled data'):'Connect or start demo to see live data')+'</div><div class="chart-foot"><span>60 seconds ago</span><span>Now</span></div></div>';
 // Include the full measured range, including negative trim/timing. A constant reading
 // still gets a nonzero axis. Draw no lines across long gaps or missing samples.
 let low=Math.min(...points.map(x=>x.v)),high=Math.max(...points.map(x=>x.v));
 if(pid===0x0c){low=Math.min(0,low);high=Math.max(1500,high);}
 else if(pid===0x0d){low=0;high=Math.max(10,high);}
 else{const padding=Math.max((high-low)*0.12,Math.abs(low)*0.015,Math.abs(high)*0.015,s.digits?0.5:1);low-=padding;high+=padding;}
 if(high<=low)high=low+1;
 const x0=44,x1=349,y0=9,y1=105,atX=t=>x0+(x1-x0)*Math.max(0,Math.min(1,1-(now-t)/60000)),
 atY=v=>y1-(y1-y0)*(v-low)/(high-low),number=v=>v.toFixed(s.digits);
 let d='',previous=null;
 for(const point of points){const gap=featuredPids.has(pid)?5000:18000;
   d+=(previous&&point.t-previous.t<=gap?' L':' M')+atX(point.t).toFixed(2)+' '+atY(point.v).toFixed(2);previous=point;}
 const latest=points[points.length-1],current=fresh(pid)!==null&&now-latest.t<=(featuredPids.has(pid)?5000:18000);
 const tickValues=[high,(high+low)/2,low];
 const tickLines=tickValues.map(v=>'<path d="M'+x0+' '+atY(v)+' H'+x1+'" stroke="#334456" stroke-dasharray="4 5" fill="none"/><text x="'+(x0-5)+'" y="'+(atY(v)+3.5)+'" text-anchor="end" fill="#a0b1c2" font-size="10">'+number(v)+'</text>').join('');
 const label=(s.name+' over last 60 seconds, '+s.unit+'; '+(current?'latest sample received':'latest sample stale'));
 return '<div class="chart-card">'+header+'<div class="chart-plot"><svg viewBox="0 0 360 118" role="img" aria-label="'+escape(label)+'" preserveAspectRatio="none">'+tickLines+'<path d="'+d+'" fill="none" stroke="#63e0c7" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'+(current?'<circle cx="'+atX(latest.t).toFixed(2)+'" cy="'+atY(latest.v).toFixed(2)+'" r="2.5" fill="#63e0c7"/>':'')+'</svg></div><div class="chart-foot"><span>60 seconds ago</span><span>'+(current?'Now · '+(mode==='demo'?'simulated':s.source==='mode06'?'ECU cycle result':'live'):'No recent sample')+'</span></div></div>';
}
function renderDashboard(){
 const rpmSelected=available(0x0c)&&prefs[0x0c].monitor,speedSelected=available(0x0d)&&prefs[0x0d].monitor,showFeatured=rpmSelected||speedSelected;
 $('#featured').hidden=!showFeatured;$('#featured').classList.toggle('one',rpmSelected!==speedSelected);
 $('#rpmTile').hidden=!rpmSelected;$('#speedTile').hidden=!speedSelected;
 for(const [pid,id] of [[0x0c,'rpm'],[0x0d,'speed']]){
  const value=fresh(pid),s=byPid.get(pid);
  $('#'+id).innerHTML=format(value,s)+' <span>'+s.unit+'</span>';
  $('#'+id+'Note').textContent=sensorNote(pid);$('#'+id+'Note').classList.toggle('off',value===null);
 }
 const monitored=sensors.filter(s=>available(s.pid)&&prefs[s.pid].monitor&&!featuredPids.has(s.pid));
 $('#metrics').hidden=!monitored.length;$('#metrics').innerHTML=monitored.map(s=>metric(s.pid)).join('');
 $('#emptyMonitor').hidden=showFeatured||monitored.length>0;
 const graphed=sensors.filter(s=>available(s.pid)&&prefs[s.pid].graph);
 $('#graphs').hidden=!graphed.length;$('#graphs').innerHTML=graphed.map(s=>graphCard(s.pid)).join('');
 $('#emptyGraphs').hidden=graphed.length>0;
}
function initSettings(){
 $('#sensorRows').innerHTML=sensors.map(s=>'<tr class="sensor-row" id="sensorRow'+s.pid+'"><th class="sensor-name" scope="row"><strong>'+escape(s.name)+'</strong><small id="sensorSupport'+s.pid+'">'+escape(s.unit)+'</small></th>'+choiceKeys.map(key=>'<td><label class="check-area"><input type="checkbox" id="sensor-'+s.pid+'-'+key+'" aria-label="'+escape(s.name+' — '+key)+'"></label></td>').join('')+'</tr>').join('');
 for(const s of sensors)for(const key of choiceKeys){
  const box=$('#sensor-'+s.pid+'-'+key);
  box.onchange=()=>setChoice(s.pid,key,box.checked);
 }
 for(const key of choiceKeys){const box=$('#all'+key[0].toUpperCase()+key.slice(1));box.onchange=()=>selectColumn(key,box.checked);}
 $('#resetSensors').onclick=resetPrefs;
}
function renderSettings(){
 const locked=settingsLocked(),eligible=sensors.filter(s=>available(s.pid));
 for(const s of sensors){
  const compatible=available(s.pid),support=$('#sensorSupport'+s.pid);
  $('#sensorRow'+s.pid).classList.toggle('unavailable',!compatible);
  support.textContent=s.unit+' · '+(known?(compatible?(mode==='demo'?'Demo available':s.source==='mode06'?(fresh(s.pid)!==null?'Cycle count received':'Monitor advertised; count unverified'):'Supported'):(s.source==='mode06'?'Monitor not reported':'Not supported')):'Support unverified');
  support.classList.toggle('supported',known&&compatible);
  for(const key of choiceKeys){const box=$('#sensor-'+s.pid+'-'+key);box.checked=prefs[s.pid][key];box.disabled=locked||!compatible;}
 }
 for(const key of choiceKeys){
  const box=$('#all'+key[0].toUpperCase()+key.slice(1)),n=eligible.filter(s=>prefs[s.pid][key]).length;
  box.checked=eligible.length>0&&n===eligible.length;box.indeterminate=n>0&&n<eligible.length;box.disabled=locked||!eligible.length;
 }
 $('#resetSensors').disabled=locked;
 const counts=choiceKeys.map(k=>eligible.filter(s=>prefs[s.pid][k]).length);
 $('#sensorStatus').textContent=(known?eligible.length+' of '+sensors.length+' readings available to query':sensors.length+' configured readings · connect to verify support')+' · '+counts[0]+' monitor / '+counts[1]+' graph / '+counts[2]+' record'+(locked?(currentLog?' · Stop recording to change settings.':' · Park to edit settings.'):preferencesStorageError?' · Could not save preferences; changes are temporary.':'');
}
function render(){
 const active=mode==='live'||mode==='demo',rp=fresh(0x0c),sp=fresh(0x0d),badge=$('#modeBadge'),record=$('#record');
 badge.textContent=mode==='live'?'LIVE OBD-II':mode==='demo'?'SIMULATED DATA':mode==='connecting'?'CONNECTING':'DISCONNECTED';
 badge.className='sim '+(mode==='live'?'live':mode==='demo'?'':'off');
 $('#connection').textContent=mode==='live'?(rp!==null?'CONNECTED':'AWAITING DATA'):mode==='demo'?'DEMO ACTIVE':mode==='connecting'?'CONNECTING':'OFFLINE';
 $('#setupTitle').textContent=mode==='live'?'OBDLink CX connected':mode==='demo'?'Simulation mode':mode==='connecting'?'Connecting to CX':'Connect your OBDLink CX';
 $('#setupText').textContent=detail;$('#connect').classList.toggle('is-hidden',mode!=='off');$('#demo').classList.toggle('is-hidden',mode!=='off');$('#disconnect').classList.toggle('is-hidden',mode==='off');$('#disconnect').textContent=mode==='connecting'?'Cancel':'Disconnect';$('#disconnect').disabled=moving();
 renderDashboard();renderSettings();
 const status=$('#status');status.classList.toggle('warn',rp!==null&&rp<500);status.classList.toggle('off',rp===null);
 $('#statusTitle').textContent=rp===null?(active?'Awaiting live engine data':'Awaiting connection'):rp<=50?'Engine not turning':rp<500?'Very low engine speed':'Engine speed received';
 $('#statusText').textContent=rp===null?(active?'No fresh RPM reading. Missing data is not a stall.':'Connect the CX, or try the simulated dashboard.'):rp<=50?'Possible stall or intentional shutdown. Verify context.':rp<500?'Low engine speed may precede a stall.':mode==='demo'?'Fictional readings only.':mil?.on&&Date.now()-mil.t<30000?'Malfunction indicator reported ON.':'Reading is live; not a health guarantee.';
 const elapsed=currentLog?Math.floor((Date.now()-currentLog.started)/1000):0;$('#recstate').textContent=currentLog?'● RECORDING '+String(Math.floor(elapsed/60)).padStart(2,'0')+':'+String(elapsed%60).padStart(2,'0'):'Not recording';
 record.textContent=currentLog?'Stop recording':'Start recording';record.classList.toggle('red',!!currentLog);record.disabled=currentLog?moving():!active||!stationary()||!recordPids().length;
 $('#scan').disabled=!active||!stationary()||scanRequested||scanActive;$('#scan').textContent=scanRequested||scanActive?'Reading codes…':mode==='demo'?'Read simulated codes':'Read fault codes';
 $('#simulate').classList.toggle('is-hidden',mode!=='demo');$('#simulate').disabled=demoSequence!==null;
 $('#actionNote').textContent=storageError||(moving()?'Controls paused while road speed is above zero. No interaction while moving.':currentLog?'Writing a local CSV session. Keep MINI Monitor visible and screen awake.':stationary()?(recordPids().length?'Ready to record '+recordPids().length+' selected sensor'+(recordPids().length===1?'':'s')+'. Data is saved locally.':'Select at least one available Record sensor from Sensors.'):'Recording starts only with a fresh zero road speed. No interaction while driving.');
 $('#editSensors').disabled=settingsLocked();
}
$('#connect').onclick=connect;$('#demo').onclick=startDemo;$('#disconnect').onclick=()=>disconnect();$('#record').onclick=()=>currentLog?(!moving()&&stopLog()):startLog();$('#simulate').onclick=()=>{if(mode==='demo'&&demoSequence===null){demoSequence=0;render();}};$('#scan').onclick=scan;
$('#explain').innerHTML=sensors.map(s=>'<div class="event"><div><b>'+s.name+'</b><p>'+s.note+'</p></div></div>').join('');
function navigate(tab){
 if(moving())return;
 document.querySelectorAll('[data-tab]').forEach(x=>x.setAttribute('aria-selected',String(x.dataset.tab===tab)));
 document.querySelectorAll('.screen').forEach(s=>s.hidden=s.id!==tab);
 if(tab==='logs')renderLogs();if(tab==='sensors')renderSettings();
}
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>navigate(b.dataset.tab));
$('#editSensors').onclick=()=>{if(!settingsLocked())navigate('sensors');};
initSettings();
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(currentLog){append('event','Capture ended','App no longer visible.');stopLog();}if(mode==='live')disconnect('App was backgrounded; live monitor stopped. Reconnect while parked.');}});
window.addEventListener('mini-native-pause',()=>{if(currentLog){append('event','Capture ended','App backgrounded.');stopLog();}if(mode==='live')disconnect('App backgrounded; live monitor stopped. Reconnect while parked.');});
window.addEventListener('pagehide',()=>{if(currentLog){append('event','Page closed','Session ended.');stopLog();}if(adapter)adapter.close();});
setInterval(()=>{render();if(currentLog)persist(currentLog);},3000);setInterval(render,700);
try{db=await openDB();}catch{storageError='Browser storage unavailable. Download recordings before closing this page.';}
if(!native&&(!navigator.bluetooth||!window.isSecureContext)){detail='Live connection requires current Chrome and a secure top-level page. Open this site in Chrome on the Galaxy S23 Ultra. Demo remains available.';}
render();renderLogs();
