# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: preorder.spec.js >> diner selects a meal within stock and reserves an available pickup window
- Location: e2e/preorder.spec.js:19:1

# Error details

```
Test timeout of 60000ms exceeded.
```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - generic [ref=e2]:
    - generic [ref=e3]:
      - generic [ref=e4]: 🍜
      - generic [ref=e5]:
        - heading "智慧食堂" [level=1] [ref=e6]
        - text: 用户点餐
    - generic [ref=e7]:
      - link "首页" [ref=e8] [cursor=pointer]:
        - /url: index.html
      - button "开启离线演示" [ref=e9] [cursor=pointer]
      - generic [ref=e10]: 👤
      - generic [ref=e11]: Preorder E2E
      - button "退出" [ref=e12] [cursor=pointer]
  - generic [ref=e13]:
    - generic [ref=e14] [cursor=pointer]: 🍜 今日菜单
    - generic [ref=e15] [cursor=pointer]: 📋 我的订单
    - generic [ref=e16] [cursor=pointer]: 👤 个人中心
  - generic [ref=e18]:
    - generic [ref=e19]:
      - heading "🍜 今日菜单" [level=2] [ref=e20]
      - generic [ref=e21]:
        - combobox [ref=e22]:
          - option "川味窗口 (C01)" [selected]
          - option "粤式窗口 (C02)"
          - option "面食窗口 (C03)"
        - searchbox "搜索菜品" [ref=e23]: 麻婆豆腐
        - generic [ref=e24]:
          - checkbox "仅显示有库存" [ref=e25]
          - text: 仅显示有库存
        - generic [ref=e26]: 📅 2026-12-05 | 星云川味档口
      - generic "饮食筛选" [ref=e27]:
        - generic [ref=e28]:
          - strong [ref=e29]: 避开过敏原
          - generic [ref=e30]:
            - checkbox "花生" [ref=e31]
            - text: 花生
          - generic [ref=e32]:
            - checkbox "牛奶" [ref=e33]
            - text: 牛奶
          - generic [ref=e34]:
            - checkbox "鸡蛋" [ref=e35]
            - text: 鸡蛋
          - generic [ref=e36]:
            - checkbox "麸质" [ref=e37]
            - text: 麸质
          - generic [ref=e38]:
            - checkbox "大豆" [ref=e39]
            - text: 大豆
          - generic [ref=e40]:
            - checkbox "甲壳类" [ref=e41]
            - text: 甲壳类
          - generic [ref=e42]:
            - checkbox "也显示过敏原信息未填写的菜品" [ref=e43]
            - text: 也显示过敏原信息未填写的菜品
        - generic [ref=e44]:
          - strong [ref=e45]: 饮食偏好
          - generic [ref=e46]:
            - checkbox "素食" [ref=e47]
            - text: 素食
          - generic [ref=e48]:
            - checkbox "纯素" [ref=e49]
            - text: 纯素
          - generic [ref=e50]:
            - checkbox "无麸质" [ref=e51]
            - text: 无麸质
          - generic [ref=e52]:
            - checkbox "无乳制品" [ref=e53]
            - text: 无乳制品
          - generic [ref=e54]: 热量不超过
          - spinbutton "热量上限（千卡）" [ref=e55]
          - generic [ref=e56]: 蛋白质至少
          - spinbutton "蛋白质下限（克）" [ref=e57]
        - paragraph [ref=e58]: 选择避开过敏原后，过敏原信息未填写的菜品默认隐藏；勾选后会显示，但这不表示菜品安全。
      - paragraph [ref=e59]: 饮食与过敏原信息由商户提供；未列出的过敏原不代表菜品不含，也不能保证避免交叉接触。如有严重过敏，请先向工作人员确认。
      - article [ref=e61] [cursor=pointer]:
        - generic [ref=e62]: 麻婆豆腐
        - generic [ref=e63]: ¥12.00
        - generic [ref=e64]: 库存 30 · 08:00–11:00
        - generic [ref=e65]:
          - generic [ref=e66]: 含大豆
          - generic [ref=e67]: 高蛋白
        - paragraph [ref=e68]: 食材说明：豆腐、猪肉、豆瓣酱、花椒
        - generic [ref=e69]: 每份 340 千卡
        - button "营养与食材详情" [ref=e70]
        - generic [ref=e71]:
          - button "减少麻婆豆腐" [ref=e72]: −
          - generic [ref=e73]: "14"
          - button "添加麻婆豆腐" [ref=e74]: +
      - paragraph [ref=e75]: 每道菜最多可预订 100 份，实际数量受当前库存限制。
    - generic [ref=e76]:
      - heading "🛒 购物车 14" [level=3] [ref=e77]:
        - text: 🛒 购物车
        - generic [ref=e78]: "14"
      - generic [ref=e79]:
        - generic [ref=e80]:
          - generic [ref=e81]: 麻婆豆腐 × 14
          - generic [ref=e82]: ¥168.00
          - generic [ref=e83] [cursor=pointer]: ×
          - generic [ref=e84]: 饮食标签：高蛋白 · 食材：豆腐、猪肉、豆瓣酱、花椒 · 标注过敏原：大豆
        - paragraph [ref=e85]: 过敏原信息由商户提供；未列出的过敏原不代表菜品不含，也不能保证避免交叉接触。如有严重过敏，请先向工作人员确认。
      - generic [ref=e86]:
        - generic [ref=e87]:
          - strong [ref=e88]: 预约取餐时段
          - paragraph [ref=e89]: 今日 2026-12-05 · 余量实时更新
        - combobox "选择取餐时段" [ref=e90]:
          - option "08:00–08:30 · 剩余 12 份" [selected]
          - option "08:30–09:00 · 剩余 12 份"
          - option "09:00–09:30 · 剩余 12 份"
          - option "09:30–10:00 · 剩余 12 份"
          - option "10:00–10:30 · 剩余 12 份"
          - option "10:30–11:00 · 剩余 12 份"
      - generic [ref=e91]:
        - generic [ref=e92]: 合计
        - generic [ref=e93]: ¥168.00
      - button "📦 立即下单" [ref=e95] [cursor=pointer]
```