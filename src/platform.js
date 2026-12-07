import { which } from './exec.js';

const os = process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';

// How to install a tool, per platform. `all` is used when one answer fits everywhere.
const INSTALL = {
  node: { win: 'winget install OpenJS.NodeJS.LTS', mac: 'brew install node', linux: 'https://nodejs.org/en/download' },
  pnpm: { all: 'npm install -g pnpm' },
  yarn: { all: 'npm install -g yarn' },
  bun: { win: 'powershell -c "irm bun.sh/install.ps1 | iex"', all: 'curl -fsSL https://bun.sh/install | bash' },
  deno: { win: 'winget install DenoLand.Deno', mac: 'brew install deno', linux: 'curl -fsSL https://deno.land/install.sh | sh' },
  docker: { win: 'winget install Docker.DockerDesktop', mac: 'brew install --cask docker', linux: 'https://docs.docker.com/engine/install/' },
  python: { win: 'winget install Python.Python.3.12', mac: 'brew install python', linux: 'sudo apt install python3 python3-venv' },
  uv: { win: 'winget install astral-sh.uv', all: 'curl -LsSf https://astral.sh/uv/install.sh | sh' },
  poetry: { all: 'pipx install poetry' },
  pipenv: { all: 'pipx install pipenv' },
  pdm: { all: 'pipx install pdm' },
  'pre-commit': { all: 'pipx install pre-commit' },
  cargo: { win: 'winget install Rustlang.Rustup', all: "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh" },
  go: { win: 'winget install GoLang.Go', mac: 'brew install go', linux: 'https://go.dev/doc/install' },
  make: { win: 'winget install ezwinports.make', mac: 'xcode-select --install', linux: 'sudo apt install make' },
  just: { win: 'winget install Casey.Just', mac: 'brew install just', linux: 'cargo install just' },
  task: { win: 'winget install Task.Task', mac: 'brew install go-task', linux: 'https://taskfile.dev/installation/' },
  ruby: { win: 'winget install RubyInstallerTeam.Ruby.3.3', mac: 'brew install ruby', linux: 'sudo apt install ruby-full' },
  bundle: { all: 'gem install bundler' },
  php: { win: 'https://windows.php.net/download/', mac: 'brew install php', linux: 'sudo apt install php-cli' },
  composer: { win: 'https://getcomposer.org/download/', mac: 'brew install composer', linux: 'https://getcomposer.org/download/' },
  java: { win: 'winget install EclipseAdoptium.Temurin.21.JDK', mac: 'brew install openjdk', linux: 'sudo apt install default-jdk' },
  mvn: { win: 'winget install Apache.Maven', mac: 'brew install maven', linux: 'sudo apt install maven' },
  gradle: { win: 'winget install Gradle.Gradle', mac: 'brew install gradle', linux: 'https://gradle.org/install/' },
  terraform: { win: 'winget install Hashicorp.Terraform', mac: 'brew install terraform', linux: 'https://developer.hashicorp.com/terraform/install' },
  dotnet: { win: 'winget install Microsoft.DotNet.SDK.8', mac: 'brew install dotnet', linux: 'https://learn.microsoft.com/dotnet/core/install/linux' },
  cmake: { win: 'winget install Kitware.CMake', mac: 'brew install cmake', linux: 'sudo apt install cmake' },
  zig: { win: 'winget install zig.zig', mac: 'brew install zig', linux: 'https://ziglang.org/download/' },
  mix: { win: 'https://elixir-lang.org/install.html', mac: 'brew install elixir', linux: 'https://elixir-lang.org/install.html' },
  dart: { win: 'winget install Google.DartSDK', mac: 'brew install dart-sdk', linux: 'https://dart.dev/get-dart' },
  mise: { win: 'winget install jdx.mise', all: 'curl https://mise.run | sh' },
  'git-lfs': { win: 'winget install GitHub.GitLFS', mac: 'brew install git-lfs', linux: 'sudo apt install git-lfs' },
};

/** A one-line install instruction for `tool`, or null if we have none. */
export function installHint(tool) {
  const entry = INSTALL[tool];
  if (!entry) return null;
  return entry[os] ?? entry.all ?? null;
}

/** Instruction for switching to a specific Node.js version with whatever manager is present. */
export function nodeVersionHint(version) {
  const v = version ?? 'lts';
  if (which('fnm')) return `fnm install ${v} && fnm use ${v}`;
  if (which('volta')) return `volta install node@${v}`;
  if (which('mise')) return `mise use node@${v}`;
  if (which('asdf')) return `asdf install nodejs ${v}`;
  if (process.env.NVM_DIR || which('nvm')) return `nvm install ${v} && nvm use ${v}`;
  if (os === 'win') return `winget install CoreyButler.NVMforWindows, then: nvm install ${v} && nvm use ${v}`;
  return `install a version manager (https://github.com/Schniz/fnm), then: fnm install ${v}`;
}

export function pythonVersionHint(version) {
  const v = version ?? '3';
  if (which('uv')) return `uv python install ${v}`;
  if (which('pyenv')) return `pyenv install ${v} && pyenv local ${v}`;
  if (which('mise')) return `mise use python@${v}`;
  if (os === 'win') return `winget install Python.Python.${v.split('.').slice(0, 2).join('.')}`;
  if (os === 'mac') return `brew install python@${v.split('.').slice(0, 2).join('.')}`;
  return `install Python ${v} (https://www.python.org/downloads/ or pyenv)`;
}

export function startDockerHint() {
  if (os === 'linux') return 'sudo systemctl start docker';
  return 'Start Docker Desktop and wait until it is running';
}

export function whoUsesPortHint(port) {
  return os === 'win' ? `netstat -ano | findstr :${port}` : `lsof -i :${port}`;
}

export const platformName = os;
