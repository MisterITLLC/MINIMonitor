package com.tbd3d.minimonitor;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

@SuppressLint("MissingPermission")
public class MainActivity extends Activity {
    private static final UUID SERVICE=UUID.fromString("0000fff0-0000-1000-8000-00805f9b34fb");
    private static final UUID RX=UUID.fromString("0000fff1-0000-1000-8000-00805f9b34fb");
    private static final UUID TX=UUID.fromString("0000fff2-0000-1000-8000-00805f9b34fb");
    private static final UUID CCCD=UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final String LOCAL="https://appassets.androidplatform.net/";
    private static final Set<String> ALLOWED=new HashSet<>(Arrays.asList(
      "ATZ","ATE0","ATL0","ATS0","ATH0","ATSP0","ATCAF1","0100","0120","0140","0160","0101","0103",
      "010C","010D","0105","0123","0106","0107","0142","010B","0104","0111","010E","010F","010A","012F","06A0","06A2","06A3","06A4","06A5","03","07","0A"));
    private final Handler main=new Handler(Looper.getMainLooper());
    private final Map<String,BluetoothDevice> found=new LinkedHashMap<>();
    private WebView web;
    private BluetoothLeScanner scanner;
    private volatile BluetoothGatt gatt;
    private BluetoothGattCharacteristic tx;
    private boolean scanning=false, ready=false, writing=false;
    private int token=0;
    private Runnable deadline;
    private String csvPending;
    private AlertDialog chooser;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        web=new WebView(this);
        web.setBackgroundColor(0xff0d141c);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.addJavascriptInterface(new Bridge(),"NativeMini");
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r) {
                Uri u=r.getUrl();
                if(!"https".equals(u.getScheme())||!"appassets.androidplatform.net".equals(u.getHost()))
                    return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
                String path=u.getPath();
                if(path==null||path.equals("/"))path="/index.html";
                // Only these packaged application assets can be loaded; no external network.
                String key=path.substring(1);
                if(!Arrays.asList("index.html","style.css","app.mjs","obd.mjs","native.mjs","manifest.webmanifest","icon-192.png","icon-512.png").contains(key))
                    return new WebResourceResponse("text/plain","UTF-8",404,"Not found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
                String mime=key.endsWith(".mjs")?"text/javascript":key.endsWith(".css")?"text/css":key.endsWith(".png")?"image/png":key.endsWith(".webmanifest")?"application/manifest+json":"text/html";
                try{return new WebResourceResponse(mime,key.endsWith(".png")?null:"UTF-8",getAssets().open(key));}
                catch(IOException e){return new WebResourceResponse("text/plain","UTF-8",404,"Not found",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
            }
        });
        setContentView(web);
        web.loadUrl(LOCAL+"index.html");
    }

    private void event(String kind,String payload){
        main.post(()->{if(web!=null)web.evaluateJavascript("window.miniNativeEvent && window.miniNativeEvent("+JSONObject.quote(kind)+","+JSONObject.quote(payload)+")",null);});
    }
    private boolean permissions(){
        return checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN)==PackageManager.PERMISSION_GRANTED&&checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED;
    }
    private void begin(){
        closeConnection();
        if(!permissions()){
            requestPermissions(new String[]{Manifest.permission.BLUETOOTH_SCAN,Manifest.permission.BLUETOOTH_CONNECT},101);
            return;
        }
        scan();
    }
    @Override public void onRequestPermissionsResult(int code,String[] perms,int[] result){
        super.onRequestPermissionsResult(code,perms,result);
        if(code==101){if(permissions())scan();else event("error","Nearby devices permission was not granted.");}
    }
    private void scan(){
        try{
            BluetoothManager bm=getSystemService(BluetoothManager.class);
            BluetoothAdapter a=bm==null?null:bm.getAdapter();
            if(a==null||!a.isEnabled()){event("error","Bluetooth is off. Enable Bluetooth in phone settings and try again.");return;}
            scanner=a.getBluetoothLeScanner();
            if(scanner==null){event("error","Bluetooth LE scanning is unavailable.");return;}
            found.clear();scanning=true;int n=++token;
            scanner.startScan(null,new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(),scanCallback);
            main.postDelayed(()->{if(n==token&&scanning)finishScan();},8000);
        }catch(Exception e){event("error","Bluetooth scan could not start: "+e.getMessage());closeConnection();}
    }
    private final ScanCallback scanCallback=new ScanCallback(){
        @Override public void onScanResult(int type,ScanResult result){
            main.post(()->{
                if(!scanning)return;
                BluetoothDevice device=result.getDevice();
                String name=device.getName();
                if(name==null&&result.getScanRecord()!=null)name=result.getScanRecord().getDeviceName();
                boolean isCX=name!=null&&name.toUpperCase(Locale.US).contains("OBDLINK");
                List<ParcelUuid> ids=result.getScanRecord()==null?null:result.getScanRecord().getServiceUuids();
                if(ids!=null&&ids.contains(new ParcelUuid(SERVICE)))isCX=true;
                if(isCX)found.put(device.getAddress(),device);
            });
        }
        @Override public void onScanFailed(int e){main.post(()->{if(scanning){closeConnection();event("error","Bluetooth scan failed ("+e+").");}});}
    };
    private void stopScanning(){if(scanning&&scanner!=null){try{scanner.stopScan(scanCallback);}catch(Exception ignored){} }scanning=false;}
    private void finishScan(){
        stopScanning();
        if(found.isEmpty()){event("error","No OBDLink CX found. Verify ignition and close other OBD apps.");return;}
        List<BluetoothDevice> devices=new ArrayList<>(found.values());
        String[] names=new String[devices.size()];
        for(int i=0;i<devices.size();i++){BluetoothDevice d=devices.get(i);names[i]=(d.getName()==null?"OBD adapter":d.getName())+"  "+d.getAddress();}
        chooser=new AlertDialog.Builder(this).setTitle("Select your OBDLink CX").setItems(names,(d,i)->{chooser=null;connect(devices.get(i));}).setNegativeButton("Cancel",(d,w)->event("error","Adapter selection canceled.")).setOnCancelListener(d->event("error","Adapter selection canceled.")).create();
        chooser.show();
    }
    private void connect(BluetoothDevice d){
        try{
            int n=++token;ready=false;writing=false;
            gatt=d.connectGatt(this,false,callback,BluetoothDevice.TRANSPORT_LE);
            deadline=()->{if(n==token&&!ready){closeConnection();event("error","CX connection or pairing timed out.");}};
            main.postDelayed(deadline,35000);
        }catch(Exception e){closeConnection();event("error","Unable to connect: "+e.getMessage());}
    }
    private final BluetoothGattCallback callback=new BluetoothGattCallback(){
        @Override public void onConnectionStateChange(BluetoothGatt g,int status,int state){
            main.post(()->{
                if(g!=gatt)return;
                if(status==BluetoothGatt.GATT_SUCCESS&&state==BluetoothProfile.STATE_CONNECTED){
                    if(!g.discoverServices())fail("Service discovery failed.");
                }else if(state==BluetoothProfile.STATE_DISCONNECTED||status!=BluetoothGatt.GATT_SUCCESS)fail("OBDLink connection closed or failed ("+status+").");
            });
        }
        @Override public void onServicesDiscovered(BluetoothGatt g,int status){
            main.post(()->{
                if(g!=gatt)return;
                BluetoothGattService service=g.getService(SERVICE);
                if(status!=BluetoothGatt.GATT_SUCCESS||service==null){fail("CX serial service unavailable.");return;}
                BluetoothGattCharacteristic input=service.getCharacteristic(RX);tx=service.getCharacteristic(TX);
                if(input==null||tx==null){fail("CX serial characteristics unavailable.");return;}
                BluetoothGattDescriptor d=input.getDescriptor(CCCD);
                if(d==null||!g.setCharacteristicNotification(input,true)){fail("CX subscription failed.");return;}
                boolean started;
                if(Build.VERSION.SDK_INT>=33){started=g.writeDescriptor(d,BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)==BluetoothStatusCodes.SUCCESS;}
                else{d.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);started=g.writeDescriptor(d);}
                if(!started)fail("Unable to subscribe to CX notifications.");
            });
        }
        @Override public void onDescriptorWrite(BluetoothGatt g,BluetoothGattDescriptor d,int status){
            main.post(()->{if(g!=gatt)return;if(status!=BluetoothGatt.GATT_SUCCESS){fail("Bluetooth notification subscription failed ("+status+").");return;}ready=true;if(deadline!=null)main.removeCallbacks(deadline);event("ready","");});
        }
        @Override public void onCharacteristicWrite(BluetoothGatt g,BluetoothGattCharacteristic c,int status){
            main.post(()->{if(g!=gatt)return;writing=false;if(status==BluetoothGatt.GATT_SUCCESS)event("written","");else fail("CX write failed ("+status+").");});
        }
        @Override public void onCharacteristicChanged(BluetoothGatt g,BluetoothGattCharacteristic c,byte[] value){
            if(g==gatt&&RX.equals(c.getUuid()))event("data",new String(value,StandardCharsets.US_ASCII));
        }
        @Override public void onCharacteristicChanged(BluetoothGatt g,BluetoothGattCharacteristic c){
            if(Build.VERSION.SDK_INT<33&&g==gatt&&RX.equals(c.getUuid())){byte[] v=c.getValue();if(v!=null)event("data",new String(v,StandardCharsets.US_ASCII));}
        }
    };
    private void send(String command){
        if(!ALLOWED.contains(command)){event("error","Blocked an unexpected command.");return;}
        if(!ready||gatt==null||tx==null||writing){event("error","Adapter not ready for command.");return;}
        try{
            writing=true;byte[] data=(command+"\r").getBytes(StandardCharsets.US_ASCII);boolean ok;
            if(Build.VERSION.SDK_INT>=33)ok=gatt.writeCharacteristic(tx,data,BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT)==BluetoothStatusCodes.SUCCESS;
            else{tx.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT);tx.setValue(data);ok=gatt.writeCharacteristic(tx);}
            if(!ok)fail("CX write could not be started.");
        }catch(Exception e){fail("Bluetooth write error: "+e.getMessage());}
    }
    private void fail(String reason){boolean wasReady=ready;closeConnection();event(wasReady?"lost":"error",reason);}
    private void closeConnection(){
        ++token;stopScanning();if(chooser!=null){chooser.dismiss();chooser=null;}
        if(deadline!=null){main.removeCallbacks(deadline);deadline=null;}
        ready=false;writing=false;tx=null;BluetoothGatt old=gatt;gatt=null;
        if(old!=null){try{old.disconnect();old.close();}catch(Exception ignored){}}
    }
    public final class Bridge {
        @JavascriptInterface public void connect(){main.post(MainActivity.this::begin);}
        @JavascriptInterface public void close(){main.post(MainActivity.this::closeConnection);}
        @JavascriptInterface public void send(String command){main.post(()->MainActivity.this.send(command));}
        @JavascriptInterface public void keepAwake(boolean yes){main.post(()->{if(yes)getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);});}
        @JavascriptInterface public void saveCsv(String name,String csv){
            main.post(()->{
                if(csvPending!=null||!name.matches("(LIVE|DEMO)-MINI-[A-Za-z0-9.:-]+\\.csv")||csv.length()>25000000){Toast.makeText(MainActivity.this,"CSV cannot be exported.",Toast.LENGTH_LONG).show();return;}
                csvPending=csv;Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT);i.setType("text/csv");i.addCategory(Intent.CATEGORY_OPENABLE);i.putExtra(Intent.EXTRA_TITLE,name);startActivityForResult(i,102);
            });
        }
    }
    @Override protected void onActivityResult(int req,int result,Intent data){
        super.onActivityResult(req,result,data);
        if(req==102){String csv=csvPending;csvPending=null;if(result==RESULT_OK&&data!=null&&data.getData()!=null&&csv!=null){
            try(OutputStream out=getContentResolver().openOutputStream(data.getData(),"w")){
                if(out==null)throw new IOException("No destination stream.");out.write(csv.getBytes(StandardCharsets.UTF_8));Toast.makeText(this,"CSV saved.",Toast.LENGTH_SHORT).show();
            }catch(IOException e){Toast.makeText(this,"Could not save CSV: "+e.getMessage(),Toast.LENGTH_LONG).show();}
        }}
    }
    @Override protected void onStop(){super.onStop();if(web!=null)web.evaluateJavascript("window.dispatchEvent(new Event('mini-native-pause'))",null);if(ready)fail("App backgrounded. Reconnect while parked.");}
    @Override protected void onDestroy(){closeConnection();getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);if(web!=null){web.removeJavascriptInterface("NativeMini");web.destroy();web=null;}super.onDestroy();}
}
