// 桥接板引脚分配（ESP32-WROOM-32）。接线与电平转换见 ../../docs/bridge-wiring-checklist.md。
// 规则：只能输入的 34/35/36/39 用作输入；strapping 脚 0/2/12/15 放在输出组（经 74HCT245 隔离，245 禁用时为高阻）；
// 不使用 Flash 引脚 6-11 和 USB 串口引脚 1/3。
#pragma once
#include <stdint.h>

// ---- 单片机 -> ESP32（经 TXS0108，5V -> 3.3V）----
// 每轴 PUL 作 PCNT 计数输入，DIR 作控制输入：DIR=1 计数加（X 向左、Y 向下），DIR=0 计数减。
constexpr int AXIS_COUNT = 3;
constexpr int PUL_PIN[AXIS_COUNT] = {34, 36, 32};  // X(P0.1) Y1(P0.4) Y2(P0.6)
constexpr int DIR_PIN[AXIS_COUNT] = {35, 39, 33};  // X(P0.0) Y1(P0.3) Y2(P0.5)

// 数字输入，位序与服务端 io.ts 的 INPUTS 一致
constexpr int IN_COUNT = 4;
constexpr int IN_PIN[IN_COUNT] = {
    25,  // bit0 右爪 P4.4
    26,  // bit1 左爪 P4.2
    27,  // bit2 加工设备急停信号 P2.3（空闲 1，20ms 低脉冲）
    14,  // bit3 加工设备启动信号 P2.4（空闲 1，20ms 低脉冲）
};
constexpr int SCREEN_RX_PIN = 16;  // 迪文屏 TXD 旁听（P3.1），UART2 RX，57600 8N1，只收不发
constexpr long SCREEN_BAUD = 57600;

// ---- ESP32 -> 单片机（经 74HCT245，5V 供电，每路串 1kΩ）----
// 位序与服务端 io.ts 的 OUTPUTS 一致。有效电平按信号：除 P2.0/P2.1（默认高有效）外 0 有效；
// “未触发”电平因信号而异，断线超时回到的就是各路“未触发”电平（服务端用 0x82 帧下发，见 DEFAULT_SAFE_OUTPUTS）。
constexpr int OUT_COUNT = 12;
constexpr int OUT_PIN[OUT_COUNT] = {
    13,  // bit0  X 右限位 P1.3
    18,  // bit1  X 左限位 P1.4
    19,  // bit2  Y1 零位 P3.4
    21,  // bit3  Y2 零位 P3.5
    22,  // bit4  右检测 P3.3
    23,  // bit5  左检测 P3.6
    0,   // bit6  成品位有转子 P1.6（strapping）
    2,   // bit7  加工设备有无转子 P2.0（strapping）
    12,  // bit8  加工设备异常 P2.1（strapping：上电必须为低，禁止上拉）
    15,  // bit9  加工设备原位置 P2.2（strapping）
    4,   // bit10 急停输入 P3.2
    5,   // bit11 防撞传感器 P3.7（预留，固件暂不读；strapping）
};
constexpr int OE_PIN = 17;  // 74HCT245 的 /OE：外部 10k 上拉到 3.3V，固件把输出置安全值后才拉低使能

constexpr uint16_t OUT_MASK = (1u << OUT_COUNT) - 1;
// 上电与服务端尚未下发 0x82 帧时的安全电平，必须与默认现场布局的“全部未触发”一致：
// P2.0 有无转子、P2.1 异常（默认高有效）未触发 = 0；P2.2 原位置（低有效）未触发 = 1；其余 0 有效 -> 1。
// 不是 0/0/0：P2.0=P2.1=P2.2=0 会触发固件“模拟下一步”后门。服务端布局改了极性后会下发新值覆盖。
constexpr uint16_t DEFAULT_SAFE_OUTPUTS = 0x0E7F;
constexpr uint32_t LINK_TIMEOUT_MS = 1000;                // 超过此时间没收到服务端帧，回到安全默认
constexpr uint32_t SNAPSHOT_PERIOD_US = 10000;
constexpr long USB_BAUD = 921600;
