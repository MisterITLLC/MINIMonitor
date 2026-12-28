import {CX} from './obd.mjs';
export class NativeCX extends CX{
 constructor(onLost){super(onLost);this.pending=null;this.closed=false;}
 async selectAndConnect(){
  return new Promise((resolve,reject)=>{
   this.connection={resolve,reject,timer:setTimeout(()=>{this.connection=null;window.NativeMini.close();reject(Error('Bluetooth setup timed out.'));},65000)};
   window.miniNativeEvent=(kind,payload)=>this.react(kind,payload);
   window.NativeMini.connect();
  });
 }
 react(kind,value){
  if(kind==='ready'&&this.connection){clearTimeout(this.connection.timer);this.connection.resolve();this.connection=null;return;}
  if(kind==='error'||kind==='lost'){
   if(this.connection){clearTimeout(this.connection.timer);this.connection.reject(Error(value));this.connection=null;}
   else if(this.pending){this.abort(value);}
   else if(!this.closed)this.onLost();
   return;
  }
  const p=this.pending;if(!p)return;
  if(kind==='written')p.written=true;
  if(kind==='data'){p.buffer+=value;if(p.buffer.length>32768){this.abort('Unexpected response length.');return;}if(p.buffer.includes('>'))p.prompt=p.buffer.split('>')[0];}
  this.finish(p);
 }
 send(cmd){
  if(this.closed||this.pending)return Promise.reject(Error('Adapter not ready.'));
  return new Promise((resolve,reject)=>{
   const p={resolve,reject,buffer:'',written:false,timer:null,prompt:undefined};this.pending=p;
   p.timer=setTimeout(()=>{if(this.pending===p)this.abort('Timed out waiting for '+cmd+'. Reconnect while parked.');},cmd==='0100'?22000:7000);
   window.NativeMini.send(cmd);
  });
 }
 close(){this.closed=true;this.abort('Connection closed.');if(this.connection){clearTimeout(this.connection.timer);this.connection.reject(Error('Connection canceled.'));this.connection=null;}window.NativeMini.close();window.miniNativeEvent=null;}
}
