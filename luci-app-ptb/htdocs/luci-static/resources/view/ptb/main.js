'use strict';
'require view';
'require rpc';
'require ui';

var callStatus = rpc.declare({
	object: 'luci.ptb',
	method: 'status',
	expect: {}
});

var callGetDevices = rpc.declare({
	object: 'luci.ptb',
	method: 'get_devices',
	expect: { devices: [] }
});

var callHostHints = rpc.declare({
	object: 'luci-rpc',
	method: 'getHostHints',
	expect: {}
});

var callSave = rpc.declare({
	object: 'luci.ptb',
	method: 'save',
	params: ['mode', 'macs', 'chains', 'comment'],
	expect: {}
});

var callEnable = rpc.declare({
	object: 'luci.ptb',
	method: 'enable',
	params: ['mode', 'macs', 'chains', 'comment'],
	expect: {}
});

var callDisable = rpc.declare({
	object: 'luci.ptb',
	method: 'disable',
	expect: {}
});

var callUpdate = rpc.declare({
	object: 'luci.ptb',
	method: 'update',
	params: ['mode', 'macs', 'chains', 'comment'],
	expect: {}
});

var MAC_REGEX = /^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/;
var CHAIN_REGEX = /^[a-zA-Z0-9_.-]+$/;
var COMMENT_REGEX = /^[a-zA-Z0-9_.-]*$/;

function ensureStylesheet() {
	var id = 'ptb-stylesheet';
	if (!document.getElementById(id)) {
		var link = document.createElement('link');
		link.id = id;
		link.rel = 'stylesheet';
		link.href = L.resource('ptb/ptb.css');
		document.head.appendChild(link);
	}
}

function normalizeMac(mac) {
	return (mac || '').trim().toLowerCase();
}

function normalizeConfig(cfg) {
	var mode = (cfg && cfg.mode === 'whitelist') ? 'whitelist' : 'blacklist';
	var macs = Array.isArray(cfg && cfg.macs) ? cfg.macs.map(normalizeMac).filter(Boolean) : [];
	var chains = Array.isArray(cfg && cfg.chains) ? cfg.chains.map(function(c) { return (c || '').trim(); }).filter(Boolean) : [];
	var comment = (cfg && typeof cfg.comment === 'string') ? cfg.comment.trim() : 'default';

	macs = Array.from(new Set(macs)).sort();
	chains = Array.from(new Set(chains)).sort();

	return {
		mode: mode,
		macs: macs,
		chains: chains,
		comment: comment
	};
}

function configsEqual(a, b) {
	if (!a || !b)
		return false;
	var na = normalizeConfig(a);
	var nb = normalizeConfig(b);
	if (na.mode !== nb.mode || na.comment !== nb.comment)
		return false;
	if (na.macs.length !== nb.macs.length || na.chains.length !== nb.chains.length)
		return false;
	for (var i = 0; i < na.macs.length; i++) {
		if (na.macs[i] !== nb.macs[i])
			return false;
	}
	for (var j = 0; j < na.chains.length; j++) {
		if (na.chains[j] !== nb.chains[j])
			return false;
	}
	return true;
}

function mergeDeviceCatalog(backendDevices, hostHints) {
	var map = {};
	var upsert = function(mac, label, ip) {
		var nm = normalizeMac(mac);
		if (!MAC_REGEX.test(nm))
			return;
		var cleanLabel = (label || '').trim();
		if (cleanLabel === '*')
			cleanLabel = '';
		var cleanIp = (ip || '').trim();
		if (!map[nm]) {
			map[nm] = {
				mac: nm,
				label: cleanLabel || cleanIp || '',
				ip: cleanIp
			};
		} else {
			if (!map[nm].label && (cleanLabel || cleanIp))
				map[nm].label = cleanLabel || cleanIp;
			if (!map[nm].ip && cleanIp)
				map[nm].ip = cleanIp;
		}
	};

	if (Array.isArray(backendDevices)) {
		backendDevices.forEach(function(d) {
			if (d && d.mac)
				upsert(d.mac, d.label, d.ip);
		});
	}

	if (hostHints && typeof hostHints === 'object') {
		Object.keys(hostHints).forEach(function(mac) {
			var h = hostHints[mac] || {};
			var ip = h.ipaddrs && h.ipaddrs.length ? h.ipaddrs[0] : (h.ipaddr || '');
			upsert(mac, h.name || '', ip);
		});
	}

	return Object.keys(map).map(function(k) {
		return map[k];
	}).sort(function(a, b) {
		var aHas = a.label ? 0 : 1;
		var bHas = b.label ? 0 : 1;
		if (aHas !== bHas)
			return aHas - bHas;
		var la = (a.label || a.mac).toLowerCase();
		var lb = (b.label || b.mac).toLowerCase();
		return la < lb ? -1 : (la > lb ? 1 : 0);
	});
}

return view.extend({
	handleSaveApply: null,
	handleSave: null,
	handleReset: null,

	load: function() {
		return Promise.all([
			callStatus(),
			callGetDevices().catch(function() { return []; }),
			callHostHints().catch(function() { return {}; })
		]);
	},

	render: function(data) {
		ensureStylesheet();

		var status = data[0] || {};
		var devices = mergeDeviceCatalog(data[1], data[2]);
		var deviceLabelMap = {};
		devices.forEach(function(d) {
			deviceLabelMap[d.mac] = d.label;
		});

		var saved = status.saved_config || {};
		var state = {
			active: Boolean(status.active),
			appliedConfig: status.applied_config || null,
			busy: false,
			mode: (saved.mode === 'whitelist') ? 'whitelist' : 'blacklist',
			macs: Array.isArray(saved.macs) ? saved.macs.map(normalizeMac).filter(Boolean) : [],
			chains: Array.isArray(saved.chains) ? saved.chains.map(function(c) { return (c || '').trim(); }).filter(Boolean) : [],
			comment: (typeof saved.comment === 'string') ? saved.comment : 'default',
			commands: Array.isArray(status.commands) ? status.commands : [],
			existingChains: Array.isArray(status.existing_chains) ? status.existing_chains : [],
			activeRulesCount: status.active_rules_count || 0,
			fw4Available: status.fw4_available !== false,
			nftVersion: status.nft_version || '',
			lastAction: status.last_action || '',
			skippedChains: Array.isArray(status.skipped_chains) ? status.skipped_chains : []
		};

		var formatDeviceText = function(mac) {
			var label = deviceLabelMap[mac];
			return label ? (mac + ' (' + label + ')') : mac;
		};

		var getCurrentDraft = function() {
			return {
				mode: state.mode,
				macs: state.macs.slice(),
				chains: state.chains.slice(),
				comment: state.comment.trim()
			};
		};

		var isDirtyFromApplied = function() {
			if (!state.active || !state.appliedConfig)
				return false;
			return !configsEqual(getCurrentDraft(), state.appliedConfig);
		};

		// UI Element references
		var statusBadgeEl, ruleCountBadgeEl, noticeBoxEl;
		var btnEnable, btnDisable, btnUpdate, btnSave;
		var macSelectEl, macManualInput, macChipsEl;
		var chainInputEl, chainDatalistEl, chainChipsEl;
		var commentInputEl, commentPreviewEl, cmdTextareaEl;

		var renderBadgesAndNotices = function() {
			statusBadgeEl.className = 'ptb-badge ' + (state.active ? 'ptb-badge-active' : 'ptb-badge-inactive');
			statusBadgeEl.textContent = state.active
				? _('Status: Enabled')
				: _('Status: Disabled');

			ruleCountBadgeEl.textContent = _('Active Rules: %d').format(state.activeRulesCount);

			noticeBoxEl.innerHTML = '';
			if (!state.fw4Available) {
				noticeBoxEl.appendChild(E('div', { 'class': 'ptb-alert ptb-alert-error' },
					_('Warning: firewall4 (inet fw4) was not detected. Ensure OpenWrt 25.12 firewall4 is running before enabling rules.')));
			} else if (state.lastAction === 'recover_no_match' && state.skippedChains.length > 0) {
				noticeBoxEl.appendChild(E('div', { 'class': 'ptb-alert ptb-alert-warn' },
					_('Auto-recovery skipped: none of the configured chains (%s) currently exist in inet fw4, so no rules were inserted.').format(state.skippedChains.join(', '))));
			} else if (state.lastAction === 'recover' && state.skippedChains.length > 0) {
				noticeBoxEl.appendChild(E('div', { 'class': 'ptb-alert ptb-alert-warn' },
					_('Auto-recovery notice: some configured chains were not found and skipped (%s).').format(state.skippedChains.join(', '))));
			}
		};

		var refreshButtons = function() {
			btnEnable.disabled = state.busy || state.active;
			btnDisable.disabled = state.busy || !state.active;
			btnUpdate.disabled = state.busy || !state.active || !isDirtyFromApplied();
			btnSave.disabled = state.busy;
		};

		var renderMacSelectOptions = function() {
			var selectedSet = {};
			state.macs.forEach(function(m) { selectedSet[m] = true; });

			macSelectEl.innerHTML = '';
			macSelectEl.appendChild(E('option', { 'value': '' }, _('-- Select a registered device --')));

			devices.forEach(function(d) {
				if (!selectedSet[d.mac]) {
					macSelectEl.appendChild(E('option', { 'value': d.mac }, formatDeviceText(d.mac)));
				}
			});
			macSelectEl.value = '';
		};

		var renderMacChips = function() {
			macChipsEl.innerHTML = '';
			if (state.macs.length === 0) {
				macChipsEl.appendChild(E('span', { 'class': 'ptb-chips-empty' }, _('No MAC addresses selected')));
				return;
			}
			state.macs.forEach(function(mac) {
				var removeBtn = E('button', {
					'type': 'button',
					'class': 'ptb-chip-remove',
					'title': _('Remove', 'ptb'),
					'aria-label': _('Remove', 'ptb'),
					'click': function() {
						state.macs = state.macs.filter(function(m) { return m !== mac; });
						renderMacChips();
						renderMacSelectOptions();
						refreshButtons();
					}
				}, '❌');

				macChipsEl.appendChild(E('span', { 'class': 'ptb-chip' }, [
					E('span', {}, formatDeviceText(mac)),
					removeBtn
				]));
			});
		};

		var renderChainDatalist = function() {
			chainDatalistEl.innerHTML = '';
			state.existingChains.forEach(function(c) {
				chainDatalistEl.appendChild(E('option', { 'value': c }));
			});
		};

		var renderChainChips = function() {
			chainChipsEl.innerHTML = '';
			if (state.chains.length === 0) {
				chainChipsEl.appendChild(E('span', { 'class': 'ptb-chips-empty' }, _('No nftables chains added')));
				return;
			}
			state.chains.forEach(function(chain) {
				var removeBtn = E('button', {
					'type': 'button',
					'class': 'ptb-chip-remove',
					'title': _('Remove', 'ptb'),
					'aria-label': _('Remove', 'ptb'),
					'click': function() {
						state.chains = state.chains.filter(function(c) { return c !== chain; });
						renderChainChips();
						refreshButtons();
					}
				}, '❌');

				chainChipsEl.appendChild(E('span', { 'class': 'ptb-chip ptb-chip-chain' }, [
					E('span', {}, chain),
					removeBtn
				]));
			});
		};

		var renderCommentPreview = function() {
			var c = state.comment.trim() || 'default';
			commentPreviewEl.textContent = 'ptb-bypass-mac-' + c;
		};

		var renderCommandBox = function() {
			cmdTextareaEl.value = state.commands.length > 0 ? state.commands.join('\n') : '';
		};

		var addMacValue = function(rawMac) {
			var nm = normalizeMac(rawMac);
			if (!nm)
				return false;
			if (!MAC_REGEX.test(nm)) {
				ui.addNotification(null, E('p', _('Invalid MAC address format. Expected aa:bb:cc:dd:ee:ff.')), 'warning');
				return false;
			}
			if (state.macs.indexOf(nm) === -1) {
				state.macs.push(nm);
				renderMacChips();
				renderMacSelectOptions();
				refreshButtons();
			}
			return true;
		};

		var addChainValue = function(rawChain) {
			var nc = (rawChain || '').trim();
			if (!nc)
				return false;
			if (!CHAIN_REGEX.test(nc)) {
				ui.addNotification(null, E('p', _('Invalid chain name. Only letters, digits, "_", ".", and "-" are allowed.')), 'warning');
				return false;
			}
			if (state.chains.indexOf(nc) === -1) {
				state.chains.push(nc);
				renderChainChips();
				refreshButtons();
			}
			return true;
		};

		var syncFromStatus = function() {
			return callStatus().then(function(st) {
				if (!st)
					return;
				state.active = Boolean(st.active);
				state.appliedConfig = st.applied_config || null;
				state.commands = Array.isArray(st.commands) ? st.commands : [];
				state.existingChains = Array.isArray(st.existing_chains) ? st.existing_chains : [];
				state.activeRulesCount = st.active_rules_count || 0;
				state.fw4Available = st.fw4_available !== false;
				state.nftVersion = st.nft_version || '';
				state.lastAction = st.last_action || '';
				state.skippedChains = Array.isArray(st.skipped_chains) ? st.skipped_chains : [];

				renderBadgesAndNotices();
				renderChainDatalist();
				renderCommandBox();
				refreshButtons();
			});
		};

		var validateBeforeApply = function() {
			if (state.macs.length === 0) {
				ui.addNotification(null, E('p', _('Please select or enter at least one MAC address.')), 'warning');
				return false;
			}
			if (state.chains.length === 0) {
				ui.addNotification(null, E('p', _('Please add at least one nftables chain name.')), 'warning');
				return false;
			}
			if (!COMMENT_REGEX.test(state.comment.trim())) {
				ui.addNotification(null, E('p', _('Invalid tag comment. Only letters, digits, "_", ".", and "-" are allowed.')), 'warning');
				return false;
			}
			return true;
		};

		var runAction = function(actionFn, payload, successMsg, updateCommandsOnFail) {
			state.busy = true;
			refreshButtons();

			var callPromise = payload
				? actionFn(payload.mode, payload.macs, payload.chains, payload.comment)
				: actionFn();

			return callPromise.then(function(res) {
				if (!res || res.ok === false) {
					if (updateCommandsOnFail && res && Array.isArray(res.commands)) {
						state.commands = res.commands;
						renderCommandBox();
					}
					ui.addNotification(null, E('p', (res && res.error) ? res.error : _('Operation failed.', 'ptb')), 'danger');
				} else {
					if (Array.isArray(res.commands)) {
						state.commands = res.commands;
						renderCommandBox();
					}
					if (res.saved_config && typeof res.saved_config.comment === 'string') {
						state.comment = res.saved_config.comment;
						commentInputEl.value = state.comment;
						renderCommentPreview();
					}
					ui.addNotification(null, E('p', successMsg), 'info');
				}
				return syncFromStatus();
			}).catch(function(err) {
				ui.addNotification(null, E('p', err && err.message ? err.message : String(err)), 'danger');
			}).finally(function() {
				state.busy = false;
				refreshButtons();
			});
		};

		// Build 2.1 Info Panel
		statusBadgeEl = E('span', { 'class': 'ptb-badge' });
		ruleCountBadgeEl = E('span', { 'class': 'ptb-badge ptb-badge-meta' });
		noticeBoxEl = E('div', {});

		var infoSection = E('div', { 'class': 'ptb-info-card' }, [
			E('div', { 'class': 'ptb-info-header' }, [
				E('strong', {}, _('Environment & Firewall Support')),
				E('div', { 'class': 'ptb-badges' }, [
					statusBadgeEl,
					ruleCountBadgeEl,
					E('span', { 'class': 'ptb-badge ptb-badge-meta' },
						state.nftVersion ? state.nftVersion : 'nftables (fw4)')
				])
			]),
			E('ul', { 'class': 'ptb-info-list' }, [
				E('li', {}, _('Supported Platform: OpenWrt 25.12+ with firewall4 (fw4 / nftables) and apk package manager.')),
				E('li', {}, _('Function: Inserts MAC-based return rules into inet fw4 chains so selected LAN devices bypass or use the proxy.')),
				E('li', {}, _('Boot & Reload Behavior: Automatically checks current inet fw4 chains on startup/reload and only re-inserts rules for matching chains.'))
			]),
			noticeBoxEl
		]);

		// Build 2.2 Control Buttons
		btnEnable = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-apply',
			'click': function() {
				if (!validateBeforeApply())
					return;
				var draft = getCurrentDraft();
				if (!draft.comment) {
					draft.comment = 'default';
					state.comment = 'default';
					commentInputEl.value = 'default';
					renderCommentPreview();
				}
				runAction(callEnable, draft, _('Rules enabled and applied to nftables.'), true);
			}
		}, _('Enable', 'ptb'));

		btnDisable = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-reset',
			'click': function() {
				runAction(callDisable, null, _('All PTB nftables rules have been removed.'), true);
			}
		}, _('Disable', 'ptb'));

		btnUpdate = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'click': function() {
				if (!validateBeforeApply())
					return;
				var draft = getCurrentDraft();
				if (!draft.comment) {
					draft.comment = 'default';
					state.comment = 'default';
					commentInputEl.value = 'default';
					renderCommentPreview();
				}
				runAction(callUpdate, draft, _('Rules updated in nftables.'), true);
			}
		}, _('Update', 'ptb'));

		btnSave = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-save',
			'click': function() {
				if (!COMMENT_REGEX.test(state.comment.trim())) {
					ui.addNotification(null, E('p', _('Invalid tag comment. Only letters, digits, "_", ".", and "-" are allowed.')), 'warning');
					return;
				}
				runAction(callSave, getCurrentDraft(), _('Configuration saved without modifying nftables rules.'), false);
			}
		}, _('Save', 'ptb'));

		var toolbar = E('div', { 'class': 'ptb-toolbar' }, [
			E('div', { 'class': 'ptb-btn-group' }, [
				btnEnable,
				btnDisable,
				btnUpdate
			]),
			E('span', { 'class': 'ptb-toolbar-spacer', 'aria-hidden': 'true' }),
			btnSave
		]);

		// Build 2.3 & 2.4 Mode Radio
		var radioBlacklist = E('input', {
			'type': 'radio',
			'name': 'ptb_mode',
			'value': 'blacklist',
			'checked': state.mode === 'blacklist' ? 'checked' : null,
			'change': function() {
				if (this.checked) {
					state.mode = 'blacklist';
					refreshButtons();
				}
			}
		});

		var radioWhitelist = E('input', {
			'type': 'radio',
			'name': 'ptb_mode',
			'value': 'whitelist',
			'checked': state.mode === 'whitelist' ? 'checked' : null,
			'change': function() {
				if (this.checked) {
					state.mode = 'whitelist';
					refreshButtons();
				}
			}
		});

		var modeField = E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Mode (Blacklist / Whitelist)')),
			E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'class': 'ptb-radio-group' }, [
					E('label', { 'class': 'ptb-radio-label' }, [
						radioBlacklist,
						E('span', {}, _('Blacklist Mode', 'ptb'))
					]),
					E('label', { 'class': 'ptb-radio-label' }, [
						radioWhitelist,
						E('span', {}, _('Whitelist Mode', 'ptb'))
					])
				]),
				E('div', { 'class': 'ptb-mode-desc' }, [
					E('div', {}, _('Blacklist Mode: Devices/hosts in the list do not use the proxy (direct connection).')),
					E('div', {}, _('Whitelist Mode: Only devices/hosts in the list use the proxy.'))
				])
			])
		]);

		// Build 2.5 & 2.6 MAC Address Selection + Manual Input + Horizontal Chips
		macSelectEl = E('select', {
			'class': 'cbi-input-select',
			'change': function() {
				if (this.value) {
					addMacValue(this.value);
				}
			}
		});

		macManualInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'placeholder': _('Manual MAC input, e.g. aa:bb:cc:dd:ee:ff'),
			'keydown': function(ev) {
				if (ev.key === 'Enter') {
					ev.preventDefault();
					if (addMacValue(macManualInput.value))
						macManualInput.value = '';
				}
			}
		});

		var macManualAddBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-add',
			'click': function() {
				if (addMacValue(macManualInput.value))
					macManualInput.value = '';
			}
		}, '+');

		macChipsEl = E('div', { 'class': 'ptb-chips-wrap' });

		var macField = E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('MAC Addresses', 'ptb')),
			E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'class': 'ptb-input-row' }, [
					macSelectEl
				]),
				E('div', { 'class': 'ptb-input-row ptb-subrow' }, [
					macManualInput,
					macManualAddBtn
				]),
				macChipsEl
			])
		]);

		// Build 2.7 & 2.8 nftables Chain Input + Horizontal Chips
		chainDatalistEl = E('datalist', { 'id': 'ptb-fw4-chains' });
		chainInputEl = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'list': 'ptb-fw4-chains',
			'placeholder': _('Enter nftables chain name, e.g. test_redir'),
			'keydown': function(ev) {
				if (ev.key === 'Enter') {
					ev.preventDefault();
					if (addChainValue(chainInputEl.value))
						chainInputEl.value = '';
				}
			}
		});

		var chainAddBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-add',
			'click': function() {
				if (addChainValue(chainInputEl.value))
					chainInputEl.value = '';
			}
		}, '+');

		chainChipsEl = E('div', { 'class': 'ptb-chips-wrap' });

		var chainField = E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('nftables Chain Names')),
			E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'class': 'ptb-input-row' }, [
					chainInputEl,
					chainDatalistEl,
					chainAddBtn
				]),
				chainChipsEl
			])
		]);

		// Build 2.9 Comment / Tag Input
		commentPreviewEl = E('span', { 'class': 'ptb-comment-preview' });
		commentInputEl = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'value': state.comment,
			'placeholder': 'default',
			'input': function() {
				state.comment = this.value;
				renderCommentPreview();
				refreshButtons();
			}
		});

		var commentField = E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Comment Tag')),
			E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'class': 'ptb-input-row' }, [
					commentInputEl,
					commentPreviewEl
				])
			])
		]);

		// Build 2.10 Executed Commands Textarea
		cmdTextareaEl = E('textarea', {
			'class': 'ptb-cmd-textarea',
			'readonly': 'readonly',
			'placeholder': _('Executed nftables commands will appear here...')
		});

		var cmdField = E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Executed Commands')),
			E('div', { 'class': 'cbi-value-field' }, [
				cmdTextareaEl
			])
		]);

		// Initial render of dynamic sections
		renderBadgesAndNotices();
		renderMacSelectOptions();
		renderMacChips();
		renderChainDatalist();
		renderChainChips();
		renderCommentPreview();
		renderCommandBox();
		refreshButtons();

		return E('div', { 'class': 'cbi-map ptb-container' }, [
			E('h2', {}, _('PTB Proxy Bypass')),
			E('div', { 'class': 'cbi-map-descr' },
				_('Manage nftables rules in firewall4 (fw4) to bypass proxy for specific LAN MAC addresses.')),
			infoSection,
			toolbar,
			E('div', { 'class': 'cbi-section' }, [
				E('div', { 'class': 'cbi-section-node' }, [
					modeField,
					macField,
					chainField,
					commentField,
					cmdField
				])
			])
		]);
	}
});
