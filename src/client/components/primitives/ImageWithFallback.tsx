import { useEffect, useState } from "preact/hooks";
import { StarlightMark } from "../icons";

export interface ImageWithFallbackProps {
  src?: string;
  alt: string;
  class?: string;
  fallbackLabel?: string;
  loading?: "lazy" | "eager";
  decoding?: "async" | "sync" | "auto";
  width?: number;
  height?: number;
  sizes?: string;
  fetchPriority?: "high" | "low" | "auto";
}

function altInitial(alt: string, fallback?: string): string {
  const source = (fallback || alt || "星").replace(/\s+/g, "");
  return Array.from(source)[0] || "星";
}

export function ImageWithFallback({
  src,
  alt,
  class: className,
  fallbackLabel,
  loading = "lazy",
  decoding = "async",
  width,
  height,
  sizes,
  fetchPriority,
}: ImageWithFallbackProps) {
  const normalizedSrc = String(src || "").trim();
  const [failedSrc, setFailedSrc] = useState("");

  useEffect(() => {
    setFailedSrc("");
  }, [normalizedSrc]);

  if (!normalizedSrc || failedSrc === normalizedSrc) {
    return (
      <span
        class={`image-fallback ${className || ""}`.trim()}
        role="img"
        aria-label={alt || fallbackLabel || "封面加载失败"}
      >
        <StarlightMark size={22} class="image-fallback-mark" />
        <span class="image-fallback-initial" aria-hidden="true">
          {altInitial(alt, fallbackLabel)}
        </span>
      </span>
    );
  }

  return (
    <img
      src={normalizedSrc}
      alt={alt}
      class={className}
      loading={loading}
      decoding={decoding}
      width={width}
      height={height}
      sizes={sizes}
      fetchPriority={fetchPriority}
      draggable={false}
      onError={() => setFailedSrc(normalizedSrc)}
    />
  );
}
