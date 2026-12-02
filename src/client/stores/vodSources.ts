import { computed, signal } from "@preact/signals";
import { apiRequest, authSessionSerial, registerSessionReset, token } from "./session";
import { closeSheet, openSheet } from "./sheets";
import { confirmAction, showToast } from "./ui";
import type { StatusTone, VodSource } from "../types";

export const vodSources = signal<VodSource[]>([]);
export const vodLoading = signal<boolean>(false);
export const vodSaving = signal<boolean>(false);
export const vodRemovingId = signal<string>("");
export const vodListMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const vodFormMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const vodFormOpen = signal<boolean>(false);
export const vodEditingSource = signal<VodSource | null>(null);
export const sortedVodSources = computed(() => (
  [...vodSources.value].sort((left, right) => (
    Number(left.priority) - Number(right.priority)
    || String(left.sourceId).localeCompare(String(right.sourceId))
  ))
));

let loadSerial = 0;

function isCurrentSession(sessionToken: string, sessionSerial: number): boolean {
  return token.value === sessionToken && authSessionSerial.value === sessionSerial;
}

function normalizeSource(raw: unknown): VodSource | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const source = raw as Record<string, unknown>;
  const sourceId = String(source.sourceId || "").trim();
  const name = String(source.name || "").trim();
  const apiBaseUrl = String(source.apiBaseUrl || "").trim();
  if (!sourceId || !name || !apiBaseUrl) {
    return null;
  }
  return {
    sourceId,
    name,
    apiBaseUrl,
    enabled: Boolean(source.enabled),
    priority: Number.isSafeInteger(Number(source.priority)) ? Number(source.priority) : 100,
    publicSearchEnabled: Boolean(source.publicSearchEnabled),
    publicSearchOrigin: String(source.publicSearchOrigin || "").trim(),
  };
}

export function resetVodForm(): void {
  vodFormOpen.value = false;
  vodEditingSource.value = null;
  vodFormMessage.value = { text: "", tone: "" };
}

export function openVodSourceSheet(): void {
  resetVodForm();
  openSheet("vod-sources");
  void loadVodSources();
}

export function closeVodSourceSheet(): void {
  resetVodForm();
  closeSheet("vod-sources");
}

export function openVodSourceEditor(source: VodSource | null = null): void {
  vodEditingSource.value = source;
  vodFormMessage.value = { text: "", tone: "" };
  vodFormOpen.value = true;
}

export function setVodFormMessage(text: string, tone: StatusTone = "warn"): void {
  vodFormMessage.value = { text, tone };
}

export function cancelVodSourceEditor(): void {
  resetVodForm();
}

export async function loadVodSources(): Promise<void> {
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  if (!sessionToken) {
    return;
  }
  const serial = ++loadSerial;
  vodLoading.value = true;
  vodListMessage.value = { text: "正在读取片源…", tone: "" };
  try {
    const data = await apiRequest<{ items?: unknown[] }>("/api/vod-sources");
    if (serial !== loadSerial || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    const items = (data.items || [])
      .map(normalizeSource)
      .filter((item): item is VodSource => Boolean(item));
    vodSources.value = items;
    vodListMessage.value = {
      text: items.length > 0 ? `共 ${items.length} 个片源` : "还没有配置采集片源",
      tone: items.length > 0 ? "ok" : "",
    };
  } catch (error) {
    if (serial !== loadSerial || !isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    vodSources.value = [];
    vodListMessage.value = {
      text: error instanceof Error ? error.message : "片源读取失败",
      tone: "warn",
    };
  } finally {
    if (serial === loadSerial) {
      vodLoading.value = false;
    }
  }
}

export async function saveVodSource(payload: VodSource): Promise<boolean> {
  if (vodSaving.value) {
    return false;
  }
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  if (!sessionToken) {
    return false;
  }
  vodSaving.value = true;
  vodFormMessage.value = { text: "正在保存…", tone: "" };
  try {
    const data = await apiRequest<{ item?: unknown }>("/api/vod-sources", {
      method: "PUT",
      body: payload,
    });
    if (!isCurrentSession(sessionToken, sessionSerial)) {
      return false;
    }
    const saved = normalizeSource(data.item);
    if (!saved) {
      throw new Error("保存片源返回异常");
    }
    const existingIndex = vodSources.value.findIndex((item) => item.sourceId === saved.sourceId);
    if (existingIndex >= 0) {
      const next = [...vodSources.value];
      next[existingIndex] = saved;
      vodSources.value = next;
    } else {
      vodSources.value = [...vodSources.value, saved];
    }
    resetVodForm();
    vodListMessage.value = { text: `${saved.name} 已保存`, tone: "ok" };
    showToast(`${saved.name} 已保存`, "ok");
    return true;
  } catch (error) {
    if (!isCurrentSession(sessionToken, sessionSerial)) {
      return false;
    }
    vodFormMessage.value = {
      text: error instanceof Error ? error.message : "片源保存失败",
      tone: "warn",
    };
    return false;
  } finally {
    if (isCurrentSession(sessionToken, sessionSerial)) {
      vodSaving.value = false;
    }
  }
}

export async function removeVodSource(source: VodSource): Promise<void> {
  if (vodRemovingId.value) {
    return;
  }
  const sessionToken = token.value;
  const sessionSerial = authSessionSerial.value;
  const confirmed = await confirmAction({
    title: "删除片源",
    message: `确认删除片源「${source.name}」吗？之后将不再从该站聚合搜索。`,
    confirmLabel: "删除片源",
    danger: true,
  });
  if (!confirmed || !isCurrentSession(sessionToken, sessionSerial)) {
    return;
  }
  vodRemovingId.value = source.sourceId;
  try {
    await apiRequest(`/api/vod-sources/${encodeURIComponent(source.sourceId)}`, {
      method: "DELETE",
    });
    if (!isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    vodSources.value = vodSources.value.filter((item) => item.sourceId !== source.sourceId);
    vodListMessage.value = { text: `${source.name} 已删除`, tone: "ok" };
    showToast(`${source.name} 已删除`, "ok");
  } catch (error) {
    if (!isCurrentSession(sessionToken, sessionSerial)) {
      return;
    }
    vodListMessage.value = {
      text: error instanceof Error ? error.message : "片源删除失败",
      tone: "warn",
    };
  } finally {
    if (isCurrentSession(sessionToken, sessionSerial)) {
      vodRemovingId.value = "";
    }
  }
}

export function resetVodSources(): void {
  loadSerial += 1;
  vodSources.value = [];
  vodLoading.value = false;
  vodSaving.value = false;
  vodRemovingId.value = "";
  vodListMessage.value = { text: "", tone: "" };
  resetVodForm();
}

registerSessionReset(resetVodSources);
