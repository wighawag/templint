import {describe, expect, it} from 'vitest';
import {excludeFiles} from '../src/files.js';

describe('--exclude', () => {
	const files = ['web/src/a.ts', 'web/srcx/b.ts', 'web/.env', 'dev/ports.env'];

	it('drops a folder given with a trailing slash, and only that folder', () => {
		expect(excludeFiles(files, ['web/src/'])).toEqual([
			'web/srcx/b.ts',
			'web/.env',
			'dev/ports.env',
		]);
	});

	it('drops a folder given without one, and a single file', () => {
		expect(excludeFiles(files, ['web/src', 'web/.env'])).toEqual([
			'web/srcx/b.ts',
			'dev/ports.env',
		]);
	});

	it('reads ./ in front and \\ as / (a Windows path)', () => {
		expect(excludeFiles(files, ['./web\\src'])).toEqual([
			'web/srcx/b.ts',
			'web/.env',
			'dev/ports.env',
		]);
	});

	it('keeps everything with no exclusion', () => {
		expect(excludeFiles(files, [])).toEqual(files);
	});
});
