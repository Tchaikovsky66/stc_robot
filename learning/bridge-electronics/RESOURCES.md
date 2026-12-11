# 桥接板电平转换资料

## Knowledge

- [TI SN74HCT245 数据手册（SCLS020H）](https://www.ti.com/lit/ds/symlink/sn74hct245.pdf)
  回送方向那颗芯片的一手资料。用于：VIH = 2V、输出电流上限（每脚 ±35mA、整片 ±70mA）、OE/DIR 功能表、0.1µF 旁路电容、未用输入不能悬空（第 6.3、8.4、10、11.1 节）。
- [TI TXS0108E 数据手册（SCES642L）](https://www.ti.com/lit/ds/symlink/txs0108e.pdf)
  单片机→ESP32 方向的电平转换。用于：无方向脚的工作原理、4kΩ/40kΩ 智能上拉、约 30ns 的单稳加速、VCCA ≤ VCCB、OE 拉低为高阻（第 7.1–7.3.5 节）。
- [TI 应用笔记：A Guide to Voltage Translation With TXS-Type Translators](https://www.ti.com/lit/an/scea044/scea044.pdf)
  TXS 系列为什么驱动能力弱、为什么怕外接负载。用于：判断 TXS0108E 能不能接某个负载。
- [本项目接线与验收清单](../../simulator/docs/bridge-wiring-checklist.md)
  每个引脚接到哪里、上电前查什么。用于：把课上的原理落到具体的线上。
- [ADR-0001 桥接方案](../../docs/adr/0001-hil-esp32-bridge.md)
  为什么两个方向用不同的芯片。

## Wisdom (Communities)

- [EEVblog 论坛 Beginners 版](https://www.eevblog.com/forum/beginners/)
  英文，活跃、懂行的人多。用于：贴出接线图请人检查。
- 立创开源硬件平台（oshwhub.com）评论区与论坛
  中文，元件和面包板搭建问题回答快。用于：元件替代、焊接转接板。

## Gaps
- 还缺 STC15W4K48S4 原厂手册里端口模式（准双向/推挽/高阻）和输入钳位电流的章节，讲“单片机没上电时被反向供电”时要补上。
