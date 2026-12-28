# Changelog

## 1.0 — current development snapshot

- Android BLE connection to OBDLink CX; generic read-only OBD-II engine diagnostics.
- Demo mode, simulated stall, engine-stop observations and local CSV sessions.
- Independent Monitor, Graph and Record selections for 18 readings.
- Low-range fuel rail gauge pressure and fuel tank level, where supported.
- Separate ECU Mode 06 cycle misfire counts for cylinders 1–4, where reported.
- Fuel pump electrical/control fault-code descriptions.
- Repository packaging: Gradle 8.13, AGP 8.13.2, Java 17, GitHub Actions regression tests and debug APK build, private-data exclusions and setup instructions.

The GitHub packaging does not change the Android application ID or application source; it is not a new externally distributed or production-signed app release.
