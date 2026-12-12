# MIEnchating New API

本项目基于 [QuantumNous/new-api](https://github.com/QuantumNous/new-api) 进行二次开发，保留上游的网关、用户、计费、渠道和模型管理能力，并独立维护本项目的功能、部署配置和生产镜像。

- 项目官网 [https://yunmian.tech](https://yunmian.tech)
- 项目仓库：[MIEnchating/new-api](https://github.com/MIEnchating/new-api)
- 生产镜像：`mienvirtuoso/new-api:latest`
- 技术栈：Go、React、Bun、Rsbuild
- 默认后端端口：`3000`
- 生产基础服务：PostgreSQL、Redis、Nginx Proxy Manager

本项目的生产环境只运行当前仓库构建的二开版本，不使用上游 `calciumion/new-api` 镜像。

**An AI gateway for models, applications, and agents**

## 本项目功能

除上游能力外，本项目重点维护以下功能：

- 渠道路由、同渠道重试、渠道冷却和渠道亲和性。
- API Key 多分组路由、分组冷却、分组亲和性和按分组启停。
- 普通用户与管理员日志字段隔离，上游请求 ID 链路记录。
- 分组缓存监控、缓存显示顺序和官方服务状态监控。
- 用户账单历史、管理员订单历史、充值统计和开票标记。
- CC Switch 模型与用量查询配置导入。
- 多域名 OAuth、共享会话 Cookie 和固定 `SESSION_SECRET`。
- 自定义错误返回、渠道管理权限和操作审计。

## 上游项目

以下链接用于保留上游项目来源与参考信息；本项目的生产部署仍使用本仓库构建的二开镜像。

<p align="center">
  <a href="https://raw.githubusercontent.com/Calcium-Ion/new-api/main/LICENSE">
    <img src="https://img.shields.io/github/license/Calcium-Ion/new-api?color=brightgreen" alt="license">
  </a><!--
  --><a href="https://github.com/Calcium-Ion/new-api/releases/latest">
    <img src="https://img.shields.io/github/v/release/Calcium-Ion/new-api?color=brightgreen&include_prereleases" alt="release">
  </a><!--
  --><a href="https://hub.docker.com/r/CalciumIon/new-api">
    <img src="https://img.shields.io/badge/docker-dockerHub-blue" alt="docker">
  </a>
  <a href="https://atomgit.com/QuantumNous/new-api" target="_blank">
    <img alt="AtomGit G-Star" src="https://atomgit.com/QuantumNous/new-api/star/badge.svg"/>
  </a>
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/20180" target="_blank">
    <img src="https://trendshift.io/api/badge/repositories/20180" alt="QuantumNous%2Fnew-api | Trendshift" style="width: 250px; height: 55px;" width="250" height="55"/>
  </a>
  <br>
  <a href="https://hellogithub.com/repository/QuantumNous/new-api" target="_blank">
    <img src="https://api.hellogithub.com/v1/widgets/recommend.svg?rid=539ac4217e69431684ad4a0bab768811&claim_uid=tbFPfKIDHpc4TzR" alt="Featured｜HelloGitHub" style="width: 250px; height: 54px;" width="250" height="54" />
  </a><!--
  -->
  <a href="https://atomgit.com/QuantumNous/new-api" target="_blank">
    <img alt="AtomGit G-Star" src="https://atomgit.com/QuantumNous/new-api/star/new_badge.svg" width="250" height="55" />
  </a>
</p>

<p align="center">
  <a href="#screenshots">Screenshots</a> •
  <a href="#capabilities">Capabilities</a> •
  <a href="#quick-start">Quick start</a> •
  <a href="#deployment">Deployment</a> •
  <a href="#development">Development</a> •
  <a href="#documentation">Documentation</a>
</p>

## 本地开发

调试阶段使用宿主机 Go 后端和 Bun/Rsbuild 前端，不启动 New API 应用容器：

```text
Go backend:  http://127.0.0.1:3000
Bun frontend: http://127.0.0.1:3002
```

前端开发服务器会把 `/api`、`/mj` 和 `/pg` 代理到 Go 后端。修改 `web/src` 后会自动热更新；只有修改 Go 代码才需要重启后端。

```bash
scripts/dev-local.sh start
scripts/dev-local.sh status
scripts/dev-local.sh restart-backend
scripts/dev-local.sh restart
scripts/dev-local.sh stop
```

日志位于：

```text
dev-logs/backend-console.log
dev-logs/frontend-console.log
```

开发脚本读取项目根目录 `.env`。当前开发数据库和 Redis 通过宿主机端口连接 `/root/newapi` 编排中的服务：

```text
PostgreSQL: 127.0.0.1:5432
Redis:      127.0.0.1:6379
```

## 开发依赖

- Go 1.25 或更高版本
- Bun
- 可访问的 PostgreSQL 和 Redis

以下为上游项目功能与通用部署参考；本项目生产环境仍以后文的二开架构、镜像和 Compose 配置为准。

---

## 📝 Project Description

New API is a self-hosted AI gateway for applications, agents, and teams. Connect upstream model services, expose a consistent API to your clients, and manage routing, access, usage, and costs in one place.

Use it to share authorized model access across a team, switch providers without configuring every client again, or operate a private multi-model service with a web console. Upstreams include OpenAI, Anthropic, Google Gemini, Azure OpenAI, AWS Bedrock, Vertex AI, DeepSeek, Qwen, and other compatible services.

> [!IMPORTANT]
> - This project is intended solely for lawful and authorized AI API gateway, organization-level authentication, multi-model management, usage analytics, cost accounting, and private deployment scenarios.
> - Users must lawfully obtain upstream API keys, accounts, model services, and interface permissions, and must comply with upstream terms of service and applicable laws and regulations.
> - Users should ensure their use complies with upstream terms of service and applicable laws and regulations.
> - When providing generative AI services to the public, users should comply with applicable regulatory requirements and fulfill all filing, licensing, content safety, real-name verification, log retention, tax, and upstream authorization obligations required by their jurisdiction.

<!-- -->

> [!WARNING]
> When operating this project as a public generative AI service or API resale service, users should first complete all required filing, licensing, content safety, real-name verification, log retention, tax, payment, and upstream authorization obligations.

---

<a id="screenshots"></a>

## Screenshots

Accounts, channels, plugin installation states, usage, prices, and costs shown below are simulated data. The marketplace displays the official plugin catalog. Click an image to view it at full size.

| Usage dashboard | Plugin marketplace |
| --- | --- |
| [![Usage dashboard with simulated requests, costs, and performance metrics](assets/screenshots/dashboard.en.jpg)](assets/screenshots/dashboard.en.jpg) | [![Official plugin marketplace with simulated installation status](assets/screenshots/plugin-marketplace.en.jpg)](assets/screenshots/plugin-marketplace.en.jpg) |
| **Model square** | **Usage logs** |
| [![Model square with simulated model pricing and availability](assets/screenshots/models.en.jpg)](assets/screenshots/models.en.jpg) | [![Usage logs with simulated tokens, costs, and response times](assets/screenshots/usage-logs.en.jpg)](assets/screenshots/usage-logs.en.jpg) |

---

## 🤝 Trusted Partners

<p align="center">
  <em>No particular order</em>
</p>

<p align="center">
  <a href="https://www.cherry-ai.com/" target="_blank">
    <img src="./docs/images/cherry-studio.png" alt="Cherry Studio" height="80" />
  </a><!--
  --><a href="https://github.com/iOfficeAI/AionUi/" target="_blank">
    <img src="./docs/images/aionui.png" alt="Aion UI" height="80" />
  </a><!--
  --><a href="https://bda.pku.edu.cn/" target="_blank">
    <img src="./docs/images/pku.png" alt="Peking University" height="80" />
  </a><!--
  --><a href="https://www.aliyun.com/" target="_blank">
    <img src="./docs/images/aliyun.png" alt="Alibaba Cloud" height="80" />
  </a><!--
  --><a href="https://io.net/" target="_blank">
    <img src="./docs/images/io-net.png" alt="IO.NET" height="80" />
  </a>
</p>

---

## 🙏 Special Thanks

<p align="center">
  <a href="https://www.jetbrains.com/?from=new-api" target="_blank">
    <img src="https://resources.jetbrains.com/storage/products/company/brand/logos/jb_beam.png" alt="JetBrains Logo" width="120" />
  </a>
</p>

<p align="center">
  <strong>Thanks to <a href="https://www.jetbrains.com/?from=new-api">JetBrains</a> for providing free open-source development license for this project</strong>
</p>

---

<a id="capabilities"></a>

## Capabilities

| Area | What you can do |
| --- | --- |
| Model access | Use OpenAI Chat Completions, Responses, Anthropic Messages, and Gemini APIs; stream responses and use tools, reasoning, and multimodal inputs where supported |
| Routing | Configure model mappings, channel priorities and weights, retries, channel affinity, and multiple upstream keys |
| Usage and costs | Manage quotas, subscriptions, usage logs, cache accounting, and expression-based pricing for different usage tiers |
| Access control | Manage users, groups, fine-grained permissions, and API key restrictions; use OAuth/OIDC, passkeys, two-factor authentication, and login session management |
| Asynchronous tasks | Extend image, video, and other task APIs with JavaScript plugins, including task status and output retrieval |
| Web console | Configure channels and models, inspect usage and audit logs, and try models in the playground; available in English, Simplified Chinese, Traditional Chinese, French, Japanese, Russian, and Vietnamese |

### Protocols and endpoints

| Interface | Common endpoints |
| --- | --- |
| OpenAI Chat / Responses | `POST /v1/chat/completions`, `POST /v1/responses` |
| Anthropic Messages | `POST /v1/messages` |
| Gemini | `POST /v1beta/models/{model}:generateContent`, `POST /v1beta/models/{model}:streamGenerateContent` |
| Realtime / Responses WebSocket | `GET /v1/realtime`, `GET /v1/responses` (WebSocket upgrade) |
| Images / audio | `/v1/images/generations`, `/v1/images/edits`, `/v1/audio/speech`, `/v1/audio/transcriptions`, `/v1/audio/translations` |
| Embeddings / rerank | `POST /v1/embeddings`, `POST /v1/rerank` |
| Task plugins | `POST /v1/tasks/{pluginKey}`, `GET /v1/tasks/{taskId}`, plus routes declared by each plugin |

[RelayKit](./relaykit/README.md) provides request, response, and streaming conversion between the four text protocols. Available features depend on the channel, upstream model, and conversion path; protocol-specific tools and fields may not map exactly. WebSocket support also requires a compatible upstream and channel configuration.

This README describes the current source tree. Check the release notes for the version you deploy.

<a id="quick-start"></a>

> 以下快速开始、Compose 和扩展开发命令为上游参考。本项目生产部署使用 [本项目生产部署](#本项目生产部署) 所述的 `mienvirtuoso/new-api` 镜像及外部 PostgreSQL、Redis；日常开发使用 `scripts/dev-local.sh start`（前端端口 3002），不使用下文的应用容器开发示例。

## Quick start

### Try locally with Docker

This starts a single instance with SQLite and binds it to localhost:

```bash
mkdir -p data
docker run --name new-api -d --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -e TZ=Asia/Shanghai \
  -v "$(pwd)/data:/data" \
  calciumion/new-api:latest
```

Open [http://localhost:3000](http://localhost:3000) and complete the setup wizard to create the administrator account. The `data` directory persists the SQLite database across container replacements.

### Make your first request

1. Add a channel with your upstream API key, available models, and group assignment; run a channel test.
2. Configure model pricing and ensure the user has quota or a valid subscription.
3. Create an API key in the console with access to the same group and models.
4. Set your client's base URL to `http://localhost:3000/v1` for OpenAI-compatible clients and use the **New API-issued key**.

Set `NEW_API_KEY` in your shell to that key. List the models accessible to it:

```bash
curl --fail-with-body http://localhost:3000/v1/models \
  -H "Authorization: Bearer ${NEW_API_KEY}"
```

Then call Responses, replacing `your-enabled-model` with an enabled model that supports this interface:

```bash
curl --fail-with-body http://localhost:3000/v1/responses \
  -H "Authorization: Bearer ${NEW_API_KEY}" \
  -H "Content-Type: application/json" \
  -d '{"model":"your-enabled-model","input":"Hello!"}'
```

<a id="deployment"></a>

## Deployment

### Docker Compose

The repository's [Compose configuration](https://github.com/QuantumNous/new-api/blob/main/docker-compose.yml) starts **New API + PostgreSQL + Redis** by default. It also contains examples for MySQL and a separate ClickHouse log database.

```bash
git clone https://github.com/QuantumNous/new-api.git
cd new-api
```

Before starting, edit `docker-compose.yml`: replace the database and Redis example passwords in both the services and connection strings, and set a persistent random `SESSION_SECRET` (generate one with `openssl rand -hex 32`). For an HTTPS console, configure `SESSION_COOKIE_SECURE=true` and `SESSION_COOKIE_TRUSTED_URL` with its exact public HTTPS origin.

```bash
docker compose up -d
docker compose logs -f new-api
```

### Storage and configuration

| Component | Options |
| --- | --- |
| Main database | SQLite, MySQL ≥ 5.7.8, or PostgreSQL ≥ 9.6 |
| Separate log database | Configure with `LOG_SQL_DSN`; also supports ClickHouse |
| Cache | Optional Redis plus in-memory caching; use shared Redis when application nodes need shared rate limits |
| Container platforms | Linux amd64 / arm64 |

| Variable | Purpose |
| --- | --- |
| `SQL_DSN` | Main database connection; unset uses SQLite |
| `LOG_SQL_DSN` | Optional separate log database connection |
| `REDIS_CONN_STRING` | Redis connection string |
| `SESSION_SECRET` | Persistent authentication secret; all nodes must use the same value |
| `CRYPTO_SECRET` | Defaults to `SESSION_SECRET`; nodes sharing Redis must use the same effective value |
| `SESSION_COOKIE_SECURE` | Set to `true` for an HTTPS console; enables Secure refresh cookies and strict refresh/logout origin checks |
| `SESSION_COOKIE_TRUSTED_URL` | Required in Secure mode: comma-separated exact HTTPS origins, without paths or wildcards; leave unset for local HTTP |
| `TRUSTED_PROXIES` | Trusted reverse-proxy IPs/CIDRs, or `none`; explicitly configure for your network |

See the [environment example](./.env.example), [environment reference](https://docs.newapi.ai/en/docs/installation/config-maintenance/environment-variables), and [authentication and session guide](./docs/authentication.md) for full configuration. Configure container variables in Compose's `environment` or `env_file`; copying `.env.example` alone does not inject variables into the container.

For production, put the console behind HTTPS and configure your reverse proxy for streaming and WebSocket upgrades. Persist and back up the database and mounted data. Multi-node deployments must share the main database and authentication secrets; separate Redis instances or in-memory rate limiters count limits independently per node. The session guide describes propagation behavior for each topology.

Pin an image version from [Releases](https://github.com/QuantumNous/new-api/releases), review its upgrade notes, and back up before upgrading. The `latest` tag follows published builds and can change; migrations and compatibility must be assessed for your existing installation.

<a id="development"></a>

## Development and extensions

The backend uses Go and Gin. The web console uses React 19, TypeScript, Rsbuild, TanStack, and Tailwind CSS 4. Use Bun for frontend dependencies and scripts; see [go.mod](./go.mod) for the Go language baseline and [Dockerfile](./Dockerfile) for the container build toolchain.

Build the frontend before starting the backend, which embeds `web/dist`:

```bash
# Repository root
cd web
bun install --frozen-lockfile
bun run build
cd ..
go run .
```

In a second terminal, start the frontend development server:

```bash
cd web
bun run dev -- --port 5173
```

Open [http://localhost:5173](http://localhost:5173); the development server proxies API requests to the backend on port 3000. For a containerized development backend, see [docker-compose.dev.yml](./docker-compose.dev.yml) and the `make dev` target in [makefile](./makefile).

| Location | Responsibility |
| --- | --- |
| `router/`, `middleware/`, `controller/` | HTTP routes, access checks, and API handlers |
| `relay/` | Upstream adapters and request routing |
| `service/`, `model/` | Business logic and persistence |
| [relaykit/](./relaykit/README.md) | Independently buildable Go module for protocol DTOs and conversions |
| [plugins/tasks/](./plugins/tasks/) | JavaScript task plugins; see [Task Plugin API v1](./pluginkit/v1.md) for authoring and host boundaries |
| `web/` | Web console; see [frontend conventions](./web/AGENTS.md) |
| [electron/](./electron/README.md) | Desktop wrapper and packaging |

Read [AGENTS.md](./AGENTS.md) before contributing. Run checks appropriate to your change, including `make test` for the Go modules and `bun check -b`, `bun run lint`, `bun run test`, and `bun run build` in `web/` for frontend changes. Changes to RelayKit must also pass `GOWORK=off go build ./...` from `relaykit/`.

<a id="documentation"></a>

## Documentation and community

| Resource | Link |
| --- | --- |
| Official documentation | [Guides](https://docs.newapi.ai/en/docs) · [Installation](https://docs.newapi.ai/en/docs/installation) · [API reference](https://docs.newapi.ai/en/docs/api) |
| Project exploration | [DeepWiki](https://deepwiki.com/QuantumNous/new-api) |
| Questions and discussion | [FAQ](https://docs.newapi.ai/en/docs/support/faq) · [Community](https://docs.newapi.ai/en/docs/support/community-interaction) |
| Bugs and feature requests | [GitHub Issues](https://github.com/QuantumNous/new-api/issues) |
| Security reports | Follow the [security policy](./.github/SECURITY.md) for private reporting |

For bug reports, include the version, deployment method, reproduction steps, and redacted logs. Documentation, translations, provider integrations, and focused regression tests are all welcome contributions.

---

## 🔗 Related Projects

### Upstream Projects

| Project | Description |
|------|------|
| [One API](https://github.com/songquanpeng/one-api) | Original project base |
| [Midjourney-Proxy](https://github.com/novicezk/midjourney-proxy) | Midjourney interface support |

### Supporting Tools

| Project | Description |
|------|------|
| [new-api-key-tool](https://github.com/Calcium-Ion/new-api-key-tool) | Key quota query tool |
| [new-api-horizon](https://github.com/Calcium-Ion/new-api-horizon) | New API high-performance optimized version |

---

## 📜 License

This project is licensed under the [GNU Affero General Public License v3.0 (AGPLv3)](./LICENSE).

Additional terms under AGPLv3 Section 7 apply. Modified versions must preserve
the author attribution notice `Frontend design and development by New API
contributors.` in the appropriate legal notices and in any prominent about,
legal, footer, or attribution location presented by the user interface.

Modified versions that present a user interface must also preserve a visible
link to the original project: <https://github.com/QuantumNous/new-api>.

This is an open-source project developed based on [One API](https://github.com/songquanpeng/one-api) (MIT License).

If your organization's policies do not permit the use of AGPLv3-licensed software, or if you wish to avoid the open-source obligations of AGPLv3, please contact us at: [support@quantumnous.com](mailto:support@quantumnous.com)

See [NOTICE](./NOTICE) and [third-party licenses](./THIRD-PARTY-LICENSES.md) for attribution and dependency notices.

---

## 🌟 Star History

<div align="center">

[![Star History Chart](https://api.star-history.com/svg?repos=Calcium-Ion/new-api&type=Date)](https://star-history.com/#Calcium-Ion/new-api&Date)

</div>

---

<div align="center">

### 💖 Thank you for using New API

If this project is helpful to you, welcome to give us a ⭐️ Star！

**[Official Documentation](https://docs.newapi.ai/en/docs)** • **[Issue Feedback](https://github.com/Calcium-Ion/new-api/issues)** • **[Latest Release](https://github.com/Calcium-Ion/new-api/releases)**

<sub>Built with ❤️ by QuantumNous</sub>

</div>

---

## 本项目生产部署

以下命令仅适用于本项目二开部署，使用本仓库的 Compose 配置和 `mienvirtuoso/new-api` 镜像。

常用检查命令：

```bash
go test ./...
bun test --cwd web
bun run --cwd web typecheck
bun run --cwd web build
```

## 生产架构

仓库中的 `docker-compose.yml` 是生产部署入口，只管理 New API 应用容器。`docker-compose.current.yml` 为服务器现有命令保留，配置与生产入口一致。

PostgreSQL、Redis 和 Nginx Proxy Manager 作为外部基础服务运行，并通过 Docker 网络 `nginx` 互通。

| 服务 | 容器名或网络别名 | 端口 | 说明 |
| --- | --- | --- | --- |
| New API | `new-api` | `3000` | 本项目二开镜像 |
| PostgreSQL | `postgres` | `5432` | 主数据库 |
| Redis | `redis` | `6379` | 缓存与同步 |
| Nginx Proxy Manager | `nginx-proxy-manager` | `80/81/443` | HTTPS 与反向代理 |

部署前确认：

```bash
docker network inspect nginx
docker ps --filter name=postgres --filter name=redis
```

网络尚未创建时执行：

```bash
docker network create nginx
```

PostgreSQL 和 Redis 容器必须加入 `nginx` 网络，并分别提供 `postgres`、`redis` 网络别名。

## 环境变量

从 `.env.example` 创建本地 `.env`，并填写真实配置。不要提交 `.env`：

生产 Compose 要求 `POSTGRES_USER`、`POSTGRES_PASSWORD`、`POSTGRES_DB`、`REDIS_CONN_STRING` 和 `SESSION_SECRET` 均已设置；缺少任意一项时，Compose 会在启动前直接失败，不会回退到 SQLite 或无 Redis 模式。

```dotenv
POSTGRES_USER=your_postgres_user
POSTGRES_PASSWORD=replace_with_a_strong_password
POSTGRES_DB=new-api
REDIS_CONN_STRING=redis://:replace_with_a_strong_password@redis:6379/0

TZ=Asia/Shanghai
ERROR_LOG_ENABLED=true
BATCH_UPDATE_ENABLED=true

# 必须使用固定的高强度随机值，容器重建时不能变化
SESSION_SECRET=replace_with_a_long_random_secret

# 多域名 HTTPS 登录
SESSION_COOKIE_SECURE=true
SESSION_COOKIE_TRUSTED_URL=https://yunmian.tech,https://www.yunmian.tech
SESSION_COOKIE_DOMAIN=yunmian.tech
USER_AUTH_CACHE_TTL_SECONDS=3
```

`SESSION_COOKIE_DOMAIN` 填写根域名，不填写通配符，例如使用 `yunmian.tech`，不要使用 `*.yunmian.tech`。

系统设置中的服务器地址、可信站点地址负责 OAuth 和支付返回来源；`SESSION_COOKIE_*` 控制浏览器 Cookie。多域名登录时两部分都要正确配置。

`USER_AUTH_CACHE_TTL_SECONDS` 默认是 3 秒。项目内的禁用、角色和分组变更会主动刷新或失效缓存，并通过 Redis Pub/Sub 通知其他实例；直接在数据库外部修改用户记录，或 Redis 暂时不可用时，最长会等待该 TTL。设置为 `0` 可恢复为每次请求查询数据库。

修改 Compose 环境变量后，单纯执行 `restart` 不会更新容器环境，必须重建应用容器：

```bash
docker compose up -d --force-recreate --no-build new-api
```

首次切换共享域 Cookie 后，应清除根域和子域下旧的同名 `session` Cookie，避免 host-only Cookie 与共享 Cookie 同时发送。

## 数据目录

生产编排沿用服务器上的持久化目录：

```text
/root/newapi/data
/root/newapi/logs
```

首次部署时创建：

```bash
mkdir -p /root/newapi/data /root/newapi/logs
```

PostgreSQL 数据由外部 PostgreSQL 容器自己的 volume 管理，重建 New API 应用容器不会删除数据库。

## 部署

使用已发布镜像：

```bash
docker compose pull new-api
docker compose up -d --no-build
```

从当前源码构建：

```bash
docker compose build --pull new-api
docker compose up -d --no-build
```

Dockerfile 使用 Bun 构建 `web/` 前端，再由 Go 编译后端并嵌入静态资源。

## Nginx 反向代理

Nginx Proxy Manager 的代理目标：

```text
Forward Hostname / IP: new-api
Forward Port: 3000
Scheme: http
```

应用端口仅绑定到宿主机回环地址，公网访问应通过 Nginx Proxy Manager 转发到 `new-api:3000`，不要直接暴露服务器的 `3000` 端口。

公网环境由 Nginx Proxy Manager 终止 HTTPS，不要直接暴露 PostgreSQL 和 Redis 端口。

## 验证与运维

```bash
docker compose ps
curl http://127.0.0.1:3000/api/status
docker compose logs -f new-api
```

预期结果：

- 应用镜像为 `mienvirtuoso/new-api:latest`。
- 容器健康状态正常。
- `/api/status` 返回 HTTP `200` 且 `success` 为 `true`。
- 启动日志显示 PostgreSQL 和 Redis 已启用。

常用操作：

```bash
docker compose restart new-api
docker compose down
```

`docker compose down` 只移除本项目应用容器和编排资源，不删除外部 PostgreSQL、Redis 及其数据。

## 升级

使用发布镜像升级：

```bash
git pull
docker compose pull new-api
docker compose up -d --force-recreate --no-build
docker compose ps
```

从源码升级时，将 `pull new-api` 替换为 `build --pull new-api`。升级前应备份 PostgreSQL 和 `/root/newapi` 持久化目录。

## 安全建议

- 将 `.env` 权限设置为 `600`。
- 使用强数据库密码、Redis 密码和固定随机 `SESSION_SECRET`。
- PostgreSQL 和 Redis 只通过内部 Docker 网络访问。
- 公网入口只使用 HTTPS。
- 定期备份数据库、`/root/newapi/data` 和 `/root/newapi/logs`。
- 多域名登录必须同时配置可信来源、Secure Cookie 和共享根域。

## 上游与许可证

本项目基于 [QuantumNous/new-api](https://github.com/QuantumNous/new-api) 开发。上游文档可在 [New API 官方文档](https://docs.newapi.pro/) 查阅。

本项目遵循 [GNU Affero General Public License v3.0](./LICENSE)，并保留上游项目要求的来源链接和署名。使用、修改和部署本项目时，请同时遵守许可证、上游服务条款及所在地法律法规。
