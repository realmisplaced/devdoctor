# devdoctor

**Find out why a repo won't run on your machine, and fix it.**

You clone a project, run it, and it breaks: wrong Node version, a missing `.env` variable, Docker not running, dependencies never installed. `devdoctor` looks at the repository, works out what it needs, checks your machine against that, and tells you the exact command for every problem.

It needs no configuration and has no dependencies.

```sh
npx github:realmisplaced/devdoctor
```

```
 devdoctor v0.1.0 · broken-app

 Node.js
  ✔ Node 26.13.1 (satisfies ">=18")
  ✔ npm 11.20.0
  ✖ Dependencies are not installed (3 packages)
      → fix: npm install

 Tools
  ⚠ make is not installed (the project has a Makefile)
      → winget install ezwinports.make

 Environment
  ✖ .env is missing (.env.example shows what it should contain)
      → fix: devdoctor --fix  (Create .env from .env.example)

 Docker
  ✖ Docker is not installed (the project has a docker-compose.yml)
      → winget install Docker.DockerDesktop
  ✔ Ports for docker-compose.yml are free (5432, 6379)

 Project checks
  ✔ API port: port 3000 is free
  ⚠ Seed data: data/seed.json is missing
      → Download it from the team drive into data/
  ✔ git: git 2.56.0

 Python · ./api
  ✔ Python 3.11.9
  ⚠ No virtual environment found, so requirements.txt is probably not installed
      → fix: python -m venv .venv && .venv\Scripts\python -m pip install -r requirements.txt (in ./api)

 3 problems · 3 warnings · 6 passed · 184ms
 Run `devdoctor --fix` to fix 3 of them automatically.
```

Try it yourself on the half-set-up project in [`examples/broken-app`](examples/broken-app).

## What it does

- **Detects by itself.** It reads `package.json`, lockfiles, `.nvmrc`, `.env.example`, `docker-compose.yml`, `pyproject.toml`, `Cargo.toml`, `go.mod` and more. There is nothing to set up.
- **Names the fix.** Every problem comes with the command that solves it, adapted to your OS and to the version manager you have installed.
- **Fixes what is safe to fix.** `--fix` installs dependencies, creates `.env` from the example, adds missing variables, checks out submodules, and then checks again.
- **Speaks JSON.** `--json` gives CI jobs and AI coding agents a stable report, so they can repair their own environment instead of guessing.
- **Understands monorepos.** Folders such as `./frontend` and `./api` are checked as their own projects.
- **Is extensible.** Add project-specific checks in a small `devdoctor.yml`.

## Usage

```sh
devdoctor                  # check the current folder
devdoctor path/to/repo     # check another folder
devdoctor --fix            # apply automatic fixes, then check again
devdoctor --fix --dry-run  # only show what --fix would run
devdoctor --json           # machine-readable report
devdoctor --only node,env  # run only some checks or groups
devdoctor --skip docker    # leave some out
devdoctor --quiet          # show only problems and warnings
devdoctor --strict         # warnings also give a failing exit code
devdoctor init             # write a starter devdoctor.yml
```

Exit codes: `0` everything is fine, `1` problems were found, `2` devdoctor could not run (bad arguments or config).

To install it permanently instead of using `npx`:

```sh
npm install -g github:realmisplaced/devdoctor
```

## Built-in checks

| Group | Triggered by | What is checked |
|---|---|---|
| **Node.js** | `package.json` | Node version against `engines`, `.nvmrc`, `.node-version`, `.tool-versions`. The right package manager (npm, pnpm, yarn, bun) is installed. Every declared dependency is present in `node_modules` at a version that satisfies `package.json`. Conflicting lockfiles. |
| **Environment** | `.env.example`, `.env.sample`, `.env.template`, `.env.dist` | The real `.env` exists and defines every variable from the example. A `.env` committed to git. |
| **Docker** | `docker-compose.yml`, `compose.yaml`, `Dockerfile` | Docker is installed, the daemon is running, Compose is available, and the host ports in the compose file are not taken by another program. |
| **Python** | `pyproject.toml`, `requirements.txt`, `Pipfile`, `uv.lock`, `poetry.lock` | Python version against `requires-python` and `.python-version`. uv, Poetry, PDM or Pipenv is installed when the project uses it. A virtual environment exists. |
| **Rust** | `Cargo.toml` | cargo is installed; version against `rust-version` and `rust-toolchain`. |
| **Go** | `go.mod` | Go is installed and new enough for the `go` directive. |
| **Tools** | `Makefile`, `justfile`, `Taskfile.yml`, `Gemfile`, `composer.json`, `pom.xml`, `build.gradle`, `deno.json`, `*.tf`, `CMakeLists.txt`, `mix.exs`, ... | The tool the file belongs to is installed. Pinned versions from `.ruby-version`, `.terraform-version`, `.go-version`, `.tool-versions`. |
| **Git** | `.gitmodules`, `.gitattributes`, `.pre-commit-config.yaml`, `.husky/` | Submodules are checked out, Git LFS is installed, commit hooks are active. |

Each check has an id such as `node.dependencies` or `docker.ports` (shown by `--json`). Use a group name (`node`) or an id with `--only` and `--skip`.

## Configuration

Run `devdoctor init` or create a `devdoctor.yml` in the repository root:

```yaml
checks:
  - name: Database is reachable
    run: pg_isready -h localhost -p 5432
    fix: docker compose up -d db

  - name: API port
    port: 3000              # must be free; add "state: open" to require a listener

  - env: STRIPE_SECRET_KEY
    hint: Ask a teammate for the test key

  - command: terraform
    version: ">=1.5"

  - file: config/local.json
    fix: cp config/local.example.json config/local.json
    severity: warn

# Turn off built-in checks by id or group
skip:
  - docker.ports
```

Every check needs exactly one of `run`, `port`, `env`, `command` or `file`. Optional keys: `name`, `fix` (a command for `--fix`), `hint` (text shown with the problem) and `severity` (`error` or `warn`).

The file is read with a small built-in YAML reader that supports maps, lists, strings, numbers and `|` blocks. Anything else is reported as an error. `devdoctor.json` with the same structure works too.

## Safety

devdoctor is made to be run in a repository you just cloned and do not know yet, so it is careful about what it executes:

- **Built-in checks never run code from the repository.** They read files and call fixed commands such as `node --version` or `docker info`.
- **Commands in `devdoctor.yml` need your approval.** `run` checks and `fix` commands are skipped until you approve them, either at the interactive prompt or with `--trust`. Approval is stored for that exact file content, so any edit to the file asks again.
- **`--fix` only runs what the report shows.** Use `--fix --dry-run` to see the list first. Note that installing dependencies runs the package manager, which may execute install scripts of the packages, as it always does.
- Installing system software (Node, Docker, Python) is never done for you. devdoctor prints the command and leaves the decision to you.

## For CI

Fail a job early with a readable reason, and put the report in the job summary:

```yaml
- run: npx github:realmisplaced/devdoctor --format markdown >> "$GITHUB_STEP_SUMMARY"
```

## For AI coding agents

Agents lose time on the same environment problems as people. Add this to your `CLAUDE.md` or `AGENTS.md`:

```md
Before starting work, run `npx github:realmisplaced/devdoctor --json`.
If `ok` is false, run it again with `--fix`, then solve the remaining
checks using the `hint` and `fix.command` of each failed check.
```

The JSON report looks like this:

```json
{
  "devdoctor": "0.1.0",
  "ok": false,
  "summary": { "pass": 6, "fail": 3, "warn": 3, "skip": 0 },
  "checks": [
    {
      "id": "node.dependencies",
      "group": "Node.js",
      "dir": ".",
      "status": "fail",
      "title": "Dependencies are not installed (3 packages)",
      "details": [],
      "hint": null,
      "fix": { "description": "Install dependencies with npm", "command": "npm install", "cwd": "/path/to/repo", "auto": true }
    }
  ]
}
```

`status` is `pass`, `fail`, `warn` or `skip`. `fix.auto` tells whether `--fix` will apply it.

## Limits

- Sub-projects are found one level deep (`./frontend`, not `./apps/web`). Workspace packages are covered through the root install.
- For Python, devdoctor checks that an environment exists, not every installed package.
- Version ranges it cannot interpret (for example `lts/*` or git URLs) are skipped instead of guessed.

## Development

```sh
git clone https://github.com/realmisplaced/devdoctor
cd devdoctor
npm test
node bin/devdoctor.js examples/broken-app
```

There is no build step and no dependency. A detector is a function in [`src/detectors`](src/detectors) that looks at a folder and registers checks; adding one for your favorite ecosystem is a small pull request.

## License

MIT
