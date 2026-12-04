#!/bin/sh
# t36：访问黑/白名单（新布局）：黑名单=block；白名单=allow + 末尾 block all。
#   黑白名单不能同时存在；白名单没有「自动允许」，不写 blocklist_*。
. "$(dirname "$0")/lib.sh"
tmp_setup t36_access_mode

V="$REPO/luci-app-opennds-manager/htdocs/luci-static/resources/view/opennds_manager"
MENU="$REPO/luci-app-opennds-manager/root/usr/share/luci/menu.d/luci-app-opennds-manager.json"
has() { if grep -q "$2" "$1" 2>/dev/null; then echo "  OK   $3"; else echo "  FAIL $3"; fail=1; fi; }
no()  { if grep -q "$2" "$1" 2>/dev/null; then echo "  FAIL $3"; fail=1; else echo "  OK   $3"; fi; }
nk()  { # $1=说明 $2=不允许出现的子串 $3=实际文本
	case "$3" in
		*"$2"*) echo "  FAIL $1"; fail=1 ;;
		*) echo "  OK   $1" ;;
	esac
}
b64() { printf '%s' "$1" | base64 | tr -d '\n'; }

mkdir -p "$MOCK_UCI_ROOT/opennds/opennds"
printf 'opennds' >"$MOCK_UCI_ROOT/opennds/opennds/.type"
printf '1' >"$MOCK_UCI_ROOT/opennds/opennds/enabled"

echo "== A. 前端：只有黑名单/白名单，无关闭与自动允许 =="
has "$V/access.js" "_('访问黑/白名单')" '页面标题'
has "$V/access.js" "value: 'blacklist'" '黑名单选项'
has "$V/access.js" "value: 'whitelist'" '白名单选项'
no "$V/access.js" "value: 'off'" '无关闭选项'
no "$V/access.js" "_('自动允许')" '界面无自动允许区'
has "$V/access.js" '黑白名单配置不能同时存在' '切换模式拦截提示'
has "$V/access.js" 'mode=' 'validate 传模式参数'
has "$MENU" '访问黑/白名单' '菜单标题'

echo "== B. 黑名单 validate：只生成 block 规则 =="
MAN='tcp 443 example.com'
RULE_BL='block tcp port 443 to example.com'
v=$(call access validate "manual_b64=$(b64 "$MAN")" 'auto_b64=' 'ports=' 'mode=blacklist')
ck '返回黑名单模式' '"mode":"blacklist"' "$v"
ck '生成 block 规则' "$RULE_BL" "$v"
nk '黑名单不追加 block all' 'block all' "$v"

echo "== C. 白名单 validate：allow 规则 + 末尾 block all =="
RULE_WL='allow tcp port 443 to example.com'
AUTO='auto.example.com'
v=$(call access validate "manual_b64=$(b64 "$MAN")" "auto_b64=$(b64 "$AUTO")" 'ports=443' 'mode=whitelist')
ck '返回白名单模式' '"mode":"whitelist"' "$v"
ck '生成 allow 规则' "$RULE_WL" "$v"
ck '追加 block all 兜底' 'block all' "$v"
nk '白名单忽略自动域名' "$AUTO" "$v"

echo "== D. 白名单 apply：重建规则并清掉旧模式与 blocklist_* =="
uci -q delete 'opennds.@opennds[0].authenticated_users' >/dev/null 2>&1
uci add_list 'opennds.@opennds[0].authenticated_users=block to old.example.com' >/dev/null
uci add_list 'opennds.@opennds[0].authenticated_users=allow to keep.example.com' >/dev/null
uci commit opennds >/dev/null
ap=$(call access apply "manual_b64=$(b64 "$MAN")" "auto_b64=$(b64 "$AUTO")" 'ports=443' 'mode=whitelist' 'confirm_enable=1')
ck 'apply 返回 ok' '"ok":1' "$ap"
rules=$(uci -q get 'opennds.@opennds[0].authenticated_users' 2>/dev/null)
ck '写入 allow 规则' "$RULE_WL" "$rules"
ck '写入 block all 兜底' 'block all' "$rules"
nk '旧 block 规则已清掉' 'block to old.example.com' "$rules"
nk '旧 allow 规则已清掉' 'allow to keep.example.com' "$rules"
auto=$(uci -q get 'opennds.@opennds[0].blocklist_fqdn_list' 2>/dev/null)
nk '白名单不写自动域名' "$AUTO" "$auto"
st=$(call access status)
ck 'status 识别白名单' '"mode":"whitelist"' "$st"

echo "== E. 黑名单 apply：写 block 与自动阻止，且无 block all =="
ap=$(call access apply "manual_b64=$(b64 "$MAN")" "auto_b64=$(b64 "$AUTO")" 'ports=443' 'mode=blacklist' 'confirm_enable=1')
ck 'apply 返回 ok' '"ok":1' "$ap"
rules=$(uci -q get 'opennds.@opennds[0].authenticated_users' 2>/dev/null)
ck '写入 block 规则' "$RULE_BL" "$rules"
nk '黑名单不写 block all' 'block all' "$rules"
auto=$(uci -q get 'opennds.@opennds[0].blocklist_fqdn_list' 2>/dev/null)
ck '写入自动阻止域名' "$AUTO" "$auto"
ports=$(uci -q get 'opennds.@opennds[0].blocklist_port_list' 2>/dev/null)
ck '写入自动阻止端口' '443' "$ports"
st=$(call access status)
ck 'status 识别黑名单' '"mode":"blacklist"' "$st"

done_report
