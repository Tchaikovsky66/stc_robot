# Motion generation

> 固件参考资料（量产固件 `src/`、`lib/`、`include/`），用于改固件和模拟器。内容来自阅读源码，行号以 2026-12 的 `main` 为准；和实机不符的地方以实机为准，并更新本文件。

Source: `lib/Motor/motor.c` (`motor_go`, `timer0_isr`, `电机复位`), `lib/Motor/position.c` (`MoveToPosition`), `lib/Common/common.c` (defaults), `lib/Uart/dwin.c:165-196` (factory reset).

## Pulses and units
- Timer0 (STC15 mode 0 = 16-bit auto-reload), 1T mode (`AUXR |= 0x80`), 11.0592 MHz (motor.c:157-159). Each overflow ISR toggles the STEP pin of the active axis (`电机标志位`: 1=X, 2=Y1, 3=Y2; 4 = Y1Y2 defined but unused).
- `中断次数` counts toggles; at 4 toggles = **one "unit"** (`当前脉冲数++`), i.e. **2 rising edges / 2 driver steps** (motor.c:230-233). So 1 unit = 0.1 mm = 2 steps => **20 steps/mm** (README: 2000 steps/rev, 100 mm/rev).
- All distances in firmware (`motor_go` distance, positions, coordinates) are in **units of 0.1 mm** (e.g. 两端上下距离 = 50*10 = 500). Pulse count seen by PCNT = rising edges = 2 x units. Total travel check: `当前脉冲数 >= 当前总步数` in ISR (motor.c:212) stops timer and zeroes STEP pins.
- `x轴脉冲总值`, `y1轴脉冲总值`, `y2轴脉冲总值`: running signed totals in units (X: DIR==0 -> --, i.e. right decreases; Y: DIR==0 (up) -> --). They are only reset at homing; **`MoveToPosition` ignores them** and uses commanded coordinates `当前x坐标/当前y1坐标/当前y2坐标` (position.c:12-14,93-95). Coordinates are therefore open-loop, except the end-face scan which subtracts measured `当前脉冲数` (position.c:220,224).
- Sequencing: `MoveToPosition(x, y1, y2, speed)` moves X first, then Y1, then Y2, **never simultaneously** (position.c:97-162). Uses `左右速度` for all axes; `上下速度` is loaded but unused in motion. `DelayMs(10)` before/after each sub-move (DelayMs ~ 1 ms per count, busy loop 921 iterations).
- Move rejected silently if distance is 0.
- At end of every `MoveToPosition` firmware writes VP 0x0024 = 当前x坐标 and VP 0x0025 = 当前y1坐标 (position.c:164-165). Y2 coordinate is never uploaded.

## Speed profile (S-curve table + trapezoid logic), motor_go(num, dir, dist, speed) motor.c:304-453
- `速度` is nominal speed: `速度系数 k = 速度/10`; step-unit rate = table[i]*k units/s (the reload constant 2763200 ~= 11.0592e6/4). So at table=100 rate = 速度*10 units/s = **速度 mm/s** nominal. Speed 600 -> 6000 units/s -> 12 kHz pulses (rising edges); 24 kHz ISR rate.
- Timer period ticks `temp = 2763200 / (速度表[i] * k)`; `reload = 65535 - temp` (if temp > 65535 use 2481 constant). Reload is rewritten by a **polling loop in motor_go** (not in the ISR), so rate changes lag slightly; DWIN uploads inside this loop (every 50 units) block the loop ~1.4 ms each.
- `速度表[101]` (motor.c:42-144): S-ish table 5,6,8,10,13,17,19,23,25,28,30,... 50 at idx ~45-50, 90 at idx ~62, 100 from idx 87 to 100 (percent of nominal speed). Note the 5 at idx 0 means start speed = 5% of nominal. (`delay_table1` in motor.c:31 and `include/speed_table.h`, `test/` are unused experiments.)
- Accel length: `加速总步数 = 加减速系数 * k` units (e.g. 20 * 60 = 1200 units = 120 mm for speed 600; 20*10=200 for speed 100). table index = pulses*10 / 总放大系数 where 总放大系数 = 加速系数*k/10 -> index 0..100 across the accel length.
- Constant phase: `匀速阶段步数 = total - 2*accel`. If <= 0: **triangle** : `accel = total*10/加速系数`, `k' = accel/加速系数`, 计算速度 = k'*10 (peak speed shown on DWIN VP 0x0D semantics); accel for pulses < total/2, decel after, index = (total - pulses)*10/总放大系数 (clamped 100).
- If trapezoid: accel while pulses < accel; constant while pulses <= `匀速阶段步数` (note: not total - accel, decel branch starts early but its index is clamped to 99 so effectively constant until the last `accel` units); decel uses mirrored table index.
- No decel when stopped early by end-face detect (ISR sets `电机运行结束标志位`): hard stop.
- Integer rounding differences make the profile approximate; simulator should derive profile from observed edge times, not reimplement.

## Factory default parameters (units 0.1 mm unless noted)
Two places that can disagree:
- **Compile-time globals** `lib/Common/common.c:21-37`: 两端上下距离 500 (50 mm), 加工位置上下距离 4000, 未加工到加工距离 5000, 未加工到结束距离 7600, 左右速度 **600**, 上下速度 600, 加减速系数 20, 夹取位置 700 (G70), 铁芯直径 400, 计算速度 500, 等待处位置 1800 (A180), 未加工到右限位距离 300, F20=200, E80=800, H170=1700, 自动端面检测=1, 工件序号 0x100.
- **Flash/DWIN factory reset** `lib/Uart/dwin.c:165-196` (written to EEPROM at first boot when byte 0 != 0xCC, main.c:106-127): same positions, but 左右速度 **500**, 上下速度 500, 检测速度 200 (VP 0x1F, never used in motion). So real power-up speed is whatever was loaded from flash/screen, 500 by default; the 600 is overwritten by `从接收缓冲区更新数据` (dwin.c:129-155). 
- Derived at runtime: `等待处位置 = 未加工到加工距离 - 3200` (320 mm = Y1-Y2 spacing; position.c:176,599); `H170 = E80 + F20 + 夹取位置` (position.c:177).
- Parameters are user-editable on DWIN pages 3-6 and calibrated via 调试 (pages 15-18, position.c:418-546) which overwrites 未加工到右限位距离, 两端上下距离, 未加工到加工距离, 加工位置上下距离, 未加工到结束距离, 夹取位置, 铁芯直径 (= 900 - 两端上下距离).
- Parameters live in `CFGBUF[96]` (48 words = DWIN VP 0x0000..0x002F, word index = byte address/2): 迪文14标志 0x14, 自动端面检测 0x15, 未加工到右限位距离 0x16, 开机初始化bar 0x17, 两端上下距离 0x18, 加工位置上下距离 0x19, 未加工到加工距离 0x1A, 未加工到结束距离 0x1B, 左右速度 0x1C, 上下速度 0x1D, 加减速系数 0x1E, 检测速度 0x1F, 夹取位置 0x20, 铁芯直径 0x21, 工件序号 0x22, 当前X位置 0x24, 当前Y位置 0x25, 等待处位置 0x28, E80 0x2C, H170 0x2E, F20 0x2F (common.h:34-59). Flash sector 0x2400 (IAP_ADDRESS), model names at 0x2600 (main.c:28-29).

### Resulting geometry (world coords, X+ = left, origin at pickup X=0), default params
- Y1 over pickup at X=0 (after 运行前复位), wait position X=180 mm (Y2 over 加工位 there), Y1 over 加工位 at X=500 mm, Y2 over 成品位 at X=760 mm, Y2 lowers 50 mm at ends / 400 mm at 加工位, Y1 lowers 50 mm at ends (pickup) / 400 mm at 加工位.
- Y1-Y2 pitch 320 mm: Y2 at carriage X is at world X+320 relative to Y1 (Y2 over 加工位 at X=180 == Y1 over 加工位 at X=500).

## Homing sequence `电机复位()` motor.c:455-511 (called from 复位并运行 main.c:400 and 参数调试)
1. `GoToPage(58)`; VP 0x17 (开机初始化bar) = 0.
2. `正在归位=1`. **Y1 UP**, 5000 units max, speed 200 (`motor_go(Y1_MOTOR, GO_UP,5000,200)`). Timer0 ISR stops on any limit==0 -> `限位开关标志位`; `motor_go` returns ERR. bar=1; `y1轴脉冲总值=0`; clear flag; wait 100 ms; bar=2; **Y1 DOWN 100 units (10 mm) at speed 100**; zero total; bar=3. If the limit is never seen the move just ends after 5000 units (500 mm), no ERR, no zeroing, and homing continues.
3. `正在归位=1`; 10 ms; **Y2 UP** 5000 @200; on ERR bar=4, zero, wait 100 ms, bar=5, **Y2 DOWN 100 @100**, bar=6.
4. 10 ms; **X RIGHT** (GO_RIGHT, dir 0) 8000 units (800 mm) @100 until X right limit (or any limit); bar=7, zero, 100 ms, bar=8, **X LEFT 100 units (10 mm) @100**, bar=9.
5. All three totals zeroed. Note `当前x坐标/y1/y2` are NOT reset here (only static zero at power-up). After a fresh boot they are 0, so first `MoveToPosition(300,0,0)` in `运行前复位` goes 300 units (30 mm) left of the post-back-off position; the firmware then defines this as X=0 (position.c:174-175). **Right limit trigger -> pickup X=0 = 10 mm back-off + 30 mm = 40 mm** (issue default says 30 mm to the right limit; measured from the back-off position it is 30).
6. `运行前复位` (position.c:172-179): `MoveToPosition(未加工到右限位距离=300,0,0,speed)`, `当前x坐标=0`, then recompute `等待处位置`, `H170`, and `MoveToPosition(等待处位置=1800,...)` (X to wait position 180 mm).
- Y during homing is about 5000 units = 500 mm of travel allowed; real Y stroke is >= 400 mm + margin (加工位置上下距离 = 400 mm).
- Y limits protect only during homing (issue #22). During normal moves no limit is checked (limit flag only when `正在归位`). The X axis end-face scan in 移动到物料位置 can run to 800 units without the right limit.
