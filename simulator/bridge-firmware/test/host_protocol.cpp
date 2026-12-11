// 固件协议实现的主机测试：g++ -std=c++17 -Iinclude test/host_protocol.cpp -o /tmp/host_protocol && /tmp/host_protocol
// 已知字节与 simulator/server/test/protocol.test.ts 中的断言一致，保证两端实现互通。
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>
#include "protocol.h"

static int fails = 0;
#define CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); fails++; } } while (0)

static std::string hex(const uint8_t* p, size_t n) {
  std::string s; char b[3];
  for (size_t i = 0; i < n; i++) { snprintf(b, sizeof b, "%02x", p[i]); s += b; }
  return s;
}

int main() {
  const uint8_t check[] = {'1','2','3','4','5','6','7','8','9'};
  CHECK(proto::crc16(check, 9) == 0x29B1);

  uint8_t f[proto::MAX_FRAME];
  size_t n = proto::encodeSetOutputs(f, 0x0FFF);
  CHECK(hex(f, n) == "a58102ff0f3cb3");
  n = proto::encodeSetSafeOutputs(f, 0x0E7F);
  CHECK(hex(f, n) == "a582027f0e5923");
  n = proto::encodeSnapshot(f, 123456, -2000, 40, 7, 5, 0x0FFE);
  CHECK(hex(f, n) == "a5011440e2010030f8ffff28000000070000000500fe0f9e40");

  // 解析：垃圾 + 坏帧 + 好帧
  std::vector<uint8_t> stream = {0x00, 0xA5, 0xA5, 0x01, 0xFF};
  size_t sn = proto::encodeSetOutputs(f, 0x0123);
  stream.insert(stream.end(), f, f + sn);
  uint8_t bad[proto::MAX_FRAME];
  size_t bn = proto::encodeEdge(bad, 1000, 0b1000, 0b1000);
  bad[5] ^= 0x01;
  stream.insert(stream.end(), bad, bad + bn);
  sn = proto::encodeEdge(f, 2000, 0b1100, 0b1000);
  stream.insert(stream.end(), f, f + sn);

  proto::Parser p;
  int got = 0;
  for (uint8_t b : stream) {
    p.put(b);
    while (p.next()) {
      if (got == 0) { CHECK(p.type == proto::TYPE_SET_OUTPUTS && proto::get16(p.payload) == 0x0123); }
      if (got == 1) { CHECK(p.type == proto::TYPE_EDGE && proto::get32(p.payload) == 2000 && proto::get16(p.payload + 4) == 0b1100); }
      got++;
    }
  }
  CHECK(got == 2);

  // 断线安全电平帧：解析后类型与载荷正确
  proto::Parser q;
  n = proto::encodeSetSafeOutputs(f, 0x0E7F);
  for (size_t i = 0; i < n; i++) q.put(f[i]);
  CHECK(q.next() && q.type == proto::TYPE_SET_SAFE && q.len == 2 && proto::get16(q.payload) == 0x0E7F);
  CHECK(p.crcErrors >= 1);
  if (fails == 0) printf("host_protocol: 全部通过\n");
  return fails ? 1 : 0;
}
