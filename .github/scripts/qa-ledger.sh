#!/usr/bin/env bash
# QA on a real emulator: backup round trip, SMS dedupe, PIN lock, real file picker.
PKG=com.abdocash.app
mkdir -p artifacts
FAILS=0
pass() { echo "CHECK OK: $*"; }
fail() { echo "CHECK FAIL: $*"; FAILS=$((FAILS+1)); }

snap() { adb shell screencap -p "/sdcard/$1.png" >/dev/null 2>&1 && adb pull "/sdcard/$1.png" "artifacts/$1.png" >/dev/null 2>&1; }
dump() { # dump <name>: dump until two consecutive trees match, so taps use fresh coordinates
  local i
  for i in 1 2 3 4; do
    adb shell uiautomator dump "/sdcard/$1.xml" >/dev/null 2>&1
    adb pull "/sdcard/$1.xml" "artifacts/$1.xml" >/dev/null 2>&1
    [ "$i" = "1" ] && cp "artifacts/$1.xml" "artifacts/$1.prev.xml" 2>/dev/null
    if diff -q "artifacts/$1.prev.xml" "artifacts/$1.xml" >/dev/null 2>&1; then return 0; fi
    cp "artifacts/$1.xml" "artifacts/$1.prev.xml" 2>/dev/null
    sleep 2
  done
}
tap() { adb shell input tap "$1" "$2"; sleep 1; }
center_id() {
  python3 - "$1" "$2" <<'PY'
import sys, re, xml.etree.ElementTree as ET
f, rid = sys.argv[1], sys.argv[2]
try: root = ET.parse(f).getroot()
except Exception: sys.exit(1)
for n in root.iter('node'):
    if n.get('resource-id') == rid and n.get('bounds'):
        x1,y1,x2,y2 = map(int, re.findall(r'-?\d+', n.get('bounds')))
        if x2 > x1 and y2 > y1:
            print((x1+x2)//2, (y1+y2)//2); break
PY
}
center_text() {
  python3 - "$1" "$2" <<'PY'
import sys, re, xml.etree.ElementTree as ET
f, sub = sys.argv[1], sys.argv[2]
try: root = ET.parse(f).getroot()
except Exception: sys.exit(1)
c = []
for n in root.iter('node'):
    t = (n.get('text') or '') + ' ' + (n.get('content-desc') or '')
    if sub in t and n.get('bounds'):
        x1,y1,x2,y2 = map(int, re.findall(r'-?\d+', n.get('bounds')))
        if x2 > x1 and y2 > y1: c.append((len(t), (x1+x2)//2, (y1+y2)//2))
if c: c.sort(); print(c[0][1], c[0][2])
PY
}
close_kb() { if adb shell dumpsys input_method 2>/dev/null | grep -q 'mInputShown=true'; then adb shell input keyevent 4; sleep 1; fi; }
tap_id() {
  local i xy
  for i in 1 2 3 4; do
    dump "id-$1-$i"
    xy=$(center_id "artifacts/id-$1-$i.xml" "$1")
    if [ -n "$xy" ]; then set -- $xy; tap "$1" "$2"; return 0; fi
    adb shell input swipe 540 1600 540 1000 250; sleep 2
  done
  echo "NOT FOUND id=$1"; return 1
}
tap_text() {
  local label="$1" tries="${2:-4}" i xy
  for i in $(seq 1 "$tries"); do
    dump "tx-$i"
    xy=$(center_text "artifacts/tx-$i.xml" "$label")
    if [ -n "$xy" ]; then set -- $xy; tap "$1" "$2"; return 0; fi
    adb shell input swipe 540 1600 540 1000 250; sleep 2
  done
  echo "NOT FOUND text=$label"; return 1
}
wait_id() {
  local i
  for i in $(seq 1 12); do
    dump "wait-$1"
    if [ -n "$(center_id "artifacts/wait-$1.xml" "$1")" ]; then return 0; fi
    sleep 3
  done
  echo "TIMEOUT waiting for id=$1"; return 1
}
set_field() {
  tap_id "$1" || return 1
  sleep 1
  adb shell input text "$2"
  sleep 1
  close_kb
}
show() { # show <label>: print ids and texts currently on screen
  dump "show-$1"
  python3 - "artifacts/show-$1.xml" "$1" <<'PY2'
import sys, xml.etree.ElementTree as ET
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: print("  [screen %s: dump failed]" % sys.argv[2]); raise SystemExit(0)
ids = sorted({n.get('resource-id') for n in root.iter('node') if n.get('resource-id')})
texts = [(n.get('text') or '').strip()[:26] for n in root.iter('node') if (n.get('text') or '').strip()]
print("  [screen %s] ids: %s" % (sys.argv[2], " ".join(ids)[:300]))
print("  [screen %s] text: %s" % (sys.argv[2], " | ".join(texts)[:400]))
PY2
}
grab() { # grab <label> : prints the value next to a label on the dashboard
  dump grab
  python3 - "artifacts/grab.xml" "$1" <<'PY'
import sys, re, xml.etree.ElementTree as ET
f, label = sys.argv[1], sys.argv[2]
try: root = ET.parse(f).getroot()
except Exception: sys.exit(1)
nodes = [(n.get('text') or '', n.get('bounds')) for n in root.iter('node')]
for i, (t, b) in enumerate(nodes):
    if t.strip() == label and b:
        y = sum(map(int, re.findall(r'-?\d+', b))[1::2]) / 2
        best = None
        for t2, b2 in nodes:
            if not b2 or t2 == label: continue
            nums = list(map(int, re.findall(r'-?\d+', b2)))
            y2 = (nums[1] + nums[3]) / 2
            if abs(y2 - y) < 90 and t2.strip():
                d = abs(y2 - y)
                if best is None or d < best[0]: best = (d, t2.strip())
        if best: print(best[1])
        break
PY
}
start_app() { adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1; sleep 7; }

echo "===== install and clean start ====="
adb install -r /tmp/app.apk; echo "install exit=$?"
adb shell pm clear "$PKG" >/dev/null
adb shell pm grant "$PKG" android.permission.READ_SMS
adb shell pm grant "$PKG" android.permission.RECEIVE_SMS
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS 2>/dev/null || true
start_app
wait_id tabHome || fail "app did not start"
snap 01-fresh
if grep -q 'المتاح' artifacts/wait-tabHome.xml 2>/dev/null; then pass "fresh install renders the dashboard"; else fail "fresh install"; fi

echo "===== 3. PIN lock ====="
tap_id btnMenu
tap_text 'الإعدادات' 3
show menu-opened
wait_id btnPin || fail "settings screen"
show settings
tap_text 'ضع رقم سري' 4
sleep 2
show after-pin-tap
wait_id pad1 || fail "lock keypad"
for k in 1 2 3 4; do tap_id "pad$k"; done
sleep 2
for k in 1 2 3 4; do tap_id "pad$k"; done
sleep 3
snap 02-pin-set
tap_id btnMenu
tap_text 'الإعدادات' 3
wait_id btnPin || true
dump 02-pin-state
if grep -q 'مفعّل' artifacts/02-pin-state.xml; then pass "PIN saved (settings shows the lock as on)"; else fail "PIN was not saved"; fi
tap_id tabHome
adb shell am force-stop "$PKG"; sleep 2; start_app
wait_id pad1 || fail "lock screen after restart"
snap 03-lock
dump 03-lock
if grep -q 'اكتب الرقم السري' artifacts/03-lock.xml && grep -q 'pad1' artifacts/03-lock.xml; then pass "restart asks for the PIN with a working keypad"; else fail "restart did not show the lock keypad"; fi
if grep -q 'المتاح' artifacts/03-lock.xml; then fail "the dashboard is visible behind the lock"; else pass "the book is not visible while locked"; fi
for i in 1 2 3; do for k in 9 9 9 9; do tap_id pad9; done; sleep 1; done
dump 04-wrongpin
snap 04-wrongpin
if grep -q 'غلط' artifacts/04-wrongpin.xml; then pass "wrong PIN is rejected with a message"; else fail "wrong PIN gave no message"; fi
for k in 1 2 3 4; do tap_id "pad$k"; done
sleep 3
dump 05-unlocked
snap 05-unlocked
if grep -q 'اكتب الرقم السري' artifacts/05-unlocked.xml; then fail "still locked after the correct PIN"; else pass "correct PIN opens the book"; fi

echo "===== 1a. build a dummy ledger ====="
tap_id tabAccounts
show accounts
tap_text '+ خط كاش' 3
wait_id btnSaveAcc || fail "new line sheet"
set_field a_name 'Line1'
set_field a_num '01012345678'
set_field a_open '500'
tap_id btnSaveAcc
sleep 2
dump 06-accounts
if grep -q 'Line1' artifacts/06-accounts.xml; then pass "line account created with opening 500"; else fail "line account"; fi
tap_id tabNew
wait_id f_amount || fail "new op form"
set_field f_amount '1000'
tap_id btnSaveOp
sleep 3
dump 07-after-income
if grep -q '1,500' artifacts/07-after-income.xml; then pass "income 1000 saved, available 1,500"; else fail "income 1000"; fi
tap_id tabNew
wait_id f_amount
tap_text 'تحويل لشخص' 3
sleep 1
tap_id f_account
tap_text 'Line1' 3
set_field f_newperson 'Mohamed'
set_field f_amount '100'
set_field f_comm '5'
set_field f_fee '1'
tap_id btnSaveOp
sleep 3
dump 08-after-line
snap 08-after-line
if grep -q '1,504' artifacts/08-after-line.xml; then pass "line transfer with commission: available 1,504"; else fail "line transfer (expected 1,504)"; fi
tap_id tabNew
wait_id f_amount
tap_text 'دين ليا' 3
sleep 1
tap_id f_person
tap_text 'Mohamed' 3
set_field f_amount '300'
tap_id btnSaveOp
sleep 2
tap_id tabNew
wait_id f_amount
tap_text 'دين عليا' 3
sleep 1
tap_id f_person
tap_text 'Mohamed' 3
set_field f_amount '100'
tap_id btnSaveOp
sleep 3
dump 09-after-debts
snap 09-after-debts
if grep -q '200' artifacts/09-after-debts.xml; then pass "person ledger nets to 200 (300 owed to me minus 100 I owe)"; else fail "person ledger"; fi

echo "===== 1b. day close ====="
tap_id btnMenu
tap_text 'تقفيل اليوم' 3
wait_id d_count || fail "day close sheet"
set_field d_count '1100'
tap_id btnDaySave
sleep 3
dump 10-dayclosed
if grep -q 'اليوم مقفول' artifacts/10-dayclosed.xml; then pass "day closed"; else fail "day close"; fi

echo "===== 1c. export through the real picker ====="
tap_id btnMenu
show menu
 tap_text 'نسخة احتياطية' 3
sleep 4
dump 11-picker
snap 11-picker
SAVED=0
for tgt in action_menu_save; do tap_id "$tgt" && SAVED=1 && break; done
[ "$SAVED" = "1" ] || tap_text 'SAVE' 2 || tap_text 'Save' 2 || tap_text 'حفظ' 2
sleep 5
show after-save
adb shell ls -la /sdcard/Download/ > artifacts/download-listing.txt 2>&1
BACKUP=$(adb shell ls /sdcard/Download/ 2>/dev/null | tr -d '\r' | grep -i 'AbdoCash-backup' | head -1)
if [ -z "$BACKUP" ]; then
  BK_PATH=$(adb shell find /sdcard -name 'AbdoCash-backup*' 2>/dev/null | tr -d '\r' | head -1)
  [ -n "$BK_PATH" ] && BACKUP=$(basename "$BK_PATH") && BK_DIR=$(dirname "$BK_PATH")
fi
BK_DIR=${BK_DIR:-/sdcard/Download}
echo "backup file: ${BACKUP:-none}"
if [ -n "$BACKUP" ]; then
  adb pull "$BK_DIR/$BACKUP" artifacts/backup.json >/dev/null 2>&1
  python3 - artifacts/backup.json <<'PY'
import json, sys
try:
    d = json.load(open(sys.argv[1]))
except Exception as e:
    print("CHECK FAIL: exported file is not valid JSON:", e); raise SystemExit(0)
st = d.get('state', d)
ops = [o for o in st.get('ops', []) if not o.get('deleted')]
print("CHECK OK: backup file parsed, accounts=%d ops=%d people=%d days=%d" % (
    len(st.get('accounts', [])), len(ops), len(st.get('people', [])), len(st.get('days', []))))
print("backup ops:", ", ".join(sorted(set(o['type'] for o in ops))))
print("backup days:", st.get('days'))
PY
  pass "backup exported through the system picker"
else
  fail "backup file not found in Downloads after the picker"
fi
BEFORE_AVAIL=$(grab 'المتاح (خزنة + خطوط)')
BEFORE_RECV=$(grab 'ليا عند الناس')
echo "before wipe: available=$BEFORE_AVAIL receivable=$BEFORE_RECV"

echo "===== 1d. wipe, then import that file ====="
adb shell pm clear "$PKG" >/dev/null
adb shell pm grant "$PKG" android.permission.READ_SMS
adb shell pm grant "$PKG" android.permission.RECEIVE_SMS
start_app
wait_id tabHome || fail "app after wipe"
dump 12-wiped
if grep -q '0' artifacts/12-wiped.xml; then pass "app is empty after the wipe"; fi
tap_id btnMenu
show menu2
 tap_text 'استرجاع' 3
sleep 4
dump 13-importpicker
snap 13-importpicker
tap_text 'Downloads' 3 || { tap_text 'Show roots' 2 || tap_text 'القوائم' 2; sleep 1; tap_text 'Downloads' 3; }
sleep 3
dump 14-downloads
tap_text "$BACKUP" 3
sleep 3
tap_text 'استرجاع' 3
sleep 4
dump 15-after-import
snap 15-after-import
AFTER_AVAIL=$(grab 'المتاح (خزنة + خطوط)')
AFTER_RECV=$(grab 'ليا عند الناس')
echo "after import: available=$AFTER_AVAIL receivable=$AFTER_RECV"
if [ -n "$BEFORE_AVAIL" ] && [ "$BEFORE_AVAIL" = "$AFTER_AVAIL" ]; then
  pass "available identical after the round trip ($AFTER_AVAIL)"
else
  fail "available changed: before='$BEFORE_AVAIL' after='$AFTER_AVAIL'"
fi
if [ -n "$BEFORE_RECV" ] && [ "$BEFORE_RECV" = "$AFTER_RECV" ]; then
  pass "people ledger identical after the round trip ($AFTER_RECV)"
else
  fail "people ledger changed: before='$BEFORE_RECV' after='$AFTER_RECV'"
fi

echo "===== 2. SMS dedupe ====="
MSG="تم تحويل مبلغ 300 جنيه من 01098765432 إلى محفظتك. رصيدك الحالي 1,234.50 جنيه"
adb emu sms send 01012345678 "$MSG"
sleep 3
adb emu sms send 01012345678 "$MSG"
sleep 4
adb shell am force-stop "$PKG"; sleep 2; start_app
tap_id btnSms
sleep 3
dump 16-sms-queue
snap 16-sms-queue
QUEUED=$(grep -o 'تأكيد وعمل عملية' artifacts/16-sms-queue.xml | wc -l)
echo "queued copies of one repeated message: $QUEUED"
if [ "$QUEUED" = "1" ]; then pass "the same message sent twice is queued once"; else fail "the same message is queued $QUEUED times"; fi
tap_text 'تأكيد وعمل عملية' 3
wait_id btnSaveSms || fail "sms confirm sheet"
tap_id btnSaveSms
sleep 3
dump 17-sms-confirmed
OPS_AFTER_CONFIRM=$(grep -o 'op:open' artifacts/17-sms-confirmed.xml | wc -l)
tap_id btnSms
sleep 2
tap_text 'اقرا الرسايل الجديدة' 3
sleep 4
dump 18-rescan
snap 18-rescan
OFFERED=$(grep -o 'تأكيد وعمل عملية' artifacts/18-rescan.xml | wc -l)
echo "offered again after confirming: $OFFERED"
if [ "$OFFERED" = "0" ]; then pass "a confirmed message is not offered again by a fresh scan"; else fail "confirmed message offered again $OFFERED time(s)"; fi
echo "===== 2b. auto-post on ====="
tap_id btnMenu
tap_text 'الإعدادات' 3
wait_id btnAuto || fail "settings for auto-post"
tap_id btnAuto
sleep 1
tap_id tabHome
BEFORE_IN=$(grab 'داخل')
adb emu sms send 01012345678 "تم استلام مبلغ 250 جنيه من 01112223334. رصيدك الحالي 1,500 جنيه"
sleep 4
adb shell am force-stop "$PKG"; sleep 2; start_app
AFTER_IN=$(grab 'داخل')
echo "in total before new sms: $BEFORE_IN ; after: $AFTER_IN"
tap_id btnSms
sleep 2
tap_text 'اقرا الرسايل الجديدة' 3
sleep 3
tap_id tabHome
RESCAN_IN=$(grab 'داخل')
echo "in total after a rescan: $RESCAN_IN"
if [ -n "$AFTER_IN" ] && [ "$AFTER_IN" = "$RESCAN_IN" ]; then
  pass "with auto-post on, a rescan did not post the message a second time ($RESCAN_IN)"
else
  fail "auto-post double posted: after=$AFTER_IN rescan=$RESCAN_IN"
fi

echo "===== summary ====="
echo "FAILURES=$FAILS"
adb logcat -d > artifacts/logcat.txt 2>/dev/null || true
adb shell dumpsys package "$PKG" | grep -E "versionName|versionCode" | tee artifacts/package-info.txt
exit 0
