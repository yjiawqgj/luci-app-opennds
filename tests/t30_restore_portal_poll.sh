#!/bin/sh
# t30：恢复门户自定义展示（.sh 门户脚本）+ 概览页自动刷新间隔持久化
#
# 1) 恢复门户：本版当全新开发，只认 cpd/restore/ 下一个 .sh 门户脚本，
#    执行时输出完整 HTML；放行成功后主题脚本 source 它展示，没上传用极简 OK 页兜底。
#    目录里若有旧 html 文件不识别也不主动删除，只有用户点「清理」才清空整个目录。
#    放行代码始终在插件（cpd_auto_restore），用户脚本只负责展示。
# 2) 自动刷新间隔：poll get/set 读写 poll.conf（随插件安装，卸载即删），
#    只接受 0/2/5/10/15，缺省 5。
. "$(dirname "$0")/lib.sh"
tmp_setup t30

API="$S/api.sh"
THEME_SRC="$REPO/luci-app-opennds-manager/root/usr/lib/opennds/theme_zone_detect.sh"
TS="$S/theme.sh"
cp "$THEME_SRC" "$TS" || exit 1
sed -i -e "s#^CPD_ROOT=.*#CPD_ROOT=\"$S/cpd\"#" "$TS"

RDIR="$S/cpd/restore"
POLL="$S/poll.conf"
export RESTORE_ROOT="$RDIR"
export POLL_CONF="$POLL"

# ===== A. 后端 rp_* / poll_* 子命令 =====
echo "== A1 恢复门户初始未配置 =="
st=$(call restoreportal status)
ck "初始 configured=false" '"configured":false' "$st"

echo "== A2 上传 .sh 门户脚本 =="
mkdir -p "$S/up/u1"
printf '#!/bin/sh\ncat <<EOF\n<html>我的恢复门户脚本</html>\nEOF\n' >"$S/up/u1/portal.sh"
out=$(call restoreportal upload_store u1 file portal.sh)
ck "上传 .sh 返回 ok" '"ok":1' "$out"
[ -f "$RDIR/portal.sh" ] && echo "  OK   .sh 落到 restore 目录" || { echo "  FAIL .sh 未落盘"; fail=1; }
st=$(call restoreportal status)
ck "status 带回 configured=true" '"configured":true' "$st"
ck "status 名字是 portal（去掉 .sh）" '"name":"portal"' "$st"

echo "== A3 再上传一个 .sh 覆盖旧的（互斥）=="
mkdir -p "$S/up/u2"
printf '#!/bin/sh\necho NEW\n' >"$S/up/u2/new.sh"
out=$(call restoreportal upload_store u2 file new.sh)
ck "再次上传返回 ok" '"ok":1' "$out"
[ -f "$RDIR/new.sh" ] && echo "  OK   新脚本落盘" || { echo "  FAIL 新脚本未落盘"; fail=1; }
[ ! -e "$RDIR/portal.sh" ] && echo "  OK   旧 .sh 被互斥清掉" || { echo "  FAIL 旧 .sh 仍在"; fail=1; }

echo "== A4 非 .sh 后缀被拒 =="
mkdir -p "$S/up/u3"
printf '<html>x</html>' >"$S/up/u3/bad.html"
out=$(call restoreportal upload_store u3 file bad.html 2>/dev/null)
case "$out" in *'"ok":1'*) echo "  FAIL 非 .sh 后缀竟通过"; fail=1;; *) echo "  OK   非 .sh 后缀被拒";; esac

echo "== A5 旧 html 文件不主动识别、不删除；只有清理才清空 =="
printf '<html>OLD</html>' >"$RDIR/legacy.html"
st=$(call restoreportal status)
# rp_entry 只认 .sh：此刻目录里同时有 new.sh 和 legacy.html，仍指向 new.sh
ck "status path 指向 .sh 而非 html" "\"path\":\"$RDIR/new.sh\"" "$st"
out=$(call restoreportal upload_store u2 file new.sh 2>/dev/null) # 再传一次不该动 legacy.html
[ -f "$RDIR/legacy.html" ] && echo "  OK   旧 html 上传时未被删除" || { echo "  FAIL 旧 html 被误删"; fail=1; }
out=$(call restoreportal clean)
ck "清理返回 ok" '"ok":1' "$out"
[ ! -e "$RDIR/legacy.html" ] && echo "  OK   清理后旧 html 被清空" || { echo "  FAIL 清理后旧 html 仍在"; fail=1; }
[ ! -e "$RDIR/new.sh" ] && echo "  OK   清理后 .sh 被清空" || { echo "  FAIL 清理后 .sh 仍在"; fail=1; }
st=$(call restoreportal status)
ck "清理后 configured=false" '"configured":false' "$st"

echo "== A5b 文件夹门户：含 theme.sh 入库、status 报 dir、与单文件互斥 =="
mkdir -p "$S/up/u4/my-theme/assets"
printf '#!/bin/sh\necho DIR-PORTAL\n' >"$S/up/u4/my-theme/theme.sh"
printf 'body{}' >"$S/up/u4/my-theme/assets/style.css"
out=$(call restoreportal upload_mkdir u4 my-theme)
ck "建临时目录返回 ok" '"ok":1' "$out"
out=$(call restoreportal upload_mkdir u4 my-theme assets)
ck "建子目录返回 ok" '"ok":1' "$out"
out=$(call restoreportal upload_store u4 dir my-theme)
ck "文件夹入库返回 ok" '"ok":1' "$out"
[ -f "$RDIR/my-theme/theme.sh" ] && echo "  OK   theme.sh 落盘" || { echo "  FAIL theme.sh 未落盘"; fail=1; }
[ -f "$RDIR/my-theme/assets/style.css" ] && echo "  OK   子目录文件落盘" || { echo "  FAIL 子目录未落盘"; fail=1; }
st=$(call restoreportal status)
ck "status 报 kind=dir" '"kind":"dir"' "$st"
ck "status name=文件夹名" '"name":"my-theme"' "$st"
ck "status path 指向 theme.sh" "\"path\":\"$RDIR/my-theme/theme.sh\"" "$st"
echo "== A5c 文件夹缺 theme.sh 被拒 =="
mkdir -p "$S/up/u5/bad"; printf x >"$S/up/u5/bad/readme.txt"
out=$(call restoreportal upload_store u5 dir bad 2>/dev/null)
case "$out" in *'"ok":1'*) echo "  FAIL 缺 theme.sh 竟通过"; fail=1;; *) echo "  OK   缺 theme.sh 被拒";; esac
echo "== A5d 单文件覆盖文件夹门户（互斥）=="
mkdir -p "$S/up/u6"; printf '#!/bin/sh\necho NEWFILE\n' >"$S/up/u6/again.sh"
out=$(call restoreportal upload_store u6 file again.sh)
ck "单文件覆盖返回 ok" '"ok":1' "$out"
[ ! -e "$RDIR/my-theme" ] && echo "  OK   旧文件夹门户被互斥清掉" || { echo "  FAIL 旧文件夹仍在"; fail=1; }
out=$(call restoreportal clean); ck "清理返回 ok" '"ok":1' "$out"

echo "== A6 poll get/set（默认 5，支持 15，非法值拒绝）=="
g=$(call poll get)
ck "默认 5 秒" '"interval":5' "$g"
call poll set 2 >/dev/null
g=$(call poll get)
ck "设成 2 秒后读回" '"interval":2' "$g"
call poll set 15 >/dev/null
g=$(call poll get)
ck "设成 15 秒后读回" '"interval":15' "$g"
call poll set 0 >/dev/null
g=$(call poll get)
ck "设成 0（关闭）后读回" '"interval":0' "$g"
bad=$(call poll set 7 2>/dev/null)
case "$bad" in *'"ok":1'*) echo "  FAIL 非法间隔竟通过"; fail=1;; *) echo "  OK   非法间隔被拒";; esac
g=$(call poll get)
ck "非法值不改变原设置" '"interval":0' "$g"

# ===== B. 主题脚本放行后执行用户上传的 sh 门户 =====
echo "== B1 放行成功后执行用户上传的 .sh 门户（放行在前、展示在后）=="
(
	ndspid=1
	. "$TS" >/dev/null 2>&1 || exit 1
	do_ndsctl() { ndsstatus="authenticated"; }   # 放行成功
	zone_debug() { :; }
	clientmac='aa:bb:cc:11:22:33'
	clientip='10.10.10.143'
	# 放一个自定义 .sh 门户（用 clientmac/clientip 显示，验证是“执行”而非当文本 cat）
	cat >"$RDIR/portal.sh" <<'EOS'
#!/bin/sh
printf '<html>PORTAL-SCRIPT client=%s ip=%s</html>\n' "$clientmac" "$clientip"
EOS
	out=$(cpd_show_restore_portal)
	case "$out" in
		*"PORTAL-SCRIPT client=aa:bb:cc:11:22:33 ip=10.10.10.143"*) echo "  OK   执行了 .sh 门户并取到 clientmac/clientip" ;;
		*) echo "  FAIL 未正确执行 .sh 门户: $out"; exit 1 ;;
	esac
	rm -f "$RDIR/portal.sh"
	out2=$(cpd_show_restore_portal)
	case "$out2" in *'<body>OK</body>'*) echo "  OK   无脚本时回退 OK 页" ;; *) echo "  FAIL 无脚本未回退 OK"; exit 1 ;; esac
) || fail=1

echo "== B2 目录里只有旧 html、没有 .sh 时回退 OK 页（不识别 html）=="
(
	ndspid=1
	. "$TS" >/dev/null 2>&1 || exit 1
	do_ndsctl() { ndsstatus="authenticated"; }
	zone_debug() { :; }
	printf '<html>LEGACY-HTML</html>' >"$RDIR/legacy.html"
	out=$(cpd_show_restore_portal)
	case "$out" in
		*'<body>OK</body>'*) echo "  OK   旧 html 未被识别，回退 OK 页" ;;
		*) echo "  FAIL 误把旧 html 当门户: $out"; exit 1 ;;
	esac
	rm -f "$RDIR/legacy.html"
) || fail=1

echo "---"
[ "$fail" = '0' ] && echo "t30 全部通过" || echo "t30 有失败项"
exit $fail
