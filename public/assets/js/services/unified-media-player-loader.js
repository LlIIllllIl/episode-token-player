// vidstack（约 848KB）+ hls.js（约 522KB 压缩后）只有真正播放时才需要。
// 静态导入会让登录页和搜索页也付下载、解析、编译字节码的代价，因此这里做
// 单飞动态导入，并用意图序号丢弃等待期间已失效的播放请求。
const MODULE_URL = "./unified-media-player.js?v=lazy-player-frontflush-20260901";

let modulePromise = null;
let loadedModule = null;
let intentSerial = 0;

export function loadUnifiedMediaPlayer() {
  if (!modulePromise) {
    modulePromise = import(MODULE_URL)
      .then((module) => {
        loadedModule = module;
        return module;
      })
      .catch((error) => {
        // 失败后清空缓存，否则一次网络抖动会永久禁用播放。
        modulePromise = null;
        throw error;
      });
  }

  return modulePromise;
}

export function preloadUnifiedMediaPlayer() {
  // 进入播放页即预热：选集解析要走一次网络往返，通常足够导入完成。
  void loadUnifiedMediaPlayer().catch(() => {});
}

export function isUnifiedMediaPlayerLoaded() {
  return Boolean(loadedModule);
}

export function beginPlaybackIntent() {
  intentSerial += 1;
  return intentSerial;
}

export function isCurrentPlaybackIntent(serial) {
  return serial === intentSerial;
}

export function clearUnifiedMediaSource(player) {
  // 让所有在途的 setUnifiedMediaSource 失效，避免导入完成后在搜索页突然出声。
  intentSerial += 1;
  // 模块未加载 ⇒ 从未播放过。此时 <media-player> 还是未升级的自定义元素，
  // 给它赋属性会在升级后被自身访问器遮蔽，所以什么都不做才是正确的。
  loadedModule?.clearUnifiedMediaSource(player);
}
