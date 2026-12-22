# 菜品过敏原维护与筛选

本功能让商家在现有菜品维护流程中填写配料、过敏原声明和饮食标签，让学生按避开项及素食、纯素、无麸质、无乳制品等偏好筛选当日可点菜品，并在菜品卡片、详情与购物车入口查看商户提供的信息。偏好可在「我的」中设置并保存在当前设备，也可直接在今日菜单调整；筛选结果仍走现有购物车、结算和下单流程。

实现接在现有菜品服务与点餐前端：商家维护入口见 [`frontend/merchant.html`](../frontend/merchant.html) 和 [`frontend/merchant.js`](../frontend/merchant.js)，学生筛选、详情、购物车和订单展示见 [`frontend/user.html`](../frontend/user.html) 和 [`frontend/user.js`](../frontend/user.js)。

## 页面、接口与服务接线

| 场景 | 前端入口与动作 | 网关接口 | 服务端落点 |
|------|----------------|----------|------------|
| 商家新增或编辑声明 | `merchant.html` 菜品表单填写 `#df-ingredients`、选择 `[data-common-allergen]` 并设置 `#df-allergen-info-provided`；`merchant.js` 保存 | `POST /api/menu/dishes`、`PUT /api/menu/dishes/{id}`，提交 `ingredients`、`allergens`、`allergenInfoProvided`、`dietaryTags` | `canteen-menu` 的 `DishController` / `DishService`；字段迁移见 `canteen-backend/canteen-menu/src/main/resources/db/V006__declared_allergens.sql` |
| 学生按标签过滤今日菜单 | `user.html` 的过敏原与饮食偏好勾选项；「我的」页可保存同一组偏好；`user.js` 的 `loadDishes()` 发送筛选参数 | `GET /api/menu/daily?merchantId=…&dietaryTags=vegetarian&excludedAllergens=花生&includeUnknownAllergens=false` | `canteen-menu` 的 `DailyMenuController` / `DailyMenuService`；从当日已发布菜单过滤标签，排除过敏原命中项及默认隐藏的未知声明项 |
| 查看菜品及下单前复核 | 菜品卡片、`openDishDetails()` 详情和 `renderCart()` 结算区展示商家填写的成分与声明状态 | 菜品信息来自上述当日菜单响应；无需另一个过敏原推断接口 | `user.js` 只展示服务端菜品声明，不根据菜名推断 |
| 创建订单并查看下单快照 | `placeOrder()` 提交菜品 ID、数量、商户和取餐时段；“我的订单”由 `renderOrderItems()` 展示下单时声明 | `POST /api/order/orders`；随后 `GET /api/order/orders?page=1&size=50` | `canteen-order` 的 `OrderService.placeOrder()` 读取点餐时菜品声明并写入订单明细快照；字段迁移见 `canteen-backend/canteen-order/src/main/resources/db/V005__dietary_order_item_snapshot.sql` |

订单请求不接受浏览器提交的成分快照：菜品 ID 与数量经现有下单校验后，由订单服务取得菜品服务当前声明并保存 `ingredientsSnapshot`、`allergensSnapshot`、`dietaryTagsSnapshot` 与 `allergenInfoProvidedSnapshot`。之后菜品声明变化时，订单仍显示下单时的记录。

## 商家维护

登录商家端并打开「菜品管理」，新增或编辑菜品时填写「食材与配料说明」，勾选已核对过敏原信息，再选择花生、牛奶、鸡蛋、麸质、大豆、甲壳类等常见项；其他过敏原可在自定义栏填写，多个标签用逗号分隔。「饮食标签」填写菜品符合的标签，例如 `vegetarian`、`vegan`、`gluten-free`、`dairy-free`，也接受页面展示的中文标签（素食、纯素、无麸质、无乳制品）。标签由商家声明，系统不会从配料推断。

- 已核对且没有需要声明的过敏原：勾选核对项，过敏原列表留空。
- 尚未核对或无法提供信息：不要勾选核对项，学生端会显示「过敏原信息未提供」。
- 有过敏原：勾选核对项并标注对应标签。系统只展示商家提交的声明，不会根据菜名推断。

菜品创建和修改仍使用 `POST /api/menu/dishes`、`PUT /api/menu/dishes/{id}`；字段为 `ingredients`、`allergens`、`allergenInfoProvided` 和 `dietaryTags`。保存后可在菜品列表复核，再按原流程发布当日菜单。

## 学生筛选与查看

学生可在「我的」页设置偏好，也可在「今日菜单」即时调整要避开的常见过敏原、自定义过敏原，以及素食、纯素、无麸质、无乳制品标签。偏好保存在当前浏览器设备，无需登录，并会同步到菜单筛选项。选择多个饮食标签时，菜品必须同时带有全部所选标签；过敏原与饮食偏好条件会一起生效。筛选读取当前商户的当日菜单，不会把已下架的菜品从完整菜品目录重新加入结果。选中至少一项过敏原时，默认排除命中标签的菜品及未提供过敏原信息的菜品；需要查看未知菜品时，可启用「也显示过敏原信息未提供的菜品」。

筛选通过现有菜单接口完成，例如：

```bash
curl --get 'http://localhost:8080/api/menu/daily' \
  --data-urlencode 'merchantId=1' \
  --data-urlencode 'dietaryTags=vegetarian' \
  --data-urlencode 'excludedAllergens=花生,芝麻' \
  --data-urlencode 'includeUnknownAllergens=false'
```

`dietaryTags` 可传 `vegetarian`、`vegan`、`gluten-free`、`dairy-free` 中的一项或多项，多个值用逗号分隔；服务端会按菜品已声明标签匹配。菜单卡片、详情和购物车会继续展示配料、过敏原声明状态和饮食标签。符合筛选的菜品可直接加入购物车并按原流程结算；服务端仍负责最终售卖状态、库存和下单校验。

商家声明不代表没有未列出的过敏原，也不能保证避免厨房交叉接触。筛选用于帮助点餐前查看已提供的信息，不构成医疗保证。

## 零依赖本地菜单接口烟测

不启动 Docker、Java 服务、镜像或前端时，可从仓库根目录运行：

```bash
python3 scripts/smoke_canteen_allergen_filter.py
```

默认入口只依赖 Python 标准库，会在 `127.0.0.1` 随机端口启动合成菜单 HTTP 服务，并使用真实 HTTP 请求访问 `/health` 和 `/api/menu/daily`。烟测先核对基线菜单的菜品名称、`星云川味档口` 的 C01 档口、菜单 ID、当天日期、营业时间，以及每道菜的配料、库存和过敏原声明；随后分别请求 `excludedAllergens=花生` 和 `excludedAllergens=鱼类`，确认「花生香辣鸡」与「水煮鱼」被排除且其余返回菜名正确。脚本会打印实际返回的菜单和两组筛选结果，成功后自动关闭本地服务。

若要验收隔离的真实 Java 菜单服务，使用需要外部依赖的入口：

```bash
python3 scripts/smoke_canteen_allergen_filter.py --real-service
```

该入口实际调用 `scripts/smoke_allergen_menu_filter.sh`，需要 Docker Compose、JDK 17、Maven、curl 等工具；它与上面的零依赖本地合成烟测相互独立。完整浏览器流程仍使用下节的 `bash scripts/smoke-menu-allergens.sh`。

## 真实服务冒烟验证

在仓库根目录运行：

```bash
bash scripts/smoke-menu-allergens.sh
```

脚本会启动隔离的基础设施和 Java 服务，通过商家页面录入并保存带不同过敏原与饮食标签的示例菜品，再通过学生页面对比多种过敏原和饮食偏好筛选结果、查看卡片及详情提示并加购。完整验收还会在结算前检查成分声明、选择有余量的取餐时段下单，再从订单记录核对服务端保存的下单快照。退出时会清理本次启动的 Compose 容器和数据卷。依赖、可选本机 Nacos/RocketMQ 配置及启动命令见[根目录 README 的功能说明](../README.md#菜品配料过敏原与忌口筛选)。真实浏览器用例见 [`frontend/e2e/allergen-filters.spec.js`](../frontend/e2e/allergen-filters.spec.js)。

## 手动复现前后端完整流程

以下步骤使用真实页面和服务；全新本地数据库没有可复用账号或密码。先按[根目录 README 的本地开发说明](../README.md#快速开始--本地开发)启动 MySQL、Redis、Nacos、RocketMQ、五个 Java 服务和 Vite 前端。网关默认为 `http://localhost:8080`，前端默认为 `http://localhost:5173`。如果本地库还没有商家账号，在商家页面注册一个测试账号后，将它关联到 C01 商户（本地演示商家角色配置见[取餐与大屏演示](../docs/取餐叫号与大屏演示.md)）；再单独注册学生账号。用独立浏览器配置或隐私窗口保留两个登录会话。

1. 商家打开 `http://localhost:5173/merchant.html`，进入「菜品管理」，新增一个易识别的测试菜品，例如“花生测试菜”，填写完整的食材配料，在过敏原核对项中选“已核对”，标注“花生”并保存。再新增一份含“芝麻、芒果”的菜品，以及一份已核对但没有需声明过敏原的菜品；也可编辑已有菜品并刷新复核保存结果。按现有菜单流程把测试菜加入 C01 当日菜单并设为可售。
2. 学生打开 `http://localhost:5173/user.html`，登录并选择 C01 对应的今日菜单。在筛选项选择“花生”，检查花生测试菜已隐藏，而芝麻/芒果菜及已核对留空的菜仍显示；分别改选“芝麻”及自定义过敏原“芒果”，检查包含该标签的菜被隐藏。打开留下的菜品详情，核对配料和声明状态。筛选至少一项过敏原时默认隐藏“过敏原信息未提供”的菜；可切换页面选项复核未知信息的显示行为。
3. 从筛选结果将一份菜品加到购物车，打开购物车，检查结算按钮前仍显示所选菜品的配料和商家声明。选择页面提供且仍有余量的取餐时段，再点击结算并确认下单。
4. 切换到「我的订单」，找到刚创建的订单，核对菜品名、数量和“下单时商户声明”。此处展示的是订单明细的服务端快照，不依赖菜品当前详情。

需要自动执行同样的浏览器验收时，在仓库根目录运行 `bash scripts/smoke-menu-allergens.sh`。它会通过真实注册/登录、商家与学生页面以及本地服务执行隔离测试；不用复制本节的示例账号或编造已有密码。

已有的 `scripts/smoke-dietary-menu.sh` 继续覆盖忌口偏好、未知声明及完整购物车、下单和取餐流程。
