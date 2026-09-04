// 上传图片在发送前统一压缩：原图动辄数 MB，Base64 还要再放大约 1/3，
// 而这些图片会随对话历史每轮重传，不压缩会迅速撑爆请求体预算。
// 长边 1568px 是主流多模态模型的建议上限，再大不会提升识别质量。
const MAX_EDGE = 1568;
const JPEG_QUALITY = 0.82;
// 压到这个尺寸以下才接受；超出说明图像内容极复杂，降质重试。
const TARGET_DATA_CHARS = 900 * 1024;
const RETRY_QUALITIES = Object.freeze([0.7, 0.55, 0.4]);

export const ACCEPTED_IMAGE_TYPES = Object.freeze([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

const ACCEPTED_TYPE_SET = new Set(ACCEPTED_IMAGE_TYPES);

// 解码前先按原始体积挡一道：避免把一张 80MB 的图读进内存再发现不能用。
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;

export function isAcceptedImageFile(file) {
  return Boolean(file) && ACCEPTED_TYPE_SET.has(String(file.type || "").toLowerCase());
}

function computeTargetSize(width, height) {
  const longestEdge = Math.max(width, height);
  if (!Number.isFinite(longestEdge) || longestEdge <= 0) {
    return null;
  }
  if (longestEdge <= MAX_EDGE) {
    return { width, height };
  }
  const scale = MAX_EDGE / longestEdge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// createImageBitmap 在移动 Safari 上对部分 WebP/GIF 会抛错，回退到 <img> 解码。
async function decodeImage(file, { windowRef }) {
  if (typeof windowRef.createImageBitmap === "function") {
    try {
      const bitmap = await windowRef.createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close?.(),
      };
    } catch {
      // 落到 <img> 分支
    }
  }

  const url = windowRef.URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new windowRef.Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("这张图片无法解码"));
      element.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => {},
    };
  } finally {
    windowRef.URL.revokeObjectURL(url);
  }
}

function toDataUrl(canvas, quality) {
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  // 极少数环境下 toDataURL 会返回 "data:," —— 视为失败而不是产出空图。
  return /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(dataUrl) ? dataUrl : "";
}

// 返回 { dataUrl, width, height }；失败抛出面向用户的中文错误。
export async function prepareImageForUpload(file, { root = document, windowRef = window } = {}) {
  if (!isAcceptedImageFile(file)) {
    throw new Error("只支持 JPG、PNG、WebP 和 GIF 图片");
  }
  if (Number(file.size) > MAX_SOURCE_BYTES) {
    throw new Error("图片太大了，请先压缩到 12MB 以内");
  }

  const decoded = await decodeImage(file, { windowRef });
  try {
    const size = computeTargetSize(decoded.width, decoded.height);
    if (!size) {
      throw new Error("这张图片无法解码");
    }

    const canvas = root.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("当前浏览器无法处理图片");
    }
    // JPEG 不支持透明：先铺白底，否则 PNG 透明区会变成黑块。
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(decoded.source, 0, 0, size.width, size.height);

    let dataUrl = toDataUrl(canvas, JPEG_QUALITY);
    for (const quality of RETRY_QUALITIES) {
      if (dataUrl && dataUrl.length <= TARGET_DATA_CHARS) {
        break;
      }
      dataUrl = toDataUrl(canvas, quality);
    }
    if (!dataUrl) {
      throw new Error("图片处理失败，请换一张试试");
    }
    if (dataUrl.length > TARGET_DATA_CHARS) {
      throw new Error("图片内容过于复杂，压缩后仍然太大");
    }

    return { dataUrl, width: size.width, height: size.height };
  } finally {
    decoded.release();
  }
}

// 从 paste / drop 事件里挑出图片文件，按接受类型过滤。
export function extractImageFiles(dataTransfer, limit = 4) {
  const items = Array.from(dataTransfer?.files || []);
  return items.filter(isAcceptedImageFile).slice(0, Math.max(0, limit));
}
