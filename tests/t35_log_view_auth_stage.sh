#!/bin/sh
# 日志按视图清理 + 认证暂存应用 沙箱用例
. "$(dirname "$0")/lib.sh"

tmp_setup t35

LOGDIR="$S/logs"
mkdir -p "$LOGDIR" "$MOCK_UCI_ROOT/zone_detect/main"
printf '%s' "$LOGDIR" > "$MOCK_UCI_ROOT/zone_detect/main/log_path"

echo "== A. log status 带回 debugLog =="
out=$(call log status)
ck "status ok" '"ok":1' "$out"
ck "debugLog 默认 0" '"debugLog":0' "$out"
printf '1\n' > "$MOCK_UCI_ROOT/zone_detect/main/debug_log"
out=$(call log status)
ck "开启后 debugLog=1" '"debugLog":1' "$out"
printf '0\n' > "$MOCK_UCI_ROOT/zone_detect/main/debug_log"

echo "== B. 清理只对当前视图生效 =="
cat > "$LOGDIR/cpd-events.log" <<'EOF'
2026-12-02 10:00:00|操作|运行|—|—|—|—
2026-12-02 10:01:00|调试|开关请求|—|—|—|请求 target=0
2026-12-02 10:02:00|后端|通过认证|aa:bb:cc:dd:ee:01|—|—|—
EOF
out=$(call log clear log)
ck "清理日志 ok" '"ok":1' "$out"
out=$(call log status)
ck "日志视图：留日志清理记录" '日志清理' "$out"
case "$out" in
	*'开关请求'*) echo "  OK   日志视图清理保留调试行" ;;
	*) echo "  FAIL 日志视图清理误删调试行"; fail=1 ;;
esac
case "$out" in
	*'通过认证'*) echo "  FAIL 日志视图清理没删普通行"; fail=1 ;;
	*) echo "  OK   日志视图清理删掉普通行" ;;
esac

out=$(call log clear debug)
ck "清理调试日志 ok" '"ok":1' "$out"
out=$(call log status)
ck "调试视图：留清理调试日志记录" '清理调试日志' "$out"
case "$out" in
	*'开关请求'*) echo "  FAIL 调试视图清理没删调试行"; fail=1 ;;
	*) echo "  OK   调试视图清理删掉调试行" ;;
esac
case "$out" in
	*'日志清理'*) echo "  OK   调试视图清理保留普通行" ;;
	*) echo "  FAIL 调试视图清理误删普通行"; fail=1 ;;
esac

echo "== C. 前端：分层取消 + 全部暂存 =="
VIEW="$REPO/luci-app-opennds-manager/htdocs/luci-static/resources/view/opennds_manager/overview.js"
for kw in 'authConfirmMask' 'cancelAuthConfirm' 'AUTH_CONFIRM_TEXT' 'pending_auth' '已暂存认证'; do
	grep -q "$kw" "$VIEW" && echo "  OK   前端含 $kw" || { echo "  FAIL 前端缺 $kw"; fail=1; }
done
grep -q "kind !== 't-unauth'" "$VIEW" &&
	echo '  OK   未认证只暂存认证命令，不写踢掉待办' || { echo '  FAIL 未认证仍被踢掉'; fail=1; }
# 二次确认的取消只关这一层，不能调 closeAuth（否则直接退到列表）
sed -n '/function cancelAuthConfirm()/,/^		}/p' "$VIEW" | grep -q 'closeAuth' &&
	{ echo '  FAIL 二次确认取消会关掉参数弹窗'; fail=1; } || echo '  OK   二次确认取消只退一层'
# 三种身份的说明文案照用户口径
for kw in '再次认证将会使用新设置' '移出自动认证' '移出可信任状态'; do
	grep -q "$kw" "$VIEW" && echo "  OK   二次确认说明含 $kw" || { echo "  FAIL 二次确认说明缺 $kw"; fail=1; }
done
# 日志页空状态两种文案
LOGJS="$REPO/luci-app-opennds-manager/htdocs/luci-static/resources/view/opennds_manager/log.js"
for kw in '没有启用调试日志，请在高级设置中启用。' '暂无调试日志。'; do
	grep -q "$kw" "$LOGJS" && echo "  OK   日志页空状态含 $kw" || { echo "  FAIL 日志页空状态缺 $kw"; fail=1; }
done
grep -q "CPD.api('log', 'clear', \[state.view\])" "$LOGJS" &&
	echo '  OK   清理按当前视图传参' || { echo '  FAIL 清理未按视图传参'; fail=1; }

echo "== D. 暂存的认证在应用时执行 =="
CALL_LOG="$S/ndsctl.calls"
export NDSCTL_LOG="$CALL_LOG"
: > "$CALL_LOG"
# 本用例要核对 auth 的五项参数，单独用记全参数的桩，不改公共桩
mkdir -p "$S/mockbin"
cat > "$S/mockbin/ndsctl" <<'STUB'
#!/bin/sh
[ -n "$NDSCTL_LOG" ] && echo "$*" >> "$NDSCTL_LOG"
case "$1" in status) echo "openNDS daemon v10.0.0"; exit 0 ;; esac
exit 0
STUB
chmod +x "$S/mockbin/ndsctl"
export PATH="$S/mockbin:$PATH"
out=$(call sys uci_stage zone_detect main pending_auth list 'aa:bb:cc:dd:ee:01|1440|30|120|250|15|tok1')
ck "暂存认证待办 ok" '"ok":1' "$out"
call apply_worker >/dev/null 2>&1
ck "执行 ndsctl auth 五项参数" 'auth aa:bb:cc:dd:ee:01 1440 30 120 250 15' "$(cat "$CALL_LOG")"
[ ! -s "$MOCK_UCI_DELTA/zone_detect/main/pending_auth" ] &&
	echo '  OK   成功执行的待办已清掉' || { echo '  FAIL 待办没清掉'; fail=1; }

echo "== E. 静态：后端在 worker 里执行待办 =="
sed -n '/^auth_pending_apply()/,/^}/p' "$API" | grep -q 'ndsctl auth' &&
	echo '  OK   后端有待办认证执行函数' || { echo '  FAIL 后端缺待办认证执行'; fail=1; }
grep -q 'auth_pending_apply' "$API" &&
	echo '  OK   worker 调用待办认证' || { echo '  FAIL worker 未调用待办认证'; fail=1; }

done_report
