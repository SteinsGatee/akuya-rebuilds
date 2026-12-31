---
name: cutplane-cad
description: 用 Cutplane 编写和检查参数化实体，输出 STEP、GLB、3MF、正投影图或渲染图。
---

1. 先确认单位、配合方式和必须保留的尺寸。调用 cad_spec，脚本第一行声明 units。
2. 先建基础实体和定位基准，使用 cad_eval。临时刀具体以下划线开头，添加贯穿孔时让刀具体越过两个表面。
3. 在高风险修改前用 cad_checkpoint 记下名称；布尔操作后用断言检查剖面环、体积或间隙。失败时读取提示，必要时用 cad_restore。
4. 使用 cad_parts 查看全部实体，使用 cad_lint 找到开口、相交和窄间隙，用 cad_render 审图。
5. CAD 交付用 STEP，网页展示用 GLB，打印用 STL 或 3MF。装配时传 scene=true。最后用 cad_inspect 读回并核对尺寸。
