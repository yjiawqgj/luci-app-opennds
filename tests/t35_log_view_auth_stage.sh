#!/bin/sh
# 日志按视图清理 + 认证直连立即执行 沙箱用例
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
ck "插件日志视图：留清理插件日志记录" '清理插件日志' "$out"
case "$out" in
	*'开关请求'*) echo "  FAIL 调试视图清理没删调试行"; fail=1 ;;
	*) echo "  OK   调试视图清理删掉调试行" ;;
esac
case "$out" in
	*'日志清理'*) echo "  OK   调试视图清理保留普通行" ;;
	*) echo "  FAIL 调试视图清理误删普通行"; fail=1 ;;
esac

echo "== C. 前端：分层取消 + 五类二次确认 + 直接生效 =="
VIEW="$REPO/luci-app-opennds-manager/htdocs/luci-static/resources/view/opennds_manager/overview.js"
for kw in 'authConfirmMask' 'cancelAuthConfirm' 'AUTH_CONFIRM_TEXT' 'ovd-dialog acfm'; do
	grep -q "$kw" "$VIEW" && echo "  OK   前端含 $kw" || { echo "  FAIL 前端缺 $kw"; fail=1; }
done
# 确认框无标题：acfm 弹窗定义里不应再有「确认认证」标题
sed -n '/var authConfirmMask/,/var authInputs/p' "$VIEW" | grep -q "确认认证" &&
	{ echo '  FAIL 二次确认框仍有标题'; fail=1; } || echo '  OK   二次确认框无标题'
# 确认框确定按钮红字红框（acfm 专属样式）
grep -q 'ovd-dialog.acfm .cbi-button-positive' "$VIEW" &&
	echo '  OK   确认框确定按钮红字红框' || { echo '  FAIL 确认框确定按钮未标红'; fail=1; }
# 未认证：不踢下线；认证命令和踢下线都直连后端，不再写 pending_auth 暂存
grep -q "kind !== 't-unauth'" "$VIEW" &&
	echo '  OK   未认证不踢下线' || { echo '  FAIL 未认证仍被踢掉'; fail=1; }
grep -q "CPD.api('overview', 'client_auth', args)" "$VIEW" &&
	echo '  OK   认证命令直连后端立即执行' || { echo '  FAIL 认证命令未直连'; fail=1; }
if grep -q "CPD.stageListEdit('zone_detect', 'main', 'pending_auth'" "$VIEW" 2>/dev/null; then
	echo '  FAIL 认证命令仍写 pending_auth 暂存'; fail=1
else
	echo '  OK   认证命令不再暂存'
fi
# 认证按钮文案按身份区分
for kw in "'变更认证'" "'手动认证'"; do
	grep -q "$kw" "$VIEW" && echo "  OK   认证按钮文案含 $kw" || { echo "  FAIL 认证按钮文案缺 $kw"; fail=1; }
done
# 二次确认的取消只关这一层，不能调 closeAuth（否则直接退到列表）
sed -n '/function cancelAuthConfirm()/,/^		}/p' "$VIEW" | grep -q 'closeAuth' &&
	{ echo '  FAIL 二次确认取消会关掉参数弹窗'; fail=1; } || echo '  OK   二次确认取消只退一层'
# 五类身份的说明文案照用户口径
for kw in '确定加入认证' '再次认证将会使用新设置' '移出自动认证' '移出可信任状态' '移出黑名单'; do
	grep -q "$kw" "$VIEW" && echo "  OK   二次确认说明含 $kw" || { echo "  FAIL 二次确认说明缺 $kw"; fail=1; }
done
# 日志页空状态两种文案
LOGJS="$REPO/luci-app-opennds-manager/htdocs/luci-static/resources/view/opennds_manager/log.js"
for kw in '没有启用插件日志，请在高级设置中启用。' '暂无插件日志。' '暂无系统日志。'; do
	grep -q "$kw" "$LOGJS" && echo "  OK   日志页空状态含 $kw" || { echo "  FAIL 日志页空状态缺 $kw"; fail=1; }
done
grep -q "CPD.api('log', 'clear', \[state.view\])" "$LOGJS" &&
	echo '  OK   清理按当前视图传参' || { echo '  FAIL 清理未按视图传参'; fail=1; }

echo "== D. 认证命令直连后端立即执行 =="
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
out=$(call overview client_auth aa:bb:cc:dd:ee:01 sessiontimeout=1440 uploadrate=30 downloadrate=120 uploadquota=250 downloadquota=15)
ck "client_auth 直连 ok" '"ok":1' "$out"
ck "立即执行 ndsctl auth 五项参数+执行认证标记" 'auth aa:bb:cc:dd:ee:01 1440 30 120 250 15 cpd_exec_auth' "$(cat "$CALL_LOG")"

echo "== E. 静态：后端直连入口与 immediate 分支 =="
sed -n '/^ov_client_auth()/,/^}/p' "$API" | grep -q 'ndsctl auth' &&
	echo '  OK   后端有直连认证入口' || { echo '  FAIL 后端缺直连认证入口'; fail=1; }
sed -n '/^ov_client_action()/,/^ov_client_edit()/p' "$API" | grep -q 'deauth)' &&
	echo '  OK   后端有解除认证 immediate 分支' || { echo '  FAIL 后端缺解除认证 immediate'; fail=1; }
sed -n '/^ov_client_action()/,/^ov_client_edit()/p' "$API" | grep -q '"ok":1,"immediate":1' &&
	echo '  OK   解除认证返回 immediate=1' || { echo '  FAIL immediate 标记缺失'; fail=1; }
# 解除认证改直连后，双向一致口径要后端补齐：同时撤 preemptivemac + trustedmac + ndsctl untrust
ACTION_BLK=$(sed -n '/^ov_client_action()/,/^ov_client_edit()/p' "$API")
for kw in "ndsctl_mac untrust" "del_list 'opennds.@opennds[0].trustedmac'" "del_list 'opennds.@opennds[0].preemptivemac'"; do
	printf '%s' "$ACTION_BLK" | grep -Fq "$kw" &&
		echo "  OK   解除认证 immediate 含 $kw" || { echo "  FAIL 解除认证 immediate 缺 $kw"; fail=1; }
done
grep -q 'client_action) ov_client_action' "$API" &&
	echo '  OK   主分发挂了 client_action' || { echo '  FAIL 主分发缺 client_action'; fail=1; }
grep -q 'client_auth) ov_client_auth' "$API" &&
	echo '  OK   主分发挂了 client_auth' || { echo '  FAIL 主分发缺 client_auth'; fail=1; }

done_report
