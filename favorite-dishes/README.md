# 我的常点

顾客可从今日菜单或菜品详情收藏喜欢的菜。菜品不需要出现在历史订单中；收藏只属于当前登录账号。打开「我的常点」后，系统会读取菜品当前的名称、价格、所属窗口、供应时段和售卖状态，不保存历史价格或订单菜品快照。今日未供应、已售罄、下架或所在窗口暂停接单的菜仍可辨认和取消收藏，但不能加入购物车。可售菜品加入原有购物车，并继续走原有结算流程。

## 页面使用

1. 按根目录 [`README.md`](../README.md) 启动真实 Java 服务和前端，并登录顾客账号。
2. 在「今日菜单」打开一道菜的详情，点击收藏；再次点击可取消。
3. 打开顶部导航的「我的常点」，核对收藏状态、当前价格、窗口/供应信息和可售状态。点击可售菜品的「加入购物车」后，去现有购物车检查菜品，并按原流程结算。
4. 登出并重新登录，确认收藏仍在。使用另一顾客账号登录，确认它看不到第一个账号的收藏；两个账号可分别收藏同一道菜，互不影响。
5. 用商家账号在「菜品管理」调整该菜价格或下架，或临时暂停所属窗口接单，再返回顾客的收藏列表刷新。列表应显示最新价格和状态；暂停期间标记为「窗口临时暂停接单」，下架后仍能取消收藏，不可售菜品不能加入购物车。恢复接单、上架菜品并确保其在当前供应时段有库存后，再验证可售菜品加入购物车。

## 接口

所有接口通过网关访问，并使用当前顾客的 Bearer Token。网关从令牌取得用户 ID，客户端不能指定收藏所属用户。

```http
GET /api/user/favorites
Authorization: Bearer <顾客令牌>

PUT /api/user/favorites/{dishId}
Authorization: Bearer <顾客令牌>
Content-Type: application/json

{"merchantId": 1}

DELETE /api/user/favorites/{dishId}
Authorization: Bearer <顾客令牌>
```

`PUT` 可重复调用；同一顾客对同一道菜只有一条收藏。列表每次读取菜品和库存服务中的当前数据，收藏表仅保留菜品 ID、所属窗口和名称快照，以便下架或删除后仍显示可识别的记录。加购继续使用点餐前端现有购物车逻辑，不会创建订单，也不需要历史订单。

## 数据库升级

已有本地数据库需先应用用户服务 V003 收藏表迁移，再启动用户服务。该迁移在 `canteen_user.user_favorite_dish` 建表；如果 `canteen_order.user_favorite_dish` 仍存在，会自动复制其中的收藏，因此执行账号需要同时访问 `canteen_user` 和 `canteen_order`。迁移文件为 `canteen-backend/canteen-user/src/main/resources/db/V003__user_favorite_dish.sql`。本地开发环境的执行命令见根目录 [`README.md`](../README.md) 的数据库升级步骤；全新数据库由 `canteen-backend/scripts/init-db.sql` 在 `canteen_user` 创建收藏表。

## 真实服务冒烟

从仓库根目录运行：

```bash
bash scripts/smoke-favorite-dishes.sh
```

脚本使用隔离的本地服务和浏览器流程验证双账号隔离、重新登录持久化、价格与售卖状态更新，以及可售菜品加入购物车。它不会依赖历史订单或发起支付；需要 Docker Compose、JDK 17、Maven、Node.js 22 和 Playwright Chromium，脚本结束时会清理本次启动的 Compose 容器和卷。
