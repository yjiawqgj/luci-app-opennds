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
endef

define Package/$(PKG_NAME)/postinst
#!/bin/sh
# 只做文件权限与目录准备：绝不修改 openNDS 的任何配置项。
# 插件所有界面数据一律从现有 /etc/config/opennds 读取，不写默认值、不清空列表。
[ -n "$${IPKG_INSTROOT}" ] || {
	chmod 755 /usr/lib/opennds/opennds-manager-api.sh
	chmod 755 /usr/lib/opennds/theme_zone_detect.sh
	mkdir -p /usr/lib/opennds/cpd/wireless /usr/lib/opennds/cpd/wired
	mkdir -p /usr/lib/opennds/cpd/blacklist
	mkdir -p /usr/lib/opennds/cpd/global
	mkdir -p /usr/lib/opennds/cpd/default/wireless /usr/lib/opennds/cpd/default/wired
	mkdir -p /usr/lib/opennds/cpd/default/blacklist
	mkdir -p /usr/lib/opennds/cpd/restore
	# 概览页轮询间隔：首次安装给默认值 5 秒；已存在则不覆盖（升级保留用户设置）
	[ -f /usr/lib/opennds/poll.conf ] || printf '5\n' >/usr/lib/opennds/poll.conf 2>/dev/null
	rm -f /tmp/luci-indexcache
	rm -rf /tmp/luci-modulecache
}
exit 0
endef

define Package/$(PKG_NAME)/prerm
#!/bin/sh
# 卸载本 LuCI 插件时清掉它自己产生的数据：恢复门户网页 + 轮询间隔设置。
# 都不在 conffiles 里，卸载即消失；重装回到默认，不沿用旧设置。
[ -n "$${IPKG_INSTROOT}" ] || {
	rm -rf /usr/lib/opennds/cpd/restore
	rm -f /usr/lib/opennds/poll.conf
}
exit 0
endef

# call BuildPackage - OpenWrt buildroot signature
$(eval $(call BuildPackage,$(PKG_NAME)))

