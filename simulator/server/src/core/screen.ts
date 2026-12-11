// 迪文屏旁听（只读）：解析桥接板转发的单片机 -> 屏幕 TXD 字节，得到当前页号与变量写入。
// 模拟器永远不向屏幕发送任何字节：本模块只有输入，没有输出通道。

// 注意：下面的页名与变量名逐字镜像迪文屏工程 dwin_project 里的名字（含“工件”“铁芯”），不按术语表改写，否则与屏幕工程对不上。
/** 页号 -> 迪文工程步骤名（DWIN_SET 下 N*.bmp 文件名；无图片的页号不在表中） */
export const PAGE_NAMES: Readonly<Record<number, string>> = {
  1: '通信中断', 2: '机械手等待中', 3: '参数修改1', 4: '参数修改2', 5: '参数修改3', 6: '参数修改4',
  7: '内部参数1', 8: '内部参数2', 9: '工件型号表', 10: '工件型号表2', 11: '工件型号表3',
  12: 'X方向运动轨迹图', 13: '调试准备型号', 14: '调试准备参数', 15: '调试准备',
  16: '调试物料取', 17: '调试送放工件', 18: '调试取放工件',
  20: '中间等待来料', 21: '右边向X快进E80', 22: '右边向X检测F20', 23: '右边向X快进G70',
  24: '右边Y1取前上停', 25: '右边Y1取往下', 26: '右边Y1取下停', 27: '右边Y1取往上', 28: '右边Y1取后上停',
  29: '中间向X快进H170', 30: '中间Y2取前上停', 31: '中间Y2取往下', 32: '中间Y2取下停', 33: '中间Y2取往上', 34: '中间Y2取后上停',
  35: '中间向X快进B320', 36: '中间Y1放前上停', 37: '中间Y1放往下', 38: '中间Y1放下停', 39: '中间Y1放往上', 40: '中间Y1放后上停',
  41: '左边向X260快进', 42: '左边Y2放前上停', 43: '左边Y2放往下', 44: '左边Y2放下停', 45: '左边Y2放往上', 46: '左边Y2放后上停',
  47: '右边向X快进D580', 48: '中间零位等待',
  50: '版本号', 51: '数字键盘1', 52: '数字键盘2', 53: '中文键盘1', 54: '中文键盘2', 55: '确定恢复成出厂',
  56: '数据初始化中', 57: '数据保存中', 58: '设备开机初始化', 60: '低电压画面', 61: '内部参数1', 62: '内部参数2',
  63: '传感器报警检测1', 64: '传感器报警检测2', 65: '提示语画面', 66: '传感器图',
  67: '传感器表格1', 68: '传感器表格2', 69: '传感器表格3', 70: '测试画面',
};

/** 关键变量地址（VP，字地址）；signed 表示按 16 位有符号数显示 */
export const VAR_NAMES: Readonly<Record<number, { name: string; signed?: boolean }>> = {
  0x0b: { name: '当前脉冲数' }, 0x0c: { name: '每10ms计数' }, 0x0d: { name: '计算速度' },
  0x11: { name: '图标标志位' }, 0x14: { name: '迪文14标志' }, 0x15: { name: '自动端面检测' },
  0x16: { name: '未加工到右限位距离' }, 0x17: { name: '开机初始化bar' },
  0x18: { name: '两端上下距离' }, 0x19: { name: '加工位置上下距离' }, 0x1a: { name: '未加工到加工距离' },
  0x1b: { name: '未加工到结束距离' }, 0x1c: { name: '左右速度' }, 0x1d: { name: '上下速度' },
  0x1e: { name: '加减速系数' }, 0x1f: { name: '检测速度' },
  0x20: { name: '夹取位置' }, 0x21: { name: '铁芯直径' }, 0x22: { name: '工件序号' },
  0x24: { name: '当前X位置', signed: true }, 0x25: { name: '当前Y位置', signed: true },
  0x28: { name: '等待处位置' }, 0x2c: { name: 'E80' }, 0x2e: { name: 'H170' }, 0x2f: { name: 'F20' },
};

export interface ScreenVar { vp: number; name: string | null; raw: number; value: number; t: number }
export interface ScreenWrite { vp: number; name: string | null; raw: number; value: number; t: number }
export interface ScreenState {
  page: number | null;
  stepName: string | null;
  pageT: number | null;
  vars: ScreenVar[]; // 按 VP 升序，每个 VP 最新值
  writes: ScreenWrite[]; // 最近的单字写入（旧 -> 新）
  frames: number;
  bad: number; // 丢弃的无效帧
}

export interface ScreenListener {
  /** 喂入屏幕 TXD 字节（可任意切分）；t 为核心时间 ms */
  push(bytes: Uint8Array, t: number): void;
  state(): ScreenState;
}

const WRITE_LOG = 50;
const BULK_VAR_LIMIT = 0x100; // 批量写入只更新参数区（0x0000..0x00FF），型号名等不进变量表

export function createScreenListener(): ScreenListener {
  let buf: number[] = [];
  let page: number | null = null;
  let pageT: number | null = null;
  const vars = new Map<number, ScreenVar>();
  let writes: ScreenWrite[] = [];
  let frames = 0;
  let bad = 0;

  const make = (vp: number, raw: number, t: number): ScreenVar => {
    const info = VAR_NAMES[vp];
    return { vp, name: info?.name ?? null, raw, value: info?.signed && raw > 0x7fff ? raw - 0x10000 : raw, t };
  };

  const handle = (body: number[], t: number) => {
    // body = CMD + 数据
    const cmd = body[0];
    if (cmd === 0x80 && body.length === 4 && body[1] === 0x03) {
      page = body[3]; pageT = t; frames++; // 寄存器 0x03：图片 ID
    } else if (cmd === 0x82 && body.length >= 5) {
      const addr = (body[1] << 8) | body[2];
      if (addr === 0x0084 && body.length === 7 && body[3] === 0x5a && body[4] === 0x01) {
        page = (body[5] << 8) | body[6]; pageT = t; frames++;
      } else if (body.length === 5) {
        const raw = (body[3] << 8) | body[4];
        const v = make(addr, raw, t);
        vars.set(addr, v);
        writes.push({ ...v });
        if (writes.length > WRITE_LOG) writes = writes.slice(-WRITE_LOG);
        frames++;
      } else {
        for (let i = 3; i + 1 < body.length; i += 2) {
          const vp = addr + (i - 3) / 2;
          if (vp < BULK_VAR_LIMIT) vars.set(vp, make(vp, (body[i] << 8) | body[i + 1], t));
        }
        frames++;
      }
    } else if (cmd === 0x83) {
      // 读请求：不含状态，忽略
    } else {
      bad++;
    }
  };

  const drain = (t: number) => {
    for (;;) {
      // 同步到 5A A5
      let i = 0;
      while (i + 1 < buf.length && !(buf[i] === 0x5a && buf[i + 1] === 0xa5)) i++;
      if (i + 1 >= buf.length) { buf = buf[buf.length - 1] === 0x5a ? [0x5a] : []; return; }
      if (i > 0) buf = buf.slice(i);
      if (buf.length < 3) return;
      const len = buf[2];
      // 固件有帧 LEN 写错（恢复出厂批量帧 0x65 应为 0x63）：帧体里出现 5A A5 就在那里截断重新同步
      let cut = -1;
      for (let k = 4; k + 1 < buf.length && k < 3 + len; k++) if (buf[k] === 0x5a && buf[k + 1] === 0xa5) { cut = k; break; }
      if (cut >= 0) { handle(buf.slice(3, cut), t); buf = buf.slice(cut); continue; }
      if (buf.length < 3 + len) return;
      handle(buf.slice(3, 3 + len), t);
      buf = buf.slice(3 + len);
    }
  };

  return {
    push(bytes, t) { for (const b of bytes) buf.push(b); drain(t); },
    state() {
      return {
        page, stepName: page === null ? null : (PAGE_NAMES[page] ?? null), pageT,
        vars: [...vars.values()].sort((a, b) => a.vp - b.vp).map((v) => ({ ...v })),
        writes: writes.map((w) => ({ ...w })), frames, bad,
      };
    },
  };
}
