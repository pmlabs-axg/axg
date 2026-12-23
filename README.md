# AXG

> **Website (User Manual & Downloads)**: https://axg.pmlabs.com.cn

AXG is an all-in-one AI Agent gateway shipped as a single Docker container. Built on top of
[AgentGateway](https://github.com/agentgateway/agentgateway) (Rust data plane), it adds a Python
control plane, a web console, agent registration and topology, API key management, and content
guardrails.

> For the security model, deployment assumptions, known limitations, and vulnerability reporting,
> see [SECURITY.md](SECURITY.md).

## Features

- **Multi-protocol access and conversion**: MCP and A2A ingress, with conversion between
  A2A / ANP / MCP.
- **Agent and MCP management**: agent registration, discovery, topology view, and MCP tool
  management.
- **Authentication and credentials**: API key issuance, revocation, and verification.
- **LLM routing and policies**: multi-model access, routing, and policy configuration.
- **Content guardrails**: request PII masking and LLM input/output safety checks.
- **Web console**: visual configuration and operations.
- **Observability**: admin, stats, and readiness endpoints.

## Architecture

supervisord starts the following processes inside one container:

| Process | Role | Port |
|---------|------|------|
| nginx | Web frontend (`/ui/`) and static assets | 10001 |
| agentgateway | Rust data plane gateway | admin 15000 / stats 15032 / readiness 15033 |
| register | Python control plane (registration and management API) | 50001 |
| guard | Request content (PII) masking webhook | 50010 (loopback by default) |
| llm-safety | LLM input/output safety check webhook | 50011 (loopback by default) |
| mariadb | Business database (inside the container) | 3306 |

Frontend assets are built during image build and are not tracked in version control.

## Quick Start

### Requirements

- Linux x86_64
- Docker (with network access to pull dependencies during image build)
- Bash

### Build from Source

```bash
# Build the image, package the release, and produce the deliverable archive:
#   release/agentgw-<version>-x86_64-<date>.tar.gz
./build_package.sh
```

`build_package.sh` runs `build.sh` (which runs `build-agentgw.sh` and
`build-release.sh`) and then packages `release/agentgw-<version>.tar.gz` into
the deliverable archive. The archive can also be built step by step:

```bash
./build-agentgw.sh   # Build the Docker image -> dist/agentgw-<version>.tar.gz
./build-release.sh   # Package the inner release -> release/agentgw-<version>.tar.gz
./build.sh           # build-agentgw.sh + build-release.sh
```

The frontend is compiled during image build; running `npm` manually is not required.
The version is read from the `VERSION` file at the repository root.

### Deploy

Extract the deliverable archive on the target server and run:

```bash
tar -xzf agentgw-<version>-x86_64-<date>.tar.gz
cd agentgw-<version>
sudo bash ./agentgw-manager.sh
# Choose 1) Install, confirm with y
```

Use `sudo bash ./agentgw-manager.sh` afterwards to start, stop, restart, check status, manage
configuration, or uninstall. The container runs with `--net=host`; data is persisted in the
`agentgw-data` and `agentgw-logs` volumes.

## Configuration

On first install, the install script generates `/opt/agentgw/src/init/.env` (mode `600`) with
defaults. You can also pre-create it from `src/init/.env.example` before installing.

| Variable | Default | Description |
|----------|---------|-------------|
| `AGENTGATEWAY_HOST` | empty | Public address of the gateway; may be left empty and configured later in `/ui/` |
| `MCP_AGENT_PORT` | `3000` | MCP agent binding port (legacy name `MCP_AGNET_PORT` is also accepted) |
| `GW_DOMAIN` | `beijing-dc` | serf node domain name |
| `GW_NODE_ADDR` | `2001:db8:1::1` | Deprecated placeholder; kept in `.env` for compatibility and no longer read |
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
| `src-agentgateway/` | AgentGateway source (Rust data plane and frontend) |
| `docker/` | Container configuration: `config.yaml`, `supervisord.conf`, `nginx-default.conf`, `entrypoint.sh`, `init-db.sh` |
| `agentgw-manager.sh` | Deployment and management script |
| `build_package.sh` | Build the deliverable release archive (`release/agentgw-<version>-x86_64-<date>.tar.gz`) |
| `build.sh`, `build-agentgw.sh`, `build-release.sh` | Lower-level image and release packaging scripts |
| `Dockerfile.x86`, `requirements.x86.txt` | Image build file and Python dependencies |
| `SECURITY.md` | Security policy and known limitations |
| `LICENSE`, `NOTICE` | Apache-2.0 license and project copyright notice |
| `THIRD_PARTY_NOTICES.md` | Third-party components and their licenses |

## License and Attribution

- This project is licensed under the Apache License 2.0; see the root `LICENSE` file.
- Copyright 2026 Purple Mountain Laboratories. See `NOTICE` for the project copyright
  notice and third-party attributions.
- `src-agentgateway/` is derived from upstream AgentGateway v1.4.0 with modifications. See
  `src-agentgateway/LICENSE` and `src-agentgateway/NOTICE` for the original license and the
  modification notice.

## Citation

If you use AXG in your research, please cite our [paper](https://arxiv.org/abs/2612.28070):

```bibtex
@article{shao2026axn,
  title={AXN: an agent interconnection and exchange network architecture},
  author={Shao, Zihao and Sun, Zhengjie and Chen, Juanjuan and Wang, Jiasen and Liu, Hui and Li, Chunfeng and Wang, Shuo and Huang, Tao and Xie, Renchao and Liu, Yunjie},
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
