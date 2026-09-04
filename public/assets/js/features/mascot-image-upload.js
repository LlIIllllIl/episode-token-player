// 客户端图片处理：解码、压缩到长边 1568px（Claude 与 OpenAI 推荐尺寸），
// 转 JPEG Base64（放弃 alpha 通道换取更小体积），单张控制在 1MB 以内。
const MAX_IMAGE_DIMENSION = 1568;
const JPEG_QUALITY = 0.85;
// 服务端单张上限 1MB，这里留 24KB 余量以应对实际编码比预期大的情况。
const MAX_BASE64_LENGTH = 1000 * 1024;

function validationError(message) {
  const error = new Error(message);
  error.name = "ImageValidationError";
  return error;
}

// 把 File / Blob 解码成 ImageBitmap，并返回原始尺寸。
// ImageBitmap 比 HTMLImageElement 更适合 Canvas 操作，且支持 EXIF 方向校正。
async function decodeImage(file) {
  if (!(file instanceof Blob)) {
    throw validationError("图片格式不正确");
  }
  if (!file.type.startsWith("image/")) {
    throw validationError("只能上传图片");
  }
  // 粗略过滤超大文件：10MB 原图解码到 Canvas 后通常仍能压回 1MB 以内，
  // 但 50MB 的原图即便压缩也很难达标，提前拒绝省掉解码耗时。
  if (file.size > 10 * 1024 * 1024) {
    throw validationError("图片文件太大了");
  }

  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw validationError("图片无法识别");
  }
  return bitmap;
}

// 把 ImageBitmap 等比缩放到长边不超过 maxDimension，绘制到离屏 Canvas，
// 转 JPEG Base64。返回 { dataUrl, width, height }。
function compressImage(bitmap, { maxDimension = MAX_IMAGE_DIMENSION, quality = JPEG_QUALITY } = {}) {
  const { width: originalWidth, height: originalHeight } = bitmap;
  if (originalWidth === 0 || originalHeight === 0) {
    throw validationError("图片尺寸不正确");
  }

  const scale = Math.min(1, maxDimension / Math.max(originalWidth, originalHeight));
  const width = Math.round(originalWidth * scale);
  const height = Math.round(originalHeight * scale);

  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    throw validationError("图片处理失败");
  }

  context.drawImage(bitmap, 0, 0, width, height);
  const dataUrl = canvas.convertToDataURLSync("image/jpeg", quality);
  if (dataUrl.length > MAX_BASE64_LENGTH) {
    throw validationError("图片压缩后仍然太大");
  }

  return { dataUrl, width, height };
}

// 完整流程：File → ImageBitmap → 压缩 → Base64 data URL。
export async function processImageForUpload(file) {
  const bitmap = await decodeImage(file);
  try {
    return compressImage(bitmap);
  } finally {
    bitmap.close();
  }
}
