/** 时间与进度展示的共享纯函数，避免各视图重复实现导致格式漂移。 */

export function formatMediaTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(secs)}` : `${pad(minutes)}:${pad(secs)}`;
}

export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) {
    return "";
  }
  const delta = Math.max(0, now - value);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (delta < minute) {
    return "刚刚";
  }
  if (delta < hour) {
    return `${Math.floor(delta / minute)} 分钟前`;
  }
  if (delta < day) {
    return `${Math.floor(delta / hour)} 小时前`;
  }
  if (delta < 7 * day) {
    return `${Math.floor(delta / day)} 天前`;
  }
  const date = new Date(value);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

/** 紧凑型相对时间（如 <1min、15min、2h、3d），用于订阅源标题行等窄空间展示。 */
export function formatCompactRelativeTime(timestamp: number, now = Date.now()): string {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) {
    return "";
  }
  const delta = Math.max(0, now - value);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (delta < minute) {
    return "<1min";
  }
  if (delta < hour) {
    return `${Math.floor(delta / minute)}min`;
  }
  if (delta < day) {
    return `${Math.floor(delta / hour)}h`;
  }
  if (delta < 7 * day) {
    return `${Math.floor(delta / day)}d`;
  }
  const date = new Date(value);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function formatTicketDate(timestamp: number): string {
  const date = new Date(Number(timestamp) || Date.now());
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

export function localDateKey(input: Date | number): string {
  const date = input instanceof Date ? input : new Date(input);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function progressPercent(progressSeconds: number, durationSeconds: number): number {
  const duration = Number(durationSeconds) || 0;
  if (duration <= 0) {
    return 0;
  }
  const progress = Math.max(0, Number(progressSeconds) || 0);
  return Math.max(0, Math.min(100, Math.round((progress / duration) * 100)));
}

export interface UpcomingEvent {
  monthDay: string;
  days: number;
}

/** 将 MM-DD 解析为下一个到来的本地日期；用于 Hero 倒计时。 */
export function upcomingMonthDay(monthDay: string, now = new Date()): UpcomingEvent | null {
  const match = String(monthDay || "").match(/^(\d{1,2})-(\d{1,2})$/);
  if (!match) {
    return null;
  }
  const month = Number(match[1]);
  const day = Number(match[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(today.getFullYear(), month - 1, day);
  if (target.getTime() < today.getTime()) {
    target.setFullYear(today.getFullYear() + 1);
  }
  const days = Math.round((target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  return { monthDay: `${String(month).padStart(2, "0")}.${String(day).padStart(2, "0")}`, days };
}
