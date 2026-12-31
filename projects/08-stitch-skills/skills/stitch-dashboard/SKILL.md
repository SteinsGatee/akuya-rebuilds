---
name: stitch-dashboard
description: 将 Stitch HTML、设计变量与 JSON 数据接成一个可构建的 React/Vite 面板，支持 TanStack Query 加载与刷新、分组统计、明细表和可选公开节点只读查询。
---

# 从一个屏幕到数据面板

在已安装依赖的完整 Screen Workshop 里运行 `node skills/stitch-dashboard/scripts/dashboard.mjs examples/second.html examples/records.json work/desk`。最后还可以附加主题 tokens.json。用宿主页面标题与主色保持界面连续，原设计可以在查看设计里对照。

先核对 fields、分组字段 group、非负数值 measure、数据来源 source 与明细 rows。生成目录的 public/data.json 可以换成同结构文件。检查查询失败时旧数据是否保留、空数据时是否给出下一步、分组过滤、跨页 CSV 与键盘弹窗行为。

只有用户明确需要公开链数据时才配置 VITE_READ_RPC 与 VITE_READ_ADDRESS。客户端变量公开可见，不放令牌或私钥。只查询区块号以及该区块的余额，不连接钱包或发送交易。
