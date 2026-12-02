// 用户上传图片的本地压缩：仅用 Canvas 生成 JPEG data URL，不上传原图。

const SUPPORTED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
// 与后端 ai-chat-service 约定一致：长边 1568px，单张 Base64 不超过 1MB。
export const MAX_IMAGE_DIMENSION = 1568;
export const JPEG_QUALITY_STEPS = [0.82, 0.68, 0.55];

function generateImageId(): string {
  return `img-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export interface ProcessedImage {
  id: string;
  dataUrl: string;
}

export interface ProcessImageOptions {
  maxSizeBytes: number;
  maxDataUrlChars: number;
}

export async function processImageFile(
  file: File,
  { maxSizeBytes, maxDataUrlChars }: ProcessImageOptions,
): Promise<ProcessedImage> {
  if (!file || !(file instanceof File)) {
    throw new Error("无效的文件");
  }

  if (!SUPPORTED_TYPES.includes(file.type)) {
    throw new Error("只支持 JPG、PNG、WebP、GIF 格式的图片");
  }

  if (file.size > maxSizeBytes) {
    const maxMB = Math.floor(maxSizeBytes / (1024 * 1024));
    throw new Error(`图片不能超过 ${maxMB}MB`);
  }

  return new Promise<ProcessedImage>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let canvas: HTMLCanvasElement | null = null;
        try {
          canvas = document.createElement("canvas");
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
            throw new Error("当前设备无法压缩图片");
          }
          ctx.drawImage(img, 0, 0, width, height);

          // 逐级降质，直到满足后端单张 1MB Base64 上限。
          let dataUrl = "";
          for (const quality of JPEG_QUALITY_STEPS) {
            dataUrl = canvas.toDataURL("image/jpeg", quality);
            if (dataUrl.length <= maxDataUrlChars) {
              break;
            }
          }
          if (!dataUrl || dataUrl.length > maxDataUrlChars) {
            throw new Error("图片压缩后仍然过大，请选择更小的图片");
          }

          resolve({ id: generateImageId(), dataUrl });
        } catch (error) {
          reject(error);
        } finally {
          // iOS 显存敏感：压缩后立即释放离屏画布。
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      };
      img.onerror = () => {
        reject(new Error("图片加载失败"));
      };
      img.src = String(reader.result || "");
    };
    reader.onerror = () => {
      reject(new Error("文件读取失败"));
    };
    reader.readAsDataURL(file);
  });
}
