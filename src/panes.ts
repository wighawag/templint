/**
 * `templint panes`: does every pane of the dev stack run through grun, with no
 * pnpm process left alive behind it?
 *
 * ## Why grun
 *
 * `pnpm run <script>` keeps a Node process (about 145 MB RSS, and pnpm 11 adds
 * two `sh` of its own) alive for as long as the script runs, and a root script
 * that delegates to a package (`pnpm run --filter ./contracts node:local`)
 * keeps two. With a dozen long-running panes that is most of the stack's idle
 * memory. grun ([ghostrun](https://github.com/wighawag/ghostrun)) sets up what
 * pnpm would (PATH, the `npm_package_*` variables, pre and post scripts), then
 * replaces itself with the script's command. It rewrites nothing inside a
 * script: a `pnpm` in a script line runs real pnpm, so a root script that
 * delegates to a package is written with grun
 * (`grun --filter ./contracts node:local`). A watcher's re-run
 * (`as-soon ... grun compile`) also starts in a tenth of the time.
 *
 * ## What it reports
 *
 * For every pane of every tracked `.kdl` layout (its folder is the nearest
 * folder up with a `package.json`, so `zellij.kdl` and `dev/zellij.kdl` run at
 * the root and a package's own layout, such as `contracts/zellij.kdl`, in that
 * package):
 *
 *   - a pane whose command is `pnpm`, or whose `ldrun` / `bash -c` command
 *     line starts pnpm;
 *   - in the scripts a pane reaches through grun, followed down (through
 *     `ldenv` / `ldrun` and their `~~` sequences, `as-soon`'s command,
 *     `expand-vars`, and each `grun <script>`), any pnpm: as the long-lived
 *     command (`ldenv ... pnpm as-soon`), a delegation (`pnpm --filter
 *     ./contracts node:local`, which becomes `grun --filter ./contracts
 *     node:local`), a watcher's re-run (`as-soon ... pnpm compile`, which
 *     becomes `grun compile`) or in front of a binary
 *     (`expand-vars pnpm tsc`: inside a script the package's
 *     `node_modules/.bin` is already in PATH, so the binary runs as is);
 *   - a `grun <script>` naming no script of its package.
 *
 * `grun` itself comes from the root's `node_modules/.bin` (`ghostrun`, a root
 * devDependency), which `pnpm start` puts in the panes' PATH (pnpm or grun put
 * it in every script's). A package whose own scripts run grun (a watcher's
 * re-run) declares `ghostrun` too.
 */
import {posix} from 'node:path';
import type {Repo} from './files.js';

/** A pane of a zellij layout. */
export type Pane = {
	name: string;
	command: string;
	args: string[];
	line: number;
};

/** ldenv / ldrun options that take a value. */
const LDENV_VALUE_OPTIONS = new Set([
	'-d',
	'-m',
	'-n',
	'-f',
	'-p',
	'-P',
	'--mode',
	'--default-mode',
	'--prefix',
	'--folder',
	'--env-file',
]);

const MAX_DEPTH = 16;

/**
 * Splits a shell line into commands (`&&`, `||`, `;`, `|`), each a list of
 * words with their quotes removed. ldenv's `~~` is a word here: it is a
 * sequence only for ldenv and ldrun, which split their own arguments on it.
 * @param line
 * @returns {string[][]}
 */
export function commands(line: string): string[][] {
	const out: string[][] = [[]];
	let word = '';
	let inWord = false;
	let i = 0;
	const end = () => {
		if (inWord) out[out.length - 1].push(word);
		word = '';
		inWord = false;
	};
	while (i < line.length) {
		const c = line[i];
		if (c === "'" || c === '"') {
			const close = line.indexOf(c, i + 1);
			const stop = close < 0 ? line.length : close;
			word += line.slice(i + 1, stop);
			inWord = true;
			i = stop + 1;
		} else if (c === '\\' && i + 1 < line.length) {
			word += line[i + 1];
			inWord = true;
			i += 2;
		} else if (/\s/.test(c)) {
			end();
			i++;
		} else {
			const op = ['&&', '||', ';', '|'].find((o) => line.startsWith(o, i));
			if (op) {
				end();
				out.push([]);
				i += op.length;
			} else {
				word += c;
				inWord = true;
				i++;
			}
		}
	}
	end();
	return out.filter((words) => words.length > 0);
}

/**
 * The panes of a zellij layout: name, command, arguments and line.
 * @param text
 * @returns {{name: string, command: string, args: string[], line: number}[]}
 */
export function panes(text: string): Pane[] {
	const lines = text.split('\n');
	const found: Pane[] = [];
	lines.forEach((line, index) => {
		// a `//` line or a `/-` node is commented out in KDL
		if (/^\s*(\/\/|\/-)/.test(line)) return;
		const command = /\bpane\b[^{]*\bcommand="([^"]*)"/.exec(line);
		if (!command) return;
		const name = /\bname="([^"]*)"/.exec(line)?.[1] ?? '';
		let args: string[] = [];
		for (let j = index + 1; j < lines.length; j++) {
			if (/^\s*args\b/.test(lines[j])) {
				args = [...lines[j].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) =>
					m[1].replace(/\\(.)/g, '$1'),
				);
				break;
			}
			if (/\bpane\b|^\s*}/.test(lines[j])) break;
		}
		found.push({name, command: command[1], args, line: index + 1});
	});
	return found;
}

/**
 * The problems of `repo`'s panes, one line each. Throws, naming the file, on a
 * `package.json` that is not JSON: a check that cannot read the repository has
 * not passed it.
 */
export function checkPanes({files, read}: Repo): string[] {
	const packages = new Map<string, Record<string, string>>();
	for (const file of files) {
		if (file !== 'package.json' && !file.endsWith('/package.json')) continue;
		if (file.split('/').includes('node_modules')) continue;
		const dir = posix.dirname(file) === '.' ? '' : posix.dirname(file);
		let manifest;
		try {
			manifest = JSON.parse(read(file));
		} catch (error) {
			throw new Error(`${file}: ${(error as Error).message}`);
		}
		packages.set(dir, manifest?.scripts ?? {});
	}
	const label = (dir: string) => (dir === '' ? 'the root package' : dir);
	const packageOf = (dir: string): string => {
		let at = dir;
		for (;;) {
			if (packages.has(at)) return at;
			if (at === '') return '';
			at = posix.dirname(at) === '.' ? '' : posix.dirname(at);
		}
	};
	const resolve = (from: string, path: string): string => {
		const joined = posix.normalize(posix.join(from === '' ? '.' : from, path));
		return joined === '.' ? '' : joined.replace(/\/$/, '');
	};

	const problems: string[] = [];

	const checkLine = (
		line: string,
		pkg: string,
		where: string,
		depth: number,
	): void => {
		if (depth > MAX_DEPTH) return;
		for (const words of commands(line)) checkCommand(words, pkg, where, depth);
	};

	const runScript = (
		pkg: string,
		script: string,
		where: string,
		depth: number,
	): void => {
		const line = packages.get(pkg)?.[script];
		if (line === undefined) {
			problems.push(`${where}: no script "${script}" in ${label(pkg)}`);
			return;
		}
		checkLine(line, pkg, `${where} -> ${pkg}#${script}`, depth + 1);
	};

	const checkCommand = (
		words: string[],
		pkg: string,
		where: string,
		depth: number,
	): void => {
		let i = 0;
		while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++;
		const rest = words.slice(i);
		const [first] = rest;
		if (first === undefined) return;
		if (first === 'pnpm') {
			problems.push(
				`${where} runs pnpm (\`${rest.join(' ')}\`): use grun <script>, or the binary itself`,
			);
			return;
		}
		if (first === 'grun' || first === 'ghostrun') {
			let j = 1;
			let target = pkg;
			if (['-C', '--dir', '--filter'].includes(rest[j])) {
				target = resolve(pkg, rest[j + 1] ?? '.');
				j += 2;
			}
			if (rest[j] === undefined) return;
			runScript(target, rest[j], where, depth);
			return;
		}
		if (first === 'ldenv' || first === 'ldrun') {
			let j = 1;
			while (j < rest.length) {
				if (LDENV_VALUE_OPTIONS.has(rest[j])) j += 2;
				else if (
					rest[j].startsWith('-') ||
					/^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[j])
				)
					j++;
				else break;
			}
			const sequence: string[][] = [[]];
			for (const word of rest.slice(j)) {
				if (word === '~~') sequence.push([]);
				else sequence[sequence.length - 1].push(word);
			}
			for (const part of sequence) checkCommand(part, pkg, where, depth);
			return;
		}
		if (first === 'as-soon') {
			let j = 1;
			while (j < rest.length && rest[j].startsWith('-'))
				j += rest[j] === '-w' ? 2 : 1;
			checkCommand(rest.slice(j), pkg, where, depth);
			return;
		}
		if (first === 'expand-vars') checkCommand(rest.slice(1), pkg, where, depth);
	};

	for (const file of files) {
		if (!file.endsWith('.kdl')) continue;
		const pkg = packageOf(
			posix.dirname(file) === '.' ? '' : posix.dirname(file),
		);
		for (const pane of panes(read(file))) {
			const where = `${file}:${pane.line}: pane "${pane.name}"`;
			if (pane.command === 'pnpm') {
				problems.push(
					`${where} runs pnpm (\`pnpm ${pane.args.join(' ')}\`): use grun`,
				);
			} else if (pane.command === 'bash' || pane.command === 'sh') {
				const at = pane.args.indexOf('-c');
				if (at >= 0 && pane.args[at + 1] !== undefined) {
					for (const words of commands(pane.args[at + 1])) {
						if (words[0] === 'pnpm') {
							problems.push(
								`${where} runs pnpm (\`${words.join(' ')}\`): use grun`,
							);
						} else checkCommand(words, pkg, where, 0);
					}
				}
			} else if (pane.command === 'ldrun' && pane.args[0] === 'pnpm') {
				problems.push(
					`${where} runs pnpm (\`ldrun ${pane.args.join(' ')}\`): use grun`,
				);
			} else {
				checkCommand([pane.command, ...pane.args], pkg, where, 0);
			}
		}
	}
	return problems;
}
