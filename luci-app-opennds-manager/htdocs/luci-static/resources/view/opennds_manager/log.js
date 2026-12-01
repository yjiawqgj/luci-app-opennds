/*
 * 日志 · openNDS CPD（LuCI view）
 * 结构化事件日志：由 custombinauth 回调脚本与前端操作写入
 * <log_path>/cpd-events.log，每行：
 *   时间|来源|事件|MAC|IP|网络连接点|备注
 * 本页只读 / 改保存位置（含迁移）/ 清空。
 *
 * 页面结构照《日志页演示.html》：日志保存区（红字说明 + 路径 + 保存 +
 * 提示）、日志展示框、刷新/清理按钮、朴素二次确认弹窗。
 * 红字说明两条：①保存位置为 /tmp（含留空）时显示；②系统重启认证保留
 * 未配置时显示（配置了就隐藏）。
 */
'use strict';
'require view';
'require ui';
'require fs';
'require dom';

var CPD = null;

return view.extend({
	load: function () {
		return L.require('opennds_manager.common').then(function (m) { CPD = m; });
	},

	render: function () {
		var CSS = '\
.logbox{height:460px;overflow:auto;padding:12px 14px;border:1px solid #d7dde3;border-radius:6px;background:#fcfdfe;font-family:ui-monospace,Consolas,"Courier New",monospace;font-size:12.5px;line-height:1.85;color:#2b333c;-webkit-overflow-scrolling:touch}\
.logbox:focus{outline:none;border-color:#2274a5;box-shadow:0 0 0 2px #e7f1f8}\
.ln{display:flex;gap:10px;padding:1px 0;white-space:pre-wrap;word-break:break-word}\
.ln .ts{flex:none;color:#9aa6b2}\
.ln .tx{flex:1 1 auto;min-width:0}\
.ln.warn .tx{color:#b57d17}\
.ln.err .tx{color:#c94848}\
.logempty{display:flex;align-items:center;justify-content:center;height:100%;color:#657585;font-family:inherit;font-size:13px}\
.saveloc{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:12px}\
.saveloc .cpd-input{width:auto;flex:1 1 260px;max-width:420px;font-family:ui-monospace,Consolas,monospace;font-size:13px}\
.savehint{font-size:12.5px;line-height:1.5}\
.savehint.ok{color:#2e7d4f}.savehint.err{color:#c94848}\
.logactions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:12px}\
@media(max-width:640px){.logbox{height:60vh;font-size:12px}.logactions .cbi-button{flex:1 1 0}}\
';
		var MAX_LINES = 1000;
		var state = {
			lines: [],       /* 原始结构化行字符串 */
			path: '',        /* 当前保存位置，空=默认 /tmp */
			retainConfigured: false,
			saveTimer: null
		};
		var body = E('div', { 'class': 'cpd-page' }, [E('style', {}, CSS)]);
		var logBox, pathInput, saveWarn, retainWarn, saveHint;

		/* 事件 ←→ 行：结构化 7 段 */
		function parseLine(s) {
			var p = String(s).split('|');
			return {
				ts: p[0] || '', src: p[1] || '', ev: p[2] || '',
				mac: p[3] || '', ip: p[4] || '', zone: p[5] || '', note: p[6] || ''
			};
		}
		function levelOf(ev) {
			if (/超时|到期|超额|取消认证|解除|拉黑/.test(ev)) return 'warn';
			if (/失败|错误/.test(ev)) return 'err';
			return '';
		}
		function lineEl(s) {
			var o = parseLine(s);
			var text = [o.src, o.ev].join(' · ');
			var detail = [o.mac, o.ip, o.zone].filter(function (x) { return x && x !== '—'; }).join('  ');
			if (detail) text += '  |  ' + detail;
			if (o.note && o.note !== '—') text += '  |  ' + o.note;
			return E('div', { 'class': 'ln' + (levelOf(o.ev) ? ' ' + levelOf(o.ev) : '') }, [
				E('span', { 'class': 'ts' }, o.ts),
				E('span', { 'class': 'tx' }, text)
			]);
		}
		function renderAll() {
			logBox.innerHTML = '';
			if (!state.lines.length) {
				logBox.appendChild(E('div', { 'class': 'logempty' }, _('暂无日志')));
				return;
			}
			var frag = document.createDocumentFragment();
			state.lines.slice(-MAX_LINES).forEach(function (s) { frag.appendChild(lineEl(s)); });
			logBox.appendChild(frag);
			logBox.scrollTop = logBox.scrollHeight;
		}

		function syncWarn() {
			var v = pathInput.value.trim();
			/* 保存位置为 /tmp（含留空）时才显示红字 */
			saveWarn.style.display = (v && v !== '/tmp') ? 'none' : '';
			/* 系统重启认证保留已配置 → 隐藏第二条 */
			retainWarn.style.display = state.retainConfigured ? 'none' : '';
		}
		function showSaveHint(text, kind) {
			saveHint.textContent = text;
			saveHint.className = 'savehint ' + (kind || '');
			saveHint.style.display = '';
			if (state.saveTimer) clearTimeout(state.saveTimer);
			state.saveTimer = setTimeout(function () { saveHint.style.display = 'none'; }, 2600);
		}
		function savePath() {
			var v = pathInput.value.trim();
			CPD.api('log', 'set_path', [v]).then(function (j) {
				if (!j.ok) { showSaveHint(j.error || _('保存失败'), 'err'); return; }
				state.path = j.path || '';
				var moved = Number(j.moved || 0);
				if (moved > 0) showSaveHint(_('已将 %s 条日志迁移到新位置').format(moved), 'ok');
				else showSaveHint(_('保存位置已更新'), 'ok');
				syncWarn();
				return refresh();
			}).catch(function (e) {
				showSaveHint((e && e.error) || _('保存失败'), 'err');
			});
		}
		function doClear() {
			CPD.confirm(null, _('确认清理全部日志？'), _('确定'), true, function () {
				CPD.api('log', 'clear').then(function (j) {
					if (!j.ok) { CPD.toast(j.error || _('清理失败'), 'err'); return; }
					state.lines = [];
					renderAll();
				}).catch(function (e) {
					CPD.toast((e && e.error) || _('清理失败'), 'err');
				});
			});
		}

		function refresh() {
			return CPD.api('log', 'status').then(function (j) {
				if (!j.ok) { CPD.toast(j.error || _('读取日志失败'), 'err'); return; }
				state.lines = j.lines || [];
				state.path = j.path || '';
				state.retainConfigured = (j.retainConfigured === 1 || j.retainConfigured === true);
				if (pathInput.value !== state.path) pathInput.value = state.path;
				syncWarn();
				renderAll();
			}).catch(function (e) {
				CPD.toast((e && e.error) || _('读取日志失败'), 'err');
			});
		}

		/* ---------- 页面骨架 ---------- */
		body.appendChild(CPD.pageHead(_('日志'), 'Log'));

		var sec1 = CPD.section(_('日志保存'), 'Log Storage');
		saveWarn = E('p', { 'class': 'cpd-warnline' },
			_('默认为/tmp，系统重启后日志会被一同清理。若需持久保存，请将日志保存在其它位置。不建议保存到路由器系统，频繁的日志读写会损耗闪存，请将保存位置更改为外接设备。'));
		retainWarn = E('p', { 'class': 'cpd-warnline' },
			_('为了记录完整事件，请在 设置-高级设置里开启“系统重启认证保留”并进行配置。否则将会丢失一些事件日志。'));
		sec1.appendChild(saveWarn);
		sec1.appendChild(retainWarn);
		pathInput = E('input', {
			'type': 'text', 'class': 'cpd-input', 'placeholder': '/mnt/sda1',
			'spellcheck': 'false', 'autocomplete': 'off'
		});
		sec1.appendChild(E('div', { 'class': 'saveloc' }, [
			pathInput,
			E('button', { 'class': 'cbi-button', 'click': savePath }, _('保存')),
			saveHint = E('span', { 'class': 'savehint', 'style': 'display:none' }, '')
		]));
		body.appendChild(sec1);

		var sec2 = CPD.section(_('日志记录'), 'Events');
		logBox = E('div', { 'class': 'logbox', 'role': 'log', 'tabindex': '0' });
		sec2.appendChild(logBox);
		sec2.appendChild(E('div', { 'class': 'logactions' }, [
			E('button', { 'class': 'cbi-button', 'click': refresh }, _('刷新')),
			E('button', { 'class': 'cbi-button cbi-button-negative', 'click': doClear }, _('清理'))
		]));
		body.appendChild(sec2);

		refresh();

		/* 日志页没有暂存/Apply 概念（路径保存、清空都是即时命令，走 log API）。
		 * LuCI 框架仍会显示底部三个按钮，这里挂成「刷新」，避免点了没反应。 */
		this.handleSave = function () { return refresh(); };
		this.handleSaveApply = function () { return refresh(); };
		this.handleReset = function () { return refresh(); };

		return body;
	}
});
