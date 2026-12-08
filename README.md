# Abdo Cash

Bookkeeping app for an Egyptian mobile-wallet cash-line agent (خطوط كاش). Original app, built from
scratch: it is not a copy of, and shares no code, assets or branding with, any other app.

- One cash safe plus any number of cash lines (Vodafone Cash, Etisalat Cash, Orange Cash, WE Pay).
- Eight operation types: money in, money out (expense / personal / paid to a person), transfer between
  my own accounts, transfer to a person from a line with commission and provider fee, record a debt owed
  to me, record a debt I owe, collect a debt, repay a debt.
- People ledger with a running balance per person.
- Wallet SMS reading: a broadcast receiver parses incoming wallet SMS and queues them for one-tap
  confirmation; the inbox can also be scanned on demand, and a message from another phone can be pasted.
- PIN lock with PBKDF2, optional fingerprint, an append-only audit trail, day close with a cash count,
  JSON backup and restore.
- Offline only. No network permission, no accounts, no server. Data lives in the app's private storage
  and leaves only when the user exports a backup or shares a summary.

## Build

No Gradle. `build.sh` uses the Android SDK build-tools directly (aapt2, javac, d8, zipalign, apksigner)
and needs JDK 17 plus `ANDROID_SDK_ROOT` (or `ANDROID_HOME`).

```
KEYSTORE_PATH=... KEYSTORE_PASSWORD=... KEY_ALIAS=abdocash KEY_PASSWORD=... \
APP_VERSION_CODE=1 APP_VERSION_NAME=1.0.0 bash build.sh
```

The APK lands in `/tmp/build/abdo-cash.apk`. GitHub Actions builds it on every push to `main`
(`Build Abdo Cash APK`) and runs the emulator install/save/restart test (`Emulator install + save/restart test`).
