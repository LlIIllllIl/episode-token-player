import { computed, signal } from "@preact/signals";
import { DEFAULT_IDOLS } from "../config/idols";
import { apiRequest } from "./session";
import type { IdolProfile, IdolProfileInput } from "../types";

export const idols = signal<IdolProfile[]>([...DEFAULT_IDOLS]);
export const idolsLoaded = signal<boolean>(false);
export const idolsLoading = signal<boolean>(false);
export const activeIdolId = signal<string>("all");

export const enabledIdols = computed(() => idols.value.filter((idol) => idol.enabled));
export const primaryIdol = computed<IdolProfile>(() => enabledIdols.value[0] || DEFAULT_IDOLS[0]);

export function findIdol(id: string | null | undefined): IdolProfile | null {
  if (!id || id === "all") {
    return null;
  }
  return idols.value.find((idol) => idol.id === id) || null;
}

export function idolDisplayName(id: string): string {
  return findIdol(id)?.name || id;
}

export async function loadIdols({ force = false } = {}): Promise<void> {
  if (idolsLoading.value || (idolsLoaded.value && !force)) {
    return;
  }
  idolsLoading.value = true;
  try {
    const data = await apiRequest<{ items?: IdolProfile[] }>("/api/idols");
    if (Array.isArray(data.items) && data.items.length > 0) {
      idols.value = data.items;
      if (activeIdolId.value !== "all" && !data.items.some((idol) => idol.id === activeIdolId.value)) {
        activeIdolId.value = "all";
      }
    }
    idolsLoaded.value = true;
  } catch {
    // 后端尚未就绪时使用内置双担配置，保证企划馆与倒计时可用。
    if (!idolsLoaded.value) {
      idols.value = [...DEFAULT_IDOLS];
    }
  } finally {
    idolsLoading.value = false;
  }
}

export async function saveIdol(input: IdolProfileInput): Promise<IdolProfile> {
  const data = await apiRequest<{ item: IdolProfile }>("/api/idols", {
    method: "PUT",
    body: input,
  });
  const item = data.item;
  const next = idols.value.filter((idol) => idol.id !== item.id);
  next.push(item);
  next.sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  idols.value = next;
  return item;
}

export async function deleteIdol(id: string): Promise<void> {
  await apiRequest(`/api/idols/${encodeURIComponent(id)}`, { method: "DELETE" });
  idols.value = idols.value.filter((idol) => idol.id !== id);
  if (activeIdolId.value === id) {
    activeIdolId.value = "all";
  }
}

export function resetIdols(): void {
  idols.value = [...DEFAULT_IDOLS];
  idolsLoaded.value = false;
  activeIdolId.value = "all";
}
