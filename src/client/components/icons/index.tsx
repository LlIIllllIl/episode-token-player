import type { SVGAttributes } from "preact";
import type { SocialPlatform } from "../../types";

export interface BrandIconProps {
  size?: number;
  class?: string;
  title?: string;
  strokeWidth?: number;
}

function iconAttrs(size: number, title?: string): SVGAttributes<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    role: title ? "img" : undefined,
    "aria-hidden": title ? undefined : "true",
    focusable: "false",
  };
}

export function StarlightMark({
  size = 24,
  class: className,
  title,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <path
        d="M12 1.6l2.24 6.9 6.16 3.5-6.16 3.5L12 22.4l-2.24-6.9L3.6 12l6.16-3.5L12 1.6Z"
        fill="currentColor"
      />
      <path
        d="M19.4 3.1l.52 1.58 1.58.52-1.58.52-.52 1.58-.52-1.58-1.58-.52 1.58-.52.52-1.58Z"
        fill="currentColor"
        opacity="0.62"
      />
    </svg>
  );
}

export function InstagramIcon({
  size = 20,
  class: className,
  title,
  strokeWidth = 1.5,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <rect
        x="3.2"
        y="3.2"
        width="17.6"
        height="17.6"
        rx="5.2"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
      />
      <circle
        cx="12"
        cy="12"
        r="4.1"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
      />
      <circle cx="17.2" cy="6.9" r="1.05" fill="currentColor" />
    </svg>
  );
}

export function XPlatformIcon({
  size = 20,
  class: className,
  title,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <path
        d="M18.9 2.2h3.03l-6.62 7.57L23 21.8h-6.1l-4.78-6.25L6.65 21.8H3.6l7.08-8.1L2.1 2.2h6.25l4.32 5.71 5.23-5.71Zm-1.06 17.6h1.68L7.24 3.94H5.44L17.84 19.8Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function WeiboIcon({
  size = 20,
  class: className,
  title,
  strokeWidth = 1.5,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <path
        d="M12 4.6c-4.55 0-8.2 2.8-8.2 6.4 0 1.93 1.12 3.65 2.94 4.8-.18 1.02-.74 2.04-1.64 2.9 1.78-.17 3.23-.8 4.28-1.55.85.2 1.73.3 2.62.3 4.55 0 8.2-2.8 8.2-6.45S16.55 4.6 12 4.6Z"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
      />
      <path
        d="M8.55 10.9c.34-.62 1.1-.9 1.88-.64.76.25 1.1.94.76 1.55-.35.63-1.11.9-1.88.65-.76-.25-1.1-.94-.76-1.56Z"
        fill="currentColor"
      />
      <path
        d="M13.1 9.7c.34-.48.98-.68 1.55-.44.56.24.76.8.42 1.28-.34.48-.98.68-1.55.44-.56-.24-.76-.8-.42-1.28Z"
        fill="currentColor"
      />
      <path
        d="M8.7 15.1c1.45 1.12 3.9 1.2 5.55.18"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function YouTubeIcon({
  size = 20,
  class: className,
  title,
  strokeWidth = 1.5,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <rect
        x="2.4"
        y="5.2"
        width="19.2"
        height="13.6"
        rx="4.2"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
      />
      <path d="M10.2 9.1 15.4 12l-5.2 2.9V9.1Z" fill="currentColor" />
    </svg>
  );
}

export function BilibiliIcon({
  size = 20,
  class: className,
  title,
  strokeWidth = 1.5,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <path
        d="M7.2 3.4 10 6.1M16.8 3.4 14 6.1"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
      <rect
        x="2.6"
        y="6.1"
        width="18.8"
        height="13.2"
        rx="3.6"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
      />
      <path
        d="M7.2 11.1v2.4M16.8 11.1v2.4"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
      <path
        d="M8.4 16.1c2.2 1.1 5 1.1 7.2 0"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function LightstickIcon({
  size = 20,
  class: className,
  title,
  strokeWidth = 1.5,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <path
        d="M8.7 21h4.4M11.2 20.4l2.9-8.1"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
      <path
        d="M14.1 12.3c-2.1-1.15-2.95-3.65-1.9-5.78 1.05-2.13 3.6-3 5.72-1.85 2.12 1.15 2.97 3.65 1.92 5.78-.58 1.18-1.56 2.02-2.72 2.38l-3.02-.53Z"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
      />
      <path
        d="M16.2 6.25l.68 1.72 1.72.68-1.72.7-.68 1.75-.7-1.75-1.72-.7 1.72-.68.7-1.72Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function TicketFoilIcon({
  size = 20,
  class: className,
  title,
  strokeWidth = 1.5,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <path
        d="M4 7.2A2.2 2.2 0 0 1 6.2 5h11.6A2.2 2.2 0 0 1 20 7.2v2.7a2.1 2.1 0 0 0 0 4.2v2.7a2.2 2.2 0 0 1-2.2 2.2H6.2A2.2 2.2 0 0 1 4 16.8v-2.7a2.1 2.1 0 0 0 0-4.2V7.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
      />
      <path
        d="M14.7 8.4v7.2"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeDasharray="1.5 2.2"
        strokeLinecap="round"
      />
      <path
        d="M8.7 9.15l.52 1.33 1.33.52-1.33.52-.52 1.33-.52-1.33-1.33-.52 1.33-.52.52-1.33Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function LeafIcon({
  size = 20,
  class: className,
  title,
  strokeWidth = 1.5,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <path
        d="M20.2 3.8c-8.3 0-14.2 4.35-14.2 10.4A5.55 5.55 0 0 0 11.55 19.8c6.05 0 8.65-6.55 8.65-16Z"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
      />
      <path
        d="M4.2 21c1.2-5.3 4.2-9.2 9.2-11.8"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CoffeeCupIcon({
  size = 20,
  class: className,
  title,
  strokeWidth = 1.5,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <path
        d="M4.2 9.2h12.1v5.2a5.2 5.2 0 0 1-5.2 5.2H9.4a5.2 5.2 0 0 1-5.2-5.2V9.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
      />
      <path
        d="M16.3 10.4h1.15a2.65 2.65 0 0 1 0 5.3H16.3"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
      <path
        d="M7.4 3.4c-1 1 .9 1.9-.1 3M10.9 3.4c-1 1 .9 1.9-.1 3"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function BlindBoxIcon({
  size = 20,
  class: className,
  title,
  strokeWidth = 1.6,
}: BrandIconProps) {
  return (
    <svg {...iconAttrs(size, title)} class={className} xmlns="http://www.w3.org/2000/svg">
      {title ? <title>{title}</title> : null}
      <path
        d="M5.5 4.2 7.4 5.5 9.6 4.2 12 5.5 14.4 4.2 16.6 5.5 18.5 4.2v15.6l-1.9-1.3-2.2 1.3-2.4-1.3-2.4 1.3-2.2-1.3-1.9 1.3V4.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
      />
      <path
        d="M6.6 8.8h10.8"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeDasharray="1.8 2"
        strokeLinecap="round"
      />
      <path
        d="M12 10.6l.85 2.05 2.05.85-2.05.85-.85 2.05-.85-2.05-2.05-.85 2.05-.85.85-2.05Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function SocialPlatformIcon({
  platform,
  size = 16,
  class: className,
}: {
  platform: SocialPlatform;
  size?: number;
  class?: string;
}) {
  if (platform === "instagram") {
    return <InstagramIcon size={size} class={className} />;
  }
  if (platform === "x") {
    return <XPlatformIcon size={size} class={className} />;
  }
  if (platform === "youtube") {
    return <YouTubeIcon size={size} class={className} />;
  }
  if (platform === "bilibili") {
    return <BilibiliIcon size={size} class={className} />;
  }
  return <WeiboIcon size={size} class={className} />;
}
