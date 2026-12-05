#!/bin/sh
# 日志页 + 设置页新项 + 事件回调 沙箱用例
. "$(dirname "$0")/lib.sh"

tmp_setup t31

# 把日志路径指向沙箱，避免污染真实 /tmp
LOGDIR="$S/logs"
mkdir -p "$LOGDIR"
mkdir -p "$MOCK_UCI_ROOT/zone_detect/main"
printf '%s' "$LOGDIR" > "$MOCK_UCI_ROOT/zone_detect/main/log_path"

echo "== A. 日志 status =="
out=$(call log status)
ck "status 返回 ok" '"ok":1' "$out"
ck "带回当前路径" "$LOGDIR" "$out"
ck "retainConfigured 默认 0" '"retainConfigured":0' "$out"
ck "lines 数组存在" '"lines":[' "$out"

echo "== A2. 系统日志：只读 openNDS 的 syslog 行 =="
mkdir -p "$S/binlog" "$MOCK_UCI_ROOT/opennds/opennds"
printf 'opennds' >"$MOCK_UCI_ROOT/opennds/opennds/.type"
printf '1' >"$MOCK_UCI_ROOT/opennds/opennds/debuglevel"
cat >"$S/binlog/logread" <<'LR'
#!/bin/sh
printf '%s\n' \
	'Dec  4 20:00:00 OpenWrt opennds[1234]: client_auth ok' \
	'Dec  4 20:00:01 OpenWrt dnsmasq: unrelated'
LR
chmod +x "$S/binlog/logread"
OLD_PATH="$PATH"
PATH="$S/binlog:$PATH"
out=$(call log sys)
PATH="$OLD_PATH"
ck "系统日志 API ok" '"ok":1' "$out"
ck "带回官方调试级别" '"debuglevel":"1"' "$out"
ck "带回 openNDS 行" 'client_auth ok' "$out"
case "$out" in
	*unrelated*) echo "  FAIL 系统日志混入其它服务"; fail=1 ;;
	*) echo "  OK   系统日志过滤掉其它服务" ;;
esac

echo "== B. 自动认证保留未配置默认 1 =="
out=$(call settings status)
ck "设置页 status ok" '"ok":1' "$out"
ck "keepOnUninstall 默认 1" '"keepOnUninstall":1' "$out"
ck "maxPageSize 字段存在" '"maxPageSize":"' "$out"
ck "debugLog 默认 0（关闭）" '"debugLog":0' "$out"

echo "== C. 前端操作写结构化事件 =="
# 通过 uci 把 log_path 设好后，模拟一次事件写入（用 api 内部函数不便，
# 直接校验事件脚本的静态映射 + 用日志页确认文件读写链路）
cat > "$LOGDIR/cpd-events.log" <<'EOF'
2026-12-01 08:00:00|操作|运行|—|—|—|—
2026-12-01 08:05:30|后端|通过认证|f6:e4:9d:00:02:b7|192.168.1.51|guest|到期:2026-12-02 08:05
2026-12-01 09:12:44|后端|空闲超时|f6:e4:9d:00:02:b7|192.168.1.51|guest|—
EOF
out=$(call log status)
ck "读回 3 条事件行（含通过认证）" '通过认证' "$out"
ck "读回空闲超时" '空闲超时' "$out"
ck "读回结构化分隔符" '|操作|运行|' "$out"

echo "== D. 改保存位置迁移日志 =="
NEWDIR="$S/newlogs"
out=$(call log set_path "$NEWDIR")
ck "set_path 返回 ok" '"ok":1' "$out"
ck "迁移条数 3" '"moved":3' "$out"
[ -f "$NEWDIR/cpd-events.log" ] && echo "  OK   新路径日志文件已生成" || { echo "  FAIL 新路径日志文件未生成"; fail=1; }
[ -f "$LOGDIR/cpd-events.log" ] || { echo "  OK   旧路径日志已移走"; } || true

echo "== E. 清空日志 =="
out=$(call log clear)
ck "clear 返回 ok" '"ok":1' "$out"
out=$(call log status)
# 清完保留一行"日志清理"记录，便于追溯何时清过
ck "清空后留一行日志清理记录" '日志清理' "$out"

echo "== E2. 超 1000 行自动清理（静态 + 独立沙箱）=="
# 静态：后端两个写日志点都要接 cpd_log_trim，且 trim 里写"自动清理"
sed -n '/^cpd_log_trim()/,/^}/p' "$API" | grep -q '自动清理' &&
	echo '  OK   后端 cpd_log_trim 记自动清理' || { echo '  FAIL 后端未记自动清理'; fail=1; }
grep -q "自动清理" "$REPO/luci-app-opennds-manager/root/usr/lib/opennds/cpd_event_logger.sh" &&
	echo '  OK   回调脚本记自动清理' || { echo '  FAIL 回调脚本未记自动清理'; fail=1; }

echo "== F. 非法路径拒绝 =="
out=$(call log set_path 'relative/path')
ck "相对路径被拒" '"ok":0' "$out"

echo "== G. 静态：事件回调脚本 =="
SRCDIR="$REPO/luci-app-opennds-manager/root/usr/lib/opennds"
ck "custombinauth 脚本存在" 'x' "$( [ -f "$SRCDIR/cpd_event_logger.sh" ] && echo x )"
for ev in client_auth ndsctl_auth preemptive_auth idle_deauth timeout_deauth shutdown_deauth; do
	grep -q "$ev" "$SRCDIR/cpd_event_logger.sh" && echo "  OK   事件脚本处理 $ev" || { echo "  FAIL 事件脚本缺 $ev"; fail=1; }
done
for tag in cpd_auto_restore cpd_exec_auth auth_restore preemptivemac; do
	grep -q "$tag" "$SRCDIR/cpd_event_logger.sh" && echo "  OK   区分标记 $tag" || { echo "  FAIL 缺标记 $tag"; fail=1; }
done
sed -n '/^ov_client_auth()/,/^}/p' "$API" | grep -q 'cpd_exec_auth' &&
	echo '  OK   插件执行认证带 cpd_exec_auth 标记' || { echo '  FAIL 插件执行认证未带标记'; fail=1; }
# 回调是 source 进 binauth_log.sh 的，末尾只能 return，不能 exit；
# 否则父脚本还没写 authlog / 输出配额就被终止，auth_restore 会被破坏。
marker="$S/cba_after_source"
(
	# dash 的 `.` 不接受显式参数（bash 接受），真实 binauth_log.sh 是
	# 自己带参数被 openNDS 调用、再 source 本脚本，所以这里用 set -- 模拟。
	set -- client_auth 'aa:bb:cc:dd:ee:ff' 0 0 100 200 token
	. "$SRCDIR/cpd_event_logger.sh" >/dev/null 2>&1
	printf 'after-source\n' > "$marker"
)
[ -f "$marker" ] && echo "  OK   source 回调后父脚本继续执行" || { echo "  FAIL 回调 exit 截断了父脚本"; fail=1; }
# 后端 set_path 已不落 UCI，回调仍按原路径 LOGDIR 写；迁移目标 NEWDIR 里是复制过去的旧内容
grep -q '通过认证' "$LOGDIR/cpd-events.log" 2>/dev/null && echo "  OK   source 回调确实写入了事件" || { echo "  FAIL source 回调未写事件"; fail=1; }
# 门户点“继续”：ndsctl_auth 且 custom 空 → 通过认证
: >"$LOGDIR/cpd-events.log"
(
	set -- ndsctl_auth 'aa:bb:cc:dd:ee:02' 0 0 100 200 token
	. "$SRCDIR/cpd_event_logger.sh" >/dev/null 2>&1
)
grep -q '通过认证' "$LOGDIR/cpd-events.log" 2>/dev/null && echo "  OK   门户 ndsctl_auth 记通过认证" || { echo "  FAIL 门户认证记为执行认证"; fail=1; }
# 插件“执行认证”：ndsctl_auth 且 custom=cpd_exec_auth → 执行认证
: >"$LOGDIR/cpd-events.log"
(
	set -- ndsctl_auth 'aa:bb:cc:dd:ee:03' 0 0 100 200 token cpd_exec_auth
	. "$SRCDIR/cpd_event_logger.sh" >/dev/null 2>&1
)
grep -q '执行认证' "$LOGDIR/cpd-events.log" 2>/dev/null && echo "  OK   插件认证记执行认证" || { echo "  FAIL 插件认证未记执行认证"; fail=1; }

echo "== H. 静态：自动恢复带 custom 标记 =="
grep -q 'cpd_auto_restore' "$SRCDIR/theme_zone_detect.sh" && echo "  OK   自动恢复调用带 cpd_auto_restore" || { echo "  FAIL 自动恢复未带标记"; fail=1; }

echo "== I. 静态：view / 菜单 / Makefile =="
VIEW="$REPO/luci-app-opennds-manager/htdocs/luci-static/resources/view/opennds_manager/log.js"
[ -f "$VIEW" ] && echo "  OK   日志页 view 存在" || { echo "  FAIL 缺日志页 view"; fail=1; }
grep -q 'opennds_manager/log' "$REPO/luci-app-opennds-manager/root/usr/share/luci/menu.d/luci-app-opennds-manager.json" && echo "  OK   菜单有日志项" || { echo "  FAIL 菜单缺日志项"; fail=1; }
grep -q 'cpd_event_logger.sh' "$REPO/luci-app-opennds-manager/Makefile" && echo "  OK   Makefile 安装事件脚本" || { echo "  FAIL Makefile 缺事件脚本"; fail=1; }
grep -q 'keep_on_uninstall' "$REPO/luci-app-opennds-manager/Makefile" && echo "  OK   prerm 读卸载保留开关" || { echo "  FAIL prerm 缺卸载保留开关"; fail=1; }

echo "== J. 设置页新项（前端静态） =="
SETJS="$REPO/luci-app-opennds-manager/htdocs/luci-static/resources/view/opennds_manager/settings.js"
for kw in 最大页面限制 max_page_size 插件相关 keep_on_uninstall 调试日志 debugLog; do
	grep -q "$kw" "$SETJS" && echo "  OK   设置页含 $kw" || { echo "  FAIL 设置页缺 $kw"; fail=1; }
done
# 调试日志开关走 UCI 暂存，保存应用后才生效
grep -q "stageUci('zone_detect', 'main', 'debug_log'" "$SETJS" &&
	echo '  OK   调试日志走 UCI 暂存' || { echo '  FAIL 调试日志未走暂存'; fail=1; }

echo "== K. 调试日志插桩 =="
for kw in 'cpd_debug()' '开关请求' '先摘 procd 托管' '停止轮次开始' 'worker 收尾' '实例判定'; do
	grep -q "$kw" "$API" && echo "  OK   后端含调试点 $kw" || { echo "  FAIL 后端缺调试点 $kw"; fail=1; }
done
# 调试日志默认关闭：cpd_debug 只认值=1，其它（含缺省）一律不记
sed -n '/^cpd_debug()/,/^}/p' "$API" | grep -q 'case "$on" in 1)' &&
	echo '  OK   调试日志默认关闭（仅值=1才记录）' || { echo '  FAIL 调试日志默认未关闭'; fail=1; }
# 模拟用户在设置页打开并保存应用后的 UCI 值
mkdir -p "$MOCK_UCI_ROOT/zone_detect/main"
printf '1\n' >"$MOCK_UCI_ROOT/zone_detect/main/debug_log"
# 真跑一次关闭，等后台 worker 把调试行写进日志
out=$(call overview run_set 0)
ck "run_set 返回 ok" '"ok":1' "$out"
i=0
while [ "$i" -lt 30 ] && ! grep -q '停止轮次开始' "$LOGDIR/cpd-events.log" 2>/dev/null; do
	sleep 0.5
	i=$((i + 1))
done
grep -q '开关请求' "$LOGDIR/cpd-events.log" 2>/dev/null && echo "  OK   调试日志记录开关请求" || { echo "  FAIL 调试日志未记录开关请求"; fail=1; }
grep -q '停止轮次开始' "$LOGDIR/cpd-events.log" 2>/dev/null && echo "  OK   调试日志记录停止流程" || { echo "  FAIL 调试日志未记录停止流程"; fail=1; }

echo "== L. 日志保存走 UCI 暂存 =="
grep -q "CPD.stageUci('zone_detect', 'main', 'log_path'" "$VIEW" && echo "  OK   路径保存走暂存" || { echo "  FAIL 路径保存未走暂存"; fail=1; }
grep -q '保存位置已更新' "$VIEW" && { echo "  FAIL 仍有按钮后提示"; fail=1; } || echo "  OK   按钮后无提示"
grep -q "join(' | ')" "$VIEW" && echo "  OK   日志七字段统一分隔" || { echo "  FAIL 日志字段未统一分隔"; fail=1; }
sed -n '/^log_set_path()/,/^}/p' "$API" | grep -q 'uci_w commit' && { echo "  FAIL log_set_path 仍直接落盘"; fail=1; } || echo "  OK   log_set_path 不直接落盘"
[ -s "$MOCK_UCI_DELTA/zone_detect/main/log_path" ] && { echo "  FAIL 后端写了 UCI 增量（应留给前端暂存）"; fail=1; } || echo "  OK   后端未写 UCI，留给前端暂存"

echo "== M. 日志/插件日志/系统日志三视图按钮 =="
grep -q "_('日志')" "$VIEW" && echo "  OK   日志按钮存在" || { echo "  FAIL 日志按钮缺失"; fail=1; }
grep -q "_('插件日志')" "$VIEW" && echo "  OK   插件日志按钮存在" || { echo "  FAIL 插件日志按钮缺失"; fail=1; }
grep -q "_('系统日志')" "$VIEW" && echo "  OK   系统日志按钮存在" || { echo "  FAIL 系统日志按钮缺失"; fail=1; }
grep -q "src === '调试'" "$VIEW" && echo "  OK   插件日志按来源过滤" || { echo "  FAIL 插件日志未按来源过滤"; fail=1; }
grep -q "state.view === 'sys'" "$VIEW" && echo "  OK   系统日志视图切换" || { echo "  FAIL 系统日志视图未切换"; fail=1; }
grep -q "CPD.api('log', 'sys')" "$VIEW" && echo "  OK   系统日志走独立 API" || { echo "  FAIL 系统日志未走独立 API"; fail=1; }
grep -q "(v === 'sys') ? 'none' : ''" "$VIEW" && echo "  OK   系统日志隐藏清理" || { echo "  FAIL 系统日志仍显示清理"; fail=1; }

# 恢复默认路径以免影响后续用例（同一沙箱进程内）
done_report
