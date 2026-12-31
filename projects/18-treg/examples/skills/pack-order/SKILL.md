---
name: pack-order
description: 核对库存后按每箱容量计算实际箱数与余量，适合拣货和装箱估算。
---

# 装箱估算

确认用户已要求核对目标货号。在已批准的库存工具 check_stock 中用 examples/stock.json 的结构查询。若需求超过 count，先指出缺口，不能把缺货当成已发货。

用户确认要估算时，在已由本机操作员登记的 count-boxes 工具中输入 pieces 和 capacity，结构见 examples/box.json。程序只应来自使用者自己的登记表。数量和每箱上限都按件计，详见 references/units.md。

汇报箱数、最后一箱件数和剩余空间。这个流程不创建订单、不扣减库存，也不提交地址。
