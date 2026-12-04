/*
 * 访问黑/白名单 · openNDS CPD（LuCI view）
 * 同一张 authenticated_users 清单：
 *   黑名单 = block 条目 + 自动阻止（blocklist_fqdn_list / blocklist_port_list）
 *   白名单 = allow 条目 + 末尾 block all 兜底；无「自动允许」（官方无 allowlist 机制）
 * 两种模式不能同时存在：切换前若当前模式已有配置，弹原生提示要求先清空并保存应用。
 * 编辑器「确定」只做本区格式校验；「保存」= 后端校验 + uci 增量暂存；「保存并应用」= 原生 commit。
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
		var state = {
			mode: 'blacklist',
			manual: '',
			domains: '',
			ports: '',
			blMode: 'nftset',
			manualEditing: false,
			autoEditing: false,
			taManual: null,
			taAuto: null,
			snapshot: null
		};
		var body = E('div', { 'class': 'cpd-page' });
		var manualPanel, autoPanel, portsInput, manualSec, autoSec;
		var manualTitle, manualNote, autoTitle;
		var modeSelect;

		function toast(msg, kind) {
			CPD.toastCenter(msg, kind);
		}

		/* ---------- 校验（编辑器内、不发请求） ---------- */
		function checkManualLine(line) {
			var tokens = line.split(/\s+/);
			var hasTarget = tokens.some(function (t) { return /[a-z.]/i.test(t); });
			var hasRange = tokens.some(function (t) { return /^[0-9]+-[0-9]+$/.test(t); });
			if (!hasTarget) return _('每行必须有一个域名或者一个IP地址');
			if (hasRange) return _('不支持端口范围，请逐个端口写');
			return null;
		}

		function checkDomainLine(line) {
			if (/\s/.test(line)) return _('只能填域名，一行一个');
			if (/^[0-9]+$/.test(line)) return _('只能填域名，一行一个');
			if (/[*\/:]/.test(line)) return _('只能填域名，一行一个');
			return null;
		}

		function checkPorts(v) {
			if (/[，；]/.test(v)) return _('端口必须使用英文逗号分隔');
			if (/-/.test(v)) return _('不支持端口范围，请逐个端口写');
			if (/[^\d,\s]/.test(v)) return _('端口必须是 1-65535 的整数');
			if (/,,|^\s*,|,\s*$/.test(v)) return _('端口列表格式不正确，用英文逗号分隔，如 80,443');
			var items = v.split(/[,\s]+/).filter(function (x) { return x; });
			for (var i = 0; i < items.length; i++) {
				var p = parseInt(items[i], 10);
				if (!/^\d+$/.test(items[i]) || p < 1 || p > 65535) {
					return _('端口必须是 1-65535 的整数');
				}
			}
			return null;
		}

		/* ---------- 模式 ---------- */
		function isWhite() { return state.mode === 'whitelist'; }
		function hasConfig() {
			return !!(state.manual.trim() || state.domains.trim() || state.ports.trim());
		}

		/* 切换模式：先收起编辑框，若当前模式已有配置则拦住，要求先清空并保存应用 */
		function switchMode(next) {
			if (next === state.mode) return;
			if (!syncEditors()) { modeSelect.value = state.mode; return; }
			if (hasConfig()) {
				modeSelect.value = state.mode;
				var ok = E('button', {
					'type': 'button', 'class': 'btn cbi-button cbi-button-positive',
					'click': function () { ui.hideModal(); }
				}, _('确定'));
				CPD.modal(null, [
					E('p', {}, _('黑白名单配置不能同时存在，需要先清空原模式配置并保存应用后才可以切换并配置新模式。')),
					E('div', { 'style': 'margin-top:18px;display:flex;justify-content:flex-end;gap:8px' }, [ok])
				]);
				return;
			}
			state.mode = next;
			state.manualEditing = false;
			state.autoEditing = false;
			renderMode();
		}

		function renderMode() {
			var white = isWhite();
			modeSelect.value = state.mode;
			manualTitle.textContent = white ? _('手动允许') : _('手动阻止');
			manualNote.textContent = white
				? _('支持域名或者IP；如果填写域名请确保该域名只有一个IP地址，否则该规则将不起作用，建议只配置IP。')
				: _('支持域名/IP；如果填写域名请确保该域名只有一个IP地址，否则该规则将不起作用，建议只配置IP。');
			autoSec.style.display = white ? 'none' : '';
			/* 白名单没有自动允许区，清掉相关状态，避免残留规则被误写 */
			renderManual();
			if (!white) renderAuto();
		}

		/* ---------- 渲染 ---------- */
		function renderAll() {
			body.innerHTML = '';
			body.appendChild(CPD.pageHead(
				_('访问黑/白名单'), 'Access',
				_('只针对已认证和自动认证的客户端生效，可信任客户端不受此限制。')));

			/* 模式 */
			var msec = CPD.section(_('模式'), 'Mode');
			modeSelect = E('select', {
				'class': 'cbi-input', 'style': 'min-width:200px;max-width:260px',
				'change': function () { switchMode(modeSelect.value); }
			}, [
				E('option', { value: 'blacklist' }, _('黑名单')),
				E('option', { value: 'whitelist' }, _('白名单'))
			]);
			msec.appendChild(E('div', {
				'style': 'display:flex;align-items:center;gap:10px;margin-top:14px'
			}, [
				E('label', { 'style': 'font-size:13.5px;font-weight:500' }, _('模式')),
				modeSelect
			]));
			body.appendChild(msec);

			/* 手动规则（section 自带 h3 标题，mode 切换时改写它的文字） */
			manualSec = CPD.section(_('手动阻止'), 'Manual');
			manualTitle = manualSec.firstChild;
			manualNote = E('p', { 'class': 'cpd-note' }, '');
			manualSec.appendChild(manualNote);
			manualPanel = E('div', {});
			manualSec.appendChild(manualPanel);
			body.appendChild(manualSec);

			/* 自动规则（白名单隐藏；section 自带 h3 标题） */
			autoSec = CPD.section(_('自动阻止'), 'Auto');
			autoTitle = autoSec.firstChild;
			autoSec.appendChild(E('p', { 'class': 'cpd-note' },
				_('域名/IP和端口为全匹配模式；端口对所有域名/IP生效。')));
			autoSec.appendChild(E('p', { 'class': 'cpd-note' },
				_('只写域名不写端口，会阻止这些域名的所有协议、所有端口；填了端口就只拦这些端口，且只能拦 TCP。只写端口不写域名无法保存——拦截列表靠域名解析填充，没有域名这条规则不会生效。')));
			if (state.blMode === 'none') {
				autoSec.appendChild(E('div', { 'class': 'cpd-warnbar' },
					_('自动阻止不可用：需安装 dnsmasq-full（支持 nftset）。安装后本区配置才会生效。')));
			} else if (state.blMode === 'ipset') {
				autoSec.appendChild(E('div', { 'class': 'cpd-warnbar' },
					_('当前走旧式 ipset 回退，建议升级 dnsmasq-full')));
			}
			autoPanel = E('div', {});
			autoSec.appendChild(autoPanel);
			body.appendChild(autoSec);

			renderMode();
		}

		function renderManual() {
			manualPanel.innerHTML = '';
			state.taManual = null;
			manualPanel.appendChild(E('div', { 'style': 'margin-top:12px' }, [
				E('button', {
					'class': 'cbi-button',
					'aria-expanded': state.manualEditing ? 'true' : 'false',
					'click': function () { startEdit('manual'); }
				}, _('编辑'))
			]));
			if (state.manualEditing) {
				var ta = E('textarea', {
					'class': 'cpd-ta', 'spellcheck': 'false', 'rows': '6',
					'placeholder': 'tcp/udp 443 example.com\n80 192.168.1.20'
				});
				ta.value = state.manual;
				state.taManual = ta;
				manualPanel.appendChild(E('div', { 'class': 'cpd-field' }, [
					ta,
					E('div', { 'class': 'cpd-actions' }, [
						E('button', { 'class': 'cbi-button', 'click': function () { cancelEdit('manual'); } }, _('取消')),
						E('button', {
							'class': 'cbi-button cbi-button-positive',
							'click': function () { saveManual(ta); }
						}, _('确定'))
					])
				]));
				window.setTimeout(function () { ta.focus(); }, 0);
			} else if (state.manual.trim()) {
				manualPanel.appendChild(E('div', {}, [
					E('div', { 'class': 'cpd-viewer-label' }, _('已保存规则')),
					E('div', { 'class': 'cpd-viewer' },
						E('pre', { 'aria-live': 'polite' }, state.manual))
				]));
			}
		}

		function renderAuto() {
			autoPanel.innerHTML = '';
			state.taAuto = null;
			autoPanel.appendChild(E('div', { 'style': 'margin-top:12px' }, [
				E('button', {
					'class': 'cbi-button',
					'aria-expanded': state.autoEditing ? 'true' : 'false',
					'click': function () { startEdit('auto'); }
				}, _('编辑'))
			]));
			if (state.autoEditing) {
				var ta = E('textarea', {
					'class': 'cpd-ta', 'spellcheck': 'false',
					'placeholder': 'example.com\nwww.example.com'
				});
				ta.value = state.domains;
				state.taAuto = ta;
				autoPanel.appendChild(E('div', { 'class': 'cpd-field' }, [
					E('label', {}, _('域名')),
					ta,
					E('div', { 'class': 'cpd-actions' }, [
						E('button', { 'class': 'cbi-button', 'click': function () { cancelEdit('auto'); } }, _('取消')),
						E('button', {
							'class': 'cbi-button cbi-button-positive',
							'click': function () { saveAuto(ta); }
						}, _('确定'))
					])
				]));
				window.setTimeout(function () { ta.focus(); }, 0);
			} else if (state.domains.trim()) {
				autoPanel.appendChild(E('div', {}, [
					E('div', { 'class': 'cpd-viewer-label' }, _('已保存规则')),
					E('div', { 'class': 'cpd-viewer' },
						E('pre', { 'aria-live': 'polite' }, state.domains))
				]));
			}
			portsInput = E('input', {
				'class': 'cpd-input', 'type': 'text', 'placeholder': '80,443',
				'inputmode': 'numeric'
			});
			portsInput.value = state.ports;
			portsInput.addEventListener('input', function () { state.ports = portsInput.value; });
			portsInput.addEventListener('change', function () { state.ports = portsInput.value; });
			autoPanel.appendChild(E('div', { 'class': 'cpd-field' }, [
				E('label', {}, _('端口')),
				E('div', { 'class': 'cpd-note', 'style': 'margin-bottom:5px' },
					_('多个端口号使用英文逗号分隔，不支持端口范围。')),
				portsInput
			]));
		}

		/* ---------- 编辑 ---------- */
		function startEdit(which) {
			if (which === 'manual') { state.manualEditing = true; renderManual(); }
			else { state.autoEditing = true; renderAuto(); }
		}

		function cancelEdit(which) {
			if (which === 'manual') { state.manualEditing = false; renderManual(); }
			else { state.autoEditing = false; renderAuto(); }
		}

		function saveManual(ta) {
			var text = (ta ? ta.value : state.manual).replace(/\r\n/g, '\n');
			var lines = text.split('\n').map(function (l) { return l.trim(); })
				.filter(function (l) { return l; });
			for (var i = 0; i < lines.length; i++) {
				var err = checkManualLine(lines[i]);
				if (err) {
					toast(_('第 %s 行：').format(i + 1) + err, 'warn');
					return false;
				}
			}
			state.manual = lines.join('\n');
			state.manualEditing = false;
			renderManual();
			return true;
		}

		function saveAuto(ta) {
			var text = (ta ? ta.value : state.domains).replace(/\r\n/g, '\n');
			var lines = text.split('\n').map(function (l) { return l.trim(); })
				.filter(function (l) { return l; });
			for (var i = 0; i < lines.length; i++) {
				var err = checkDomainLine(lines[i]);
				if (err) {
					toast(_('第 %s 行：').format(i + 1) + err, 'warn');
					return false;
				}
			}
			state.domains = lines.join('\n');
			state.autoEditing = false;
			renderAuto();
			return true;
		}

		function syncEditors() {
			if (state.manualEditing && !saveManual(state.taManual)) return false;
			if (state.autoEditing && !isWhite() && !saveAuto(state.taAuto)) return false;
			if (portsInput && !isWhite()) state.ports = portsInput.value;
			return true;
		}

		/* ---------- 保存 / 应用 ---------- */
		function precheckPorts() {
			if (isWhite()) return true; /* 白名单无自动区，端口不参与 */
			var pe = checkPorts(state.ports);
			if (pe) {
				toast(pe, 'warn');
				if (portsInput) portsInput.focus();
				return false;
			}
			return true;
		}

		function stageAccess() {
			/* 先过后端校验，把展开后的最终规则落成 uci 暂存。
			 * 白名单没有自动允许：auto/ports 传空，后端据此忽略自动区。 */
			var auto = isWhite() ? '' : state.domains;
			var ports = isWhite() ? '' : state.ports;
			return CPD.api('access', 'validate', [
				'mode=' + state.mode,
				'manual_b64=' + CPD.b64encode(state.manual),
				'auto_b64=' + CPD.b64encode(auto),
				'ports=' + ports
			]).then(function (j) {
				if (j && j.busy === 1) throw { error: _('等待上一步完成，请稍候重试') };
				if (j.error === 'port_only') {
					toast(_('只填端口不写域名无法保存：没有域名，拦截列表为空，规则不会生效'), 'warn');
					state.autoEditing = true;
					renderAuto();
					throw { silent: true };
				}
				if (!j.ok && j.errors) { CPD.showErrors(j.errors); throw { silent: true }; }
				if (!j.ok) throw { error: j.error || _('校验失败') };
				return Promise.all([
					CPD.stageUci('opennds', '@opennds[0]', 'authenticated_users', 'list',
						j.final_list || []),
					CPD.stageUci('opennds', '@opennds[0]', 'blocklist_fqdn_list', 'list',
						j.fqdns || []),
					CPD.stageUci('opennds', '@opennds[0]', 'blocklist_port_list', 'list',
						j.ports || [])
				]);
			});
		}

		function handleSave() {
			if (!syncEditors()) return Promise.resolve();
			if (!precheckPorts()) return Promise.resolve();
			return stageAccess().then(function () {
				state.snapshot = { mode: state.mode, manual: state.manual, domains: state.domains, ports: state.ports };
				/* 不弹横幅：右上角「未保存的配置」就是反馈 */
			}, function (e) {
				if (e && e.silent) return;
				toast(CPD.errText(e, _('保存失败')), 'err');
			});
		}

		function handleApply() {
			if (!syncEditors()) return Promise.resolve();
			if (!precheckPorts()) return Promise.resolve();
			return stageAccess().then(function () {
				return CPD.applyStaged();
			}).catch(function (e) {
				if (e && e.silent) return;
				toast(CPD.errText(e, _('应用失败')), 'err');
			});
		}

		function refresh() {
			CPD.api('access', 'status').then(function (j) {
				if (!j.ok) { toast(j.error || _('读取状态失败'), 'err'); return; }
				state.mode = (j.mode === 'whitelist') ? 'whitelist' : 'blacklist';
				state.manual = j.manual || '';
				state.domains = j.auto || '';
				state.ports = j.ports || '';
				state.blMode = j.bl_mode || 'none';
				state.manualEditing = false;
				state.autoEditing = false;
				state.snapshot = { mode: state.mode, manual: state.manual, domains: state.domains, ports: state.ports };
				renderAll();
			}).catch(function (e) {
				toast((e && e.error) || _('读取状态失败'), 'err');
			});
		}

		refresh();
		this.handleSave = function () { return handleSave(); };
		this.handleSaveApply = function () { return handleApply(); };
		this.handleReset = function () {
			return CPD.revertStaged().then(function () {
				refresh();
			}, function (e) {
				toast(CPD.errText(e, _('复位失败')), 'err');
			});
		};

		return body;
	}
});
