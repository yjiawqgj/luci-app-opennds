#!/bin/sh
# t34：日志超过 1000 行自动清理，并留一条"自动清理"记录。
. "$(dirname "$0")/lib.sh"
tmp_setup t34_log_trim

mkdir -p "$MOCK_UCI_ROOT/zone_detect/main"
LOGDIR="$S/logs"; mkdir -p "$LOGDIR"
printf '%s\n' "$LOGDIR" >"$MOCK_UCI_ROOT/zone_detect/main/log_path"
LF="$LOGDIR/cpd-events.log"

echo '== 灌 1001 行 =='
i=0; : >"$LF"
while [ "$i" -lt 1001 ]; do
	printf '2026-12-02 10:00:00|后端|通过认证|—|—|—|填充%04d\n' "$i" >>"$LF"
	i=$((i + 1))
done
ck '灌入 1001 行' '1001' "$(wc -l <"$LF" | tr -d ' ')"

echo '== 触发一次事件写入（带截断）=='
# sys 子命令里没有直接写事件的入口，这里用 log clear 前后的 cpd_log_event
# 间接验证：clear 会写"日志清理"并调用 cpd_log_trim。
out=$(call log clear)
ck 'clear 返回 ok' '"ok":1' "$out"
out=$(call log status)
ck '有日志清理记录' '日志清理' "$out"

echo '== 直接验证 cpd_log_trim 的自动清理 =='
# 再灌满并直接 source api.sh 里的单个函数（api.sh 顶层是 dispatch，
# 用一个只定义函数的方式：取 cpd_log_trim 段落单独 eval）
i=0; : >"$LF"
while [ "$i" -lt 1002 ]; do
	printf '2026-12-02 11:00:00|后端|通过认证|—|—|—|填充%04d\n' "$i" >>"$LF"
	i=$((i + 1))
done
trim_fn=$(sed -n '/^cpd_log_trim()/,/^}/p' "$API")
eval "$trim_fn"
cpd_log_trim "$LF"
ck '截断后留自动清理记录' '自动清理' "$(cat "$LF")"
n=$(wc -l <"$LF" | tr -d ' ')
[ "$n" -le 1001 ] && echo "  OK   截断后行数受控（$n）" || { echo "  FAIL 截断后行数失控（$n）"; fail=1; }

done_report
