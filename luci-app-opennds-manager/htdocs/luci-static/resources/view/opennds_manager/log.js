/*
 * 日志 · openNDS CPD（LuCI view）
 * 三个视图：
 *   日志     = 插件事件日志 cpd-events.log 里来源≠调试的行
 *   插件日志 = cpd-events.log 里来源=调试的行（插件自己写的编排调试）
 *   系统日志 = openNDS 官方 debuglevel 写 syslog 的行，由 logread 读取
 * 结构化事件行：时间|来源|事件|MAC|IP|网络连接点|备注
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
.ln.pass .tx{color:#2e7d4f;font-weight:600}\
.ln.deauth .tx{color:#c94848;font-weight:600}\
.ln.yellow .tx{color:#b57d17;font-weight:600}\
.logempty{display:flex;align-items:center;justify-content:center;height:100%;color:#657585;font-family:inherit;font-size:13px}\
.saveloc{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:12px}\
.saveloc .cpd-input{width:auto;flex:1 1 260px;max-width:420px;font-family:ui-monospace,Consolas,monospace;font-size:13px}\
.savehint{font-size:12.5px;line-height:1.5}\
.savehint.ok{color:#2e7d4f}.savehint.err{color:#c94848}\
.logactions{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px}\
.logtabs{display:flex;gap:6px;flex:none}\
.logtabs .cbi-button.on{background:#2274a5;border-color:#2274a5;color:#fff}\
.logright{display:flex;gap:8px;flex-wrap:wrap}\
@media(max-width:640px){.logbox{height:60vh;font-size:12px}.logactions .cbi-button{flex:1 1 0}.logtabs,.logright{width:100%}}\
';
		var MAX_LINES = 1000;
		var state = {
			lines: [],       /* 插件事件行（结构化 7 段） */
			sysLines: [],    /* 系统日志原始行（logread） */
			sysLevel: '',    /* 官方 debuglevel */
			path: '',        /* 当前保存位置，空=默认 /tmp */
			retainConfigured: false,
			debugLog: false, /* 高级设置「调试日志」是否已开启并应用 */
			view: 'log'      /* log=日志 / debug=插件日志 / sys=系统日志 */
		};
		var body = E('div', { 'class': 'cpd-page' }, [E('style', {}, CSS)]);
		var logBox, pathInput, saveWarn, retainWarn, btnLog, btnDebug, btnSys, btnClear;

		/* 事件 ←→ 行：结构化 7 段 */
		function parseLine(s) {
			var p = String(s).split('|');
			return {
				ts: p[0] || '', src: p[1] || '', ev: p[2] || '',
				mac: p[3] || '', ip: p[4] || '', zone: p[5] || '', note: p[6] || ''
			};
		}
		/* 认证类绿 / 解除认证与到期类红 / 后端事件与操作事件黄 / 调试默认黑 */
		var GREEN_PASS = ['通过认证', '接续认证', '执行认证', '自动认证', '重启恢复'];
		var RED_OFF = ['解除认证', '空闲超时', '会话到期', '超额取消认证'];
		var YELLOW_BE = ['关闭标记'];
		var YELLOW_OP = ['运行', '关闭', '重启', '加入自动认证', '解除自动认证', '解除认证',
			'加入信任', '解除信任', '拉黑', '解除拉黑'];
		function clsOf(o) {
			/* 同名事件按来源区分：后端「解除认证」= 红，操作「解除认证」= 黄 */
			if (o.src === '操作' && YELLOW_OP.indexOf(o.ev) >= 0) return 'yellow';
			if (GREEN_PASS.indexOf(o.ev) >= 0) return 'pass';
			if (RED_OFF.indexOf(o.ev) >= 0) return 'deauth';
			if (YELLOW_BE.indexOf(o.ev) >= 0) return 'yellow';
			return '';
		}
		function blank(v) {
			var t = String(v == null ? '' : v).trim();
			return (!t || t === '—' || t === '-');
		}
		function textOf(o) {
			var out = [];
			[o.ts, o.src, o.ev, o.mac, o.ip, o.zone, o.note].forEach(function (v) {
				if (!blank(v)) out.push(String(v).trim());
			});
			return out.join(' | ');
		}
		function lineEl(s) {
			var o = parseLine(s);
			/* 空字段不显示，也不留分隔符和横杠 */
			return E('div', { 'class': 'ln' + (clsOf(o) ? ' ' + clsOf(o) : '') }, [
				E('span', { 'class': 'tx' }, textOf(o))
			]);
		}
		function rawLineEl(s) {
			/* 系统日志是 syslog 原文，不按 '|' 拆字段 */
			return E('div', { 'class': 'ln' }, [E('span', { 'class': 'tx' }, String(s))]);
		}
		function visibleLines() {
			if (state.view === 'sys') return state.sysLines;
			/* 「日志」显示非插件调试行；「插件日志」只显示来源=调试的行 */
			return state.lines.filter(function (s) {
				var isDebug = (parseLine(s).src === '调试');
				return state.view === 'debug' ? isDebug : !isDebug;
			});
		}
		function emptyText() {
			if (state.view === 'sys') {
				return state.sysLevel === '0'
					? _('当前调试级别为 0，系统日志可能没有 openNDS 调试内容。')
					: _('暂无系统日志。');
			}
			if (state.view === 'debug') {
				return state.debugLog ? _('暂无插件日志。') :
					_('没有启用插件日志，请在高级设置中启用。');
			}
			return _('暂无日志');
		}
		function renderAll() {
			logBox.innerHTML = '';
			var lines = visibleLines();
			if (!lines.length) {
				logBox.appendChild(E('div', { 'class': 'logempty' }, emptyText()));
				return;
			}
			var frag = document.createDocumentFragment();
			lines.slice(-MAX_LINES).forEach(function (s) {
				frag.appendChild(state.view === 'sys' ? rawLineEl(s) : lineEl(s));
			});
			logBox.appendChild(frag);
			logBox.scrollTop = logBox.scrollHeight;
		}
		function switchView(v) {
			if (state.view === v) return;
			state.view = v;
			btnLog.classList.toggle('on', v === 'log');
			btnDebug.classList.toggle('on', v === 'debug');
			btnSys.classList.toggle('on', v === 'sys');
			/* 系统日志来自 logread，插件无权清理 */
			btnClear.style.display = (v === 'sys') ? 'none' : '';
			if (v === 'sys') return refresh(true);
			renderAll();
		}

		function syncWarn() {
			var v = pathInput.value.trim();
			/* 保存位置为 /tmp（含留空）时才显示红字 */
			saveWarn.style.display = (v && v !== '/tmp') ? 'none' : '';
			/* 系统重启认证保留已配置 → 隐藏第二条 */
			retainWarn.style.display = state.retainConfigured ? 'none' : '';
		}
		function savePath() {
			var v = pathInput.value.trim();
			/* 后端只校验+迁移日志，不写 UCI；路径交给 LuCI 暂存，
			 * 由右上角「未保存的配置」和原生「保存并应用」统一落盘。 */
			CPD.api('log', 'set_path', [v]).then(function (j) {
				if (!j.ok) throw { error: j.error || _('保存失败') };
				return CPD.stageUci('zone_detect', 'main', 'log_path', 'opt', j.path || '');
			}).then(function () {
				/* 保留输入框里的暂存值，别被旧 UCI 值刷回去 */
				return refresh(true);
			}).catch(function (e) {
				CPD.toast(CPD.errText(e, _('保存失败')), 'err');
			});
		}
		function doClear() {
			if (state.view === 'sys') return;
			/* 清理只对当前视图生效：日志视图只清普通日志、插件日志视图只清调试行。
			 * 确认框沿用原生朴素样式，正文一句话。 */
			var isDebug = (state.view === 'debug');
			CPD.confirm(null, isDebug ? _('确认清理插件日志？') : _('确认清理日志？'),
				_('确定'), true, function () {
					CPD.api('log', 'clear', [state.view]).then(function (j) {
						if (!j.ok) { CPD.toast(j.error || _('清理失败'), 'err'); return; }
						/* 后端清完会留一条清理记录，重新读取才能看到 */
						return refresh();
					}).catch(function (e) {
						CPD.toast((e && e.error) || _('清理失败'), 'err');
					});
				});
		}

		function refresh(preservePath) {
			return CPD.api('log', 'status').then(function (j) {
				if (!j.ok) { CPD.toast(j.error || _('读取日志失败'), 'err'); return; }
				state.lines = j.lines || [];
				state.path = j.path || '';
				state.retainConfigured = (j.retainConfigured === 1 || j.retainConfigured === true);
				state.debugLog = (j.debugLog === 1 || j.debugLog === true);
				if (!preservePath && pathInput.value !== state.path) pathInput.value = state.path;
				syncWarn();
				if (state.view !== 'sys') { renderAll(); return; }
				return CPD.api('log', 'sys').then(function (sj) {
					if (!sj.ok) throw { error: sj.error || _('读取系统日志失败') };
					state.sysLines = sj.lines || [];
					state.sysLevel = String(sj.debuglevel || '');
					renderAll();
				});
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
			E('button', { 'class': 'cbi-button', 'click': savePath }, _('保存'))
		]));
		body.appendChild(sec1);

		var sec2 = CPD.section(_('日志记录'), 'Events');
		logBox = E('div', { 'class': 'logbox', 'role': 'log', 'tabindex': '0' });
		sec2.appendChild(logBox);
		btnLog = E('button', { 'class': 'cbi-button on', 'click': function () { switchView('log'); } }, _('日志'));
		btnDebug = E('button', { 'class': 'cbi-button', 'click': function () { switchView('debug'); } }, _('插件日志'));
		btnSys = E('button', { 'class': 'cbi-button', 'click': function () { switchView('sys'); } }, _('系统日志'));
		btnClear = E('button', { 'class': 'cbi-button cbi-button-negative', 'click': doClear }, _('清理'));
		sec2.appendChild(E('div', { 'class': 'logactions' }, [
			E('div', { 'class': 'logtabs' }, [btnLog, btnDebug, btnSys]),
			E('div', { 'class': 'logright' }, [
				E('button', { 'class': 'cbi-button', 'click': refresh }, _('刷新')),
				btnClear
			])
		]));
		body.appendChild(sec2);

		refresh();

		/* 路径保存已走 LuCI 暂存，底部按钮按原生语义处理：
		 * 保存并应用 = 原生 commit + reload，复位 = 丢弃本会话增量。 */
		this.handleSave = function () { return refresh(); };
		this.handleSaveApply = function () {
			return CPD.applyStaged().then(function () { return refresh(); }, function (e) {
				CPD.toast(CPD.errText(e, _('应用失败')), 'err');
			});
		};
		this.handleReset = function () {
			return CPD.revertStaged().then(function () { return refresh(); }, function (e) {
				CPD.toast(CPD.errText(e, _('复位失败')), 'err');
			});
		};

		return body;
	}
});
