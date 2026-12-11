# DWIN screen link (MCU TXD sniffed by the bridge)

> 固件参考资料（量产固件 `src/`、`lib/`、`include/`），用于改固件和模拟器。内容来自阅读源码，行号以 2026-12 的 `main` 为准；和实机不符的地方以实机为准，并更新本文件。 模拟器的解析实现见 `simulator/server/src/core/screen.ts`。

Sources: `lib/Uart/uart.c`, `lib/Uart/dwin.c`, `lib/Common/common.h`, `lib/Motor/motor.c`, `lib/Motor/position.c`, `dwin_project/2025机械手DW-1.0C/DWIN_SET/CONFIG.txt` (R1=06 -> 57600 baud).

## Physical
- UART1 TXD (P3.1), **57600 baud, 8N1**, via RS485 (EN_485 = P4.1 high while sending). Timer2 as baud source: T2L/T2H = 0xFFD0 in 1T mode (uart.c:121-136, "57600bps@11.0592MHz").
- The bridge only hears MCU->screen bytes. Screen->MCU replies (read responses) go to MCU RXD and are NOT seen. The values the screen holds (speeds, positions) arrive in those replies, so the sniffer only sees values the MCU itself writes.
- Frames are sent byte-by-byte with a blocking `SBUF` write, so there are inter-byte gaps of ~0.17 ms (no gap between bytes). Different frames are separated by at least 0 ms; GoToPage adds 20 ms before and after.

## Frame format (DGUS-I)
`5A A5 LEN CMD DATA...` LEN = number of bytes after the LEN byte (CMD + data).
Commands the firmware sends (all multi-byte values big-endian):
| Purpose | Bytes | Ref |
|---|---|---|
| **Page switch** (the one to parse) | `5A A5 04 80 03 00 PP` -- 0x80 = write **register** 0x03 (picture ID), data 00 PP. Page = last byte. **Not** the 0x82/0x0084 DGUS-II style. Parser should still accept `5A A5 07 82 00 84 5A 01 PH PL` for the DWIN-simulator / T5L. | uart.c:40-54 |
| **Write variable (single word)** | `5A A5 05 82 00 VP HI LO` (`给迪文上传数据`, byte address A = VP*2; VP high byte always 00) | dwin.c:76-90, uart.c:24-37 (`WriteData` same layout) |
| Bulk write config buffer | `5A A5 63 82 00 00` + 96 bytes (CFGBUF) -> VP 0x0000..0x002F (`从缓存区发送数据给迪文`) | dwin.c:197-210 |
| Factory-reset bulk write | `5A A5 65 82 00 00` + 96 bytes (**LEN 0x65 is wrong; should be 0x63**) | dwin.c:168-191 |
| Model names | `5A A5 0B 82 01 00` + 8 bytes (GBK) per 发送型号/发送中文, VP 0x0100.., 0x0108.. etc. | dwin.c:212-259 |
| Read requests (MCU asks screen) | `5A A5 04 83 00 00 30` (read VP 0x0000, 0x30 words), `5A A5 04 83 01 00 44` (VP 0x0100, 0x44 words); `5A A5 04 83 00 10 2B` (GetAllData, unused) | dwin.c:58-68, uart.c:61 |
| Dead code | `5A A5 40 82 01 00` + 0x88 bytes (将型号发送给迪文, unused) | dwin.c:106-127 |
Because of the wrong LEN above, a resync-on-`5A A5` parser is advisable; the bulk frames contain `5A A5` only if parameter data does (unlikely).

## Values are 16-bit signed/unsigned words, big-endian
Position values can be negative (two's complement), e.g. X coordinate after end-face scan.

## Key VP addresses (word address = byte address / 2) from common.h:20-59
| VP | Name | When written (while auto cycle) |
|---|---|---|
| 0x000B | 当前脉冲数 (pulses in current move, in **units**, not steps) | in `motor_go`: at start (=0), every time `当前脉冲数 % 50 == 0 && != 0` (polled in a loop so repeated frames are common), at end of move; also set to 0 after nearly every page change |
| 0x000C | 每10ms计数 | start/end of `motor_go` (value from timer1; timer1 only runs while motor on) |
| 0x000D | 计算速度 | only in test-run loop (main.c:425) |
| 0x0011 | 图标标志位 (icon bits) | only via `更新图标*`; **not updated in `运行1`** (only dead `运行()` writes it with 0x0000/0xffff) |
| 0x0014 | 迪文14标志 (button flag word, 0xFFFF idle) | many (main.c, handshake with screen) |
| 0x0015 | 自动端面检测 | from screen |
| 0x0016 | 未加工到右限位距离 | debug page |
| 0x0017 | 开机初始化bar (homing progress 0..9) | homing steps, see motion.md |
| 0x0018 | 两端上下距离; 0x0019 加工位置上下距离; 0x001A 未加工到加工距离; 0x001B 未加工到结束距离; 0x001C 左右速度; 0x001D 上下速度; 0x001E 加减速系数; 0x001F 检测速度 | parameter editor |
| 0x0020 | 夹取位置; 0x0021 铁芯直径; 0x0022 工件序号 | |
| 0x0024 | **当前X位置** = `当前x坐标` (0.1 mm units, signed) | end of every `MoveToPosition` (position.c:164) and after end-face scan steps (position.c:221,225) |
| 0x0025 | **当前Y位置** = `当前y1坐标` (Y2 never written) | end of every `MoveToPosition` |
| 0x0028 | 等待处位置; 0x002C E80; 0x002E H170; 0x002F F20 | parameter editor |
| 0x0100.. | model names (GBK) | boot / save |
Bit semantics of VP 0x14 (read from screen, inverted): bit0 测试运行, bit1 保存工件名称, bit2 开始调试, bit4 复位并运行, bit5 参数调试, bit6 恢复出厂, bit7 保存 (dwin.c:131-137).

## Boot / non-cycle page events (for sanity checks)
`GoToPage(1)` (通信中断) -> 1 s -> `GoToPage(2)` (机械手等待中) after boot (main.c:152-155). `复位并运行`: page 70 (测试画面), then 58 (设备开机初始化, homing), then 运行1 pages. 保存: 57 -> 2. 参数调试: 58 (homing) -> 15 -> 16 -> 17 -> 18 -> 2. Low voltage ISR: page 60 forever. Factory reset: page 3 then 57/2.
`GoToPage(2)`/`3` etc. also appear after saves. Test-run loop: page 70.

## Page number -> step name (DWIN_SET/N*.bmp; page number = numeric prefix of the file name)
(Do file listing: `ls dwin_project/2025机械手DW-1.0C/DWIN_SET`.)

| Page | File / step name | Used by firmware at |
|---|---|---|
| 1 | 通信中断 | boot (main.c:152) |
| 2 | 机械手等待中 | boot/idle/after save |
| 3 | 参数修改1 | factory reset |
| 4,5,6 | 参数修改2 / 参数修改3 / 参数修改4 | screen only |
| 7,8 | 内部参数1 / 内部参数2 | screen only |
| 9,10,11 | 工件型号表 / 2 / 3 | screen only |
| 12 | X方向运动轨迹图 | screen only |
| 13 | 调试准备型号 | screen only |
| 14 | 调试准备参数 | screen only |
| 15 | 调试准备 | `调试()` start |
| 16 | 调试物料取 | debug |
| 17 | 调试送放工件 | debug |
| 18 | 调试取放工件 | debug |
| 20 | 中间等待来料 | `等待来料` |
| 21 | 右边向X快进E80 | start of 移动到物料位置 |
| 22 | 右边向X检测F20 | end-face scan (X right scan) |
| 23 | 右边向X快进G70 | X right approach after detect |
| 24 | 右边Y1取前上停 | before Y1 down (pickup) |
| 25 | 右边Y1取往下 | Y1 down |
| 26 | 右边Y1取下停 | right claw grabbed |
| 27 | 右边Y1取往上 | Y1 up |
| 28 | 右边Y1取后上停 | Y1 up done |
| 29 | 中间向X快进H170 | X back to wait position |
| 30 | 中间Y2取前上停 | wait for machine to finish |
| 31 | 中间Y2取往下 | Y2 down at machine |
| 32 | 中间Y2取下停 | left claw grabs |
| 33 | 中间Y2取往上 | Y2 up |
| 34 | 中间Y2取后上停 | |
| 35 | 中间向X快进B320 | X to machine for Y1 |
| 36 | 中间Y1放前上停 | |
| 37 | 中间Y1放往下 | Y1 down at machine |
| 38 | 中间Y1放下停 | right claw releases |
| 39 | 中间Y1放往上 | Y1 up; then start pulse |
| 40 | 中间Y1放后上停 | waiting for finished rotor removal (等待工件取走) |
| 41 | 左边向X260快进 | **unused in 运行1** (only dead 运行()) |
| 42 | 左边Y2放前上停 | unused in 运行1 |
| 43 | 左边Y2放往下 | **unused in 运行1** (`去成品位置放加工好工件` is empty, #17; only dead 运行()) |
| 44 | 左边Y2放下停 | unused in 运行1 |
| 45 | 左边Y2放往上 | unused in 运行1 |
| 46 | 左边Y2放后上停 | unused in 运行1 |
| 47 | 右边向X快进D580 | return to wait position |
| 48 | 中间零位等待 | return done, then loop to 20 |
| 50 | 版本号 | screen only |
| 51,52 | 数字键盘1/2 | screen only |
| 53,54 | 中文键盘1/2 | screen only |
| 55 | 确定恢复成出厂 | screen only |
| 56 | 数据初始化中 | screen only |
| 57 | 数据保存中 | save (main.c:304) |
| 58 | 设备开机初始化 | homing (电机复位) |
| 60 | 低电压画面 | LVD ISR |
| 61,62 | 内部参数1 / 2 | screen only |
| 63,64 | 传感器报警检测1 / 2 | screen only |
| 65 | 提示语画面 | screen only |
| 66 | 传感器图 | screen only |
| 67,68,69 | 传感器表格1/2/3 | screen only |
| 70 | 测试画面 | during 复位并运行 / test-run |
(No bmp for pages 19, 49, 59, 0 is background `0.bmp`.) Page names in file names such as 向X快进E80 refer to the parameter symbol names (E80, F20, G70, H170, B320, D580, X260) not to the firmware values; E80=800/F20=200/H170=1700 are defaults. Names with 向X快进 are generic; **Actual X motion happens on the page switch frame sent BEFORE the move** (e.g. page 21 is sent before moving X; page 22 after the Y1 lowered and before X scan starts).
Also see page order caveat: GoToPage is sent *before* the corresponding motion, and `给迪文上传数据(0x0B, 0)` is sent after it ends.
Icon libraries are in sibling folders (`30图标小按钮`, `32图标按钮`, etc.), not pages.
