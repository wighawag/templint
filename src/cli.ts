#!/usr/bin/env node
import {excludeFiles, fromRoot, gitRoot, readRepo, type Repo} from './files.js';
import {checkPanes} from './panes.js';
import {checkPorts, PORTS_FILE} from './ports.js';

const USAGE = `usage: templint [ports | panes] [--exclude <path>]...

  (no verb)   run every check that applies: ports where there is a ${PORTS_FILE}, panes where there is a .kdl layout
  ports       every dev port declared once in ${PORTS_FILE}, every default kept outside ldenv equal to it, no fixed port
  panes       every zellij pane runs through grun, with no pnpm process left alive behind it

  --exclude <path>  leave a tracked file, or a folder and everything under it, out of the checks
                    (a path from the current directory, or absolute; repeatable)

It checks the git repository holding the current directory, its tracked files only.
Exit status: 0 every check passed, 1 a check found problems (one line each on stderr),
2 nothing to check, not in a git repository, a file it cannot read, or a usage error.`;

type Check = 'ports' | 'panes';

const PASSED: Record<Check, string> = {
	ports: `${PORTS_FILE}: every port name declared, every default equal`,
	panes: 'every dev pane runs through grun, with no pnpm left alive',
};

const RUN: Record<Check, (repo: Repo) => string[]> = {
	ports: checkPorts,
	panes: checkPanes,
};

class UsageError extends Error {}

function parse(argv: string[]): {
	verb?: Check;
	exclude: string[];
	help: boolean;
} {
	let verb: Check | undefined;
	const exclude: string[] = [];
	let help = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--help' || arg === '-h') help = true;
		else if (arg === '--exclude') {
			const value = argv[++i];
			if (value === undefined || value === '')
				throw new UsageError('--exclude needs a path');
			exclude.push(value);
		} else if (arg.startsWith('--exclude=')) {
			const value = arg.slice('--exclude='.length);
			if (value === '') throw new UsageError('--exclude needs a path');
			exclude.push(value);
		} else if ((arg === 'ports' || arg === 'panes') && verb === undefined)
			verb = arg;
		else throw new UsageError(`unexpected argument ${arg}`);
	}
	return {verb, exclude, help};
}

export function main(argv: string[], cwd: string): number {
	const usage = (message: string) => {
		process.stderr.write(`templint: ${message}\n\n${USAGE}\n`);
		return 2;
	};
	let args;
	try {
		args = parse(argv);
	} catch (error) {
		return usage((error as Error).message);
	}
	if (args.help) {
		process.stdout.write(`${USAGE}\n`);
		return 0;
	}
	try {
		const root = gitRoot(cwd);
		if (root === undefined) {
			process.stderr.write(
				`templint: not in a git repository (${cwd}); it checks a repository's tracked files\n`,
			);
			return 2;
		}
		const exclude: string[] = [];
		for (const path of args.exclude) {
			const inside = fromRoot(root, cwd, path);
			if (inside === undefined)
				return usage(
					`--exclude ${path} is outside the repository (${root}), or the whole of it`,
				);
			exclude.push(inside);
		}
		const repo = readRepo(root);
		const files = excludeFiles(repo.files, exclude);
		const checked: Repo = {files, read: repo.read};
		let checks: Check[];
		if (args.verb) checks = [args.verb];
		else {
			checks = [];
			if (files.includes(PORTS_FILE)) checks.push('ports');
			if (files.some((file) => file.endsWith('.kdl'))) checks.push('panes');
			if (checks.length === 0) {
				process.stderr.write(
					`templint: nothing to check in ${root}: no ${PORTS_FILE} and no .kdl layout\n`,
				);
				return 2;
			}
		}
		const problems: string[] = [];
		const passed: string[] = [];
		for (const check of checks) {
			const found = RUN[check](checked);
			if (found.length === 0) passed.push(PASSED[check]);
			problems.push(...found);
		}
		if (problems.length > 0) {
			for (const problem of problems) process.stderr.write(`${problem}\n`);
			return 1;
		}
		for (const line of passed) process.stdout.write(`${line}\n`);
		return 0;
	} catch (error) {
		process.stderr.write(
			`templint: cannot check: ${(error as Error).message}\n`,
		);
		return 2;
	}
}

process.exitCode = main(process.argv.slice(2), process.cwd());
