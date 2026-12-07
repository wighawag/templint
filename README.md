# templint

Checks that a project template keeps its dev stack conventions, so that a project started from it does too. It is the maintainer's tool: run it on the template's repository, in its CI or before a release, rather than adding it to the template's dependencies, where every project started from the template would carry it.

```sh
npx -y templint@0.1        # or a global install, or pnpm dlx (see below)
```

## The checks

`templint` with no verb runs every check that applies to the repository: `ports` when it has a `dev/ports.env`, `panes` when it has a tracked `.kdl` layout.

| Command          | What it checks                                                                                                                                                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `templint ports` | `dev/ports.env` (the [localup](https://github.com/wighawag/localup) convention) declares every dev port the repository uses, once; every default kept outside [ldenv](https://github.com/wighawag/ldenv) still equals it; no fixed port localup could not move. |
| `templint panes` | every pane of every [zellij](https://zellij.dev/) layout runs through grun ([ghostrun](https://github.com/wighawag/ghostrun)), with no pnpm process left alive behind it, down the scripts it reaches; every `grun <script>` names a script that exists.        |

Each check's rules, and why, are written at the top of its source: [`src/ports.ts`](src/ports.ts) and [`src/panes.ts`](src/panes.ts).

### ports, in short

- `dev/ports.env` holds only `NAME=<integer>` lines, blank lines and `#` comments, a name once.
- A port-like name (`PORT_*` or `*_PORT`) used in a tracked `.env*` file, a `package.json` script, a compose file or service code is declared there; `E2E_*` names are an e2e harness's own and are left alone.
- Where ldenv resolves a declared name (a `.env` file, a script), it has no inline default (`${PORT_RPC:-8545}`, `@@{PORT_RPC:-8545}`), and no `.env` file defines it.
- A default kept outside ldenv (`env.PORT_X ?? 34005`, a compose `${PORT_X:-34005}`) equals the declared value.
- No fixed port: `--port <n>`, or a loopback URL's port (`localhost`, `127.0.0.1`, `0.0.0.0`, `[::1]`, `//:`), in a layout's pane, a script, a compose file or the dev `.env` files (`.env`, `.env.localhost`). A deliberate one is marked `dev-ports: fixed <reason>` in a comment on its line or the line above.
- ldenv forms that no longer mean what they say: 0.7's `@@X@:`, 0.9's `,` lists and `@@?` / `@@*` markers.

### panes, in short

A `pnpm run` stays alive for as long as its script runs (about 145 MB each, two for a root script that delegates to a package); grun sets up what pnpm would, then becomes the command. So a pane runs `grun <script>`, a root script delegates with `grun --filter ./pkg <script>`, a watcher re-runs with `grun <script>`, and a binary is called as itself. The check follows `ldenv` / `ldrun` (and their `~~` sequences), `as-soon`, `expand-vars` and `grun` down the scripts.

## Usage

```
templint [ports | panes] [--exclude <path>]...
```

- It checks the git repository holding the current directory, and only the files `git ls-files` lists.
- `--exclude <path>` leaves a file, or a folder and everything under it, out of the checks: a path from the current directory, or absolute. Repeatable.
- Exit status: `0` every check passed (one line per check on stdout), `1` a check found problems (one line each on stderr), `2` nothing to check, not in a git repository, a file it cannot read (a tracked `package.json` that is not JSON), or a usage error.

As a library: `checkPorts` and `checkPanes` take `{files, read}` (the tracked paths, `/`-separated, and a reader) and return the problem lines (they throw, naming the file, on a tracked `package.json` that is not JSON), so a test can run them on fixtures; `parsePortsFile` takes the text of a `dev/ports.env`.

## In a template's CI

A step that runs only in the template's own repository, not in a project made from it: guard it on a file only the template's repository has (here `.offshoot-omissions`, which [offshoot](https://github.com/wighawag/offshoot) leaves out of the projects it makes):

```yaml
- name: templint
  if: hashFiles('.offshoot-omissions') != ''
  run: npx -y templint@0.1
```

Inside a pnpm workspace, the first `pnpm dlx templint@<version>` of a version younger than pnpm's minimum release age adds it to the workspace's `minimumReleaseAgeExclude` (it edits `pnpm-workspace.yaml`); `npx -y templint@0.1`, or `pnpm dlx --config.minimum-release-age=0 templint@0.1`, leaves the checkout as it is.

## License

[AGPL-3.0-only](LICENSE)
