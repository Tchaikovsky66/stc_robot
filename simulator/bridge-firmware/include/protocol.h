// 桥接协议（与 simulator/server/src/core/protocol.ts 一致）。纯 C++，不依赖 Arduino，可在电脑上用 g++ 测试。
// 帧：0xA5 | 类型 | 长度 | 载荷 | CRC16 低 | CRC16 高；CRC-16/CCITT-FALSE，覆盖 类型、长度、载荷。小端。
#pragma once
#include <stddef.h>
#include <stdint.h>
#include <string.h>

namespace proto {

constexpr uint8_t SOF = 0xA5;
constexpr size_t MAX_PAYLOAD = 64;
constexpr size_t MAX_FRAME = 3 + MAX_PAYLOAD + 2;

constexpr uint8_t TYPE_SNAPSHOT = 0x01;
constexpr uint8_t TYPE_EDGE = 0x02;
constexpr uint8_t TYPE_SCREEN = 0x03;
constexpr uint8_t TYPE_SET_OUTPUTS = 0x81;
constexpr uint8_t TYPE_SET_SAFE = 0x82;  // 下行：断线超时后各路回送输出回到的“未触发”电平

inline uint16_t crc16(const uint8_t* p, size_t n) {
  uint16_t crc = 0xFFFF;
  while (n--) {
    crc ^= (uint16_t)(*p++) << 8;
    for (int i = 0; i < 8; i++) crc = (crc & 0x8000) ? (uint16_t)((crc << 1) ^ 0x1021) : (uint16_t)(crc << 1);
  }
  return crc;
}

inline void put16(uint8_t* o, uint16_t v) { o[0] = v & 0xFF; o[1] = v >> 8; }
inline void put32(uint8_t* o, uint32_t v) { for (int i = 0; i < 4; i++) o[i] = (v >> (8 * i)) & 0xFF; }
inline uint16_t get16(const uint8_t* p) { return (uint16_t)(p[0] | (p[1] << 8)); }
inline uint32_t get32(const uint8_t* p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }

// 把已写好的 out[3..3+len) 载荷封成帧，返回总长度
inline size_t seal(uint8_t* out, uint8_t type, size_t len) {
  out[0] = SOF; out[1] = type; out[2] = (uint8_t)len;
  put16(out + 3 + len, crc16(out + 1, 2 + len));
  return 3 + len + 2;
}

inline size_t encodeSnapshot(uint8_t* out, uint32_t tUs, int32_t x, int32_t y1, int32_t y2, uint16_t inputs, uint16_t outputs) {
  put32(out + 3, tUs); put32(out + 7, (uint32_t)x); put32(out + 11, (uint32_t)y1); put32(out + 15, (uint32_t)y2);
  put16(out + 19, inputs); put16(out + 21, outputs);
  return seal(out, TYPE_SNAPSHOT, 20);
}

inline size_t encodeEdge(uint8_t* out, uint32_t tUs, uint16_t inputs, uint16_t changed) {
  put32(out + 3, tUs); put16(out + 7, inputs); put16(out + 9, changed);
  return seal(out, TYPE_EDGE, 8);
}

// n 必须 <= MAX_PAYLOAD - 4
inline size_t encodeScreen(uint8_t* out, uint32_t tUs, const uint8_t* data, size_t n) {
  put32(out + 3, tUs); memcpy(out + 7, data, n);
  return seal(out, TYPE_SCREEN, 4 + n);
}

inline size_t encodeSetOutputs(uint8_t* out, uint16_t outputs) {
  put16(out + 3, outputs);
  return seal(out, TYPE_SET_OUTPUTS, 2);
}

inline size_t encodeSetSafeOutputs(uint8_t* out, uint16_t safe) {
  put16(out + 3, safe);
  return seal(out, TYPE_SET_SAFE, 2);
}

// 自同步解析器：put() 喂字节，next() 取出一帧。校验失败或长度越界只丢一个字节再重新找 0xA5。
class Parser {
 public:
  uint8_t type = 0;
  uint8_t len = 0;
  uint8_t payload[MAX_PAYLOAD];
  uint32_t crcErrors = 0;

  void put(uint8_t b) {
    if (n_ == sizeof(buf_)) drop(1);
    buf_[n_++] = b;
  }

  bool next() {
    for (;;) {
      size_t s = 0;
      while (s < n_ && buf_[s] != SOF) s++;
      if (s) drop(s);
      if (n_ < 3) return false;
      size_t l = buf_[2];
      if (l > MAX_PAYLOAD) { drop(1); continue; }
      size_t total = 3 + l + 2;
      if (n_ < total) return false;
      if (crc16(buf_ + 1, 2 + l) == get16(buf_ + 3 + l)) {
        type = buf_[1]; len = (uint8_t)l; memcpy(payload, buf_ + 3, l);
        drop(total);
        return true;
      }
      crcErrors++;
      drop(1);
    }
  }

 private:
  void drop(size_t k) { memmove(buf_, buf_ + k, n_ - k); n_ -= k; }
  uint8_t buf_[MAX_FRAME];
  size_t n_ = 0;
};

}  // namespace proto
