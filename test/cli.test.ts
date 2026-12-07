import {spawnSync} from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it} from 'vitest';

/**
 * The command, built (`pnpm test` builds first), run on scratch git
 * repositories: what it checks is what `git ls-files` lists.
 */
const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

const made: string[] = [];
afterEach(() => {
	for (const dir of made.splice(0)) rmSync(dir, {recursive: true, force: true});
});

function git(cwd: string, ...args: string[]): void {
	const done = spawnSync('git', args, {cwd, encoding: 'utf8'});
	if (done.status !== 0)
		throw new Error(`git ${args.join(' ')}: ${done.stderr}`);
}

/** A git repository holding `files`, every one of them added (tracked). */
function repo(
	files: Record<string, string>,
	untracked: Record<string, string> = {},
): string {
	const root = realpathSync.native(
		mkdtempSync(path.join(tmpdir(), 'templint-')),
	);
	made.push(root);
	git(root, 'init', '-q');
	const write = (entries: Record<string, string>) => {
		for (const [file, content] of Object.entries(entries)) {
			mkdirSync(path.dirname(path.join(root, file)), {recursive: true});
			writeFileSync(path.join(root, file), content);
		}
	};
	write(files);
	if (Object.keys(files).length > 0) git(root, 'add', '.');
	write(untracked);
	return root;
}

function templint(cwd: string, ...args: string[]) {
	const done = spawnSync(process.execPath, [CLI, ...args], {
		cwd,
		encoding: 'utf8',
	});
	return {status: done.status, stdout: done.stdout, stderr: done.stderr};
}

const PORTS = 'PORT_WEB=5173\n';
const PACKAGE = JSON.stringify({
	scripts: {'web:dev': 'ldenv vite dev --port @@PORT_WEB'},
});
const LAYOUT =
	'layout {\n\tpane name="web" command="grun" {\n\t\targs "web:dev"\n\t}\n}\n';
const CLEAN = {
	'dev/ports.env': PORTS,
	'package.json': PACKAGE,
	'dev/zellij.kdl': LAYOUT,
};

describe('templint', () => {
	it('runs every check that applies, and exits 0 when they pass', () => {
		const done = templint(repo(CLEAN));
		expect(done.stderr).toBe('');
		expect(done.status).toBe(0);
		expect(done.stdout).toBe(
			'dev/ports.env: every port name declared, every default equal\n' +
				'every dev pane runs through grun, with no pnpm left alive\n',
		);
	});

	it('runs panes alone where there is no dev/ports.env', () => {
		const done = templint(
			repo({'package.json': PACKAGE, 'zellij.kdl': LAYOUT}),
		);
		expect(done.status).toBe(0);
		expect(done.stdout).toBe(
			'every dev pane runs through grun, with no pnpm left alive\n',
		);
	});

	it('runs ports alone where there is no layout', () => {
		const done = templint(
			repo({'dev/ports.env': PORTS, 'package.json': PACKAGE}),
		);
		expect(done.status).toBe(0);
		expect(done.stdout).toBe(
			'dev/ports.env: every port name declared, every default equal\n',
		);
	});

	it('exits 1 with one line per problem, from every check', () => {
		const done = templint(
			repo({
				...CLEAN,
				'package.json': JSON.stringify({
					scripts: {
						'web:dev': 'pnpm --filter ./web dev',
						preview: 'vite preview --port 4173',
					},
				}),
			}),
		);
		expect(done.status).toBe(1);
		expect(done.stdout).toBe('');
		expect(done.stderr.trim().split('\n')).toEqual([
			expect.stringContaining('package.json: script preview: --port 4173'),
			expect.stringContaining(
				'dev/zellij.kdl:2: pane "web" -> #web:dev runs pnpm',
			),
		]);
	});

	it('exits 2 when nothing applies', () => {
		const done = templint(repo({'package.json': PACKAGE}));
		expect(done.status).toBe(2);
		expect(done.stderr).toContain('nothing to check');
	});

	it("exits 2 with git's own words when git refuses for another reason", () => {
		const dir = realpathSync.native(
			mkdtempSync(path.join(tmpdir(), 'templint-')),
		);
		made.push(dir);
		writeFileSync(path.join(dir, '.git'), 'nope\n');
		const done = templint(dir);
		expect(done.status).toBe(2);
		expect(done.stderr).toMatch(
			/^templint: cannot check: git rev-parse --show-toplevel: fatal: /,
		);
	});

	it('exits 2 outside a git repository', () => {
		const dir = realpathSync.native(
			mkdtempSync(path.join(tmpdir(), 'templint-')),
		);
		made.push(dir);
		const done = templint(dir);
		expect(done.status).toBe(2);
		expect(done.stderr).toContain('not in a git repository');
	});

	it('checks the whole repository from a folder inside it', () => {
		const root = repo({...CLEAN, 'web/package.json': '{}'});
		const done = templint(path.join(root, 'web'));
		expect(done.status).toBe(0);
		expect(done.stdout).toContain('dev/ports.env: every port name declared');
	});

	it('reads tracked files only, and skips a tracked file deleted from the checkout', () => {
		const root = repo(
			{...CLEAN, 'web/.env': 'X=http://127.0.0.1:9000\n'},
			{'web/.env.localhost': 'Y=http://127.0.0.1:9001\n'},
		);
		rmSync(path.join(root, 'web/.env'));
		expect(templint(root).status).toBe(0);
	});
});

describe('templint ports', () => {
	it('runs that check alone, and requires dev/ports.env', () => {
		const done = templint(
			repo({'package.json': PACKAGE, 'zellij.kdl': LAYOUT}),
			'ports',
		);
		expect(done.status).toBe(1);
		expect(done.stderr).toContain('dev/ports.env is missing');
	});

	it('leaves out what --exclude names, as often as it is given', () => {
		const root = repo({
			...CLEAN,
			'web/src/a.ts': 'env.A_PORT ?? 1;\n',
			'svc/b.ts': 'env.B_PORT ?? 1;\n',
		});
		expect(templint(root, 'ports').status).toBe(1);
		expect(
			templint(
				path.join(root, 'web'),
				'ports',
				'--exclude',
				'src',
				'--exclude',
				'../svc/b.ts',
			).status,
			'paths from the current directory',
		).toBe(0);
		expect(
			templint(
				root,
				'ports',
				'--exclude',
				path.join(root, 'web/src'),
				'--exclude',
				'svc',
			).status,
			'an absolute path',
		).toBe(0);
		const done = templint(
			root,
			'ports',
			'--exclude',
			'web/src/',
			'--exclude=svc/b.ts',
		);
		expect(done.stderr).toBe('');
		expect(done.status).toBe(0);
	});

	it.skipIf(process.platform === 'win32')(
		'takes an absolute path through a symlinked folder',
		() => {
			const root = repo({...CLEAN, 'web/src/a.ts': 'env.A_PORT ?? 1;\n'});
			const link = path.join(
				realpathSync.native(mkdtempSync(path.join(tmpdir(), 'templint-link-'))),
				'here',
			);
			made.push(path.dirname(link));
			symlinkSync(root, link);
			const done = templint(
				link,
				'ports',
				'--exclude',
				path.join(link, 'web/src'),
			);
			expect(done.stderr).toBe('');
			expect(done.status).toBe(0);
		},
	);

	it('takes a path whose folders do not exist, which leaves out nothing', () => {
		const root = repo({...CLEAN, 'web/src/a.ts': 'env.A_PORT ?? 1;\n'});
		expect(
			templint(root, 'ports', '--exclude', 'nope/deeper/x.ts').status,
		).toBe(1);
		expect(
			templint(root, 'ports', '--exclude', path.join(root, 'nope/x')).status,
		).toBe(1);
	});

	it('keeps --exclude paths inside the repository', () => {
		expect(templint(repo(CLEAN), 'ports', '--exclude', '.').status).toBe(2);
	});
});

describe('a repository it cannot read', () => {
	it('exits 2 from ports too, naming the file', () => {
		const done = templint(
			repo({'dev/ports.env': PORTS, 'web/package.json': '{nope'}),
			'ports',
		);
		expect(done.status).toBe(2);
		expect(done.stderr).toMatch(/^templint: cannot check: web\/package.json: /);
	});

	it('reads a package.json holding null as one with no scripts', () => {
		const done = templint(
			repo({
				'dev/ports.env': PORTS,
				'package.json': 'null',
				'zellij.kdl': LAYOUT,
			}),
		);
		expect(done.status).toBe(1);
		expect(done.stderr).toContain('no script "web:dev" in the root package');
	});

	it('exits 2 naming the file, not 1 as if it had found problems', () => {
		const done = templint(
			repo({'package.json': '{nope', 'zellij.kdl': LAYOUT}),
			'panes',
		);
		expect(done.status).toBe(2);
		expect(done.stderr).toMatch(/^templint: cannot check: package.json: /);
		expect(done.stderr).not.toContain('    at ');
	});
});

describe('templint panes', () => {
	it('runs that check alone, and passes with no layout', () => {
		const done = templint(
			repo({'dev/ports.env': 'nope\n', 'package.json': PACKAGE}),
			'panes',
		);
		expect(done.status).toBe(0);
		expect(done.stdout).toBe(
			'every dev pane runs through grun, with no pnpm left alive\n',
		);
	});
});

describe('the command line', () => {
	it('refuses an unknown verb or option, and --exclude without a path, with exit 2', () => {
		const root = repo(CLEAN);
		for (const args of [
			['check'],
			['--fast'],
			['ports', '--exclude'],
			['ports', 'panes'],
			['--exclude', '..'],
		]) {
			const done = templint(root, ...args);
			expect(done.status, args.join(' ')).toBe(2);
			expect(done.stderr, args.join(' ')).toContain('usage: templint');
		}
	});

	it('prints its usage on --help, with exit 0', () => {
		const done = templint(repo(CLEAN), '--help');
		expect(done.status).toBe(0);
		expect(done.stdout).toContain('usage: templint');
	});
});
