# OpenNDS LuCI 插件 · 项目长期约定

## 1. 演示与文档的关系（用户定调，最高优先级）

- `汇总/*/*.html` 是**用户手改的 UI 事实源**，助手**只读不改**，任何改动都必须由用户自己做。
- **开发文档永远围绕演示 HTML 和操作逻辑来写**。演示变了，文档跟着改；不是让演示迁就文档。
- **禁止**说「演示没有画」「演示未体现」「演示与文档对不上」这类话，也不要把这类对比写进文档正文。文档直接陈述要求即可。
- 发现演示与源码行为不一致时，只在回复里说明事实，由用户决定改不改 HTML。

## 2. 事实判断必须查证

涉及 openNDS 行为的结论，必须查 `opennds`（配置）、`sh/` 脚本、openNDS 源码（`src/auth.c`、`fw_iptables.c`、`conf.c`、`main.c`、`init.d/opennds`）或官方文档，不允许凭印象。流程要自己模拟跑一遍（写 Python/shell 脚本复现）再下结论。

## 3. 交互约定

- 提问一个一个来，不要一次抛多个待定项。
- 用大白话解释，例子单独框出来（`> 📌 例子`），框外是解释。
- 演示 HTML 里凡是**不会写进代码、由助手加的说明文字，一律用紫色**（含页头标题/描述）；只有真实界面文案（会写进代码的）才用正常色。用户靠颜色区分两者，漏标会追责。
- 用户要的原生 OpenWrt/LuCI 确认弹窗要朴素：只有一句正文 + 取消/上传按钮，不要大圆角/阴影/深遮罩等花哨样式；文件夹确认文案只写"确定上传 文件夹名？"，不加括号补充说明。

## 4. 定名（不变）

- 包名 `luci-app-opennds-cpd`
- 后端脚本 `/usr/lib/opennds/opennds-cpd-api.sh`（唯一，argv[1]=页面名）
- 视图 `view/opennds_cpd/{overview,zone,session,exempt,blacklist,router,walledgarden,settings}.js`（8 个）
- 门户库 `/usr/lib/opennds/cpd/{wireless,wired,blacklist}/` + `cpd/default/*/default.sh`
- 分发脚本 `theme_zone_detect.sh`
- 黑名单配置 `/etc/config/zone_blacklist`
- 区域缓存 `/etc/config/zone_detect`（键 `scope` / `wireless` / `wired` = 区域识别页，`session_scope` / `session_snapshot` = 会话页；`zone_markers` 是 `/usr/lib/opennds/zone_markers` 文件，不是 uci 键）

## 5. 日志页方案（2026-12-01 定稿，已落代码 r17）

- 日志文件默认 `/tmp`（内存盘，重启清空），用户可在日志页改路径存 UCI；路径非 `/tmp`（含留空=默认）时红字说明隐藏。
- 改保存位置时**迁移已有日志**到新路径，不清空、不新建。
- 日志内容是**结构化事件行**（`时间|来源|事件|MAC|IP|网络连接点|备注`）；演示页里的 openNDS syslog 文本仅为演示数据，不照搬。
- 五种放行靠回调 `method`+`custom` 区分：`client_auth`=客户端点门户；`ndsctl_auth`+custom 空=手动执行命令；`ndsctl_auth`+custom=`cpd_auto_restore`=重启后走我们的自动恢复；`preemptive_auth`+custom=`auth_restore`=nds 重启在线自己恢复；`preemptive_auth`+custom 以 `preemptivemac-` 开头=自动认证列表。
- 卸载插件保留开关选 **A**：只清插件自己的（zone_detect、上传门户、日志、poll.conf），不动 openNDS 原有配置。
- 设置页新增「最大页面限制」(`max_page_size`)，清空=删键=回落默认 10240。
- `cpd_event_logger.sh` 是被官方 `binauth_log.sh` **source** 的 custombinauth，末尾只能用 `return 0` 返回，绝不能 `exit 0`——否则父脚本还没写 authlog / 输出配额就被终止，会破坏官方 `auth_restore`。t31 有 source 后父脚本继续执行的回归用例。

## 6. 数值字段口径（2026-12-02 定稿）

- 数字输入框占位符一律写**默认值数字**（1440/30/120/250/15/0），不写"默认XX"或"例如XX"；FUP 限速框例外（0 不允许输入，保留"例如 2048/4096"）。
- 界面说明统一写"设置值为 0 时表示使用默认值。"，不再写"不限制"。
- `preemptivemac` 条目的五个值（时长/速率/配额）**持续生效**：会话到期后按原值重新认证、循环；只有条目写 0 才用全局默认值。
- FUP 的 `fup_*_throttle_rate`：`==0` 是"配额超限解除认证"，`>0` 才是限速。限速框 `min=1`，填 0 点保存在输入框下方就地显示"无效输入"，不弹横幅。
- `ndsctl auth` 七参数：标识/时长(分)/上传速率/下载速率/上传配额/下载配额/customstring；0 和空串都回退全局（全局 0 才不限）；客户端须在线且为预认证状态。
