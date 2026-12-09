#!/bin/sh
# t38：FAS 配置（fasport=0 开关方案）+ 区域识别页 FAS 提示弹窗。
#   - 开关状态/端口真值存 opennds_manager；opennds 的 fas* 键始终合法 option。
#   - FAS 开 = fasport 真值；关 = fasport 0（opennds 源码 `if (config->fas_port)`）。
#   - 弹窗：fas_enabled && !dismissed → 弹；「不再显示」写 opennds_manager 标记。
#   - 不自动加 Walled Garden（opennds 防火墙自动放行 fasremotefqdn）。
. "$(dirname "$0")/lib.sh"
tmp_setup t38_fas

V="$REPO/luci-app-opennds-manager/htdocs/luci-static/resources/view/opennds_manager"
MENU="$REPO/luci-app-opennds-manager/root/usr/share/luci/menu.d/luci-app-opennds-manager.json"
ACL="$REPO/luci-app-opennds-manager/root/usr/share/rpcd/acl.d/luci-app-opennds-manager.json"
MK="$REPO/luci-app-opennds-manager/Makefile"
has() { if grep -q "$2" "$1" 2>/dev/null; then echo "  OK   $3"; else echo "  FAIL $3"; fail=1; fi; }
no()  { if grep -q "$2" "$1" 2>/dev/null; then echo "  FAIL $3"; fail=1; else echo "  OK   $3"; fi; }
nk()  { case "$3" in *"$2"*) echo "  FAIL $1"; fail=1 ;; *) echo "  OK   $1" ;; esac; }

mkdir -p "$MOCK_UCI_ROOT/opennds/opennds" "$MOCK_UCI_ROOT/opennds_manager/fas" "$MOCK_UCI_ROOT/opennds_manager/notice"
printf 'opennds' >"$MOCK_UCI_ROOT/opennds/opennds/.type"
printf 'opennds_manager' >"$MOCK_UCI_ROOT/opennds_manager/fas/.type"
printf 'opennds_manager' >"$MOCK_UCI_ROOT/opennds_manager/notice/.type"

echo "== A. 静态：菜单 / ACL / Makefile 接入 opennds_manager =="
has "$MENU" 'opennds_manager/fas' '菜单有 FAS 入口'
has "$ACL" 'opennds_manager' 'ACL 读写含 opennds_manager'
has "$MK" '/etc/config/opennds_manager' 'Makefile 安装/清理含 opennds_manager'
[ -f "$REPO/luci-app-opennds-manager/root/etc/config/opennds_manager" ] && \
	echo "  OK   默认配置文件存在" || { echo "  FAIL 默认配置文件存在"; fail=1; }

echo "== B. 前端：fas.js 字段顺序与交互 =="
has "$V/fas.js" "'domain', '域名'" '域名'
has "$V/fas.js" "'ip', 'IP'" 'IP'
has "$V/fas.js" "'port', 'FAS 端口'" 'FAS 端口'
has "$V/fas.js" "'path', 'FAS 路径'" 'FAS 路径'
has "$V/fas.js" "'faskey', 'FAS 共享密钥（faskey）'" 'faskey'
has "$V/fas.js" "_('FAS 安全等级')" '安全等级'
has "$V/fas.js" "_('NAT 轮询间隔（秒）')" 'NAT 轮询间隔'
has "$V/fas.js" "on ? port : '0'" 'fasport=0 开关方案'
has "$V/fas.js" "'opennds_manager', 'fas', 'enabled'" '开关状态写插件配置'
no "$V/fas.js" "#option" '从不写 # 注释'

echo "== C. fas status：读取开关状态/真值/提示标记 =="
printf '1' >"$MOCK_UCI_ROOT/opennds_manager/fas/enabled"
printf '2050' >"$MOCK_UCI_ROOT/opennds_manager/fas/fasport_real"
printf '0' >"$MOCK_UCI_ROOT/opennds_manager/notice/fas_zone_dismissed"
printf 'fas.example.com' >"$MOCK_UCI_ROOT/opennds/opennds/fasremotefqdn"
printf '2' >"$MOCK_UCI_ROOT/opennds/opennds/fas_secure_enabled"
st=$(call fas status)
ck 'enabled=1' '"enabled":1' "$st"
ck '端口真值 2050' '"port":"2050"' "$st"
ck '域名' '"domain":"fas.example.com"' "$st"
ck '等级' '"level":"2"' "$st"
ck '未不再显示' '"dismissed":0' "$st"

echo "== D. 关闭后 fasport=0，真值仍在 =="
printf '0' >"$MOCK_UCI_ROOT/opennds_manager/fas/enabled"
printf '0' >"$MOCK_UCI_ROOT/opennds/opennds/fasport"
st2=$(call fas status)
ck 'enabled=0' '"enabled":0' "$st2"
ck '端口框仍显示真值 2050（非 0）' '"port":"2050"' "$st2"

echo "== E. dismiss：写「不再显示」标记 =="
ds=$(call fas dismiss)
ck 'dismiss 返回 ok' '"ok":1' "$ds"
ck '标记已落盘' '1' "$(cat "$MOCK_UCI_ROOT/opennds_manager/notice/fas_zone_dismissed" 2>/dev/null)"
st3=$(call fas status)
ck 'status 反映 dismissed=1' '"dismissed":1' "$st3"

echo "== F. z_status 带 fasEnabled/fasDismissed 供弹窗判断 =="
printf '1' >"$MOCK_UCI_ROOT/opennds_manager/fas/enabled"
printf '0' >"$MOCK_UCI_ROOT/opennds_manager/notice/fas_zone_dismissed"
zs=$(call zone status)
ck 'fasEnabled=1' '"fasEnabled":1' "$zs"
ck 'fasDismissed=0' '"fasDismissed":0' "$zs"

echo "== G. 弹窗前端：朴素风格 + 两按钮 + 会话标记 =="
has "$V/zone.js" "FAS 已启用，此页设置将不会生效。" '弹窗正文'
has "$V/zone.js" "_('不再显示')" '不再显示按钮'
has "$V/zone.js" "_('关闭')" '关闭按钮'
has "$V/zone.js" "cpd_fas_zone_notice_closed" '本次会话不再弹标记'
has "$V/zone.js" "CPD.api('fas', 'dismiss')" '不再显示走后端写配置'
has "$V/zone.js" ".zd-fas-box{background:#fff;border:1px solid #d7dde3" 'FAS 弹窗朴素边框'
nk 'FAS 弹窗自身无圆角阴影' 'zd-fas-box{background:#fff;border-radius' "$(grep 'zd-fas-box{' "$V/zone.js")"

done_report
