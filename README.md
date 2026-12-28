# MINI Monitor — Android

Read-only OBD-II vehicle monitoring and local CSV capture for the OBDLink CX Bluetooth LE adapter. Initially designed for diagnosing intermittent stalling on a 2013 MINI Cooper Clubman S (R55).

The Android app offers an English (USA) dashboard, a demo mode, selectable 60-second graphs, 18 configurable readings, basic generic fault-code descriptions and local trip logs. This is independent development software, not a MINI, BMW or OBDLink product.

> **Safety:** This application is for diagnostic use, not a vehicle safety system. Do not interact with a phone while driving or intentionally reproduce a stall in traffic. Use stationary testing and obtain a professional inspection for unresolved stalling.

## Build and publish

| Requirement | Pinned configuration |
|---|---|
| Android Gradle Plugin | 8.13.2 |
| Gradle | 8.13 (binary distribution) |
| Java | JDK 17 |
| Compile / target SDK | Android 35 / 34 |
| Minimum Android | API 31 (Android 12) |
| Application ID | `com.tbd3d.minimonitor` |
| Tests | Node.js 22 or compatible, no npm packages |

These settings are selected for the GitHub package; the previously working local Android Studio project can retain its existing configuration. The app source and application ID are unchanged.

### Build on GitHub

1. Create a private repository and publish the extracted files, including the hidden `.github/` directory. See [GitHub setup](docs/GITHUB_SETUP.md) for GitHub Desktop and Git commands.
2. On **Actions → Android CI**, the workflow tests the JavaScript modules and then attempts an Android debug build using JDK 17, Gradle 8.13 and SDK 35.
3. A successful run provides the **mini-monitor-debug** APK artifact and an official **gradle-wrapper-8.13** artifact for local development.

The initial archive intentionally does not contain an unverified Gradle Wrapper JAR or generated launch scripts. GitHub CI installs the pinned Gradle version, generates the official files, verifies the published wrapper JAR hash, and uploads them. This workflow is configured but has not yet run on GitHub.

### Build locally on Windows

1. Install/open Android Studio. In SDK Manager install Android SDK Platform 35, Android SDK Build-Tools 35.0.0 and Platform-Tools. Use JDK 17 for Gradle.
2. Initialize the official wrapper using **one** of these methods:
   - Download and extract the **gradle-wrapper-8.13** artifact from a successful Actions run into the project root; or
   - In PowerShell from the extracted project root, execute the included script (the script retrieves the official Gradle distribution, validates the published SHA-256, and generates/validates the wrapper):

     ```powershell
     .\scripts\Initialize-GradleWrapper.ps1
     ```

     To reuse your trusted Gradle 8.13 distribution, add `-GradleHome "C:\path\to\gradle-8.13"`. Set `-JavaHome "C:\path\to\jdk-17"` if needed. The script needs Internet for the initial download unless a trusted Gradle installation is supplied. If script execution is restricted, use the GitHub artifact or the manual method below; do not disable organization security policies.
   - If Gradle 8.13 is already available on your PATH, run the following in the project root:

     ```powershell
     gradle wrapper --gradle-version 8.13 --distribution-type bin --gradle-distribution-sha256-sum 20f1b1176237254a6fc204d8434196fa11a4cfb387567519c61556e8710aed78
     ```

   Generated `gradlew`, `gradlew.bat`, `gradle/wrapper/gradle-wrapper.jar` and `gradle/wrapper/gradle-wrapper.properties` should be committed to your repository. The official 8.13 wrapper JAR SHA-256 is `81a82aaea5abcc8ff68b3dfcb58b3c3c429378efd98e7433460610fecd7ae45f`.

3. Open this folder (the one with `settings.gradle`) in Android Studio. In Gradle settings choose the wrapper and JDK 17. Sync, build, and use **Run** on an authorized USB-connected Android phone. Or build from PowerShell:

   ```powershell
   .\gradlew.bat :app:assembleDebug
   ```

   The resulting debug APK is `app/build/outputs/apk/debug/app-debug.apk`.

**Existing app installations:** export your trip logs before updating. The Android OS requires the same signing identity for an in-place update. A debug APK built on GitHub Actions can have a different signature from your local Android Studio app. Continue building on the same trusted Windows installation when preserving existing recordings.

### Tests

From the repository root:

```sh
node test-obd.mjs
node test-native.mjs
node test-fuel-misfire.mjs
node test-sensor-settings.mjs
```

These cover OBD-II decoding, chunked bridge responses, command restrictions, per-cylinder misfire monitor parsing, independent monitor/graph/record settings, simulated stalls, persistence and CSV output. They use mocks, not real Bluetooth hardware.

**Validation:** the JavaScript tests passed during packaging. The Android SDK, Gradle and compiler were not available in the packaging environment, so the Android build and the live OBDLink CX/ECU tests must still be run.

## Sensor settings
Open the Sensors tab. The app lists the 18 implemented standard OBD-II numerical readings, with status for support reported by the connected vehicle. Before connection all can be configured; confirmed unsupported readings are excluded from the live dashboard and capture, and their settings are disabled while connected. This is not a full list of all possible standard/proprietary MINI PIDs.

- **Monitor** displays the live numeric reading on Monitor.
- **Graph** displays an independent rolling 60-second graph on Monitor.
- **Record** includes individual samples in the timestamped CSV when recording, including when Monitor and Graph are both off.
- Selections persist locally on the phone. Header checkboxes select/deselect all available readings in each column, independently. Reset defaults selects engine speed, road speed, six primary readings, the new low-range pressure and cylinder-count monitors, the engine-speed graph, and all 18 for recording. New sensor choices default to Record enabled; tank level is not selected for Monitor by default and all new Graph options default off.
- Start recording requires at least one supported Record sensor and stationary speed. Record options are held fixed during a recording, and selections cannot be changed while speed is not confirmed stationary. Session metadata records the chosen sensors; event and fault-scan rows are retained even when the related sensor is not selected for individual recording.
- RPM and road speed continue to be polled internally for stall observations and stationary safeguards. Other sensors are polled as needed for selected graphs, monitors or active recording; the connection is serial and actual sample cadence depends on the ECU response times and the number of active sensors.
- The CSV schema remains unchanged. No new native Bluetooth permissions or dependencies were added. The read-only allowlist now includes two Mode 01 and five Mode 06 commands. Existing recordings and preferences remain on the device if the development app is updated in place using the same signature and application ID. Export existing logs before upgrading as a precaution.

## Added fuel delivery and misfire readings
- Fuel pressure (low-range gauge), in psi: Mode 01 PID 0A reports generic fuel-rail gauge pressure on vehicles that advertise it. It is **not** automatically actual low-side fuel pump delivery pressure.
- Fuel tank level, in percent: Mode 01 PID 2F.
- Cylinder 1, 2, 3 and 4 misfires (cycle count): SAE Mode 06 CAN monitor IDs A2–A5, test ID 0C, unit/scaling ID 24. These are snapshots of the ECU's last/current driving-cycle misfire results, not event timestamps, instantaneous counts, or BMW rough-running values. A valid count of zero is displayed as zero; unreported or uninitialized test results remain blank. Mode 06 support is checked with 06A0; an advertised monitor does not guarantee the current-cycle count is available. Misfire samples use a minimum four-second per-cylinder query interval and share the slower serial polling queue to prioritize RPM/speed.
- Fault-code scan now includes more plain-English generic fuel pump circuit code explanations (P0230–P0232 and P0627–P062A).
- The high-pressure rail reading, fuel corrections, voltage, and RPM remain available. The app cannot claim actual low-side pressure, pump command/duty cycle, voltage at the pump, or pump current without verified MINI-specific data. If unavailable, compare with a capable MINI diagnostic tool in a separate stationary session; actual low-side fuel delivery may require a professional pressure test.
- Existing sensor choices are preserved; new ones use defaults until changed. Demo cylinder 2 increments during a fictional stall and is NOT actual vehicle data.

Tests: run `node test-sensor-settings.mjs` (mock UI, native CX and local storage), `node test-obd.mjs`, `node test-native.mjs`, and `node test-fuel-misfire.mjs`. All passed in the authoring environment. An Android build and parked physical CX/ECU check are still required.


## Test while safely parked
- Close BimmerLink and other OBD apps. Plug in CX, switch on ignition, start engine only outdoors in a safe location with parking brake applied.
- Open MINI Monitor. Grant Nearby devices permission and choose Connect CX. Select the OBDLink CX from the nearby list and accept Android pairing if prompted. Initial connection checks standard OBD-II PID support before polling.
- Compare engine RPM, speed and coolant with BimmerLink or trusted data in separate sessions. Do NOT run the apps simultaneously. Not supported or stale sensors stay blank.
- Start recording only while parked with zero speed confirmed. Keep the app visible. Backgrounding ends the capture and disconnects. Stop recording; open Trip logs > CSV and select a save destination. Upload the CSV for analysis.
- Diagnostics reads standard engine/emissions fault codes only. BimmerLink/ISTA is still needed for MINI-specific engine, transmission, VANOS, Valvetronic and requested fuel pressure. Raw replies remain visible when possible.
- Demo mode generates fictional readings. A DEMO CSV or the fictional P0171 is not evidence about the actual MINI.
- Logs are stored locally via WebView IndexedDB. If local storage fails, export before closing the app. No Internet permission is requested; the interface loads packaged assets only. A screen wake lock is requested while recording.
- Do not drive a vehicle with unresolved intermittent stalls to test the dashboard; arrange a stationary diagnostic session or professional assessment.

## Developer notes
Java Activity with local secure-origin WebView and native BluetoothGatt bridge. Commands are allow-listed to standard read-only OBD-II queries and adapter configuration. CX FFF0 service, FFF1 notification and FFF2 write. No ECU coding, clearing codes, actuator tests, cloud logging, location, or VIN. The scan filters for OBDLink names/service. Android 33+ value-bearing GATT callbacks/write overloads used with legacy fallback.

Before production use, verify permissions, pairing, interrupted connections, screen lock, timeout, unsupported PIDs, sample cadence, exact PID formulas, log export and multiple ECU replies against known tools. An engine-stopped observation can represent a normal shutdown; absence of an observation does not rule out a stall.

References:
- https://support.obdlink.com/support/solutions/articles/43000746707-obdlink-cx-adapter-notes
- https://www.obdlink.com/obd-apps/obdlink-app/
- https://www.fordtechservice.dealerconnection.com/vdirs/diagnostics/pdf/OBDSM1201_16.pdf (standard J1979 misfire result IDs, not MINI-specific availability)
- https://yabb.autonerdz.com/yabbfiles/Attachments/1979v3.pdf (standard SAE read-only PID/Mode 06 decoding and units)
- https://developer.android.com/reference/android/bluetooth/BluetoothGatt
- https://developer.android.com/reference/android/bluetooth/BluetoothGattCallback
- https://developer.android.com/build/building-cmdline

## Privacy and repository visibility

The app has no Internet permission and keeps captured readings locally. The repository includes no real trip logs, signing credentials, APK binaries, device identifiers, or local machine settings. The source retains the original vehicle model and intake mileage in the dashboard. Review those details before making a repository public, and never attach diagnostic exports or credentials to public issues.

No public/open-source license is assigned by this package. The repository owner should select a license before intentionally granting public reuse rights.

## Build references

- Gradle/AGP compatibility: https://developer.android.com/build/releases/about-agp
- Official Gradle checksums: https://gradle.org/release-checksums/
- Gradle Wrapper: https://docs.gradle.org/current/userguide/gradle_wrapper.html
- GitHub Actions Gradle setup: https://github.com/gradle/actions/blob/main/docs/setup-gradle.md
