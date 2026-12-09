include $(TOPDIR)/rules.mk

LUCI_TITLE:=LuCI support for openNDS Captive Portal
LUCI_DESCRIPTION:=Manage openNDS captive portal: zones, sessions, exemptions, \
	blacklist, router access and walled garden.
LUCI_DEPENDS:=+luci-base +rpcd-mod-file +opennds +flock +iw
LUCI_PKGARCH:=all

PKG_NAME:=luci-app-opennds-manager
PKG_VERSION:=1.0.0
PKG_RELEASE:=1
PKG_LICENSE:=Apache-2.0
PKG_MAINTAINER:=

include $(TOPDIR)/feeds/luci/luci.mk

define Package/$(PKG_NAME)/conffiles
/etc/config/zone_detect
/etc/config/opennds_manager
endef

define Package/$(PKG_NAME)/postinst
#!/bin/sh
# 只做文件权限与目录准备：绝不修改 openNDS 的任何配置项。
# 插件所有界面数据一律从现有 /etc/config/opennds 读取，不写默认值、不清空列表。
[ -n "$${IPKG_INSTROOT}" ] || {
	chmod 755 /usr/lib/opennds/opennds-manager-api.sh
	chmod 755 /usr/lib/opennds/theme_zone_detect.sh
	chmod 755 /usr/lib/opennds/cpd_event_logger.sh
	mkdir -p /usr/lib/opennds/cpd/wireless /usr/lib/opennds/cpd/wired
	mkdir -p /usr/lib/opennds/cpd/blacklist
	mkdir -p /usr/lib/opennds/cpd/global
	mkdir -p /usr/lib/opennds/cpd/default/wireless /usr/lib/opennds/cpd/default/wired
	mkdir -p /usr/lib/opennds/cpd/default/blacklist
	mkdir -p /usr/lib/opennds/cpd/restore
	# 概览页轮询间隔：首次安装给默认值 5 秒；已存在则不覆盖（升级保留用户设置）
	[ -f /usr/lib/opennds/poll.conf ] || printf '5\n' >/usr/lib/opennds/poll.conf 2>/dev/null
	# FAS 配置（开关/端口真值/区域识别提示标记）：首次安装用打包的默认文件，
	# 已存在则不覆盖（升级保留用户设置）
	[ -f /etc/config/opennds_manager ] || printf '%s\n' \
		"config opennds_manager 'fas'" \
		"	option enabled '0'" \
		"	option fasport_real ''" \
		"" \
		"config opennds_manager 'notice'" \
		"	option fas_zone_dismissed '0'" >/etc/config/opennds_manager 2>/dev/null
	# 日志事件回调：把 custombinauth 指向本插件的记录脚本。
	# 只在该选项为空或仍是官方默认路径时设置，绝不覆盖用户已有的自定义脚本。
	_cba=$$(uci -q get opennds.@opennds[0].custombinauth 2>/dev/null)
	case "$$_cba" in
		'' | /usr/lib/opennds/custombinauth.sh)
			uci -q set opennds.@opennds[0].custombinauth=/usr/lib/opennds/cpd_event_logger.sh 2>/dev/null
			uci -q commit opennds 2>/dev/null
			;;
	esac
	rm -f /tmp/luci-indexcache
	rm -rf /tmp/luci-modulecache
}
exit 0
endef

define Package/$(PKG_NAME)/prerm
#!/bin/sh
# 卸载本 LuCI 插件时的清理策略，由设置页「插件相关」开关决定：
#   zone_detect.main.keep_on_uninstall = 1（或缺省）= 保留，什么都不清；
#   = 0 = 清理插件自己产生的全部数据。
# 选 A：只清插件自己的，绝不动 openNDS 原有配置（认证账本、名单等）。
[ -n "$${IPKG_INSTROOT}" ] || {
	_keep=$$(uci -q get zone_detect.main.keep_on_uninstall 2>/dev/null)
	case "$$_keep" in 0) ;; *) exit 0 ;; esac

	# 插件产生的日志文件（路径取 log_path，空=/tmp）
	_lp=$$(uci -q get zone_detect.main.log_path 2>/dev/null)
	[ -n "$$_lp" ] || _lp=/tmp
	rm -f "$$_lp/cpd-events.log"

	# 上传的门户 / 恢复门户 / 轮询间隔
	rm -rf /usr/lib/opennds/cpd/restore
	rm -f /usr/lib/opennds/poll.conf

	# 本插件挂的日志回调：只在仍指向我们的脚本时清回官方默认，
	# 不覆盖用户自己的 custombinauth
	_cba=$$(uci -q get opennds.@opennds[0].custombinauth 2>/dev/null)
	if [ "$$_cba" = '/usr/lib/opennds/cpd_event_logger.sh' ]; then
		uci -q delete opennds.@opennds[0].custombinauth 2>/dev/null
		uci -q commit opennds 2>/dev/null
	fi

	# 插件自己的 UCI 配置（区域识别 / 日志路径 / 卸载开关 / FAS 开关与提示标记）
	rm -f /etc/config/zone_detect /etc/config/opennds_manager
}
exit 0
endef

# call BuildPackage - OpenWrt buildroot signature
$(eval $(call BuildPackage,$(PKG_NAME)))

