# templint: notes for agents

`templint` is a small Node CLI (bin `templint`) that checks a project template's dev stack conventions: `ports` (the `dev/ports.env` convention of localup and ldenv) and `panes` (zellij panes run through grun). It is the template maintainer's tool, never a dependency of a template: see README.

## Rules

- **Generic.** Nothing about one template or one tree of templates: a rule a particular repository needs is a command-line option (`--exclude`), not a path written in the code.
- **No runtime dependencies.** Node built-ins only.
- **Windows-safe.** Never spawn through a shell (`execFileSync('git', [...])`); build paths with `node:path`, and treat the tracked paths `git ls-files` gives as `/`-separated (`posix`).
- **A check is a pure function** of `{files, read}` (`src/files.ts`'s `Repo`), so its tests run on fixtures; only `src/cli.ts` and `src/files.ts` (`gitRoot`, `readRepo`, `fromRoot`) touch the disk and git.
- **Messages are a contract**: one line per problem, starting with the file (and line). Change one only with its test.

## Checks

```
pnpm install
pnpm format:check
pnpm typecheck
pnpm test        # builds dist/ first: test/cli.test.ts runs dist/cli.js on scratch git repositories
```

## Releases

Changesets: add a `.changeset/*.md` with the change; `release.yml` opens the Version PR on `main` and publishes on its merge (npm trusted publishing). Publishing and pushing need the maintainer's explicit go.
