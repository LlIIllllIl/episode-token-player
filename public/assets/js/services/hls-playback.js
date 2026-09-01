// 本模块顶层依赖 hls.js（约 522KB），任何静态导入方都会把它拖进自己的加载图。
// 只有真正要播放的代码才该 import 这里；地址判定请用 hls-url.js。
import { H as Hls } from "../vendor/hls-1.6.16.esm.js";

export const HLS_CONSTRUCTOR = Hls;

export const HLS_BUFFER_CONFIG = Object.freeze({
  enableWorker: true,
  lowLatencyMode: false,
  backBufferLength: 30,
  maxBufferLength: 120,
  maxMaxBufferLength: 120,
  maxBufferSize: 128 * 1024 * 1024,
  maxBufferHole: 0.5,
  // hls.js 默认 Infinity：往回 seek 后播放头前方的旧缓冲永不回收，反复拖动
  // 进度条会持续堆积 SourceBuffer。实际阈值取 max(maxBufferLength, 本值)，
  // 因此 120 表示"只保留播放头前方 120s"，与前向缓冲深度对齐而不缩短它。
  frontBufferFlushThreshold: 120,
});
