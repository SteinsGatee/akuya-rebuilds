---
name: ember-fx
description: Create, recolor and export small transparent pixel animations for games in the Ember FX library. Use when the user wants a sprite sheet, a pixel effect or a new procedural animation.
---

# 焰点像素动画

从本文件所在目录运行命令。先执行 `node export.mjs --list`，匹配编号和中文名。用户需要已有成品时运行 `node export.mjs hearth new-fire`，保留 PNG 与 JSON 两个文件，并打开图片确认动画方向。

需要全新动作时，先找一条同类绘制函数，读 `raster.js` 中的绘图原语。用透明色 0、轮廓 1、阴影 2、主体 3、高光 4–5、点缀 6。优先画清轮廓，再加少量动粒子。示例可写入本目录的新模块，并在图库启动前导入它。

```js
import {register} from './index.js'
import {TAU, sin, cos} from './raster.js'

register({
  id:'pair-lights', name:'双灯', category:'星空', palette:'极光',
  draw(g,t){
    const a=t*TAU
    for(const side of [-1,1]){
      const x=24+side*14*cos(a)
      const y=24+side*9*sin(a)
      g.disk(x,y,4,3)
      g.spark(x,y,3,5)
    }
  }
})
```

如果要让命令行和图库都能找到新动作，把配方 `[id,name,draw]` 放进同类的 `group` 数组。新增条目后同步调整 `test.mjs` 的数量断言。所有位置用帧序或归一化进度 `t` 计算，`g.random(index)` 控制粒子，避免依赖真实时间。查看第 0、6、12、18、23 帧和首尾衔接。一次性效果重点检查命中那一帧，确认没有意外裁切。最后跑 `sh test.sh`，交付文件路径、帧率和游戏引入示例。
