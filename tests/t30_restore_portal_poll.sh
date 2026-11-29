#!/bin/sh
# t30：恢复门户自定义展示 + 概览页轮询间隔持久化
#
# 1) 恢复门户：用户上传的网页（单文件 或 含 theme.html 的文件夹）存到 cpd/restore/，
#    二者互斥覆盖；放行成功后主题脚本展示这个网页，没上传则用极简 OK 页兜底。
#    放行代码始终在插件（cpd_auto_restore），用户门户只负责展示。
# 2) 轮询间隔：poll get/set 读写 poll.conf（随插件安装，卸载即删），
#    只接受 0/2/5/10，缺省 5。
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

echo "== A2 上传单文件网页 =="
mkdir -p "$S/up/u1"
printf '<!DOCTYPE html><html>我的恢复门户</html>\n' >"$S/up/u1/welcome.html"
out=$(call restoreportal upload_store u1 file welcome.html)
ck "上传单文件返回 ok" '"ok":1' "$out"
[ -f "$RDIR/welcome.html" ] && echo "  OK   单文件落到 restore 目录" || { echo "  FAIL 单文件未落盘"; fail=1; }
st=$(call restoreportal status)
ck "status 带回 configured=true" '"configured":true' "$st"
ck "status 名字是 welcome" '"name":"welcome"' "$st"

echo "== A3 上传文件夹（theme.html 主文件）覆盖单文件 =="
mkdir -p "$S/up/u2/mysite/img"
printf '<!DOCTYPE html><html>folder portal</html>\n' >"$S/up/u2/mysite/theme.html"
printf 'PNG' >"$S/up/u2/mysite/img/logo.png"
out=$(call restoreportal upload_mkdir u2 mysite img)
ck "建子目录返回 ok" '"ok":1' "$out"
out=$(call restoreportal upload_store u2 dir mysite)
ck "上传文件夹返回 ok" '"ok":1' "$out"
[ -f "$RDIR/mysite/theme.html" ] && echo "  OK   theme.html 落盘" || { echo "  FAIL theme.html 未落盘"; fail=1; }
[ ! -e "$RDIR/welcome.html" ] && echo "  OK   单文件被互斥清掉" || { echo "  FAIL 旧单文件仍在"; fail=1; }
st=$(call restoreportal status)
ck "status kind=dir" '"kind":"dir"' "$st"

echo "== A4 非网页后缀被拒 =="
mkdir -p "$S/up/u3"
printf 'x' >"$S/up/u3/bad.sh"
out=$(call restoreportal upload_store u3 file bad.sh 2>/dev/null)
case "$out" in *'"ok":1'*) echo "  FAIL 非网页后缀竟通过"; fail=1;; *) echo "  OK   非网页后缀被拒";; esac

echo "== A5 文件夹缺 theme.* 被拒 =="
mkdir -p "$S/up/u4/nomain"
printf 'x' >"$S/up/u4/nomain/index.html"
out=$(call restoreportal upload_store u4 dir nomain 2>/dev/null)
case "$out" in *'"ok":1'*) echo "  FAIL 缺 theme.* 竟通过"; fail=1;; *) echo "  OK   缺 theme.* 被拒";; esac

echo "== A6 清理 =="
out=$(call restoreportal clean)
ck "清理返回 ok" '"ok":1' "$out"
[ ! -e "$RDIR/mysite" ] && echo "  OK   门户文件夹被清掉" || { echo "  FAIL 门户未清掉"; fail=1; }
st=$(call restoreportal status)
ck "清理后 configured=false" '"configured":false' "$st"

echo "== A7 轮询 get/set =="
g=$(call poll get)
ck "默认 5 秒" '"interval":5' "$g"
call poll set 2 >/dev/null
g=$(call poll get)
ck "设成 2 秒后读回" '"interval":2' "$g"
call poll set 0 >/dev/null
g=$(call poll get)
ck "设成 0（关闭）后读回" '"interval":0' "$g"
bad=$(call poll set 7 2>/dev/null)
case "$bad" in *'"ok":1'*) echo "  FAIL 非法间隔竟通过"; fail=1;; *) echo "  OK   非法间隔被拒";; esac
g=$(call poll get)
ck "非法值不改变原设置" '"interval":0' "$g"

# ===== B. 主题脚本放行后展示自定义门户 =====
echo "== B1 放行成功后展示用户上传的网页（放行在前、展示在后）=="
(
	ndspid=1
	. "$TS" >/dev/null 2>&1 || exit 1
	do_ndsctl() { ndsstatus="authenticated"; }   # 放行成功
	zone_debug() { :; }
	clientmac='aa:bb:cc:11:22:33'
	# 放一个自定义门户
	mkdir -p "$RDIR/mypage"
	printf '<html>HELLO-CUSTOM-PORTAL</html>\n' >"$RDIR/mypage/theme.html"
	out=$(cpd_show_restore_portal)
	case "$out" in
		*HELLO-CUSTOM-PORTAL*) echo "  OK   展示了自定义门户网页" ;;
		*) echo "  FAIL 未展示自定义门户"; exit 1 ;;
	esac
	# 清掉后再看是否回退 OK 页
	rm -rf "$RDIR/mypage"
	out2=$(cpd_show_restore_portal)
	case "$out2" in *'<body>OK</body>'*) echo "  OK   无门户时回退 OK 页" ;; *) echo "  FAIL 无门户未回退 OK"; exit 1 ;; esac
) || fail=1

echo "== B2 单文件门户也能展示 =="
(
	ndspid=1
	. "$TS" >/dev/null 2>&1 || exit 1
	do_ndsctl() { ndsstatus="authenticated"; }
	zone_debug() { :; }
	printf '<html>SINGLE-FILE-PORTAL</html>\n' >"$RDIR/single.mht"
	out=$(cpd_show_restore_portal)
	case "$out" in *SINGLE-FILE-PORTAL*) echo "  OK   展示了单文件门户" ;; *) echo "  FAIL 单文件门户未展示"; exit 1 ;; esac
	rm -f "$RDIR/single.mht"
) || fail=1

echo "---"
[ "$fail" = '0' ] && echo "t30 全部通过" || echo "t30 有失败项"
exit $fail
