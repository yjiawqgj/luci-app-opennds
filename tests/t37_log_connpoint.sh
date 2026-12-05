#!/bin/sh
# t37：日志「网络连接点」——无线客户端显示 SSID，不再固定 br-lan。
# 官方 get_client_interface.sh 取不到无线接口时退回 ip neigh 的 br-lan；
# cpd_event_logger.sh 改为按 MAC 反查 iw/hostapd 关联表。
. "$(dirname "$0")/lib.sh"
tmp_setup t37_connpoint

SRCDIR="$REPO/luci-app-opennds-manager/root/usr/lib/opennds"
LOGDIR="$S/logs"
mkdir -p "$LOGDIR" "$MOCK_UCI_ROOT/zone_detect/main"
printf '%s' "$LOGDIR" >"$MOCK_UCI_ROOT/zone_detect/main/log_path"

mkdir -p "$S/binz"
mock_iw() { # $1=1 有匹配终端 / 0 无匹配终端
	if [ "$1" = '1' ]; then
		sta='Station AA:BB:CC:DD:EE:01 (on phy0-ap0)
	connected time: 12 seconds'
	else
		sta=''
	fi
	cat >"$S/binz/iw" <<IW
#!/bin/sh
case "\$*" in
	dev) printf 'phy#0\n\tInterface phy0-ap0\n\t\taddr 00:11:22:33:44:55\n' ;;
	"dev phy0-ap0 info") printf 'Interface phy0-ap0\n\ttype AP\n\tssid \\\\xe4\\\\xba\\\\x92\\\\xe8\\\\x81\\\\x94\\\\xe7\\\\xbd\\\\x91\n' ;;
	"dev phy0-ap0 station dump") printf '%s\n' '$sta' ;;
esac
exit 0
IW
	chmod +x "$S/binz/iw"
}

source_logger() {
	(
		PATH="$S/binz:$PATH"
		client_zone='LocalZone:br-lan'
		set -- ndsctl_auth 'aa:bb:cc:dd:ee:01' 0 0 100 200 token cpd_exec_auth
		. "$SRCDIR/cpd_event_logger.sh" >/dev/null 2>&1
	)
}

echo "== A. 无线客户端：client_zone=br-lan，按 MAC 反查到 SSID =="
mock_iw 1
: >"$LOGDIR/cpd-events.log"
source_logger
awk -F'|' '$6 == "互联网" { found = 1 } END { exit !found }' "$LOGDIR/cpd-events.log" &&
	echo '  OK   连接点显示无线 SSID' || {
		echo '  FAIL 连接点未显示 SSID'; echo "       实际: $(cat "$LOGDIR/cpd-events.log")"; fail=1;
	}

echo "== B. 反查不到终端：保留原 br-lan =="
mock_iw 0
: >"$LOGDIR/cpd-events.log"
source_logger
awk -F'|' '$6 == "br-lan" { found = 1 } END { exit !found }' "$LOGDIR/cpd-events.log" &&
	echo '  OK   反查不到时保留 br-lan' || {
		echo '  FAIL 反查不到时连接点不对'; echo "       实际: $(cat "$LOGDIR/cpd-events.log")"; fail=1;
	}

echo "== C. 静态：回调使用连接点解析函数 =="
grep -q '_connpoint "$_mac" "$client_zone"' "$SRCDIR/cpd_event_logger.sh" &&
	echo '  OK   回调按 MAC 解析连接点' || { echo '  FAIL 回调仍直接用 client_zone'; fail=1; }

done_report
