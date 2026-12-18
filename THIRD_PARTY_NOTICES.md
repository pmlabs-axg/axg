# Third-Party Notices

AgentGW bundles or depends on the third-party components listed below. Each
component remains under its own license; the licenses listed here do not alter
the terms of the Apache License, Version 2.0 that applies to this project (see
`LICENSE`). Where a component ships its own license text, that text governs.

This file summarizes the components that are distributed in the AgentGW
repository, release package, and container image. It is not an exhaustive
verbatim copy of every license text; full texts are available from the
component sources and from the package metadata inside the container image.

## Upstream Projects

| Component | Version | License | License / Notice |
|-----------|---------|---------|------------------|
| AgentGateway (`src-agentgateway/`) | v1.4.0 (modified fork) | Apache-2.0 | `src-agentgateway/LICENSE`, `src-agentgateway/NOTICE` |

`src-agentgateway/` contains a modified copy of AgentGateway
(https://github.com/agentgateway/agentgateway), Copyright 2017 Solo.io, Inc.
The list of added, modified, and removed files is recorded in
`src-agentgateway/NOTICE`.

## Python Packages

Direct dependencies are declared in `requirements.x86.txt`:

| Package | License |
|---------|---------|
| PyMySQL | MIT |
| Flask | BSD-3-Clause |
| requests | Apache-2.0 |
| ruamel.yaml | MIT |
| PyYAML | MIT |
| python-dotenv | BSD-3-Clause |
| watchdog | Apache-2.0 |
| supervisor | BSD-derived (Repoze License) |

`supervisor` is installed by `Dockerfile.x86` (`pip3 install supervisor`) for
process supervision and is not listed in `requirements.x86.txt`; its license
text ships in the installed package (`supervisor/LICENSE.txt`).

Their transitive dependencies (for example Werkzeug, Jinja2, MarkupSafe, itsdangerous,
click, blinker, urllib3, certifi, charset-normalizer, idna, Packaging) are
installed from `requirements.x86.txt` at image build time and retain their own
licenses (BSD-3-Clause, MIT, Apache-2.0, PSF-2.0, MPL-2.0, etc.).

Regenerate the full list in the build environment with:

```bash
pip-licenses --format=markdown --with-license-file --output-file /tmp/python-licenses.md
```

## Bundled Python Runtime

| Component | Version | License | Notes |
|-----------|---------|---------|-------|
| Python | 3.11.9 | PSF License | Source tarball bundled at `lib/Python-3.11.9.tgz`; the license file is included at `Python-3.11.9/LICENSE` inside the tarball |

## Rust Crates

The Rust data plane under `src-agentgateway/` (crates and the Rust
workspace in `Cargo.toml`) depends on the
crates locked in `src-agentgateway/Cargo.lock`. Each crate is distributed under
the license stated in its own crate metadata (predominantly Apache-2.0 / MIT,
with some MPL-2.0, BSD, ISC, and Unicode-3.0 components). The lockfile is the
source of truth for the exact versions shipped.

Regenerate a license report with one of:

```bash
cargo deny list --manifest-path src-agentgateway/Cargo.toml
# or
cargo about generate --manifest-path src-agentgateway/Cargo.toml <template>
```

## Go Modules

The Go sources in `src-agentgateway/` (`controller/`, `common/`, `api/`, etc.)
are distributed as source only; the container image and release package do not
build or ship Go binaries. They use the modules declared in:

- `src-agentgateway/go.mod` (main module, including `controller/` and `common/`)
- `src-agentgateway/api/go.mod` (`github.com/agentgateway/agentgateway/api`)
- `src-agentgateway/tools/go.mod` (development tools, not shipped at runtime)

Each module's dependencies are locked in the corresponding `go.sum` and remain
under the licenses stated in their own module metadata (predominantly
Apache-2.0, MIT, BSD-3-Clause, and MPL-2.0). Regenerate a report in the Go
toolchain environment with:

```bash
cd src-agentgateway
go-licenses report ./... --ignore github.com/agentgateway/agentgateway
```

## JavaScript / npm Packages

The web console sources under `src-agentgateway/ui/` use the packages locked in
`src-agentgateway/ui/package-lock.json`. Direct dependencies are declared in
`src-agentgateway/ui/package.json`.

| Package | License |
|---------|---------|
| `@fontsource/fira-code`, `@fontsource/geist-sans` | OFL-1.1 |
| `@monaco-editor/react`, `monaco-editor`, `monaco-yaml` | MIT |
| `@number-flow/react` | MIT |
| `@radix-ui/react-tooltip` | MIT |
| `@tailwindcss/vite`, `tailwindcss` | MIT |
| `@tanstack/react-query`, `@tanstack/react-router` | MIT |
| `@xyflow/react` | MIT |
| `clsx` | MIT |
| `date-fns` | MIT |
| `js-yaml` | MIT |
| `lucide-react` | ISC |
| `react`, `react-dom` | MIT |
| `recharts` | MIT |
| `sonner` | MIT |
| `tailwind-merge` | MIT |
| `zod` | MIT |

Dev-time build tooling in `devDependencies` (including TypeScript, Vite,
Prettier, Playwright, ajv, json-schema-to-typescript, and `@types/*`) is used
to build the frontend and is not included in the runtime container; those
packages remain under their respective licenses (MIT, Apache-2.0, ISC).

Regenerate the complete list (including transitive packages) with:

```bash
cd src-agentgateway/ui
npx license-checker --production --format csv
```

## Container System Packages

The runtime image is built from `debian:11-slim` (`Dockerfile.x86`) and installs
distribution packages managed by Debian (mostly GPL-2.0 / LGPL-2.1 / BSD / MIT
family licenses). Main bundled components include:

| Component | License | Notes |
|-----------|---------|-------|
| Debian GNU/Linux base system | Various free-software licenses | See `/usr/share/doc/<package>/copyright` in the image |
| nginx | BSD-2-Clause | Reverse proxy on port 10001 |
| MariaDB Server / Client | GPL-2.0 | Embedded business database |
| curl, jq, procps, net-tools, vim, zstd, ca-certificates, libssl1.1, libsqlite3-0 | See package metadata | Runtime dependencies |

Build-time toolchains (Rust, Node.js 20, build headers) exist only in
multi-stage builder layers and are not redistributed in the final image.

## Maintaining This File

Update this file whenever `requirements.x86.txt`,
`src-agentgateway/Cargo.lock`, `src-agentgateway/go.mod` (and
`api/go.mod`, `tools/go.mod`), `src-agentgateway/ui/package-lock.json`,
`Dockerfile.x86`, or `lib/Python-3.11.9.tgz` change. When adding a new
dependency, add it to the appropriate section above and confirm its license is
compatible with Apache-2.0 distribution.
