# 菜品过敏原维护与筛选

本功能让商家在现有菜品维护流程中填写配料和过敏原声明，让学生在当日菜单中排除已标注的过敏原，并在菜品详情与购物车入口再次查看信息。筛选结果仍走现有购物车、结算和下单流程。

实现接在现有菜品服务与点餐前端：商家维护入口见 [`frontend/merchant.html`](../frontend/merchant.html) 和 [`frontend/merchant.js`](../frontend/merchant.js)，学生筛选、详情和购物车展示见 [`frontend/user.html`](../frontend/user.html) 和 [`frontend/user.js`](../frontend/user.js)。菜品字段与当日菜单筛选由 `canteen-menu` 服务提供。

## 商家维护

登录商家端并打开「菜品管理」，新增或编辑菜品时填写「食材与配料说明」，勾选已核对过敏原信息，再选择花生、牛奶、鸡蛋、麸质、大豆、甲壳类等常见项；其他过敏原可在自定义栏填写，多个标签用逗号分隔。

- 已核对且没有需要声明的过敏原：勾选核对项，过敏原列表留空。
- 尚未核对或无法提供信息：不要勾选核对项，学生端会显示「过敏原信息未提供」。
- 有过敏原：勾选核对项并标注对应标签。系统只展示商家提交的声明，不会根据菜名推断。

菜品创建和修改仍使用 `POST /api/menu/dishes`、`PUT /api/menu/dishes/{id}`；字段为 `ingredients`、`allergens` 和 `allergenInfoProvided`。保存后可在菜品列表复核，再按原流程发布当日菜单。

## 学生筛选与查看

学生在「今日菜单」勾选要避开的常见过敏原，也可填写与商家自定义标注相同的标签。筛选读取当前商户的当日菜单，不会把已下架的菜品从完整菜品目录重新加入结果。选中至少一项过敏原时，默认排除命中标签的菜品及未提供过敏原信息的菜品；需要查看未知菜品时，可启用「也显示过敏原信息未提供的菜品」。

筛选通过现有菜单接口完成，例如：

```bash
curl --get 'http://localhost:8080/api/menu/daily' \
  --data-urlencode 'merchantId=1' \
  --data-urlencode 'excludedAllergens=花生,芝麻' \
  --data-urlencode 'includeUnknownAllergens=false'
```

菜品卡片、详情和购物车会继续展示配料与声明状态。符合筛选的菜品可直接加入购物车并按原流程结算；服务端仍负责最终售卖状态、库存和下单校验。

商家声明不代表没有未列出的过敏原，也不能保证避免厨房交叉接触。筛选用于帮助点餐前查看已提供的信息，不构成医疗保证。

## 真实服务冒烟验证

在仓库根目录运行：

```bash
bash scripts/smoke-menu-allergens.sh
```

脚本会启动隔离的基础设施和 Java 服务，通过商家页面录入并保存示例菜品，再通过学生页面对比多种过敏原筛选结果、查看配料详情，并将筛选后仍可见的菜品加入购物车。退出时会清理本次启动的 Compose 容器和数据卷。依赖、可选本机 Nacos/RocketMQ 配置及详细流程见[根目录 README 的功能说明](../README.md#菜品配料过敏原与忌口筛选)。真实浏览器用例见 [`frontend/e2e/allergen-filters.spec.js`](../frontend/e2e/allergen-filters.spec.js)。

已有的 `scripts/smoke-dietary-menu.sh` 继续覆盖忌口偏好、未知声明及完整购物车、下单和取餐流程。
