// 用户上传图片的压缩、预览与管理。
// 保持单一职责：只处理图片的读取、校验、压缩和 Base64 编码。

const MAX_IMAGE_FILE_SIZE = 20 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 2048;
const MAX_ENCODED_SIZE = 8 * 1024 * 1024;
const COMPRESS_QUALITY = 0.85;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function validationError(message) {
  const error = new Error(message);
  error.name = "ValidationError";
  return error;
}

// 读取文件为 Data URL。
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("无法读取图片文件"));
    reader.readAsDataURL(file);
  });
}

// 加载图片到 Image 元素。
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片格式不正确或已损坏"));
    img.src = src;
  });
}

// 压缩图片：等比缩放到不超过 MAX_IMAGE_DIMENSION，输出 JPEG。
// 返回 Data URL，格式为 data:image/jpeg;base64,<...>。
function compressImage(img) {
  const canvas = document.createElement("canvas");
  let { width, height } = img;

  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    if (width > height) {
      height = Math.round((height * MAX_IMAGE_DIMENSION) / width);
      width = MAX_IMAGE_DIMENSION;
    } else {
      width = Math.round((width * MAX_IMAGE_DIMENSION) / height);
      height = MAX_IMAGE_DIMENSION;
    }
  }

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("浏览器不支持图片处理");
  }
  ctx.drawImage(img, 0, 0, width, height);

  return canvas.toDataURL("image/jpeg", COMPRESS_QUALITY);
}

/**
 * 处理用户上传的图片文件：校验、压缩、编码。
 * @param {File} file - 用户选择的图片文件
 * @returns {Promise<string>} Data URL (data:image/jpeg;base64,<...>)
 * @throws {ValidationError} 文件不符合要求
 */
export async function processImageFile(file) {
  if (!(file instanceof File)) {
    throw validationError("请选择有效的图片文件");
  }

  if (!ALLOWED_TYPES.has(file.type)) {
    throw validationError("仅支持 JPG、PNG、WebP 和 GIF 格式");
  }

  if (file.size > MAX_IMAGE_FILE_SIZE) {
    throw validationError(`图片文件不能超过 ${MAX_IMAGE_FILE_SIZE / 1024 / 1024} MB`);
  }

  const dataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(dataUrl);

  const compressed = compressImage(img);
  if (compressed.length > MAX_ENCODED_SIZE) {
    throw validationError("图片处理后仍过大,请选择其他图片");
  }

  return compressed;
}
