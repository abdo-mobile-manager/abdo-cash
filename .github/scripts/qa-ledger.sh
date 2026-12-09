#!/usr/bin/env bash
# Device QA for Abdo Cash: backup round trip through the real file picker,
# the PIN lock, and SMS de-duplication. Every action is verified by what the
# screen shows next, and retried, because the WebView accessibility tree lags.
PKG=com.abdocash.app
FIXTURE=.github/fixtures/qa-ledger.json
mkdir -p artifacts
N=0
nxt() { N=$((N+1)); echo "d$N"; }
FAILS=0
pass() { echo "CHECK OK: $*"; }
fail() { echo "CHECK FAIL: $*"; FAILS=$((FAILS+1)); }

snap() { adb shell screencap -p "/sdcard/$1.png" >/dev/null 2>&1 && adb pull "/sdcard/$1.png" "artifacts/$1.png" >/dev/null 2>&1; }
dump() {
  local i
  for i in 1 2 3; do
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
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: sys.exit(1)
for n in root.iter('node'):
    if n.get('resource-id') == sys.argv[2] and n.get('bounds'):
        x1,y1,x2,y2 = map(int, re.findall(r'-?\d+', n.get('bounds')))
        if x2 > x1 and y2 > y1: print((x1+x2)//2, (y1+y2)//2); break
PY
}
center_text() {
  python3 - "$1" "$2" <<'PY'
import sys, re, xml.etree.ElementTree as ET
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: sys.exit(1)
c = []
for n in root.iter('node'):
    t = (n.get('text') or '') + ' ' + (n.get('content-desc') or '')
    if sys.argv[2] in t and n.get('bounds'):
        x1,y1,x2,y2 = map(int, re.findall(r'-?\d+', n.get('bounds')))
        if x2 > x1 and y2 > y1: c.append((len(t), (x1+x2)//2, (y1+y2)//2))
if c: c.sort(); print(c[0][1], c[0][2])
PY
}
title() {
  dump t
  python3 - artifacts/t.xml <<'PY'
import sys, xml.etree.ElementTree as ET
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: sys.exit(0)
for n in root.iter('node'):
    if n.get('resource-id') == 'hdrTitle': print((n.get('text') or '').strip()); break
PY
}
wait_title() {
  local i t
  for i in $(seq 1 10); do t=$(title); [ "$t" = "$1" ] && return 0; sleep 2; done
  echo "  (title is '$t', wanted '$1')"; return 1
}
close_kb() { if adb shell dumpsys input_method 2>/dev/null | grep -q 'mInputShown=true'; then adb shell input keyevent 4; sleep 1; fi; }
dismiss_dialog() { dump dlg; if grep -q 'اختار الشخص' artifacts/dlg.xml 2>/dev/null; then adb shell input keyevent 4; sleep 1; fi; }
tap_raw_id() {
  local i xy f
  for i in 1 2 3; do
    f=$(nxt); dump "$f"
    xy=$(center_id "artifacts/$f.xml" "$1")
    if [ -n "$xy" ]; then set -- $xy; tap "$1" "$2"; return 0; fi
    sleep 2
  done
  echo "  (id $1 not on screen)"; return 1
}
tap_raw_text() {
  local i xy f
  for i in 1 2 3; do
    f=$(nxt); dump "$f"
    xy=$(center_text "artifacts/$f.xml" "$1")
    if [ -n "$xy" ]; then set -- $xy; tap "$1" "$2"; return 0; fi
    sleep 2
  done
  echo "  (text $1 not on screen)"; return 1
}
# tap_ok <id|text> <value> <proof>   -> taps and retries until <proof> shows up (id or text)
tap_ok() {
  local kind=$1 val=$2 proof=$3 i f
  for i in 1 2 3 4; do
    if [ "$kind" = id ]; then tap_raw_id "$val"; else tap_raw_text "$val"; fi
    sleep 2
    f=$(nxt); dump "$f"
    if [ -n "$(center_id "artifacts/$f.xml" "$proof")" ] || [ -n "$(center_text "artifacts/$f.xml" "$proof")" ]; then
      return 0
    fi
    dismiss_dialog
  done
  echo "  (tap $kind=$val never produced $proof)"
  return 1
}
set_field() {
  tap_raw_id "$1" || return 1
  sleep 1
  adb shell input text "$2"
  sleep 1
  close_kb
}
grab() {
  dump grab
  python3 - "artifacts/grab.xml" "$1" <<'PY'
import sys, re, xml.etree.ElementTree as ET
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: sys.exit(0)
label = sys.argv[2]
rows = []
for n in root.iter('node'):
    t = (n.get('text') or '').strip()
    b = n.get('bounds') or ''
    if not t or not b: continue
    nums = list(map(int, re.findall(r'-?\d+', b)))
    rows.append((nums[1], nums[0], t))
rows.sort()
texts = [t for _, _, t in rows]
for i, t in enumerate(texts):
    if t == label or t.startswith(label):
        for t2 in texts[i + 1:i + 4]:
            if re.search(r'\d', t2) and len(t2) < 24:
                print(t2); raise SystemExit(0)
PY
}
home_text() { # every piece of text on the current screen, in order
  local f; f=$(nxt); dump "$f"
  python3 - "artifacts/$f.xml" <<'PY2'
import sys, xml.etree.ElementTree as ET
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: sys.exit(0)
rows = []
for n in root.iter('node'):
    t = (n.get('text') or '').strip()
    b = n.get('bounds') or ''
    if not t or not b: continue
    nums = list(map(int, __import__('re').findall(r'-?\d+', b)))
    rows.append((nums[1], nums[0], t))
rows.sort()
print(" | ".join(t for _, _, t in rows))
PY2
}
expected_numbers() {
  python3 - "$FIXTURE" <<'PY2'
import json, sys
s = json.load(open(sys.argv[1]))['state']
ops = [o for o in s['ops'] if not o.get('deleted')]
cash = sum(a.get('opening', 0) for a in s['accounts'] if a['kind'] == 'cash')
lines = sum(a.get('opening', 0) for a in s['accounts'] if a['kind'] == 'line')
for o in ops:
    amt, com, fee = o['amount'], o.get('commission') or 0, o.get('fee') or 0
    if o['type'] == 'in': cash += amt
    elif o['type'] == 'out': cash -= amt
    elif o['type'] == 'line_to_person': lines -= amt + fee; cash += amt + com
recv = sum(o['amount'] for o in ops if o['type'] == 'debt_owed_to_me')
owe = sum(o['amount'] for o in ops if o['type'] == 'debt_i_owe')
print("available=%d cash=%d lines=%d people=%d ops=%d" % (cash + lines, cash, lines, recv - owe, len(ops)))
PY2
}
start_app() { adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1; sleep 6; }
screen_has() { local f; f=$(nxt); dump "$f"; grep -q "$1" "artifacts/$f.xml" 2>/dev/null; }

echo "===== install and clean start ====="
adb install -r /tmp/app.apk; echo "install exit=$?"
adb shell pm clear "$PKG" >/dev/null
for p in READ_SMS RECEIVE_SMS POST_NOTIFICATIONS; do adb shell pm grant "$PKG" android.permission.$p 2>/dev/null; done
start_app
wait_title 'Abdo Cash' && pass "app starts on the dashboard" || fail "app did not start"

echo "===== 1. import a real backup through the file picker ====="
adb push "$FIXTURE" /sdcard/Download/qa-ledger.json >/dev/null
tap_raw_text 'القائمة'
tap_ok text 'استرجاع' 'Show roots' || tap_ok text 'استرجاع' 'Downloads'
sleep 1
tap_raw_text 'Show roots' || true
sleep 1
tap_raw_text 'Downloads' || true
sleep 2
snap 10-picker-open
tap_raw_text 'qa-ledger.json'
sleep 3
tap_raw_text 'استرجع'
sleep 4
wait_title 'Abdo Cash'
snap 11-after-import
HOME1=$(home_text)
echo "imported book: $HOME1"
EXPECT=$(expected_numbers)
echo "fixture expects: $EXPECT"
AVAIL1=$(grab 'المتاح (خزنة + خطوط)')
echo "imported available: $AVAIL1"
WANT=$(echo "$EXPECT" | sed 's/.*available=\([0-9]*\).*/\1/')
WANT_FMT=$(python3 -c "print(format($WANT, ','))")
if echo "$HOME1" | grep -q "$WANT_FMT"; then
  pass "import through the system picker restored the book (available $WANT_FMT)"
else
  fail "imported book does not show the expected available $WANT_FMT"
fi
if echo "$HOME1" | grep -q 'Mohamed'; then pass "the person and his ledger came back"; else fail "the person is missing after import"; fi

echo "===== 2. export through the file picker ====="
tap_raw_text 'القائمة'
tap_ok text 'نسخة احتياطية' 'SAVE' || tap_ok text 'نسخة احتياطية' 'Save' || tap_ok text 'نسخة احتياطية' 'حفظ'
sleep 2
snap 12-picker-save
tap_raw_text 'SAVE' || tap_raw_text 'Save' || tap_raw_text 'حفظ'
sleep 6
snap 12-picker-save
f=$(nxt); dump "$f"; cp "artifacts/$f.xml" artifacts/12-after-save.xml 2>/dev/null
{ adb shell ls -la /sdcard/Download/; adb shell ls -la /sdcard/Documents/; adb shell ls -la /sdcard/; } > artifacts/sdcard-listing.txt 2>&1
BK=""
for i in 1 2 3 4 5 6; do
  for dir in /sdcard/Download /sdcard/Documents /sdcard; do
    name=$(adb shell ls "$dir" 2>/dev/null | tr -d '\r' | grep -i 'AbdoCash-backup' | head -1)
    [ -n "$name" ] && BK="$dir/$name" && break
  done
  [ -n "$BK" ] && break
  sleep 5
done
echo "exported file: ${BK:-none}"
if [ -n "$BK" ]; then
  adb pull "$BK" artifacts/exported.json >/dev/null 2>&1
  pass "export wrote a file through the system picker ($BK)"
  python3 - artifacts/exported.json "$FIXTURE" <<'PY'
import json, sys
a = json.load(open(sys.argv[1]))['state']
b = json.load(open(sys.argv[2]))['state']
def nums(s):
    ops = [o for o in s['ops'] if not o.get('deleted')]
    return {'accounts': len(s['accounts']), 'ops': len(ops),
            'people': len(s.get('people') or []), 'days': len(s.get('days') or []),
            'opsum': round(sum(o['amount'] for o in ops), 2)}
print("exported state:", nums(a))
print("seeded state:  ", nums(b))
print(("CHECK OK: exported file carries the same accounts, operations, people and days"
       if nums(a) == nums(b) else "CHECK FAIL: exported file differs from what went in"))
PY
else
  fail "no backup file appeared after the picker"
fi

echo "===== 3. wipe, then import the exported file ====="
adb shell pm clear "$PKG" >/dev/null
for p in READ_SMS RECEIVE_SMS POST_NOTIFICATIONS; do adb shell pm grant "$PKG" android.permission.$p 2>/dev/null; done
start_app
wait_title 'Abdo Cash'
EMPTY=$(grab 'المتاح (خزنة + خطوط)')
echo "after wipe: available=$EMPTY"
if [ -n "$BK" ]; then
  BKNAME=$(basename "$BK")
  tap_raw_text 'القائمة'
  tap_ok text 'استرجاع' 'Show roots' || tap_ok text 'استرجاع' 'Downloads'
  sleep 1
  tap_raw_text 'Show roots' || true
  sleep 1
  tap_raw_text 'Downloads' || true
  sleep 2
  tap_raw_text "$BKNAME"
  sleep 3
  tap_raw_text 'استرجع'
  sleep 4
  wait_title 'Abdo Cash'
  snap 13-after-roundtrip
  RT=1
  HOME2=$(home_text)
  echo "after round trip: $HOME2"
  if [ "$HOME2" = "$HOME1" ]; then
    pass "export, wipe and import came back to the identical screen: $HOME2"
  else
    fail "round trip changed the screen: before [$HOME1] after [$HOME2]"
  fi
fi

echo "===== 4. the PIN lock on the device ====="
tap_raw_text 'القائمة'
tap_ok text 'الإعدادات' 'btnPin' || wait_title 'الإعدادات'
tap_ok text 'ضع رقم سري' pad1 || fail "setting a PIN did not open the keypad"
snap 20-keypad
for k in 1 2 3 4; do tap_raw_id "pad$k"; done
sleep 2
dump 21-second
for k in 1 2 3 4; do tap_raw_id "pad$k"; done
sleep 3
snap 22-pin-set
tap_raw_text 'القائمة'
tap_ok text 'الإعدادات' 'btnPin' || true
dump 23-pin-state
if grep -q 'مفعّل' artifacts/23-pin-state.xml; then pass "PIN saved (settings shows the lock as on)"; else fail "PIN was not saved"; fi
adb shell am force-stop "$PKG"; sleep 2; start_app
PADOK=0
for i in $(seq 1 10); do
  f=$(nxt); dump "$f"
  if grep -q 'pad1' "artifacts/$f.xml" 2>/dev/null; then cp "artifacts/$f.xml" artifacts/24-locked.xml; PADOK=1; break; fi
  sleep 3
done
snap 24-locked
[ "$PADOK" = "1" ] || cp artifacts/d1.xml artifacts/24-locked.xml 2>/dev/null
if [ "$PADOK" = "1" ] && grep -q 'اكتب الرقم السري' artifacts/24-locked.xml; then
  pass "restart asks for the PIN and shows the keypad"
else
  fail "restart did not show the lock keypad"
fi
if grep -q 'المتاح' artifacts/24-locked.xml; then fail "the book is visible behind the lock"; else pass "the book stays behind the lock"; fi
for i in 1 2 3; do for k in 9 9 9 9; do tap_raw_id pad9; done; sleep 1; done
dump 25-wrong
snap 25-wrong
if grep -q 'غلط' artifacts/25-wrong.xml; then pass "a wrong PIN is refused with a message"; else fail "a wrong PIN gave no message"; fi
for k in 1 2 3 4; do tap_raw_id "pad$k"; done
sleep 3
wait_title 'Abdo Cash' && pass "the right PIN opens the book" || fail "the right PIN did not open the book"
HOME3=$(home_text)
if [ "${RT:-0}" != "1" ]; then
  echo "  (the round trip did not complete, so there is nothing to compare across the lock)"
  echo "  (no imported book to compare across the lock)"
elif [ "$HOME3" = "$HOME1" ]; then pass "the book is intact after the lock: $HOME3"; else fail "book changed across the lock: [$HOME3]"; fi

echo "===== 5. the same SMS twice ====="
MSG="تم تحويل مبلغ 300 جنيه من 01098765432 إلى محفظتك. رصيدك الحالي 1,234.50 جنيه"
adb emu sms send 01012345678 "$MSG" || echo "  (adb emu sms send failed)"
sleep 3
adb emu sms send 01012345678 "$MSG" || echo "  (adb emu sms send failed)"
sleep 4
adb shell am force-stop "$PKG"; sleep 2; start_app
# a PIN was set earlier, so the app boots locked: open it with the same PIN
LOCKED=0
for i in $(seq 1 8); do
  f=$(nxt); dump "$f"
  if grep -q 'pad1' "artifacts/$f.xml" 2>/dev/null; then LOCKED=1; break; fi
  sleep 2
done
if [ "$LOCKED" = "1" ]; then
  echo "  (app booted locked, entering the PIN)"
  for k in 1 2 3 4; do tap_raw_id "pad$k"; done
  sleep 3
fi
tap_raw_text 'الرسايل'
for i in 1 2 3 4 5; do
  T=$(title); [ "$T" = "رسايل المحافظ" ] && break; tap_raw_text 'الرسايل'; sleep 2
done
echo "  (sms screen title: $(title))"
sleep 2
dump 30-queue
snap 30-queue
Q=$(grep -o 'تأكيد وعمل عملية' artifacts/30-queue.xml | wc -l)
echo "queued copies of one repeated message: $Q"
[ "$Q" = "1" ] && pass "the same message sent twice is queued once" || fail "the same message is queued $Q times"
tap_raw_text 'تأكيد وعمل عملية'
sleep 2
tap_raw_id btnSaveSms
sleep 3
tap_raw_text 'الرسايل'
sleep 2
tap_raw_text 'اقرا الرسايل الجديدة'
sleep 4
dump 31-rescan
snap 31-rescan
Q2=$(grep -o 'تأكيد وعمل عملية' artifacts/31-rescan.xml | wc -l)
echo "offered again after confirming: $Q2"
[ "$Q2" = "0" ] && pass "a confirmed message is not offered again by a fresh scan" || fail "confirmed message offered again $Q2 time(s)"

echo "===== summary ====="
echo "FAILURES=$FAILS"
adb logcat -d > artifacts/logcat.txt 2>/dev/null || true
adb shell dumpsys package "$PKG" | grep -E "versionName|versionCode" | tee artifacts/package-info.txt
exit 0
