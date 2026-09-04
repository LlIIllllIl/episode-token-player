const SUPPORTED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_DIMENSION = 2048;

function generateImageId() {
  return `img-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export async function processImageFile(file, { maxSizeBytes, maxDataUrlChars }) {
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

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          let { width, height } = img;

          if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
            if (width > height) {
              height = Math.round((height * MAX_DIMENSION) / width);
              width = MAX_DIMENSION;
            } else {
              width = Math.round((width * MAX_DIMENSION) / height);
              height = MAX_DIMENSION;
            }
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);

          const dataUrl = canvas.toDataURL("image/jpeg", 0.85);

          if (dataUrl.length > maxDataUrlChars) {
            throw new Error("图片压缩后仍然过大，请选择更小的图片");
          }

          resolve({
            id: generateImageId(),
            dataUrl,
          });
        } catch (error) {
          reject(error);
        }
      };
      img.onerror = () => {
        reject(new Error("图片加载失败"));
      };
      img.src = reader.result;
    };
    reader.onerror = () => {
      reject(new Error("文件读取失败"));
    };
    reader.readAsDataURL(file);
  });
}
