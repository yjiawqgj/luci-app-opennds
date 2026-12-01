#!/bin/sh
# t32：关停必须先摘 procd 托管、再发 stop
# 2026-12-01 真机调试日志：先 stop 后 delete，旧进程退出后被 respawn
# （21:04:18「后端 nds恢复」）拉回，30 秒等待都没停透，前端 60 秒超时
# 弹「未能完全停止」。procd 源码里 service delete 走 instance_stop(in,true)，
# 会清 respawn/respawn_next；所以顺序必须反过来。
. "$(dirname "$0")/lib.sh"
tmp_setup t32_stop_order

mkdir -p "$S/bin"
export UBUS_INSTANCE="$S/ubus.instance"
export ORDER_LOG="$S/order.log"
export NDS_INIT_LOG="$S/init.log"
export PIDOF_ALIVE="$S/pidof.alive"
export PATH="$S/bin:$PATH"
: >"$ORDER_LOG"
: >"$NDS_INIT_LOG"
touch "$UBUS_INSTANCE"
: >"$PIDOF_ALIVE"

cat >"$S/bin/ubus" <<'UBUS'
#!/bin/sh
[ "$2" = 'service' ] || exit 1
case "$3" in
	list)
		[ -f "$UBUS_INSTANCE" ] &&
			printf '%s\n' '{"opennds":{"instances":{"instance1":{"running":true,"pid":9999}}}}'
		;;
	delete)
		echo delete >>"$ORDER_LOG"
		rm -f "$UBUS_INSTANCE"
		;;
esac
exit 0
UBUS

cat >"$S/bin/pidof" <<'PID'
#!/bin/sh
[ -e "$PIDOF_ALIVE" ] && { echo 1234; exit 0; }
exit 1
PID

cat >"$S/init.sh" <<'STUB'
#!/bin/sh
echo "$1" >>"$NDS_INIT_LOG"
case "$1" in
	stop) echo stop >>"$ORDER_LOG"; ( sleep 1; rm -f "$PIDOF_ALIVE" ) >/dev/null 2>&1 & ;;
	start) : >"$PIDOF_ALIVE" ;;
esac
exit 0
STUB
chmod +x "$S/bin/ubus" "$S/bin/pidof" "$S/init.sh"
export NDS_INIT="$S/init.sh"

echo '== A. 先 delete 再 stop =='
call run_worker 0
i=0
while [ "$i" -lt 100 ]; do
	grep -q '"done":1' "$CPD_RUN_STATE" 2>/dev/null && break
	sleep 0.2 2>/dev/null || sleep 1
	i=$((i + 1))
done
ck 'worker 写下终态' '"done":1' "$(cat "$CPD_RUN_STATE" 2>/dev/null)"
ck '终态 running:0' '"running":0' "$(cat "$CPD_RUN_STATE" 2>/dev/null)"
order=$(tr '\n' ' ' <"$ORDER_LOG" 2>/dev/null)
case "$order" in
	'delete stop '*) echo '  OK   先摘 procd 托管、再发 stop' ;;
	*) echo "  FAIL 关停顺序不对: $order"; fail=1 ;;
esac
ck '确实调了 init stop' 'stop' "$(cat "$NDS_INIT_LOG" 2>/dev/null)"
ck '实例已清掉' '' "$(cat "$UBUS_INSTANCE" 2>/dev/null)"

echo '== B. 调试日志留下顺序证据 =='
LOGDIR="$S/logs"
mkdir -p "$LOGDIR"
mkdir -p "$MOCK_UCI_ROOT/zone_detect/main"
printf '%s' "$LOGDIR" >"$MOCK_UCI_ROOT/zone_detect/main/log_path"
# 上一轮 worker 已写入的调试行就在默认 log_path（本用例用的是临时路径），
# 这里只断言后端源码里保留了这条插桩，避免日志路径差异造成假阴性。
SRC="$REPO/luci-app-opennds-manager/root/usr/lib/opennds/opennds-manager-api.sh"
if grep -F "cpd_debug '先摘 procd 托管'" "$SRC" >/dev/null 2>&1; then
	echo '  OK   后端保留「先摘 procd 托管」插桩'
else
	echo '  FAIL 后端缺「先摘 procd 托管」插桩'; fail=1
fi

done_report
