#!/bin/sh
# openNDS CPD 事件记录脚本（custombinauth）
#
# 挂法：uci set opennds.@opennds[0].custombinauth=/usr/lib/opennds/cpd_event_logger.sh
# 本脚本由官方 /usr/lib/opennds/binauth_log.sh 在 exitlevel=0 时 source（. 引入），
# 因此继承它的位置参数与变量：
#   $1 = method（原始方法名：client_auth / ndsctl_auth / preemptive_auth /
#        idle_deauth / timeout_deauth / shutdown_deauth / client_deauth /
#        ndsctl_deauth / downquota_deauth / upquota_deauth / auth_client）
#   $2 = clientmac
#   $5 = session_start（认证类方法）
#   $6 = session_end（认证类方法）
#   $8 = custom data（base64 编码，仅认证类其它方法；auth_client 在 $7）
#   $custom / $customdata / $clientip / $client_zone / $action 由 binauth_log.sh 设好
#
# 只记录 openNDS 运行期间的认证/解除认证类事件。不碰 exitlevel / 会话参数，
# 不影响放行与 auth_restore。结构化事件行：
#   时间|来源|事件|MAC|IP|网络连接点|备注
#
# 日志文件：<log_path>/cpd-events.log，log_path 取 zone_detect.main.log_path，
# 空或 /tmp = /tmp（内存盘，重启清空）。

# ------- 日志路径 -------
_log_path=$(uci -q get 'zone_detect.main.log_path' 2>/dev/null)
[ -n "$_log_path" ] || _log_path='/tmp'
_log_file="$_log_path/cpd-events.log"

# ------- 事件行上限（超出砍最老，避免磨损闪存）-------
_max_lines=1000

# ------- 工具：还原 custom -------
# custom 到达 binauth 可能是明文（ndsctl auth 直接传），也可能是 base64
# （libopennds.sh 的 auth_restore 等内部调用会编码）。两种都认：
# 先看原串是否已是已知明文标记，否则再 base64 解码。
_decode_custom() {
	[ -n "$1" ] || return 0
	case "$1" in
		cpd_auto_restore | auth_restore | preemptivemac-* | empty) printf '%s' "$1"; return ;;
	esac
	ndsctl b64decode "$1" 2>/dev/null | tr -d '\n\r'
}

# ------- 工具：时间戳 -------
_stamp() { date '+%Y-%m-%d %H:%M:%S'; }

# ------- 工具：session_end(epoch) → 可读时间 -------
_fmt_end() {
	case "$1" in '' | *[!0-9]*) printf '%s' '—' ;; *) date -d "@$1" '+%Y-%m-%d %H:%M' 2>/dev/null || printf '%s' '—' ;; esac
}

# ------- 工具：剩余时间（session_end - now）→ "N小时M分" -------
_fmt_left() {
	case "$1" in '' | *[!0-9]*) printf '%s' '—'; return ;; esac
	local now left h m
	now=$(date +%s)
	left=$(( $1 - now ))
	[ "$left" -lt 0 ] && left=0
	h=$(( left / 3600 )); m=$(( (left % 3600 + 59) / 60 ))
	if [ "$h" -gt 0 ]; then printf '%s小时%s分' "$h" "$m"; else printf '%s分' "$m"; fi
}

# ------- 写一行事件（追加 + 封顶）-------
# $1=来源 $2=事件 $3=MAC $4=IP $5=连接点 $6=备注
_emit() {
	mkdir -p "$_log_path" 2>/dev/null || return 0
	printf '%s|%s|%s|%s|%s|%s|%s\n' \
		"$(_stamp)" "$1" "$2" "${3:--}" "${4:--}" "${5:--}" "${6:--}" >> "$_log_file" 2>/dev/null || return 0
	# 封顶：超出行数则保留最后 _max_lines 行，并记一条"自动清理"事件
	local n
	n=$(wc -l < "$_log_file" 2>/dev/null)
	case "$n" in '' | *[!0-9]*) n=0 ;; esac
	if [ "$n" -gt "$_max_lines" ]; then
		local tmp="$_log_file.tmp.$$"
		tail -n "$_max_lines" "$_log_file" > "$tmp" 2>/dev/null && mv "$tmp" "$_log_file" 2>/dev/null || return 0
		printf '%s|%s|%s|%s|%s|%s|%s\n' \
			"$(_stamp)" '操作' '自动清理' '—' '—' '—' \
			"超过 $_max_lines 行，保留最近 $_max_lines 行" >> "$_log_file" 2>/dev/null
	fi
}

# ------- 网络连接点：LocalZone:wlan0 → wlan0；带 MeshZone 的也取 interface -------
_zone() {
	local z="$1"
	[ -z "$z" ] && printf '%s' '—' && return
	case "$z" in
		LocalZone:*) printf '%s' "${z#LocalZone:}" ;;
		MeshZone:*LocalInterface:*) printf '%s' "${z##*LocalInterface:}" ;;
		*) printf '%s' "$z" ;;
	esac
}

# ============================================================
# 事件分发（$1 是原始 method；source 后位置参数继承 binauth_log.sh）
# ============================================================
_m="${1:-}"
_mac="${2:-}"
_ip="${clientip:-}"
_zn="$(_zone "$client_zone")"

case "$_m" in
	auth_client)
		# 客户端请求认证（门户提交验证）：不是成功事件，剔除
		;;

	client_auth)
		# 客户端点门户认证成功 → 通过认证，备注带到期时间
		_emit '后端' '通过认证' "$_mac" "$_ip" "$_zn" "到期:$(_fmt_end "$6")"
		;;

	ndsctl_auth)
		# ndsctl auth：靠 custom 区分「执行认证」与「我们的自动恢复」
		_c="$(_decode_custom "${custom:-${customdata:-$8}}")"
		case "$_c" in
			cpd_auto_restore) _emit '后端' '接续认证' "$_mac" "$_ip" "$_zn" "剩余:$(_fmt_left "$6")" ;;
			*)                _emit '后端' '执行认证' "$_mac" "$_ip" "$_zn" "到期:$(_fmt_end "$6")" ;;
		esac
		;;

	preemptive_auth)
		# preemptive_auth：靠 custom 区分「nds 重启自己恢复」与「自动认证列表」
		_c="$(_decode_custom "${custom:-${customdata:-$8}}")"
		case "$_c" in
			auth_restore)    _emit '后端' '重启恢复' "$_mac" "$_ip" "$_zn" "剩余:$(_fmt_left "$6")" ;;
			preemptivemac-*) _emit '后端' '自动认证' "$_mac" "$_ip" "$_zn" "到期:$(_fmt_end "$6")" ;;
			*)               _emit '后端' '自动认证' "$_mac" "$_ip" "$_zn" "到期:$(_fmt_end "$6")" ;;
		esac
		;;

	idle_deauth)      _emit '后端' '空闲超时' "$_mac" "$_ip" "$_zn" '—' ;;
	timeout_deauth)   _emit '后端' '会话到期' "$_mac" "$_ip" "$_zn" '—' ;;
	downquota_deauth) _emit '后端' '超额取消认证' "$_mac" "$_ip" "$_zn" '—' ;;
	upquota_deauth)   _emit '后端' '超额取消认证' "$_mac" "$_ip" "$_zn" '—' ;;
	shutdown_deauth)  _emit '后端' '关闭标记' "$_mac" "$_ip" "$_zn" '—' ;;
	client_deauth)    _emit '后端' '解除认证' "$_mac" "$_ip" "$_zn" '—' ;;
	ndsctl_deauth)    _emit '后端' '解除认证' "$_mac" "$_ip" "$_zn" '—' ;;
	*) ;;
esac

# 本脚本是由 binauth_log.sh 用 `.` source 进来的：父脚本后面还要写认证库、
# 输出配额、按 exitlevel 返回。这里绝不能 `exit 0`，否则会在父脚本写完
# authlog 之前把整个 binauth 进程终止，破坏 auth_restore 与配额回读。
return 0 2>/dev/null || exit 0
