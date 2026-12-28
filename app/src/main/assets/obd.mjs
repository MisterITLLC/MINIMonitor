const u = n => n.toString(16).toUpperCase().padStart(2,'0');
const word = b => b.length >= 2 ? 256*b[0]+b[1] : NaN;
export const sensors = [
 {pid:0x0c,name:'Engine speed',unit:'rpm',digits:0,decode:b=>word(b)/4,note:'RPM is the primary indicator of the engine slowing before a stall.'},
 {pid:0x0d,name:'Road speed',unit:'mph',digits:0,decode:b=>b[0]/1.609344,note:'Road speed helps distinguish stopped or moving conditions.'},
 {pid:0x05,name:'Coolant temperature',unit:'°F',digits:0,decode:b=>(b[0]-40)*1.8+32,note:'Engine coolant temperature. Follow factory warning lights.'},
 {pid:0x23,name:'High-pressure fuel',unit:'psi',digits:0,decode:b=>word(b)*10*.145037738,note:'Actual direct-injection rail gauge pressure, not requested pressure.'},
 {pid:0x06,name:'Immediate fuel correction',unit:'%',digits:1,decode:b=>(b[0]-128)*100/128,note:'Positive means adding fuel; negative means removing fuel. Interpret in closed loop.'},
 {pid:0x07,name:'Learned fuel correction',unit:'%',digits:1,decode:b=>(b[0]-128)*100/128,note:'Fuel adjustment learned over time.'},
 {pid:0x42,name:'Engine computer voltage',unit:'V',digits:1,decode:b=>word(b)/1000,note:'Voltage reported by the engine computer.'},
 {pid:0x0b,name:'Intake manifold pressure',unit:'psi',digits:1,decode:b=>b[0]*.145037738,note:'Absolute pressure, not turbo boost.'},
 {pid:0x04,name:'Calculated engine load',unit:'%',digits:1,decode:b=>b[0]*100/255,note:'Calculated engine load percentage.'},
 {pid:0x11,name:'Throttle position',unit:'%',digits:1,decode:b=>b[0]*100/255,note:'Reported throttle plate position, not Valvetronic valve lift.'},
 {pid:0x0e,name:'Ignition timing',unit:'°',digits:1,decode:b=>b[0]/2-64,note:'Spark advance, not mechanical camshaft timing.'},
 {pid:0x0f,name:'Intake air temperature',unit:'°F',digits:0,decode:b=>(b[0]-40)*1.8+32,note:'Temperature of incoming air.'},
 {pid:0x0a,name:'Fuel pressure (low-range gauge)',unit:'psi',digits:1,decode:b=>b[0]*3*.145037738,note:'Standard OBD-II PID 0A, generic fuel-rail gauge pressure. Not a verified low-side pump measurement on this MINI; it may not be supported.'},
 {pid:0x2f,name:'Fuel tank level',unit:'%',digits:1,decode:b=>b[0]*100/255,note:'Reported tank level, useful for checking whether fuel delivery symptoms correlate with fuel level.'},
 ...[1,2,3,4].map(c=>({pid:0x1a1+c,mid:0xa1+c,source:'mode06',name:'Cylinder '+c+' misfires (cycle count)',unit:'counts',digits:0,note:'Mode 06 last/current driving-cycle count, if reported by the ECU. This is a sampled monitor result, not an instantaneous misfire event or MINI rough-running value. May lag or reset; unavailable is not zero.'}))
];
// Synthetic registry IDs above 0x100 identify Mode 06 monitor results,
// never Mode 01 PIDs. Only these explicitly registered read-only requests are allowed.
export const commandFor = p=>p>=0x100?'06'+u(p-0x100):'01'+u(p);
export function frames(raw) {
 return String(raw).toUpperCase().split(/[\r\n]+/).flatMap(row=>{
    const s=row.trim().replace(/^[0-9A-F]{1,2}:\s*/,'').replace(/[\s>]/g,'');
    if(s.length<2||s.length%2||!/^[0-9A-F]+$/.test(s))return [];
    return [s.match(/../g).map(x=>parseInt(x,16))];
 });
}
export function pidData(raw,pid){ return frames(raw).find(b=>b.length>=3&&b[0]===0x41&&b[1]===pid)?.slice(2)??null; }
export function supportMask(raw,base){
 const matching=frames(raw).filter(b=>b.length>=6&&b[0]===0x41&&b[1]===base);
 if(!matching.length)return null;
 const result=new Set();
 for(const row of matching)for(let bit=0;bit<32;bit++)if(row[2+Math.floor(bit/8)]&(1<<(7-bit%8)))result.add(base+bit+1);
 return result;
}
// Mode 06 CAN reports have a 46 service byte plus one or more nine-byte records.
// With CAF1 and headers off, ELM-compatible adapters format multiline payloads
// with a three-digit hex byte count followed by numbered continuation lines.
export function mode06Payloads(raw){
 const result=[];let group=null;
 const complete=()=>{
  if(group&&group.bytes.length===group.size)result.push(group.bytes);
  group=null;
 };
 for(const line of String(raw).toUpperCase().split(/[\r\n]+/)){
  const clean=line.trim().replace(/[\s>]/g,'');
  if(!clean)continue;
  if(/^[0-9A-F]{3}$/.test(clean)){
   complete();const size=parseInt(clean,16);
   if(size>=6&&size<=4095)group={size,bytes:[],next:0};
   continue;
  }
  const part=clean.match(/^([0-9A-F]{1,2}):((?:[0-9A-F]{2})+)$/);
  if(part){
   if(!group||parseInt(part[1],16)!==group.next){group=null;continue;}
   const bytes=part[2].match(/../g).map(x=>parseInt(x,16));
   group.bytes.push(...bytes);group.next++;
   if(group.bytes.length>group.size)group=null;
   continue;
  }
  complete();
  if(/^(?:[0-9A-F]{2})+$/.test(clean)&&clean.startsWith('46'))result.push(clean.match(/../g).map(x=>parseInt(x,16)));
 }
 complete();return result;
}
export function mode06Support(raw){
 const rows=mode06Payloads(raw).filter(b=>b.length===6&&b[0]===0x46&&b[1]===0xa0);
 if(!rows.length)return null;
 const result=new Set();
 for(const row of rows)for(let i=0;i<32;i++)if(row[2+(i>>3)]&(1<<(7-i%8)))result.add(0x1a1+i);
 return result;
}
export function decodeMisfire(raw,mid){
 const values=new Set();
 for(const b of mode06Payloads(raw)){
  if(b[0]!==0x46||b.length<10||(b.length-1)%9!==0)continue;
  for(let i=1;i+8<b.length;i+=9){
   // J1979 CAN monitor result: TID 0C = last/current cycle count;
   // unit/scaling ID 24 = unsigned count, one event per bit.
   if(b[i]!==mid||b[i+1]!==0x0c||b[i+2]!==0x24)continue;
   const value=word(b.slice(i+3,i+5)),min=word(b.slice(i+5,i+7)),max=word(b.slice(i+7,i+9));
   // All-zero result and limits can indicate an uninitialized test.
   if(value===0&&min===0&&max===0)continue;
   values.add(value);
  }
 }
 // Headers are off: do not pick arbitrarily between conflicting ECU results.
 return values.size===1?[...values][0]:null;
}
export function decodeSensor(raw,sensor){
 if(sensor.source==='mode06')return decodeMisfire(raw,sensor.mid);
 const b=pidData(raw,sensor.pid); if(!b)return null;
 const v=sensor.decode(b);return Number.isFinite(v)?v:null;
}
export function decodeDTC(raw,service){
 // CAN mode 03/07/0A count byte follows the positive response. Only decode complete groups.
 const result=new Set();let groups=[],group;
 for(const line of String(raw).split(/[\r\n]+/)){
   const row=frames(line)[0];if(!row)continue;
   if(row[0]===service){group=row.slice();groups.push(group);}
   else if(group&&/^\s*[1-9A-F][0-9A-F]?:/i.test(line)){group.push(...row);}
 }
 let complete=0,incomplete=0;
 for(const row of groups){
   if(row.length<2||row.length<2+2*row[1]){incomplete++;continue;}
   complete++;
   for(let i=0;i<row[1];i++){
     const a=row[2+2*i],b=row[3+2*i];if(!a&&!b)continue;
     result.add('PCBU'[a>>6]+((a>>4)&3).toString(16)+(a&15).toString(16)+u(b).toLowerCase());
   }
 }
 return {codes:[...result].map(x=>x.toUpperCase()).sort(),valid:complete>0&&incomplete===0};
}
export const meanings={
 P0171:'Fuel mixture too lean (Bank 1)',P0172:'Fuel mixture too rich (Bank 1)',P0300:'Random or multiple cylinder misfires',P0301:'Cylinder 1 misfire',P0302:'Cylinder 2 misfire',P0303:'Cylinder 3 misfire',P0304:'Cylinder 4 misfire',P0087:'Fuel rail pressure too low',P0230:'Fuel pump primary circuit fault',P0231:'Fuel pump secondary circuit low',P0232:'Fuel pump secondary circuit high',P0627:'Fuel pump A control circuit open',P0628:'Fuel pump A control circuit low',P0629:'Fuel pump A control circuit high',P062A:'Fuel pump A control circuit range/performance',P0191:'Fuel rail pressure sensor range/performance',P0335:'Crankshaft position sensor circuit',P0340:'Camshaft position sensor circuit',P0011:'Intake camshaft timing performance',P0014:'Exhaust camshaft timing performance',P0016:'Crankshaft / intake camshaft correlation',P0017:'Crankshaft / exhaust camshaft correlation',P0441:'Incorrect evaporative purge flow',P0742:'Torque converter clutch stuck on',P0420:'Catalyst efficiency below threshold (Bank 1)'
};
export const SERVICE='0000fff0-0000-1000-8000-00805f9b34fb';
const NOTIFY='0000fff1-0000-1000-8000-00805f9b34fb', WRITE='0000fff2-0000-1000-8000-00805f9b34fb';
const allowed=new Set(['ATZ','ATE0','ATL0','ATS0','ATH0','ATSP0','ATCAF1','0100','0120','0140','0160','0101','0103','03','07','0A','06A0',...sensors.map(s=>commandFor(s.pid))]);
export class CX {
 constructor(onLost){this.onLost=onLost;this.device=null;this.pending=null;this.closed=false;}
 async selectAndConnect(){
  if(!navigator.bluetooth||!window.isSecureContext)throw Error('Bluetooth unavailable. Open this secure page directly in current Chrome on your Samsung and allow Bluetooth.');
  this.device=await navigator.bluetooth.requestDevice({filters:[{namePrefix:'OBDLink'},{services:[SERVICE]}],optionalServices:[SERVICE]});
  if(this.closed)throw Error('Connection canceled.');
  this.device.addEventListener('gattserverdisconnected',this.disconnected=()=>{this.abort('Bluetooth connection lost.');if(!this.closed)this.onLost();});
  const gatt=await this.device.gatt.connect();
  if(this.closed){gatt.disconnect();throw Error('Connection canceled.');}
  const service=await gatt.getPrimaryService(SERVICE);
  this.rx=await service.getCharacteristic(NOTIFY);
  this.tx=await service.getCharacteristic(WRITE);
  this.rx.addEventListener('characteristicvaluechanged',this.listener=e=>this.onData(e.target.value));
  await this.rx.startNotifications();
 }
 abort(message){if(this.pending){const p=this.pending;this.pending=null;clearTimeout(p.timer);p.reject(Error(message));}}
 close(){this.closed=true;this.abort('Connection closed.');if(this.rx&&this.listener)this.rx.removeEventListener('characteristicvaluechanged',this.listener);if(this.device&&this.disconnected)this.device.removeEventListener('gattserverdisconnected',this.disconnected);if(this.device?.gatt?.connected)this.device.gatt.disconnect();}
 onData(view){
  if(!this.pending)return;
  const p=this.pending;
  p.buffer+=new TextDecoder().decode(view);
  if(p.buffer.length>32768){this.abort('Unexpected adapter response length.');return;}
  if(p.buffer.includes('>')){p.prompt=p.buffer.split('>')[0];this.finish(p);}
 }
 finish(p){if(this.pending===p&&p.written&&p.prompt!==undefined){this.pending=null;clearTimeout(p.timer);p.resolve(p.prompt);}}
 send(cmd){
  if(!allowed.has(cmd))return Promise.reject(Error('Blocked an unexpected command.'));
  if(this.closed||!this.tx||!this.device?.gatt?.connected)return Promise.reject(Error('Adapter not connected.'));
  if(this.pending)return Promise.reject(Error('OBD command already in progress.'));
  return new Promise((resolve,reject)=>{
   const p={resolve,reject,buffer:'',written:false,timer:null,prompt:undefined}; this.pending=p;
   p.timer=setTimeout(()=>{if(this.pending===p)this.abort('Timed out waiting for '+cmd+'. Reconnect while parked.');},cmd==='0100'?22000:7000);
   const data=new TextEncoder().encode(cmd+'\r');
   const write=this.tx.writeValueWithResponse?.bind(this.tx)??this.tx.writeValue.bind(this.tx);
   Promise.resolve().then(()=>write(data)).then(()=>{p.written=true;this.finish(p);}).catch(e=>{if(this.pending===p)this.abort('Bluetooth write failed: '+e.message);});
  });
 }
 async init(){
   for(const command of ['ATZ','ATE0','ATL0','ATS0','ATH0','ATSP0','ATCAF1']){
    const raw=await this.send(command);if(command!=='ATZ'&&!raw.toUpperCase().includes('OK'))throw Error('Adapter rejected '+command+'.');
   }
   let supported=new Set();
   for(const base of [0,0x20,0x40,0x60]){
    const reply=await this.send(commandFor(base)),mask=supportMask(reply,base);
    if(!mask){if(base===0)throw Error('No valid standard OBD-II response. Check ignition and vehicle connection.');break;}
    for(const p of mask)supported.add(p);
    if(!mask.has(base+32))break;
   }
   return supported;
 }
}
