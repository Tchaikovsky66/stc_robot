// ESP32 桥接板：数 X/Y1/Y2 步进脉冲（PCNT），采集爪与握手信号，旁听屏幕 TXD，经 USB 串口上报；
// 接收服务端回送输出电平。上电与失联超时时各路回送信号回到各自“未触发”电平（按信号极性，不一定是 1）。
#include <Arduino.h>
#include <driver/pcnt.h>

#include "pins.h"
#include "protocol.h"

// ---------------- PCNT：每轴 16 位硬件计数器 + 溢出累加，得到 32 位有符号累计步数 ----------------
static volatile int32_t g_acc[AXIS_COUNT];
static const pcnt_unit_t UNIT[AXIS_COUNT] = {PCNT_UNIT_0, PCNT_UNIT_1, PCNT_UNIT_2};

static void IRAM_ATTR pcntIsr(void* arg) {
  int axis = (int)(intptr_t)arg;
  uint32_t st = 0;
  pcnt_get_event_status(UNIT[axis], &st);
  if (st & PCNT_EVT_H_LIM) g_acc[axis] += 32767;
  if (st & PCNT_EVT_L_LIM) g_acc[axis] -= 32768;
}

static void setupAxis(int axis) {
  pcnt_config_t c = {};
  c.pulse_gpio_num = PUL_PIN[axis];
  c.ctrl_gpio_num = DIR_PIN[axis];
  c.channel = PCNT_CHANNEL_0;
  c.unit = UNIT[axis];
  c.pos_mode = PCNT_COUNT_INC;       // PUL 上升沿计数
  c.neg_mode = PCNT_COUNT_DIS;
  c.lctrl_mode = PCNT_MODE_REVERSE;  // DIR 低 -> 减
  c.hctrl_mode = PCNT_MODE_KEEP;     // DIR 高 -> 加
  c.counter_h_lim = 32767;
  c.counter_l_lim = -32768;
  pcnt_unit_config(&c);
  pcnt_set_filter_value(UNIT[axis], 255);  // 255 个 APB 周期（80MHz）约 3.2us，滤掉毛刺；真实脉宽 >=40us
  pcnt_filter_enable(UNIT[axis]);
  pcnt_event_enable(UNIT[axis], PCNT_EVT_H_LIM);
  pcnt_event_enable(UNIT[axis], PCNT_EVT_L_LIM);
  pcnt_counter_pause(UNIT[axis]);
  pcnt_counter_clear(UNIT[axis]);
  pcnt_isr_handler_add(UNIT[axis], pcntIsr, (void*)(intptr_t)axis);
  pcnt_counter_resume(UNIT[axis]);
}

static int32_t readAxis(int axis) {
  int32_t a1, a2;
  int16_t c;
  do {
    a1 = g_acc[axis];
    pcnt_get_counter_value(UNIT[axis], &c);
    a2 = g_acc[axis];
  } while (a1 != a2);  // 读数期间发生溢出则重读
  return a1 + c;
}

// ---------------- 输入 IO 边沿：GPIO 中断记录微秒时间戳，主循环再发出 ----------------
struct Edge { uint32_t us; uint16_t inputs; uint16_t changed; };
constexpr int EDGE_RING = 64;
static volatile Edge g_ring[EDGE_RING];
static volatile uint8_t g_head = 0, g_tail = 0;
static volatile uint16_t g_lastInputs = 0;
static portMUX_TYPE g_mux = portMUX_INITIALIZER_UNLOCKED;

static uint16_t sampleInputs() {
  uint16_t v = 0;
  for (int i = 0; i < IN_COUNT; i++) v |= (uint16_t)(digitalRead(IN_PIN[i]) ? 1 : 0) << i;
  return v;
}

static void IRAM_ATTR onInputChange() {
  uint32_t us = (uint32_t)esp_timer_get_time();
  uint16_t now = 0;
  for (int i = 0; i < IN_COUNT; i++) now |= (uint16_t)(gpio_get_level((gpio_num_t)IN_PIN[i]) ? 1 : 0) << i;
  portENTER_CRITICAL_ISR(&g_mux);
  uint16_t changed = now ^ g_lastInputs;
  if (changed) {
    g_lastInputs = now;
    uint8_t nh = (g_head + 1) % EDGE_RING;
    if (nh != g_tail) {  // 满了丢最新（64 个边沿足够覆盖 10ms 内的握手脉冲）
      g_ring[g_head].us = us;
      g_ring[g_head].inputs = now;
      g_ring[g_head].changed = changed;
      g_head = nh;
    }
  }
  portEXIT_CRITICAL_ISR(&g_mux);
}

// ---------------- 回送输出 ----------------
static uint16_t g_safe = DEFAULT_SAFE_OUTPUTS;  // 断线超时回到的电平，服务端用 0x82 帧更新
static uint16_t g_outputs = DEFAULT_SAFE_OUTPUTS;
static uint32_t g_lastRxMs = 0;
static bool g_haveHost = false;

static void applyOutputs(uint16_t v) {
  g_outputs = v & OUT_MASK;
  for (int i = 0; i < OUT_COUNT; i++) digitalWrite(OUT_PIN[i], (g_outputs >> i) & 1);
}

static proto::Parser g_parser;

static void pumpHost() {
  while (Serial.available()) {
    g_parser.put((uint8_t)Serial.read());
    while (g_parser.next()) {
      if (g_parser.type == proto::TYPE_SET_SAFE && g_parser.len == 2) {
        g_safe = proto::get16(g_parser.payload) & OUT_MASK;
      } else if (g_parser.type == proto::TYPE_SET_OUTPUTS && g_parser.len == 2) {
        applyOutputs(proto::get16(g_parser.payload));
        g_lastRxMs = millis();
        g_haveHost = true;
      }
    }
  }
}

static void sendFrame(const uint8_t* f, size_t n) {
  if ((size_t)Serial.availableForWrite() >= n) Serial.write(f, n);  // 缓冲满则丢弃，避免阻塞计数
}

void setup() {
  // 1. 先把所有回送输出置为各自“未触发”的安全值，245 仍被 /OE 外部上拉禁用
  for (int i = 0; i < OUT_COUNT; i++) { pinMode(OUT_PIN[i], OUTPUT); digitalWrite(OUT_PIN[i], (DEFAULT_SAFE_OUTPUTS >> i) & 1); }
  // 2. 再使能 245
  pinMode(OE_PIN, OUTPUT);
  digitalWrite(OE_PIN, LOW);

  Serial.begin(USB_BAUD);
  Serial2.begin(SCREEN_BAUD, SERIAL_8N1, SCREEN_RX_PIN, -1);  // 只收不发

  pcnt_isr_service_install(0);
  for (int a = 0; a < AXIS_COUNT; a++) setupAxis(a);

  g_lastInputs = sampleInputs();
  for (int i = 0; i < IN_COUNT; i++) {
    pinMode(IN_PIN[i], INPUT);
    attachInterrupt(digitalPinToInterrupt(IN_PIN[i]), onInputChange, CHANGE);
  }
  g_lastInputs = sampleInputs();
}

void loop() {
  static uint32_t lastSnap = 0;
  uint8_t f[proto::MAX_FRAME];

  pumpHost();
  // 与服务端失联超过超时时间：每一路回到各自“未触发”电平（g_safe），不是一律置 1
  if (g_haveHost && millis() - g_lastRxMs > LINK_TIMEOUT_MS) {
    applyOutputs(g_safe);
    g_haveHost = false;
  }

  // 输入边沿：立即单独发出，带微秒时间戳
  for (;;) {
    Edge e;
    bool have = false;
    portENTER_CRITICAL(&g_mux);
    if (g_tail != g_head) {
      e.us = g_ring[g_tail].us; e.inputs = g_ring[g_tail].inputs; e.changed = g_ring[g_tail].changed;
      g_tail = (g_tail + 1) % EDGE_RING;
      have = true;
    }
    portEXIT_CRITICAL(&g_mux);
    if (!have) break;
    sendFrame(f, proto::encodeEdge(f, e.us, e.inputs, e.changed));
  }

  // 屏幕 TXD 旁听字节透传
  if (Serial2.available()) {
    uint8_t buf[proto::MAX_PAYLOAD - 4];
    uint32_t us = (uint32_t)esp_timer_get_time();
    size_t n = 0;
    while (n < sizeof(buf) && Serial2.available()) buf[n++] = (uint8_t)Serial2.read();
    sendFrame(f, proto::encodeScreen(f, us, buf, n));
  }

  // 每 10ms 一帧快照
  uint32_t us = (uint32_t)esp_timer_get_time();
  if ((uint32_t)(us - lastSnap) >= SNAPSHOT_PERIOD_US) {
    lastSnap = us;
    sendFrame(f, proto::encodeSnapshot(f, us, readAxis(0), readAxis(1), readAxis(2), sampleInputs(), g_outputs));
  }
}
