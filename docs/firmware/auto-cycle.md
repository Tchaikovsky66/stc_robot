# Automatic cycle (`运行1`, lib/Motor/position.c:563-594)

> 固件参考资料（量产固件 `src/`、`lib/`、`include/`），用于改固件和模拟器。内容来自阅读源码，行号以 2026-12 的 `main` 为准；和实机不符的地方以实机为准，并更新本文件。

Entry: DWIN "复位并运行" (bit 0x10 of VP 0x14 inverted) -> main.c:395-405: `GoToPage(70)`, `电机复位()` (homing, page 58, see motion.md), `获取迪文所有数据()`, then `运行1()` (never returns). `运行()` (position.c:595) is an older loop, unused. Right detect = P3.3 (`Y1工件检测`).
All moves use `MoveToPosition` (X first, then Y1, then Y2, one axis at a time) at `左右速度` unless noted. Coordinates in 0.1 mm units; defaults: 等待处位置 W=1800, 未加工到加工距离 P=5000, 未加工到结束距离 F=7600, 两端上下距离 E=500, 加工位置上下距离 D=4000, E80=800, F20=200, 夹取位置 G=700.
`GoToPage(n)` itself sleeps 20 ms before and 20 ms after the frame (uart.c:40-54), so there are ~40 ms gaps in the log around each page.
`夹取(claw)` = set pin 1, then DelayMs(500). `放工件(claw)` = set pin 0, then DelayMs(500). Right claw P4.4, left claw P4.2.
Handshake pulse = pin low 20 ms, then high 20 ms (DelayMs(20) x2; DelayMs is a software loop, +/- jitter).

## Startup part (`运行1` head)
1. `运行前复位` (no page change; page is still 70/58 from before): X left 300 units to X=0 (this becomes `当前x坐标 = 0`), then X to W=1800 (180 mm). Y untouched.
2. `通知加工设备复位`: **P2.3 (e-stop to machine) low 20 ms, high 20 ms.**
3. `放工件(右)` P4.4=0 + 500 ms; `放工件(左)` P4.2=0 + 500 ms.

## Loop (while(1))

| # | Function | Page(s) | Motion | Waits / signals |
|---|---|---|---|---|
| 1 | `等待来料` position.c:181 (geometry: #14; backdoor: #15; no timeout: #19) | **20** 中间等待来料 | none (X at W, Y1=Y2=0) | polls every 10 ms: `!P3.3` (right detect == 0) -> wait 20 ms -> proceed. OR backdoor: P2.0==0 && P2.1==0 && P2.2==0 for 20 ms (all three). No timeout. |
| 2 | `移动到物料位置` position.c:206 | **21** 右边向X快进E80 | X to W (already there, no motion) | if `自动端面检测` (default 1) goes to 2a, else 2b |
| 2a | auto end-face (default) | 21 -> **22** 右边向X检测F20 -> **23** 右边向X快进G70 -> **24** 右边Y1取前上停 -> **25** 右边Y1取往下 -> **26** 右边Y1取下停 -> **27** 右边Y1取往上 -> **28** 右边Y1取后上停 | (21) Y1 DOWN to E-30 = 470 (47 mm). Set `实时测量夹取位置=1`. (22) `motor_go(X, RIGHT, E80=800, speed 100)` X moves right up to 80 mm; timer0 ISR checks **right detect P3.3 once per unit**; first time it reads 0 (and 复位并运行 flag is true) it ends the move immediately (hard stop). `实时测量夹取位置=0`; `当前x坐标 -= 当前脉冲数` (units actually moved); VP 0x24 updated. (23) `motor_go(X, RIGHT, 夹取位置+300 = 1000, speed 150)`: X moves right another 100 mm; `当前x坐标 -= 当前脉冲数`; VP 0x24 updated. (24)(25) back-to-back page frames; Y1 DOWN to E=500 (3 mm more, `MoveToPosition(当前x坐标,E,0)`). | **Right claw grab** P4.4=1 + 500 ms. (26)(27) back-to-back; Y1 UP to 0. (28). If rotor never seen the X move runs the full 800 units, no error or retry. No limit protection on X here. |
| 2b | no auto end-face | 21,22,23,24,25,26,27,28 | X to W-E80=1000; X to W-E80-F20=800 at speed 200; (page 23, VP 0x0B=0, 100 ms); (24) X to 0; (25) Y1 DOWN to E; claw; (26) VP 0x0B=0, 100 ms; (27) Y1 up; (28) VP 0x0B=0; 100 ms | **Right claw grab** P4.4=1 + 500 ms |
| 3 | `从物料位置移动到等待位置` :270 | **29** 中间向X快进H170 -> **30** 中间Y2取前上停 | X to W (180 mm, i.e. X moves LEFT back to wait position). Y1 is up holding the rotor. | VP 0x0B=0 |
| 4 | branch on machine state (position.c:576) | - | `if (P2.0 && !P2.1)` -> A (machine has rotor per firmware) else -> B (machine empty). **Polarity issue: see io-map.md.** | |

### Branch A: machine has rotor (swap)
| # | Function | Page(s) | Motion | Waits / signals |
|---|---|---|---|---|
| A1 | `等待加工完成` :278 (never actually waits: #16) | stays on 30 | none | polls 10 ms: exit if `!P2.2` (machine at home / done); or `P2.0 && P2.2 && !P2.1` held 20 ms. No timeout (comment in source says to add one). |
| A2 | `去加工设备夹取已加工物料` :301 | **31** 中间Y2取往下 -> **32** 中间Y2取下停 -> **33** 中间Y2取往上 -> **34** 中间Y2取后上停 | (31) Y2 DOWN to D=4000 (400 mm), X stays at W (180 mm: Y2 over machine). (33) Y2 UP to 0 | (32) VP 0x0B=0; **Left claw grab** P4.2=1 + 500 ms. (34) VP 0x0B=0, 100 ms |
| A3 | `去加工设备放待加工工件` :316 | **35** 中间向X快进B320 -> **36** 中间Y1放前上停 -> **37** 中间Y1放往下 -> **38** 中间Y1放下停 -> **39** 中间Y1放往上 | (35) X to P=5000 (500 mm; +320 mm left: Y1 over machine). (37) Y1 DOWN to D=4000. (39) Y1 UP to 0 | (36) VP 0x0B=0, 100 ms. (38) VP 0x0B=0; **Right claw release** P4.4=0 + 500 ms |
| A4 | `通知加工设备运行` :42 | (page stays 39) | none | **P2.4 (start) low 20 ms, high 20 ms.** |
| A5 | `等待工件取走` :334 | **40** 中间Y1放后上停 (shown as wait page; name is generic) | none | VP 0x0B=0; poll 10 ms: `P1.6 == 1` (成品位 sensor: rotor removed) -> 20 ms -> proceed; OR the all-three-zero backdoor on P2.0/P2.1/P2.2 for 20 ms. No timeout. At this point Y2 holds the finished rotor (left claw still grabbed), X at P=500. |
| A6 | `去成品位置放加工好工件` :359 | (none) | **Empty function body: no motion, no page, no claw action.** The left claw keeps holding the finished rotor; nothing is ever placed at the finish station. See #17. (The dead `运行()` has the intended sequence on pages 43-46: X to F=7600, Y2 down E, left release, Y2 up.) | none |
| A7 | `回到等待位置` :374 | **47** 右边向X快进D580 -> **48** 中间零位等待 | X to W (1800) from P=5000 (A6 does not move; X decreases = carriage moves RIGHT) | (48) VP 0x0B=0 |
Then loop to step 1 (page 20).
Pages 41-46 are never shown in `运行1` (41-42 only in dead `运行()`; 43-46 belong to the empty A6, see #17).

### Branch B: machine empty
| # | Function | Page(s) | Motion | Signals |
|---|---|---|---|---|
| B1 | `去加工设备放待加工工件` | 35 -> 36 -> 37 -> 38 -> 39 (as A3) | X to P, Y1 down D, release, Y1 up | right claw release P4.4=0 + 500 ms |
| B2 | `通知加工设备运行` | - | none | **P2.4 low 20 ms, high 20 ms** |
| B3 | `回到等待位置` | 47 -> 48 | X to W | - |
Then loop to step 1. (Finished rotor is only collected on the next cycle's A branch.)

## Quick timeline facts for the simulator
- Signal order check: right claw grab (P4.4 1) occurs at pickup after Y1 reaches E (page 25/26); left claw grab at the machine after Y2 reaches D (page 31/32); right release at machine (38). **No left release in `运行1`** (A6 is empty, #17).
- Carriage X while: waiting/Y2 picking at machine 180 mm; Y1 placing in machine 500 mm; Y2 placing at product spot 760 mm. In world coords (origin at pickup, +left) Y1 is at X and Y2 at X+320, so Y2 reaches world 1080 mm at the product spot.
- Whenever the firmware waits, all axes are static, claws hold state.
- E-stop input (P3.2 low) resets the MCU (IAP_CONTR=0x20); the machine e-stop (P2.3 pulse) is only sent at startup (`通知加工设备复位`, position.c:566). Firmware does NOT send a pulse on P2.3 at any other time in the auto cycle.
- Speed semantics: `左右速度` default 500 (flash reset) or 600; end-face scan uses 100 for X (detect) and 150 for the approach (motion.md).
