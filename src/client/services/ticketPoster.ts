import { FAN_MOOD_META } from "../config/fanContent";
import { openTicketPreview } from "../stores/journal";
import type { EraId, FanTicket } from "../types";
import { downloadBlob } from "./download";

export const TICKET_POSTER_WIDTH = 750;
export const TICKET_POSTER_HEIGHT = 1334;

// 只绘制同源双宝立绘，避免跨域剧照污染 Canvas。
const MASCOT_SOURCES = Object.freeze({
  sulong: "/assets/img/decor/sulong-mascot-v3.webp",
  pangbao: "/assets/img/decor/pangbao-mascot-v4.webp",
});

const CARD = Object.freeze({ x: 28, y: 24, width: 694, height: 1286 });

type CanvasContext = CanvasRenderingContext2D;

interface Palette {
  pageTop: string;
  pageBottom: string;
  card: string;
  cardAlt: string;
  ink: string;
  secondary: string;
  muted: string;
  gold: string;
  goldSoft: string;
  accent: string;
  purple: string;
  border: string;
  borderStrong: string;
  dark: boolean;
}

const CREAM_JOURNAL: Palette = {
  pageTop: "#faf6f0",
  pageBottom: "#f2ece3",
  card: "#fffdf9",
  cardAlt: "#f7f1e8",
  ink: "#2a242b",
  secondary: "#5c525e",
  muted: "#6e6371",
  gold: "#8c6329",
  goldSoft: "#c79a56",
  accent: "#bf406c",
  purple: "#6e5fa8",
  border: "rgba(42, 36, 43, 0.14)",
  borderStrong: "rgba(42, 36, 43, 0.3)",
  dark: false,
};

const SAKURA_MANGA: Palette = {
  pageTop: "#fdf5f6",
  pageBottom: "#f7e9ec",
  card: "#fffbfb",
  cardAlt: "#fdf2f4",
  ink: "#2f1f26",
  secondary: "#644853",
  muted: "#775764",
  gold: "#965e32",
  goldSoft: "#d87a98",
  accent: "#be3866",
  purple: "#845c96",
  border: "rgba(190, 56, 102, 0.16)",
  borderStrong: "rgba(190, 56, 102, 0.32)",
  dark: false,
};

const VELVET_VINYL: Palette = {
  pageTop: "#1c1d29",
  pageBottom: "#101119",
  card: "#191a24",
  cardAlt: "#232433",
  ink: "#f4f0ea",
  secondary: "#c7c1d0",
  muted: "#9a93a8",
  gold: "#dec293",
  goldSoft: "#f3e2c0",
  accent: "#e87a9e",
  purple: "#a494ec",
  border: "rgba(244, 240, 234, 0.14)",
  borderStrong: "rgba(244, 240, 234, 0.3)",
  dark: true,
};

const CYANOTYPE: Palette = {
  pageTop: "#162030",
  pageBottom: "#0a0f18",
  card: "#131c2b",
  cardAlt: "#1c283a",
  ink: "#eef3fa",
  secondary: "#bac7dc",
  muted: "#8ea0bc",
  gold: "#d6c39a",
  goldSoft: "#efe3c8",
  accent: "#7eb6ec",
  purple: "#a596ec",
  border: "rgba(238, 243, 250, 0.14)",
  borderStrong: "rgba(238, 243, 250, 0.3)",
  dark: true,
};

export type TicketPosterStyle = "cream-journal" | "sakura-manga" | "velvet-vinyl" | "cyanotype";

export interface TicketPosterResult {
  dataUrl: string;
  blob: Blob;
  fileName: string;
  width: number;
  height: number;
}

export interface GenerateTicketPosterOptions {
  style?: EraId;
}

export type TicketPosterSaveOutcome = "preview" | "download" | "failed";

function paletteFor(style: EraId | undefined, ticket: FanTicket): Palette {
  switch (style || ticket.style) {
    case "romanova":
      return SAKURA_MANGA;
    case "starlight":
      return VELVET_VINYL;
    case "sanctuary":
      return CYANOTYPE;
    case "editorial":
    default:
      return CREAM_JOURNAL;
  }
}

export function posterStyleFor(style: EraId | undefined): TicketPosterStyle {
  switch (style) {
    case "romanova":
      return "sakura-manga";
    case "starlight":
      return "velvet-vinyl";
    case "sanctuary":
      return "cyanotype";
    case "editorial":
    default:
      return "cream-journal";
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

async function waitForFonts(): Promise<void> {
  const fonts = typeof document !== "undefined"
    ? (document as Document & { fonts?: FontFaceSet }).fonts
    : undefined;
  if (!fonts?.ready) {
    return;
  }
  await Promise.race([fonts.ready, wait(800)]);
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    try {
      image.src = src;
    } catch {
      resolve(null);
    }
  });
}

function roundedRectPath(
  context: CanvasContext,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.quadraticCurveTo(x + width, y, x + width, y + r);
  context.lineTo(x + width, y + height - r);
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  context.lineTo(x + r, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - r);
  context.lineTo(x, y + r);
  context.quadraticCurveTo(x, y, x + r, y);
  context.closePath();
}

function fitText(
  context: CanvasContext,
  text: string,
  maxWidth: number,
): string {
  const value = String(text || "");
  if (!value || context.measureText(value).width <= maxWidth) {
    return value;
  }
  let trimmed = value;
  while (trimmed.length > 1 && context.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

function wrapText(
  context: CanvasContext,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const characters = Array.from(String(text || ""));
  const lines: string[] = [];
  let current = "";
  for (const character of characters) {
    const candidate = current + character;
    if (current && context.measureText(candidate).width > maxWidth) {
      lines.push(current);
      current = character;
      if (lines.length === maxLines) {
        break;
      }
    } else {
      current = candidate;
    }
  }
  if (lines.length < maxLines && current) {
    lines.push(current);
  }
  if (lines.length === maxLines) {
    const consumed = lines.join("").length;
    if (consumed < characters.length) {
      lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, -1)}…`;
    }
  }
  return lines;
}

function drawSpacedText(
  context: CanvasContext,
  text: string,
  x: number,
  y: number,
  spacing: number,
  align: "left" | "center" | "right" = "left",
): void {
  const characters = Array.from(text);
  const widths = characters.map((character) => context.measureText(character).width);
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * Math.max(0, characters.length - 1);
  let cursor = align === "center" ? x - total / 2 : align === "right" ? x - total : x;
  const previousAlign = context.textAlign;
  context.textAlign = "left";
  characters.forEach((character, index) => {
    context.fillText(character, cursor, y);
    cursor += widths[index] + spacing;
  });
  context.textAlign = previousAlign;
}

function drawRule(context: CanvasContext, y: number, color: string, width = 500): void {
  const center = TICKET_POSTER_WIDTH / 2;
  context.save();
  context.strokeStyle = color;
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(center - width / 2, y);
  context.lineTo(center - 16, y);
  context.moveTo(center + 16, y);
  context.lineTo(center + width / 2, y);
  context.stroke();
  context.translate(center, y);
  context.rotate(Math.PI / 4);
  context.strokeRect(-5, -5, 10, 10);
  context.restore();
}

function drawStars(context: CanvasContext, palette: Palette): void {
  let seed = 9170327;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  context.save();
  for (let index = 0; index < 84; index += 1) {
    const x = CARD.x + 32 + random() * (CARD.width - 64);
    const y = CARD.y + 40 + random() * 760;
    const radius = 0.5 + random() * 1.8;
    context.globalAlpha = 0.08 + random() * 0.34;
    context.fillStyle = index % 5 === 0 ? palette.accent : palette.gold;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

function drawFoilTitle(context: CanvasContext, palette: Palette, text: string, y: number): void {
  const gradient = context.createLinearGradient(150, y - 60, 600, y + 20);
  gradient.addColorStop(0, palette.gold);
  gradient.addColorStop(0.46, palette.goldSoft);
  gradient.addColorStop(1, palette.gold);
  context.fillStyle = palette.dark ? gradient : palette.accent;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = '600 62px "ZCOOL KuaiLe", "Zen Maru Gothic", "SF Pro Rounded", "PingFang SC", sans-serif';
  context.fillText(text, TICKET_POSTER_WIDTH / 2, y);
}

function drawMedallion(
  context: CanvasContext,
  image: HTMLImageElement | null,
  centerX: number,
  centerY: number,
  size: number,
  palette: Palette,
  initial: string,
): void {
  const radius = size / 2;
  context.save();
  context.beginPath();
  context.arc(centerX, centerY, radius, 0, Math.PI * 2);
  context.clip();
  const background = context.createRadialGradient(
    centerX,
    centerY - radius * 0.3,
    8,
    centerX,
    centerY,
    radius,
  );
  background.addColorStop(0, palette.dark ? palette.cardAlt : "#f6f2ec");
  background.addColorStop(1, palette.dark ? "#0c0814" : "#e8e1d5");
  context.fillStyle = background;
  context.fillRect(centerX - radius, centerY - radius, size, size);
  if (image && image.naturalWidth > 0 && image.naturalHeight > 0) {
    const inset = size * 0.1;
    const available = size - inset * 2;
    const scale = Math.min(available / image.naturalWidth, available / image.naturalHeight);
    const drawWidth = image.naturalWidth * scale;
    const drawHeight = image.naturalHeight * scale;
    context.drawImage(
      image,
      centerX - drawWidth / 2,
      centerY - drawHeight / 2,
      drawWidth,
      drawHeight,
    );
  } else {
    context.fillStyle = palette.gold;
    context.font = '600 64px "ZCOOL KuaiLe", "Zen Maru Gothic", "SF Pro Rounded", "PingFang SC", sans-serif';
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(initial, centerX, centerY);
  }
  context.restore();

  context.beginPath();
  context.arc(centerX, centerY, radius, 0, Math.PI * 2);
  context.lineWidth = 2;
  context.strokeStyle = palette.borderStrong;
  context.stroke();
  context.beginPath();
  context.arc(centerX, centerY, radius + 7, 0, Math.PI * 2);
  context.lineWidth = 1;
  context.strokeStyle = palette.border;
  context.stroke();
}

function drawStamp(
  context: CanvasContext,
  x: number,
  y: number,
  label: string,
  color: string,
  rotation: number,
): void {
  context.save();
  context.translate(x, y);
  context.rotate(rotation);
  context.beginPath();
  context.arc(0, 0, 34, 0, Math.PI * 2);
  context.lineWidth = 2;
  context.strokeStyle = color;
  context.stroke();
  context.beginPath();
  context.arc(0, 0, 28, 0, Math.PI * 2);
  context.lineWidth = 1;
  context.strokeStyle = color;
  context.stroke();
  context.fillStyle = color;
  context.font = '600 14px "PingFang SC", "Noto Sans SC", sans-serif';
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(label, 0, 1);
  context.restore();
}

function drawNotchLine(context: CanvasContext, y: number, palette: Palette): void {
  context.save();
  context.globalCompositeOperation = "destination-out";
  for (const centerX of [CARD.x, CARD.x + CARD.width]) {
    context.beginPath();
    context.arc(centerX, y, 22, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();

  context.save();
  context.setLineDash([10, 10]);
  context.lineWidth = 1.5;
  context.strokeStyle = palette.border;
  context.beginPath();
  context.moveTo(CARD.x + 38, y);
  context.lineTo(CARD.x + CARD.width - 38, y);
  context.stroke();
  context.restore();
}

function drawBarcode(context: CanvasContext, serial: string, palette: Palette): void {
  let seed = 11;
  for (const character of serial) {
    seed = (seed * 33 + character.charCodeAt(0)) % 100003;
  }
  const bars: Array<{ offset: number; width: number }> = [];
  let offset = 0;
  for (let index = 0; index < 52; index += 1) {
    seed = (seed * 37 + 17) % 100003;
    const barWidth = 2 + (seed % 5);
    const gap = 2 + (seed % 4);
    if (index % 2 === 0) {
      bars.push({ offset, width: barWidth });
    }
    offset += barWidth + gap;
    if (offset > 420) {
      break;
    }
  }
  const total = bars.length > 0 ? bars[bars.length - 1].offset + bars[bars.length - 1].width : 0;
  const startX = (TICKET_POSTER_WIDTH - total) / 2;
  const y = 1120;
  context.save();
  context.globalAlpha = palette.dark ? 0.86 : 0.74;
  context.fillStyle = palette.dark ? palette.ink : palette.ink;
  bars.forEach((bar) => {
    context.fillRect(startX + bar.offset, y, bar.width, 58);
  });
  context.restore();
}

function drawMoodPill(
  context: CanvasContext,
  ticket: FanTicket,
  palette: Palette,
  centerY: number,
): void {
  const meta = FAN_MOOD_META[ticket.mood];
  const label = `${meta.label} ×${ticket.moodCount}`;
  context.save();
  context.font = '600 22px "PingFang SC", "Noto Sans SC", sans-serif';
  const width = context.measureText(label).width + 54;
  const x = (TICKET_POSTER_WIDTH - width) / 2;
  const y = centerY - 24;
  roundedRectPath(context, x, y, width, 48, 24);
  context.globalAlpha = palette.dark ? 0.16 : 0.1;
  context.fillStyle = meta.color;
  context.fill();
  context.globalAlpha = 1;
  context.lineWidth = 1.4;
  context.strokeStyle = meta.color;
  context.stroke();
  context.fillStyle = palette.dark ? palette.ink : palette.secondary;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(label, TICKET_POSTER_WIDTH / 2, centerY + 1);
  context.restore();
}

function drawTicket(
  context: CanvasContext,
  ticket: FanTicket,
  palette: Palette,
  mascots: { sulong: HTMLImageElement | null; pangbao: HTMLImageElement | null },
): void {
  const page = context.createLinearGradient(0, 0, 0, TICKET_POSTER_HEIGHT);
  page.addColorStop(0, palette.pageTop);
  page.addColorStop(1, palette.pageBottom);
  context.fillStyle = page;
  context.fillRect(0, 0, TICKET_POSTER_WIDTH, TICKET_POSTER_HEIGHT);

  context.save();
  roundedRectPath(context, CARD.x, CARD.y, CARD.width, CARD.height, 30);
  context.fillStyle = palette.card;
  context.fill();
  context.clip();

  const glow = context.createRadialGradient(375, 520, 30, 375, 520, 350);
  glow.addColorStop(0, palette.dark ? "rgba(240, 90, 151, 0.17)" : "rgba(182, 37, 95, 0.08)");
  glow.addColorStop(0.55, palette.dark ? "rgba(166, 130, 245, 0.08)" : "rgba(109, 68, 184, 0.04)");
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  context.fillStyle = glow;
  context.fillRect(CARD.x, CARD.y, CARD.width, 900);

  if (palette.dark) {
    drawStars(context, palette);
  } else {
    context.save();
    context.globalAlpha = 0.35;
    context.strokeStyle = palette.border;
    context.lineWidth = 1;
    for (let y = CARD.y + 64; y < CARD.y + 1260; y += 36) {
      context.beginPath();
      context.moveTo(CARD.x + 16, y);
      context.lineTo(CARD.x + CARD.width - 16, y);
      context.stroke();
    }
    context.restore();
  }

  // 双线相框与四角细小金标。
  roundedRectPath(context, CARD.x + 12, CARD.y + 12, CARD.width - 24, CARD.height - 24, 24);
  context.lineWidth = 1;
  context.strokeStyle = palette.borderStrong;
  context.stroke();
  roundedRectPath(context, CARD.x + 20, CARD.y + 20, CARD.width - 40, CARD.height - 40, 20);
  context.strokeStyle = palette.border;
  context.stroke();

  // 顶部眉标。
  context.fillStyle = palette.gold;
  context.font = '600 15px "SF Mono", Menlo, "PingFang SC", monospace';
  context.textBaseline = "middle";
  drawSpacedText(context, "STARLIGHT SANCTUARY · PRIVATE SCREENING", 375, 70, 3.4, "center");

  drawFoilTitle(context, palette, "發發的放映室", 150);
  context.fillStyle = palette.secondary;
  context.font = '500 17px "SF Mono", Menlo, "PingFang SC", monospace';
  drawSpacedText(context, "MEMORY TICKET · ADMIT ONE", 375, 194, 2.6, "center");

  drawRule(context, 224, palette.borderStrong, 440);

  context.fillStyle = palette.gold;
  context.font = '600 13px "SF Mono", Menlo, monospace';
  context.textAlign = "right";
  context.fillText(ticket.serial, CARD.x + CARD.width - 66, 258);
  context.fillStyle = palette.muted;
  context.font = '500 13px "PingFang SC", "Noto Sans SC", sans-serif';
  context.textAlign = "left";
  context.fillText("NO.0917 × 0327", CARD.x + 66, 258);

  // 剧名与集数。
  context.textAlign = "center";
  context.fillStyle = palette.gold;
  context.font = '600 14px "PingFang SC", "Noto Sans SC", sans-serif';
  drawSpacedText(context, "NOW SHOWING · 观影纪念", 375, 300, 2.2, "center");

  context.fillStyle = palette.ink;
  context.font = '600 54px "ZCOOL KuaiLe", "Zen Maru Gothic", "SF Pro Rounded", "PingFang SC", sans-serif';
  context.textBaseline = "middle";
  context.fillText(fitText(context, ticket.dramaName, 580), 375, 354);

  context.fillStyle = palette.secondary;
  context.font = '500 24px "PingFang SC", "Noto Sans SC", sans-serif';
  context.fillText(fitText(context, ticket.episodeTitle, 560), 375, 402);

  const date = new Date(ticket.issuedAt);
  const pad = (value: number) => String(value).padStart(2, "0");
  const dateText = `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
  const progress = ticket.durationSeconds > 0
    ? Math.round(Math.min(1, ticket.progressSeconds / ticket.durationSeconds) * 100)
    : 0;
  context.fillStyle = palette.muted;
  context.font = '500 17px "PingFang SC", "Noto Sans SC", sans-serif';
  context.fillText(
    `${dateText} · ${progress > 0 ? `观影进度 ${progress}%` : "ADMIT ONE · 双宝在场"}`,
    375,
    448,
  );

  // 双宝陈列舱。
  drawMedallion(context, mascots.sulong, 206, 584, 188, palette, "素");
  drawMedallion(context, mascots.pangbao, 544, 584, 188, palette, "胖");
  drawStamp(context, 115, 690, "素龙印", palette.dark ? "#f05a97" : "#b6255f", -0.12);
  drawStamp(context, 635, 690, "胖宝印", palette.dark ? "#a682f5" : "#6d44b8", 0.1);

  context.fillStyle = palette.gold;
  context.font = '600 15px "SF Mono", Menlo, monospace';
  context.textAlign = "center";
  context.fillText("0917", 375, 552);
  context.fillText("×", 375, 576);
  context.fillText("0327", 375, 600);

  context.fillStyle = palette.secondary;
  context.font = '500 18px "PingFang SC", "Noto Sans SC", sans-serif';
  context.fillText("素龙 · 胖宝 · 双宝今晚都在", 375, 708);
  context.fillStyle = palette.muted;
  context.font = '500 14px "SF Mono", Menlo, monospace';
  drawSpacedText(context, "SIDE BY SIDE · ALWAYS", 375, 738, 2.4, "center");

  drawNotchLine(context, 806, palette);

  // 手账短评。
  context.textAlign = "left";
  context.fillStyle = palette.gold;
  context.font = '600 13px "SF Mono", Menlo, "PingFang SC", monospace';
  drawSpacedText(context, "MEMORY NOTE · 纪念短评", CARD.x + 68, 852, 1.8, "left");

  const note = ticket.note || "这一集的光，先替你收在票根里。";
  context.fillStyle = palette.ink;
  context.font = '500 26px "ZCOOL KuaiLe", "Zen Maru Gothic", "SF Pro Rounded", "PingFang SC", sans-serif';
  const lines = wrapText(context, note, 574, 2);
  lines.forEach((line, index) => {
    context.fillText(line, CARD.x + 68, 892 + index * 38);
  });

  const dividerY = lines.length > 1 ? 982 : 946;
  context.save();
  context.strokeStyle = palette.border;
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(CARD.x + 68, dividerY);
  context.lineTo(CARD.x + CARD.width - 68, dividerY);
  context.stroke();
  context.restore();

  drawMoodPill(context, ticket, palette, dividerY + 55);

  drawBarcode(context, ticket.serial, palette);
  context.textAlign = "center";
  context.fillStyle = palette.muted;
  context.font = '500 16px "SF Mono", Menlo, monospace';
  drawSpacedText(context, ticket.serial, 375, 1210, 2.2, "center");

  context.fillStyle = palette.muted;
  context.font = '400 13px "PingFang SC", "Noto Sans SC", sans-serif';
  context.fillText(
    fitText(context, "素龙 & 胖宝为受公开舞台形象启发的 AI 应援搭子，非本人或团队", 560),
    375,
    1262,
  );
  context.fillStyle = palette.gold;
  context.font = '500 11px "SF Mono", Menlo, monospace';
  drawSpacedText(context, "STARLIGHT SANCTUARY · 0917 × 0327", 375, 1290, 2.2, "center");

  context.restore();

  // 裁切轮廓。
  roundedRectPath(context, CARD.x, CARD.y, CARD.width, CARD.height, 30);
  context.lineWidth = 1.4;
  context.strokeStyle = palette.borderStrong;
  context.stroke();
}

async function canvasToBlob(canvas: HTMLCanvasElement, dataUrl: string): Promise<Blob> {
  const toBlob = canvas.toBlob?.bind(canvas);
  if (toBlob) {
    return new Promise<Blob>((resolve, reject) => {
      toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("票根图片生成失败"));
        }
      }, "image/png");
    });
  }
  const base64 = dataUrl.split(",")[1] || "";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: "image/png" });
}

export async function generateTicketPoster(
  ticket: FanTicket,
  options: GenerateTicketPosterOptions = {},
): Promise<TicketPosterResult> {
  if (typeof document === "undefined" || !document.createElement) {
    throw new Error("当前设备暂时画不出票根海报");
  }
  await waitForFonts();
  const canvas = document.createElement("canvas");
  canvas.width = TICKET_POSTER_WIDTH;
  canvas.height = TICKET_POSTER_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("当前设备暂时画不出票根海报");
  }
  try {
    const [sulong, pangbao] = await Promise.all([
      loadImage(MASCOT_SOURCES.sulong),
      loadImage(MASCOT_SOURCES.pangbao),
    ]);
    drawTicket(context, ticket, paletteFor(options.style, ticket), { sulong, pangbao });
    const dataUrl = canvas.toDataURL("image/png");
    const blob = await canvasToBlob(canvas, dataUrl);
    return {
      dataUrl,
      blob,
      fileName: `ticket-0917-0327-${ticket.serial.slice(-3)}.png`,
      width: TICKET_POSTER_WIDTH,
      height: TICKET_POSTER_HEIGHT,
    };
  } finally {
    // iOS 显存敏感：导出后立即释放离屏画布。
    canvas.width = 0;
    canvas.height = 0;
  }
}

function isIosTouchDevice(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  const ua = navigator.userAgent || "";
  if (/iPad|iPhone|iPod/.test(ua)) {
    return true;
  }
  return /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
}

export async function saveTicketPoster(result: TicketPosterResult): Promise<TicketPosterSaveOutcome> {
  if (isIosTouchDevice()) {
    openTicketPreview(result.dataUrl, result.fileName);
    return "preview";
  }
  return downloadBlob(result.blob, result.fileName) ? "download" : "failed";
}
