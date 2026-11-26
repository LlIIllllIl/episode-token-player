import { signal } from "@preact/signals";
import type { StatusTone, VodSource } from "../types";
import { apiRequest, authSessionSerial } from "./api";
import { confirmAction, showToast } from "./toast";

export const vodSheetOpen = signal<boolean>(false);
export const vodSources = signal<VodSource[]>([]);
export const vodLoading = signal<boolean>(false);
export const vodSaving = signal<boolean>(false);
export const vodRemovingId = signal<string>("");
export const vodListMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const vodFormMessage = signal<{ text: string; tone: StatusTone }>({ text: "", tone: "" });
export const vodFormOpen = signal<boolean>(false);
export const vodEditingSource = signal<VodSource | null>(null);

let loadSerial = 0;

function compareSources(left: VodSource, right: VodSource): number {
  return Number(left.priority) - Number(right.priority)
    || String(left.sourceId).localeCompare(String(right.sourceId));
}

export function sortedVodSources(): VodSource[] {
  return [...vodSources.value].sort(compareSources);
}

export function openVodSourceSheet(): void {
  vodSheetOpen.value = true;
  vodFormOpen.value = false;
  vodEditingSource.value = null;
  vodFormMessage.value = { text: "", tone: "" };
  void loadVodSources();
}

export function closeVodSourceSheet(): void {
  vodSheetOpen.value = false;
  vodFormOpen.value = false;
  vodEditingSource.value = null;
  vodFormMessage.value = { text: "", tone: "" };
}

export function openVodSourceEditor(source: VodSource | null = null): void {
  vodEditingSource.value = source;
  vodFormMessage.value = { text: "", tone: "" };
  vodFormOpen.value = true;
}

export function cancelVodSourceEditor(): void {
  vodFormOpen.value = false;
  vodEditingSource.value = null;
  vodFormMessage.value = { text: "", tone: "" };
}

export async function loadVodSources(): Promise<void> {
  const serial = ++loadSerial;
  const sessionSerial = authSessionSerial.value;
  vodLoading.value = true;
  vodListMessage.value = { text: "正在读取片源…", tone: "" };

  try {
    const data = await apiRequest<{ items?: VodSource[] }>("/api/vod-sources");
    if (serial !== loadSerial || authSessionSerial.value !== sessionSerial) {
      return;
    }
    const items = Array.isArray(data.items) ? data.items : [];
    vodSources.value = items;
    vodListMessage.value = items.length > 0
      ? { text: `共 ${items.length} 个片源`, tone: "" }
      : { text: "", tone: "" };
  } catch (error) {
    if (serial !== loadSerial || authSessionSerial.value !== sessionSerial) {
      return;
    }
    vodSources.value = [];
    vodListMessage.value = {
      text: error instanceof Error ? error.message : "片源读取失败",
      tone: "warn",
    };
  } finally {
    if (serial === loadSerial && authSessionSerial.value === sessionSerial) {
      vodLoading.value = false;
    }
  }
}

export async function saveVodSource(payload: VodSource): Promise<boolean> {
  if (vodSaving.value) {
    return false;
  }

  const sessionSerial = authSessionSerial.value;
  vodSaving.value = true;
  vodFormMessage.value = { text: "正在保存…", tone: "" };

  try {
    const data = await apiRequest<{ item?: VodSource }>("/api/vod-sources", {
      method: "PUT",
      body: payload,
    });
    if (authSessionSerial.value !== sessionSerial) {
      return false;
    }
    if (!data.item) {
      throw new Error("保存片源返回异常");
    }
    const saved = data.item;
    const index = vodSources.value.findIndex((item) => item.sourceId === saved.sourceId);
    if (index >= 0) {
      const next = [...vodSources.value];
      next[index] = saved;
      vodSources.value = next;
    } else {
      vodSources.value = [...vodSources.value, saved];
    }
    vodFormOpen.value = false;
    vodEditingSource.value = null;
    vodListMessage.value = { text: `${saved.name}已保存`, tone: "ok" };
    showToast(`${saved.name}已保存`, "ok");
    return true;
  } catch (error) {
    if (authSessionSerial.value !== sessionSerial) {
      return false;
    }
    vodFormMessage.value = {
      text: error instanceof Error ? error.message : "片源保存失败",
      tone: "warn",
    };
    return false;
  } finally {
    if (authSessionSerial.value === sessionSerial) {
      vodSaving.value = false;
    }
  }
}

export async function removeVodSource(source: VodSource): Promise<void> {
  if (vodRemovingId.value === source.sourceId) {
    return;
  }

  const sessionSerial = authSessionSerial.value;
  const confirmed = await confirmAction({
    title: "删除片源",
    message: `确认删除片源“${source.name}”吗？`,
    confirmLabel: "删除",
    danger: true,
  });
  if (!confirmed || authSessionSerial.value !== sessionSerial) {
    return;
  }

  vodRemovingId.value = source.sourceId;
  vodListMessage.value = { text: `正在删除${source.name}…`, tone: "" };

  try {
    await apiRequest(`/api/vod-sources/${encodeURIComponent(source.sourceId)}`, {
      method: "DELETE",
    });
    if (authSessionSerial.value !== sessionSerial) {
      return;
    }
    vodSources.value = vodSources.value.filter((item) => item.sourceId !== source.sourceId);
    vodListMessage.value = { text: `${source.name}已删除`, tone: "ok" };
    showToast(`${source.name}已删除`, "ok");
  } catch (error) {
    if (authSessionSerial.value !== sessionSerial) {
      return;
    }
    vodListMessage.value = {
      text: error instanceof Error ? error.message : "片源删除失败",
      tone: "warn",
    };
  } finally {
    if (authSessionSerial.value === sessionSerial) {
      vodRemovingId.value = "";
    }
  }
}

export function resetVodSources(): void {
  loadSerial += 1;
  vodSheetOpen.value = false;
  vodSources.value = [];
  vodLoading.value = false;
  vodSaving.value = false;
  vodRemovingId.value = "";
  vodFormOpen.value = false;
  vodEditingSource.value = null;
  vodListMessage.value = { text: "", tone: "" };
  vodFormMessage.value = { text: "", tone: "" };
}
