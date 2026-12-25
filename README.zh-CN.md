<div align="center">

  <img src="docs/images/logo.png" alt="AXG" width="600"/>

  [![Docs](https://img.shields.io/badge/docs-Website-blue)](https://axg.pmlabs.com.cn)
  [![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
  [![Version](https://img.shields.io/badge/version-2.0.0-brightgreen.svg)](VERSION)

  [English](README.md) | [简体中文](README.zh-CN.md)

</div>

**一体化 AI Agent 网关，单 Docker 容器开箱即用。**

> 单容器交付 · Rust 数据面 · MCP / A2A / ANP 协议转换 · Agent 拓扑 · 安全护栏

---

AXG 是一体化的 AI Agent 网关，以单个 Docker 容器交付。它基于
Agentgateway（https://github.com/agentgateway/agentgateway）构建，在此之上提供
Python 控制平面、Web 控制台、Agent 注册与拓扑、API Key 管理以及安全护栏。

> 安全模型、部署假设、已知限制及漏洞报告方式，请参阅 [SECURITY.md](SECURITY.md)。

## 核心特性

### 网关与协议

- **多协议接入与转换**：支持 MCP、A2A 和 ANP 接入，并支持智能体之间的协议转换。
- **大模型管理**：多模型接入、管理与策略配置。

### 管理与安全

- **Agent 与 MCP 管理**：Agent 注册、发现、拓扑视图以及 MCP 工具管理。
- **认证与凭证**：API Key 的签发、吊销与校验。
- **安全护栏**：请求 PII 脱敏，以及 LLM 输入/输出安全检查。
- **Web 控制台**：可视化配置与运维。

## 界面概览

<p align="center">
  <img src="docs/images/console.png" alt="AXG Web 控制台" width="900">
</p>

<p align="center">
  <img src="docs/images/topology.png" alt="AXG 拓扑视图" width="900">
</p>

## 智能体注册示意

在 Web 控制台进入 **智能体 → 智能体管理**，点击 **注册智能体**，即可将 MCP、A2A 或 ANP 智能体注册到网关：

<p align="center">
  <img src="docs/images/register.png" alt="注册智能体" width="900">
</p>

填写表单：

| 字段 | 说明 |
|------|------|
| **名称** | 须符合规则（小写字母、数字、`-` 和 `.`，不能以 `-` 开头或结尾；`+` 和 `_` 为 MCP 保留分隔符）。 |
| **服务地址** | 智能体服务的可访问地址，例如 `http://example.com:8080`。 |
| **类型** | `MCP Agent`、`A2A Agent` 或 `ANP Agent`。 |
| **认证方式** | 该智能体的认证方式，例如「无认证」或 API Key。 |

点击 **确认** 提交。AXG 会校验字段、检查名称和地址是否已被注册、分配监听端口。注册成功后，该智能体会出现在列表中，同时可在拓扑视图中看到。

## 架构

<p align="center">
  <img src="docs/images/architecture.svg" alt="AXG 架构图" width="900">
</p>

容器内主要进程及端口：

| 进程 | 作用 | 端口 |
|------|------|------|
| nginx | Web 前端（`/ui/`）与静态资源 | 10001 |
| agentgateway | Rust 数据平面网关 | - |
| register | Python 控制平面（注册与管理 API） | - |
| guard | 请求内容（PII）脱敏 webhook | - |
| llm-safety | LLM 输入/输出安全检查 webhook | - |
| mariadb | 业务数据库（容器内） | - |

## 快速开始

### 环境要求

- Linux x86_64
- Docker（构建镜像时需要联网拉取依赖）
- Bash

### 从源码构建

```bash
# 构建镜像、打包发布包并生成最终交付归档：
#   release/axg-<version>-x86_64-<date>.tar.gz
./build_package.sh
```

`build_package.sh` 会调用 `build.sh`（其内部依次调用 `build-axg.sh` 和
`build-release.sh`），再将中间包复制改名为交付归档并删除中间包，因此 `release/` 下最终只保留
带架构与日期的交付包及其 `.md5` 校验文件。也可以分步构建：

```bash
./build-axg.sh   # 构建 Docker 镜像 -> dist/axg-<version>.tar.gz
./build-release.sh   # 打包内部发布包 -> release/axg-<version>.tar.gz
./build.sh           # build-axg.sh + build-release.sh
```

单独执行 `./build-release.sh` 会保留中间包 `release/axg-<version>.tar.gz`；清理中间包只在
`build_package.sh` 中进行。前端在镜像构建时编译，无需手动执行 `npm`。版本号从仓库根目录的
`VERSION` 文件读取。

### 部署

在目标服务器上解压交付归档后运行：

```bash
tar -xzf axg-<version>-x86_64-<date>.tar.gz
cd axg-<version>
sudo bash ./axg-manager.sh
# 选择 1) Install，输入 y 确认
```

之后可使用 `sudo bash ./axg-manager.sh` 启动、停止、重启、查看状态、管理配置或卸载。
容器以 `--net=host` 运行，数据持久化在 `axg-data` 与 `axg-logs` 卷中。

## 配置

首次安装时，安装脚本会生成带默认值的 `/opt/axg/src/init/.env`（权限 `600`）。
也可以在安装前基于 `src/init/.env.example` 预先创建该文件。

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `AGENTGATEWAY_HOST` | 空 | 网关对外地址，可留空并在 `/ui/` 中后续配置 |
| `MCP_AGENT_PORT` | `3000` | MCP agent 绑定端口（旧名 `MCP_AGNET_PORT` 同样兼容） |
| `GW_DOMAIN` | `beijing-dc` | 网关域名 |
| `DB_PASSWORD` | 安装时随机生成 | 容器内 MariaDB 账号密码；以 `600` 权限保存，切勿提交到仓库 |

进程环境变量的优先级高于 `.env` 中的值。修改 `.env` 后需重启服务。

## 端点

| 服务 | 地址 |
|------|------|
| Web 控制台 | `http://<server-ip>:10001/ui/` |
| 注册 / 管理 API | `http://<server-ip>:50001` |
| agentgateway admin | `http://<server-ip>:15000` |
| agentgateway stats | `http://<server-ip>:15032` |
| agentgateway readiness | `http://<server-ip>:15033` |
| PII 脱敏 webhook | `127.0.0.1:50010`（仅本机回环） |
| LLM 安全检查 webhook | `127.0.0.1:50011`（仅本机回环） |

nginx（`10001`）转发规则：`/ui/` 指向容器内静态资源；`/agent-api/` 与 `/guard/` 指向
`127.0.0.1:50001` 的控制平面；其余路径指向 `127.0.0.1:15000`。

> 管理 API（`/register/*`、`/guard/*`、`/topology/*` 等相关端点）目前没有内置认证。
> 请勿将 `50001` / `10001` 端口直接暴露到公网；详见 [SECURITY.md](SECURITY.md)。

## 仓库结构

| 路径 | 说明 |
|------|------|
| `src/` | Python 控制平面源码（auth / guard / init / register） |
| `src-agentgateway/` | Agentgateway 源码（https://github.com/agentgateway/agentgateway） |
| `docker/` | 容器配置：`config.yaml`、`supervisord.conf`、`nginx-default.conf`、`entrypoint.sh`、`init-db.sh` |
| `axg-manager.sh` | 部署与管理脚本 |
| `build_package.sh` | 构建交付发布归档（`release/axg-<version>-x86_64-<date>.tar.gz`） |
| `build.sh`、`build-axg.sh`、`build-release.sh` | 底层镜像与发布包构建脚本 |
| `Dockerfile.x86`、`requirements.x86.txt` | 镜像构建文件与 Python 依赖 |
| `SECURITY.md` | 安全策略与已知限制 |
| `LICENSE`、`NOTICE` | Apache-2.0 许可证与项目版权声明 |
| `THIRD_PARTY_NOTICES.md` | 第三方组件及其许可证 |

## 许可证与归属

- 本项目采用 Apache License 2.0 许可证，详见根目录 `LICENSE` 文件。
- 版权所有 2026 紫金山实验室。项目版权声明与第三方归属详见 `NOTICE`。
- `src-agentgateway/` 衍生自上游 Agentgateway v1.4.0 并做了修改。原始许可证与修改说明详见
  `src-agentgateway/LICENSE` 和 `src-agentgateway/NOTICE`。

## 引用

如果您在研究中使用 AXG，请引用我们的[论文](https://arxiv.org/abs/2612.28070)：

```bibtex
@article{shao2026axn,
  title={AXN: an agent interconnection and exchange network architecture},
  author={Zihao Shao and Zhengjie Sun and Juanjuan Chen and Jiasen Wang and Hui Liu and Chunfeng Li and Shuo Wang and Tao Huang and Renchao Xie and Yunjie Liu},
  journal={arXiv preprint arXiv:2612.28070},
  year={2026}
}
```

## 贡献

欢迎提交 Issue 和 Pull Request。如需报告安全漏洞，请遵循 [SECURITY.md](SECURITY.md)，
不要公开提交 Issue。

## 相关链接

- 官网（用户手册与下载）：https://axg.pmlabs.com.cn
- 安全漏洞报告：[SECURITY.md](SECURITY.md)
