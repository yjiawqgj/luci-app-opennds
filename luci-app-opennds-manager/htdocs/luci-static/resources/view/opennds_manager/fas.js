/*
 * FAS 配置 · openNDS CPD（LuCI view）
 *
 * 字段顺序、文案、交互照《助手演示/fas_config_demo.html》。
 *
 * 开关方案（2026-12-08 定稿）：
 *   开关状态与端口真值存 opennds_manager.fas；opennds 官方 fas* 键始终写
 *   合法 option，从不用 # 注释（UCI commit 会整份重写、丢注释）。
 *   FAS 关 = opennds.fasport 写 0；开 = 写真值。真值另存 fasport_real。
 *   所有写操作都走 CPD.stageUci（LuCI 原生暂存），底部「保存并应用」走
 *   CPD.applyStaged（原生 commit + post_apply 重启 openNDS）。
 */
'use strict';
'require view';
'require ui';
'require dom';

var CPD = null;

return view.extend({
	load: function () {
		return L.require('opennds_manager.common').then(function (m) { CPD = m; });
	},

	render: function () {
		var LEVELS = {
			1: { proto: 'HTTP',  protect: 'HID',          authmon: false },
			2: { proto: 'HTTP',  protect: 'AES-256-CBC',  authmon: false },
			3: { proto: 'HTTPS', protect: 'AES-256-CBC',  authmon: true  },
			4: { proto: 'HTTPS', protect: 'HID',          authmon: true  }
		};
		var DEFAULTS = {
			enabled: false,
			level: 2,
			domain: '',
			ip: '',
			port: '',
			path: '',
			faskey: '',
			nat: ''
		};
		var state = {
			enabled: false,
			level: 2,
			domain: '',
			ip: '',
			port: '',
			path: '',
			faskey: '',
			nat: '',
			snapshot: null
		};
		var body = E('div', { 'class': 'cpd-page' });
		var fasBody, levelSel, levelDesc, natRow, natInput, tgl;
		var fields = {};

		function cur() { return LEVELS[state.level] || LEVELS[2]; }

		/* ---------- 字段构造 ---------- */
		function textField(key, label, placeholder, wide) {
			var inp = E('input', {
				'type': 'text', 'class': 'cpd-input',
				'placeholder': placeholder || '',
				'maxlength': '256'
			});
			if (!wide) inp.style.maxWidth = '420px';
			inp.value = state[key] || '';
			inp.addEventListener('input', function () { state[key] = inp.value; });
			fields[key] = inp;
			return E('div', { 'class': 'cpd-field' }, [
				E('label', {}, _(label)), inp
			]);
		}

		function renderAll() {
			body.innerHTML = '';
			body.appendChild(CPD.pageHead(
				_('FAS 配置'), 'openNDS · FAS'));

			/* 启用 FAS */
			tgl = CPD.switchBtn(!!state.enabled, _('启用 FAS'), function (on) {
				state.enabled = on;
				stageSwitch(on);
				updateEnabled();
			});
			body.appendChild(E('div', { 'class': 'cpd-field' }, [
				E('div', { 'class': 'cpd-switch-row' }, [
					E('label', { 'style': 'font-size:13px;font-weight:600' }, _('启用 FAS')), tgl
				])
			]));

			fasBody = E('div', {});
			fasBody.appendChild(textField('domain', '域名', 'fas.example.com'));
			fasBody.appendChild(textField('ip', 'IP', '10.10.10.1'));
			fasBody.appendChild(textField('port', 'FAS 端口', '2050', false));
			fasBody.appendChild(textField('path', 'FAS 路径', '/opennds_auth/'));
			fasBody.appendChild(textField('faskey', 'FAS 共享密钥（faskey）', '', true));

			/* faskey 复制按钮 */
			var copyBtn = E('button', { 'type': 'button', 'class': 'cbi-button' }, _('复制'));
			copyBtn.addEventListener('click', function () {
				var v = fields.faskey.value || '';
				if (!v) return;
				try {
					if (navigator.clipboard && navigator.clipboard.writeText) {
						navigator.clipboard.writeText(v).then(function () {
							CPD.notifyTimed(_('已复制共享密钥'), 'ok', 2000);
						}, function () { fallbackCopy(fields.faskey); });
					} else {
						fallbackCopy(fields.faskey);
					}
				} catch (e) { fallbackCopy(fields.faskey); }
			});
			fasBody.lastChild.appendChild(E('div', { 'style': 'margin-top:6px' }, [copyBtn]));

			/* 安全等级 + 等级说明 */
			levelSel = E('select', { 'class': 'cbi-input', 'style': 'min-width:170px;max-width:260px' });
			[1, 2, 3, 4].forEach(function (n) {
				levelSel.appendChild(E('option', { 'value': String(n) }, _('等级 %s').format(String(n))));
			});
			levelSel.value = String(state.level);
			levelSel.addEventListener('change', function () {
				state.level = Number(levelSel.value);
				applyLevel();
			});
			levelDesc = E('div', { 'class': 'cpd-note', 'style': 'margin-top:6px' }, '');
			natInput = E('input', {
				'type': 'text', 'class': 'cpd-input',
				'placeholder': '30', 'maxlength': '8'
			});
			natInput.style.maxWidth = '160px';
			natInput.value = state.nat || '';
			natInput.addEventListener('input', function () { state.nat = natInput.value; });
			natRow = E('div', { 'class': 'cpd-field' }, [
				E('label', {}, _('NAT 轮询间隔（秒）')), natInput
			]);
			fasBody.appendChild(E('div', { 'class': 'cpd-field' }, [
				E('label', {}, _('FAS 安全等级')), levelSel, levelDesc
			]));
			fasBody.appendChild(natRow);

			body.appendChild(fasBody);
			applyLevel();
			updateEnabled();
		}

		function fallbackCopy(inp) {
			try {
				inp.select();
				document.execCommand('copy');
				CPD.notifyTimed(_('已复制共享密钥'), 'ok', 2000);
			} catch (e) {
				CPD.notify(_('复制失败，请手动选择文本'), 'err');
			}
		}

		function applyLevel() {
			var lv = cur();
			levelDesc.textContent = _('%s + %s').format(lv.proto, lv.protect);
			natRow.style.display = lv.authmon ? '' : 'none';
		}

		function updateEnabled() {
			fasBody.style.opacity = state.enabled ? '' : '0.5';
			fasBody.style.pointerEvents = state.enabled ? '' : 'none';
		}

		/* ---------- 暂存 ---------- */
		function stageSwitch(on) {
			CPD.stageUci('opennds_manager', 'fas', 'enabled', 'opt', on ? '1' : '0')
				.then(null, function (e) { CPD.notify(CPD.errText(e, _('暂存配置失败')), 'err'); });
		}

		function stageAll() {
			var on = !!state.enabled;
			var port = (state.port || '').trim();
			var jobs = [];
			/* opennds_manager：开关状态 + 端口真值 */
			jobs.push(CPD.stageUci('opennds_manager', 'fas', 'enabled', 'opt', on ? '1' : '0'));
			jobs.push(CPD.stageUci('opennds_manager', 'fas', 'fasport_real', 'opt', port));
			/* opennds 官方 fas* 键：始终写合法 option，不用 # 注释 */
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'fasremotefqdn', 'opt', (state.domain || '').trim()));
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'fasremoteip', 'opt', (state.ip || '').trim()));
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'faspath', 'opt', (state.path || '').trim()));
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'faskey', 'opt', (state.faskey || '').trim()));
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'fas_secure_enabled', 'opt', String(state.level)));
			/* fasport：关 = 0；开 = 真值 */
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'fasport', 'opt', on ? port : '0'));
			/* NAT 间隔：仅等级 3/4 写，其它等级清空 */
			jobs.push(CPD.stageUci('opennds', '@opennds[0]', 'nat_traversal_poll_interval', 'opt',
				cur().authmon ? (state.nat || '').trim() : ''));
			return Promise.all(jobs);
		}

		function handleSave() {
			return stageAll().then(function () {
				state.snapshot = snapshot();
			}, function (e) {
				CPD.notify(CPD.errText(e, _('保存失败')), 'err');
			});
		}

		function handleApply() {
			return stageAll().then(function () {
				return CPD.applyStaged();
			}).catch(function (e) {
				CPD.notify(CPD.errText(e, _('应用失败')), 'err');
			});
		}

		function snapshot() {
			return {
				enabled: state.enabled, level: state.level,
				domain: state.domain, ip: state.ip, port: state.port,
				path: state.path, faskey: state.faskey, nat: state.nat
			};
		}

		function refresh() {
			return CPD.api('fas', 'status').then(function (j) {
				if (!j || !j.ok) throw { error: (j && j.error) || _('读取状态失败') };
				state.enabled = Number(j.enabled) === 1;
				state.level = Number(j.level) || 2;
				if (!LEVELS[state.level]) state.level = 2;
				state.domain = j.domain || '';
				state.ip = j.ip || '';
				state.port = j.port || '';
				state.path = j.path || '';
				state.faskey = j.faskey || '';
				state.nat = j.nat || '';
				state.snapshot = snapshot();
				renderAll();
			}, function (e) {
				CPD.notify(CPD.errText(e, _('读取状态失败')), 'err');
			});
		}

		refresh();

		this.handleSave = function () { return handleSave(); };
		this.handleSaveApply = function () { return handleApply(); };
		this.handleReset = function () {
			return CPD.revertStaged().then(function () { refresh(); }, function (e) {
				CPD.notify(CPD.errText(e, _('复位失败')), 'err');
			});
		};

		return body;
	}
});
