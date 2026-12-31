# Pitboard · GTA VI 移植观察

把不同研究组的公开进展放到同一条跑道上。搜索名称、切换显卡、按帧率排序，或展开一行看它究竟通过了哪几关。页面只提供进度记录。

![电脑端的进度榜](examples/board.png)

## 本地运行

安装 Node.js 22.12+，在本目录运行以下命令。

```sh
npm ci
npm run dev
```

打开终端显示的本地链接。在[手机预览](examples/phone.png)里，点击一行即可看到加载、启动、菜单、场景、操作和剧情六个阶段。六项数值相加得到排序依据，部分完成按来源中的小数计，缺失项不加分，同分按帧率排列。横条表示各阶段独立的完成情况。帧率为 0 或缺失时显示暂无。观察名单和主榜分开。

## 数据与更新

[PortWatch VI 的公开记录](https://github.com/4lwayz/portwatch-vi/blob/main/data/tracker.json)是数据源。这里独立实现界面、字段筛选、排序与刷新，只保留项目名称、显卡、数值、日期和仓库状态等字段。快照日期为 2026-12-11，有 18 个主榜项目、27 个观察项目。数据是社区报告，各项测试条件可能不同。

网页先读快照，启动和每 15 分钟可见时再请求数据源。直接用本地文件打开体验包时，只在点击右上角刷新后联网。获取失败或时间倒退会提示并保留当前值。若来源长期停更，日期会保持在最后一条记录。用 `npm run refresh` 重建随包的快照，也能用 `npm run refresh -- tracker.json` 导入本地同结构数据。用 `npm run build` 构建可放到任意子目录的静态页面。

## 验证

安装 Google Chrome 后执行 `sh test.sh`。测试用固定响应覆盖离线和数据变更，检查五种视口、键盘、触控、筛选和无结果恢复。设置 `CAPTURE=1` 可重建示例图。

海岸线为原创 SVG。进度条和日落用 GSAP，滚动用 Lenis。[React Bits CountUp](https://github.com/DavidHDev/react-bits/tree/main/src/content/TextAnimations/CountUp) 仅保留整数计数交互并用 GSAP 改写，见[组件许可](src/vendor/LICENSE.react-bits.txt)。系统启用减少动态效果时使用静态数字和原生滚动。
