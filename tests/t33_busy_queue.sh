#!/bin/sh
# t33：概览页开关"启动中又点关闭"必须排队执行，不能丢弃。
# 2026-12-02 真机日志：14:39:14 点运行 → 14:39:28 点关闭被「忙态拦截」
# 直接丢弃，worker 收尾后 running=1，前端弹「未能完全停止」。
# 修复：忙态目标不同写 CPD_RUN_PENDING，run_worker 收尾前捞起执行。
. "$(dirname "$0")/lib.sh"
tmp_setup t33_busy_queue

mkdir -p "$S/bin" "$S/logs" "$MOCK_UCI_ROOT/zone_detect/main"
export UBUS_INSTANCE="$S/ubus.instance"
export ORDER_LOG="$S/order.log"
export NDS_INIT_LOG="$S/init.log"
export PIDOF_ALIVE="$S/pidof.alive"
export CPD_RUN_PENDING="$S/run.pending"
export PATH="$S/bin:$PATH"
: >"$ORDER_LOG"; : >"$NDS_INIT_LOG"; : >"$PIDOF_ALIVE"
touch "$UBUS_INSTANCE"
printf '%s\n' "$S/logs" >"$MOCK_UCI_ROOT/zone_detect/main/log_path"
# 调试日志默认关闭，这里显式打开以便断言排队/捞起过程
printf '1\n' >"$MOCK_UCI_ROOT/zone_detect/main/debug_log"
: >"$S/logs/cpd-events.log"

cat >"$S/bin/ubus" <<'UBUS'
#!/bin/sh
[ "$2" = 'service' ] || exit 1
case "$3" in
	list) [ -f "$UBUS_INSTANCE" ] &&
		printf '%s\n' '{"opennds":{"instances":{"instance1":{"running":true,"pid":9999}}}}' ;;
	delete) rm -f "$UBUS_INSTANCE" ;;
esac
exit 0
UBUS

cat >"$S/bin/pidof" <<'PID'
#!/bin/sh
[ -e "$PIDOF_ALIVE" ] && { echo 1234; exit 0; }
exit 1
PID

# 启动慢 2 秒，留出"点关闭"的忙态窗口；stop 立刻生效
cat >"$S/init.sh" <<'STUB'
#!/bin/sh
echo "$1" >>"$NDS_INIT_LOG"
case "$1" in
	start) sleep 2; : >"$PIDOF_ALIVE" ;;
	stop) echo stop >>"$ORDER_LOG"; rm -f "$PIDOF_ALIVE" ;;
esac
exit 0
STUB
chmod +x "$S/bin/ubus" "$S/bin/pidof" "$S/init.sh"
export NDS_INIT="$S/init.sh"

echo '== 启动中又点关闭 =='
rm -f "$PIDOF_ALIVE" "$CPD_RUN_PENDING"
( call run_worker 1 ) >/dev/null 2>&1 &
WPID=$!
i=0; while [ "$i" -lt 40 ]; do
	grep -q '"done":0' "$CPD_RUN_STATE" 2>/dev/null && break
	sleep 0.1; i=$((i+1))
done
# 此时 worker 在 start(sleep 2) 里，运行开关应处于忙态
out=$(call overview run_set 0)
ck '忙态返回 busy=1' '"busy":1' "$out"
wait "$WPID" 2>/dev/null
i=0; while [ "$i" -lt 120 ]; do
	grep -q '"done":1' "$CPD_RUN_STATE" 2>/dev/null && break
	sleep 0.1; i=$((i+1))
done

echo '== 断言 =='
dbg=$(cat "$S/logs/cpd-events.log" 2>/dev/null)
ck '晚到目标被排队' '忙态排队' "$dbg"
ck 'worker 捞起晚到目标' 'worker 捞起晚到目标' "$dbg"
ck '终态 target=0' '"target":0' "$(cat "$CPD_RUN_STATE" 2>/dev/null)"
ck '终态 running=0' '"running":0' "$(cat "$CPD_RUN_STATE" 2>/dev/null)"
ck '终态 done=1' '"done":1' "$(cat "$CPD_RUN_STATE" 2>/dev/null)"
ck 'pending 已清空' '' "$(cat "$CPD_RUN_PENDING" 2>/dev/null)"
ck '确实执行了 stop' 'stop' "$(cat "$NDS_INIT_LOG" 2>/dev/null)"

done_report
