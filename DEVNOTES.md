# Abdo Cash - developer notes

Abdo Cash is a standalone Android bookkeeping app for Egyptian mobile-wallet cash lines. It is
not a wrapper around another app: the UI, the ledger maths and the SMS parsing are all ours.
Package `com.abdocash.app`, minSdk 26, targetSdk 34.

Read this before changing anything. It records the parts that are easy to get wrong.

## 1. Architecture

The app is a single Activity hosting a WebView with our own HTML/CSS/JS. There is no Gradle
project and no framework.

```
AndroidManifest.xml            package, permissions, one activity, one SMS receiver
build.sh                       the whole build: aapt2 -> javac -> d8 -> zipalign -> apksigner
assets/index.html              the shell: header, #screen, #sheet, #lock overlay, #pad, tab bar
assets/app.css                 all styling (dark green theme, RTL)
assets/app.js                  every view, every action, the router, SMS queue, backup
assets/core.js                 the ledger: state, balances, validation, SMS parsing, day close
assets/logo.png                launcher art reused inside the app
src/com/abdocash/app/MainActivity.java   WebView setup, JavascriptInterface "ABDO", file picker,
                                         permissions, back button, Activity result plumbing
src/com/abdocash/app/Store.java          atomic JSON file store (main + rolling .bak)
src/com/abdocash/app/Lock.java           PIN (PBKDF2-HMAC-SHA256, salt, 60000 rounds) + biometric
src/com/abdocash/app/SmsParser.java      provider detection, amount/balance extraction, the SMS key
src/com/abdocash/app/SmsReader.java      reads the existing inbox for "اقرا الرسايل الجديدة"
src/com/abdocash/app/SmsReceiver.java    live SMS_RECEIVED receiver
```

How the WebView loads it: `MainActivity` enables JavaScript, registers the bridge as `ABDO`
(`web.addJavascriptInterface(new Bridge(), "ABDO")`) and loads
`file:///android_asset/index.html`. The page calls `ABDO.*` synchronously for load/save, PIN,
biometrics, backup export/import, sharing, version and app settings. Native code calls back into
the page through `window.ABDO_CB(name, payload)`; the page's `onNativeCallback` handles
`biometric`, `smsperm`, `export` and `import`.

Where the ledger maths lives: `assets/core.js` only. `accountDelta`, `accountBalance`,
`personDelta`, `personBalance`, `summary`, `dayTotals`, `opAmounts`, `validateOp`, `closeDay`,
`reopenDay`. `app.js` renders those numbers and never computes a balance of its own. If a number
looks wrong, the bug is in `core.js`.

Where SMS lives: parsing and the de-duplication key in `SmsParser.java` plus `parseSms`/`smsKeyOf`
in `core.js`; inbox reads in `SmsReader.java`; live arrivals in `SmsReceiver.java`; the queue,
the confirm sheet and auto-posting in `app.js` (`refreshSmsQueue`, `scanSms`, `autoPostQueue`).

## 2. Data model

There is no localStorage. The state is one JSON document, written by `Store.java` to
`/data/data/com.abdocash.app/files/abdocash.json`, with the previous version kept in
`abdocash.bak.json`. `Store.write` writes a temp file, fsyncs, then renames, so a crash cannot
leave a half-written book. `Store.read` falls back to the `.bak` copy.

Top-level shape (`C.newState` in `core.js`):

```js
{
  schema: 1,
  createdAt, updatedAt,              // ms timestamps
  settings: { autoPost, smsScan, lastSmsScan, commissionPct, commissionMin, ownerName },
  accounts: [ { id: 'acc-1', kind: 'cash'|'line', name, provider, number, opening, ... } ],
  people:   [ { id: 'per-1', name, phone, note, ... } ],
  ops:      [ { id: 'op-1', type, amount, accountId, toAccountId, personId, commission, fee,
                date (ms), note, deleted, ... } ],
  audit:    [ { id: 'aud-1', ts, action, ref, summary, before, after } ],
  days:     [ { key: 'YYYY-MM-DD', counted, expectedCash, diff, closedAt, note } ],
  smsSeen:  { '<sms id>': ts },
  smsKeys:  { '<dedupe key>': ts },
  counters: { op, acc, per, audit }    // id counters, never reused
}
```

`C.migrate(raw)` upgrades an older document and is the only place that should know about schema
differences. `C.seed(state)` guarantees the cash account exists. Deleting is soft: `deleted: true`
on an op, so the audit trail and the reports stay consistent.

The audit log is `state.audit`, append-only, written through `C.audit(state, action, ref, summary,
before, after)`. Nothing deletes entries; the UI shows them in سجل التعديلات.

PIN is not in that document. It lives in SharedPreferences `abdocash_lock` as
`iterations:salt:hash`, so a backup file never carries the lock.

Backup file: the whole state wrapped as `{ app: 'Abdo Cash', kind: 'backup', version, exportedAt,
state }`. Import accepts either the wrapper or a bare state, runs `C.migrate` + `C.seed`, writes an
audit entry and saves. It is lossless by construction: export serialises `state`, import replaces
`state`.

## 3. SMS de-duplication (do not regress this)

One physical SMS must produce one queue entry, and a confirmed message must never come back.

The key is `address | normalised body | 2-minute bucket`:

- `SmsParser.key(address, body, date)` in Java, called by both `SmsReader` (inbox scan) and
  `SmsReceiver` (live arrival), which stamp the result onto the item as `item.key`.
- `C.smsKeyOf(item)` in `core.js` returns `item.key` when present and otherwise recomputes the
  same key, so the JS side always agrees with Java.

`state.smsKeys` remembers every key seen, pruned to the newest 800 (`pruneSmsKeys`). It is checked
in three places:

1. `refreshSmsQueue` - when the queue is rebuilt from the receiver's file plus memory.
2. `scanSms` - a fresh inbox read skips any key already in `smsKeys`.
3. `autoPostQueue` - auto-posting skips any key already seen.

`state.smsSeen` (by raw SMS id) is kept as a second, older guard. «امسح سجل الرسايل المقروءة»
(`sms:forget`) clears `smsKeys`, `smsSeen` and `lastSmsScan` on purpose, so old messages can be
read again.

History: 1.0.0 queued by `sms-rx-<date>-<hash>` from the receiver but looked up `sms-<id>` on the
scan, so one message could be queued twice and reappear after confirmation. 1.0.1 replaced both
with the key above. If you touch either side, keep the two implementations byte-identical.

## 4. Build and release

Local build, no Gradle:

```bash
KEYSTORE_PATH=/path/abdocash-release.jks \
KEYSTORE_PASSWORD=... KEY_ALIAS=abdocash KEY_PASSWORD=... \
OUT_DIR=/tmp/build APP_VERSION_CODE=3 APP_VERSION_NAME=1.0.2 ./build.sh
```

`build.sh` picks `build-tools/34.0.0` and `platforms/android-34` from `ANDROID_SDK_ROOT`
(`/tmp/sdk` in the sandbox), compiles with JDK 17, and signs with `apksigner` when `KEYSTORE_PATH`
is set. Output: `$OUT_DIR/abdo-cash.apk`.

CI, in `.github/workflows/`:

- `build-apk.yml` - builds and uploads the signed APK. Version comes from the repo variables
  `APP_VERSION_CODE` / `APP_VERSION_NAME`; the workflow defaults are the fallback.
- `emulator-test.yml` - installs on an API 34 emulator and checks the app starts, saves an op and
  survives force-stop + restart.
- `qa-ledger.yml` - the real QA: imports a seeded book through the system file picker, exports it,
  wipes, re-imports and compares the whole dashboard, sets a PIN and goes through the lock, then
  checks SMS de-duplication. Script: `.github/scripts/qa-ledger.sh`, seed data:
  `.github/fixtures/qa-ledger.json`. It prints `CHECK OK` / `CHECK FAIL` lines; the job stays green
  even when checks fail, so read the log.

Signing: the release keystore is the repo secret `KEYSTORE_BASE64` with `KEYSTORE_PASSWORD`,
`KEY_ALIAS=abdocash`, `KEY_PASSWORD`. The same key is stored in the user's vault as
"Abdo Cash release keystore (alias abdocash, valid to 2056)". Certificate SHA-256
`97:23:03:B0:17:DA:5F:50:42:18:23:D4:02:5E:99:5B:7F:0B:98:24:16:90:F2:70:1B:3A:EC:5A:84:B6:FF:84`.

**Every release must bump `APP_VERSION_CODE`.** Android refuses to install a build over one with
the same or a lower version code, and the phone in the field has 1.0.0 (code 1) installed. Always
sign with the same key, or the update will not install and his data stays behind the old app.

## 5. What is verified, and what is not

Verified on an Android 14 emulator (1.0.2): install over the old build, dashboard, saving each
operation type, force-stop and restart, backup export through the real system file picker, wipe,
import through the picker, identical dashboard afterwards, PIN set/restart/wrong PIN/right PIN with
the book hidden behind the lock, the same SMS twice queued once, and no re-offer after confirming.

Not verified: real carrier messages from Vodafone/Etisalat/Orange/WE (the emulator injects messages
in the same shape, but they are not from the operator); fingerprint unlock (no biometric hardware
on the emulator); any Android version other than 14; behaviour on a real device's keyboard and
font rendering.

## 6. The decision that must not be reversed quietly

A parsed wallet message does **not** become a ledger entry on its own. It waits in رسايل المحافظ
until he taps «تأكيد وعمل عملية». Automatic posting happens only when he turns on «ترحيل تلقائي» in
الإعدادات, and even then only for messages the parser is confident about. This is deliberate: a
wrong guess about money is worse than one extra tap. Do not make auto-posting the default, and do
not remove the confirm step.

## 7. Where the releases stand

- `v1.0.0` - draft (was the first build he installed; its lock was broken, do not hand it out).
- `v1.0.1` - draft (fixed the double SMS queue, still had the broken PIN keypad).
- `v1.0.2` - **live**, the build he was given. versionCode 3, md5
  `e58047498f9e5e334bf171ae9e473d2b`, asset `AbdoCash-1.0.2.apk`.

Drafts keep their tag and their asset but are not on the releases page, which is the point: he
should not be able to pick an old build by himself. Publish a new build as a normal release and
leave the older ones as drafts.
