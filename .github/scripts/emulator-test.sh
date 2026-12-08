#!/usr/bin/env bash
# Installs the APK on a clean emulator, saves a record, sends a wallet SMS, force-stops the app
# and reopens it, then checks the record and the queued message are still there.
set -x
PKG=com.abdocash.app
mkdir -p artifacts

snap() { adb shell screencap -p "/sdcard/$1.png" && adb pull "/sdcard/$1.png" "artifacts/$1.png" >/dev/null; }
dump() { adb shell uiautomator dump "/sdcard/$1.xml" >/dev/null 2>&1; adb pull "/sdcard/$1.xml" "artifacts/$1.xml" >/dev/null 2>&1; }
tap() { adb shell input tap "$1" "$2"; sleep 1; }
center_of() {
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
first_input() {
  python3 - "$1" <<'PY'
import sys, re, xml.etree.ElementTree as ET
try: root = ET.parse(sys.argv[1]).getroot()
except Exception: sys.exit(1)
for n in root.iter('node'):
    if n.get('class','').endswith('EditText') and n.get('bounds'):
        x1,y1,x2,y2 = map(int, re.findall(r'-?\d+', n.get('bounds')))
        if x2 > x1 and y2 > y1:
            print((x1+x2)//2, (y1+y2)//2); break
PY
}
tap_text() {
  local label="$1" max="${2:-6}" i xy
  for i in $(seq 1 "$max"); do
    dump "tap$i"
    xy=$(center_of "artifacts/tap$i.xml" "$label")
    if [ -n "$xy" ]; then
      set -- $xy
      tap "$1" "$2"
      echo "tapped '$label' at $1,$2"
      return 0
    fi
    adb shell input swipe 540 1600 540 900 250
    sleep 2
  done
  echo "NOT FOUND: $label"
  return 1
}

wait_for_text() {
  for i in $(seq 1 15); do
    dump "$1"
    if grep -q -- "$2" "artifacts/$1.xml" 2>/dev/null; then echo "found '$2' after $i dumps"; return 0; fi
    sleep 3
  done
  echo "TIMEOUT waiting for '$2'"; return 1
}

adb logcat -c || true
echo "=== install ==="
adb install -r /tmp/app.apk; echo "install exit=$?"
adb shell pm grant "$PKG" android.permission.READ_SMS
adb shell pm grant "$PKG" android.permission.RECEIVE_SMS
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS || true
adb shell am start -n "$PKG/.MainActivity"
sleep 6
snap 01-home
# the WebView accessibility tree can be empty for the first second or two, so wait for real text
wait_for_text 01-home 'المتاح'
if grep -q 'المتاح' artifacts/01-home.xml; then echo "CHECK OK: home screen rendered"; else echo "CHECK FAIL: home screen"; fi

echo "=== add an income of 750 ==="
tap_text 'دخل' 4
wait_for_text 02-form 'حفظ العملية'
read AX AY <<< "$(first_input artifacts/02-form.xml)"
if [ -z "$AX" ]; then
  read LX LY <<< "$(center_of artifacts/02-form.xml 'المبلغ')"
  if [ -n "$LX" ]; then AX=$LX; AY=$((LY + 70)); echo "no EditText node, using the label position"; fi
fi
echo "amount input at ${AX:-none} ${AY:-none}"
[ -n "$AX" ] && tap "$AX" "$AY"
adb shell input text "750"
sleep 2
if adb shell dumpsys input_method | grep -q 'mInputShown=true'; then
  echo "keyboard is up, closing it with BACK"
  adb shell input keyevent 4
  sleep 2
fi
tap_text 'حفظ العملية' 6
sleep 3
snap 04-saved; wait_for_text 04-saved 'آخر العمليات'
if grep -q '750' artifacts/04-saved.xml && grep -q 'آخر العمليات' artifacts/04-saved.xml; then
  echo "CHECK OK: 750 saved and shown on the dashboard"
else
  echo "CHECK FAIL: amount not shown on the dashboard after save"
fi

echo "=== incoming wallet SMS ==="
adb emu sms send 01012345678 "تم تحويل مبلغ 300 جنيه من 01098765432 إلى محفظتك. رصيدك الحالي 1,234.50 جنيه"
sleep 6
snap 05-after-sms

echo "=== force-stop and reopen (data must survive) ==="
adb shell am force-stop "$PKG"
sleep 2
adb shell am start -n "$PKG/.MainActivity"
sleep 6
snap 06-after-restart; wait_for_text 06-after-restart 'المتاح'
if grep -q '750' artifacts/06-after-restart.xml; then echo "CHECK OK: 750 survived force-stop and restart"; else echo "CHECK FAIL: data lost on restart"; fi

echo "=== open the SMS tab and look for the queued message ==="
tap_text 'الرسايل' 3
sleep 3
snap 07-sms-queue; wait_for_text 07-sms-queue 'الرسايل'
if grep -q '300' artifacts/07-sms-queue.xml; then echo "CHECK OK: incoming wallet SMS parsed and queued"; else echo "CHECK FAIL: SMS not queued"; fi
if grep -q 'تأكيد' artifacts/07-sms-queue.xml; then echo "CHECK OK: confirm action offered"; fi
snap 08-final
adb shell dumpsys package "$PKG" | grep -E "versionName|versionCode|firstInstallTime|lastUpdateTime" | tee artifacts/package-info.txt
adb logcat -d > artifacts/logcat.txt || true
