'use strict';

import * as fs from 'fs';
import { cursor } from 'uci';

const COMMENT_PREFIX = 'ptb-bypass-mac-';
const STATE_DIR = '/var/run/ptb';
const STATE_FILE = '/var/run/ptb/state.json';

function ensure_state_dir() {
	if (!fs.stat('/var/run'))
		fs.mkdir('/var/run', 0755);
	if (!fs.stat(STATE_DIR))
		fs.mkdir(STATE_DIR, 0755);
}

function read_state() {
	let raw = fs.readfile(STATE_FILE);
	if (!raw)
		return null;
	try {
		return json(raw);
	} catch (e) {
		return null;
	}
}

function write_state(state) {
	ensure_state_dir();
	fs.writefile(STATE_FILE, sprintf('%J\n', state));
}

function run_cmd(cmd) {
	let p = fs.popen(cmd + ' 2>&1', 'r');
	if (!p)
		return { ok: false, code: -1, output: 'Failed to spawn command' };
	let out = p.read('all') || '';
	let rc = p.close();
	return {
		ok: (rc === 0),
		code: (rc === null) ? -1 : rc,
		output: trim(out)
	};
}

function normalize_mac(mac) {
	if (type(mac) != 'string')
		return null;
	let s = lc(trim(mac));
	if (!match(s, /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/))
		return null;
	return s;
}

function normalize_chain(chain) {
	if (type(chain) != 'string')
		return null;
	let s = trim(chain);
	if (length(s) == 0 || length(s) > 128)
		return null;
	if (!match(s, /^[a-zA-Z0-9_.-]+$/))
		return null;
	return s;
}

function normalize_comment(comment) {
	if (type(comment) != 'string')
		return null;
	let s = trim(comment);
	if (length(s) == 0)
		return '';
	if (length(s) > 64 || !match(s, /^[a-zA-Z0-9_.-]+$/))
		return null;
	return s;
}

function dedup_array(arr) {
	let seen = {};
	let out = [];
	for (let item in arr) {
		if (!exists(seen, item)) {
			seen[item] = true;
			push(out, item);
		}
	}
	return out;
}

export function validate_config(input, require_nonempty) {
	if (type(input) != 'object')
		return { ok: false, error: 'Invalid input payload' };

	let mode = (input.mode == 'whitelist') ? 'whitelist' : ((input.mode == 'blacklist' || !input.mode) ? 'blacklist' : null);
	if (!mode)
		return { ok: false, error: 'Invalid mode' };

	let raw_macs = (type(input.macs) == 'array') ? input.macs : [];
	let macs = [];
	for (let m in raw_macs) {
		let nm = normalize_mac(m);
		if (!nm)
			return { ok: false, error: sprintf('Invalid MAC address: %s', '' + m) };
		push(macs, nm);
	}
	macs = dedup_array(macs);

	let raw_chains = (type(input.chains) == 'array') ? input.chains : [];
	let chains = [];
	for (let c in raw_chains) {
		let nc = normalize_chain(c);
		if (!nc)
			return { ok: false, error: sprintf('Invalid chain name: %s', '' + c) };
		push(chains, nc);
	}
	chains = dedup_array(chains);

	let comment = normalize_comment(input.comment ?? '');
	if (comment === null)
		return { ok: false, error: 'Invalid comment tag (allowed: letters, digits, _, ., -)' };

	if (require_nonempty) {
		if (length(macs) == 0)
			return { ok: false, error: 'At least one MAC address is required' };
		if (length(chains) == 0)
			return { ok: false, error: 'At least one nftables chain name is required' };
		if (length(comment) == 0)
			comment = 'default';
	}

	return {
		ok: true,
		config: {
			mode: mode,
			macs: macs,
			chains: chains,
			comment: comment
		}
	};
};

function to_array(val) {
	if (type(val) == 'array')
		return val;
	if (type(val) == 'string' && length(trim(val)) > 0)
		return [ val ];
	return [];
}

export function load_uci_config() {
	let ctx = cursor();
	ctx.load('ptb');
	let enabled = ctx.get('ptb', 'main', 'enabled') == '1';
	let mode = (ctx.get('ptb', 'main', 'mode') == 'whitelist') ? 'whitelist' : 'blacklist';
	let comment = ctx.get('ptb', 'main', 'comment') ?? 'default';
	let macs = [];
	for (let m in to_array(ctx.get('ptb', 'main', 'mac'))) {
		let nm = normalize_mac(m);
		if (nm)
			push(macs, nm);
	}
	let chains = [];
	for (let c in to_array(ctx.get('ptb', 'main', 'chain'))) {
		let nc = normalize_chain(c);
		if (nc)
			push(chains, nc);
	}
	return {
		enabled: enabled,
		config: {
			mode: mode,
			macs: dedup_array(macs),
			chains: dedup_array(chains),
			comment: (normalize_comment(comment) ?? 'default')
		}
	};
};

export function save_uci_config(cfg, enabled_flag) {
	let ctx = cursor();
	ctx.load('ptb');
	if (!ctx.get('ptb', 'main'))
		ctx.set('ptb', 'main', 'ptb');

	if (enabled_flag !== null)
		ctx.set('ptb', 'main', 'enabled', enabled_flag ? '1' : '0');

	ctx.set('ptb', 'main', 'mode', cfg.mode);
	ctx.set('ptb', 'main', 'comment', cfg.comment);

	if (length(cfg.macs) > 0)
		ctx.set('ptb', 'main', 'mac', cfg.macs);
	else
		ctx.delete('ptb', 'main', 'mac');

	if (length(cfg.chains) > 0)
		ctx.set('ptb', 'main', 'chain', cfg.chains);
	else
		ctx.delete('ptb', 'main', 'chain');

	ctx.commit('ptb');
};

function set_uci_enabled(enabled_flag) {
	let ctx = cursor();
	ctx.load('ptb');
	if (!ctx.get('ptb', 'main'))
		ctx.set('ptb', 'main', 'ptb');
	ctx.set('ptb', 'main', 'enabled', enabled_flag ? '1' : '0');
	ctx.commit('ptb');
}

export function inspect_fw4() {
	let fw4_available = (fs.stat('/sbin/fw4') !== null);
	let nft_bin = (fs.stat('/usr/sbin/nft') !== null || fs.stat('/sbin/nft') !== null);

	let ver_res = run_cmd('nft --version');
	let nft_version = ver_res.ok ? ver_res.output : '';

	let list_res = run_cmd('nft -j -a list table inet fw4');
	let existing_chains = [];
	let active_rules = [];
	let table_exists = list_res.ok;

	if (list_res.ok && length(list_res.output) > 0) {
		try {
			let parsed = json(list_res.output);
			let items = (parsed && type(parsed.nftables) == 'array') ? parsed.nftables : [];
			for (let item in items) {
				if (item.chain && item.chain.family == 'inet' && item.chain.table == 'fw4' && item.chain.name) {
					push(existing_chains, item.chain.name);
				} else if (item.rule && item.rule.family == 'inet' && item.rule.table == 'fw4') {
					let cmt = item.rule.comment;
					if (type(cmt) == 'string' && index(cmt, COMMENT_PREFIX) == 0) {
						push(active_rules, {
							chain: item.rule.chain,
							handle: item.rule.handle,
							comment: cmt,
							expr: item.rule.expr
						});
					}
				}
			}
		} catch (e) {
			table_exists = false;
		}
	}

	return {
		fw4_available: fw4_available || table_exists,
		nft_available: nft_bin || ver_res.ok,
		nft_version: nft_version,
		table_exists: table_exists,
		existing_chains: dedup_array(existing_chains),
		active_rules: active_rules
	};
};

function delete_all_rules() {
	let fw = inspect_fw4();
	let commands = [];
	let errors = [];

	for (let r in fw.active_rules) {
		let disp = sprintf('nft delete rule inet fw4 %s handle %d', r.chain, r.handle);
		push(commands, disp);
		let res = run_cmd(disp);
		if (!res.ok)
			push(errors, sprintf('%s -> %s', disp, res.output));
	}

	return {
		commands: commands,
		errors: errors,
		deleted_count: length(fw.active_rules)
	};
}

function insert_rules(cfg, chains) {
	let commands = [];
	let errors = [];
	let macs_expr = '{ ' + join(', ', cfg.macs) + ' }';
	let bw_part = (cfg.mode == 'whitelist') ? '!= ' : '';
	let full_comment = COMMENT_PREFIX + cfg.comment;

	for (let chain in chains) {
		let disp = sprintf(
			'nft insert rule inet fw4 %s ether saddr %s%s counter return comment "%s"',
			chain, bw_part, macs_expr, full_comment
		);
		let exec_cmd = sprintf(
			"nft insert rule inet fw4 %s ether saddr %s'%s' counter return comment '\"%s\"'",
			chain, bw_part, macs_expr, full_comment
		);
		push(commands, disp);
		let res = run_cmd(exec_cmd);
		if (!res.ok)
			push(errors, sprintf('%s -> %s', disp, res.output));
	}

	return {
		commands: commands,
		errors: errors
	};
}

function find_missing_chains(target_chains, existing_chains) {
	let exist_map = {};
	for (let c in existing_chains)
		exist_map[c] = true;
	let missing = [];
	let matched = [];
	for (let c in target_chains) {
		if (exists(exist_map, c))
			push(matched, c);
		else
			push(missing, c);
	}
	return { matched: matched, missing: missing };
}

export function op_save(input) {
	let v = validate_config(input, false);
	if (!v.ok)
		return { ok: false, error: v.error };

	save_uci_config(v.config, null);
	return {
		ok: true,
		saved_config: v.config
	};
};

export function op_enable(input) {
	let v = validate_config(input, true);
	if (!v.ok)
		return { ok: false, error: v.error };

	let cfg = v.config;
	let fw = inspect_fw4();
	if (!fw.table_exists)
		return { ok: false, error: 'nftables table "inet fw4" not found. Ensure firewall4 is running.' };

	let cmp = find_missing_chains(cfg.chains, fw.existing_chains);
	if (length(cmp.missing) > 0) {
		return {
			ok: false,
			error: sprintf('Target chain(s) not found in inet fw4: %s', join(', ', cmp.missing)),
			missing_chains: cmp.missing
		};
	}

	save_uci_config(cfg, true);

	let del_res = delete_all_rules();
	let ins_res = insert_rules(cfg, cfg.chains);
	let all_cmds = [ ...del_res.commands, ...ins_res.commands ];
	let all_errs = [ ...del_res.errors, ...ins_res.errors ];

	if (length(all_errs) > 0) {
		return {
			ok: false,
			error: join('; ', all_errs),
			commands: all_cmds
		};
	}

	let state = {
		active: true,
		applied_config: cfg,
		skipped_chains: [],
		commands: all_cmds,
		last_action: 'enable',
		timestamp: time()
	};
	write_state(state);

	return {
		ok: true,
		active: true,
		applied_config: cfg,
		commands: all_cmds
	};
};

export function op_update(input) {
	let v = validate_config(input, true);
	if (!v.ok)
		return { ok: false, error: v.error };

	let cfg = v.config;
	let fw = inspect_fw4();
	if (!fw.table_exists)
		return { ok: false, error: 'nftables table "inet fw4" not found. Ensure firewall4 is running.' };

	let cmp = find_missing_chains(cfg.chains, fw.existing_chains);
	if (length(cmp.missing) > 0) {
		return {
			ok: false,
			error: sprintf('Target chain(s) not found in inet fw4: %s', join(', ', cmp.missing)),
			missing_chains: cmp.missing
		};
	}

	save_uci_config(cfg, true);

	let del_res = delete_all_rules();
	let ins_res = insert_rules(cfg, cfg.chains);
	let all_cmds = [ ...del_res.commands, ...ins_res.commands ];
	let all_errs = [ ...del_res.errors, ...ins_res.errors ];

	if (length(all_errs) > 0) {
		return {
			ok: false,
			error: join('; ', all_errs),
			commands: all_cmds
		};
	}

	let state = {
		active: true,
		applied_config: cfg,
		skipped_chains: [],
		commands: all_cmds,
		last_action: 'update',
		timestamp: time()
	};
	write_state(state);

	return {
		ok: true,
		active: true,
		applied_config: cfg,
		commands: all_cmds
	};
};

export function op_disable(persist_uci) {
	if (persist_uci)
		set_uci_enabled(false);

	let del_res = delete_all_rules();
	let state = {
		active: false,
		applied_config: null,
		skipped_chains: [],
		commands: del_res.commands,
		last_action: persist_uci ? 'disable' : 'stop',
		timestamp: time()
	};
	write_state(state);

	if (length(del_res.errors) > 0) {
		return {
			ok: false,
			error: join('; ', del_res.errors),
			commands: del_res.commands
		};
	}

	return {
		ok: true,
		active: false,
		commands: del_res.commands
	};
};

export function op_recover() {
	let uci_data = load_uci_config();
	if (!uci_data.enabled) {
		return { ok: true, active: false, skipped: true, reason: 'disabled' };
	}

	let cfg = uci_data.config;
	if (length(cfg.macs) == 0 || length(cfg.chains) == 0) {
		write_state({
			active: false,
			applied_config: null,
			skipped_chains: cfg.chains,
			commands: [],
			last_action: 'recover_empty',
			timestamp: time()
		});
		return { ok: true, active: false, skipped: true, reason: 'empty_config' };
	}

	if (length(cfg.comment) == 0)
		cfg.comment = 'default';

	let fw = inspect_fw4();
	if (!fw.table_exists) {
		write_state({
			active: false,
			applied_config: null,
			skipped_chains: cfg.chains,
			commands: [],
			last_action: 'recover_no_fw4',
			timestamp: time()
		});
		return { ok: false, active: false, error: 'fw4 table not present' };
	}

	let cmp = find_missing_chains(cfg.chains, fw.existing_chains);
	if (length(cmp.matched) == 0) {
		write_state({
			active: false,
			applied_config: null,
			skipped_chains: cmp.missing,
			commands: [],
			last_action: 'recover_no_match',
			timestamp: time()
		});
		return {
			ok: true,
			active: false,
			matched_chains: [],
			skipped_chains: cmp.missing
		};
	}

	let del_res = delete_all_rules();
	let ins_res = insert_rules(cfg, cmp.matched);
	let all_cmds = [ ...del_res.commands, ...ins_res.commands ];

	let applied_cfg = {
		mode: cfg.mode,
		macs: cfg.macs,
		chains: cmp.matched,
		comment: cfg.comment
	};

	let ok = (length(del_res.errors) == 0 && length(ins_res.errors) == 0);
	write_state({
		active: ok,
		applied_config: ok ? applied_cfg : null,
		skipped_chains: cmp.missing,
		commands: all_cmds,
		last_action: 'recover',
		timestamp: time()
	});

	return {
		ok: ok,
		active: ok,
		matched_chains: cmp.matched,
		skipped_chains: cmp.missing,
		commands: all_cmds,
		error: ok ? null : join('; ', [ ...del_res.errors, ...ins_res.errors ])
	};
};

export function op_status() {
	let uci_data = load_uci_config();
	let state = read_state();
	let fw = inspect_fw4();

	let live_active = (length(fw.active_rules) > 0);
	let applied_config = null;

	if (live_active) {
		if (state && state.applied_config) {
			applied_config = state.applied_config;
		} else {
			let chains = [];
			let comment = 'default';
			for (let r in fw.active_rules) {
				push(chains, r.chain);
				if (type(r.comment) == 'string' && index(r.comment, COMMENT_PREFIX) == 0)
					comment = substr(r.comment, length(COMMENT_PREFIX));
			}
			applied_config = {
				mode: uci_data.config.mode,
				macs: uci_data.config.macs,
				chains: dedup_array(chains),
				comment: comment
			};
		}
	}

	return {
		active: live_active,
		uci_enabled: uci_data.enabled,
		saved_config: uci_data.config,
		applied_config: applied_config,
		active_rules_count: length(fw.active_rules),
		active_rules: fw.active_rules,
		existing_chains: fw.existing_chains,
		fw4_available: fw.fw4_available,
		nft_available: fw.nft_available,
		nft_version: fw.nft_version,
		commands: (state && type(state.commands) == 'array') ? state.commands : [],
		last_action: state ? (state.last_action ?? '') : '',
		last_timestamp: state ? (state.timestamp ?? 0) : 0,
		skipped_chains: (state && type(state.skipped_chains) == 'array') ? state.skipped_chains : []
	};
};

export function op_get_devices() {
	let map = {};

	let upsert = function(mac, label, ip, source, priority) {
		let nm = normalize_mac(mac);
		if (!nm)
			return;
		let clean_label = (type(label) == 'string') ? trim(label) : '';
		if (clean_label == '*')
			clean_label = '';
		let clean_ip = (type(ip) == 'string') ? trim(ip) : '';

		if (!exists(map, nm)) {
			map[nm] = {
				mac: nm,
				label: clean_label,
				ip: clean_ip,
				source: source,
				priority: priority
			};
			return;
		}

		let cur = map[nm];
		if (priority > cur.priority) {
			if (length(clean_label) > 0)
				cur.label = clean_label;
			if (length(clean_ip) > 0)
				cur.ip = clean_ip;
			cur.source = source;
			cur.priority = priority;
		} else {
			if (length(cur.label) == 0 && length(clean_label) > 0)
				cur.label = clean_label;
			if (length(cur.ip) == 0 && length(clean_ip) > 0)
				cur.ip = clean_ip;
		}
	};

	// 1. Static DHCP hosts from /etc/config/dhcp (highest priority: 30)
	let ctx = cursor();
	ctx.load('dhcp');
	ctx.foreach('dhcp', 'host', (s) => {
		let name = s.name || '';
		let ip = s.ip || '';
		if (type(s.mac) == 'array') {
			for (let m in s.mac)
				upsert(m, name, ip, 'static', 30);
		} else if (type(s.mac) == 'string') {
			for (let m in split(trim(s.mac), /\s+/))
				upsert(m, name, ip, 'static', 30);
		}
	});

	// 2. Active DHCP leases from /tmp/dhcp.leases (priority: 20)
	let leases = fs.readfile('/tmp/dhcp.leases');
	if (leases) {
		for (let line in split(leases, '\n')) {
			let cols = split(trim(line), /\s+/);
			if (length(cols) >= 4)
				upsert(cols[1], cols[3], cols[2], 'lease', 20);
		}
	}

	// 3. ARP table from /proc/net/arp (priority: 10)
	let arp = fs.readfile('/proc/net/arp');
	if (arp) {
		let lines = split(arp, '\n');
		for (let i = 1; i < length(lines); i++) {
			let cols = split(trim(lines[i]), /\s+/);
			if (length(cols) >= 4 && cols[3] != '00:00:00:00:00:00')
				upsert(cols[3], '', cols[0], 'arp', 10);
		}
	}

	let devices = [];
	for (let k in map) {
		let item = map[k];
		push(devices, {
			mac: item.mac,
			label: item.label || item.ip || '',
			ip: item.ip,
			source: item.source
		});
	}

	sort(devices, (a, b) => {
		let a_has = (length(a.label) > 0) ? 0 : 1;
		let b_has = (length(b.label) > 0) ? 0 : 1;
		if (a_has != b_has)
			return a_has - b_has;
		let la = lc(a.label || a.mac);
		let lb = lc(b.label || b.mac);
		return (la < lb) ? -1 : ((la > lb) ? 1 : 0);
	});

	return { devices: devices };
};
