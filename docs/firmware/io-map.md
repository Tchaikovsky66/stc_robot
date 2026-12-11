# IO map (MCU STC15W4K48S4 pins the simulator cares about)

> 固件参考资料（量产固件 `src/`、`lib/`、`include/`），用于改固件和模拟器。内容来自阅读源码，行号以 2026-12 的 `main` 为准；和实机不符的地方以实机为准，并更新本文件。 引脚名与模拟器的对应见 `simulator/server/src/core/io.ts`。

Sources: `include/main.h`, `lib/Common/common.h`, `lib/Motor/motor.c`, `lib/Motor/position.c`, `lib/Isr/isr.c`, `lib/Uart/uart.c`. MCU clock 11.0592 MHz. Pin bit addresses in sbit = port base + bit (P0=0x80, P1=0x90, P2=0xA0, P3=0xB0, P4=0xC0).
Convention in the ADR/issue: every return signal to the MCU is **0 = active**. Firmware agrees for limits/detects; see "Inconsistencies" for the handshake ones.

## Outputs of the MCU (bridge INPUTS: count / sniff)

| Pin | Name in code | Meaning | Level / polarity | Ref |
|---|---|---|---|---|
| P0.0 | X_DIR | X direction | 1 = LEFT (X+ , coordinate increases), 0 = RIGHT (X-) | main.h:38, motor.c:255-262 |
| P0.1 | X_STEP | X pulse (PUL) | toggled in timer0 ISR; count **rising edges** | main.h:39, motor.c:229 |
| P0.2 | X_EN | X driver enable | 0 = enabled (set 0 in ISR case 1 and never released) | main.h:40, motor.c:228 |
| P0.3 | Y1_DIR | Y1 (right lift) direction | 0 = UP (GO_UP), 1 = DOWN (GO_DOWN); count +1 = down | main.h:41,22-23, motor.c:271-278 |
| P0.4 | Y1_STEP | Y1 pulse | as above | main.h:42, motor.c:266 |
| P0.5 | Y2_DIR | Y2 (left lift) direction | 0 = UP, 1 = DOWN | main.h:43, motor.c:287 |
| P0.6 | Y2_STEP | Y2 pulse | as above | main.h:44, motor.c:282 |
| P4.4 | P44 / 右吸爪 | right claw (Y1) | **1 = grab (夹取), 0 = release (放工件)** | position.c:59,71 |
| P4.2 | P42 / 左吸爪 | left claw (Y2) | 1 = grab, 0 = release | position.c:55,67 |
| P2.3 | 加工设备复位 (machine end "X1") | **E-stop to machine** (glossary 急停信号) | idle 1, active = 20 ms low pulse then 20 ms high | common.h:14, position.c:35-41 |
| P2.4 | 加工设备运行 (machine end "X2") | **Start signal** to machine | idle 1, active = 20 ms low pulse then 20 ms high | common.h:15, position.c:42-49 |
| P3.1 (TXD1) | UART1 TX | to DWIN screen | 57600 8N1, via RS485 | uart.c:97-109; see dwin.md |
| P4.1 | EN_485 | RS485 driver-enable (TX direction) | 1 while transmitting a frame, 0 otherwise (GoToPage etc.) | main.h:45, uart.c:25 |

Notes
- `motor_go` writes **all three** DIR pins to the same level at the start of every move (motor.c:312-314). Only the axis with pulses matters; latch DIR at the PUL rising edge. Direction sign must be applied per-axis via the sbit semantic above.
- Step ISR toggles STEP each timer overflow; 4 toggles = 1 "unit" = **2 rising edges** (see motion.md). Pulse = 50% duty, width = one timer period. At default max speed 600 (nominal): 12 kHz rising edges, 24 kHz toggles, ~42 us high time. Count rising edges (PCNT) with DIR sampled at the edge.
- X_EN (P0.2) is only ever driven 0; the simulator can ignore it.

## Inputs to the MCU (bridge OUTPUTS, 0 = active unless noted)

| Pin | Name | Chinese meaning | Active level | Used by firmware | Ref |
|---|---|---|---|---|---|
| P1.3 | X_R_LIMIT | X 右限位 | 0 = reached | homing only (timer0 ISR, flag 正在归位) | main.h:30, motor.c:201 |
| P1.4 | X_L_LIMIT | X 左限位 | 0 = reached | same ISR (any limit stops any homing move) | main.h:31, motor.c:201 |
| P3.4 | Y1_LIMIT / Y1零位 | Y1 零位(顶部) | 0 = at top | homing | main.h:32, common.h:7 |
| P3.5 | Y2_LIMIT / Y2零位 | Y2 零位(顶部) | 0 = at top | homing | main.h:34, common.h:8 |
| P3.3 | Y1_OP / Y1工件检测 | **右检测** (right laser, glossary) | 0 = rotor seen | 等待来料 (position.c:187), end-face scan in timer0 ISR (motor.c:237), icons | main.h:33, common.h:6 |
| P3.6 | Y2_OP / Y2工件检测 | **左检测** | 0 = rotor seen | only 更新图标 (unused in 运行1) | main.h:35, common.h:9 |
| P1.6 | 成品位置有工件 | 成品位 sensor (code comment: 左边存放V型块上工件是否取走) | 0 = rotor present (inferred, see below) | 等待工件取走 waits for **1** | common.h:3, position.c:340 |
| P1.5 | X中间传感器 | X middle sensor | - | not used in firmware; out of scope | common.h:2 |
| P1.7 | 物料位置有工件 | pickup-position sensor (取V工件有无) | - | not used in firmware; out of scope | common.h:4 |
| P3.7 | P37 / "X左防撞" (anti-collision) | 防撞传感器 | 0 = hit (intended) | **never read**; `motor_init` makes P3.7 push-pull output and drives it 1 (motor.c:154-155,168). Bridge line reserved only. Also commented "Y刹车" in position.c:29 | position.c:28-29 |
| P2.0 | 加工设备有无工件 ("Y3") | machine has rotor | see below | 运行1, 等待加工完成, 等待来料/取走 backdoor | common.h:11 |
| P2.1 | 加工设备异常 ("Y2") | machine fault | see below | same | common.h:12 |
| P2.2 | 加工设备原位置 ("Y1") | machine at home | 0 = at home, 1 = moving/away (position.c:21) | same | common.h:13 |
| P3.2 | INT0 (急停输入) | e-stop input | 0 = pressed; level-triggered (IT0=0), ISR re-checks after 2 ms then `IAP_CONTR=0x20` = **software reset of the MCU** | isr.c:7-29 |

Port config: `motor_init` sets P0 push-pull (P0M0=0xff), P1.3-1.7 quasi-bidirectional (motor.c:149-152). P2 left at reset default (quasi-bidirectional), P3.3-3.6 default input. `P4M0 |= 0x14` makes P4.2 and P4.4 push-pull (main.c:100). Bridge must therefore drive 0/release-to-1 (use 74HCT245 outputs as designed); idle/safe = 1 (inactive).

## Machine handshake semantics (firmware's actual reads)

- At home & idle (`等待加工完成` first test): `if (!加工设备原位置) break;` -> P2.2==0 means "processing done / at home" (position.c:282).
- Second exit of 等待加工完成: `有无工件 && 原位置 && !异常` for 20 ms (position.c:287-292) i.e. P2.0=1, P2.2=1, P2.1=0.
- Branch in 运行1: `if (加工设备有无工件 && !加工设备异常)` -> "machine has rotor" branch (position.c:576), i.e. P2.0=1 and P2.1=0.
- "模拟下一步" backdoor: all three of P2.0, P2.1, P2.2 == 0 for 20 ms bypasses both 等待来料 (position.c:193-200) and 等待工件取走 (position.c:347-354). (Commented sim code at main.c:50-95 shows the author's bench fake: set all three to 0.)
- Commented bench code says: 有无工件 `1 = 无工件, 0 = 有工件`(main.c:68-80), 异常 `1 = 无异常`(main.c:70), 原位置 `0 = at home` (main.c:69,76).

## Inconsistencies / traps (verify against the real machine)

1. **有无工件 / 异常 polarity contradicts the 0-active rule**: 运行1 treats "has rotor" as `P2.0 && !P2.1` (P2.0 high, P2.1 low). Driving P2.0=0 for "has rotor" makes 运行1 take the *empty-machine* branch (position.c:586-591) and place a second rotor on a full machine. **Resolved in the simulator**: P2.0/P2.1 default high-active, configurable in the layout; see `simulator/docs/machine-handshake.md`. Real machine still to confirm.
2. 成品位置有工件 (P1.6) name suggests 1 = rotor present, but 等待工件取走 waits for P1.6==1 meaning "rotor removed" (position.c:340). Issue: 0 = rotor present. Consistent with 0-active; the code name is misleading.
3. P3.7 is configured push-pull output (cannot be read as input). Bridge line reserved. Issue #18.
4. `X_R_LIMIT == 0 | X_L_LIMIT == 0 | ...` uses bitwise `|` (motor.c:201); works because operands are 0/1.
5. Any limit==0 during homing (`正在归位标志位`) stops whichever axis moves. Limit trigger zones must be released after the 10 mm (100 unit) back-off, otherwise the next axis's homing aborts instantly. Y1 backs off 100 units before Y2 homes; X right limit zone must also be clear while Y1/Y2 home.
6. README.md says PUL=P0_1, DIR=P0_2 (stale); real map above (DIR P0.0/P0.3/P0.5, STEP P0.1/P0.4/P0.6).
7. position.c comment lines 19-23 label P2.0..P2.4 with machine-side names Y3,Y2,Y1,X1,X2.
8. Y limit comment in main.h says 0=reached; X_DIR comment says "1向左 0向右" also applied to Y1_DIR/Y2_DIR comments (wrong for Y; Y uses GO_UP=0/GO_DOWN=1 constants).
9. `工件检测` pins are sampled in the step ISR only once per unit (every 4th toggle), not continuously.
