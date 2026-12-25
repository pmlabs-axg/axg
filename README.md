<div align="center">

  <img src="docs/images/logo.png" alt="AXG" width="600"/>

  [![Docs](https://img.shields.io/badge/docs-Website-blue)](https://axg.pmlabs.com.cn)
  [![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
  [![Version](https://img.shields.io/badge/version-2.0.0-brightgreen.svg)](VERSION)

  [English](README.md) | [简体中文](README.zh-CN.md)

</div>

**An all-in-one AI Agent Gateway, shipped as a single Docker container.**

> Single container · Rust data plane · MCP / A2A / ANP conversion · Agent topology · Security guardrails

---

AXG is an all-in-one AI Agent gateway delivered as a single Docker container. Built on top of
Agentgateway (https://github.com/agentgateway/agentgateway), it adds a Python control plane, a web
console, agent registration and topology, API key management, and security guardrails.

> For the security model, deployment assumptions, known limitations, and vulnerability reporting,
> see [SECURITY.md](SECURITY.md).

## Core Features

### Gateway & Protocols

- **Multi-protocol access and conversion**: MCP, A2A, and ANP ingress, with protocol conversion between agents.
- **LLM management**: multi-model access, management, and policy configuration.

### Management & Security

- **Agent and MCP management**: agent registration, discovery, topology view, and MCP tool management.
- **Authentication and credentials**: API key issuance, revocation, and verification.
- **Security guardrails**: request PII masking and LLM input/output safety checks.
- **Web console**: visual configuration and operations.

## Web Console

<p align="center">
  <img src="docs/images/console.png" alt="AXG Web Console" width="900">
</p>

<p align="center">
  <img src="docs/images/topology.png" alt="AXG Topology View" width="900">
</p>

## Register an Agent

In the web console, go to **Agents → Agent Management** and click **Register Agent** to
register an MCP, A2A, or ANP agent with the gateway:

<p align="center">
  <img src="docs/images/register.png" alt="Register an Agent" width="900">
</p>

Fill in the form:

| Field | Description |
|-------|-------------|
| **Name** | Must follow the rules: lowercase letters, digits, `-` and `.`; cannot start or end with `-`; `+` and `_` are reserved separators for MCP. |
| **Service URL** | Reachable address of the agent service, e.g. `http://example.com:8080`. |
| **Type** | `MCP Agent`, `A2A Agent`, or `ANP Agent`. |
| **Authentication** | Authentication method for the agent, e.g. `No Auth` or API Key. |

Click **Confirm** to submit. AXG validates the fields, checks that the name and URL are not
already registered, and allocates a listening port. After registration the agent appears in the
list and shows up in the topology view.

## Architecture

<p align="center">
  <img src="docs/images/architecture.svg" alt="AXG Architecture" width="900">
</p>

Main processes and ports inside the container:

| Process | Role | Port |
|---------|------|------|
| nginx | Web frontend (`/ui/`) and static assets | 10001 |
| agentgateway | Rust data plane gateway | - |
| register | Python control plane (registration and management API) | - |
| guard | Request content (PII) masking webhook | - |
| llm-safety | LLM input/output safety check webhook | - |
| mariadb | Business database (inside the container) | - |

## Quick Start

### Requirements

- Linux x86_64
- Docker (with network access to pull dependencies during image build)
- Bash

### Build from Source

```bash
# Build the image, package the release, and produce the deliverable archive:
#   release/axg-<version>-x86_64-<date>.tar.gz
./build_package.sh
```

`build_package.sh` runs `build.sh` (which runs `build-axg.sh` and
`build-release.sh`), then copies and renames the intermediate package to the
deliverable archive and removes the intermediate one, so `release/` ends up with
only the architecture- and date-stamped archive plus its `.md5` checksum. The
archive can also be built step by step:

```bash
./build-axg.sh   # Build the Docker image -> dist/axg-<version>.tar.gz
./build-release.sh   # Package the inner release -> release/axg-<version>.tar.gz
./build.sh           # build-axg.sh + build-release.sh
```

Running `./build-release.sh` alone leaves the intermediate `release/axg-<version>.tar.gz` in
place; cleanup only happens in `build_package.sh`. The frontend is compiled during image build;
running `npm` manually is not required. The version is read from the `VERSION` file at the
repository root.

### Deploy

Extract the deliverable archive on the target server and run:

```bash
tar -xzf axg-<version>-x86_64-<date>.tar.gz
cd axg-<version>
sudo bash ./axg-manager.sh
# Choose 1) Install, confirm with y
```

Use `sudo bash ./axg-manager.sh` afterwards to start, stop, restart, check status, manage
configuration, or uninstall. The container runs with `--net=host`; data is persisted in the
`axg-data` and `axg-logs` volumes.

## Configuration

On first install, the install script generates `/opt/axg/src/init/.env` (mode `600`) with
defaults. You can also pre-create it from `src/init/.env.example` before installing.

| Variable | Default | Description |
|----------|---------|-------------|
| `AGENTGATEWAY_HOST` | empty | Public address of the gateway; may be left empty and configured later in `/ui/` |
| `MCP_AGENT_PORT` | `3000` | MCP agent binding port (legacy name `MCP_AGNET_PORT` is also accepted) |
| `GW_DOMAIN` | `beijing-dc` | Gateway domain name |
| `DB_PASSWORD` | random on install | Password for the in-container MariaDB account; stored with mode `600`, never commit it to the repository |

Process environment variables take precedence over values in `.env`. Restart the service after
changing `.env`.

## Endpoints

| Service | Address |
|---------|---------|
| Web console | `http://<server-ip>:10001/ui/` |
| Registration / management API | `http://<server-ip>:50001` |
| agentgateway admin | `http://<server-ip>:15000` |
| agentgateway stats | `http://<server-ip>:15032` |
| agentgateway readiness | `http://<server-ip>:15033` |
| PII masking webhook | `127.0.0.1:50010` (loopback only) |
| LLM safety check webhook | `127.0.0.1:50011` (loopback only) |

nginx (`10001`) forwards: `/ui/` to in-container static assets; `/agent-api/` and `/guard/` to the
control plane at `127.0.0.1:50001`; all other paths to `127.0.0.1:15000`.

> The management API (`/register/*`, `/guard/*`, `/topology/*`, and related endpoints) currently has
> no built-in authentication. Do not expose ports `50001` / `10001` directly to the public
> internet; see [SECURITY.md](SECURITY.md).

## Repository Layout

| Path | Description |
|------|-------------|
| `src/` | Python control plane source (auth / guard / init / register) |
| `src-agentgateway/` | Agentgateway source (https://github.com/agentgateway/agentgateway) |
| `docker/` | Container configuration: `config.yaml`, `supervisord.conf`, `nginx-default.conf`, `entrypoint.sh`, `init-db.sh` |
| `axg-manager.sh` | Deployment and management script |
| `build_package.sh` | Build the deliverable release archive (`release/axg-<version>-x86_64-<date>.tar.gz`) |
| `build.sh`, `build-axg.sh`, `build-release.sh` | Lower-level image and release packaging scripts |
| `Dockerfile.x86`, `requirements.x86.txt` | Image build file and Python dependencies |
| `SECURITY.md` | Security policy and known limitations |
| `LICENSE`, `NOTICE` | Apache-2.0 license and project copyright notice |
| `THIRD_PARTY_NOTICES.md` | Third-party components and their licenses |

## License and Attribution

- This project is licensed under the Apache License 2.0; see the root `LICENSE` file.
- Copyright 2026 Purple Mountain Laboratories. See `NOTICE` for the project copyright
  notice and third-party attributions.
- `src-agentgateway/` is derived from upstream Agentgateway v1.4.0 with modifications. See
  `src-agentgateway/LICENSE` and `src-agentgateway/NOTICE` for the original license and the
  modification notice.

## Citation

If you use AXG in your research, please cite our [paper](https://arxiv.org/abs/2612.28070):

```bibtex
@article{shao2026axn,
  title={AXN: an agent interconnection and exchange network architecture},
  author={Zihao Shao and Zhengjie Sun and Juanjuan Chen and Jiasen Wang and Hui Liu and Chunfeng Li and Shuo Wang and Tao Huang and Renchao Xie and Yunjie Liu},
  journal={arXiv preprint arXiv:2612.28070},
  year={2026}
}
```

## Contributing

Issues and pull requests are welcome. To report a security vulnerability, follow
[SECURITY.md](SECURITY.md) and do not open a public issue.

## Related Links

- Website (User Manual & Downloads): https://axg.pmlabs.com.cn
- Security reporting: [SECURITY.md](SECURITY.md)
