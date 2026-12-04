/*
 * openNDS 概览（仪表盘） · openNDS CPD（LuCI view）
 * 照《OpenNDS概览.md》：运行状态（开关+重启）、客户端统计（筛选器）、网络接口、
 * 无线接入点、客户端列表（搜索/排序/行内 6 按钮）+ 编辑/详情弹窗。
 * 开关与重启都是：二次确认 → 暂存请求键 → openwrt 原生应用流程（原生等待弹窗）；
 * 真正的启停/重启由后端 apply_worker 在应用之后执行。
 * 5 秒自动轮询，弹窗打开期间暂停。
 */
'use strict';
'require view';
'require ui';
'require dom';

var CPD = null;

var CSS = '\
.ovd-page{max-width:none;width:100%;padding:18px 4px 60px;color:#222a31}\
.ovd-sec{padding:18px 0 6px}\
.ovd-sec h3{font-size:15px;font-weight:650;margin:0 0 4px}\
.ovd-divider{border:0;border-top:1px solid #d7dde3;margin:8px 0 0}\
.ovd-status-line{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 0 2px}\
.ovd-dot{width:10px;height:10px;border-radius:50%;background:#2e9468;box-shadow:0 0 0 3px #e4f4ec;flex:none}\
.ovd-dot.off{background:#c94848;box-shadow:0 0 0 3px #fbe8e8}\
.ovd-dot.busy{background:#d98c13;box-shadow:0 0 0 3px #fbeed6}\
.ovd-switch{position:relative;width:42px;height:24px;flex:none;padding:0;border:1px solid #c9d2da;border-radius:999px;background:#e3e8ec;cursor:pointer;transition:background .15s,border-color .15s}\
.ovd-switch .knob{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(20,30,40,.22);transition:transform .15s}\
.ovd-switch[aria-checked="true"]{background:#2e9468;border-color:#2e9468}\
.ovd-switch[aria-checked="true"] .knob{transform:translateX(18px)}\
.ovd-switch.busy{background:#d98c13;border-color:#d98c13}\
.ovd-switch.busy .knob{transform:translateX(18px)}\
.ovd-switch.busy.off{background:#d98c13;border-color:#d98c13}\
.ovd-switch.busy.off .knob{transform:translateX(0)}\
/* 四块控制卡片：运行状态 → 休眠 → 启用 → 服务，宽屏一行、窄屏折行 */\
/* 运行卡按底部说明文字宽度定（约 1.3 份容纳 21 字一行），其余三张平分 */\
.ovd-ctrl-grid{display:grid;grid-template-columns:minmax(0,1.3fr) repeat(3,minmax(0,1fr));gap:12px;margin-top:14px}\
.ovd-ctrl{background:#fff;border:1px solid #d7dde3;border-radius:8px;padding:15px 16px 14px;min-width:0}\
.ovd-ctrl-name{font-size:12px;color:#657585;margin-bottom:10px}\
.ovd-ctrl-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}\
.ovd-ctrl-title{display:flex;align-items:center;gap:8px;min-width:0}\
.ovd-ctrl-text{font-size:20px;font-weight:650;letter-spacing:.4px;white-space:nowrap;color:#657585}\
.ovd-ctrl-text.on{color:#2e9468}\
.ovd-ctrl-text.off{color:#657585}\
.ovd-ctrl-text.run-off{color:#c94848}\
.ovd-ctrl-text.busy{color:#c07a0c}\
.ovd-status-scroll{width:190px;overflow:hidden;white-space:nowrap;flex:none}\
.ovd-ctrl-text.busy.hint-long{display:inline-flex;white-space:nowrap;font-size:14px;font-weight:500;letter-spacing:0;color:#c07a0c}\
.ovd-marquee-seg{display:inline-block;white-space:nowrap;padding-right:60px}\
.ovd-ctrl-text.busy.hint-long.entering{animation:ovd-marquee-in 3.7s linear}\
.ovd-ctrl-text.busy.hint-long.looping{animation:ovd-marquee 16s linear infinite}\
@keyframes ovd-marquee-in{0%{transform:translateX(190px)}100%{transform:translateX(0)}}\
@keyframes ovd-marquee{0%{transform:translateX(0)}100%{transform:translateX(-50%)}}\
.ovd-ctrl-text.pending{color:#9aa6b2}\
.ovd-ctrl-op{height:24px;margin-top:10px;display:flex;align-items:center;justify-content:space-between;gap:8px}\
.ovd-mini-btn{font-family:inherit;font-size:11px;color:#222a31;background:#fff;border:1px solid #d7dde3;border-radius:4px;height:24px;padding:0 8px;cursor:pointer}\
.ovd-mini-btn:disabled{opacity:.45;cursor:default;background:#f7f9fa}\
/* 刷新间隔：右侧带「自动刷新」文字的紧凑下拉，和左边的重启按钮两端对称 */\
.refresh-wrap{display:inline-flex;align-items:center;gap:5px}\
.refresh-label{font-size:11px;color:#657585}\
.ovd-poll-sel{font-family:inherit;font-size:11px;color:#222a31;background:#fff;border:1px solid #d7dde3;border-radius:4px;height:24px;padding:0 2px;cursor:pointer;max-width:62px}\
.ovd-poll-sel:focus{outline:none;border-color:#8fb8d8}\
/* 卡片说明：四张卡片同一水平线，全部左对齐 */\
.ovd-ctrl-hint{font-size:12px;color:#9aa6b2;line-height:1.6;margin-top:6px;text-align:left}\
.ovd-stat-grid{display:grid;grid-template-columns:repeat(8,1fr);gap:10px;margin-top:14px}\
.ovd-stat{font-family:inherit;text-align:left;background:#fff;border:1px solid #d7dde3;border-radius:8px;padding:14px 15px;cursor:pointer;min-width:0;color:#222a31}\
.ovd-stat:hover{border-color:#b9c6d1;background:#fafbfc}\
.ovd-stat.selected{border-color:#2274a5;background:#e7f1f8}\
.ovd-stat.selected .ovd-num{color:#1b5f8a}\
.ovd-stat.static{cursor:default;background:#fbfcfd}\
.ovd-stat.static:hover{border-color:#d7dde3;background:#fbfcfd}\
.ovd-stat.static .ovd-num{color:#9aa6b2}\
.ovd-num{display:block;font-size:24px;font-weight:650;line-height:1.2;font-variant-numeric:tabular-nums}\
.ovd-slabel{display:block;font-size:12px;color:#657585;margin-top:5px}\
.ovd-card{background:#fff;border:1px solid #d7dde3;border-radius:8px;padding:13px 14px;min-width:0}\
.ovd-iface-grid{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}\
.ovd-iface-grid .ovd-card{flex:0 1 300px;max-width:340px}\
.ovd-ap-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,162px));gap:10px;margin-top:14px;align-items:start}\
.ovd-ap{font-family:inherit;font-size:13px;line-height:1.5;text-align:left;color:#222a31;cursor:pointer;display:flex;flex-direction:column;justify-content:space-between;gap:8px;width:100%;padding:12px 13px;min-height:88px;background:#fff;border:1px solid #d7dde3;border-radius:8px;transition:border-color .12s,background .12s}\
.ovd-ap:hover{border-color:#b9c6d1;background:#fafbfc}\
.ovd-ap.selected{border-color:#2274a5;background:#e7f1f8}\
.ovd-ap.selected .ovd-ap-count-num{color:#1b5f8a}\
.ovd-iface-name{font-size:22px;font-weight:700;line-height:1.25;margin-bottom:6px;letter-spacing:.2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\
.ovd-ap-name{font-size:12.5px;font-weight:650;text-align:left;line-height:1.35;margin:0;color:#222a31;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\
.ovd-info-row{display:flex;justify-content:space-between;gap:10px;font-size:11.5px;line-height:1.7;color:#657585}\
.ovd-info-row b{color:#222a31;font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.ovd-ap-count{display:flex;align-items:baseline;gap:6px;padding:0}\
.ovd-ap-count-num{display:block;font-size:22px;font-weight:650;line-height:1.2;color:#222a31;font-variant-numeric:tabular-nums}\
.ovd-ap-count-label{display:block;font-size:11px;color:#657585;margin-top:0;line-height:1.3;white-space:nowrap}\
.ovd-mono{font-family:ui-monospace,Consolas,"Courier New",monospace}\
.ovd-listhead{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-top:6px}\
.ovd-listhead h3{margin:0}\
.ovd-count{font-size:11.5px;color:#9aa6b2}\
.ovd-search{flex:0 1 300px;min-width:220px;margin-left:auto;align-self:center;height:34px;font-size:13px;padding:0 11px;border:1px solid #d7dde3;border-radius:6px;background:#fff;color:#222a31}\
.ovd-search:focus{outline:none;border-color:#2274a5;box-shadow:0 0 0 2px #e7f1f8}\
.ovd-tablewrap{overflow-x:auto;margin-top:12px;border:1px solid #e9edf0;border-radius:8px;background:#fff}\
.ovd-tbl{width:100%;min-width:1080px;border-collapse:collapse;table-layout:fixed}\
.ovd-tbl thead th{text-align:left;font-size:11.5px;font-weight:600;color:#657585;background:#f7f9fa;padding:9px 10px;border-bottom:1px solid #d7dde3;white-space:nowrap}\
.ovd-tbl tbody td{padding:10px;border-bottom:1px solid #e9edf0;font-size:12.5px;vertical-align:middle}\
.ovd-tbl tbody tr:last-child td{border-bottom:0}\
.ovd-tbl tbody tr:hover td{background:#fafbfc}\
.ovd-sortbtn{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;display:flex;align-items:center;gap:4px;width:100%;text-align:left;cursor:pointer}\
.ovd-sortbtn:hover{color:#222a31}\
.ovd-arrow{display:inline-block;width:9px;color:#2274a5;font-size:10px;line-height:1;flex:none}\
.ovd-host{display:flex;flex-direction:column;gap:4px;min-width:0}\
.ovd-host-name{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\
.ovd-tags{display:flex;gap:4px;flex-wrap:wrap}\
.ovd-tag{font-size:10px;font-weight:500;line-height:1.5;padding:0 6px;border-radius:999px;border:1px solid;white-space:nowrap}\
.ovd-dialog .ovd-tag.big{font-size:13px;font-weight:600;padding:3px 11px;line-height:1.6}\
.ovd-tag.t-auth{color:#2e7d5b;border-color:#bfe0cf;background:#eef8f2}\
.ovd-tag.t-unauth{color:#7c8894;border-color:#dfe5ea;background:transparent}\
.ovd-tag.t-pre{color:#fff;border-color:#2e9468;background:#2e9468}\
.ovd-tag.t-trusted{color:#fff;border-color:#f0c419;background:#f0c419}\
.ovd-tag.t-black{color:#fff;border-color:#252b31;background:#252b31}\
.ovd-acts{display:flex;flex-wrap:wrap;gap:5px}\
.ovd-rowbtn{font-family:inherit;font-size:11px;color:#222a31;background:#fff;border:1px solid #d7dde3;border-radius:4px;height:26px;padding:0 8px;cursor:pointer;white-space:nowrap}\
.ovd-rowbtn:hover{background:#f4f7f9;border-color:#c4ccd4}\
.ovd-rowbtn:disabled{opacity:.45;cursor:default;background:#f7f9fa}\
.ovd-rowbtn.danger{color:#c94848;border-color:#e8c9c9}\
.ovd-rowbtn.danger:hover{background:#fdf4f4;border-color:#d9a8a8}\
.ovd-empty{text-align:center;color:#9aa6b2;font-size:12.5px;padding:26px 10px}\
.ovd-mask{position:fixed;inset:0;overflow-y:auto;overscroll-behavior:contain;background:rgba(22,30,38,.5);display:none;padding:72px 18px 28px;z-index:9999}\
.ovd-mask.on{display:block}\
.ovd-mask.confirm{z-index:10000}\
.ovd-dialog{background:#fff;border-radius:10px;width:100%;max-width:660px;margin:0 auto;box-shadow:0 18px 48px rgba(20,30,40,.24)}\
.ovd-dialog.dtl{max-width:460px}\
/* 认证二次确认：只有一句正文 + 取消/确定，无标题、内容区上下无分隔线；确定红字红框 */\
.ovd-dialog.acfm{max-width:460px}\
.ovd-dialog.acfm .ovd-dbody{padding:20px 20px 6px}\
.ovd-dialog.acfm .ovd-dfoot{border-top:0;padding-top:6px}\
.ovd-dialog.acfm .cbi-button-positive{color:#c94848;border-color:#c94848;background:#fff}\
.ovd-dialog.acfm .cbi-button-positive:hover{background:#fdf4f4}\
.ovd-dhead{padding:15px 20px;border-bottom:1px solid #d7dde3;display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}\
.ovd-dhead h3{font-size:16px;font-weight:650;margin:0}\
.ovd-dsub{font-size:11.5px;color:#9aa6b2;font-family:ui-monospace,Consolas,monospace;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\
.ovd-dbody{padding:0 20px 8px}\
.ovd-dfoot{padding:13px 20px;border-top:1px solid #d7dde3;display:flex;justify-content:flex-end;gap:8px;background:#fff;border-radius:0 0 10px 10px}\
.ovd-dsec{padding:14px 0;border-bottom:1px solid #e9edf0}\
.ovd-dsec:last-child{border-bottom:0}\
.ovd-dsec h4{font-size:13px;font-weight:650;margin:0 0 8px}\
.ovd-ed-row{display:flex;gap:12px;align-items:flex-start;padding:6px 0;flex-wrap:wrap}\
.ovd-ed-label{width:104px;flex:none;font-size:12.5px;color:#657585;padding-top:8px}\
.ovd-ed-ctrl{flex:1;min-width:0}\
.ovd-limit-input{display:flex;align-items:center;gap:8px}\
.ovd-limit-input input{max-width:150px;height:34px;padding:0 11px;border:1px solid #d7dde3;border-radius:6px;font-size:13.5px;color:#222a31;background:#fff}\
.ovd-limit-input input:disabled{background:#f4f6f8;color:#9aa6b2}\
.ovd-unit{font-size:12px;color:#657585;white-space:nowrap}\
.ovd-note{font-size:11.5px;color:#9aa6b2;line-height:1.6;margin-top:6px;max-width:470px}\
.ovd-warn{font-size:12px;color:#c94848;line-height:1.65;margin:0 0 8px;max-width:560px}\
.ovd-dtl-sec{padding:11px 0;border-bottom:1px solid #e9edf0}\
.ovd-dtl-sec:last-child{border-bottom:0}\
.ovd-dtl-sec h4{font-size:12px;font-weight:650;color:#657585;margin:0 0 4px}\
.ovd-dtl-row{display:flex;justify-content:space-between;align-items:baseline;gap:18px;padding:3px 0;font-size:12.5px;line-height:1.65}\
.ovd-dtl-k{color:#9aa6b2;flex:none}\
.ovd-dtl-v{text-align:right;color:#222a31;min-width:0;overflow-wrap:anywhere}\
.ovd-dtl-v.mono{font-family:ui-monospace,Consolas,"Courier New",monospace;font-size:12px}\
.ovd-lock-sub{font-size:12.5px;color:#657585;margin-top:6px}\
@media (max-width:900px){.ovd-stat-grid{grid-template-columns:repeat(4,1fr)}.ovd-ctrl-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ovd-ctrl-grid>.ovd-ctrl:first-child{grid-column:1/-1}}\
@media (max-width:560px){.ovd-stat-grid{grid-template-columns:repeat(2,1fr)}.ovd-ap-grid{grid-template-columns:1fr}.ovd-ctrl-grid{grid-template-columns:1fr}.ovd-ctrl-grid>.ovd-ctrl:first-child{grid-column:auto}}\
';

function ensureOvdStyle() {
	if (document.getElementById('ovd-style')) return;
	var st = document.createElement('style');
	st.id = 'ovd-style';
	st.textContent = CSS;
	document.head.appendChild(st);
}

function esc(s) {
	return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
		return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
	});
}

var TITLES = {
	online: _('在线客户端'),
	wired: _('有线客户端'),
	auth: _('已认证客户端'),
	unauth: _('未认证客户端'),
	preauth: _('自动认证'),
	trusted: _('可信任客户端'),
	blacklist: _('黑名单')
};

var LIMIT_ROWS = [
	{ k: 'maxSession', arg: 'sessiontimeout', label: _('连接时长限制'), unit: _('分钟'), ph: '1440' },
	{ k: 'uploadRate', arg: 'uploadrate', label: _('上传平均阈值'), unit: 'kb/s', ph: '0' },
	{ k: 'downloadRate', arg: 'downloadrate', label: _('下载平均阈值'), unit: 'kb/s', ph: '0' },
	{ k: 'uploadQuota', arg: 'uploadquota', label: _('上传流量配额'), unit: 'kB', ph: '0' },
	{ k: 'downloadQuota', arg: 'downloadquota', label: _('下载流量配额'), unit: 'kB', ph: '0' }
];

return view.extend({
	load: function () {
		return L.require('opennds_manager.common').then(function (m) { CPD = m; });
	},

	render: function () {
		ensureOvdStyle();
		CPD.style();

		var state = {
			running: false,
			enabled: ctlCached ? ctlCached.enabled : false,
			bootEnabled: ctlCached ? ctlCached.boot : false,
			autorun: ctlCached ? ctlCached.autorun : false,
			engaged: 1, busy: 0, scope: 'default',
			counts: {}, managed: { iface: '', ip: '' }, aps: [],
			clients: [],
			/* 本地身份覆盖（key=小写 MAC）：行内操作只写 uci 暂存，后端
			 * ov_client_row 读的是已提交配置 /etc/config/opennds，refresh
			 * 拉回来身份不变 → 标签不跟随。这里在暂存成功后立即覆盖该客户端
			 * 的 blocked/trusted/preauth/authenticated 并重绘，5 秒轮询也套用
			 * 同一份覆盖，不回滚；「复位」时清空，交回后端真实身份。 */
			localTags: {},
			/* 不默认选中任何卡片：进来先看全部客户端，点哪张卡筛哪类
			 * （2026-11-19 用户口径，此前默认选中「在线客户端」） */
			filter: null, ap: null, query: '', fupEnabled: true,
			confErr: '',
			sortKey: null, sortDir: 1
		};
		var locked = false, pollTimer = null, runPollTimer = null, modalOpen = 0;
		/* 概览数据轮询间隔（秒）：0=关闭。独立于运行开关，持久化在插件文件。 */
		var pollInterval = 5, pollSelect = null;
		/* 启停失败横幅：必须在状态后来改正时撤掉，不能常驻到下次刷新。 */
		var runNotice = null, lastRunWant = '';
		var savedBodyOverflow = '';
		var editRow = null, editIsPreEntry = false;
		/* 弹窗打开时锁住页面滚动：滚轮只作用于遮罩内的弹窗，
		 * 页面本身不可滚动，全程只出现弹窗这一条滚动条；关闭后恢复。 */
		function modalEnter() {
			if (modalOpen === 0) {
				savedBodyOverflow = document.body.style.overflow;
				document.body.style.overflow = 'hidden';
			}
			modalOpen++;
		}
		function modalLeave() {
			if (modalOpen > 0) modalOpen--;
			if (modalOpen === 0) document.body.style.overflow = savedBodyOverflow;
		}

		/* 开关过渡态（2026-11-22 用户口径）：点关闭/开启后，等待后端真正生效
		 * 的这几秒里，按钮与文字显示黄色「正在关闭 / 正在启动」，而不是继续
		 * 显示旧的绿色/红色——避免用户以为没点上。下一轮轮询确认 running
		 * 到达目标后才清除，切回红色「未运行」/绿色「运行」。
		 * 原生 apply 流程会刷新页面，所以过渡态用 sessionStorage 跨刷新保留；
		 * 带时间戳，超过 90 秒视为 stale 直接丢弃，避免卡在黄灯。 */
		var TRANS_KEY = 'cpd.runTransition';
		function transitionRead() {
			try {
				var v = sessionStorage.getItem(TRANS_KEY);
				if (!v) return null;
				var p = v.split('|');
				if (p[0] !== 'off' && p[0] !== 'on') { sessionStorage.removeItem(TRANS_KEY); return null; }
				var ts = Number(p[1]);
				if (!ts || Date.now() - ts > 45000) { sessionStorage.removeItem(TRANS_KEY); return null; }
				return p[0];
			} catch (e) { return null; }
		}
		var TRANS_TTL = 45000; // 黄灯最多挂 45 秒；后端停/起慢也不能一直挂
		var transitionTs = 0;
		function transitionSet(want) {
			transitionTs = Date.now();
			clearCloseHintTimer();
			try { sessionStorage.setItem(TRANS_KEY, want + '|' + transitionTs); } catch (e) {}
		}
		function transitionClear() {
			transition = null;
			transitionTs = 0;
			clearCloseHintTimer();
			try { sessionStorage.removeItem(TRANS_KEY); } catch (e) {}
		}
		/* 关闭方向：「正在关闭」后面带 10 秒倒计时；倒计时结束仍未确认关掉，
		 * 状态文字换成循环滚动提示语，免得用户反复点。
		 * 过渡结束/转向时清掉定时器。 */
		var CLOSE_COUNTDOWN_SEC = 10;
		var closeHintTimer = null;
		var closeEnterTimer = null;
		var closeTickTimer = null;
		var closeHinted = false;
		function clearCloseHintTimer() {
			if (closeHintTimer) { window.clearTimeout(closeHintTimer); closeHintTimer = null; }
			if (closeEnterTimer) { window.clearTimeout(closeEnterTimer); closeEnterTimer = null; }
			if (closeTickTimer) { window.clearInterval(closeTickTimer); closeTickTimer = null; }
			closeHinted = false;
		}
		/* 跑马灯：往状态文字容器里放两份相同提示，中间用 CSS 的段间距隔开。
		 * 首次先从右侧滑入（entering），结束后切无缝循环（looping）——
		 * 同一时刻只有一个动画控制 transform，避免两个动画抢同一属性。 */
		var CLOSE_HINT_MSG = _('如果一直显示正在关闭请不要重复点击开关，可以刷新页面查看状态，也可以继续其它操作，或者等待自行关闭。');
		function setCloseHintMarquee(el) {
			/* 幂等：已经是跑马灯（有两段）就不重建，免得轮询刷新时动画反复重启 */
			if (el.querySelector && el.querySelector('.ovd-marquee-seg')) return;
			el.textContent = '';
			el.appendChild(E('span', { 'class': 'ovd-marquee-seg' }, CLOSE_HINT_MSG));
			el.appendChild(E('span', { 'class': 'ovd-marquee-seg' }, CLOSE_HINT_MSG));
			el.className = 'ovd-ctrl-text busy hint-long entering';
			closeEnterTimer = window.setTimeout(function () {
				closeEnterTimer = null;
				el.classList.remove('entering');
				el.classList.add('looping');
			}, 3700);
		}
		var transition = transitionRead(); // 'off' | 'on' | null
		/* 刷新回来时把时间戳也读出来，页面存活期间同样能判超时 */
		try {
			if (transition) {
				var rawTs = Number((sessionStorage.getItem(TRANS_KEY) || '').split('|')[1]);
				if (rawTs) transitionTs = rawTs;
			}
		} catch (e) {}
		/* 超时兜底：超过 TRANS_TTL 仍未确认到位，直接撤黄灯按真实状态显示。
		 * 运行开关已改成直连 start/stop，正常几秒内收尾；这里只防异常卡死。 */
		function transitionExpired() {
			return !!(transition && transitionTs && (Date.now() - transitionTs > TRANS_TTL));
		}

		function clearRunNotice() {
			if (!runNotice) return;
			CPD.dismissNotice(runNotice);
			runNotice = null;
		}
		/* 失败横幅是常驻的：后端后来真的到了目标状态（比如 worker 慢了一拍、
		 * 会话过期重登后又生效），必须把横幅撤掉，不能留下"未运行 + 未能完全停止"。 */
		function maybeClearRunNotice() {
			if (!runNotice || !lastRunWant) return;
			if (state.running === (lastRunWant === '1')) clearRunNotice();
		}

		/* LuCI 官方会话过期：luci.js 的 notifySessionExpiry 抛 SessionError
		 * （modules/luci-base/root/etc/config/luci: sessiontime 3600 秒）。
		 * 这类失败不是"NDS 没停成"：停止轮询、撤黄灯、不弹横幅，
		 * 等 LuCI 自带的登录弹窗完成登录后整页重建，再按真实状态显示。 */
		function isSessionError(e) {
			return !!(e && (e.name === 'SessionError' ||
				/session.*expired|login session is expired/i.test(String(e.error || ''))));
		}
		function sessionInterrupted() {
			if (runPollTimer) {
				window.clearTimeout(runPollTimer);
				runPollTimer = null;
			}
			transitionClear();
			locked = false;
			renderStatus();
		}

		/* 三张「配置类」卡片（接管/进程/服务）的状态缓存。
		 * 重启按钮和页面刷新都会重绘整页；刷新后首屏若按默认 false 渲染，
		 * 那三张卡会先闪成「未接管/禁止/已关闭」，约两秒后数据回来才恢复。
		 * 用户口径是「点哪个开关，其余三个都要保持自己的状态」，所以这里
		 * 把三卡状态写进 sessionStorage，刷新后立即用缓存值画，等真实数据
		 * 回来再校正；首次打开没有缓存时才显示「读取中…」。 */
		var CTL_CACHE_KEY = 'cpd.ctlCache';
		function ctlCacheLoad() {
			try {
				var v = sessionStorage.getItem(CTL_CACHE_KEY);
				if (!v) return null;
				var p = v.split('|');
				if (p.length < 3) return null;
				return { enabled: p[0] === '1', autorun: p[1] === '1', boot: p[2] === '1' };
			} catch (e) { return null; }
		}
		function ctlCacheSave() {
			try {
				sessionStorage.setItem(CTL_CACHE_KEY,
					(state.enabled ? '1' : '0') + '|' +
					(state.autorun ? '1' : '0') + '|' +
					(state.bootEnabled ? '1' : '0'));
			} catch (e) {}
		}
		var ctlCached = ctlCacheLoad();

		var body = E('div', { 'class': 'ovd-page' });

		/* ---------- 顶部提示条（只剩「配置无法解析」这一种） ---------- */
		function renderWarnbar() {
			renderConfBar();
		}

		/* 配置解析失败：uci 读写都会失败，必须直说 */
		var confBar = E('div', { 'class': 'cpd-warnbar', 'style': 'display:none' });

		function renderConfBar() {
			if (!confBar) return;
			if (!state.confErr) {
				confBar.style.display = 'none';
				return;
			}
			confBar.innerHTML = '';
			confBar.appendChild(E('span', {},
				_('openNDS 配置文件无法解析，读取与写入都会失败：%s。请先在 SSH 里修复 /etc/config/opennds（uci show opennds 可看到具体行号）。')
					.format(state.confErr)));
			confBar.style.display = '';
		}

		/* ---------- 数据拉取与 5 秒轮询 ----------
		 * 只发一个 dashboard 请求：后端一次解析 ndsctl、一次读 uci，
		 * 状态与客户端列表一起回来（之前两个请求串行，首屏要等两轮）。
		 * 5 秒一档：客户端认证完最多 5 秒就上卡（10 秒时用户反馈
		 * 「认证后要等十几秒才能看到」）。
		 * 另外两条规矩：
		 * ① 上一轮没回来就不发下一轮（否则请求会越积越多）；
		 * ② 失败只占一条通知栏、同一原因不重复弹。 */
		var refreshing = false;
		var offTimer = null;
		var loaded = false;

		/* 轮询确认 running 到达本次目标后，撤掉黄灯恢复常规配色。
		 * 只在状态"稳下来"时清：点关闭时旧值可能仍是 true，不能提前撤。 */
		function settleTransition() {
			if (!transition) return;
			if ((transition === 'off' && state.running === false) ||
				(transition === 'on' && state.running === true)) {
				transition = null;
				transitionClear();
			}
		}

		function applyStatus(st) {
			if (!st || !st.ok) return;
			state.enabled = st.enabled === 1;
			state.bootEnabled = (st.boot === 1 || st.boot === true);
			state.autorun = (st.autorun === 1 || st.autorun === true);
			state.engaged = st.engaged;
			state.busy = st.busy;
			state.fupEnabled = (st.fupEnabled === 1 || st.fupEnabled === true);
			ctlCacheSave();
			state.scope = st.session_scope || 'default';
			state.counts = st.counts || {};
			state.defaultSession = st.defaultSession || '';
			state.managed = st.managed || { iface: '', ip: '' };
			state.aps = st.aps || [];
			state.confErr = st.confErr || '';

			if (st.running === 1) {
				if (offTimer) { window.clearTimeout(offTimer); offTimer = null; }
				state.running = true;
				settleTransition();
				return;
			}
			/* 刚变成「未运行」：procd 重启 openNDS 时进程会短暂消失，一次轮询
			 * 撞上就翻红会来回闪。1.2 秒后复核一次，仍是未运行才真的翻红。
			 * 但开关操作进行中不做这个延迟：运行开关自己轮询 run_state 收尾，
			 * 这里再压 1.2 秒就会在横幅消失后多显示约 2 秒「运行」。 */
			if (state.running && !offTimer && !locked) {
				offTimer = window.setTimeout(function () {
					offTimer = null;
					CPD.api('overview', 'run_state').then(function (j) {
						if (j && j.ok) {
							state.running = (j.running === 1);
							settleTransition();
							renderStatus();
							maybeClearRunNotice();
						}
					}).catch(function () {});
				}, 1200);
				return;
			}
			state.running = false;
			settleTransition();
		}

		function renderAllSafe() {
			/* 任何一段渲染抛异常都不能连累后面的区块 */
			[renderStatus, renderBoot, renderAutorun, renderEnabled, renderWarnbar, renderStats, renderIface, renderAps, renderList]
				.forEach(function (fn) {
					try { fn(); } catch (e) {
						if (window.console && console.error) console.error('[opennds-manager] render', e);
					}
				});
		}

		function refresh() {
			if (refreshing) return Promise.resolve();
			refreshing = true;
			return CPD.api('overview', 'dashboard').then(function (st) {
				refreshing = false;
				CPD.clearOnce();
				applyStatus(st);
				state.clients = (st && st.clients) || [];
				loaded = true;
				renderAllSafe();
				maybeClearRunNotice();
			}, function (e) {
				refreshing = false;
				/* 会话过期由 LuCI 自己的登录弹窗处理，不要再叠一条红色横幅 */
				if (isSessionError(e)) return;
				/* 同一原因只占一条通知栏，恢复后自动清掉 */
				CPD.notifyOnce(CPD.errText(e, _('获取概览数据失败')), 'err');
			});
		}

		/* 轮询定时器：间隔由运行状态卡片的「轮询」下拉框控制（0=关闭）。
		 * 关闭时页面不自动刷新，只在手动刷新/进入页面时拉一次数据。 */
		function startPollTimer() {
			if (pollTimer) { window.clearInterval(pollTimer); pollTimer = null; }
			if (pollInterval > 0) {
				pollTimer = window.setInterval(function () {
					if (!locked && !modalOpen) refresh();
				}, pollInterval * 1000);
			}
		}
		startPollTimer();

		/* ---------- 运行状态 ---------- */
		var statusDot = E('span', { 'class': 'ovd-dot', 'aria-hidden': 'true' });
		var statusText = E('span', { 'class': 'ovd-ctrl-text', 'role': 'status' }, '');
		var runSwitch = E('button', {
			'class': 'ovd-switch', 'type': 'button', 'role': 'switch',
			'aria-checked': 'false', 'aria-label': _('openNDS 运行状态开关'),
			'click': handleSwitch
		}, E('span', { 'class': 'knob', 'aria-hidden': 'true' }));
		var restartBtn = E('button', {
			'class': 'ovd-mini-btn', 'type': 'button', 'click': handleRestart
		}, _('重启'));

		/* 自动刷新下拉框：关闭 / 2秒 / 5秒 / 10秒 / 15秒，放在卡片右边，与左边的重启按钮两端对称。
		 * 带「自动刷新」文字标签、紧凑样式，运行卡加宽后放得下。
		 * 独立于运行开关：关掉后页面不再自动刷新，只有手动刷新才拉一次。 */
		pollSelect = E('select', {
			'class': 'ovd-poll-sel',
			'aria-label': _('自动刷新间隔'),
			'title': _('自动刷新间隔：关闭后页面不再自动刷新'),
			'change': function () {
				var v = parseInt(pollSelect.value, 10);
				if (isNaN(v) || [0, 2, 5, 10, 15].indexOf(v) < 0) v = 5;
				pollInterval = v;
				startPollTimer();
				CPD.api('poll', 'set', [String(v)]).catch(function (e) {
					CPD.notify(CPD.errText(e, _('保存轮询设置失败')), 'err');
				});
			}
		}, [
			E('option', { value: '0' }, _('关闭')),
			E('option', { value: '2' }, _('2秒')),
			E('option', { value: '5' }, _('5秒')),
			E('option', { value: '10' }, _('10秒')),
			E('option', { value: '15' }, _('15秒'))
		]);

		/* 服务 = 开机自启：只读后端 /etc/init.d/opennds enabled 的返回码，
		 * 与「此刻跑不跑」「配置 enabled」都独立。 */
		var bootSwitch = E('button', {
			'class': 'ovd-switch', 'type': 'button', 'role': 'switch',
			'aria-checked': 'false', 'aria-label': _('开机自启服务开关'),
			'click': handleBootSwitch
		}, E('span', { 'class': 'knob', 'aria-hidden': 'true' }));
		var bootText = E('span', { 'class': 'ovd-ctrl-text', 'role': 'status' }, '');

		function renderBoot() {
			/* 首屏且无缓存：别把默认 false 画成「已关闭」再跳变 */
			if (!loaded && !ctlCached) {
				bootSwitch.setAttribute('aria-checked', 'false');
				bootText.className = 'ovd-ctrl-text pending';
				bootText.textContent = _('读取中…');
				return;
			}
			var on = !!state.bootEnabled;
			bootSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
			bootText.className = 'ovd-ctrl-text ' + (on ? 'on' : 'off');
			bootText.textContent = on ? _('已开启') : _('已关闭');
		}

		/* 接管 = openNDS 11.2.0 的 auto_run：开=已接管，关=未接管。
		 * 配置缺键按官方默认 0（未接管），不再当成已接管。 */
		var autorunSwitch = E('button', {
			'class': 'ovd-switch', 'type': 'button', 'role': 'switch',
			'aria-checked': 'false', 'aria-label': _('接管开关'),
			'click': handleAutorunSwitch
		}, E('span', { 'class': 'knob', 'aria-hidden': 'true' }));
		var autorunText = E('span', { 'class': 'ovd-ctrl-text', 'role': 'status' }, '');

		function renderAutorun() {
			if (!loaded && !ctlCached) {
				autorunSwitch.setAttribute('aria-checked', 'false');
				autorunText.className = 'ovd-ctrl-text pending';
				autorunText.textContent = _('读取中…');
				return;
			}
			var on = !!state.autorun;
			autorunSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
			autorunText.className = 'ovd-ctrl-text ' + (on ? 'on' : 'off');
			autorunText.textContent = on ? _('已接管') : _('未接管');
		}

		/* 进程 = 配置里的 option enabled，不是运行状态：
		 * 只写这个键，不停进程、不改 auto_run、不碰开机自启。 */
		var enabledSwitch = E('button', {
			'class': 'ovd-switch', 'type': 'button', 'role': 'switch',
			'aria-checked': 'false', 'aria-label': _('进程开关'),
			'click': handleEnabledSwitch
		}, E('span', { 'class': 'knob', 'aria-hidden': 'true' }));
		var enabledText = E('span', { 'class': 'ovd-ctrl-text', 'role': 'status' }, '');

		function renderEnabled() {
			if (!loaded && !ctlCached) {
				enabledSwitch.setAttribute('aria-checked', 'false');
				enabledText.className = 'ovd-ctrl-text pending';
				enabledText.textContent = _('读取中…');
				return;
			}
			var on = !!state.enabled;
			enabledSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
			enabledText.className = 'ovd-ctrl-text ' + (on ? 'on' : 'off');
			enabledText.textContent = on ? _('允许') : _('禁止');
		}

		function renderStatus() {
			/* 存活期间的超时兜底：后端慢/轮询撞上 LuCI 的 99 秒 XHR 超时而迟迟
			 * 没回来确认时，不能一直挂黄灯——按当前真实状态恢复常规显示。 */
			if (transitionExpired()) transitionClear();
			/* 过渡态优先：已点开关、后端还没确认到位 → 整块黄灯，标题写
			 * 「正在关闭 / 正在启动」，旋钮拨向目标位置。等 settleTransition
			 * 确认到位后清除，才回到下面的常规配色。
			 * 重启只在 NDS 正在运行时有意义：过渡态 / 未加载 / 未运行都禁用。 */
			if (transition) {
				restartBtn.disabled = true;
				var closing = (transition === 'off');
				statusDot.className = 'ovd-dot busy';
				runSwitch.className = 'ovd-switch busy' + (closing ? ' off' : '');
				runSwitch.setAttribute('aria-checked', closing ? 'false' : 'true');
				if (closing) {
					/* 「正在关闭」后面带 10 秒倒计时；倒计时结束仍未关掉，
					 * 状态文字换成循环滚动提示语。按本次过渡的开始时间戳算，
					 * 刷新回来也不会从头再等 10 秒。 */
					var elapsed = transitionTs ? (Date.now() - transitionTs) : 0;
					var left = Math.ceil((CLOSE_COUNTDOWN_SEC * 1000 - elapsed) / 1000);
					if (left <= 0) {
						if (!closeHinted) {
							closeHinted = true;
							setCloseHintMarquee(statusText);
						}
					} else {
						statusText.className = 'ovd-ctrl-text busy';
						statusText.textContent = _('正在关闭') + '（' + left + ' 秒）';
						if (!closeTickTimer) {
							closeTickTimer = window.setInterval(function () {
								if (transition !== 'off') return;
								var e2 = transitionTs ? (Date.now() - transitionTs) : 0;
								var l2 = Math.ceil((CLOSE_COUNTDOWN_SEC * 1000 - e2) / 1000);
								if (l2 <= 0) {
									if (closeTickTimer) { window.clearInterval(closeTickTimer); closeTickTimer = null; }
									closeHinted = true;
									setCloseHintMarquee(statusText);
								} else {
									statusText.textContent = _('正在关闭') + '（' + l2 + ' 秒）';
								}
							}, 250);
						}
					}
				} else {
					statusText.className = 'ovd-ctrl-text busy';
					statusText.textContent = _('正在启动');
				}
				return;
			}
			runSwitch.className = 'ovd-switch';
			if (!loaded) {
				/* 首屏数据还没回来：不要先亮一下「未运行」再变绿 */
				restartBtn.disabled = true;
				statusDot.className = 'ovd-dot';
				statusText.className = 'ovd-ctrl-text pending';
				statusText.textContent = _('读取中…');
				runSwitch.setAttribute('aria-checked', 'false');
				return;
			}
			var on = state.running;
			/* 未运行时重启按钮不可点击（用户口径）：没有正在跑的服务可重启。
			 * 想启动请用左边的运行开关，两条链子不混。 */
			restartBtn.disabled = !on;
			statusDot.className = 'ovd-dot' + (on ? '' : ' off');
			statusText.className = 'ovd-ctrl-text ' + (on ? 'on' : 'run-off');
			statusText.textContent = on ? _('运行') : _('未运行');
			runSwitch.setAttribute('aria-checked', on ? 'true' : 'false');
		}

		function doToggle(want) {
			/* 新一轮操作：旧失败横幅先撤掉，状态重新判定 */
			lastRunWant = want;
			clearRunNotice();
			/* 运行状态只管进程在不在跑，不写 opennds 的 enabled（那是
			 * 「启用」开关的事）。这里直接调后端执行 start/stop，不再
			 * 暂存 pending_run、不再走保存并应用——那套流程会弹原生遮罩、
			 * 刷新整页，慢的时候还会撞 99 秒 XHR 超时。 */
			/* 先亮黄灯：过渡态写进 sessionStorage，刷新回来还能接着显示。 */
			transition = (want === '0') ? 'off' : 'on';
			transitionSet(transition);
			renderStatus();
			/* 不再走保存并应用：直接调后端执行 start/stop，RPC 立即返回，
			 * 进度由 run_state 轮询。这样没有原生遮罩、没有 99 秒超时，
			 * 也不会刷新页面把其余三张卡重画一遍。 */
			locked = true;
			CPD.api('overview', 'run_set', [want]).then(function (j) {
				if (!j || !j.ok) {
					finishRun(want, state.running);
					CPD.notify((j && j.error) || _('操作失败'), 'err');
					return;
				}
				pollRunState(want, Date.now());
			}, function (e) {
				if (isSessionError(e)) { sessionInterrupted(); return; }
				finishRun(want, state.running);
				CPD.toast(CPD.errText(e, _('操作失败')), 'err');
			});
		}

		/* 运行开关的收尾：撤黄灯、把真实进程状态写回、解锁其它开关。
		 * 全程只重画运行状态这一张卡，另外三张不受影响。 */
		function finishRun(want, running) {
			if (runPollTimer) {
				window.clearTimeout(runPollTimer);
				runPollTimer = null;
			}
			transitionClear();
			state.running = !!running;
			loaded = true;
			locked = false;
			renderStatus();
			if (state.running !== (want === '1'))
				runNotice = CPD.notify(want === '1' ? _('openNDS 未能启动') : _('openNDS 未能完全停止'), 'err');
			else
				clearRunNotice();
		}

		/* 轮询以"进程实际在不在跑"为准，不把后端的 busy 当成必须等满的东西。
		 * 连续两次读到目标状态才收尾，避免 procd 瞬间消失造成误判。worker
		 * 明确 done=1 但进程没到位、或超过 60 秒，才按真实进程状态报失败。
		 * 这样 worker 被会话过期打断、只留下残留 busy 时，黄灯不会挂到超时。 */
		function pollRunState(want, startedAt, stable) {
			stable = stable || 0;
			function next(delay, n) {
				runPollTimer = window.setTimeout(function () {
					pollRunState(want, startedAt, n);
				}, delay);
			}
			CPD.api('overview', 'run_state').then(function (j) {
				if (!j || !j.ok) {
					if (Date.now() - startedAt < 60000) next(1200, stable);
					else finishRun(want, state.running);
					return;
				}
				var running = (j.running === 1);
				if (running === (want === '1')) {
					if (stable + 1 >= 2 || j.done === 1) {
						finishRun(want, running);
						return;
					}
					next(800, stable + 1);
					return;
				}
				if (j.done === 1 || Date.now() - startedAt >= 60000) {
					finishRun(want, running);
					return;
				}
				next(800, 0);
			}, function (e) {
				if (isSessionError(e)) { sessionInterrupted(); return; }
				if (Date.now() - startedAt < 60000) next(1200, stable);
				else finishRun(want, state.running);
			});
		}

		function handleSwitch() {
			if (locked) return;
			var want = state.running ? '0' : '1';
			if (want === '0') {
				CPD.confirm(null, _('确认关闭？'), _('确定停用'), true,
					function () { doToggle('0'); }, true);
			} else {
				CPD.confirm(null, _('确认开启？'), _('确定启用'), false,
					function () { doToggle('1'); }, true);
			}
		}

		function handleRestart() {
			if (locked || !state.running) return;
			/* 未运行时按钮已禁用，不再提供「确认启动」——启动走左边的运行开关。
			 * 运行中：重启与开关同一节奏：二次确认 → 暂存 pending_restart → 原生应用流程。
			 * 真正的重启由 apply_worker 在应用后执行（stop → 等退出 → start → 等就绪）。
			 * pending_restart 也带一次性令牌：固定 '1' 残留时二次点击会产生零增量，
			 * 和解除认证是同一个坑。 */
			CPD.confirm(null, _('确认重启？'), _('确定重启'), false,
				function () {
					locked = true;
					CPD.stageUci('zone_detect', 'main', 'pending_restart', 'opt',
						'restart-' + Date.now().toString(36))
						.then(function () {
							return CPD.applyStaged();
						})
					.then(function (j) {
						if (j && j.nochange) locked = false;
					})
					.catch(function (e) {
						locked = false;
						CPD.toast(CPD.errText(e, _('操作失败')), 'err');
					});
				});
		}

		/* 服务开关：二次确认 → 后端即时 enable/disable → 回读真实状态 */
		function setBoot(want, warnText, okText, toastText) {
			if (locked) return;
			CPD.confirm(null, warnText, okText, want === '0', function () {
				locked = true;
				CPD.api('overview', 'boot_set', [want]).then(function (j) {
					locked = false;
					if (!j || !j.ok) {
						CPD.notify((j && j.error) || _('操作失败'), 'err');
						return;
					}
					state.bootEnabled = (j.boot === 1);
					ctlCacheSave();
					renderBoot();
					CPD.toast(toastText);
				}, function (e) {
					locked = false;
					CPD.notify(CPD.errText(e, _('操作失败')), 'err');
				});
			});
		}

		function handleBootSwitch() {
			if (state.bootEnabled) {
				setBoot('0', _('确认关闭开机自启？'), _('确定关闭'), _('已关闭开机自启'));
			} else {
				setBoot('1', _('确认开启开机自启？'), _('确定开启'), _('已开启开机自启'));
			}
		}

		/* 休眠开关：只写 auto_run，立即生效（conf.c 每 2 秒重读），
		 * 不重启进程、不动 enabled、不动开机自启。 */
		function setAutorun(want, warnText, okText, toastText) {
			if (locked) return;
			CPD.confirm(null, warnText, okText, want === '0', function () {
				locked = true;
				CPD.api('overview', 'autorun_set', [want]).then(function (j) {
					locked = false;
					if (!j || !j.ok) {
						CPD.notify((j && j.error) || _('操作失败'), 'err');
						return;
					}
					state.autorun = (j.autorun === 1);
					ctlCacheSave();
					renderAutorun();
					CPD.toast(toastText);
				}, function (e) {
					locked = false;
					CPD.notify(CPD.errText(e, _('操作失败')), 'err');
				});
			});
		}

		function handleAutorunSwitch() {
			if (state.autorun) {
				setAutorun('0', _('确认让 openNDS 进入休眠（停止管理网络）？'), _('确定休眠'), _('已进入休眠'));
			} else {
				setAutorun('1', _('确认唤醒 openNDS（脱离休眠、开始管理网络）？'), _('确定唤醒'), _('已唤醒'));
			}
		}

		/* 启用开关：只写配置里的 option enabled。进程此刻在不在跑由运行状态
		 * 开关管；后端只落盘不重启，所以点这边不会顺手停掉正在跑的进程。 */
		function setEnabled(want, warnText, okText, toastText) {
			if (locked) return;
			CPD.confirm(null, warnText, okText, want === '0', function () {
				locked = true;
				CPD.api('overview', 'enabled_set', [want]).then(function (j) {
					locked = false;
					if (!j || !j.ok) {
						CPD.notify((j && j.error) || _('操作失败'), 'err');
						return;
					}
					state.enabled = (j.enabled === 1);
					ctlCacheSave();
					renderEnabled();
					CPD.toast(toastText);
				}, function (e) {
					locked = false;
					CPD.notify(CPD.errText(e, _('操作失败')), 'err');
				});
			});
		}

		function handleEnabledSwitch() {
			if (state.enabled) {
				setEnabled('0', _('确认把配置里的 enabled 设为 0？'), _('确定停用'), _('已写入未启用'));
			} else {
				setEnabled('1', _('确认把配置里的 enabled 设为 1？'), _('确定启用'), _('已写入启用'));
			}
		}

		/* ---------- 分类与筛选（黑名单 > 可信任 > 免认证 > 已认证 > 未认证） ----------
		 * 「在线客户端」是身份卡：只算「正在连着且有访问权限」的设备
		 * （已认证 / 免认证已登录 / 可信任）；未认证不算在线，黑名单更不算。
		 * 「有线客户端」和无线接入点卡片一样是连接卡：连着就算，不分身份。
		 * 免认证 / 可信任 / 有线 / 黑名单四张卡读配置名单或邻居表统计，
		 * 不受 openNDS 是否运行影响；已认证卡读原生落盘记录，也不受运行
		 * 影响（身份在有效期内就是已认证，NDS 停了照样显示）。
		 * 未认证卡 = 连着 WiFi/网线、但身份确实未认证的客户端；已认证的
		 * 客户端即使 NDS 停了也仍显示已认证标签、进已认证卡，不进这里。
		 * 一句话：连着 WiFi 的客户端一律按身份对比，跟 NDS 跑不跑无关。
		 * filter=null = 没选任何卡片：显示全部客户端。
		 * 点接入点卡片时列表不按身份过滤（看该 AP 上的全部在线客户端），
		 * 操作按钮的可用性只由客户端身份决定（见 renderList）。 */
		function inFilter(c) {
			var online = !!c.online;
			switch (state.filter) {
				case null:
					/* 未选卡片：全部客户端 */
					return true;
				case 'blacklist':
					return !!c.blocked;
				case 'trusted':
					return !!c.trusted;
				case 'preauth':
					/* 免认证以 preemptivemac 名单为准（离线也在），黑名单除外 */
					return !!c.preauth && !c.trusted && !c.blocked;
				case 'auth':
					/* 已认证 = 认证还在有效期内就算，不管在线不在线、NDS 在不在跑
					 * （读 openNDS 原生落盘记录，不用等客户端连上 WiFi） */
					return !!c.authenticated && !c.trusted && !c.preauth && !c.blocked;
				case 'unauth':
					/* 连着 WiFi/网线、但身份确实未认证的客户端才算。
					 * 已认证（落盘记录在有效期内）即使 NDS 停了也仍是已认证，
					 * 进已认证卡、显示已认证标签，不进这里——身份判定一律
					 * 按身份位，跟 NDS 是否运行无关（2026-11-24 用户口径）。 */
					return online && !c.authenticated && !c.trusted &&
						!c.preauth && !c.blocked;
				case 'wired':
					/* 有线卡 = 连着的有线设备，不分身份、黑名单客户端连着也算
					 * （与 AP 卡片同口径：连上 br-lan 就有 IP，2026-11-21 用户口径） */
					return online && !!c.wired;
				case '':
					/* 接入点筛选模式：不看身份（filteredClients 里另有 online 限定） */
					return true;
				default: /* online */
					if (!state.running) return false;
					/* 在线 = 连着且有访问权限；未认证（还没过门户）不算 */
					return online && !!c.authorized && !c.blocked;
			}
		}

		function normSearch(v) {
			return String(v == null ? '' : v).toLowerCase()
				.replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
		}

		function ipSortValue(ip) {
			var p = String(ip || '').split('.'), n = 0;
			for (var i = 0; i < 4; i++) n = n * 256 + (Number(p[i]) || 0);
			return n;
		}

		/* 接入点一列显示 SSID。后端已经把运行时接口对应的 SSID 一并给了（c.ssid），
		 * 这里再兜一层：接口名 → AP 卡片 → SSID。
		 * 对不上任何一张 AP 卡片的接口就是有线：显示接口名并标注「（有线）」，
		 * 例如 br-lan（有线）——不能只显示 br-lan，否则和无线接口名分不清。 */
		function apName(iface) {
			if (!iface) return '—';
			for (var i = 0; i < state.aps.length; i++) {
				if (state.aps[i].iface !== iface) continue;
				/* 是 AP 的接口：有 SSID 就用 SSID，SSID 反查失败也别标成有线 */
				return state.aps[i].ssid || iface;
			}
			return iface + _('（有线）');
		}

		/* AP 卡片的唯一键：uci section 名是唯一的，放最前面——
		 * 运行时接口名（phyN-apM）在 ubus 解析失败时可能两张卡拿到同一个值，
		 * 之前就出现过点一张卡两张同时选中的联动 */
		function apKey(a) { return a.section || a.iface || a.ssid || ''; }

		function apLabel(key) {
			for (var i = 0; i < state.aps.length; i++) {
				if (apKey(state.aps[i]) === key) return state.aps[i].ssid || key;
			}
			return key;
		}

		function clientAp(c) {
			if (c.ssid) return c.ssid;
			return apName(c.iface);
		}

		/* 按接入点筛选客户端：openNDS 的 clientif（get_client_interface.sh）
		 * 在没装 iw 的机器上是 br-lan 这类网桥名，和 AP 卡片的运行时接口名
		 * （phyN-apM）对不上——所以先按后端按 MAC 反查关联表得到的 SSID 比，
		 * SSID 缺失时再退回接口名比对 */
		function apFilterMatch(c) {
			if (!state.ap) return true;
			for (var i = 0; i < state.aps.length; i++) {
				var a = state.aps[i];
				if (apKey(a) !== state.ap) continue;
				/* 段名最准：同一 SSID 同时开在 2.4G/5G 上是两个段、两张卡片 */
				if (a.section && c.apsec) return c.apsec === a.section;
				if (a.ssid && c.ssid) return c.ssid === a.ssid;
				return !!a.iface && !!c.iface && c.iface === a.iface;
			}
			return c.ssid === state.ap || c.iface === state.ap;
		}

		function filteredClients() {
			/* 过滤必须和显示同一口径：列表行用的是 decorated()（套了本地
			 * 身份覆盖），筛选若还拿未经覆盖的原对象，刚点过「加入免认证」
			 * 的设备会带着免认证标签留在「未认证」列表里。 */
			var b = state.clients.map(decorated).filter(function (c) {
				if (state.ap) return apFilterMatch(c) && !!c.online;
				return inFilter(c);
			});
			var q = normSearch(state.query);
			if (q) {
				b = b.filter(function (c) {
					return normSearch(c.host).indexOf(q) >= 0 ||
						normSearch(c.ip).indexOf(q) >= 0 ||
						normSearch(c.mac).indexOf(q) >= 0;
				});
			}
			if (!state.sortKey) return b;
			var key = state.sortKey, dir = state.sortDir;
			return b.slice().sort(function (a, b2) {
				var va, vb;
				if (key === 'ip') { va = ipSortValue(a.ip); vb = ipSortValue(b2.ip); }
				else if (key === 'ap') { va = clientAp(a); vb = clientAp(b2); }
				else { va = a[key] || ''; vb = b2[key] || ''; }
				if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
				return String(va).localeCompare(String(vb), 'zh-CN', { numeric: true }) * dir;
			});
		}

		/* ---------- 渲染：统计卡片 ---------- */
		var statGrid = E('div', { 'class': 'ovd-stat-grid' });

		/* 卡片数字本地预览：行内操作已经让标签和筛选当场跟随，数字不能还
		 * 停在后端已提交值上（那要等「保存并应用」才变，看着像没生效）。
		 * 按 tagOf 的优先级把被操作过的客户端从旧类别挪到新类别；
		 * 后端数字仍是权威，应用后刷新自然覆盖回来。
		 * 未认证卡也照常预览（连着 WiFi 且身份确实未认证才显示；已认证的
		 * 即使 NDS 停了也仍在已认证卡，不预览成未认证）。 */
		var COUNT_KEY = {
			't-black': 'blacklist', 't-trusted': 'trusted', 't-pre': 'preauth',
			't-auth': 'authenticated', 't-unauth': 'unauthenticated'
		};
		function previewCounts() {
			var n = {}, k;
			for (k in state.counts) if (state.counts.hasOwnProperty(k)) n[k] = state.counts[k];
			var lm, raw, from, to, fk, tk, i;
			for (lm in state.localTags) {
				if (!state.localTags.hasOwnProperty(lm)) continue;
				raw = null;
				for (i = 0; i < state.clients.length; i++) {
					if (String(state.clients[i].mac || '').toLowerCase() === lm) {
						raw = state.clients[i];
						break;
					}
				}
				if (!raw) continue;
				from = tagOf(raw)[0];
				to = tagOf(decorated(raw))[0];
				if (from === to) continue;
				fk = COUNT_KEY[from];
				tk = COUNT_KEY[to];
			if (fk && n[fk] != null) n[fk] = Math.max(0, Number(n[fk]) - 1);
				if (tk && n[tk] != null) n[tk] = (Number(n[tk]) || 0) + 1;
			}
			return n;
		}

		function renderStats() {
			var n = previewCounts();
			/* 卡片顺序：有线放在已认证后面（2026-11-19 用户口径） */
			var defs = [
				{ k: 'online', label: _('在线客户端'), num: n.online },
				{ k: 'auth', label: _('已认证客户端'), num: n.authenticated },
				{ k: 'wired', label: _('有线'), num: n.wired },
				{ k: 'preauth', label: _('自动认证'), num: n.preauth },
				{ k: 'trusted', label: _('可信任客户端'), num: n.trusted },
				{ k: 'unauth', label: _('未认证客户端'), num: n.unauthenticated },
				{ k: 'blacklist', label: _('黑名单'), num: n.blacklist }
			];
			var h = '';
			defs.forEach(function (d) {
				var sel = (state.filter === d.k) ? ' selected' : '';
				h += '<button type="button" class="ovd-stat' + sel + '" data-filter="' + d.k +
					'" aria-pressed="' + (state.filter === d.k ? 'true' : 'false') + '">' +
					'<span class="ovd-num">' + (d.num == null ? 0 : d.num) + '</span>' +
					'<span class="ovd-slabel">' + esc(d.label) + '</span></button>';
			});
			h += '<div class="ovd-stat static"><span class="ovd-num">' +
				(n.maxclients == null ? 0 : n.maxclients) + '</span>' +
				'<span class="ovd-slabel">' + _('最大客户端') + '</span></div>';
			statGrid.innerHTML = h;
			statGrid.querySelectorAll('[data-filter]').forEach(function (b) {
				b.addEventListener('click', function () {
					goFilter(b.getAttribute('data-filter'));
				});
			});
		}

		function goFilter(k) {
			/* 再点同一张卡 = 取消选中，回到「全部客户端」 */
			state.filter = (state.filter === k) ? null : k;
			state.ap = null;
			renderStats();
			renderAps();
			renderList();
			if (state.filter) scrollToClients();
		}

		function scrollToClients() {
			var el = clientsSec;
			if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
		}

		/* ---------- 渲染：网络接口 ---------- */
		var ifaceGrid = E('div', { 'class': 'ovd-iface-grid' });

		function renderIface() {
			var m = state.managed;
			var name = m.iface || '—';
			ifaceGrid.innerHTML = '';
			ifaceGrid.appendChild(E('div', { 'class': 'ovd-card' }, [
				E('div', { 'class': 'ovd-iface-name ovd-mono' }, name),
				E('div', { 'class': 'ovd-info-row' }, [
					E('span', {}, _('IP 地址')),
					E('b', { 'class': 'ovd-mono' }, m.ip || '—')
				]),
				E('div', { 'class': 'ovd-info-row' }, [
					E('span', {}, _('当前管理状态')),
					E('b', {}, state.running ? _('正在管理') : _('未管理'))
				])
			]));
		}

		/* ---------- 渲染：无线接入点 ---------- */
		var apGrid = E('div', { 'class': 'ovd-ap-grid' });

		function renderAps() {
			var h = state.aps.map(function (a) {
				var key = apKey(a);
				var sel = (state.ap === key) ? ' selected' : '';
				return '<button type="button" class="ovd-card ovd-ap' + sel +
					'" data-ap="' + esc(key) + '" aria-pressed="' +
					(state.ap === key ? 'true' : 'false') + '">' +
					'<div class="ovd-ap-name">' + esc(a.ssid || '—') + '</div>' +
					'<div class="ovd-ap-count"><span class="ovd-ap-count-num">' +
					(a.count == null ? 0 : a.count) + '</span>' +
					'<span class="ovd-ap-count-label">' + _('已连接客户端') + '</span></div>' +
					'</button>';
			}).join('');
			apGrid.innerHTML = h || '<div class="ovd-count">' + _('暂无启用的无线接入点') + '</div>';
			apGrid.querySelectorAll('[data-ap]').forEach(function (b) {
				b.addEventListener('click', function () {
					var key = b.getAttribute('data-ap');
					state.ap = (state.ap === key) ? null : key;
					/* 接入点筛选模式不套身份过滤：列表显示该 AP 上的全部
					 * 在线客户端（含未认证），按钮可用性由身份决定。
					 * 取消选中时回到「没选任何卡片」态（显示全部客户端），
					 * 标题跟着变——之前取消后标题还停在上一张卡，与列表对不上 */
					state.filter = state.ap ? '' : null;
					renderStats();
					renderAps();
					renderList();
					scrollToClients();
				});
			});
		}

		/* 点卡片以外的空白处取消选中：按钮、输入框、弹窗里的事务不算空白 */
		document.addEventListener('click', function (ev) {
			if (!loaded || modalOpen > 0) return;
			var t = ev.target;
			if (!t || typeof t.closest !== 'function') return;
			if (t.closest('button, a, input, select, textarea, label, .ovd-mask')) return;
			if (statGrid.contains(t) || apGrid.contains(t)) return;
			if (state.filter == null && !state.ap) return;
			state.filter = null;
			state.ap = null;
			renderStats();
			renderAps();
			renderList();
		});

		/* ---------- 渲染：客户端列表 ---------- */
		var clientsSec = E('div', { 'class': 'ovd-sec', 'id': 'ovd-clients', 'style': 'scroll-margin-top:14px' });
		var listTitle = E('h3', {}, '');
		var listCount = E('span', { 'class': 'ovd-count' }, '');
		var searchInput = E('input', {
			'class': 'ovd-search', 'type': 'search',
			'placeholder': _('搜索主机名、IP 地址或 MAC 地址'),
			'aria-label': _('搜索客户端'), 'autocomplete': 'off'
		});
		var tbody = E('tbody', {});
		var headRow = E('tr', {}, [
			E('th', { 'data-key': 'host' }, sortBtn('host', _('主机名'))),
			E('th', { 'data-key': 'ip' }, sortBtn('ip', _('IP 地址'))),
			E('th', { 'data-key': 'mac' }, sortBtn('mac', _('MAC 地址'))),
			E('th', { 'data-key': 'ap' }, sortBtn('ap', _('接入点'))),
			E('th', {}, _('操作'))
		]);

		function sortBtn(key, label) {
			return E('button', {
				'type': 'button', 'class': 'ovd-sortbtn', 'data-sort': key,
				'click': function () { setSort(key); }
			}, [label, E('span', { 'class': 'ovd-arrow', 'aria-hidden': 'true' }, '')]);
		}

		function setSort(key) {
			if (state.sortKey === key) state.sortDir = -state.sortDir;
			else { state.sortKey = key; state.sortDir = 1; }
			renderList();
		}

		function updateSortUI() {
			headRow.querySelectorAll('[data-sort]').forEach(function (btn) {
				var on = (state.sortKey === btn.getAttribute('data-sort'));
				var arrow = btn.querySelector('.ovd-arrow');
				if (arrow) arrow.textContent = on ? (state.sortDir > 0 ? '↑' : '↓') : '';
				var th = btn.parentNode;
				if (th) th.setAttribute('aria-sort',
					on ? (state.sortDir > 0 ? 'ascending' : 'descending') : 'none');
			});
		}

		/* 渲染前把本地身份覆盖套到后端返回的客户端上（不改动 state.clients
		 * 原对象，避免 5 秒轮询重新赋值时丢失覆盖基准）。只覆盖 4 个身份位，
		 * 其余字段（IP/流量/时间/限额等）照用后端真实值。 */
		function decorated(c) {
			var ov = state.localTags[String(c.mac || '').toLowerCase()];
			if (!ov) return c;
			var d = {};
			for (var k in c) if (c.hasOwnProperty(k)) d[k] = c[k];
			for (var f in ov) if (ov.hasOwnProperty(f)) d[f] = ov[f];
			return d;
		}

		function tagOf(c) {
			if (c.blocked) return ['t-black', _('黑名单')];
			if (c.trusted) return ['t-trusted', _('可信任')];
			/* 免认证只看 preemptivemac 名单位（与演示页、inFilter 的 preauth
			 * 筛选、后端 N_PRE 计数同一口径）。不再附加 authenticated：加入
			 * 名单后设备往往还没重新认证（authenticated=false），若要求两者
			 * 都为真，已加入免认证的设备会被错标成「未认证」。 */
			if (c.preauth) return ['t-pre', _('自动认证')];
			if (c.authenticated) return ['t-auth', _('已认证')];
			return ['t-unauth', _('未认证')];
		}

		/* 认证按钮文案：已认证=变更认证，可信任/自动认证=手动认证，其余=认证 */
		function authBtnLabel(kind) {
			if (kind === 't-auth') return _('变更认证');
			if (kind === 't-trusted' || kind === 't-pre') return _('手动认证');
			return _('认证');
		}

		/* 每类行内操作成功后要立刻呈现的身份。与 stageAction 写进暂存的
		 * 名单一一对应；未列出的字段保持后端原值。preauth 位按「进了
		 * preemptivemac 名单」置位；tagOf 现在只看名单位，authenticated 保留
		 * 后端运行时真值即可（这里额外置 true 已不影响标签，仅为兼容旧读法）。
		 * authorized 是「有没有访问权限」：后端 ov_client_row 的口径是
		 * (authenticated || trusted) && !blocked，未认证卡的筛选也看它；
		 * 少了这一位就会出现「标签已变未认证、筛选却还留在在线列表」。
		 * 连续操作用合并而不是整体替换，否则「解除拉黑」只写 blocked=false
		 * 会把前面几次的身份覆盖全丢掉，标签又变回黑名单。 */
		var ACTION_IDENTITY = {
			preauth:   { preauth: true,  authenticated: true,  trusted: false, blocked: false, authorized: true },
			unpreauth: { preauth: false, authenticated: false, authorized: false },
			trust:     { trusted: true,  preauth: false, authenticated: false, blocked: false, authorized: true },
			untrust:   { trusted: false, authenticated: false, authorized: false },
			block:     { blocked: true,  trusted: false, preauth: false, authenticated: false, authorized: false },
			unblock:   { blocked: false },
			deauth:    { authenticated: false, preauth: false, trusted: false, authorized: false }
		};

		function setLocalIdentity(act, mac) {
			var id = ACTION_IDENTITY[act];
			if (!id || !mac) return;
			var key = String(mac).toLowerCase();
			var prev = state.localTags[key] || {};
			var next = {};
			for (var f in prev) if (prev.hasOwnProperty(f)) next[f] = prev[f];
			for (var f in id) if (id.hasOwnProperty(f)) next[f] = id[f];
			state.localTags[key] = next;
		}

		function renderList() {
			var items = filteredClients();
			if (state.ap) {
				listTitle.textContent = _('接入点 %s').format(apLabel(state.ap));
			} else if (state.filter) {
				listTitle.textContent = TITLES[state.filter] || _('全部客户端');
			} else {
				listTitle.textContent = _('全部客户端');
			}
			listCount.textContent = _('共 %s 个').format(String(items.length)) +
				(state.ap ? ' · ' + _('接入点 %s').format(apLabel(state.ap)) : '');
			updateSortUI();

			if (!items.length) {
				tbody.innerHTML = '<tr><td colspan="5" class="ovd-empty">' +
					(loaded ? _('暂无符合条件的客户端') : _('读取中…')) + '</td></tr>';
				return;
			}

			/* 操作按钮的可用性只由客户端身份决定（黑名单 > 可信任 > 免认证 >
			 * 已认证 > 未认证），与当前在哪个卡片/接入点视图无关（照演示页）：
			 *   详情   —— 黑名单客户端置灰（其余身份都可见）
			 *   编辑   —— 可信任不显示（演示页：不受超时与流量限制，无需编辑）；
			 *             已认证（手动认证）也不显示，用全局默认设置；未认证在
			 *             自动认证那个位置出现，不重复占「编辑」；其余身份可点
			 *             （黑名单置灰）
			 *   免认证/可信任 —— 黑名单客户端也可点（2026-11-21 用户口径）：
			 *             操作 = 从黑名单移除 + 加入对应名单（应用后重启 NDS 生效）
			 *   解除认证 —— 已认证/免认证/可信任都可点；未认证没有会话可解除，
			 *             黑名单要先解除拉黑。可信任/免认证的解除认证会同时把
			 *             客户端从对应名单里清除（2026-11-20 用户口径，双向一致）
			 *   拉黑/解除拉黑 —— 永远可用（身份切换的入口） */
			tbody.innerHTML = items.map(function (raw) {
				var c = decorated(raw);
				var blocked = !!c.blocked, trusted = !!c.trusted;
				var authed = !!c.authenticated, pre = !!c.preauth;
				var preAct = pre ? 'unpreauth' : 'preauth';
				var preLabel = pre ? _('解除自动认证') : _('自动认证');
				var trustAct = trusted ? 'untrust' : 'trust';
				var trustLabel = trusted ? _('解除可信任') : _('可信任客户端');
				var tg = tagOf(c);
				/* 详情弹窗里的「属性」标签调大：用 big 类，列表里的标签保持原样 */
				var tags = '<span class="ovd-tag ' + tg[0] + '">' + tg[1] + '</span>';
				/* 免认证按钮（2026-11-23 用户口径）：所有类型客户端的「免认证」
				 * 按钮都改为弹出编辑弹窗，只有在弹窗里点确定才真正加入免认证名单。
				 * 用 data-pre="1" 标记这个入口，saveEdit 据此决定确定时执行 preauth。
				 * 已是免认证的客户端按钮是「移除免认证」，它仍是取消动作，走 preAct
				 * (=unpreauth) 直接确认，不受此影响。 */
				var preBtnAct = pre ? 'unpreauth' : 'edit';
				var preBtnPre = pre ? '' : ' data-pre="1"';
				var preBtnLabel = preLabel;
			/* 「编辑」按钮：可信任不显示（不受超时/流量限制）；未认证也不显示——
			 * 它已经在自动认证那个位置出现，不能重复占一个「编辑」。
			 * 已认证（手动认证）也不显示：它用全局默认设置，不给单独编辑入口。 */
			var unauth = (tg[0] === 't-unauth');
			var hideEdit = trusted || unauth || tg[0] === 't-auth';
			var editHTML = hideEdit ? '' :
				'<button type="button" class="ovd-rowbtn" data-act="edit" data-mac="' + esc(c.mac) + '"' +
				(blocked ? ' disabled' : '') + '>' + _('编辑') + '</button>';
				var deauthDis = ((!authed && !pre && !trusted) || blocked) ? ' disabled' : '';
				return '<tr>' +
					'<td><div class="ovd-host"><span class="ovd-host-name">' +
					esc(c.host || '—') + '</span><div class="ovd-tags">' + tags + '</div></div></td>' +
					'<td class="ovd-mono">' + esc(c.ip || '—') + '</td>' +
					'<td class="ovd-mono">' + esc(c.mac) + '</td>' +
					'<td>' + esc(clientAp(c)) + '</td>' +
				'<td><div class="ovd-acts">' +
				'<button type="button" class="ovd-rowbtn" data-act="detail" data-mac="' + esc(c.mac) + '"' +
				(blocked ? ' disabled' : '') + '>' + _('详情') + '</button>' +
				/* 认证按钮排在详情后面第二位：只有在线客户端可点（ndsctl auth 的前提）。
				 * 文案按身份区分：已认证=变更认证，可信任/自动认证=手动认证，其余=认证。 */
				'<button type="button" class="ovd-rowbtn" data-act="auth" data-mac="' + esc(c.mac) + '"' +
				(!c.online ? ' disabled' : '') + '>' + authBtnLabel(tg[0]) + '</button>' +
				'<button type="button" class="ovd-rowbtn" data-act="' + preBtnAct + '" data-mac="' + esc(c.mac) + '"' +
				preBtnPre + '>' + preBtnLabel + '</button>' +
				'<button type="button" class="ovd-rowbtn" data-act="' + trustAct + '" data-mac="' + esc(c.mac) + '"' +
				'>' + trustLabel + '</button>' +
					editHTML +
					'<button type="button" class="ovd-rowbtn danger" data-act="deauth" data-mac="' + esc(c.mac) + '"' +
					deauthDis + '>' + _('解除认证') + '</button>' +
					'<button type="button" class="ovd-rowbtn danger" data-act="' + (blocked ? 'unblock' : 'block') + '" data-mac="' + esc(c.mac) + '">' +
					(blocked ? _('解除拉黑') : _('拉黑')) + '</button>' +
					'</div></td></tr>';
			}).join('');

			tbody.querySelectorAll('[data-act]').forEach(function (b) {
				b.addEventListener('click', function () {
					if (locked) return;
					var act = b.getAttribute('data-act');
					var mac = b.getAttribute('data-mac');
					var isPre = b.getAttribute('data-pre') === '1';
					var found = state.clients.filter(function (c) { return c.mac === mac; })[0];
					if (!found) return;
					var row = decorated(found);
					if (act === 'detail') openDetail(row);
					else if (act === 'auth') openAuth(row);
					else if (act === 'edit') openEdit(row, isPre);
					else askAction(act, row);
				});
			});
		}

		/* ---------- 行内操作（二次确认只显示一句确认语，无标题） ---------- */
		var CONFIRM_TEXT = {
			preauth: {
				msg: function () { return _('确认加入自动认证？'); },
				ok: _('自动认证'), danger: false
			},
			unpreauth: {
				msg: function () { return _('确认解除自动认证？'); },
				ok: _('解除自动认证'), danger: false
			},
			trust: {
				msg: function () { return _('确认设为可信任？'); },
				ok: _('可信任'), danger: false
			},
			untrust: {
				msg: function () { return _('确认解除可信任？'); },
				ok: _('解除可信任'), danger: false
			},
			deauth: {
				msg: function () { return _('确认解除认证？'); },
				ok: _('解除认证'), danger: true
			},
			block: {
				msg: function () { return _('确认拉黑？'); },
				ok: _('拉黑'), danger: true
			},
			unblock: {
				msg: function () { return _('确认解除拉黑？'); },
				ok: _('解除拉黑'), danger: false
			}
		};

		/* 断言文案照演示页。所有动作（含断开 / 拉黑）都只写 uci 暂存，
		 * 等 openwrt 底部「保存并应用」一起生效——它是本页所有变更的总开关。 */
		var ACTION_TOAST = {
			preauth: _('让「%s」自动认证'),
			unpreauth: _('解除「%s」的自动认证'),
			trust: _('把「%s」设为可信任客户端'),
			untrust: _('取消「%s」的可信任状态'),
			deauth: _('待应用：断开「%s」'),
			block: _('待应用：拉黑「%s」'),
			unblock: _('待应用：把「%s」移出黑名单')
		};

		function askAction(act, row) {
			var d = CONFIRM_TEXT[act];
			if (!d) return;
			var h = row.host || row.mac;
			CPD.confirm(null, d.msg(h), d.ok, d.danger, function () {
				performAction(act, row);
			});
		}

		/* 所有动作都落成 uci 暂存（右上角「未保存的配置」随之出现）：
		 * 名单类用 stageListEdit 在「当前暂存值」上做增删——连续操作多个
		 * 客户端是叠加，不会互相覆盖；断开（解除认证）暂存到
		 * zone_detect.main.pending_deauth，应用后由后端 post_apply 执行踢下线。 */
		function pmIndexOf(arr, lm) {
			for (var i = 0; i < arr.length; i++) {
				var m = String(arr[i]).split(';')[0].replace(/^mac=/i, '').toLowerCase();
				if (m === lm) return i;
			}
			return -1;
		}

		function stageAction(act, mac) {
			var lm = String(mac || '').toLowerCase();
			function pmDefault() {
				return 'mac=' + lm + ';sessiontimeout=0;uploadrate=0;downloadrate=0;uploadquota=0;downloadquota=0';
			}
			function unstageBlocked() {
				/* 黑名单互斥（2026-11-21 用户口径）：设为可信任/免认证前先把它
				 * 从 blockedmac 摘掉（不在名单里时返回 null，不产生增量）。
				 * blockedmac 是 openNDS 主进程启动时读的配置，应用后随 worker
				 * 重启 NDS 一起生效。 */
				return CPD.stageListEdit('opennds', '@opennds[0]', 'blockedmac', function (arr) {
					var out = arr.filter(function (x) { return x.toLowerCase() !== lm; });
					return out.length === arr.length ? null : out;
				});
			}
			switch (act) {
				case 'deauth':
					/* 踢下线是运行时动作，没有对应的配置项：暂存到
					 * zone_detect.main.pending_deauth，应用后 post_apply 执行。
					 * 双向一致（2026-11-20 用户口径）：解除认证同时把客户端从
					 * 免认证名单和可信任名单里清掉 —— 不然可信任客户端被踢后
					 * 下一次请求又被自动登录，等于没解除。 */
					return CPD.stageListEdit('zone_detect', 'main', 'pending_deauth', function (arr) {
						return arr.concat([CPD.deauthToken(lm)]);
					}).then(function () {
						return CPD.stageListEdit('opennds', '@opennds[0]', 'preemptivemac', function (arr) {
							var i = pmIndexOf(arr, lm);
							if (i < 0) return null;
							arr = arr.slice();
							arr.splice(i, 1);
							return arr;
						});
					}).then(function () {
						return CPD.stageListEdit('opennds', '@opennds[0]', 'trustedmac', function (arr) {
							var out = arr.filter(function (x) { return x.toLowerCase() !== lm; });
							return out.length === arr.length ? null : out;
						});
					});
				case 'block':
					/* 拉黑 = blockedmac 追加 + 从另两个名单摘除（互斥）。
					 * macmechanism 没设置时补成官方 'block' 语义（与后端同一口径）。 */
					return CPD.stageListEdit('opennds', '@opennds[0]', 'blockedmac', function (arr) {
						if (arr.map(function (x) { return x.toLowerCase(); }).indexOf(lm) >= 0) return null;
						return arr.concat([lm]);
					}).then(function (changed) {
						var p = CPD.stageListEdit('opennds', '@opennds[0]', 'trustedmac', function (arr) {
							var out = arr.filter(function (x) { return x.toLowerCase() !== lm; });
							return out.length === arr.length ? null : out;
						});
						p = p.then(function () {
							return CPD.stageListEdit('opennds', '@opennds[0]', 'preemptivemac', function (arr) {
								var i = pmIndexOf(arr, lm);
								if (i < 0) return null;
								arr = arr.slice();
								arr.splice(i, 1);
								return arr;
							});
						});
						if (changed !== null) {
							/* 这次真的往 blockedmac 写了增量才检查 macmechanism。
							 * 查询失败不能把已经写好的名单说成「记录失败」——
							 * 保守补写 block 机制，拉黑照样生效。 */
							p = p.then(function () {
								var ensure = function () {
									return CPD.stageUci('opennds', '@opennds[0]', 'macmechanism', 'opt', 'block');
								};
								return CPD.api('blacklist', 'status').then(function (j) {
									return (j && j.mechanism) ? null : ensure();
								}, ensure);
							});
						}
						return p;
					});
				case 'unblock':
					return CPD.stageListEdit('opennds', '@opennds[0]', 'blockedmac', function (arr) {
						var out = arr.filter(function (x) { return x.toLowerCase() !== lm; });
						return out.length === arr.length ? null : out;
					});
			case 'trust':
				/* 黑名单客户端直接设可信任：先摘黑名单（互斥），再加 trustedmac */
				return unstageBlocked().then(function () {
					return CPD.stageListEdit('opennds', '@opennds[0]', 'trustedmac', function (arr) {
						if (arr.map(function (x) { return x.toLowerCase(); }).indexOf(lm) >= 0) return arr;
						return arr.concat([lm]);
					}).then(function () {
						return CPD.stageListEdit('opennds', '@opennds[0]', 'preemptivemac', function (arr) {
							var i = pmIndexOf(arr, lm);
							if (i < 0) return null;
							arr = arr.slice();
							arr.splice(i, 1);
							return arr;
						});
					});
				});
				case 'untrust':
					/* 解除可信任必须同时解除认证：可信任客户端有自动登录的会话，
					 * 只摘名单不踢人，NDS 里还留着认证信息，移出后照样能上网
					 * （2026-11-20 用户口径）。 */
					return CPD.stageListEdit('opennds', '@opennds[0]', 'trustedmac', function (arr) {
						var out = arr.filter(function (x) { return x.toLowerCase() !== lm; });
						return out.length === arr.length ? null : out;
					}).then(function (changed) {
						return CPD.stageListEdit('zone_detect', 'main', 'pending_deauth', function (arr) {
							return arr.concat([CPD.deauthToken(lm)]);
						}).then(function () {
							return changed;
						});
					});
			case 'preauth':
				/* 黑名单客户端直接设免认证：先摘黑名单（互斥），再写 preemptivemac */
				return unstageBlocked().then(function () {
					return CPD.stageListEdit('opennds', '@opennds[0]', 'trustedmac', function (arr) {
						var out = arr.filter(function (x) { return x.toLowerCase() !== lm; });
						return out.length === arr.length ? null : out;
					}).then(function () {
						return CPD.stageListEdit('opennds', '@opennds[0]', 'preemptivemac', function (arr) {
							if (pmIndexOf(arr, lm) >= 0) return null;
							return arr.concat([pmDefault()]);
						});
					});
				});
				case 'unpreauth':
					/* 移除免认证同样要先解除认证：免认证客户端也带着自动登录的
					 * 会话，只摘名单不踢人，它仍然是已认证状态（2026-11-20 用户口径）。 */
					return CPD.stageListEdit('opennds', '@opennds[0]', 'preemptivemac', function (arr) {
						var i = pmIndexOf(arr, lm);
						if (i < 0) return null;
						arr = arr.slice();
						arr.splice(i, 1);
						return arr;
					}).then(function (changed) {
						return CPD.stageListEdit('zone_detect', 'main', 'pending_deauth', function (arr) {
							return arr.concat([CPD.deauthToken(lm)]);
						}).then(function () {
							return changed;
						});
					});
			}
			return Promise.reject({ error: _('未知操作：%s').format(act) });
		}

		function performAction(act, row) {
			/* 解除认证=纯运行时踢下线，不需要重启 NDS：直接调后端 immediate，
			 * 不进「未保存的配置」。名单类动作（自动认证/可信任/拉黑等）要改
			 * 配置并重启，仍走 stageAction 暂存，等「保存并应用」统一生效。 */
			var job = (act === 'deauth')
				? CPD.api('overview', 'client_action', [act, row.mac])
				: stageAction(act, row.mac);
			job.then(function () {
				/* 操作成功后立即登记本地身份并先重绘一次，标签当场跟随；
				 * 随后的 refresh 会用同一份覆盖重新套上，5 秒轮询不回滚。 */
				setLocalIdentity(act, row.mac);
				renderList();
				refresh();
			}, function (e) {
				CPD.notify(CPD.errText(e, _('操作失败')), 'err');
			});
		}

		/* ---------- 编辑弹窗（5 项限制；「确定」只暂存，落盘交给 openwrt「保存并应用」） ---------- */
		var editMask = E('div', { 'class': 'ovd-mask' }, E('div', {
			'class': 'ovd-dialog', 'role': 'dialog', 'aria-modal': 'true'
		}, [
			E('div', { 'class': 'ovd-dhead' }, [
				E('h3', { 'id': 'ovd-ed-title' }, _('客户端编辑')),
				E('span', { 'class': 'ovd-dsub', 'id': 'ovd-ed-sub' }, '')
			]),
			E('div', { 'class': 'ovd-dbody', 'id': 'ovd-ed-body' }),
			E('div', { 'class': 'ovd-dfoot' }, [
				E('button', { 'type': 'button', 'class': 'cbi-button', 'click': cancelEdit }, _('取消')),
				E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-positive', 'click': saveEdit }, _('确定'))
			])
		]));
		var editInputs = {};

		/* ---------- 手动认证弹窗（五项参数；客户端标识由按钮带入） ---------- */
		var authMask = E('div', { 'class': 'ovd-mask' }, E('div', {
			'class': 'ovd-dialog', 'role': 'dialog', 'aria-modal': 'true'
		}, [
			E('div', { 'class': 'ovd-dhead' }, [
				E('h3', {}, _('执行认证')),
				E('span', { 'class': 'ovd-dsub', 'id': 'ovd-auth-sub' }, '')
			]),
			E('div', { 'class': 'ovd-dbody', 'id': 'ovd-auth-body' }),
			E('div', { 'class': 'ovd-dfoot' }, [
				E('button', { 'type': 'button', 'class': 'cbi-button', 'click': cancelAuth }, _('取消')),
				E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-positive', 'click': saveAuth }, _('确定'))
			])
		]));
		/* 二次确认遮罩：参数弹窗点「确定」后叠在它上面。点「取消」只退这一层，
		 * 参数编辑弹窗原样保留、填的值不丢（一层一层退）。 */
		var authConfirmMask = E('div', { 'class': 'ovd-mask confirm' }, E('div', {
			'class': 'ovd-dialog acfm', 'role': 'dialog', 'aria-modal': 'true'
		}, [
			/* 认证二次确认只保留一句正文：无标题、内容区上下无分隔线 */
			E('div', { 'class': 'ovd-dbody' }, [
				E('p', { 'id': 'ovd-auth-warn', 'style': 'line-height:1.7' }, '')
			]),
			E('div', { 'class': 'ovd-dfoot' }, [
				E('button', { 'type': 'button', 'class': 'cbi-button', 'click': cancelAuthConfirm }, _('取消')),
				E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-positive', 'click': acceptAuthConfirm }, _('确定'))
			])
		]));
		var authInputs = {};
		var authRow = null;
		var authPendingArgs = null;

		function limitRowAuth(row) {
			var inp = E('input', {
				'type': 'number', 'min': '0', 'step': '1',
				'placeholder': row.ph, 'data-v': row.k
			});
			authInputs[row.k] = { input: inp, row: row };
			return E('div', { 'class': 'ovd-ed-row' }, [
				E('div', { 'class': 'ovd-ed-label' }, row.label),
				E('div', { 'class': 'ovd-ed-ctrl' }, [
					E('div', { 'class': 'ovd-limit-input' }, [
						inp,
						E('span', { 'class': 'ovd-unit' }, row.unit)
					]),
					E('p', { 'class': 'ovd-note' }, _('设置值为 0 时表示使用默认值。'))
				])
			]);
		}

		function openAuth(row) {
			authRow = row;
			authInputs = {};
			var sub = document.getElementById('ovd-auth-sub');
			if (sub) sub.textContent = (row.host || '—') + ' · ' + (row.ip || '—') + ' · ' + row.mac;
			var bd = document.getElementById('ovd-auth-body');
			bd.innerHTML = '';

			bd.appendChild(E('div', { 'class': 'ovd-dsec' }, [
				E('h4', {}, _('连接时间')),
				limitRowAuth(LIMIT_ROWS[0]),
				E('p', { 'class': 'ovd-note' }, _('设置该客户端允许保持登录状态的最长时间。'))
			]));
			bd.appendChild(E('div', { 'class': 'ovd-dsec' }, [
				E('h4', {}, _('限速触发平均阈值（只支持IPV4流量）')),
				limitRowAuth(LIMIT_ROWS[1]),
				limitRowAuth(LIMIT_ROWS[2]),
				E('p', { 'class': 'ovd-note' }, _('上传与下载速度分别独立设置，可只限制其中一个方向。'))
			]));
			/* 和编辑弹窗一样：公平使用策略没开时配额不可编辑 + 红字说明 */
			var qsec = E('div', { 'class': 'ovd-dsec' }, [E('h4', {}, _('流量配额'))]);
			if (!state.fupEnabled) {
				qsec.appendChild(E('p', { 'class': 'ovd-warn' },
					_('请先到设置页开启并配置“公平使用策略”。')));
			}
			qsec.appendChild(limitRowAuth(LIMIT_ROWS[3]));
			qsec.appendChild(limitRowAuth(LIMIT_ROWS[4]));
			if (!state.fupEnabled) {
				[LIMIT_ROWS[3], LIMIT_ROWS[4]].forEach(function (r) {
					var e = authInputs[r.k];
					if (e && e.input) e.input.disabled = true;
				});
			}
			bd.appendChild(qsec);

			/* 手动认证不读客户端已有条目：留空即按全局默认 */
			LIMIT_ROWS.forEach(function (r) { authInputs[r.k].input.value = ''; });
			authMask.classList.add('on');
			modalEnter();
		}

		function closeAuth() {
			authMask.classList.remove('on');
			authConfirmMask.classList.remove('on');
			authPendingArgs = null;
			authRow = null;
			modalLeave();
		}
		function cancelAuth() { closeAuth(); }
		/* 二次确认的「取消」只关这一层，参数弹窗和填的值都留着 */
		function cancelAuthConfirm() {
			authConfirmMask.classList.remove('on');
			authPendingArgs = null;
			modalLeave();
		}
		function acceptAuthConfirm() {
			var args = authPendingArgs, row = authRow;
			authConfirmMask.classList.remove('on');
			authPendingArgs = null;
			modalLeave();
			if (args && row) stageAuth(args, row);
		}

		/* 五类客户端点认证都弹二次确认，各自说明本次认证的影响。
		 * 留空参数用全局默认兜底，所以空值也照常弹、照常执行。 */
		var AUTH_CONFIRM_TEXT = {
			't-unauth': function () {
				return _('确定加入认证？');
			},
			't-auth': function () {
				return _('当前客户端已认证，再次认证将会使用新设置。');
			},
			't-pre': function () {
				return _('当前客户端为自动认证，再次认证将会把客户端移出自动认证，并在此次认证结束后，不会再被自动认证。');
			},
			't-trusted': function () {
				return _('当前客户端为可信任状态，再次认证会把客户端移出可信任状态，并在此次认证结束后，不会再被列为可信任状态。');
			},
			't-black': function () {
				return _('当前客户端为黑名单，认证将会把客户端移出黑名单，并在此次认证结束后，不会再被加入黑名单。');
			}
		};

		function saveAuth() {
			if (!authRow) return;
			var order = ['maxSession', 'uploadRate', 'downloadRate', 'uploadQuota', 'downloadQuota'];
			var args = [authRow.mac.toLowerCase()];
			for (var i = 0; i < order.length; i++) {
				var ed = authInputs[order[i]];
				var v = String(ed.input.value == null ? '' : ed.input.value).trim();
				if (!state.fupEnabled && (ed.row.k === 'uploadQuota' || ed.row.k === 'downloadQuota')) v = '0';
				if (v === '') v = '0';
				if (!/^[0-9]+$/.test(v)) {
					CPD.toast(_('请填写不小于 0 的「%s」数值（%s），0 表示使用默认值')
						.format(ed.row.label, ed.row.unit), 'warn');
					return;
				}
				args.push(ed.row.arg + '=' + v);
			}
			/* 五类客户端无条件弹二次确认：留空用全局默认值兜底，也算有效变更 */
			var warn = AUTH_CONFIRM_TEXT[tagOf(authRow)[0]];
			authPendingArgs = args;
			var wp = document.getElementById('ovd-auth-warn');
			if (wp) wp.textContent = warn ? warn() : _('确定加入认证？');
			authConfirmMask.classList.add('on');
			modalEnter();
			return;
		}

		/* 认证按钮的三个动作按「是否要重启 NDS」分流：
		 *   ① 移出名单（自动认证/可信任/黑名单）—— 改配置要重启，暂存，等保存并应用；
		 *   ② 踢掉现有会话 —— ndsctl deauth 运行时动作，直接生效；
		 *   ③ 按新参数认证 —— ndsctl auth 运行时动作，直接生效。
		 * so 点确定后会话当场按新参数重建，只有名单变更要等「保存并应用」。 */
		function stageAuth(args, row) {
			var lm = String(row.mac).toLowerCase();
			var kind = tagOf(row)[0];
			var needsUnlist = (kind === 't-pre' || kind === 't-trusted' || kind === 't-black');
			var p = Promise.resolve(null);
			/* ① 需要重启的移名单操作照旧暂存 */
			if (needsUnlist) {
				var opt = kind === 't-pre' ? 'preemptivemac' :
					kind === 't-trusted' ? 'trustedmac' : 'blockedmac';
				p = p.then(function () {
					return CPD.stageListEdit('opennds', '@opennds[0]', opt, function (arr) {
						var out = arr.filter(function (x) {
							return opt === 'preemptivemac' ? pmIndexOf([String(x)], lm) >= 0 :
								String(x).toLowerCase() === lm;
						});
						return out.length === arr.length ? null : out;
					});
				});
			}
			/* ② 未认证没有会话可解除；其余四类先踢掉在线会话（直接生效） */
			if (kind !== 't-unauth') {
				p = p.then(function () {
					return CPD.api('overview', 'client_action', ['deauth', lm]);
				});
			}
			/* ③ ndsctl auth 立即按新参数认证（直接生效） */
			p = p.then(function () {
				return CPD.api('overview', 'client_auth', args);
			}).then(function () {
				closeAuth();
				CPD.notify(needsUnlist
					? _('已执行认证；移出名单将在「保存并应用」后生效')
					: _('已执行认证'), 'ok');
				refresh();
			}, function (e) {
				CPD.notify(CPD.errText(e, _('认证失败')), 'err');
			});
		}

		function limitRowEd(row) {
			var inp = E('input', {
				'type': 'number', 'min': '0', 'step': '1',
				'placeholder': row.ph, 'data-v': row.k
			});
			editInputs[row.k] = { input: inp, row: row };
			return E('div', { 'class': 'ovd-ed-row' }, [
				E('div', { 'class': 'ovd-ed-label' }, row.label),
				E('div', { 'class': 'ovd-ed-ctrl' }, [
					E('div', { 'class': 'ovd-limit-input' }, [
						inp,
						E('span', { 'class': 'ovd-unit' }, row.unit)
					]),
					E('p', { 'class': 'ovd-note' }, _('设置值为 0 时表示使用默认值。'))
				])
			]);
		}

		function openEdit(row, isPreEntry) {
			/* isPreEntry=从「免认证」按钮进来：所有类型客户端都允许弹这个窗，
			 * 包括可信任客户端（点了确定会先摘可信任再加入免认证）。只有普通
			 * 「编辑」入口仍维持可信任不编辑（它不受超时/流量限制）。 */
			if (row.trusted && !isPreEntry) return;
			editRow = row;
			editInputs = {};
			editIsPreEntry = !!isPreEntry;
			/* 从「免认证」按钮进来的标题叫「免认证」，其余「编辑」入口叫「客户端编辑」。 */
			var titleEl = document.getElementById('ovd-ed-title');
			if (titleEl) titleEl.textContent = isPreEntry ? _('自动认证') : _('客户端编辑');
			var sub = document.getElementById('ovd-ed-sub');
			if (sub) sub.textContent = (row.host || '—') + ' · ' + (row.ip || '—') + ' · ' + row.mac;
			var edBody = document.getElementById('ovd-ed-body');
			edBody.innerHTML = '';

			var timeSec = E('div', { 'class': 'ovd-dsec' }, [
				E('h4', {}, _('连接时间')),
				limitRowEd(LIMIT_ROWS[0]),
				E('p', { 'class': 'ovd-note' }, _('设置该客户端允许保持登录状态的最长时间。'))
			]);
			var speedSec = E('div', { 'class': 'ovd-dsec' }, [
				E('h4', {}, _('限速触发平均阈值（只支持IPV4流量）')),
				limitRowEd(LIMIT_ROWS[1]),
				limitRowEd(LIMIT_ROWS[2]),
				E('p', { 'class': 'ovd-note' }, _('上传与下载速度分别独立设置，可只限制其中一个方向。'))
			]);
			/* 流量限制：公平使用策略没开启时不允许编辑（输入框置灰）+ 红字说明；
			 * 开启后红字消失、输入框可编辑。不用灰蒙层盖住 —— 蒙层会把数值一起
			 * 挡住，用户看不出当前设置是多少。 */
			var quotaSec = E('div', { 'class': 'ovd-dsec' }, [
				E('h4', {}, _('流量配额'))
			]);
			if (!state.fupEnabled) {
				quotaSec.appendChild(E('p', { 'class': 'ovd-warn' },
					_('请先到设置页开启并配置“公平使用策略”。')));
			}
			quotaSec.appendChild(limitRowEd(LIMIT_ROWS[3]));
			quotaSec.appendChild(limitRowEd(LIMIT_ROWS[4]));
			if (!state.fupEnabled) {
				[LIMIT_ROWS[3], LIMIT_ROWS[4]].forEach(function (row) {
					var e = editInputs[row.k];
					if (e && e.input) e.input.disabled = true;
				});
			}
			/* 会话时长只对免认证客户端有意义：它写进 preemptivemac 条目，重启后
			 * 按新参数重新认证才生效（2026-11-22 用户口径）。所以「连接时间」区域
			 * 只在免认证相关场景出现——未认证点「免认证」进去、已是免认证点「编辑」进去。
			 * 已认证/黑名单的编辑弹窗不显示这一块。
			 * 注意：输入框本身仍由 limitRowEd 建好存入 editInputs，保证保存逻辑读得到。 */
			var edKind = tagOf(row)[0];
			/* 连接时间只在免认证相关场景显示：从「免认证」按钮进来的（确定后成为
			 * 免认证）以及已是免认证点「编辑」的。其它身份的普通「编辑」不显示。 */
			if (editIsPreEntry || edKind === 't-pre') edBody.appendChild(timeSec);
			edBody.appendChild(speedSec);
			edBody.appendChild(quotaSec);

			LIMIT_ROWS.forEach(function (row) {
				var v = (editRow.limits && editRow.limits[row.k]) ?
					String(editRow.limits[row.k].value || '0') : '0';
				editInputs[row.k].input.value = (v === '0') ? '' : v;
			});

			/* 「覆盖」模式：所有客户端会话时长统一跟随全局 → 连接时间置灰、应用时写 0 */
			if (state.scope === 'override') {
				var mi = editInputs.maxSession.input;
				mi.disabled = true;
				mi.value = '';
				timeSec.appendChild(E('p', { 'class': 'ovd-note' }, _(
					'当前为「覆盖」模式：所有客户端的会话时长统一跟随全局设置')));
			}

			editMask.classList.add('on');
			modalEnter();
		}

		function closeEdit() {
			editMask.classList.remove('on');
			editRow = null;
			modalLeave();
		}

		function cancelEdit() {
			closeEdit();
		}

		/* 单客户端限额：改写 preemptivemac 里该 MAC 的条目（custom= 原样保留）。
		 * 没有条目就新建（照演示页：给普通/已认证客户端设限额 = 写入
		 * preemptivemac 条目，下次接入自动登录，真实状态是「免认证」）。
		 * 与其它页面共用同一条 uci 增量通道，保存后右上角出现「未保存的配置」。
		 * 用 stageListEdit 在当前暂存值上改写——不读后端已提交名单，
		 * 连续的暂存操作（先设可信任再改限额）不会互相覆盖。 */
		function stageEditLimits(lm, v) {
			return CPD.stageListEdit('opennds', '@opennds[0]', 'preemptivemac', function (arr) {
				var found = false;
				var out = arr.map(function (e) {
					var m = String(e).split(';')[0].replace(/^mac=/i, '').toLowerCase();
					if (m !== lm) return String(e);
					found = true;
					var custom = '';
					var mm = /;custom=([\s\S]*)$/.exec(String(e));
					if (mm) custom = ';custom=' + mm[1];
					return 'mac=' + lm + ';sessiontimeout=' + v.sessiontimeout +
						';uploadrate=' + v.uploadrate + ';downloadrate=' + v.downloadrate +
						';uploadquota=' + v.uploadquota + ';downloadquota=' + v.downloadquota + custom;
				});
				if (!found) {
					out.push('mac=' + lm + ';sessiontimeout=' + v.sessiontimeout +
						';uploadrate=' + v.uploadrate + ';downloadrate=' + v.downloadrate +
						';uploadquota=' + v.uploadquota + ';downloadquota=' + v.downloadquota);
				}
				return out;
			});
		}

		function saveEdit() {
			if (!editRow) return;
			var args = { mac: editRow.mac };
			var order = ['maxSession', 'uploadRate', 'downloadRate', 'uploadQuota', 'downloadQuota'];
			for (var i = 0; i < order.length; i++) {
				var ed = editInputs[order[i]];
				var v = String(ed.input.value == null ? '' : ed.input.value).trim();
				if (ed.row.k === 'maxSession' && state.scope === 'override') v = '0';
				/* 公平使用策略未开启：配额区不可编辑，按 0 提交，避免带上被蒙层的旧值 */
				if (!state.fupEnabled && (ed.row.k === 'uploadQuota' || ed.row.k === 'downloadQuota')) v = '0';
				if (v === '') v = '0';
				if (!/^[0-9]+$/.test(v)) {
					CPD.toast(_('请填写不小于 0 的「%s」数值（%s），0 表示使用默认值')
						.format(ed.row.label, ed.row.unit), 'warn');
					return;
				}
				args[ed.row.arg] = v;
			}
			var mac = editRow.mac;
			var lm = String(mac || '').toLowerCase();
			var isUnauthEntry = editIsPreEntry;
			var done = function () {
				closeEdit();
				/* 确定只写 uci 增量，不 commit、不重启；
				   反馈就是右上角「未保存的配置」，不弹任何横幅 */
				refresh();
			};
			var failed = function (e) {
				CPD.notify(CPD.errText(e, _('记录失败')), 'err');
			};
			if (isUnauthEntry) {
				/* 改名后的「免认证」按钮：确定 = 跑原来 preauth 那一套（摘黑名单、
				 * 摘可信任、写 preemptivemac），再叠加窗里填的参数，一步到位加入免认证。 */
				stageAction('preauth', mac).then(function () {
					setLocalIdentity('preauth', mac);
					return stageEditLimits(lm, args);
				}).then(done, failed);
			} else {
				/* 给已认证客户端设限额 = 写 preemptivemac 条目 = 真实身份变免认证。
				 * 和上面 preauth 入口一样登记本地覆盖，否则标签要等应用后
				 * 后端回读才变，看着像没生效。 */
				stageEditLimits(lm, args).then(function () {
					setLocalIdentity('preauth', mac);
					return null;
				}).then(done, failed);
			}
		}

		/* ---------- 详情弹窗（只读） ---------- */
		var detailMask = E('div', { 'class': 'ovd-mask' }, E('div', {
			'class': 'ovd-dialog dtl', 'role': 'dialog', 'aria-modal': 'true'
		}, [
			E('div', { 'class': 'ovd-dhead' }, [
				E('h3', {}, _('客户端详情')),
				E('span', { 'class': 'ovd-dsub', 'id': 'ovd-dtl-sub' }, '')
			]),
			E('div', { 'class': 'ovd-dbody', 'id': 'ovd-dtl-body' }),
			E('div', { 'class': 'ovd-dfoot' }, [
				E('button', { 'type': 'button', 'class': 'cbi-button', 'click': closeDetail }, _('关闭'))
			])
		]));

		function fmtTraffic(bytes) {
			var n = Number(bytes) || 0;
			if (n >= 1073741824) return String(Math.round(n / 1073741824 * 100) / 100) + ' GB';
			if (n >= 1048576) return String(Math.round(n / 1048576 * 10) / 10) + ' MB';
			if (n >= 1024) return String(Math.round(n / 1024 * 10) / 10) + ' KB';
			return n + ' B';
		}

		function limText(lim, trusted) {
			if (trusted) return _('不受限制');
			if (!lim || !lim.enabled) return _('未单独设置');
			return String(lim.value);
		}

		/* 超额限速只有两种结果：设置了速率就按速率限速，没设置就是取消认证。
		 * 公平使用策略是全局的，不支持给单个客户端单独设「未单独设置」。 */
		function fupText(lim, trusted) {
			if (trusted) return _('不受限制');
			/* 公平策略没开：配置里没限速值不等于"选了取消认证"，
			 * 这里是根本没配置，按用户口径直接说没配置。 */
			if (!state.fupEnabled) return _('未配置公平使用策略');
			if (!lim || !lim.enabled || !lim.value || Number(lim.value) <= 0)
				return _('取消认证');
			return String(lim.value);
		}

		/* 最大会话时间：没单独设置时显示后端带来的全局默认值（openNDS 实际
		 * 按它执行），而不是含糊的「未单独设置」。前端不自带任何数值。 */
		function sessionText(lim, trusted) {
			if (trusted) return _('不受限制');
			if (lim && lim.enabled) return String(lim.value);
			return state.defaultSession ? String(state.defaultSession) : _('使用全局设置');
		}

		function dtlRow(k, v, mono) {
			return E('div', { 'class': 'ovd-dtl-row' }, [
				E('span', { 'class': 'ovd-dtl-k' }, k),
				E('span', { 'class': 'ovd-dtl-v' + (mono ? ' mono' : '') }, v)
			]);
		}

		function dtlSec(title, rows) {
			return E('div', { 'class': 'ovd-dtl-sec' }, [
				E('h4', {}, title)
			].concat(rows));
		}

		function openDetail(row) {
			var sub = document.getElementById('ovd-dtl-sub');
			if (sub) sub.textContent = (row.host || '—') + ' · ' + (row.ip || '—');
			var dtlBody = document.getElementById('ovd-dtl-body');
			var tr = !!row.trusted;
			var auth = row.preauth ? _('自动认证') :
				(row.authenticated ? _('已认证') : _('未认证'));
			if (tr) auth += ' · ' + _('可信任');
			var expires;
			if (tr) expires = _('不受限制');
			else if (!row.authenticated) expires = '—';
			else expires = row.expires || '—';
			var timeout = tr ? _('不受限制') :
				(row.timeout ? String(row.timeout) : _('使用全局设置'));
			var lim = row.limits || {};

			dtlBody.innerHTML = '';
			var tg = tagOf(row);
			dtlBody.appendChild(dtlSec(_('状态'), [
				dtlRow(_('属性'), E('span', { 'class': 'ovd-tag big ' + tg[0] }, tg[1]))
			]));
			dtlBody.appendChild(dtlSec(_('基本信息'), [
				dtlRow(_('主机名'), row.host || '—'),
				dtlRow(_('IP 地址'), row.ip || '—', true),
				dtlRow(_('MAC 地址'), row.mac, true),
				dtlRow(_('接入点'), clientAp(row)),
				dtlRow(_('认证状态'), auth)
			]));
			/* 时间与超时：认证时间取首次认证通过的落盘时刻（离线也在），
			 * 到期时间不变；客户端正连着 WiFi 时，在两者中间插一行上线时间。 */
			var timeRows = [
				dtlRow(_('认证时间'), row.authTime || '—')
			];
			if (row.onlineTime) timeRows.push(dtlRow(_('上线时间'), row.onlineTime));
			timeRows.push(dtlRow(_('到期时间'), expires));
			timeRows.push(dtlRow(_('中断超时（分钟）'), timeout));
			timeRows.push(dtlRow(_('最大会话时间（分钟）'), sessionText(lim.maxSession, tr)));
			dtlBody.appendChild(dtlSec(_('时间与超时'), timeRows));
			dtlBody.appendChild(dtlSec(_('限速触发平均阈值（只支持IPV4流量）'), [
				dtlRow(_('上传平均阈值（Kb/s）'), limText(lim.uploadRate, tr)),
				dtlRow(_('下载平均阈值（Kb/s）'), limText(lim.downloadRate, tr))
			]));
			dtlBody.appendChild(dtlSec(_('流量配额（只支持IPV4流量）'), [
				dtlRow(_('上传总量'), tr ? _('不受限制') : fmtTraffic(row.trafficUp)),
				dtlRow(_('下载总量'), tr ? _('不受限制') : fmtTraffic(row.trafficDown))
			]));
			dtlBody.appendChild(dtlSec(_('超额限速'), [
				dtlRow(_('上传超额限速（Kb/s）'), fupText(lim.overQuotaUploadRate, tr)),
				dtlRow(_('下载超额限速（Kb/s）'), fupText(lim.overQuotaDownloadRate, tr))
			]));
			detailMask.classList.add('on');
			modalEnter();
		}

		function closeDetail() {
			detailMask.classList.remove('on');
			modalLeave();
		}

		detailMask.addEventListener('click', function (ev) {
			if (ev.target === detailMask) closeDetail();
		});
		authMask.addEventListener('click', function (ev) {
			if (ev.target === authMask) closeAuth();
		});
		authConfirmMask.addEventListener('click', function (ev) {
			if (ev.target === authConfirmMask) cancelAuthConfirm();
		});

		document.addEventListener('keydown', function (ev) {
			if (ev.key !== 'Escape') return;
			/* 二次确认层在最上面：ESC 也只退一层 */
			if (authConfirmMask.classList.contains('on')) { cancelAuthConfirm(); return; }
			if (editMask.classList.contains('on')) { closeEdit(); return; }
			if (authMask.classList.contains('on')) { closeAuth(); return; }
			if (detailMask.classList.contains('on')) closeDetail();
		});

		/* ---------- 搜索 ---------- */
		searchInput.addEventListener('input', function () {
			state.query = this.value;
			renderList();
		});
		searchInput.addEventListener('search', function () {
			state.query = this.value;
			renderList();
		});

		/* ---------- 组装页面 ---------- */
		body.appendChild(E('div', { 'class': 'cpd-head' },
			E('h2', {}, _('概览'))));
		body.appendChild(confBar);

		body.appendChild(E('div', { 'class': 'ovd-sec' }, [
			E('div', { 'class': 'ovd-ctrl-grid' }, [
				/* 1 运行状态：看进程在不在跑，不写 enabled */
				E('div', { 'class': 'ovd-ctrl' }, [
					E('div', { 'class': 'ovd-ctrl-name' }, _('运行状态')),
					E('div', { 'class': 'ovd-ctrl-head' }, [
						E('div', { 'class': 'ovd-ctrl-title' }, [
							statusDot,
							/* 状态文字固定宽度容器：正常文字照常显示；关闭提示是长句，
							 * 在里面原地滚动，不换行、不撑宽，开关按钮始终在右上角。 */
							E('span', { 'class': 'ovd-status-scroll' }, statusText)
						]),
						runSwitch
					]),
					E('div', { 'class': 'ovd-ctrl-op' }, [
						restartBtn,
						E('span', { 'class': 'refresh-wrap' }, [
							E('span', { 'class': 'refresh-label' }, _('自动刷新')),
							pollSelect
						])
					]),
					E('div', { 'class': 'ovd-ctrl-hint' }, _('停止强制门户后关闭自动刷新可以节省系统资源。'))
				]),
				/* 2 接管：auto_run */
				E('div', { 'class': 'ovd-ctrl' }, [
					E('div', { 'class': 'ovd-ctrl-name' }, _('接管')),
					E('div', { 'class': 'ovd-ctrl-head' }, [
						E('div', { 'class': 'ovd-ctrl-title' }, autorunText),
						autorunSwitch
					]),
					E('div', { 'class': 'ovd-ctrl-op' }),
					E('div', { 'class': 'ovd-ctrl-hint' }, _('运行强制门户系统。'))
				]),
				/* 3 进程：option enabled */
				E('div', { 'class': 'ovd-ctrl' }, [
					E('div', { 'class': 'ovd-ctrl-name' }, _('进程')),
					E('div', { 'class': 'ovd-ctrl-head' }, [
						E('div', { 'class': 'ovd-ctrl-title' }, enabledText),
						enabledSwitch
					]),
					E('div', { 'class': 'ovd-ctrl-op' }),
					E('div', { 'class': 'ovd-ctrl-hint' }, _('允许启动强制门户进程。'))
				]),
				/* 4 服务：开机自启 */
				E('div', { 'class': 'ovd-ctrl' }, [
					E('div', { 'class': 'ovd-ctrl-name' }, _('服务')),
					E('div', { 'class': 'ovd-ctrl-head' }, [
						E('div', { 'class': 'ovd-ctrl-title' }, bootText),
						bootSwitch
					]),
					E('div', { 'class': 'ovd-ctrl-op' }),
					E('div', { 'class': 'ovd-ctrl-hint' }, _('跟随系统启动。'))
				])
			])
		]));
		body.appendChild(E('hr', { 'class': 'ovd-divider' }));

		body.appendChild(E('div', { 'class': 'ovd-sec' }, [
			E('h3', {}, _('客户端统计')),
			statGrid
		]));
		body.appendChild(E('hr', { 'class': 'ovd-divider' }));

		body.appendChild(E('div', { 'class': 'ovd-sec' }, [
			E('h3', {}, _('网络接口')),
			ifaceGrid
		]));
		body.appendChild(E('hr', { 'class': 'ovd-divider' }));

		body.appendChild(E('div', { 'class': 'ovd-sec' }, [
			E('h3', {}, _('无线接入点')),
			apGrid
		]));
		body.appendChild(E('hr', { 'class': 'ovd-divider' }));

		clientsSec.appendChild(E('div', { 'class': 'ovd-listhead' }, [
			listTitle, listCount, searchInput
		]));
		clientsSec.appendChild(E('div', { 'class': 'ovd-tablewrap' },
			E('table', { 'class': 'ovd-tbl' }, [
				E('colgroup', {}, [
					E('col', { 'style': 'width:18%' }),
					E('col', { 'style': 'width:14%' }),
					E('col', { 'style': 'width:16%' }),
					E('col', { 'style': 'width:14%' }),
					E('col', { 'style': 'width:38%' })
				]),
				E('thead', {}, headRow),
				tbody
			])));
		body.appendChild(clientsSec);

		body.appendChild(editMask);
		body.appendChild(authMask);
		body.appendChild(authConfirmMask);
		body.appendChild(detailMask);

		/* 先把骨架画出来（标题、卡片、空表格立刻可见），数据回来再填。
		 * 之前整页要等两次后端请求才出现，看着像卡住了。 */
		renderAllSafe();
		/* 上一次「保存并应用」里有设备踢不下来：原生刷新会冲掉提示，
		 * 这里从 sessionStorage 读回来明确告知，避免再次陷入"以为成功了"。 */
		try {
			var dv = sessionStorage.getItem('cpd_deauth_failed');
			if (dv) {
				sessionStorage.removeItem('cpd_deauth_failed');
				var dp = String(dv).split('|');
				if (dp[0] && Date.now() - Number(dp[1] || 0) < 90000)
					CPD.notify(_('有 %s 台设备未能解除认证，请稍后重试').format(dp[0]), 'err');
			}
		} catch (e) {}
		/* 读持久化在插件里的轮询间隔，回填下拉框并重设定时器 */
		CPD.api('poll', 'get').then(function (j) {
			if (!j || !j.ok) return;
			var v = parseInt(j.interval, 10);
			if (isNaN(v) || [0, 2, 5, 10].indexOf(v) < 0) v = 5;
			pollInterval = v;
			if (pollSelect) pollSelect.value = String(v);
			startPollTimer();
		}).catch(function () {});
		refresh();
		/* 刷新前点过运行开关、后台还在收尾：接着读 run_state，别把黄灯丢掉，
		 * 也别按 pidof 提前画成「运行」。 */
		if (transition)
			pollRunState(transition === 'on' ? '1' : '0', transitionTs || Date.now());

		/* ---------- LuCI 框架底部按钮：本页只有运行控制，配置写入只走暂存 ---------- */
		/* 本页没有需要「保存」的常驻配置项：保存 = 保持现状（增量已在编辑时写好） */
		this.handleSave = function () {
			return Promise.resolve();
		};
		/* 保存并应用：交给 openwrt 原生变更流程（commit + 重启由 post_apply 补） */
		this.handleSaveApply = function () {
			return CPD.notifyChanges().then(function () {
				return CPD.applyStaged();
			}).catch(function (e) {
				CPD.notify(CPD.errText(e, _('应用失败')), 'err');
			});
		};
		this.handleReset = function () {
			/* 复位 = 丢弃本会话未提交的增量，本地身份覆盖一并清掉，
			 * 标签回到后端真实身份。必须等 revert 成功后再清——失败时
			 * 界面仍显示刚才的操作结果，和右上角未保存的配置保持一致。 */
			return CPD.revertStaged().then(function () {
				state.localTags = {};
				renderList();
				return refresh();
			}).catch(function (e) {
				CPD.notify(CPD.errText(e, _('复位失败')), 'err');
			});
		};

		return body;
	}
});
