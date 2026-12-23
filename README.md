# 智慧食堂：点餐与取餐微服务系统

[![Java](https://img.shields.io/badge/Java-17-blue)](https://openjdk.org/)
[![Spring Boot](https://img.shields.io/badge/Spring%20Boot-3.2.5-brightgreen)](https://spring.io/projects/spring-boot)
[![Spring Cloud](https://img.shields.io/badge/Spring%20Cloud-2023.0.1-brightgreen)](https://spring.io/projects/spring-cloud)
[![SCA](https://img.shields.io/badge/Spring%20Cloud%20Alibaba-2023.0.1.0-brightgreen)](https://sca.aliyun.com/)
[![License](https://img.shields.io/badge/License-MIT-lightgrey)](LICENSE)

面向校园/园区食堂场景的微服务系统，覆盖「用户在线点餐 → 商家接单备餐 → 用户凭取餐码核销 → 食堂大屏实时显示队列」的完整业务流程。

顾客可以按账号收藏常点菜品，在「我的常点」查看今日供应状态与当前菜单价格，并沿用现有规格选择和购物车完成加购。收藏不依赖历史订单，也不保存旧价格。

---

## 快速上手

### 功能简介

系统面向校园和园区食堂的三类使用者：

- **顾客**：浏览今日菜单、按过敏原和忌口筛选、加入购物车、下单、查看取餐码、复购历史订单和收藏常吃菜品。
- **商家**：维护菜品、价格、库存、配料和过敏原，配置窗口营业时间，接单备餐、叫号并核销取餐。
- **取餐大屏**：实时显示各窗口的出餐进度和待取餐队列。

后端由用户、菜单、订单、取餐排队和网关五个微服务组成；前端页面和 API 均可单独验证，详细功能见[项目特性](#项目特性)。

### 安装与运行方式

首次使用请准备 JDK 17、Maven 3.8+、Docker Desktop 或 Docker Engine + Compose、Node.js 22+ 和 npm。只运行 HTTP 冒烟时还需要 `curl`、OpenSSL 和 Python 3；浏览器冒烟另外需要 Playwright Chromium。前端依赖和浏览器可从仓库根目录安装：

```bash
cd frontend
npm ci
npx playwright install chromium  # 仅浏览器冒烟需要
cd ..
```

按目标选择运行方式：

| 目标 | 入口 | 说明 |
|------|------|------|
| 只查看页面和交互 | `cd frontend && npm run dev -- --host 0.0.0.0` | 使用浏览器中的离线演示数据，不连接后端、数据库或消息队列 |
| 一键验收营业状态 | `bash scripts/smoke-window-hours-api.sh` | 自动创建隔离环境，通过真实 HTTP API 检查窗口营业时间 |
| 一键复现 CI 并验收营业状态 | `bash scripts/smoke_canteen_ci_recovery.sh` | 先运行后端测试，再启动菜单服务验证未配置、开门、暂停和恢复 |
| 完整本地联调 | [快速开始 — 本地开发](#快速开始--本地开发) | 手动启动基础设施、Nacos、5 个 Java 服务和 Vite 前端 |

仓库没有用单个脚本强行启动完整本地栈；隔离冒烟脚本会自行启动所需服务并在结束时清理容器、卷和临时文件，适合快速验收单项功能。

### 营业状态说明

窗口状态接口为 `GET /api/menu/merchants/{merchantId}/window-hours`，商家使用同一路径的 `PUT` 保存配置。状态包括 `OPEN`（营业中）、`CLOSED`（当前未营业）、`PAUSED`（临时暂停接单）和 `UNCONFIGURED`（尚未配置营业时段）。有效临时暂停优先显示为 `PAUSED`；未配置周时段且未处于暂停时才显示 `UNCONFIGURED`。只有 `OPEN` 且 `acceptingOrders=true` 时才能提交新订单。

营业时段按 `Asia/Shanghai` 计算，并采用左闭右开区间：包含开始时刻，不包含结束时刻。暂停只拦截新订单、保留购物车，不会取消已经成立的订单；到达预计恢复时间后，系统重新按周营业时段判断。完整配置示例和边界说明见[窗口营业时间与临时暂停](#窗口营业时间与临时暂停)。

### 常用冒烟命令

以下命令都从仓库根目录执行。隔离脚本不会复用手动启动的本地栈；首次运行可能需要下载 Docker 镜像、Maven/npm 依赖或 Playwright 浏览器。

| 验收目标 | 命令 |
|------|------|
| 营业时间 HTTP API | `bash scripts/smoke-window-hours-api.sh` |
| 营业时间商家端到顾客端浏览器流程 | `bash scripts/smoke-window-hours.sh` |
| CI 后端测试和营业状态恢复链路 | `bash scripts/smoke_canteen_ci_recovery.sh` |
| 菜单时段可用性 | `bash scripts/smoke_menu_availability.sh` |
| 预算内单品价格筛选 | `bash scripts/smoke_canteen_budget_menu.sh` |
| 配料、过敏原和忌口筛选 | `bash scripts/smoke-menu-allergens.sh` |
| 常点菜收藏和加入购物车 | `bash scripts/smoke-favorite-dishes.sh` |
| 历史订单复购 | `bash scripts/smoke_reorder.sh --local-demo` |
| 多人拼单 API 流程 | `bash scripts/smoke-group-cart.sh` |

每个脚本的依赖、测试范围和清理行为见[本地回放](#本地回放)及对应功能章节；想查看完整 HTTP 输出时，可直接运行 `scripts/smoke_canteen_ci_recovery.py`。

## 目录

- [快速上手](#快速上手)
- [项目特性](#项目特性)
- [一键验收历史订单复购](#一键验收历史订单复购)
- [一键体验常点菜收藏](#一键体验常点菜收藏)
- [技术栈](#技术栈)
- [系统架构](#系统架构)
- [仓库结构](#仓库结构)
- [菜品营养信息与一餐搭配对比](#菜品营养信息与一餐搭配对比)
- [菜品配料、过敏原与忌口筛选](#菜品配料过敏原与忌口筛选)
- [菜单时段可用性查询](#菜单时段可用性查询)
- [预算内单品价格筛选](#预算内单品价格筛选)
- [窗口营业时间与临时暂停](#窗口营业时间与临时暂停)
- [收藏常吃的菜](#收藏常吃的菜)
- [创建和复用快捷套餐](#创建和复用快捷套餐)
- [历史订单筛选与详情查看](#历史订单筛选与详情查看)
- [历史订单复购](#历史订单复购)
- [多人拼单](#多人拼单)
- [菜品口味备注](#菜品口味备注)
- [菜品评价](#菜品评价)
- [快速开始 — 本地开发](#快速开始--本地开发)
- [本地回放](#本地回放)
- [使用 IntelliJ IDEA 运行和测试](#使用-intellij-idea-运行和测试)
- [K3S 集群部署](#k3s-集群部署)
- [API 速查](#api-速查)
- [测试](#测试)
- [安全配置](#安全配置)
- [文档索引](#文档索引)

---

## 一键验收历史订单复购

在「我的订单」列表点击「再来一单」，或在订单详情点击「从订单明细再次购买」，可逐项核对历史菜品的当前供应状态、当前单价、与历史成交价的差额和可购数量，并查看所选菜品的当前总价。复购预览和加入购物车期间订单数保持不变，也不会创建订单；随后按原结账流程提交，订单服务再次校验价格和库存，并创建状态为 `CREATED`、尚未支付的新订单。

从仓库根目录运行真实服务浏览器验收：

```bash
bash scripts/smoke_reorder.sh --local-demo
```

需要 Docker Compose、JDK 17、Maven、Node.js 22/npm、Python 3、OpenSSL、curl 和已安装的 Playwright Chromium。若 Chromium 安装在自定义目录，可通过 `PLAYWRIGHT_BROWSERS_PATH` 指向现有的 Playwright 浏览器缓存目录。

脚本默认创建独立的 Compose 项目，启动 MySQL、Redis、Nacos 和 RocketMQ，并使用随机本地端口、临时 Compose 文件及临时服务配置。可设置 `DIETARY_NACOS_ADDR` 或 `DIETARY_ROCKETMQ_NAMESRV` 复用已有 Nacos 或 RocketMQ。退出时脚本停止本次启动的 Java 服务，并运行 `docker compose down -v --remove-orphans` 清理本次项目的容器和卷；清理成功后删除临时目录。若清理失败，临时配置会保留，脚本会打印可重试的清理命令。完整操作和验收示例见 [`order-again/`](order-again/README.md)。

## 一键体验常点菜收藏

安装 Docker Compose、JDK 17、Maven、Node.js 22 和 Playwright Chromium 后，在仓库根目录运行：

```bash
bash scripts/smoke-favorite-dishes.sh
```

脚本会启动隔离的真实后端、数据库和点餐前端，通过浏览器验证收藏、重新登录、供应状态变化及加购；结束时会清理本次启动的 Compose 容器和卷。完整的逐步本地开发方式见[快速开始](#快速开始--本地开发)。

## 项目特性

- **5 个独立微服务**：用户、菜品菜单、订单、取餐排队、网关，按领域边界拆分，各自独立数据库与进程
- **Spring Cloud 全栈**：Nacos 注册与配置中心、Spring Cloud Gateway 路由、OpenFeign 服务调用、Sentinel 限流、Spring Cloud Stream + RocketMQ 延时消息
- **核心能力**：
  - JWT 双 Token 鉴权（Access 15min / Refresh 7d），Redis 黑名单实现 Token 实时吊销
  - Redis Lua 脚本原子库存扣减，Redis ↔ MySQL 双写持久化
  - 沿用订单服务状态机处理备餐、可取、已取与取消，订单详情展示取餐码和窗口
  - 商家在订单台开始制作、标记可取、叫号和核销；取餐大屏按窗口筛选并自动刷新
  - Redis List FIFO 取餐队列，STOMP WebSocket 实时推送大屏，轮询作为刷新补充
  - 商家维护菜品配料、过敏原声明和饮食标签；顾客按需避开的过敏原及素食、纯素、无麸质、无乳制品偏好筛选今日菜单，并在卡片和详情查看提示后沿用原购物车加购
  - 商家可按每份录入菜品热量、蛋白质、脂肪和碳水等营养参考值；顾客在菜品详情查看单品数据，并在购物车对照各菜贡献与整餐合计
  - 可按商户、营业日期和时间区间查询菜单；仅返回完整覆盖查询区间的菜品，并标明实时库存、低库存、售罄或下架状态
  - 商家按星期维护多个当日营业时段，也可临时暂停接单；学生菜单与窗口详情展示今日状态和下一次营业时间，暂停期间保留购物车并拦截新订单，已成立订单照常处理
  - 顾客可从菜单卡片或菜品详情按账号收藏常吃的菜，进入「我的常点」查看当前价格、窗口和供应状态，并将正在供应的菜加入现有购物车
  - 顾客可将购物车中的多道菜保存为具名套餐，在「我的套餐」查看组合；复用时核对停售状态和最新价格，再将可售菜品加入现有购物车
  - 顾客可在「我的订单」按下单日期和订单状态筛选历史订单，清除条件恢复完整列表，并打开订单详情查看明细
  - 顾客可从个人订单列表点击「再来一单」，或从订单详情点击「从订单明细再次购买」，核对历史菜品的当前菜单、价格和库存后，将可售菜品及选定数量加入现有购物车
  - 多人拼单已接通用户端「多人拼单」页，支持创建/加入、维护本人菜品、查看成员明细、退出及由创建者提交；真实服务 API 冒烟和 10 个后端单元测试见 [`group-cart/`](group-cart/README.md)
  - 顾客可在购物车中为每道菜填写或编辑口味备注（如少辣、不加葱）；备注随对应订单菜品保存，并在顾客订单详情和商家订单处理页显示
  - 顾客可从已完成订单评价实际购买的菜品，每个订单菜品保留一条本人可编辑、可删除的评分和短评；菜单与详情展示实时评分汇总和近期反馈
  - 顾客可按单品每份价格上限筛选今日菜单和菜单时段可用性结果，快速找到预算内且可购买的菜品
  - 网关层：JWT 校验与黑名单、IP/用户级 Redis 计数限流、Sentinel 路由级限流、WebSocket 代理
- **工程实践**：幂等键、TraceId 全链路追踪、统一响应体与异常处理、服务间内部 Token 认证、MyBatis-Plus 软删除
- **K3S 生产部署**：Kustomize 资源清单，Secret/ConfigMap 分离敏感配置，健康检查与 WebSocket 会话亲和性

---

## 技术栈

| 分类 | 组件 | 版本 |
|------|------|------|
| 语言 / 框架 | Java + Spring Boot | 17 / 3.2.5 |
| 微服务 | Spring Cloud + Spring Cloud Alibaba | 2023.0.1 / 2023.0.1.0 |
| 注册 / 配置中心 | Nacos | 2.3.2 |
| API 网关 | Spring Cloud Gateway (WebFlux) | 4.x |
| 服务调用 | OpenFeign + Spring Cloud LoadBalancer | - |
| 限流熔断 | Sentinel | 1.8.x |
| 消息队列 | RocketMQ (延时消息) | 5.1.4 |
| 持久化 | MySQL + MyBatis-Plus | 8.0 / 3.5.5 |
| 缓存 | Redis | 7 |
| 认证 | JJWT (io.jsonwebtoken) | 0.12.5 |
| 部署 | K3S + Docker + Kustomize | - |

---

## 系统架构

```
                        HTTP / WebSocket
┌──────────────────────────────┬──────────────────────────────┐
│  客户端：H5 / 小程序 / 商家端 / 食堂大屏                      │
└──────────────────────────────┴──────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────┐
│  Gateway Service  :8080  (K3S NodePort 30080)               │
│   路由发现(Nacos)  JWT鉴权+黑名单  Sentinel+Redis限流  WS代理  │
└──┬───────────┬───────────┬───────────┬─────────────────────┘
   │           │           │           │
   ▼           ▼           ▼           ▼
┌────────┐ ┌────────┐ ┌────────┐ ┌────────────┐
│ User   │ │ Menu   │ │ Order  │ │ Pickup     │
│ :8081  │ │ :8082  │ │ :8083  │ │ :8084 (+WS)│
└───┬────┘ └───┬────┘ └───┬────┘ └─────┬──────┘
    │         │ ◄────────┤ Feign      │
    │         │ 扣库存/   │            │
    │         │ 回滚/    ├───────────►│ 入队
    │         │ 查商户   │            │
    │         │          │ ◄──────────┤ 标记已取餐
    │         │          │            │
┌───┴─────────┴──────────┴────────────┴──────┐
│  Nacos  │  MySQL(3 DB)  │  Redis  │ RocketMQ  │
└──────────────────────────────────────────────┘
```

详细架构图、状态机流转、数据库 ER 图见 [`docs/架构设计文档.md`](docs/架构设计文档.md)。

---

## 仓库结构

```
.
├── README.md
├── LICENSE
├── deploy/docker-compose.yml
├── menu-allergens/                   # 菜品过敏原维护、菜单筛选与真实服务验收说明
├── dietary-menu/                    # 忌口菜单示例与真实服务验收步骤
├── order-again/                      # 历史订单复购示例与真实服务验收步骤
├── group-cart/                       # 多人拼单功能范围与接口说明
├── favorite-dishes/                  # 常点菜收藏说明与真实服务验收步骤
├── dish-reviews/                     # 已完成订单菜品评价流程与接口说明
├── window-hours/                    # 窗口营业时间配置示例与联动验收说明
├── pickup-progress/                  # 出餐进度与按取餐码领取的真实服务冒烟脚本
├── scripts/load_test_flash_sale.py
├── docs/                              # 设计文档
│   ├── roadmap.md
│   ├── 部署与压测.md
│   ├── 架构设计文档.md
│   ├── K3S部署方案说明.md
│   ├── 需求规格说明书.md
│   ├── 概要设计说明书.md
│   ├── 详细设计说明书.md
│   ├── 测试用例.md
│   └── 测试报告.md
├── .github/workflows/ci.yml
├── frontend/                          # 前端（三端独立 H5）
│   ├── index.html                     # 入口导航页
│   ├── user.html                      # 用户端：点餐+订单+个人中心
│   ├── merchant.html                  # 商家端：订单管理+菜品管理+菜单发布
│   ├── screen.html                    # 大屏端：取餐队列实时显示
│   ├── package.json                  # Vite + Vitest
│   ├── pickup-progress/              # 学生订单进度、状态标签与取餐码展示
│   ├── pickup-board/                 # 取餐屏窗口与时段筛选、号码展示
│   ├── favorite-dishes/              # 菜品收藏、供应筛选和加入购物车
│   ├── saved-meals/                  # 我的套餐：保存、编辑、状态核对及复用
│   ├── order-again/                  # 历史订单复购预览与购物车确认
│   ├── e2e/saved-meals.spec.js        # 真实服务套餐保存、替换缺货菜及购物车验收
│   └── common/
│       ├── style.css                  # 共享样式
│       └── api.js                     # 共享 JS（API客户端+Token刷新）
└── canteen-backend/
    ├── pom.xml                        # 父 POM（依赖与版本管理）
    ├── canteen-common/                # 公共模块：Result、JWT、TraceId、InternalToken、RedissonConfig
    ├── canteen-gateway/               # 网关：路由、JWT鉴权、限流、WebSocket代理 (8080)
    ├── canteen-user/                  # 用户服务：注册、登录、Token管理 (8081)
    ├── canteen-menu/                  # 菜品菜单服务：菜品CRUD、每日菜单、库存管理 (8082)
    ├── canteen-order/                 # 订单服务：下单、状态机、超时取消 (8083)
    ├── canteen-pickup/                # 取餐排队服务：FIFO队列、叫号、核销、WebSocket推送 (8084)
    ├── deploy/
    │   ├── infra/                     # 基础设施 K8s 清单 (MySQL/Redis/Nacos/RocketMQ)
    │   └── apps/                      # 应用 K8s 清单 (含 secrets.yaml 和 configmap)
    └── scripts/
        ├── docker-compose.yaml        # 本地开发基础设施
        ├── init-db.sql                # 数据库初始化 DDL + 测试数据
        ├── common.yaml                # Nacos 共享配置模板
        ├── broker.conf                # RocketMQ Broker 配置
        └── e2e.sh                     # 端到端冒烟测试脚本
```

---

## 前端

基于 Vite 构建，保留三个独立页面并支持离线演示模式。

系统提供三个独立的前端页面，按角色分离：

| 页面 | 说明 | 功能 | 需登录 |
|------|------|------|--------|
| `user.html` | 🍜 用户端 | 今日菜单+购物车下单、我的订单（筛选/取消/核销）、个人中心 | ✅ |
| `merchant.html` | 👨‍🍳 商家端 | 订单管理（接单/制作/叫号）、菜品CRUD+上下架、每日菜单发布、个人中心 | ✅ |
| `screen.html` | 📺 大屏端 | 大字显示当前叫号与可取号码，按窗口和取餐时段筛选，5 秒自动刷新 | ❌ |

真实后端联调请通过 Vite 提供页面，不要直接双击打开 HTML 文件：在仓库根目录按[本地快速开始](#快速开始--本地开发)安装并启动前端，访问 `http://localhost:5173/` 后再进入用户端或商家端。Vite 默认将 API 请求发送到 `http://localhost:8080` 的 Java 网关。

首页和用户端均提供「开启离线演示 / 退出离线演示」开关。离线演示使用浏览器本地模拟数据，适合未启动后端时体验页面，但不会访问或验证 Java 服务；进行真实联调前请退出离线演示。

> 共享的 API 客户端、演示模拟器与样式位于 `common/` 目录。

### 菜品营养信息与一餐搭配对比

商家登录后进入「菜品管理」，新增菜品或编辑已有菜品，在营养信息区域按**每份**录入热量（千卡）、蛋白质、碳水化合物、脂肪、膳食纤维和糖（克）以及钠（毫克），数值最多保留一位小数，保存后即可随菜品数据提供给今日菜单。各项可单独留空；未录入的项目会显示「未提供」，不会被当作零值展示。接口字段为 `caloriesKcal`、`proteinGrams`、`carbsGrams`、`fatGrams`、`fiberGrams`、`sodiumMg` 和 `sugarGrams`。这些是商家维护的每份参考值，编辑菜品时也可更新或清空。

顾客在「今日菜单」可查看卡片上的每份热量提示，点击「营养与食材详情」查看完整单品营养数据。把菜品加入购物车后，购物车按所选份数显示单项营养贡献，并实时汇总当前一餐各项已提供的营养值；增减份数或移除菜品时，单项和合计会同步更新。营养值用于点餐搭配参考，录入的是每份数据，合计会按购物车数量计算。

营养信息复用现有菜品新增、编辑及今日菜单接口，无需单独发布营养菜单。使用本地 Java 服务和前端的通用启动步骤见[本地快速开始](#快速开始--本地开发)；也可以从仓库根目录运行下面的真实服务浏览器冒烟，一次验证商家录入两道菜、顾客查看详情、加入购物车和整餐合计：

```bash
bash scripts/smoke-nutrition-view.sh
```

完整验收步骤和环境要求见 [`nutrition-view/`](menu-service/nutrition-view/README.md)。项目的 Maven、前端测试和构建命令见[测试](#测试)，持续集成执行相同的后端与前端检查。

### 菜单时段可用性查询

通过菜单服务查询某商户在指定日期和时间区间内可供应的菜品及库存状态。菜品的供应时段必须完整覆盖查询区间才会出现在结果中；可选参数 `maxPriceCents` 可按单份价格上限筛选（单位为分，等于上限的菜品会保留，未设置价格的菜品会排除）。库存状态按 `SOLD_OUT`、`UNAVAILABLE`、`LOW_STOCK`、`AVAILABLE` 判定，低库存和可售状态的 `available` 均为 `true`。未设置低库存阈值时默认使用 5 份。该查询只反映菜单、菜品上下架和库存，不代表窗口当前是否营业或是否临时暂停接单。

请求的开始时间必须早于结束时间；日期使用 ISO 日期（`YYYY-MM-DD`），时间使用 ISO 时间（例如 `11:00`）。网关地址为 `GET /api/menu/daily/availability`，本地直连菜单服务（端口 `8082`）的地址为 `GET http://localhost:8082/daily/availability`。菜单服务依赖本地 Nacos、MySQL 和 Redis，启动方式见[本地快速开始](#快速开始--本地开发)。网关中的 `/api/menu/**` 路径无需 Bearer Token。

```bash
curl "http://localhost:8082/daily/availability?merchantId=1&date=$(date +%F)&from=11:00&until=13:00"
```

响应的 `data` 包含 `merchantId`、`merchantName`、`date`、`from`、`until` 和 `items`。每个菜品项包含 `dishId`、`name`、`priceCents`（分）、`stockLeft`、`status`、`available` 和 `updatedAt`。没有该日期菜单时返回菜单信息及空 `items`；商户不存在时返回错误码 `20005`（“商户不存在”）。

### 预算内单品价格筛选

该能力适合预算有限的学生、教职工和园区就餐者：输入一次价格上限即可快速找到预算内的单品，避免逐项心算，也避免把整餐总价误当成菜单筛选条件。前端输入框「单品价格不超过」的单位是**元/份**；例如输入 `12`，调用接口时会转换为 `maxPriceCents=1200`。

`maxPriceCents` 是可选的整数参数，单位为分。启用时仅保留 `priceCents <= maxPriceCents` 的菜品，价格等于上限的边界项会保留，价格为空的菜品会排除；未传该参数时不启用预算筛选。该规则始终按**单品每份价格**判断，不按购物车数量或整餐总价筛选；整餐总价仍按购物车中的菜品份数计算。

今日菜单接口启用价格筛选后会排除不可购买项；菜单时段可用性接口在价格筛选后还只保留 `AVAILABLE` 和 `LOW_STOCK`，会排除售罄、下架等不可购买状态。两个接口都无需 Bearer Token。真实调用前，请先按[本地快速开始](#快速开始--本地开发)启动网关和菜单服务；前端离线演示不会访问或验证真实 API。

网关调用今日菜单（`1200` 表示 `¥12.00/份`）：

```bash
curl -G 'http://localhost:8080/api/menu/daily' \
  --data-urlencode 'merchantId=1' \
  --data-urlencode 'maxPriceCents=1200'
```

网关调用菜单时段可用性：

```bash
curl -G 'http://localhost:8080/api/menu/daily/availability' \
  --data-urlencode 'merchantId=1' \
  --data-urlencode "date=$(date +%F)" \
  --data-urlencode 'from=11:00' \
  --data-urlencode 'until=13:00' \
  --data-urlencode 'maxPriceCents=1200'
```

也可以直连菜单服务（默认端口 `8082`，路径不带 `/api/menu`）：

```bash
curl -G 'http://localhost:8082/daily' \
  --data-urlencode 'merchantId=1' \
  --data-urlencode 'maxPriceCents=1200'

curl -G 'http://localhost:8082/daily/availability' \
  --data-urlencode 'merchantId=1' \
  --data-urlencode "date=$(date +%F)" \
  --data-urlencode 'from=11:00' \
  --data-urlencode 'until=13:00' \
  --data-urlencode 'maxPriceCents=1200'
```

运行菜单可用性基础链路冒烟：

```bash
bash scripts/smoke_menu_availability.sh
```

该脚本主要验证菜单 availability 的基础链路，不专门断言 `maxPriceCents` 筛选。它依赖 Docker、Docker Compose、JDK 17、Maven、curl、OpenSSL 和 Python 3；本地存在 Nacos 镜像时也会启动 Nacos，没有本地镜像时使用脚本的无 Nacos 回退路径。该流程不需要 Node.js 或 Playwright。

如需专门验收预算筛选，可运行：

```bash
bash scripts/smoke_canteen_budget_menu.sh
```

该脚本会构建并启动真实菜单服务，使用隔离的 MySQL/Redis 和同日合成的 `8`、`12`、`18` 元单品，通过真实 HTTP 验证预算边界、未传预算参数时的原有行为、空结果、日期隔离和营业时段隔离。

### 窗口营业时间与临时暂停

商家可按星期配置窗口的多个当日营业时段，例如工作日午餐 11:00–14:00、晚餐 17:00–20:00。学生在菜单和窗口详情中可查看今日时段、当前状态（营业中、未营业或临时暂停）及下一次营业时间。时段按当天计算，首版不支持跨午夜营业。后端营业日历使用 `Asia/Shanghai` 时区，周时段和恢复时间均按中国标准时间解释。

每段营业时段的结束时间必须晚于开始时间，同一天的时段不能重叠，但可以首尾相接。营业区间包含开始时刻、不包含结束时刻；未配置的星期不营业。若一周都没有配置时段且当前没有有效暂停，状态为 `UNCONFIGURED`、不接单且不提供下一次营业时间；若仍在有效暂停期间，状态优先为 `PAUSED`，并按预计恢复时间计算下一次营业时间（没有周时段时为空）。

营业时间与临时暂停由商家窗口设置维护。临时暂停可填写恢复接单时间和说明；暂停期间服务端会拒绝新订单，前端保留购物车中的菜品并提示暂不能提交。暂停不会取消已成立订单，商家仍可按原订单流程处理。

学生端和商家端通过 `GET /api/menu/merchants/{merchantId}/window-hours` 查看状态；商家通过 `PUT` 同一路径保存配置。工作日请求体示例及验收步骤见 [`window-hours/`](window-hours/README.md)。营业状态判断的关键边界是：空周计划必须返回 `UNCONFIGURED` 且不产生下次营业时间，已配置时段则按左闭右开区间判断；后端用注入的 `Asia/Shanghai` 时钟统一计算当前时刻，并由原有单元测试覆盖开门边界、时段间隙和暂停恢复。为避免仅靠模拟测试，本地验证还会启动真实菜单服务并通过 HTTP 检查这些状态。本地服务逐步启动方式见[本地快速开始](#快速开始--本地开发)。如需复现 CI 后端测试并验证真实 HTTP API，可运行：

```bash
bash scripts/smoke_canteen_ci_recovery.sh
```

该命令先执行与 CI 相同的 `mvn -Daether.connector.http.retryHandler.count=5 -Dmaven.wagon.http.retryHandler.count=5 test`，再构建并启动当前工作区的菜单服务，使用隔离的 MySQL 和 Redis 通过 HTTP 验证未配置、开门前状态、开门时刻、临时暂停及到达预计恢复时间后的自动接单。冒烟服务使用 `smoke` 配置和 `--canteen.clock.fixed-at=日期时间` 固定 `Asia/Shanghai` 时钟；普通启动仍使用系统时钟。需要 Docker Compose、JDK 17、Maven、curl、OpenSSL 和 Python 3.9+，无需 Node.js 或 Playwright；退出时会清理本次启动的容器、卷和临时文件。仅运行 `bash scripts/smoke-window-hours-api.sh` 可跳过 Maven 测试、单独验收真实 API。

本地配置请求体使用 ISO 星期数字（周一为 1、周日为 7），每段时段各占一项。同一天可以配置午餐和晚餐等多个时段；完整的周一至周五午晚餐配置见 [`window-hours/工作日午晚餐配置.json`](window-hours/工作日午晚餐配置.json)。例如，下面为周一设置午餐和晚餐时段：

```json
{
  "weeklyPeriods": [
    { "dayOfWeek": 1, "openTime": "11:00", "closeTime": "14:00" },
    { "dayOfWeek": 1, "openTime": "17:00", "closeTime": "20:00" }
  ],
  "paused": false,
  "resumeAt": null,
  "pauseReason": null
}
```

将请求发给 `PUT /api/menu/merchants/{merchantId}/window-hours` 即可保存；没有列出的星期视为不营业。

临时暂停时，使用同一个完整请求体保留原有 `weeklyPeriods`，并设置以下暂停字段。`resumeAt` 必须是操作时尚未到达的中国标准时间日期时间，说明最多 200 字；恢复接单时设 `paused` 为 `false` 并清空这两个字段。暂停只拦截新订单，已成立订单仍按原流程处理。

到达 `resumeAt` 后，窗口状态恢复按每周营业时段计算；若恢复时间落在两个时段之间，状态仍为未营业，并显示下一次排定的营业时间。服务端在接受新订单前检查窗口是否接单；对已创建订单发起相同请求的幂等重试会返回原订单，不会因后续暂停而被取消或重复创建。窗口服务的固定时钟测试覆盖营业起止边界、时段间隙、下一营业时间、暂停恢复及重叠和跨午夜校验。

```json
{
  "weeklyPeriods": [
    { "dayOfWeek": 1, "openTime": "11:00", "closeTime": "14:00" },
    { "dayOfWeek": 1, "openTime": "17:00", "closeTime": "20:00" }
  ],
  "paused": true,
  "resumeAt": "2026-12-10T13:30:00",
  "pauseReason": "设备临时检修，预计 13:30 恢复"
}
```

首版仅支持当天内的时段，不支持跨午夜排班。运行商家端到学生端的隔离环境浏览器冒烟后，操作轨迹保存在 `frontend/test-results/window-hours-smoke/`；列出 trace 文件并在 Playwright 查看器中打开：

```bash
bash scripts/smoke-window-hours.sh
find frontend/test-results/window-hours-smoke -name trace.zip -print
cd frontend
TRACE=$(find test-results/window-hours-smoke -name trace.zip -print -quit)
npx playwright show-trace "$TRACE"
```

需要 Docker Compose、JDK 17、Maven、Node.js 22 和已安装的 Playwright Chromium。该脚本启动隔离的本地数据库、五个 Java 服务及前端，验收后清理本次启动的 Compose 容器和卷。持续集成执行的后端与前端检查命令见 [`ci.yml`](.github/workflows/ci.yml)：`cd canteen-backend && mvn -Daether.connector.http.retryHandler.count=5 -Dmaven.wagon.http.retryHandler.count=5 test`、`cd frontend && npm ci && npm test && npm run build`。

### 预约午餐

启动现有 Java 服务和前端的本地步骤见[本地快速开始](#快速开始--本地开发)。顾客下单到窗口核销的浏览器操作，以及本地厨房账号准备方式，见[预约点餐与取餐码演示](meal-preorder/README.md)。

### 取餐叫号与取餐大屏

订单仍由订单服务统一管理。学生在「我的订单」查看订单状态、取餐窗口和取餐码；商家在「订单管理」按当前窗口筛选订单，依次开始制作、标记为可取、叫下一位并核销取餐码。访问首页的「食堂大屏」入口后可选 C01、C02 或 C03 窗口，屏幕自动更新当前叫号和等待中的取餐码，不展示顾客姓名、手机号或菜品详情。已取餐和已取消订单不会留在待取叫号列表中。

全新本地数据库自带 C01 川味、C02 粤味和 C03 面食的虚构菜单、当天菜单、库存和取餐时段。顾客与商家账号通过注册创建，初始数据库不包含可复用账号或密码。按[本地演示步骤](docs/取餐叫号与大屏演示.md)创建顾客和本地商家账号，并用两个窗口验证筛选、叫号和取消后的屏幕状态。相关 HTTP 接口、状态字段和浏览器检查步骤也见该文档。

### 出餐进度与取餐码领取

顾客登录用户端后进入「我的订单」，可按下单日期和订单状态筛选，使用分页查找目标订单。订单卡片显示当前状态及「已下单、已支付、制作中、可取餐、已领取」进度，并列出预约时段、取餐窗口和取餐码；取消或超时关闭的订单不显示取餐码。处于可取餐状态的订单会显示取餐队列的预计等待时间和预计可取餐时间，这是一项随队列变化的估算。订单列表每 8 秒自动刷新，也可点击「刷新订单」立即获取最新状态。

商家在订单管理中筛选待制作、制作中或待取餐订单，依次标记制作中和可取餐，再输入学生的取餐码查询并确认领取。只有订单所属商家可以按码操作，且只有可取餐订单可以确认领取。

真实服务浏览器冒烟运行标题为「顾客查询订单状态、预计取餐时间和状态时间线」的 Playwright 测试，验证顾客查询订单状态、预计取餐时间和状态时间线。运行需要 Python 3、Docker Compose、JDK 17、Maven、Node.js/npm 和 Playwright Chromium；脚本使用隔离环境并在结束时清理其启动的容器和卷。

```bash
python scripts/smoke_order_status.py
```

### 收藏常吃的菜

登录后可在今日菜单的菜品卡片或菜品详情收藏、取消收藏，再从顶部导航进入「我的常点」查看。收藏按当前账号保存，不依赖历史订单；列表会读取菜品当前价格、所属窗口、今日供应时段、窗口营业状态和库存，也可勾选「只看正在供应的菜」。今日未供应、未到售卖时段、已售罄、下架或窗口暂停接单的菜仍保留在收藏中并显示状态；只有正在供应、窗口可接单且有库存的菜可以加入现有购物车。加购后在购物车核对菜品、数量和当前金额，再按原有结算流程提交，不会自动生成订单。个人中心也保留常点菜品列表入口，前端实现位于 [`frontend/favorite-dishes/`](frontend/favorite-dishes/index.js)。

收藏接口为 `GET /api/user/favorites`、`PUT /api/user/favorites/{dishId}` 和 `DELETE /api/user/favorites/{dishId}`。收藏请求体提供菜品所属的 `merchantId`。接口需要登录令牌，服务端根据令牌中的用户 ID 隔离数据。完整的页面操作、账号隔离和价格/售卖状态验收步骤见 [`favorite-dishes/`](favorite-dishes/README.md)。

一条命令即可启动隔离的 Java 服务和点餐前端，并由真实浏览器验证两个账号的收藏隔离与重新登录持久化、菜品供应状态更新，以及正在供应的菜加入购物车：

```bash
bash scripts/smoke-favorite-dishes.sh
```

需要 Docker Compose、JDK 17、Maven、Node.js 22 和已安装的 Playwright Chromium。脚本结束时会清理本次启动的 Compose 容器和卷。

### 创建和复用快捷套餐

登录后，在「今日菜单」选择当前菜单中的多道菜并加入购物车。确认购物车里是要重复点的组合后，点击购物车底部的「保存为我的套餐」，输入名称（例如「工作日午餐」），套餐便会保存到当前账号。随后点击顶部「我的套餐」即可查看菜品、每道菜的份数、保存时单价、当前单价和当前价格合计。初始 C01 测试菜单中的麻婆豆腐和回锅肉各一份，当前合计为 ¥30.00；复用时以实际显示的菜单价格为准。

打开套餐可以编辑名称、菜品和份数并保存。再次点餐时，先点击「查看状态并加入购物车」；页面会重新读取当前菜单，展示最新价格、供应状态和可用库存，并计算本次加入的合计。缺货或暂不可售的菜品会标明原因，可在确认前替换成同窗口的可售菜，或从本次套餐中移除；不可售菜不会被直接加入购物车。核对后确认，剩余可售菜品会一次加入现有购物车，再到购物车核对菜品、份数和总价并按原流程结算。套餐的读取、编辑和加入购物车都不会自动创建订单或发起支付。

套餐接口由用户服务提供，均需登录。`POST /api/user/saved-meals` 创建套餐，`PUT /api/user/saved-meals/{id}` 更新套餐名称和完整菜品组合，`GET /api/user/saved-meals` 查询当前账号的套餐列表，`GET /api/user/saved-meals/{id}` 返回套餐菜品及实时菜单状态。创建和更新请求使用相同格式，更新时会完整替换菜品组合，套餐所属窗口保持不变：

```json
{
  "name": "工作日午餐",
  "merchantId": 1,
  "items": [
    { "dishId": 1, "quantity": 1 },
    { "dishId": 2, "quantity": 2 }
  ]
}
```

编辑时可修改名称、菜品和份数，`items` 至少包含一道菜，单个菜品数量为 1–100，最多 50 道。读取套餐时，`savedPriceCents` 表示创建或最近一次编辑时的单价，`currentPriceCents` 为当前菜单单价；`priceChanged` 标记价格是否变化，`available`、`status`、`reason` 和 `stockLeft` 描述当前可售状态与余量。加入前应以当前菜单价格和库存为准，并核对套餐合计及购物车内容。

从仓库根目录运行以下命令，可启动隔离的真实 Java 服务和点餐前端，并用浏览器完成真实用户流程：从购物车保存套餐、修改名称与份数、检查价格和售罄状态、替换缺货菜，最后核对购物车菜品与总价：

```bash
SMOKE_E2E_GREP='真实服务保存并编辑套餐、替换缺货菜品后加入当前购物车' \
SMOKE_VERIFY_DIETARY=0 bash scripts/smoke-dietary-menu.sh
```

该冒烟需要 Docker Compose、JDK 17、Maven、Node.js 22 和 Playwright Chromium。脚本默认创建临时 MySQL、Redis、Nacos 与 RocketMQ 环境，结束时移除本次启动的容器和卷。

### 历史订单筛选与详情查看

登录用户端后进入「我的订单」，可按下单日期和订单状态查找历史订单；日期与状态条件可以组合使用。按页面提供的筛选操作应用条件后，列表只显示符合条件的订单。点击「清除条件」可重置日期和状态选择，恢复未筛选的订单列表。点击订单对应的「查看详情」入口可打开订单详情并查看订单信息和菜品明细；返回列表后可继续调整筛选条件。

### 历史订单复购

在「我的订单」列表点击「再来一单」，或在订单详情点击「从订单明细再次购买」，对照当前菜单核对菜品。复购按菜品处理，当前系统没有规格字段，也不会带回历史口味备注。售罄、停售、下架或已从菜单移除的菜品会标明原因，不能加入购物车。

- **数量**：可售菜品默认按原数量选中，可调整份数或移除。原订单中同一道菜的多行明细与购物车中已有的份数合计，不能超过当前库存或单菜 100 份上限。
- **价格**：面板逐项显示历史成交价、当前单价和价差，并按所选菜品与数量显示当前总价。例如，回锅肉从 ¥18.00 涨至 ¥24.68，按确认后的现价加购。若核对期间菜单再次调价，点击「确认加入购物车」时会暂停加购，需核对新价格并再次确认。

确认后只将选中的可售菜品加入现有购物车，不会自动下单或支付。按原流程提交新订单时，订单服务会再次校验价格和库存。复购与常点菜收藏相互独立。

预览接口 `GET /api/order/orders/{id}/again` 和验收示例见 [`order-again/`](order-again/README.md)。从仓库根目录运行 `bash scripts/smoke_reorder.sh --local-demo` 可验证完整流程，环境要求和清理行为见[一键验收历史订单复购](#一键验收历史订单复购)。

### 多人拼单

多人拼单的 API 前缀为 `/api/order/group-carts`。已实现创建、加入/退出、查询拼单、添加/修改本人菜品、查看成员菜品及由创建者提交为订单；创建后 24 小时过期，提交时沿用订单服务的取餐时段、价格和库存校验。用户端「多人拼单」页已接通这些操作：登录用户可创建拼单或输入分享码加入、复制分享码、添加和修改自己的菜品及备注、查看成员明细、退出，创建者还可选择可用取餐时段并提交。拼单码按用户保存在浏览器中，重新进入页面时可恢复并刷新拼单。所有拼单接口均需登录，活动成员可查看其他成员菜品，但只能修改自己的菜品。

运行 `bash scripts/smoke-group-cart.sh` 可启动隔离的真实服务并执行多人拼单 Playwright 冒烟。该用例通过 Playwright `request` 调用真实 API，而不是操作浏览器页面；它验证两名新用户创建和加入拼单、分别添加菜品、修改数量与备注、查询成员明细、由创建者提交订单、提交后拼单状态及修改被拒，并在结束时取消测试订单和清理测试数据。用例依赖今日菜单至少有两道可售且各有至少 2 份库存的菜品，以及至少一个仍有容量的取餐时段；不满足时会失败。默认需要 Docker Compose、JDK 17、Maven、Node.js 22/npm 和 Playwright Chromium；首次运行或缓存未命中时，网络需能访问 Docker 镜像仓库、Maven 仓库及 npm registry，若尚未安装 Chromium 还需能访问 Playwright 浏览器下载源。脚本会创建并清理隔离的 MySQL、Redis、Nacos、RocketMQ 环境。后端另有 10 个 `GroupCartServiceTest` 单元测试。完整接口、权限和限制见 [`group-cart/README.md`](group-cart/README.md)。

### 菜品口味备注

顾客在今日菜单选好菜品后，可在购物车对应菜品下填写或修改「口味备注」，例如「少辣」或「不加葱」。备注为选填，最多 200 字；提交订单后会保存到对应的菜品明细中。顾客可在「我的订单」详情查看备注，商家也可在订单处理页对照每道菜的备注备餐。

### 菜品评价

顾客在「我的订单」打开状态为「已完成」的订单，可对其中实际购买的菜品提交 1–5 星评分和不超过 200 字的短评。同一订单中的同一道菜只能有一条本人评价，提交后可修改或删除。未完成、非本人订单或不属于该订单的菜品不能评价。

菜单卡片显示菜品平均分和评价数。菜品详情展示平均分、有效评价数、分页短评及当前登录用户对该菜的评价；没有评价时会明确显示暂无评价。公开详情允许未登录浏览，登录后可看到本人编辑入口。查询结果中的 `currentUserReviews` 是当前用户对该菜的评价列表，每项包含 `orderId`、`orderItemId`、评分和短评；未登录或尚无本人评价时为空数组。修改和删除后，汇总直接按当前有效评价重新计算。

接口由订单服务提供。`GET /api/order/reviews/dishes/{dishId}?page=1&pageSize=5` 返回汇总、短评页和本人评价；已完成订单的评价通过 `POST`、`PUT` 或 `DELETE /api/order/reviews/orders/{orderId}/items/{orderItemId}` 新建、修改或删除。写入请求体为 `{"rating":5,"content":"味道不错"}`，写入需要登录。完整交互和真实订单验收见 [`dish-reviews/README.md`](dish-reviews/README.md)。

本地 Java 服务和用户端的启动步骤见[本地快速开始](#快速开始--本地开发)。在已有本地演示环境中运行真实 API 冒烟，它会创建、支付并核销订单，然后验证评价新增、修改、另一用户查看汇总和删除：

```bash
MYSQL_PASSWORD="$MYSQL_PASSWORD" bash canteen-backend/scripts/e2e.sh http://localhost:8080
```

### 菜品配料、过敏原与忌口筛选

商家登录后进入「菜品管理」，新增或编辑菜品时填写「食材与配料说明」，并填写饮食标签，例如「素食、纯素、无麸质、无乳制品」，多个标签用逗号分隔。食材和过敏原信息由商家手动维护，系统仅展示并匹配商家声明，不会根据配料或菜名推断，也不独立验证声明内容。标注过敏原时，勾选「已核对本菜品的过敏原信息」，再选择花生、牛奶、鸡蛋、麸质、大豆、甲壳类等常见项，也可填写自定义过敏原。已核对且没有需声明的过敏原时，勾选核对项并将标注留空；没有核对时不要勾选，系统会标为「过敏原信息未提供」。保存后刷新菜品列表可复核，现有价格、库存及每日菜单发布流程不变。

顾客可在「今日菜单」勾选饮食偏好：素食、纯素、无麸质或无乳制品；也可勾选需要避开的常见过敏原，并在「其他过敏原」中填写与商家自定义标注一致的标签（多个标签用逗号分隔）。选择多项饮食偏好时，菜品需匹配每一项；过敏原筛选会排除命中标签的菜品。选中过敏原时，默认隐藏尚未核对、标为「过敏原信息未提供」的菜品；如需查看，可勾选「也显示过敏原信息未提供的菜品」，但这仅会显示未知信息，不能据此认为菜品安全或符合避开条件。这些选择保存在当前设备，可在「个人中心」调整。

今日菜单卡片会显示饮食标签与过敏原提示；打开菜品详情，可查看商家填写的食材和声明。加入购物车后，结算前仍可复核菜品配料及过敏原状态，再按原有流程选择取餐时段并下单。筛选只读取商家提交的信息，不会根据菜名推断过敏原；商家标注不保证没有未列出的过敏原或厨房交叉接触，筛选结果也不是医疗保证。

真实前后端链路由 `frontend/merchant.html`、`frontend/merchant.js` 的菜品表单开始，经 `/api/menu/dishes` 保存到 `canteen-menu`；学生页 `frontend/user.html`、`frontend/user.js` 请求 `/api/menu/daily` 并按所选过敏原及饮食偏好筛选今日菜品。订单记录展示服务端保存的下单时声明快照。接口和实现位置见 [`menu-allergens/README.md`](menu-allergens/README.md)；三道烟测示例菜见 [`dietary-menu/示例菜单.json`](dietary-menu/示例菜单.json)。真实服务冒烟脚本会启动隔离的本地基础设施、Java 服务及 Playwright 浏览器，验证不同标签菜品的筛选、详情提示、加入购物车和下单，并在退出时移除它启动的 Compose 容器和卷：

```bash
bash scripts/smoke-menu-allergens.sh
```

如需快速验证菜单接口，可运行 `bash scripts/smoke_allergen_menu_filter.sh`。脚本会启动同一套隔离的本地样例服务，通过真实 HTTP 请求检查过敏原命中菜品被排除、未命中菜品仍保留，以及无匹配结果时返回空菜单。退出时也会清理本次启动的 Compose 容器和卷。

需要 Docker Compose、JDK 17、Maven、Node.js 22 和已安装的 Playwright Chromium；脚本会在本地构建服务并安装前端依赖。它使用独立的随机端口、数据库和临时配置，不连接共享演示数据库。已有的 `scripts/smoke-dietary-menu.sh` 仍可运行，覆盖忌口偏好、未知声明和完整下单取餐流程。

本机已有 Nacos 和 RocketMQ 时，也可复用它们以减少容器启动开销：设置 `DIETARY_NACOS_ADDR` 与 `DIETARY_ROCKETMQ_NAMESRV`（仅填地址和端口）。脚本只会读取并比对现有 `common.yaml`，内容不一致时会停止，不覆盖共享配置；MySQL、Redis 和验收数据仍在本次隔离的 Compose 环境中。使用本地快速开始中列出的默认端口时：

```bash
DIETARY_NACOS_ADDR=127.0.0.1:18848 \
DIETARY_ROCKETMQ_NAMESRV=127.0.0.1:19876 \
bash scripts/smoke-menu-allergens.sh
```

---

## 快速开始 — 本地开发

### 前置条件

- JDK 17+（推荐 Eclipse Temurin）
- Maven 3.8+
- Docker Desktop 或 Docker Engine + Compose
- Node.js 22+（前端）
- 完整本地开发（基础设施 + 5 个 Java 服务）建议 16 GB+ 内存；仅运行下方隔离冒烟可使用更小的 Docker 内存配额

完整本地联调请按以下顺序执行：先启动 Docker 基础设施，再在 Nacos 发布 `common.yaml`，然后编译后端，依次启动 4 个业务服务和网关，最后启动 Vite 前端。Nacos 配置和基础设施就绪后再启动 Java 服务，否则服务可能无法注册或读取共享配置。

内存有限时，优先运行单项真实服务冒烟，而不是同时启动完整本地栈。冒烟启动器逐个启动依赖容器和 Java 服务：Nacos 堆为 `-Xms256m -Xmx512m`，RocketMQ broker 为 `-Xms256m -Xmx512m`、namesrv 为 `-Xms128m -Xmx256m`，且 broker 禁用 `AlwaysPreTouch`；MySQL buffer pool 为 `192M`，Redis `maxmemory` 为 `96mb`。容器分别限制为 Nacos `768m`、MySQL `512m`、Redis `128m`、namesrv `384m` 和 broker `768m`。实际内存用量取决于主机和启动阶段；构建、Maven/npm 下载及 Playwright 浏览器还会占用本机内存。可从仓库根目录运行收藏冒烟：

```bash
bash scripts/smoke-favorite-dishes.sh
```

脚本使用独立的临时 Compose 项目、端口、数据库和配置，不会复用或改动手动启动的本地开发环境。正常结束、中断或失败退出时都会停止本次启动的 Java 进程，并执行 `docker compose down -v --remove-orphans` 删除本次容器、孤儿容器及卷；清理成功后移除临时运行目录。若 Compose 清理失败，脚本会保留临时配置并打印可重试的清理命令。请一次只运行一个此类冒烟。

手动启动本地基础设施时，`canteen-backend/scripts/docker-compose.yaml` 也使用相同的 RocketMQ/Nacos JVM 上限、MySQL buffer pool 和 Redis 内存限制；该完整基础设施栈适合联调，但与隔离冒烟不同，不会自动清理，停止前请按需使用 `docker compose down`，仅在确定要删除数据卷时使用 `docker compose down -v`。

### 1. 启动基础设施

```bash
cd canteen-backend
# 首次设置时生成仅本机可读的开发凭据；已有文件会保留
if [ ! -f "$HOME/.canteen-local.env" ]; then
  (umask 077
    {
      printf 'export MYSQL_PASSWORD=%q\n' "$(openssl rand -hex 24)"
      printf 'export JWT_SECRET=%q\n' "$(openssl rand -base64 48)"
      printf 'export INTERNAL_TOKEN=%q\n' "$(openssl rand -hex 32)"
    } > "$HOME/.canteen-local.env"
  )
fi
source "$HOME/.canteen-local.env"
docker compose -f scripts/docker-compose.yaml up -d
```

该凭据文件保存在仓库外，不要提交或分享。后续在新终端启动 Java 服务、运行 E2E 或执行需要数据库密码的命令时，先从仓库根目录运行 `cd canteen-backend && source "$HOME/.canteen-local.env"`；每个终端的环境变量互不共享。

等待所有容器就绪（约 30 秒），验证：

```bash
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"
```

应看到 5 个容器：canteen-nacos、canteen-mysql、canteen-redis、canteen-rocketmq-namesrv、canteen-rocketmq-broker。

> Docker Compose 使用非标准端口以避免本地端口冲突：
> - Nacos：`18848`（控制台） / `19848`（gRPC）
> - MySQL：`13306`
> - Redis：`16379`
> - RocketMQ NameServer：`19876`
> - RocketMQ Broker：`20911`
>
> 本地 MySQL 固定使用 `+08:00`，与后端 `Asia/Shanghai` 营业日期保持一致；否则在 UTC 晚间初始化时，演示菜单日期可能比后端查询日期早一天。
>
> 各服务的 `application.yaml` 中默认值已对应上述端口，无需额外配置。

手动停止基础设施但保留数据库数据：

```bash
docker compose -f scripts/docker-compose.yaml down
```

确认不再需要本地数据库和 Nacos 数据时，才加 `-v` 删除持久化卷：

```bash
docker compose -f scripts/docker-compose.yaml down -v
```

基础设施手动验证：

```bash
# Nacos（账号密码均为 nacos）
curl -s http://localhost:18848/nacos/v1/console/health/readiness

# MySQL（需设置环境变量 `MYSQL_PASSWORD`），确认三个数据库已创建
docker exec -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot -e "SHOW DATABASES;"

# Redis
docker exec canteen-redis redis-cli -p 6379 PING

# RocketMQ NameServer
docker logs canteen-rocketmq-namesrv --tail 5
```

### 完整可观测栈

设置 `MYSQL_PASSWORD` 与 `GRAFANA_PASSWORD` 后，从仓库根目录启动完整基础设施、Prometheus 和 Grafana：

```bash
export MYSQL_PASSWORD="$(openssl rand -hex 24)"
export GRAFANA_PASSWORD="$(openssl rand -hex 24)"
docker compose -f deploy/docker-compose.yml up -d
```

此完整可观测栈为 MySQL、Redis、Nacos、RocketMQ NameServer 和 Broker 分别设置 `1g`、`256m`、`768m`、`384m`、`768m` 的容器内存上限；Redis 数据上限为 `128mb`，MySQL InnoDB buffer pool 为 `256M`。Prometheus 和 Grafana 未在 Compose 中设置容器内存上限。以上配置仅适用于 `deploy/docker-compose.yml` 的完整可观测栈，不适用于上方的本地开发基础设施或隔离冒烟环境。

Prometheus 指标目标列表位于 `http://localhost:9090/targets`。Grafana 会在 `http://localhost:3000` 提供智慧食堂仪表盘。为采集主机指标，Java 服务应监听 8080–8084 端口。

### 2. Nacos 配置

浏览器打开 http://localhost:18848/nacos，登录（`nacos` / `nacos`）。

进入 **配置管理 → 配置列表**，点击 **+** 新建配置：

| 字段 | 值 |
|------|-----|
| Data ID | `common.yaml` |
| Group | `DEFAULT_GROUP` |
| 配置格式 | `YAML` |

配置内容（完整版，参考 `scripts/common.yaml`）：

```yaml
spring:
  data:
    redis:
      host: ${REDIS_HOST:localhost}
      port: ${REDIS_PORT:16379}

mybatis-plus:
  mapper-locations: classpath*:/mapper/**/*.xml
  configuration:
    map-underscore-to-camel-case: true
    log-impl: org.apache.ibatis.logging.stdout.StdOutImpl
  global-config:
    db-config:
      logic-delete-field: deletedAt
      logic-delete-value: NOW()
      logic-not-delete-value: "NULL"

jwt:
  secret: ${JWT_SECRET}
  access-token-expiration: 900000
  refresh-token-expiration: 604800000

internal:
  token: ${INTERNAL_TOKEN}

rocketmq:
  name-server: ${ROCKETMQ_NAMESRV:localhost:19876}
  producer:
    group: canteen-producer-group
    send-message-timeout: 3000
    retry-times-when-send-failed: 2

logging:
  pattern:
    console: "%d{ISO8601} %-5level [%X{traceId}] %logger - %msg%n"
  level:
    root: INFO
    com.smartcanteen: DEBUG

management:
  endpoints:
    web:
      exposure:
        include: health,info,prometheus
  metrics:
    tags:
      application: ${spring.application.name}
```

> 各服务通过环境变量或 Nacos 读取 JWT 签名密钥与服务间认证令牌。启动应用前请设置 `JWT_SECRET` 与 `INTERNAL_TOKEN`。
> 也可直接在 Nacos 发布 `scripts/common.yaml` 的完整内容；所有 Java 服务从 `DEFAULT_GROUP` 共享读取 `common.yaml`。

### 3. 编译

```bash
cd canteen-backend
mvn clean package -DskipTests
```

已有本地数据库升级时，执行菜单服务 V006（菜品配料与过敏原声明字段）、V007（窗口营业时段和临时暂停表）、V008（菜品营养字段）及 V009（将营养字段调整为支持一位小数），用户服务 V003（常点菜收藏表）和 V004（常用套餐表），以及订单服务 V005（下单时的菜品配料与过敏原快照）、V006（菜品评价表）和 V007（订单菜品口味备注列）。同一服务的迁移按版本顺序执行；已有 V008 的菜单库只需补执行 V009。订单服务 V006 在 V005 之后、V007 之前执行，并在启动订单服务前完成。用户服务 V003 在 `canteen_user.user_favorite_dish` 建表；如果旧库中存在 `canteen_order.user_favorite_dish`，会自动将其中的收藏复制到新表。执行该迁移的 MySQL 账号需要同时访问 `canteen_user` 和 `canteen_order`。全新数据库由 `canteen-backend/scripts/init-db.sql` 初始化所需的表及字段，无需另外执行这些迁移。以下命令从仓库根目录执行：

```bash
docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot canteen_menu \
  < canteen-backend/canteen-menu/src/main/resources/db/V006__declared_allergens.sql

docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot canteen_menu \
  < canteen-backend/canteen-menu/src/main/resources/db/V007__merchant_window_hours.sql

docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot canteen_menu \
  < canteen-backend/canteen-menu/src/main/resources/db/V008__dish_nutrition.sql

docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot canteen_menu \
  < canteen-backend/canteen-menu/src/main/resources/db/V009__dish_nutrition_decimal_precision.sql

docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot canteen_user \
  < canteen-backend/canteen-user/src/main/resources/db/V003__user_favorite_dish.sql

docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot canteen_user \
  < canteen-backend/canteen-user/src/main/resources/db/V004__user_saved_meals.sql

docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot canteen_order \
  < canteen-backend/canteen-order/src/main/resources/db/V005__dietary_order_item_snapshot.sql

docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot canteen_order \
  < canteen-backend/canteen-order/src/main/resources/db/V006__dish_review.sql

docker exec -i -e MYSQL_PWD="$MYSQL_PASSWORD" canteen-mysql mysql -uroot canteen_order \
  < canteen-backend/canteen-order/src/main/resources/db/V007__order_item_note.sql
```

### 4. 启动服务

严格按顺序启动——先 4 个业务服务，最后网关（网关启动时从 Nacos 发现下游）：
在仓库根目录打开 5 个终端；每个终端都先执行 `cd canteen-backend && source "$HOME/.canteen-local.env"`，再运行对应命令：

```bash
# 终端 1：用户服务 (8081)
java -jar canteen-user/target/canteen-user-1.0.0.jar

# 终端 2：菜品菜单服务 (8082)
java -jar canteen-menu/target/canteen-menu-1.0.0.jar

# 终端 3：订单服务 (8083)
java -jar canteen-order/target/canteen-order-1.0.0.jar

# 终端 4：取餐排队服务 (8084)
java -jar canteen-pickup/target/canteen-pickup-1.0.0.jar

# 终端 5：网关 (8080) — 最后
java -jar canteen-gateway/target/canteen-gateway-1.0.0.jar
```

每个服务看到 `Started XxxApplication in ...` 即启动成功。在 Nacos 控制台 **服务管理 → 服务列表** 中确认 5 个服务全部在线。

### 5. 启动前端

在另一个终端从仓库根目录运行：

```bash
cd frontend
npm ci
npm run dev -- --host 0.0.0.0
```

打开 Vite 显示的本地地址（默认 `http://localhost:5173/`），从首页进入用户端或商家端。前端默认请求 `http://localhost:8080` 的 Java 网关；确认首页和用户端的模式开关显示「开启离线演示」，即当前未启用离线演示。若开关显示「退出离线演示」，点击它切回真实后端模式。

### 用户端下单流程

全新数据库会初始化菜单和库存，但**不会预置顾客账号**。首次使用请在用户端点击「登录」并切换到「注册」，填写手机号、昵称和至少 6 位密码；注册成功后回到「登录」页，用刚注册的手机号和密码登录。

登录后，在「今日菜单」选择窗口并将菜品加入购物车，选择仍有余量的取餐时段后提交订单。订单创建后会自动进入「我的订单」，点击该订单的「确认支付」完成支付；订单列表可点击「刷新订单」手动更新，页面也会每 8 秒自动刷新。若只想浏览或体验 UI、没有启动 Java 服务，可开启离线演示；离线演示中的菜单和订单均为本地模拟数据，不代表真实后端联调结果。

### HTTP API 快速验证

也可从仓库根目录通过网关直接验证菜单、下单和订单查询。注册手机号须为未使用的有效手机号，密码为 6–20 个字符；注册响应中的 `data.accessToken` 可用于后续请求：

```bash
API=http://localhost:8080
curl -sS -X POST "$API/api/user/auth/register" \
  -H 'Content-Type: application/json' \
  -d '{"phone":"13800138000","password":"local-demo-123","nickname":"本地演示"}'
```

如果手机号已注册，请换一个未使用的手机号。将响应里的访问令牌和下方查询返回的值填入变量；菜单查询与取餐时段查询是网关白名单接口，无需令牌。下单需要令牌：

```bash
TOKEN='<注册响应中的 data.accessToken>'

# 查看商户 1 的今日菜单；从 data.items 选择有库存的 dishId
curl -sS "$API/api/menu/daily?merchantId=1"

# 查看可预约时段；从 data.slots 选择仍有余量的 value
curl -sS "$API/api/order/orders/pickup-windows?merchantId=1"

PICKUP_WINDOW='<取餐时段查询结果中的 slots[].value>'
DISH_ID='<今日菜单中有库存的 dishId>'
curl -sS -X POST "$API/api/order/orders" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: local-demo-$(date +%s%N)" \
  -H 'Content-Type: application/json' \
  -d "{\"merchantId\":1,\"pickupWindow\":\"$PICKUP_WINDOW\",\"items\":[{\"dishId\":$DISH_ID,\"quantity\":1}]}"
```

从创建订单响应的 `data.id` 取得订单编号后，可查询当前账号的订单列表和订单详情。`GET /api/order/orders` 与详情接口都需要同一个顾客令牌；服务端只返回该顾客自己的订单。重试下单时请为新的下单意图生成新的 `Idempotency-Key`：

```bash
curl -sS "$API/api/order/orders?page=1&size=20" \
  -H "Authorization: Bearer $TOKEN"

ORDER_ID='<创建订单响应中的 data.id>'
curl -sS "$API/api/order/orders/$ORDER_ID" \
  -H "Authorization: Bearer $TOKEN"
```

### 6. 运行 E2E 测试

```bash
cd canteen-backend
source "$HOME/.canteen-local.env"
bash scripts/e2e.sh http://localhost:8080
```

运行前应保持第 1–5 步启动的基础设施、Nacos 配置、5 个 Java 服务和网关在线，并确认 `MYSQL_PASSWORD` 来自同一个 `$HOME/.canteen-local.env`。脚本还需要 `python3`，并使用本地 `canteen-mysql` 数据库里的 C01 演示菜单；它验证数量与库存限制、窗口预约、顾客支付、商家队列、换菜、备餐完成后的取餐码、商家取消和核销。脚本会清理临时取消订单和测试评价，但会留下已取餐的成功订单及两个测试账号，因此只对本地演示数据库运行。浏览器操作见 [`meal-preorder/README.md`](meal-preorder/README.md)。

### 7. 运行收藏与订单复购冒烟脚本

从仓库根目录运行收藏冒烟脚本，可在真实用户端验证双账号隔离、重新登录后的收藏持久化、当前价格和供应状态更新，以及可售菜品加入现有购物车：

```bash
bash scripts/smoke-favorite-dishes.sh
```

历史订单复购仍可单独运行。该脚本创建并支付一笔来源订单，验证列表与详情的复购入口，以及历史菜品在价格变化、售罄或不在当前菜单时的预览、调整和加入购物车。预览与加购期间订单数不变，随后按原有下单流程结账，创建状态为 `CREATED` 且未支付的新订单；退出时清理测试订单、账号和隔离环境。两项隔离环境冒烟测试都需要 Docker Compose、JDK 17、Maven、Node.js 22/npm 和 Playwright Chromium。

```bash
bash scripts/smoke_reorder.sh --local-demo
```

## 本地回放

本项目有三种本地体验方式，请先按目标选择：

- **离线演示**：只启动 Vite 前端，使用浏览器本地模拟数据；适合快速查看页面和交互，不会访问或验证 Java 服务、数据库或消息队列。
- **真实服务回放**：按[快速开始 — 本地开发](#快速开始--本地开发)启动基础设施、Nacos、5 个 Java 服务和前端，退出「离线演示」后再操作页面或调用网关 API；结果来自当前本地数据库。
- **隔离冒烟回放**：运行下表中的脚本，由脚本临时启动所需依赖和服务，结束时清理容器、卷和临时文件；适合复现 CI 或单项功能，不会改动手动启动的本地开发环境。

### 离线演示

不需要启动后端时，从仓库根目录运行：

```bash
cd frontend
npm ci
npm run dev -- --host 0.0.0.0
```

打开 Vite 输出的地址（默认 `http://localhost:5173/`），点击「开启离线演示」。离线演示中的账号、菜单、购物车和订单都保存在浏览器模拟器中；要进行真实联调，请点击「退出离线演示」，并确认按钮文字恢复为「开启离线演示」。

### 真实服务与隔离冒烟

常用回放命令如下。表格前六个冒烟命令会自行创建隔离环境并在结束时清理：

本次 CI 恢复验收使用精简 Python 脚本直接访问已经启动的网关，不伪造服务或替换测试：

```bash
python3 scripts/smoke_canteen_ci_recovery.py \
  --base-url http://localhost:8080 \
  --output-dir "$TMPDIR/smoke-canteen-ci-recovery"
```

脚本依次回放 `GET /api/menu/merchants/1/window-hours`（查询营业时间）、
`GET /api/menu/daily?merchantId=1`（获取今日菜单）和
`GET /api/menu/daily/availability?merchantId=1&date=not-a-date&from=11:00&until=13:00`
（验证异常日期提示）。每个请求都会保存请求、响应头、原始响应和解析后的 JSON；输出目录包含
`window-hours.json`、`daily-menu.json`、`invalid-menu-date.json` 与汇总文件 `summary.json`。
汇总文件中的 `passed` 必须为 `true`，脚本才会返回成功。若网关使用其他地址，可替换
`--base-url`，也可设置 `SMOKE_API_BASE_URL`。

| 回放目标 | 命令 |
|------|------|
| 直接回放营业时间、今日菜单和非法日期提示 | `python3 scripts/smoke_canteen_ci_recovery.py --base-url http://localhost:8080 --output-dir "$TMPDIR/smoke-canteen-ci-recovery"` |
| 复现 CI 后端检查，并验收窗口营业时间真实 HTTP API | `bash scripts/smoke_canteen_ci_recovery.sh` |
| 只验收窗口营业时间 HTTP API | `bash scripts/smoke-window-hours-api.sh` |
| 验收窗口营业时间的商家端到学生端浏览器流程 | `bash scripts/smoke-window-hours.sh` |
| 验收商家维护过敏原、菜单筛选和详情 | `bash scripts/smoke-menu-allergens.sh` |
| 验收常点菜收藏、重新登录和加入购物车 | `bash scripts/smoke-favorite-dishes.sh` |
| 验收历史订单复购 | `bash scripts/smoke_reorder.sh --local-demo` |
| 在已按快速开始启动的完整本地栈上运行端到端 API 流程 | `cd canteen-backend && source "$HOME/.canteen-local.env" && bash scripts/e2e.sh http://localhost:8080` |

表格前六个冒烟命令会自行创建隔离环境并在结束时清理；最后一个 E2E 命令复用前文手动启动的本地栈，不会替用户启动或停止服务。隔离脚本通常需要 Docker Compose、JDK 17、Maven、curl、OpenSSL 和 Python 3；浏览器冒烟还需要 Node.js 22/npm 及 Playwright Chromium。每个脚本的输出会说明缺少的依赖和清理结果。完整 Maven、Vitest、构建及 CI 对照命令见[测试](#测试)；若要查看浏览器操作轨迹，可按对应功能文档中的说明打开 Playwright trace。

---

## 使用 IntelliJ IDEA 运行和测试

### 1. 导入项目

在 IDEA 中选择 **文件（File）→ 打开（Open）**，再选择 `canteen-backend/pom.xml` 并以项目方式打开（Open as Project）。等待 IDEA 完成索引（首次约 3–5 分钟）。

配置检查：
- **文件（File）→ 项目结构（Project Structure）→ 项目（Project）**：SDK 选择 JDK 17，语言级别（Language level）选择 17。
- **文件（File）→ 设置（Settings）→ 构建、执行、部署（Build, Execution, Deployment）→ 编译器（Compiler）→ 注解处理器（Annotation Processors）**：勾选 **启用注解处理（Enable annotation processing）**，以支持 Lombok。
- **文件（File）→ 设置（Settings）→ 插件（Plugins）**：确认已安装 **Lombok** 插件。

### 2. 创建运行配置

依次打开以下 5 个应用程序启动类，点击类名左侧的绿色 ▶，IDEA 会自动创建运行配置：

```
canteen-user/src/main/java/com/canteen/user/UserApplication.java
canteen-menu/src/main/java/com/canteen/menu/MenuApplication.java
canteen-order/src/main/java/com/canteen/order/OrderApplication.java
canteen-pickup/src/main/java/com/canteen/pickup/PickupApplication.java
canteen-gateway/src/main/java/com/canteen/gateway/GatewayApplication.java
```

> 默认环境变量无需额外配置——所有服务的 `application.yaml` 已有本地开发默认值。如需自定义，请在 **运行（Run）→ 编辑配置（Edit Configurations）→ 环境变量（Environment variables）** 中设置。

### 3. 运行测试

- 单个类：打开测试类，点击类名左侧 ▶ → **运行（Run）**。
- 单个模块：右键模块目录 → **运行“全部测试”（Run 'All Tests'）**。
- 全部测试：右键 `canteen-backend` → **运行“canteen-backend 中的测试”（Run 'Tests in canteen-backend'）**。

或使用 Maven 命令行：

```bash
cd canteen-backend
# 全部测试（与 CI 一致）
mvn -Daether.connector.http.retryHandler.count=5 -Dmaven.wagon.http.retryHandler.count=5 test
# 单模块
mvn test -pl canteen-order
mvn test -pl canteen-order -Dtest=OrderStateMachineTest                      # 单类
mvn test -pl canteen-order -Dtest=OrderStateMachineTest#testAcceptTransition # 单方法
```

单元测试全部使用 Mockito，不需要数据库或 Redis。集成测试必须能访问 Docker daemon 并实际启动 Testcontainers Redis 容器；Docker 不可用或镜像拉取失败时测试会报错，不能视为跳过或通过。集成测试固定使用 Amazon ECR Public 的 Redis 镜像摘要及 GHCR 上的 Testcontainers Ryuk 镜像摘要，避免依赖 Docker Hub 的镜像拉取可达性。

### 4. 调试接口

推荐使用 IDEA 内置 HTTP Client。新建 `scratches/canteen.http`：

```http
### 注册
POST http://localhost:8080/api/user/auth/register
Content-Type: application/json

{"phone":"13955550101","studentNo":"2099001","password":"test123456","nickname":"测试"}

### 登录
POST http://localhost:8080/api/user/auth/login
Content-Type: application/json

{"phone":"13955550101","loginType":"password","password":"test123456"}

### 查菜品
GET http://localhost:8080/api/menu/dishes?onShelf=1
Authorization: Bearer {{token}}
```

### 5. 常见问题

| 现象 | 原因 / 解决 |
|------|------|
| 编译报 `cannot find symbol`（Lombok） | 未启用注解处理或未安装 Lombok 插件 |
| 网关返回 503 | 下游服务还未注册到 Nacos，等待 30 秒后重试 |
| WebSocket 连不上 | 应通过网关 `ws://localhost:8080/ws/screen`，不要直连 8084 |
| `mvn test` 容器集成测试失败 | 确认 Docker daemon 可用，并检查 Amazon ECR Public 与 GHCR 镜像拉取是否可达；容器集成测试失败时不能当作跳过或通过 |
| MySQL 连接被拒绝 | 确认 Docker Compose 已启动，端口为 `13306` 而非默认 3306 |
| RocketMQ 相关功能不可用 | `sendDefaultImpl call timeout` 表示 Broker 端口映射问题；不影响下单流程（已做异常容错） |

---

## K3S 集群部署

完整步骤详见 [`docs/K3S部署方案说明.md`](docs/K3S部署方案说明.md)。概要命令：

静态前端可在 GitHub Pages 以演示模式预览，访问对应的用户端、商家端或大屏页面即可自动启用本地模拟数据。启动本地前端测试与构建：

```bash
cd frontend
npm ci
npm test
npm run build
```

真实浏览器冒烟测试需先启动本地 Docker 基础设施和 Java 服务（网关默认 `http://localhost:8080`），并让本地 `canteen-mysql` 容器保留当天的演示菜单。首次运行安装 Chromium，然后执行：

```bash
npx playwright install chromium
MYSQL_PASSWORD="$MYSQL_PASSWORD" npm run test:e2e
```

Playwright 会启动自己的 Vite 页面并访问真实 Java API。测试覆盖菜单搜索与过敏原详情，也会从顾客页面选餐、验证库存数量上限、预约窗口并取消测试订单。现有菜单浏览测试会临时创建菜品及菜单关联，并在结束时清理；请只对本地演示数据库运行。

部署与并发验证步骤详见 [`docs/部署与压测.md`](docs/部署与压测.md)。概要命令：

```bash
# 1. 替换 deploy/apps/secrets.yaml 中的所有 REPLACE_ME_* 占位符
#    建议使用 openssl rand -base64 48 生成 JWT 签名密钥
#    建议使用 openssl rand -hex 32 生成服务间认证令牌

# 2. 构建并推送镜像
cd canteen-backend
mvn clean package -DskipTests
for svc in gateway user menu order pickup; do
  docker build -t your-registry/canteen/${svc}-service:1.0.0 ./canteen-${svc}
  docker push your-registry/canteen/${svc}-service:1.0.0
done

# 3. 部署基础设施
kubectl apply -k deploy/infra/

# 4. 在 Nacos 中创建 common.yaml 共享配置（同上文）

# 5. 部署应用
kubectl apply -k deploy/apps/

# 6. 验证
kubectl get pods -n canteen
bash scripts/e2e.sh http://<NODE_IP>:30080
```

---

## API 速查

所有接口均通过网关 `http://localhost:8080` 访问（K3S 中为 `http://<node>:30080`）。除网关白名单路径外，接口均需 `Authorization: Bearer <token>`；白名单包括登录/注册、公开菜单 `/api/menu/**`、WebSocket 和大屏队列等。

### 用户服务

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/user/auth/register` | 注册（手机号+学工号+密码） |
| POST | `/api/user/auth/login` | 登录（password 或 sms） |
| POST | `/api/user/auth/refresh` | 刷新 Token |
| POST | `/api/user/auth/logout` | 登出（Token 加入黑名单） |
| GET | `/api/user/users/me` | 查询个人信息 |
| PUT | `/api/user/users/me` | 修改个人信息 |
| POST | `/api/user/saved-meals` | 保存套餐（名称、窗口及菜品组合） |
| GET | `/api/user/saved-meals` | 查询当前账号的套餐列表 |
| PUT | `/api/user/saved-meals/{id}` | 更新套餐名称和菜品组合（完整替换） |
| GET | `/api/user/saved-meals/{id}` | 查询套餐和当前菜单状态、价格 |

### 菜品菜单服务

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/menu/dishes` | 菜品列表（支持 merchantId/onShelf 过滤，分页） |
| GET | `/api/menu/dishes/{id}` | 菜品详情 |
| POST | `/api/menu/dishes` | 新增菜品 |
| PUT | `/api/menu/dishes/{id}` | 修改菜品 |
| PUT | `/api/menu/dishes/{id}/on-shelf` | 上下架切换 |
| POST | `/api/menu/daily` | 发布今日菜单（设置库存） |
| GET | `/api/menu/daily` | 查询今日菜单（可选 `maxPriceCents` 按单份价格上限筛选，单位为分） |
| GET | `/api/menu/daily?date=YYYY-MM-DD` | 查询指定日期菜单 |
| GET | `/api/menu/daily/availability?merchantId=1&date=YYYY-MM-DD&from=11:00&until=13:00&maxPriceCents=1200` | 查询指定日期、完整覆盖时段且不超过单份价格上限的菜品及库存状态（无需 Token；价格参数可选，单位为分） |

`POST /api/menu/dishes` 和 `PUT /api/menu/dishes/{id}` 可选接收每份营养字段：`caloriesKcal`（千卡）、`proteinGrams`、`carbsGrams`、`fatGrams`、`fiberGrams`、`sugarGrams`（克）及 `sodiumMg`（毫克）。菜品详情和每日菜单响应会返回这些字段，未录入的值为 `null`。

可用性接口要求 `merchantId`、ISO 日期 `date` 和 `from`/`until` 时间参数，且 `from < until`。响应 `data` 包含查询条件和 `items`；菜品项包含 `dishId`、`name`、`priceCents`、`stockLeft`、`status`、`available`、`updatedAt`。仅纳入供应时段完整覆盖所查区间的菜品；状态为 `SOLD_OUT`（库存为零或已售罄）、`UNAVAILABLE`（下架或菜品缺失）、`LOW_STOCK`（库存不高于阈值，未设置阈值时为 5）或 `AVAILABLE`。`LOW_STOCK` 与 `AVAILABLE` 的 `available` 为 `true`。没有当日菜单时返回空 `items`；商户不存在时返回错误码 `20005`。网关 `/api/menu/**` 已在白名单中，此接口无需 Bearer Token。直连示例见[菜单时段可用性查询](#菜单时段可用性查询)。

### 订单服务

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/order/orders` | 下单（Header 带 `Idempotency-Key` 防重复） |
| GET | `/api/order/orders` | 我的订单列表（分页） |
| GET | `/api/order/orders/{id}` | 订单详情 |
| GET | `/api/order/orders/{id}/again` | 按当前售价和库存预览历史订单复购 |
| GET | `/api/order/reviews/dishes/{dishId}` | 查询菜品评分汇总、分页短评和当前用户评价 |
| POST | `/api/order/reviews/orders/{orderId}/items/{orderItemId}` | 对本人已完成订单中的菜品新增评价 |
| PUT | `/api/order/reviews/orders/{orderId}/items/{orderItemId}` | 修改本人对该订单菜品的评价 |
| DELETE | `/api/order/reviews/orders/{orderId}/items/{orderItemId}` | 删除本人对该订单菜品的评价 |
| GET | `/api/user/favorites` | 查询当前账号的常点菜 |
| PUT | `/api/user/favorites/{dishId}` | 收藏菜品（JSON 提供 `merchantId`） |
| DELETE | `/api/user/favorites/{dishId}` | 取消收藏 |
| PUT | `/api/order/orders/{id}/accept` | 商家接单（PAID → PREPARING） |
| PUT | `/api/order/orders/{id}/start` | 开始制作（PAID → PREPARING） |
| PUT | `/api/order/orders/{id}/ready` | 标记为可取并入队（PREPARING → READY_FOR_PICKUP） |
| GET | `/api/order/orders/pickup-code/{code}` | 商家按取餐码查询自有订单 |
| PUT | `/api/order/orders/pickup-code/{code}/pickup` | 商家确认领取（READY_FOR_PICKUP → COMPLETED） |
| GET | `/api/order/orders/pickup-board?counterId=C01` | 公开读取窗口可取号码（可加 `pickupWindow` 筛选） |
| PUT | `/api/order/orders/{id}/cancel?reason=...` | 取消订单（库存回滚） |

### 多人拼单服务

所有端点都需要 Bearer JWT，且仅活动成员可查询拼单或成员菜品；修改菜品仅限本人，只有创建者可以提交。请求/响应示例、状态与库存规则见 [`group-cart/README.md`](group-cart/README.md)。

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/order/group-carts` | 创建拼单（`merchantId`） |
| GET | `/api/order/group-carts/{code}` | 查询完整拼单（活动成员） |
| POST | `/api/order/group-carts/{code}/join` | 加入或重新加入拼单 |
| POST | `/api/order/group-carts/{code}/leave` | 退出拼单并移除本人菜品 |
| POST | `/api/order/group-carts/{code}/items` | 添加菜品（`dishId`、`quantity`、可选 `note`） |
| PUT | `/api/order/group-carts/{code}/items/{itemId}` | 修改本人菜品 |
| GET | `/api/order/group-carts/{code}/members/{targetUserId}/items` | 查询成员菜品（活动成员） |
| POST | `/api/order/group-carts/{code}/submit` | 创建正式订单（`pickupWindow`，仅创建者） |

### 取餐排队服务

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/pickup/queues/{counterId}` | 查询取餐服务队列快照；大屏号码列表读取订单服务的安全投影 |
| GET | `/api/pickup/queues/{counterId}/eta` | 查询指定窗口的备餐预计时间 |
| POST | `/api/pickup/queues/{counterId}/call` | 商家叫下一位可取订单并推送叫号事件 |
| POST | `/api/pickup/pickups/verify` | 商家核销取餐码并完成原订单 |
| WS | `ws://localhost:8080/ws/screen` | STOMP 实时推送，订阅 `/topic/screen/{counterId}` 或 `/topic/eta/{counterId}` |

按取餐码查询和确认领取需要商家令牌，并携带 `X-User-Role: merchant`、`X-Merchant-Id` 请求头；服务端会校验订单归属，且只允许核销可取餐订单。取餐屏的安全列表查询只需窗口编号，不传认证令牌；叫号和 `/api/pickup/pickups/verify` 接口需要商家或管理员令牌。接口请求示例、权限说明和浏览器流程见[取餐叫号与大屏演示](docs/取餐叫号与大屏演示.md)。

### 测试数据

`canteen-backend/scripts/init-db.sql` 在 Docker Compose 初次启动时自动执行，写入：

| 类型 | 数据 |
|------|------|
| 用户 | 通过注册创建；初始化不写入演示密码 |
| 商户与菜品 | C01 川味、C02 粤味、C03 面食；8 道虚构菜品，含价格、过敏原和营养信息 |
| 每日菜单与库存 | 当前日期的菜单按数据库时间生成可售时间，每道菜初始及剩余库存各 30 份 |
| 取餐时段 | 每日菜单售卖时间拆为半小时窗口，每个窗口初始容量 12 单；取消订单会释放名额 |

已有数据库升级到窗口预约容量时，先按原步骤应用 `canteen-order/src/main/resources/db/V003__add_pickup_window.sql`，再应用 `V004__seed_pickup_window_capacity.sql`。全新数据库会由 `canteen-backend/scripts/init-db.sql` 创建表并预置当天窗口。

---

## 测试

### 测试概况

| 类型 | 范围 | 命令 |
|------|------|------|
| 单元测试 | 60+ 个用例，覆盖 Service/Controller/Filter/状态机/消息监听器 | `cd canteen-backend && mvn test` |
| 窗口营业状态单元与控制器测试 | 覆盖未配置、营业区间边界、时段间隙、下一营业时间、暂停恢复及重叠/跨午夜配置拒绝 | `cd canteen-backend && mvn -pl canteen-menu -am -Dtest=WindowHoursServiceTest,WindowHoursControllerTest -Dsurefire.failIfNoSpecifiedTests=false test` |
| 窗口营业时间真实 HTTP API 冒烟 | 隔离启动 MySQL、Redis 和当前工作区菜单服务，以固定 `Asia/Shanghai` 时钟检查未配置、未开门、开门、暂停持久化及到达恢复时间后的状态 | `bash scripts/smoke-window-hours-api.sh` |
| 后端 CI 与营业时间 API 联合验收 | 先运行 CI 后端 Maven 测试，再执行隔离的窗口营业时间 HTTP API 冒烟 | `bash scripts/smoke_canteen_ci_recovery.sh` |
| 集成测试 | 18 个用例（H2 内存库 + Testcontainers Redis） | `cd canteen-backend && mvn test -Dtest="*IntegrationTest"` |
| 菜单时段可用性单元与控制器测试 | 覆盖按完整供应时段筛选、库存状态、价格上限、边界值、空价排除、无菜单和错误时间范围 | `cd canteen-backend && mvn -pl canteen-menu -am -Dtest=DailyMenuServiceTest,DailyMenuAvailabilityControllerTest -Dsurefire.failIfNoSpecifiedTests=false test` |
| 菜单时段可用性真实服务冒烟 | 隔离启动 MySQL、Redis、Nacos 和菜单服务，验证商户/日期筛选、完整时段覆盖、库存状态、无菜单日期及未知商户；需 Docker、Docker Compose、Maven、Java 和本地镜像/网络可用 | `bash scripts/smoke_menu_availability.sh` |
| 预算内单品价格筛选真实服务冒烟 | 构建并启动真实菜单服务，使用隔离 MySQL/Redis 与同日 8/12/18 元合成菜品，通过真实 HTTP 验证预算边界、无预算原行为、空结果、日期隔离和营业时段隔离 | `bash scripts/smoke_canteen_budget_menu.sh` |
| E2E 冒烟 | 完整业务流程，需全部服务运行和本地 C01 演示数据 | `cd canteen-backend && source "$HOME/.canteen-local.env" && bash scripts/e2e.sh http://localhost:8080` |
| 浏览器菜单与预订冒烟 | 顾客真实 UI 选餐、库存限量、预约窗口和取消订单；另测菜单营养/过敏原，需本地服务和 Docker MySQL | `cd frontend && MYSQL_PASSWORD="$MYSQL_PASSWORD" npm run test:e2e` |
| 过敏原筛选真实服务冒烟 | 商家维护过敏原，学生对比筛选当前菜单、查看详情、结算前核对成分、下单并检查订单声明快照 | `bash scripts/smoke-menu-allergens.sh` |
| 忌口筛选真实服务冒烟 | 商家维护标注，顾客验证花生筛选与未知菜品、完成原有下单和取餐流程 | `bash scripts/smoke-dietary-menu.sh` |
| 常点菜收藏真实服务冒烟 | 验证双账号隔离、重新登录持久化、当前价格和供应状态、可售菜品加入现有购物车 | `bash scripts/smoke-favorite-dishes.sh` |
| 快捷套餐真实服务冒烟 | 验证从购物车保存与编辑套餐、检查价格和售罄提示、替换缺货菜品并核对购物车总价 | `SMOKE_E2E_GREP='真实服务保存并编辑套餐、替换缺货菜品后加入当前购物车' SMOKE_VERIFY_DIETARY=0 bash scripts/smoke-dietary-menu.sh` |
| 历史订单复购真实服务冒烟 | 隔离启动真实服务和浏览器，验证价格变化、售罄、下架和不在当日菜单的菜品，确认预览与加购不创建订单，并在原结账流程创建未支付的新订单 | `bash scripts/smoke_reorder.sh --local-demo` |
| 顾客订单状态真实服务冒烟 | 运行「顾客查询订单状态、预计取餐时间和状态时间线」Playwright 测试 | `python scripts/smoke_order_status.py` |
| 多人拼单真实服务 API 冒烟 | 通过 Playwright API 请求验证双用户创建、加入、改菜品、查成员明细、提交和提交后禁止修改；非浏览器 UI 验收 | `bash scripts/smoke-group-cart.sh` |
| 多人拼单单元测试 | 10 个 `GroupCartServiceTest` 用例，覆盖成员退出与重入、库存校验、过期、提交幂等及库存竞态等 | `cd canteen-backend && mvn -pl canteen-order -am -Dtest=GroupCartServiceTest -Dsurefire.failIfNoSpecifiedTests=false test` |

### CI 本地复验

官方工作流位于 [`ci.yml`](.github/workflows/ci.yml)，后端和前端分别在独立作业中执行。使用 JDK 17 和 Node.js 22，在仓库根目录运行以下命令可复验相同的检查：

```bash
# 后端（对应 backend job）
cd canteen-backend
mvn -Daether.connector.http.retryHandler.count=5 \
  -Dmaven.wagon.http.retryHandler.count=5 test

# 前端（对应 frontend job）
cd ../frontend
npm ci
npm test
npm run build
```

主分支构建时，工作流还会设置 `VITE_DEMO_DEFAULT=true`；需要复现该构建行为时，将最后一条命令替换为：

```bash
VITE_DEMO_DEFAULT=true npm run build
```

### 测试文件明细

| 模块 | 测试类 | 用例数 | 类型 | 覆盖内容 |
|------|--------|--------|------|----------|
| common | JwtTokenProviderTest | 4 | 单元 | Token生成/验证/过期 |
| gateway | JwtAuthGlobalFilterTest | 3 | 单元 | 白名单放行/缺Token/无效Token |
| gateway | RateLimitFilterTest | 2 | 单元 | IP计数限流/登录IP限流 |
| user | AuthServiceTest | 6 | 单元 | 注册/登录/登出/刷新 |
| user | UserControllersTest | 3 | 单元 | 控制器接口 |
| menu | DishServiceTest | 7 | 单元 | 菜品CRUD/上下架/onShelf过滤 |
| menu | StockServiceTest | 7 | 单元 | 库存扣减/回滚/数值容错 |
| menu | DishControllerTest | 2 | 单元 | 控制器接口 |
| menu | MenuServiceIntegrationTest | 8 | 集成 | 库存扣减/不足/回滚/批量原子/低库存预警 |
| order | OrderStateMachineTest | 8 | 单元 | 状态机全部路径覆盖 |
| order | OrderTimeoutListenerTest | 3 | 单元 | RocketMQ超时消费/无效ID/异常容错 |
| order | OrderControllerTest | 5 | 单元 | 下单/接单/取消/查询 |
| order | GroupCartServiceTest | 10 | 单元 | 成员退出与重入/菜品及库存校验/过期/提交与幂等/库存竞态 |
| order | OrderServiceIntegrationTest | 6 | 集成 | 下单/状态流转/取消/幂等/非法操作/详情 |
| pickup | PickupQueueServiceTest | 5 | 单元 | 入队/叫号/核销/异常 |
| pickup | PickupControllerTest | 2 | 单元 | 大屏/叫号接口 |
| pickup | PickupQueueServiceIntegrationTest | 4 | 集成 | 入队→叫号→核销/空队/无效码/多窗口 |

> 单元测试全部基于 Mockito，无需任何外部依赖。集成测试使用 Testcontainers 启动真实 Redis 容器，必须提供可用的 Docker 环境；Docker 不可用或镜像拉取失败时测试会明确失败，不会跳过。Redis 与 Ryuk 镜像分别从 Amazon ECR Public 和 GHCR 拉取并固定摘要。

详细结果见 [`docs/测试报告.md`](docs/测试报告.md)。

---

## 安全配置

仓库中所有密码和密钥均为开发环境占位值，不可用于生产。

| 配置项 | 用途 | 生产环境来源 |
|--------|------|------|
| `jwt.secret` | JWT HS256 签名密钥（≥256 bit） | 环境变量 `JWT_SECRET` 或 Nacos `common.yaml` |
| `internal.token` | 服务间 Feign 调用的 `X-Internal-Token` | 环境变量 `INTERNAL_TOKEN` 或 Nacos `common.yaml` |
| 数据库密码 | MySQL root 密码 | K3S 中由 `deploy/apps/secrets.yaml` 提供 |

部署前务必完成以下安全配置：

1. 替换 `deploy/apps/secrets.yaml` 中所有 `REPLACE_ME_*` 占位符
2. 在 Nacos 中显式设置 `jwt.secret` 和 `internal.token` 为强随机值

生成强随机值：

```bash
openssl rand -base64 48 | tr -d '\n'   # JWT 签名密钥（至少 256 位）
openssl rand -hex 32                    # 服务间认证令牌
```

---

## 文档索引

| 文档 | 路径 |
|------|------|
| 开发路线 | [`docs/roadmap.md`](docs/roadmap.md) |
| 部署与压测 | [`docs/部署与压测.md`](docs/部署与压测.md) |
| 架构设计文档 | [`docs/架构设计文档.md`](docs/架构设计文档.md) |
| K3S 部署方案 | [`docs/K3S部署方案说明.md`](docs/K3S部署方案说明.md) |
| 需求规格说明书 | [`docs/需求规格说明书.md`](docs/需求规格说明书.md) |
| 概要设计说明书 | [`docs/概要设计说明书.md`](docs/概要设计说明书.md) |
| 详细设计说明书 | [`docs/详细设计说明书.md`](docs/详细设计说明书.md) |
| 测试用例 | [`docs/测试用例.md`](docs/测试用例.md) |
| 测试报告 | [`docs/测试报告.md`](docs/测试报告.md) |
| 多人拼单功能范围与接口说明 | [`group-cart/README.md`](group-cart/README.md) |
