import {
  FAN_MOOD_META,
  FAN_MOOD_ORDER,
  type FanMood,
  type FanTicket,
} from "../stores/fanJournal";

export const TICKET_CANVAS_WIDTH = 750;
export const TICKET_CANVAS_HEIGHT = 1280;

// 只用同源立绘，避免跨域剧照触发 Tainted Canvas SecurityError。
const MASCOT_SOURCES = Object.freeze({
  sulong: "/assets/img/decor/sulong-mascot-v3.webp",
  pangbao: "/assets/img/decor/pangbao-mascot-v4.webp",
});

export interface TicketImageResult {
  dataUrl: string;
  blob: Blob;
  fileName: string;
}

type CanvasContext = CanvasRenderingContext2D;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitForFonts(): Promise<void> {
  const fonts = typeof document !== "undefined"
    ? (document as Document & { fonts?: FontFaceSet }).fonts
    : undefined;
  const ready = fonts?.ready ?? Promise.resolve();
  await Promise.race([ready, wait(800)]);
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

export function fitCanvasText(
  context: Pick<CanvasContext, "measureText">,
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

function drawZigzagCard(context: CanvasContext, x: number, y: number, width: number, height: number): void {
  const tooth = 16;
  context.beginPath();
  context.moveTo(x, y);
  for (let cursor = x; cursor < x + width; cursor += tooth) {
    context.lineTo(Math.min(cursor + tooth / 2, x + width), y - 7);
    context.lineTo(Math.min(cursor + tooth, x + width), y);
  }
  for (let cursor = y; cursor < y + height; cursor += tooth) {
    context.lineTo(x + width + 7, Math.min(cursor + tooth / 2, y + height));
    context.lineTo(x + width, Math.min(cursor + tooth, y + height));
  }
  for (let cursor = x + width; cursor > x; cursor -= tooth) {
    context.lineTo(Math.max(cursor - tooth / 2, x), y + height + 7);
    context.lineTo(Math.max(cursor - tooth, x), y + height);
  }
  for (let cursor = y + height; cursor > y; cursor -= tooth) {
    context.lineTo(x - 7, Math.max(cursor - tooth / 2, y));
    context.lineTo(x, Math.max(cursor - tooth, y));
  }
  context.closePath();
  context.fillStyle = "#fffaf3";
  context.fill();
  context.lineWidth = 4;
  context.strokeStyle = "#291f29";
  context.stroke();
}

function drawNotches(context: CanvasContext, y: number): void {
  const radius = 24;
  context.save();
  context.globalCompositeOperation = "destination-out";
  for (const centerX of [24, TICKET_CANVAS_WIDTH - 24]) {
    context.beginPath();
    context.arc(centerX, y, radius, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();

  context.save();
  context.setLineDash([10, 10]);
  context.lineWidth = 3;
  context.strokeStyle = "rgba(41, 31, 41, 0.45)";
  context.beginPath();
  context.moveTo(52, y);
  context.lineTo(TICKET_CANVAS_WIDTH - 52, y);
  context.stroke();
  context.restore();
}

function drawStamps(context: CanvasContext, ticket: FanTicket): void {
  // 印章独立成行：位于双宝名称下方、撕线缺口上方，横向居中排布。
  const stampRadius = 36;
  const stampGap = 26;
  const stamps: Array<{ label: string; color: string }> = [
    { label: "素龙印", color: "#d92f79" },
    { label: "胖宝印", color: "#70459f" },
  ];
  if (ticket.companion === "dual") {
    stamps.push({ label: "双担金印", color: "#b8860b" });
  }
  const rowWidth = stamps.length * stampRadius * 2 + (stamps.length - 1) * stampGap;
  const startX = (TICKET_CANVAS_WIDTH - rowWidth) / 2 + stampRadius;
  const stampY = 756;
  stamps.forEach((stamp, index) => {
    context.save();
    context.translate(startX + index * (stampRadius * 2 + stampGap), stampY);
    context.rotate(index === 1 ? 0.1 : -0.07);
    context.beginPath();
    context.arc(0, 0, stampRadius, 0, Math.PI * 2);
    context.lineWidth = 3;
    context.strokeStyle = stamp.color;
    context.stroke();
    context.fillStyle = stamp.color;
    context.font = '700 17px "ZCOOL KuaiLe", "PingFang SC", sans-serif';
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(stamp.label, 0, 0);
    context.restore();
  });
}

function drawBarcode(context: CanvasContext, serialNo: string): void {
  let seed = 7;
  for (const char of serialNo) {
    seed = (seed * 33 + char.charCodeAt(0)) % 100003;
  }
  const bars: Array<{ offset: number; width: number }> = [];
  let offset = 0;
  for (let index = 0; index < 42; index += 1) {
    seed = (seed * 37 + 11) % 100003;
    const barWidth = 2 + (seed % 5);
    const gap = 2 + (seed % 3);
    if (index % 2 === 0) {
      bars.push({ offset, width: barWidth });
    }
    offset += barWidth + gap;
    if (offset > 560) {
      break;
    }
  }
  const totalWidth = bars.length > 0 ? bars[bars.length - 1].offset + bars[bars.length - 1].width : 0;
  const startX = (TICKET_CANVAS_WIDTH - totalWidth) / 2;
  context.fillStyle = "#291f29";
  bars.forEach((bar) => {
    context.fillRect(startX + bar.offset, 1118, bar.width, 64);
  });
}

function drawMascot(
  context: CanvasContext,
  image: HTMLImageElement | null,
  x: number,
  y: number,
  size: number,
  background: string,
): void {
  context.save();
  context.beginPath();
  context.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  context.clip();
  context.fillStyle = background;
  context.fillRect(x, y, size, size);
  if (image) {
    try {
      context.drawImage(image, x, y, size, size);
    } catch {
      // 单张立绘失败时保留底色，不影响整体票根。
    }
  }
  context.restore();
  context.beginPath();
  context.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  context.lineWidth = 3;
  context.strokeStyle = "#291f29";
  context.stroke();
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

function drawMoodRow(context: CanvasContext, ticket: FanTicket): void {
  // 心情行会切换 textAlign，成对保存/恢复，避免影响后续左对齐的纪念短评。
  context.save();
  const entries = FAN_MOOD_ORDER
    .map((mood) => {
      const count = ticket.moods[mood] || 0;
      const meta = FAN_MOOD_META[mood as FanMood];
      return { mood: mood as FanMood, count, meta, label: `${meta.emoji} ${meta.shortLabel} ×${count}` };
    })
    .filter((entry) => entry.count > 0);

  if (entries.length === 0) {
    context.font = '500 26px "PingFang SC", "ZCOOL KuaiLe", sans-serif';
    context.fillStyle = "#9a838e";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText("还没有心情贴纸，看到心动处就打个 Call 吧", TICKET_CANVAS_WIDTH / 2, 980);
    context.restore();
    return;
  }

  context.font = '600 26px "ZCOOL KuaiLe", "PingFang SC", sans-serif';
  const pillHeight = 44;
  const pillGap = 12;
  const pillWidths = entries.map((entry) => Math.ceil(context.measureText(entry.label).width) + 34);
  const totalWidth = pillWidths.reduce((sum, width) => sum + width, 0) + pillGap * (entries.length - 1);
  let cursor = Math.max(56, (TICKET_CANVAS_WIDTH - totalWidth) / 2);
  const pillY = 958;

  entries.forEach((entry, index) => {
    const width = pillWidths[index];
    context.save();
    roundedRectPath(context, cursor, pillY, width, pillHeight, pillHeight / 2);
    context.globalAlpha = 0.16;
    context.fillStyle = entry.meta.color;
    context.fill();
    context.restore();
    roundedRectPath(context, cursor, pillY, width, pillHeight, pillHeight / 2);
    context.lineWidth = 2;
    context.strokeStyle = entry.meta.color;
    context.stroke();
    context.fillStyle = "#291f29";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(entry.label, cursor + width / 2, pillY + pillHeight / 2);
    cursor += width + pillGap;
  });
  context.restore();
}

export function drawTicketCard(
  context: CanvasContext,
  ticket: FanTicket,
  mascots: { sulong: HTMLImageElement | null; pangbao: HTMLImageElement | null },
): void {
  context.clearRect(0, 0, TICKET_CANVAS_WIDTH, TICKET_CANVAS_HEIGHT);
  context.fillStyle = "#f6ecf2";
  context.fillRect(0, 0, TICKET_CANVAS_WIDTH, TICKET_CANVAS_HEIGHT);
  drawZigzagCard(context, 24, 24, TICKET_CANVAS_WIDTH - 48, TICKET_CANVAS_HEIGHT - 48);

  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = "#d92f79";
  context.font = '700 52px "Caveat", "ZCOOL KuaiLe", "PingFang SC", cursive';
  context.fillText("發發的放映室", TICKET_CANVAS_WIDTH / 2, 116);
  context.fillStyle = "#291f29";
  context.font = '700 28px "PingFang SC", "ZCOOL KuaiLe", sans-serif';
  context.fillText("ADMIT ONE · 观影手账纪念票根", TICKET_CANVAS_WIDTH / 2, 164);

  context.textAlign = "left";
  context.fillStyle = "#70459f";
  context.font = '600 22px "PingFang SC", "ZCOOL KuaiLe", sans-serif';
  context.fillText(ticket.serialNo, 68, 210);

  context.fillStyle = "#291f29";
  context.font = '700 42px "ZCOOL KuaiLe", "PingFang SC", sans-serif';
  context.fillText(fitCanvasText(context, ticket.dramaName, 610), 68, 292);
  context.fillStyle = "#6d5964";
  context.font = '600 30px "ZCOOL KuaiLe", "PingFang SC", sans-serif';
  context.fillText(fitCanvasText(context, ticket.episodeTitle, 610), 68, 340);

  const watched = new Date(ticket.watchedAt);
  const pad = (value: number) => String(value).padStart(2, "0");
  const dateText = `${watched.getFullYear()}.${pad(watched.getMonth() + 1)}.${pad(watched.getDate())}`;
  context.fillStyle = "#3b2b34";
  context.font = '600 26px "PingFang SC", "ZCOOL KuaiLe", sans-serif';
  context.fillText(`观影日期 ${dateText}`, 68, 402);
  context.fillText(`档期 ${ticket.slotLabel}`, 68, 442);

  drawMascot(context, mascots.sulong, 96, 500, 168, "#ffd8e9");
  drawMascot(context, mascots.pangbao, 486, 500, 168, "#efe3ff");
  context.textAlign = "center";
  context.fillStyle = "#6d5964";
  context.font = '600 24px "ZCOOL KuaiLe", "PingFang SC", sans-serif';
  context.fillText("素龙", 180, 690);
  context.fillText("胖宝", 570, 690);
  drawStamps(context, ticket);

  drawNotches(context, 830);

  context.textAlign = "left";
  context.fillStyle = "#291f29";
  context.font = '700 28px "PingFang SC", "ZCOOL KuaiLe", sans-serif';
  context.fillText("本集心情贴纸", 68, 930);
  drawMoodRow(context, ticket);

  context.textAlign = "left";
  context.fillStyle = "#291f29";
  context.font = '700 28px "PingFang SC", "ZCOOL KuaiLe", sans-serif';
  context.fillText("纪念短评", 68, 1040);
  context.fillStyle = "#6d5964";
  context.font = '500 26px "PingFang SC", "ZCOOL KuaiLe", sans-serif';
  context.fillText(
    ticket.note ? fitCanvasText(context, ticket.note, 610) : "这一集的光，先替你收在票根里。",
    68,
    1084,
  );

  drawBarcode(context, ticket.serialNo);
  context.textAlign = "center";
  context.fillStyle = "#9a838e";
  context.font = '500 20px "PingFang SC", sans-serif';
  context.fillText("素龙 & 胖宝为受公开舞台形象启发的 AI 应援搭子，非本人或团队", TICKET_CANVAS_WIDTH / 2, 1214);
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

export async function generateTicketImage(ticket: FanTicket): Promise<TicketImageResult> {
  if (typeof document === "undefined" || !document.createElement) {
    throw new Error("当前设备暂时画不出票根");
  }
  await waitForFonts();
  const canvas = document.createElement("canvas");
  canvas.width = TICKET_CANVAS_WIDTH;
  canvas.height = TICKET_CANVAS_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("当前设备暂时画不出票根");
  }
  try {
    const [sulong, pangbao] = await Promise.all([
      loadImage(MASCOT_SOURCES.sulong),
      loadImage(MASCOT_SOURCES.pangbao),
    ]);
    drawTicketCard(context, ticket, { sulong, pangbao });
    const dataUrl = canvas.toDataURL("image/png");
    const blob = await canvasToBlob(canvas, dataUrl);
    return {
      dataUrl,
      blob,
      fileName: `ticket-0917-0327-${ticket.serialNo.slice(-3)}.png`,
    };
  } finally {
    // iOS 显存敏感：导出后立即释放离屏画布。
    canvas.width = 0;
    canvas.height = 0;
  }
}
