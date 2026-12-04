/*
 * openNDS 设置 · openNDS CPD（LuCI view）
 * 以《设置页》新布局为 UI 事实源：五个一级 tab
 *   基础设置 / 默认门户 / 流量控制 / 高级设置 / 插件设置。
 * 键名取 11.2.0 conf.c 真实写法（演示 HTML 里的 maxlogcount / uploadbucketratio /
 * uploadburst 等都是简写，落代码必须换成官方真名）：
 *   sessiontimeout / preauthidletimeout / authidletimeout / reauth_interval /
 *   maxclients / checkinterval / uploadrate / downloadrate / uploadquota /
 *   downloadquota / ratecheckwindow / debuglevel / max_log_entries /
 *   upload_bucket_ratio / download_bucket_ratio / max_upload_bucket_size /
 *   max_download_bucket_size / upload_unrestricted_bursting /
 *   download_unrestricted_bursting / flow_offloading_enable / gatewayinterface。
 * 插件自有键：zone_detect.main.{fup_enabled,debug_log,keep_on_uninstall,
 *   session_apply_mode,session_apply_token}。
 * 会话时长应用方式改为字段旁下拉（change/apply/global），保存并应用直接按所选处理。
 * 保存 = 写 uci 增量暂存（原生「未保存的配置」接管），应用 = 原生 commit。
 */
'use strict';
'require view';
'require ui';
'require fs';
'require dom';

var CPD = null;
var TAB_NAMES = {
	wireless: _('无线区域'), wired: _('有线区域'),
	blacklist: _('黑名单'), global: _('全局门户')
};

/* 数字字段：id / uci 键 / 显示名 / 说明 / 最小值 / 单位 / 占位符(官方默认) /
 * 最大值(可选) / title(可选) / tab。
 * 插件不自带预设值：留空 = 配置里没有这一项 = openNDS 用自己的默认；
 * 占位符只作灰色提示，不写进配置。数字取自 v11.2.0 src/conf.h 的 DEFAULT_*。
 * 桶比率占位符按用户口径写 10（不改）。 */
var NUM_FIELDS = [
	/* 基础设置：全局配置 */
	{ id: 'sessionTimeout', key: 'sessiontimeout', label: _('会话时长'),
		desc: _('客户端通过认证后默认允许联网时长，超时将取消认证。'), min: 1, unit: _('分钟'), hint: '1440', tab: 'basic' },
	{ id: 'preauthTimeout', key: 'preauthidletimeout', label: _('未认证超时'),
		desc: _('用户连接网络后在指定时间内没有进行验证或者没有通过认证将会被禁止。'), min: 1, unit: _('分钟'), hint: '30', tab: 'basic' },
	{ id: 'idleTimeout', key: 'authidletimeout', label: _('空闲超时'),
		desc: _('用户通过认证后，断开时长超过指定时间后将会被取消认证。'), min: 1, unit: _('分钟'), hint: '120', tab: 'basic' },
	{ id: 'reauthInterval', key: 'reauth_interval', label: _('重新认证间隔'),
		desc: _('客户端被取消认证后在指定时间内将不会进行验证。0 或留空表示可立即重新认证。'),
		min: 0, unit: _('秒'), hint: '0', title: '填 0 表示使用默认值；留空表示使用 openNDS 默认', tab: 'basic' },
	{ id: 'maxClients', key: 'maxclients', label: _('最大客户端数量'),
		desc: _('最多允许有多少客户端可以被认证，数量不要超过 DHCP 允许最大客户端数量。'), min: 1, unit: _('人'), hint: '250', tab: 'basic' },
	/* 流量控制：流量配额 / 限速触发平均阈值 / 检查间隔 / 速率检查窗口 / 桶比率 / 最大桶大小 */
	{ id: 'cfgUpQuota', key: 'uploadquota', label: _('上传量'), min: 0, unit: 'KB', hint: '0', quota: true, tab: 'traffic' },
	{ id: 'cfgDownQuota', key: 'downloadquota', label: _('下载量'), min: 0, unit: 'KB', hint: '0', quota: true, tab: 'traffic' },
	{ id: 'cfgUpRate', key: 'uploadrate', label: _('上传速率'), min: 0, unit: 'kb/s', hint: '0', tab: 'traffic' },
	{ id: 'cfgDownRate', key: 'downloadrate', label: _('下载速率'), min: 0, unit: 'kb/s', hint: '0', tab: 'traffic' },
	{ id: 'checkInterval', key: 'checkinterval', label: _('检查间隔'),
		desc: _('检查客户端超时、流量配额等检测间隔。'), min: 1, unit: _('秒'), hint: '15', tab: 'traffic' },
	{ id: 'rateCheckWindow', key: 'ratecheckwindow', label: _('窗口'),
		desc: _('用于统计区间流量速率。与检查间隔一起配合。'), min: 1, unit: '', hint: '2', tab: 'traffic' },
	{ id: 'upBucketRatio', key: 'upload_bucket_ratio', label: _('上传桶比率'), min: 0, unit: '', hint: '10', tab: 'traffic' },
	{ id: 'downBucketRatio', key: 'download_bucket_ratio', label: _('下载桶比率'), min: 0, unit: '', hint: '10', tab: 'traffic' },
	{ id: 'upBucketMax', key: 'max_upload_bucket_size', label: _('最大上传桶大小'), min: 5, max: 10000, unit: '', hint: '250', tab: 'traffic' },
	{ id: 'downBucketMax', key: 'max_download_bucket_size', label: _('最大下载桶大小'), min: 5, max: 10000, unit: '', hint: '250', tab: 'traffic' },
	/* 高级设置：调试级别 / 最大日志数量 */
	{ id: 'debugLevel', key: 'debuglevel', label: _('等级'), min: 0, max: 3, unit: '', hint: '1', tab: 'advanced' },
	{ id: 'maxLogEntries', key: 'max_log_entries', label: _('数量'), min: 0, unit: '', hint: '100', tab: 'advanced' }
];
var QUOTA_FIELDS = NUM_FIELDS.filter(function (f) { return f.quota; });

var CSS = '\
.cpd-num{font-family:inherit;font-size:13.5px;color:var(--text,#222a31);height:38px;padding:0 11px;\
background:#fff;border:1px solid var(--line,#d7dde3);border-radius:6px;width:130px}\
.cpd-num:focus{outline:none;border-color:#2274a5;box-shadow:0 0 0 2px #e7f1f8}\
.cpd-num:disabled{background:#f7f9fa;color:#9aa6b2;cursor:not-allowed}\
.cpd-ctlrow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px}\
.cpd-ctlrow + .cpd-ctlrow{margin-top:10px}\
.cpd-ctlrow .lab{font-size:12.5px;min-width:64px}\
.cpd-ctlrow .unit{font-size:12.5px;color:var(--muted,#657585)}\
.cpd-field{padding:16px 0;border-bottom:1px solid var(--line-soft,#e9edf0)}\
.cpd-field:first-child{padding-top:12px}\
.cpd-field:last-child{border-bottom:0}\
.cpd-field h4{font-size:14px;font-weight:650;margin:0 0 5px}\
.cpd-modebar{display:flex;flex-wrap:wrap;border-bottom:1px solid var(--line,#d7dde3);margin:18px 0 4px}\
.cpd-modebtn{font-family:inherit;font-size:14.5px;font-weight:500;color:inherit;background:transparent!important;\
border:0;border-bottom:2px solid transparent;min-height:47px;padding:0 20px;margin-bottom:-1px;cursor:pointer;outline:none!important;box-shadow:none!important}\
.cpd-modebtn.on{font-weight:700;border-bottom-color:#2274a5}\
.cpd-modebtn:hover,.cpd-modebtn:focus{background:transparent!important;outline:none!important;box-shadow:none!important}\
';

return view.extend({
	load: function () {
		return L.require('opennds_manager.common').then(function (m) { CPD = m; });
	},

	render: function () {
		var state = {
			mode: 'basic',
			portals: {
				wireless: { sel: '', items: [], builtin: false },
				wired: { sel: '', items: [], builtin: false },
				blacklist: { sel: '', items: [], builtin: false },
				global: { sel: '', items: [], builtin: false }
			},
			client: {},
			upAction: 'reject', upRate: '',
			downAction: 'reject', downRate: '',
			iface: 'br-lan',
			device: 'br-lan',
			ifaces: [],
			tab: 'wireless',
			fupEnabled: false,
			fupCommitted: false,
			flowEnabled: false,
			uploadBurst: 'disable', downloadBurst: 'disable',
			restorePortal: { configured: false, name: '', kind: '', path: '' },
			retainEnabled: 'default', retainPath: '',
			maxPageSize: '',
			keepOnUninstall: true,
			debugLog: false,
			sessionApply: 'change',
			snapshot: null
		};
		var body = E('div', { 'class': 'cpd-page' }, [
			E('style', {}, CSS)
		]);
		var portalBox, fupBox, ifaceBox, switchBtn, switchLabel, fupOffHint, restoreUploaded;
		var retainSelect, retainPathBox, retainPathInput;
		var maxPageSizeInput, keepBtn, keepLabel, debugBtn, debugLabel;
		var panels = {}, modeBtns = {};
		var quotaBox, quotaHint, quotaInputs = {};
		var fupErrNodes = { up: null, down: null };
		var sessionApplySel, sessionApplyHint;

		/* ---------- 一级 tab ---------- */
		var MODE_TABS = [
			{ k: 'basic', label: _('基础设置') },
			{ k: 'portal', label: _('默认门户') },
			{ k: 'traffic', label: _('流量控制') },
			{ k: 'advanced', label: _('高级设置') },
			{ k: 'plugin', label: _('插件设置') }
		];
		function renderMode() {
			Object.keys(panels).forEach(function (m) {
				panels[m].style.display = state.mode === m ? '' : 'none';
			});
			Object.keys(modeBtns).forEach(function (m) {
				modeBtns[m].className = 'cpd-modebtn' + (state.mode === m ? ' on' : '');
				modeBtns[m].setAttribute('aria-selected', state.mode === m ? 'true' : 'false');
			});
		}

		/* ---------- 页头 + 骨架 ---------- */
		function buildSkeleton() {
			body.appendChild(CPD.pageHead(
				_('设置'), 'Settings',
				_('全局配置、默认门户、流量控制与高级策略设置。')));

			var bar = E('div', { 'class': 'cpd-modebar', 'role': 'tablist' });
			MODE_TABS.forEach(function (t) {
				var btn = E('button', {
					'type': 'button', 'class': 'cpd-modebtn', 'role': 'tab',
					'aria-selected': 'false',
					'click': function () { state.mode = t.k; renderMode(); }
				}, t.label);
				modeBtns[t.k] = btn;
				bar.appendChild(btn);
			});
			body.appendChild(bar);

			MODE_TABS.forEach(function (t) {
				panels[t.k] = E('div', { 'role': 'tabpanel' });
				body.appendChild(panels[t.k]);
			});

			buildBasic();
			buildPortal();
			buildTraffic();
			buildAdvanced();
			buildPlugin();
			renderMode();
		}

		/* ---------- 数字输入框 ---------- */
		function numInput(field) {
			var inp = E('input', {
				'type': 'number', 'class': 'cpd-num',
				'min': String(field.min), 'step': '1', 'inputmode': 'numeric',
				'title': field.title || (field.min === 0 ? _('填 0 表示使用默认值；留空表示使用 openNDS 默认') : _('留空表示使用 openNDS 默认')),
				'placeholder': field.hint,
				'id': 'cpd-f-' + field.id
			});
			if (field.max != null) inp.setAttribute('max', String(field.max));
			inp.value = state.client[field.key] == null ? '' : String(state.client[field.key]);
			inp.addEventListener('input', function () {
				state.client[field.key] = inp.value;
			});
			return inp;
		}
		function fieldRow(field, withDesc) {
			var kids = [];
			if (withDesc && field.desc) kids.push(E('p', { 'class': 'cpd-note' }, field.desc));
			kids.push(E('div', { 'class': 'cpd-ctlrow' }, [
				E('span', { 'class': 'lab' }, field.label),
				numInput(field),
				field.unit ? E('span', { 'class': 'unit' }, field.unit) : E([])
			]));
			return E('div', { 'class': 'cpd-field' }, [
				E('h4', {}, field.label)
			].concat(kids));
		}

		/* ---------- 基础设置 ---------- */
		var SESSION_HINT = {
			change: _('等待已认证客户端认证到期后再次触发认证时应用。'),
			apply: _('将会把已通过认证并且在有效期内的客户端解除认证，并让客户端重新触发认证。'),
			global: _('将会把已通过认证并且在有效期内的客户端解除认证，包括单独设置会话时长的客户端。')
		};
		function buildBasic() {
			var sec = CPD.section(_('全局配置'), 'Client Settings');
			NUM_FIELDS.filter(function (f) { return f.tab === 'basic'; }).forEach(function (f) {
				var row = fieldRow(f, true);
				if (f.key === 'sessiontimeout') {
					/* 会话时长应用方式：字段旁下拉（新布局），不再保存时弹四按钮 */
					row.appendChild(E('div', { 'class': 'cpd-ctlrow' }, [
						E('span', { 'class': 'lab' }, _('应用')),
						sessionApplySel = E('select', {
							'class': 'cbi-input', 'style': 'min-width:180px;max-width:260px',
							'change': function () {
								state.sessionApply = sessionApplySel.value;
								sessionApplyHint.textContent = SESSION_HINT[state.sessionApply] || SESSION_HINT.change;
							}
						}, [
							E('option', { value: 'change' }, _('更改')),
							E('option', { value: 'apply' }, _('立即应用')),
							E('option', { value: 'global' }, _('全局立即应用'))
						])
					]));
					sessionApplyHint = E('p', { 'class': 'cpd-note', 'style': 'margin-top:10px;line-height:1.7' },
						SESSION_HINT.change);
					row.appendChild(sessionApplyHint);
				}
				sec.appendChild(row);
			});
			panels.basic.appendChild(sec);
		}

		/* ---------- 默认门户 ---------- */
		function buildPortal() {
			var sec1 = CPD.section(_('默认门户'), 'Default Portal');
			sec1.appendChild(E('p', { 'class': 'cpd-note' },
				_('文件夹与文件为相互覆盖模式，后者总会覆盖前者，如果上传文件夹，则文件夹内必须有一个default.sh的主入口脚本。')));
			portalBox = E('div', {});
			sec1.appendChild(portalBox);
			sec1.appendChild(E('div', { 'style': 'margin-top:10px' }, [
				E('input', { 'type': 'file', 'accept': '.sh', 'id': 'cpd-portal-file', 'style': 'display:none' }),
				E('input', { 'type': 'file', 'webkitdirectory': '', 'id': 'cpd-portal-dir', 'style': 'display:none' })
			]));
			panels.portal.appendChild(sec1);
		}

		/* ---------- 流量控制 ---------- */
		function buildTraffic() {
			/* 公平使用策略 */
			var fsec = CPD.section(_('公平使用策略'), 'Fair Use Policy');
			fsec.appendChild(E('p', { 'class': 'cpd-warnline' }, _('下载配额检查优于上传配额检查。')));
			switchBtn = E('button', {
				'type': 'button', 'role': 'switch', 'aria-checked': 'false',
				'aria-label': _('公平使用策略开关'),
				'style': 'position:relative;width:46px;height:26px;flex:none;padding:0;border:1px solid #c9d2da;' +
					'border-radius:999px;background:#e3e8ec;cursor:pointer;transition:background .15s,border-color .15s',
				'click': function () {
					state.fupEnabled = !state.fupEnabled;
					renderFupSwitch();
					CPD.stageUci('zone_detect', 'main', 'fup_enabled',
						'opt', state.fupEnabled ? '1' : '0').then(null, function (e) {
							CPD.notify(CPD.errText(e, _('暂存配置失败')), 'err');
						});
				}
			}, E('span', {
				'style': 'position:absolute;top:2px;left:2px;width:20px;height:20px;border-radius:50%;' +
					'background:#fff;box-shadow:0 1px 2px rgba(20,30,40,.22);transition:transform .15s;display:block'
			}));
			switchLabel = E('span', { 'style': 'font-size:13px;font-weight:600' }, '');
			fsec.appendChild(E('div', {
				'style': 'display:flex;align-items:center;gap:12px;margin-top:18px;flex-wrap:wrap'
			}, [switchBtn, switchLabel]));
			fupOffHint = E('p', { 'class': 'cpd-note', 'style': 'margin-top:14px;line-height:1.7;max-width:620px' },
				_('开启后才能设置上传、下载的配额处理方式与限速；下方的流量配额也依赖此开关（需保存并应用）。'));
			fsec.appendChild(fupOffHint);
			fupBox = E('div', {
				'style': 'display:grid;grid-template-columns:1fr 1fr;gap:24px;margin-top:18px;max-width:620px'
			});
			fsec.appendChild(fupBox);
			panels.traffic.appendChild(fsec);

			/* 流量配额（受 FUP 锁定） */
			var qsec = CPD.section(_('流量配额（只支持IPV4流量）'), 'Quota');
			quotaHint = E('p', { 'class': 'cpd-warnline' },
				_('请先在上方开启“公平使用策略”，开启后才可设置流量配额。'));
			qsec.appendChild(quotaHint);
			quotaBox = E('div', {});
			QUOTA_FIELDS.forEach(function (f) {
				var inp = numInput(f);
				quotaInputs[f.key] = inp;
				quotaBox.appendChild(E('div', { 'class': 'cpd-ctlrow' }, [
					E('span', { 'class': 'lab' }, f.label),
					inp,
					E('span', { 'class': 'unit' }, f.unit)
				]));
			});
			qsec.appendChild(quotaBox);
			panels.traffic.appendChild(qsec);

			/* 限速触发平均阈值 */
			var rsec = CPD.section(_('限速触发平均阈值（只支持IPV4流量）'), 'Rate Threshold');
			['uploadrate', 'downloadrate'].forEach(function (key) {
				var f = NUM_FIELDS.filter(function (x) { return x.key === key; })[0];
				rsec.appendChild(E('div', { 'class': 'cpd-ctlrow' }, [
					E('span', { 'class': 'lab' }, f.label), numInput(f),
					E('span', { 'class': 'unit' }, f.unit)
				]));
			});
			panels.traffic.appendChild(rsec);

			/* 检查间隔 / 速率检查窗口 */
			['checkinterval', 'ratecheckwindow'].forEach(function (key) {
				var f = NUM_FIELDS.filter(function (x) { return x.key === key; })[0];
				panels.traffic.appendChild(fieldRow(f, true));
			});

			/* 桶比率 */
			var bsec = CPD.section(_('桶比率'), 'Bucket Ratio');
			bsec.appendChild(E('p', { 'class': 'cpd-note', 'style': 'line-height:1.75' }, [
				_('可以定义上传和下载桶比率。'), E('br'),
				_('允许控制每个客户端的上传速率限制阈值超出量。'), E('br'),
				_('与“最大上传桶”和“最大下载桶”配合使用。'), E('br'),
				_('便于计算动态的“桶大小”或“队列长度”（以数据包为单位）。'), E('br'),
				_('用于缓冲上传和下载流量，以实现此配置文件中定义的速率限制。'), E('br'),
				_('如果桶满了，数据包将溢出并被丢弃以维持速率限制。'), E('br'),
				_('为最大限度减少丢弃的数据包数量，可以提高桶比率，同时仍保持配置的速率限制。'), E('br'),
				_('注意：较大的值可能为每个客户端消耗大量内存。'), E('br'),
				_('如果客户端的平均速率在检查窗口间隔内未超过其配置值，则不会消耗内存。'), E('br'),
				_('如果速率设置为 0，桶比率设置没有意义也不会消耗内存。')
			]));
			['upload_bucket_ratio', 'download_bucket_ratio'].forEach(function (key) {
				var f = NUM_FIELDS.filter(function (x) { return x.key === key; })[0];
				bsec.appendChild(E('div', { 'class': 'cpd-ctlrow' }, [
					E('span', { 'class': 'lab' }, f.label), numInput(f)
				]));
			});
			panels.traffic.appendChild(bsec);

			/* 最大桶大小（与桶比率紧邻，同属一组，中间不额外分隔） */
			var mbsec = E('div', { 'class': 'cpd-field' }, [E('h4', {}, _('最大桶大小'))]);
			mbsec.appendChild(E('p', { 'class': 'cpd-note', 'style': 'line-height:1.75' }, [
				_('以牺牲增加延迟为代价来控制上传/下载速率限制的数据包丢失。'), E('br'),
				_('注意：较大的值可能为每个客户端消耗大量内存。'), E('br'),
				_('允许范围 5-10000。')
			]));
			['max_upload_bucket_size', 'max_download_bucket_size'].forEach(function (key) {
				var f = NUM_FIELDS.filter(function (x) { return x.key === key; })[0];
				mbsec.appendChild(E('div', { 'class': 'cpd-ctlrow' }, [
					E('span', { 'class': 'lab' }, f.label), numInput(f)
				]));
			});
			panels.traffic.appendChild(mbsec);

			/* 无限制突发 */
			var ust = CPD.section(_('无限制突发'), 'Unrestricted Bursting');
			ust.appendChild(burstRow(_('上传无限制突发'), 'uploadBurst'));
			ust.appendChild(burstRow(_('下载无限制突发'), 'downloadBurst'));
			panels.traffic.appendChild(ust);
		}

		function burstRow(label, stKey) {
			var sel = E('select', {
				'class': 'cbi-input', 'style': 'min-width:120px;max-width:200px',
				'change': function () { state[stKey] = this.value; }
			}, [
				E('option', { value: 'disable' }, _('禁用')),
				E('option', { value: 'enable' }, _('启用'))
			]);
			state['_' + stKey + 'Sel'] = sel;
			return E('div', { 'class': 'cpd-ctlrow' }, [
				E('span', { 'class': 'lab' }, label), sel
			]);
		}

		/* ---------- 高级设置 ---------- */
		function buildAdvanced() {
			/* 流量卸载 */
			var fsec = CPD.section(_('流量卸载'), 'Flow Offloading');
			var flowBtn = E('button', {
				'type': 'button', 'role': 'switch', 'aria-checked': 'false',
				'aria-label': _('流量卸载开关'),
				'style': 'position:relative;width:46px;height:26px;flex:none;padding:0;border:1px solid #c9d2da;' +
					'border-radius:999px;background:#e3e8ec;cursor:pointer;transition:background .15s,border-color .15s',
				'click': function () {
					state.flowEnabled = !state.flowEnabled;
					renderFlow(flowBtn, flowLabel);
					CPD.stageUci('opennds', '@opennds[0]', 'flow_offloading_enable',
						'opt', state.flowEnabled ? '1' : '0').then(null, function (e) {
							CPD.notify(CPD.errText(e, _('暂存配置失败')), 'err');
						});
				}
			}, E('span', {
				'style': 'position:absolute;top:2px;left:2px;width:20px;height:20px;border-radius:50%;' +
					'background:#fff;box-shadow:0 1px 2px rgba(20,30,40,.22);transition:transform .15s;display:block'
			}));
			var flowLabel = E('span', { 'style': 'font-size:13px;font-weight:600' }, '');
			fsec.appendChild(E('div', {
				'style': 'display:flex;align-items:center;gap:12px;margin-top:18px;flex-wrap:wrap'
			}, [flowBtn, flowLabel]));
			fsec.appendChild(E('p', { 'class': 'cpd-note', 'style': 'margin-top:14px' },
				_('没有特殊需要请保持开启。')));
			panels.advanced.appendChild(fsec);
			state._flowBtn = flowBtn;
			state._flowLabel = flowLabel;

			/* 调试级别 */
			var dsec = CPD.section(_('调试级别'), 'Debug Level');
			dsec.appendChild(E('p', { 'class': 'cpd-note lvl-list', 'style': 'line-height:1.8' }, [
				'0：' + _('初始启动、LOG_ERR、LOG_EMERG 和 LOG_CRIT。'), E('br'),
				'1：' + _('LOG_ERR、LOG_EMERG、LOG_CRIT、LOG_WARNING 和 LOG_NOTICE。'), E('br'),
				'2：debuglevel 1 + LOG_INFO', E('br'),
				'3：debuglevel 2 + LOG_DEBUG'
			]));
			var dl = NUM_FIELDS.filter(function (x) { return x.key === 'debuglevel'; })[0];
			dsec.appendChild(E('div', { 'class': 'cpd-ctlrow' }, [
				E('span', { 'class': 'lab' }, _('等级')), numInput(dl)
			]));
			panels.advanced.appendChild(dsec);

			/* 最大日志数量 */
			var lsec = CPD.section(_('最大日志数量'), 'Max Log Entries');
			lsec.appendChild(E('p', { 'class': 'cpd-note' },
				_('日志储存最大允许数量。默认为/tmp，系统重启后将会清空日志，为了防止重启丢失日志，请在下方开启并配置“日志储存位置/系统重启认证保留”。')));
			var ml = NUM_FIELDS.filter(function (x) { return x.key === 'max_log_entries'; })[0];
			lsec.appendChild(E('div', { 'class': 'cpd-ctlrow' }, [
				E('span', { 'class': 'lab' }, _('数量')), numInput(ml)
			]));
			panels.advanced.appendChild(lsec);

			/* 日志储存位置/系统重启认证保留 */
			var rsec = CPD.section(_('日志储存位置/系统重启认证保留'), 'Retain');
			rsec.appendChild(E('p', { 'class': 'cpd-note', 'style': 'line-height:1.7' },
				_('路由器意外断电、系统重启依然可以保持认证。')));
			rsec.appendChild(E('div', { 'style': 'display:flex;align-items:center;gap:12px;margin-top:10px;flex-wrap:wrap' }, [
				E('span', { 'style': 'font-size:12px;color:#657585;min-width:56px' }, _('状态')),
				retainSelect = E('select', {
					'style': 'min-width:96px;width:auto;height:36px;padding:0 8px;font-family:inherit;font-size:14px;' +
						'border:1px solid #d7dde3;border-radius:6px;background:#fff;color:#222a31',
					'change': function () { state.retainEnabled = retainSelect.value; renderRetain(); }
				}, [
					E('option', { value: 'default' }, _('默认')),
					E('option', { value: 'on' }, _('开启'))
				])
			]));
			retainPathBox = E('div', { 'style': 'display:none;margin-top:12px' }, [
				E('p', { 'class': 'cpd-warnline', 'style': 'line-height:1.7;max-width:760px' },
					_('请将认证信息保存位置选择为外接储存，例如 U 盘或其它外接 USB 设备，否则频繁的认证信息读写会损耗路由器闪存。')),
				E('p', { 'class': 'cpd-warnline', 'style': 'line-height:1.7;max-width:760px' },
					_('/tmp 为内存地址，不要选择 /tmp 为储存地址，选择 /tmp 为无效选择。')),
				E('div', { 'style': 'display:flex;align-items:center;gap:12px;margin-top:10px;flex-wrap:wrap' }, [
					E('span', { 'style': 'font-size:12px;color:#657585;min-width:56px' }, _('保存位置')),
					retainPathInput = E('input', {
						'type': 'text', 'class': 'cpd-input',
						'style': 'min-width:260px;max-width:420px;height:36px;padding:0 8px',
						'placeholder': _('/mnt/sda1'), 'spellcheck': 'false', 'autocomplete': 'off',
						'input': function () { state.retainPath = retainPathInput.value; }
					})
				])
			]);
			rsec.appendChild(retainPathBox);
			panels.advanced.appendChild(rsec);

			/* 恢复门户 */
			var rpsec = CPD.section(_('恢复门户'), 'Restore Portal');
			rpsec.appendChild(E('p', { 'class': 'cpd-note', 'style': 'line-height:1.7' }, [
				_('为已经通过认证的客户端在门户验证系统重启后重新连接网络时提供直接认证。'), E('br'),
				_('如果需要在系统重启后依然有效，请启用上方“日志储存位置/系统重启认证保留”并配置。')
			]));
			restoreUploaded = E('div', {
				'style': 'color:#2e9468;font-size:13px;font-weight:600;text-align:left;margin:12px 0 2px'
			}, '');
			rpsec.appendChild(restoreUploaded);
			rpsec.appendChild(E('div', {
				'style': 'display:flex;gap:10px;flex-wrap:wrap;margin-top:6px'
			}, [
				E('button', { 'class': 'cbi-button', 'click': rpPickFile }, _('上传门户脚本')),
				E('button', { 'class': 'cbi-button', 'click': rpPickDir }, _('上传文件夹')),
				E('button', { 'class': 'cbi-button cbi-button-negative', 'click': askRestoreClean }, _('清理'))
			]));
			rpsec.appendChild(E('p', { 'class': 'cpd-note', 'style': 'margin-top:9px' },
				_('单文件只支持 sh 脚本，上传文件夹则文件夹内必须有一个 theme.sh 的主脚本。')));
			rpsec.appendChild(E('div', { 'style': 'margin-top:10px' }, [
				E('input', { 'type': 'file', 'accept': '.sh', 'id': 'cpd-restore-file', 'style': 'display:none' }),
				E('input', { 'type': 'file', 'webkitdirectory': '', 'id': 'cpd-restore-dir', 'style': 'display:none' })
			]));
			panels.advanced.appendChild(rpsec);

			/* 最大页面限制 */
			var msec = CPD.section(_('最大页面限制'), 'Max Page Size');
			msec.appendChild(E('p', { 'class': 'cpd-note' },
				_('限制输出门户页面大小，超出将会被截断。')));
			msec.appendChild(E('div', { 'class': 'cpd-ctlrow' }, [
				maxPageSizeInput = E('input', {
					'type': 'number', 'min': '1', 'step': '1', 'inputmode': 'numeric',
					'class': 'cpd-num', 'placeholder': '10240',
					'title': _('留空表示使用 openNDS 默认'),
					'input': function () { state.maxPageSize = maxPageSizeInput.value; }
				}),
				E('span', { 'class': 'unit' }, 'B')
			]));
			panels.advanced.appendChild(msec);

			/* 网络接口 */
			var isec = CPD.section(_('网络接口'), 'Network Interface');
			isec.appendChild(E('p', { 'class': 'cpd-warnline' },
				_('更改网络接口，某些自定义规则和客户端将会失效，请先调整好相关配置再更改。')));
			ifaceBox = E('div', { 'style': 'margin-top:10px' });
			isec.appendChild(ifaceBox);
			panels.advanced.appendChild(isec);
		}

		/* ---------- 插件设置 ---------- */
		function buildPlugin() {
			/* 插件相关 */
			var ksec = CPD.section(_('插件相关'), 'Plugin Data');
			ksec.appendChild(E('p', { 'class': 'cpd-note', 'style': 'line-height:1.7' },
				_('卸载插件时是否保留由插件产生的相关文件，例如：上传的门户、日志等，强制门户配置不受影响。')));
			keepBtn = CPD.switchBtn(true, _('卸载插件时保留文件开关'), function (v) {
				state.keepOnUninstall = v;
				renderKeep();
			});
			keepLabel = E('span', { 'style': 'font-size:13px;font-weight:600' }, '');
			ksec.appendChild(E('div', {
				'style': 'display:flex;align-items:center;gap:12px;margin-top:14px;flex-wrap:wrap'
			}, [keepBtn, keepLabel]));
			panels.plugin.appendChild(ksec);
			state._keepBtn = keepBtn;
			state._keepLabel = keepLabel;

			/* 调试日志 */
			var dsec = CPD.section(_('调试日志'), 'Debug Log');
			dsec.appendChild(E('p', { 'class': 'cpd-note', 'style': 'line-height:1.7' },
				_('开启后记录插件运行与启停的详细步骤，供排查问题使用。默认关闭。开启并保存应用后，可在日志页点「调试」查看。')));
			debugBtn = CPD.switchBtn(false, _('调试日志开关'), function (v) {
				state.debugLog = v;
				renderDebug();
				CPD.stageUci('zone_detect', 'main', 'debug_log',
					'opt', v ? '1' : '0').then(null, function (e) {
						CPD.notify(CPD.errText(e, _('暂存配置失败')), 'err');
					});
			});
			debugLabel = E('span', { 'style': 'font-size:13px;font-weight:600' }, '');
			dsec.appendChild(E('div', {
				'style': 'display:flex;align-items:center;gap:12px;margin-top:14px;flex-wrap:wrap'
			}, [debugBtn, debugLabel]));
			panels.plugin.appendChild(dsec);
			state._debugBtn = debugBtn;
			state._debugLabel = debugLabel;
		}

		/* ---------- 开关渲染 ---------- */
		function renderFlow(btn, label) {
			if (!btn) return;
			var on = !!state.flowEnabled;
			btn.setAttribute('aria-checked', on ? 'true' : 'false');
			btn.style.background = on ? '#2e7d4f' : '#e3e8ec';
			btn.style.borderColor = on ? '#2e7d4f' : '#c9d2da';
			var knob = btn.firstChild;
			if (knob && knob.style) knob.style.transform = on ? 'translateX(20px)' : 'none';
			label.textContent = on ? _('已开启') : _('已关闭');
			label.style.color = on ? '#2e7d4f' : '';
		}
		function renderKeep() {
			if (!keepBtn) return;
			var on = !!state.keepOnUninstall;
			keepBtn.setAttribute('aria-checked', on ? 'true' : 'false');
			if (keepLabel) {
				keepLabel.textContent = on ? _('保留') : _('清理');
				keepLabel.style.color = on ? '#2e7d4f' : '';
			}
		}
		function renderDebug() {
			if (!debugBtn) return;
			var on = !!state.debugLog;
			debugBtn.setAttribute('aria-checked', on ? 'true' : 'false');
			if (debugLabel) {
				debugLabel.textContent = on ? _('已开启') : _('已关闭');
				debugLabel.style.color = on ? '#2e7d4f' : '';
			}
		}
		function renderQuota() {
			var unlocked = !!state.fupCommitted;
			QUOTA_FIELDS.forEach(function (f) {
				var inp = quotaInputs[f.key];
				if (!inp) return;
				if (unlocked) inp.removeAttribute('disabled');
				else inp.setAttribute('disabled', '');
			});
			quotaHint.style.display = unlocked ? 'none' : '';
		}

		/* ---------- 默认门户 ---------- */
		function portalInfo(tab) {
			return state.portals[tab] || { sel: '', items: [], builtin: false };
		}
		function portalPath(tab) {
			if (tab === 'global') return '/usr/lib/opennds/cpd/global/';
			return '/usr/lib/opennds/cpd/default/' + tab + '/';
		}
		function renderPortalTabs() {
			portalBox.innerHTML = '';
			var tabs = ['wireless', 'wired', 'blacklist', 'global'];
			var tabRow = E('div', { 'role': 'tablist',
				'style': 'display:flex;flex-wrap:wrap;border-bottom:1px solid #e3e9ee;margin-top:16px' });
			tabs.forEach(function (t) {
				var on = state.tab === t;
				tabRow.appendChild(E('button', {
					'role': 'tab', 'type': 'button',
					'class': 'cpd-tab' + (on ? ' on' : ''),
					'aria-selected': on ? 'true' : 'false',
					'click': function () { state.tab = t; renderPortalTabs(); }
				}, TAB_NAMES[t]));
			});
			var cur = portalInfo(state.tab);
			var curName = cur.sel || (cur.items && cur.items.length ? cur.items[0] : '');
			var uploaded = E('div', {
				'style': 'color:#2e9468;font-size:13px;font-weight:600;text-align:left;margin:12px 0 10px',
				'id': 'cpd-portal-uploaded'
			}, curName ? _('已配置') : '');
			var tools = E('div', {
				'style': 'display:flex;gap:10px;flex-wrap:wrap;margin-top:6px'
			}, [
				E('button', { 'class': 'cbi-button', 'click': pickFile }, _('上传门户')),
				E('button', { 'class': 'cbi-button', 'click': pickFolder }, _('上传门户文件夹')),
				E('button', {
					'class': 'cbi-button cbi-button-negative',
					'disabled': curName ? null : '',
					'click': askClean
				}, _('清理'))
			]);
			portalBox.appendChild(E('div', {}, [
				tabRow, uploaded, E('div', { 'style': 'padding-top:4px' }, [tools])
			]));
		}

		function fileNameOk(n) {
			if (!n || /[/\\|]/.test(n) || /[\x00-\x1f]/.test(n)) return false;
			if (n.charAt(0) === '.') return false;
			if (n !== n.replace(/^\s+|\s+$/g, '')) return false;
			return true;
		}
		function nameBytes(s) {
			return unescape(encodeURIComponent(String(s == null ? '' : s))).length;
		}
		function genId() {
			return 't' + Date.now().toString(36) + Math.floor(Math.random() * 1679616).toString(36) +
				Math.floor(Math.random() * 1679616).toString(36);
		}
		function readText(f) {
			return new Promise(function (resolve, reject) {
				var r = new FileReader();
				r.onload = function () { resolve(String(r.result)); };
				r.onerror = function () { reject({ error: _('读取文件失败') }); };
				r.readAsText(f);
			});
		}
		function pickFile() {
			var input = document.getElementById('cpd-portal-file');
			input.value = '';
			input.onchange = function () {
				var f = input.files && input.files[0];
				if (!f) return;
				var name = f.name || '';
				if (!/\.sh$/i.test(name)) {
					CPD.toast(_('只接受 .sh 门户脚本，或包含 default.sh 的文件夹'), 'warn');
					return;
				}
				if (nameBytes(name) > 31) {
					CPD.toast(name + '：' + _('文件名过长（最多 31 个字符）'), 'warn');
					return;
				}
				if (!fileNameOk(name)) {
					CPD.toast(name + '：' + _('文件名含非法字符，无法上传'), 'warn');
					return;
				}
				readText(f).then(function (text) {
					CPD.confirm(null, _('确定上传 %s？').format(name), _('上传'), false, function () {
						uploadDefault(name, text);
					});
				}, function (e) {
					CPD.toast(CPD.errText(e, _('上传失败')), 'err');
				});
			};
			input.click();
		}
		function pickFolder() {
			var input = document.getElementById('cpd-portal-dir');
			input.value = '';
			input.onchange = function () {
				var files = Array.prototype.slice.call(input.files || []);
				if (!files.length) return;
				var tab = state.tab;
				var rels = [], folderName = '', hasEntry = false, bad = null;
				files.forEach(function (f) {
					var rp = f.webkitRelativePath || f.name || '';
					var segs = rp.split('/');
					if (!folderName) folderName = segs[0] || '';
					var sub = segs.slice(1).join('/');
					if (!sub) return;
					rels.push({ f: f, sub: sub });
					var base = segs[segs.length - 1];
					if (base === 'default.sh') hasEntry = true;
					if (/[\x00-\x1f]/.test(sub) || sub.split('/').indexOf('..') >= 0) bad = sub;
				});
				if (!folderName || bad !== null) {
					CPD.toast((bad || folderName) + '：' + _('文件名含非法字符，无法上传'), 'warn');
					return;
				}
				if (!hasEntry) {
					CPD.toast(_('只接受 .sh 门户脚本，或包含 default.sh 的文件夹'), 'warn');
					return;
				}
				if (nameBytes(folderName) > 31) {
					CPD.toast(folderName + '：' + _('文件名过长（最多 31 个字符）'), 'warn');
					return;
				}
				if (!fileNameOk(folderName)) {
					CPD.toast(folderName + '：' + _('文件名含非法字符，无法上传'), 'warn');
					return;
				}
				var id = genId();
				var dirs = [];
				rels.forEach(function (r) {
					var segs = r.sub.split('/');
					segs.pop();
					for (var i = 1; i <= segs.length; i++) {
						var d = segs.slice(0, i).join('/');
						if (dirs.indexOf(d) < 0) dirs.push(d);
					}
				});
				dirs.sort(function (a, b) { return a.split('/').length - b.split('/').length; });
				var chain = CPD.api('settings', 'upload_begin', [id]).then(function (j) {
					if (!j.ok) throw { error: j.error || 'upload_begin 失败' };
					return CPD.api('settings', 'upload_mkdir', [tab, id, folderName]);
				}).then(function (j) {
					if (!j || !j.ok) throw { error: (j && j.error) || _('创建上传目录失败') };
				});
				dirs.forEach(function (d) {
					chain = chain.then(function () {
						return CPD.api('settings', 'upload_mkdir', [tab, id, folderName, d])
							.then(function (j) {
								if (!j || !j.ok) throw { error: (j && j.error) || _('创建上传目录失败') };
							});
					});
				});
				rels.forEach(function (r) {
					chain = chain.then(function () {
						return readText(r.f).then(function (text) {
							return fs.write('/tmp/zone_up/' + id + '/' + folderName + '/' + r.sub, text);
						});
					});
				});
				CPD.confirm(null, _('确定上传 %s？').format(folderName), _('上传'), false, function () {
					chain.then(function () {
						return CPD.api('settings', 'upload_default', [tab, id, 'dir', folderName]);
					}).then(function (j) {
						if (!j.ok) throw { error: j.error || '上传失败' };
						CPD.doneModal();
						uploadActivated(tab, folderName);
					}).catch(function (e) {
						CPD.notify(CPD.errText(e, _('上传失败')), 'err');
					});
				});
			};
			input.click();
		}
		function uploadDefault(name, content) {
			var id = genId();
			var tab = state.tab;
			CPD.api('settings', 'upload_begin', [id]).then(function (j) {
				if (!j.ok) throw { error: j.error || 'upload_begin 失败' };
				return fs.write('/tmp/zone_up/' + id + '/' + name, content);
			}).then(function () {
				return CPD.api('settings', 'upload_default', [tab, id, 'file', name]);
			}).then(function (j) {
				if (!j.ok) throw { error: j.error || '上传失败' };
				CPD.doneModal();
				uploadActivated(tab, name);
			}).catch(function (e) {
				CPD.toast(CPD.errText(e, _('上传失败')), 'err');
			});
		}
		function uploadActivated(tab, name) {
			CPD.api('settings', 'portal_save', [tab, name]).then(function () {
				refresh();
			}).catch(function () {
				refresh();
			});
		}
		function askClean() {
			var tab = state.tab;
			var info = portalInfo(tab);
			var name = info.sel || (info.items && info.items.length ? info.items[0] : '');
			if (!name) return;
			CPD.confirm(null, _('确认清理？'), _('清理'), true, function () {
				CPD.api('settings', 'clean_default', [tab, name]).then(function (j) {
					if (!j || !j.ok) {
						CPD.notify((j && j.error) || _('清理失败'), 'err');
						return;
					}
					CPD.notify(j.removed === 1
						? _('已清理 %s，当前类型已切回默认门户').format(name)
						: _('%s 已不存在，列表已刷新').format(name), 'ok');
					refresh();
				}).catch(function (e) {
					CPD.notify(CPD.errText(e, _('清理失败')), 'err');
				});
			});
		}

		/* ---------- 恢复门户 ---------- */
		function renderRestore() {
			if (!restoreUploaded) return;
			restoreUploaded.textContent = state.restorePortal.configured ? _('已配置') : '';
		}
		function renderRetain() {
			if (!retainSelect) return;
			retainSelect.value = state.retainEnabled;
			var on = state.retainEnabled === 'on';
			retainPathBox.style.display = on ? '' : 'none';
			if (retainPathInput.value !== state.retainPath) retainPathInput.value = state.retainPath;
		}
		function rpExtOk(name) { return /\.sh$/i.test(name || ''); }
		function rpPickFile() {
			var input = document.getElementById('cpd-restore-file');
			input.value = '';
			input.onchange = function () {
				var f = input.files && input.files[0];
				if (!f) return;
				var name = f.name || '';
				if (!rpExtOk(name)) {
					CPD.toast(_('只接受 .sh 门户脚本文件'), 'warn');
					return;
				}
				if (nameBytes(name) > 31) {
					CPD.toast(name + '：' + _('文件名过长（最多 31 个字符）'), 'warn');
					return;
				}
				if (!fileNameOk(name)) {
					CPD.toast(name + '：' + _('文件名含非法字符，无法上传'), 'warn');
					return;
				}
				readText(f).then(function (text) {
					CPD.confirm(null, _('确定上传 %s？').format(name), _('上传'), false, function () {
						rpUpload(name, text);
					});
				}, function (e) {
					CPD.toast(CPD.errText(e, _('上传失败')), 'err');
				});
			};
			input.click();
		}
		function rpUpload(name, content) {
			var id = genId();
			CPD.api('restoreportal', 'upload_begin', [id]).then(function (j) {
				if (!j.ok) throw { error: j.error || 'upload_begin 失败' };
				return fs.write('/tmp/zone_up/' + id + '/' + name, content);
			}).then(function () {
				return CPD.api('restoreportal', 'upload_store', [id, 'file', name]);
			}).then(function (j) {
				if (!j.ok) throw { error: j.error || '上传失败' };
				CPD.doneModal();
				refresh();
			}).catch(function (e) {
				CPD.notify(CPD.errText(e, _('上传失败')), 'err');
			});
		}
		function rpPickDir() {
			var input = document.getElementById('cpd-restore-dir');
			input.value = '';
			input.onchange = function () {
				var files = Array.prototype.slice.call(input.files || []);
				if (!files.length) return;
				var rels = [], folderName = '', hasEntry = false, bad = null;
				files.forEach(function (f) {
					var rp = f.webkitRelativePath || f.name || '';
					var segs = rp.split('/');
					if (!folderName) folderName = segs[0] || '';
					var sub = segs.slice(1).join('/');
					if (!sub) return;
					rels.push({ f: f, sub: sub });
					var base = segs[segs.length - 1];
					if (base === 'theme.sh') hasEntry = true;
					if (/[\x00-\x1f]/.test(sub) || sub.split('/').indexOf('..') >= 0) bad = sub;
				});
				if (!folderName || bad !== null) {
					CPD.toast((bad || folderName) + '：' + _('文件名含非法字符，无法上传'), 'warn');
					return;
				}
				if (!hasEntry) {
					CPD.toast(_('文件夹内必须有一个 theme.sh 的主脚本'), 'warn');
					return;
				}
				if (nameBytes(folderName) > 31) {
					CPD.toast(folderName + '：' + _('文件名过长（最多 31 个字符）'), 'warn');
					return;
				}
				if (!fileNameOk(folderName)) {
					CPD.toast(folderName + '：' + _('文件名含非法字符，无法上传'), 'warn');
					return;
				}
				CPD.confirm(null, _('确定上传 %s？').format(folderName), _('上传'), false, function () {
					rpUploadDir(rels, folderName);
				});
			};
			input.click();
		}
		function rpUploadDir(rels, folderName) {
			var id = genId();
			var dirs = [];
			rels.forEach(function (r) {
				var segs = r.sub.split('/');
				segs.pop();
				for (var i = 1; i <= segs.length; i++) {
					var d = segs.slice(0, i).join('/');
					if (dirs.indexOf(d) < 0) dirs.push(d);
				}
			});
			dirs.sort(function (a, b) { return a.split('/').length - b.split('/').length; });
			var chain = CPD.api('restoreportal', 'upload_begin', [id]).then(function (j) {
				if (!j.ok) throw { error: j.error || 'upload_begin 失败' };
				return CPD.api('restoreportal', 'upload_mkdir', [id, folderName]);
			}).then(function (j) {
				if (!j || !j.ok) throw { error: (j && j.error) || _('创建上传目录失败') };
			});
			dirs.forEach(function (d) {
				chain = chain.then(function () {
					return CPD.api('restoreportal', 'upload_mkdir', [id, folderName, d])
						.then(function (j) {
							if (!j || !j.ok) throw { error: (j && j.error) || _('创建上传目录失败') };
						});
				});
			});
			rels.forEach(function (r) {
				chain = chain.then(function () {
					return readText(r.f).then(function (text) {
						return fs.write('/tmp/zone_up/' + id + '/' + folderName + '/' + r.sub, text);
					});
				});
			});
			chain.then(function () {
				return CPD.api('restoreportal', 'upload_store', [id, 'dir', folderName]);
			}).then(function (j) {
				if (!j.ok) throw { error: j.error || '上传失败' };
				CPD.doneModal();
				refresh();
			}).catch(function (e) {
				CPD.notify(CPD.errText(e, _('上传失败')), 'err');
			});
		}
		function askRestoreClean() {
			CPD.confirm(null, _('确认清理？'), _('清理'), true, function () {
				CPD.api('restoreportal', 'clean').then(function (j) {
					if (!j || !j.ok) {
						CPD.notify((j && j.error) || _('清理失败'), 'err');
						return;
					}
					CPD.notify(_('已清理恢复门户'), 'ok');
					refresh();
				}).catch(function (e) {
					CPD.notify(CPD.errText(e, _('清理失败')), 'err');
				});
			});
		}

		/* ---------- 公平使用策略列 ---------- */
		function quotaColumn(label, isUp) {
			var which = isUp ? 'up' : 'down';
			var action = isUp ? state.upAction : state.downAction;
			var rate = isUp ? state.upRate : state.downRate;
			var sel = E('select', { 'class': 'cpd-input',
				'style': 'max-width:260px;min-width:170px;height:36px;padding:0 8px;line-height:34px;margin-top:10px' }, [
				E('option', { value: 'limit' }, _('限速')),
				E('option', { value: 'reject' }, _('取消认证'))
			]);
			sel.value = action;
			var rateInput = E('input', {
				'class': 'cpd-input', 'type': 'number', 'min': '1', 'step': '1',
				'style': 'max-width:130px',
				'placeholder': isUp ? _('例如 2048') : _('例如 4096')
			});
			rateInput.value = rate;
			var rateLine = E('div', { 'style': 'margin-top:20px;display:flex;align-items:center;gap:8px' }, [
				E('span', { 'class': 'cpd-note' }, _('速率')), rateInput,
				E('span', { 'class': 'cpd-note' }, 'Kb/s')
			]);
			var errNode = E('p', {
				'class': 'cpd-err', 'style': 'margin:4px 0 0;color:#c0392b;font-size:12px'
			}, _('无效输入'));
			errNode.style.display = 'none';
			fupErrNodes[which] = errNode;
			var ipv4Note = E('p', { 'class': 'cpd-note', 'style': 'margin:6px 0 0' }, _('（只支持IPV4流量）'));
			function sync() {
				errNode.style.display = 'none';
				rateLine.style.display = (sel.value === 'reject') ? 'none' : 'flex';
				ipv4Note.style.display = (sel.value === 'limit') ? '' : 'none';
				if (isUp) { state.upAction = sel.value; state.upRate = rateInput.value; }
				else { state.downAction = sel.value; state.downRate = rateInput.value; }
			}
			sel.addEventListener('change', sync);
			rateInput.addEventListener('input', sync);
			rateLine.style.display = (action === 'reject') ? 'none' : 'flex';
			ipv4Note.style.display = (action === 'limit') ? '' : 'none';
			return E('div', {}, [
				E('label', { 'class': 'cpd-note',
					'style': 'display:block;margin-bottom:10px;font-weight:600;color:var(--text,#222a31)' }, label),
				sel, ipv4Note, rateLine, errNode
			]);
		}
		function renderFup() {
			fupBox.innerHTML = '';
			fupBox.appendChild(quotaColumn(_('上传'), true));
			fupBox.appendChild(quotaColumn(_('下载'), false));
		}
		function renderFupSwitch() {
			if (!switchBtn) return;
			var on = !!state.fupEnabled;
			switchBtn.setAttribute('aria-checked', on ? 'true' : 'false');
			switchBtn.style.background = on ? '#2e7d4f' : '#e3e8ec';
			switchBtn.style.borderColor = on ? '#2e7d4f' : '#c9d2da';
			var knob = switchBtn.firstChild;
			if (knob && knob.style) knob.style.transform = on ? 'translateX(20px)' : 'none';
			switchLabel.textContent = on ? _('已开启') : _('已关闭');
			switchLabel.style.color = on ? '#2e7d4f' : '';
			fupBox.style.display = on ? 'grid' : 'none';
			fupOffHint.style.display = on ? 'none' : '';
			if (on) renderFup();
		}

		/* ---------- 网络接口 ---------- */
		function renderIfaces() {
			ifaceBox.innerHTML = '';
			if (!state.ifaces.length) {
				ifaceBox.appendChild(E('p', { 'class': 'cpd-note' }, _('未找到带 IPv4 地址的网络接口。')));
				return;
			}
			if (state.iface !== state.device &&
				!state.ifaces.some(function (i) { return i.name === state.device; })) {
				ifaceBox.appendChild(E('p', { 'class': 'cpd-note' },
					_('当前配置的接口「%s」不在本机接口列表里，点击下方任一接口即可切换').format(state.iface)));
			}
			var grid = E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:12px;margin-top:16px' });
			state.ifaces.forEach(function (it) {
				var active = (it.name === state.device);
				var card = E('button', {
					'type': 'button', 'data-iface': it.name,
					'style': 'text-align:left;padding:10px 12px;min-width:150px;border:1px solid ' +
						(active ? '#2274a5' : '#d7dde3') + ';border-radius:8px;background:' +
						(active ? '#e7f1f8' : '#fff') + ';cursor:pointer;font-family:inherit',
					'aria-pressed': active ? 'true' : 'false',
					'click': function (ev) {
						if (ev && ev.preventDefault) ev.preventDefault();
						clickIface(it.name);
					}
				}, [
					E('div', { 'style': 'font-family:ui-monospace,Consolas,monospace;font-size:14px' }, [
						it.name, active ? E('span', { 'class': 'cpd-badge' }, '● ' + _('正在使用中')) : E([])
					]),
					E('div', { 'class': 'cpd-note', 'style': 'margin-top:4px' }, 'IP：' + it.ip)
				]);
				grid.appendChild(card);
			});
			ifaceBox.appendChild(grid);
		}
		function clickIface(name) {
			if (name === state.device) return;
			CPD.confirm(null, _('确认切换网络接口？'), _('切换'), true, function () {
				state.device = name;
				state.iface = name;
				renderIfaces();
				CPD.stageUci('opennds', '@opennds[0]', 'gatewayinterface', 'opt', name)
					.then(null, function (e) {
						CPD.notify(CPD.errText(e, _('暂存配置失败')), 'err');
					});
			});
		}

		/* ---------- 校验 / 暂存 / 应用 ---------- */
		function checkClient() {
			for (var i = 0; i < NUM_FIELDS.length; i++) {
				var f = NUM_FIELDS[i];
				if (f.quota && !state.fupCommitted) continue;
				var v = String(state.client[f.key] == null ? '' : state.client[f.key]).trim();
				if (v === '') continue;
				if (!/^\d+$/.test(v)) return _('%1必须是%2的整数（%3）')
					.format(f.label, f.min > 0 ? _('大于 0') : _('非负'), f.unit || _('数值'));
				var n = parseInt(v, 10);
				if (n < f.min) return _('%1必须%2（%3）')
					.format(f.label, f.min > 0 ? _('大于 0') : _('非负'), f.unit || _('数值'));
				if (f.max != null && n > f.max) return _('%1不能超过%2').format(f.label, f.max);
			}
			return null;
		}
		function checkFup() {
			var pairs = [
				[state.upAction, state.upRate, 'up'],
				[state.downAction, state.downRate, 'down']
			];
			for (var i = 0; i < pairs.length; i++) {
				var act = pairs[i][0], rate = String(pairs[i][1] || '').trim();
				var which = pairs[i][2];
				if (act !== 'limit') continue;
				if (!rate) return { field: which, msg: _('请填写速率') };
				if (!/^\d+$/.test(rate)) return { field: which, msg: _('速率必须是大于 0 的整数') };
				var n = parseInt(rate, 10);
				if (n < 1) return { field: which, msg: _('速率必须是大于 0 的整数') };
				if (n > 10000000) return { field: which, msg: _('速率过大，请检查单位是否为 Kb/s') };
			}
			return null;
		}

		function stageAll() {
			Object.keys(fupErrNodes).forEach(function (k) {
				if (fupErrNodes[k]) fupErrNodes[k].style.display = 'none';
			});
			var ce = checkClient();
			if (ce) return Promise.reject({ error: ce });
			if (state.fupEnabled) {
				var fe = checkFup();
				if (fe) {
					if (fupErrNodes[fe.field]) fupErrNodes[fe.field].style.display = '';
					/* 校验失败时切到流量控制，让就地错误可见 */
					state.mode = 'traffic'; renderMode();
					return Promise.reject({ fupField: fe.field, error: fe.msg });
				}
			}
			var uv = state.fupEnabled && state.upAction === 'limit' ? String(state.upRate).trim() : '';
			var dv = state.fupEnabled && state.downAction === 'limit' ? String(state.downRate).trim() : '';
			var jobs = [
				CPD.stageUci('opennds', '@opennds[0]', 'gatewayinterface', 'opt', state.device),
				CPD.stageUci('opennds', '@opennds[0]', 'flow_offloading_enable',
					'opt', state.flowEnabled ? '1' : '0'),
				CPD.stageUci('zone_detect', 'main', 'fup_enabled', 'opt', state.fupEnabled ? '1' : '0')
			];
			NUM_FIELDS.forEach(function (f) {
				var v = (f.quota && !state.fupCommitted)
					? '' : String(state.client[f.key] == null ? '' : state.client[f.key]).trim();
				jobs.push(CPD.stageUci('opennds', '@opennds[0]', f.key, 'opt', v));
			});
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'fup_upload_throttle_rate', 'opt', uv));
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'fup_download_throttle_rate', 'opt', dv));
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'log_mountpoint', 'opt',
				state.retainEnabled === 'on' ? String(state.retainPath).trim() : ''));
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'max_page_size', 'opt',
				String(state.maxPageSize == null ? '' : state.maxPageSize).trim()));
			jobs.push(CPD.stageUci('zone_detect', 'main', 'keep_on_uninstall', 'opt',
				state.keepOnUninstall ? '1' : '0'));
			/* 无限制突发：0/1 写官方键 */
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'upload_unrestricted_bursting', 'opt',
				state.uploadBurst === 'enable' ? '1' : '0'));
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'download_unrestricted_bursting', 'opt',
				state.downloadBurst === 'enable' ? '1' : '0'));
			return Promise.all(jobs).then(function () {
				state.snapshot = snapshot();
			});
		}

		function snapshot() {
			var c = {};
			NUM_FIELDS.forEach(function (f) { c[f.key] = state.client[f.key]; });
			return {
				client: c, device: state.device, flowEnabled: state.flowEnabled,
				upAction: state.upAction, upRate: state.upRate,
				downAction: state.downAction, downRate: state.downRate,
				fupEnabled: state.fupEnabled, sessionApply: state.sessionApply,
				uploadBurst: state.uploadBurst, downloadBurst: state.downloadBurst,
				retainEnabled: state.retainEnabled, retainPath: state.retainPath,
				maxPageSize: state.maxPageSize, keepOnUninstall: state.keepOnUninstall,
				debugLog: state.debugLog
			};
		}

		function handleSave() {
			return stageAll().then(function () {
				/* 不弹横幅：右上角「未保存的配置」就是反馈 */
			}, function (e) {
				if (e && e.fupField) return;
				CPD.notify(CPD.errText(e, _('保存失败')), 'err');
			});
		}

		/* 会话时长应用方式：字段旁下拉的值，保存并应用时直接写一次性待办。
		 * change 写空串=删掉可能残留的旧待办；apply/global 写 mode + 令牌。 */
		function stageSessionMode() {
			var mode = state.sessionApply;
			var on = (mode === 'apply' || mode === 'global');
			return Promise.all([
				CPD.stageUci('zone_detect', 'main', 'session_apply_mode', 'opt', on ? mode : ''),
				CPD.stageUci('zone_detect', 'main', 'session_apply_token', 'opt',
					on ? 'session-' + Date.now().toString(36) : '')
			]);
		}

		function handleApply() {
			return stageAll().then(function () {
				return stageSessionMode();
			}).then(function () {
				return CPD.applyStaged();
			}).catch(function (e) {
				if (e && e.fupField) return;
				CPD.notify(CPD.errText(e, _('应用失败')), 'err');
			});
		}

		/* ---------- 读状态 ---------- */
		function refresh() {
			return CPD.api('settings', 'status').then(function (j) {
				if (!j.ok) { CPD.toast(j.error || _('读取状态失败'), 'err'); return; }
				state.portals = j.portals;
				var f = j.fup || {};
				state.upAction = f.upAction || 'reject';
				state.upRate = (f.upAction === 'limit') ? String(f.upRate || '') : '';
				state.downAction = f.downAction || 'reject';
				state.downRate = (f.downAction === 'limit') ? String(f.downRate || '') : '';
				state.iface = j.iface || 'br-lan';
				state.device = j.device || state.iface;
				state.ifaces = j.ifaces || [];
				state.fupEnabled = (j.fupEnabled === 1 || j.fupEnabled === true);
				state.fupCommitted = (j.fupCommitted === 1 || j.fupCommitted === true);
				state.flowEnabled = (j.flowEnabled === 1 || j.flowEnabled === true);
				var rp = j.restorePortal || {};
				state.restorePortal = {
					configured: (rp.configured === 1 || rp.configured === true),
					name: rp.name || '', kind: rp.kind || '', path: rp.path || ''
				};
				var rt = j.retain || {};
				state.retainEnabled = (rt.enabled === 'on') ? 'on' : 'default';
				state.retainPath = rt.path || '';
				state.maxPageSize = (j.maxPageSize != null) ? String(j.maxPageSize) : '';
				state.keepOnUninstall = (j.keepOnUninstall !== 0 && j.keepOnUninstall !== false
					&& j.keepOnUninstall !== '0');
				state.debugLog = (j.debugLog === 1 || j.debugLog === true || j.debugLog === '1');
				var c = j.client || {};
				NUM_FIELDS.forEach(function (fd) {
					state.client[fd.key] = (c[fd.key] !== undefined && c[fd.key] !== '')
						? String(c[fd.key]) : '';
				});
				/* 无限制突发：从 client 里的官方键回填（缺省=禁用） */
				state.uploadBurst = (c.upload_unrestricted_bursting === '1') ? 'enable' : 'disable';
				state.downloadBurst = (c.download_unrestricted_bursting === '1') ? 'enable' : 'disable';
				state.sessionApply = 'change';
				state.snapshot = snapshot();
				if (!Object.keys(panels).length) buildSkeleton();
				NUM_FIELDS.forEach(function (fd) {
					var input = document.getElementById('cpd-f-' + fd.id);
					if (input) input.value = state.client[fd.key];
				});
				renderQuota();
				renderFlow(state._flowBtn, state._flowLabel);
				renderPortalTabs();
				renderRestore();
				renderRetain();
				if (maxPageSizeInput) maxPageSizeInput.value = state.maxPageSize;
				if (sessionApplySel) sessionApplySel.value = state.sessionApply;
				if (sessionApplyHint) sessionApplyHint.textContent = SESSION_HINT[state.sessionApply];
				if (state._uploadBurstSel) state._uploadBurstSel.value = state.uploadBurst;
				if (state._downloadBurstSel) state._downloadBurstSel.value = state.downloadBurst;
				renderKeep();
				renderDebug();
				renderFupSwitch();
				renderIfaces();
				renderMode();
			}).catch(function (e) {
				CPD.toast((e && e.error) || _('读取状态失败'), 'err');
			});
		}

		buildSkeleton();
		refresh();

		this.handleSave = function () { return handleSave(); };
		this.handleSaveApply = function () { return handleApply(); };
		this.handleReset = function () {
			return CPD.revertStaged().then(function () { refresh(); }, function (e) {
				CPD.toast(CPD.errText(e, _('复位失败')), 'err');
			});
		};

		return body;
	}
});
