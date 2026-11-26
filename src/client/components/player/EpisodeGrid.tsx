import {
  createDeviceWatchedStore,
  safeActionUrl,
  shareEpisodeAddress,
} from "@legacy/features/context-menu.js";
import { mountVirtualEpisodeList } from "@legacy/features/virtual-episode-list.js";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  currentIndex,
  currentSourceId,
  dramaName,
  episodes,
  episodesLoading,
  episodesLoadingMessage,
  episodeStatusMap,
  playEpisode,
  sourceDetail,
  type EpisodeStatus,
} from "../../stores/player";
import {
  episodeFilter,
  episodeRevealTick,
  episodeSortOrder,
  getEpisodeNumber,
  getVisibleEpisodeIndices,
} from "../../stores/episodeSelection";
import { showToast } from "../../stores/toast";
import type { Episode } from "../../types";
import { ActionMenu, type ActionMenuItem } from "../primitives/ActionMenu";
import { EpisodeSkeletonGrid } from "../primitives/Skeleton";

export interface EpisodeGridProps {
  visible: boolean;
  onSelect?: () => void;
}

type EpisodeMenuState = {
  open: boolean;
  x: number;
  y: number;
  episodeIndex: number;
  selectionKey: string;
  visibleIndices: number[] | null;
  episodeList: Episode[] | null;
};

const CLOSED_MENU: EpisodeMenuState = {
  open: false,
  x: 0,
  y: 0,
  episodeIndex: -1,
  selectionKey: "",
  visibleIndices: null,
  episodeList: null,
};

export function EpisodeGrid({ visible, onSelect }: EpisodeGridProps) {
  const episodeList = episodes.value;
  const activeIdx = currentIndex.value;
  const sourceId = currentSourceId.value;
  const detailUrl = sourceDetail.value?.detailUrl || "";
  const dramaTitle = dramaName.value;
  const loading = episodesLoading.value;
  const loadingMessage = episodesLoadingMessage.value;
  const statusMap = episodeStatusMap.value;
  const sortOrder = episodeSortOrder.value;
  const filter = episodeFilter.value;
  const revealTick = typeof episodeRevealTick !== "undefined" ? episodeRevealTick.value : 0;

  const visibleIndices = useMemo(
    () => getVisibleEpisodeIndices(episodeList, sortOrder, filter),
    [episodeList, sortOrder, filter],
  );
  const visiblePositionByRealIndex = useMemo(() => {
    const positions = new Map<number, number>();
    visibleIndices.forEach((realIndex, visiblePosition) => {
      positions.set(realIndex, visiblePosition);
    });
    return positions;
  }, [visibleIndices]);
  const selectionKey = JSON.stringify([
    detailUrl,
    dramaTitle,
    sourceId,
    sortOrder,
    filter,
    visibleIndices.join(","),
  ]);

  const listRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<ReturnType<typeof mountVirtualEpisodeList> | null>(null);
  const activeIdxRef = useRef<number>(activeIdx);
  const statusMapRef = useRef<Record<number, EpisodeStatus>>(statusMap);
  const onSelectRef = useRef(onSelect);
  const suppressNextClickRef = useRef(false);
  const watchedStoreRef = useRef<ReturnType<typeof createDeviceWatchedStore> | null>(null);

  if (!watchedStoreRef.current && typeof window !== "undefined") {
    watchedStoreRef.current = createDeviceWatchedStore(window);
  }

  const [menuState, setMenuState] = useState<EpisodeMenuState>(CLOSED_MENU);

  activeIdxRef.current = activeIdx;
  statusMapRef.current = statusMap;
  onSelectRef.current = onSelect;

  useEffect(() => {
    setMenuState((previous) => (previous.open ? CLOSED_MENU : previous));
  }, [episodeList, visibleIndices, selectionKey]);

  useEffect(() => {
    const listEl = listRef.current;
    if (loading || !listEl || visibleIndices.length === 0) {
      return undefined;
    }

    const doc = listEl.ownerDocument;
    const watched = watchedStoreRef.current!;
    const total = visibleIndices.length;
    const padWidth = Math.max(2, String(episodeList.length).length);
    const watchedKey = (realIndex: number) =>
      detailUrl ? JSON.stringify([detailUrl, sourceId, realIndex]) : "";
    const realIndexAt = (visiblePosition: number) => visibleIndices[visiblePosition];

    listEl.innerHTML = "";
    const controller = mountVirtualEpisodeList(listEl, {
      count: total,
      activeIndex: visiblePositionByRealIndex.get(activeIdxRef.current) ?? -1,
      onActivate(visiblePosition) {
        const realIndex = realIndexAt(visiblePosition);
        if (!Number.isInteger(realIndex) || realIndex < 0 || realIndex >= episodeList.length) {
          return;
        }
        onSelectRef.current?.();
        void playEpisode(realIndex, true);
      },
      createItem(visiblePosition) {
        const realIndex = realIndexAt(visiblePosition);
        const episode = episodeList[realIndex];
        const button = doc.createElement("button");
        const numberEl = doc.createElement("small");
        const titleEl = doc.createElement("span");
        button.type = "button";
        button.className = "episode-button";
        button.setAttribute("role", "option");
        numberEl.textContent = String(getEpisodeNumber(episode, realIndex)).padStart(padWidth, "0");
        titleEl.textContent = episode.title;
        button.append(numberEl, titleEl);
        return button;
      },
      updateItem(button, visiblePosition) {
        const realIndex = realIndexAt(visiblePosition);
        const episode = episodeList[realIndex];
        if (!episode) {
          return;
        }

        const isActive = realIndex === activeIdxRef.current;
        const marked = watched.has(watchedKey(realIndex));
        const rawStatus = statusMapRef.current[realIndex] || (episode.url ? "ready" : "idle");
        const resolvedStatus =
          !isActive && rawStatus === "resolving"
            ? (episode.url ? "ready" : "idle")
            : rawStatus;

        const epNum = getEpisodeNumber(episode, realIndex);
        const statusLabel =
          resolvedStatus === "resolving"
            ? "，正在解析"
            : resolvedStatus === "error"
              ? "，解析失败"
              : "";
        button.dataset.resolved = episode.url ? "true" : "false";
        button.dataset.state = resolvedStatus;
        button.classList.toggle("is-resolving", resolvedStatus === "resolving");
        button.classList.toggle("error", resolvedStatus === "error");
        button.classList.toggle("is-active", isActive);
        button.classList.toggle("is-device-watched", marked);
        button.dataset.watched = String(marked);
        button.setAttribute("aria-selected", String(isActive));
        if (isActive) {
          button.setAttribute("aria-current", "true");
        } else {
          button.removeAttribute("aria-current");
        }
        button.setAttribute(
          "aria-label",
          `第 ${epNum} 集 ${episode.title}${statusLabel}${marked ? "，本设备已看" : ""}`,
        );
        button.title = `第 ${epNum} 集：${episode.title}`;
      },
    });
    controllerRef.current = controller;

    let pressTimer: number | null = null;
    let pressOrigin: { x: number; y: number } | null = null;

    const clearPress = () => {
      if (pressTimer !== null) {
        window.clearTimeout(pressTimer);
        pressTimer = null;
      }
      pressOrigin = null;
    };

    const openMenu = (realIndex: number, x: number, y: number) => {
      if (realIndex < 0 || realIndex >= episodeList.length) {
        return;
      }
      setMenuState({
        open: true,
        x,
        y,
        episodeIndex: realIndex,
        selectionKey,
        visibleIndices,
        episodeList,
      });
    };

    const resolveButtonIndex = (target: EventTarget | null): number => {
      if (!(target instanceof Element)) {
        return -1;
      }
      const button = target.closest(".episode-button[data-index]") as HTMLButtonElement | null;
      if (!button || button.disabled) {
        return -1;
      }
      const visiblePosition = Number(button.dataset.index);
      if (
        !Number.isInteger(visiblePosition)
        || visiblePosition < 0
        || visiblePosition >= visibleIndices.length
      ) {
        return -1;
      }
      const realIndex = visibleIndices[visiblePosition];
      return Number.isInteger(realIndex) && realIndex >= 0 && realIndex < episodeList.length
        ? realIndex
        : -1;
    };

    const handleContextMenu = (event: MouseEvent) => {
      const realIndex = resolveButtonIndex(event.target);
      if (realIndex < 0) {
        return;
      }
      event.preventDefault();
      suppressNextClickRef.current = false;
      openMenu(realIndex, event.clientX, event.clientY);
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse") {
        return;
      }
      const realIndex = resolveButtonIndex(event.target);
      if (realIndex < 0) {
        return;
      }
      clearPress();
      suppressNextClickRef.current = false;
      pressOrigin = { x: event.clientX, y: event.clientY };
      pressTimer = window.setTimeout(() => {
        pressTimer = null;
        suppressNextClickRef.current = true;
        openMenu(realIndex, event.clientX, event.clientY);
      }, 500);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!pressOrigin) {
        return;
      }
      if (
        Math.abs(event.clientX - pressOrigin.x) > 10
        || Math.abs(event.clientY - pressOrigin.y) > 10
      ) {
        clearPress();
      }
    };

    const handleClickCapture = (event: MouseEvent) => {
      if (!suppressNextClickRef.current) {
        return;
      }
      suppressNextClickRef.current = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    listEl.addEventListener("contextmenu", handleContextMenu);
    listEl.addEventListener("pointerdown", handlePointerDown);
    listEl.addEventListener("pointermove", handlePointerMove);
    listEl.addEventListener("pointerup", clearPress);
    listEl.addEventListener("pointercancel", clearPress);
    listEl.addEventListener("click", handleClickCapture, true);

    return () => {
      clearPress();
      listEl.removeEventListener("contextmenu", handleContextMenu);
      listEl.removeEventListener("pointerdown", handlePointerDown);
      listEl.removeEventListener("pointermove", handlePointerMove);
      listEl.removeEventListener("pointerup", clearPress);
      listEl.removeEventListener("pointercancel", clearPress);
      listEl.removeEventListener("click", handleClickCapture, true);
      controller.destroy();
      controllerRef.current = null;
      listEl.innerHTML = "";
    };
  }, [
    episodeList,
    visibleIndices,
    visiblePositionByRealIndex,
    sourceId,
    detailUrl,
    loading,
    selectionKey,
  ]);

  useEffect(() => {
    controllerRef.current?.setActive(visiblePositionByRealIndex.get(activeIdx) ?? -1);
  }, [activeIdx, visiblePositionByRealIndex]);

  useEffect(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) {
      return;
    }
    for (const key of Object.keys(statusMap)) {
      const realIndex = Number(key);
      const visiblePosition = visiblePositionByRealIndex.get(realIndex);
      if (visiblePosition !== undefined) {
        ctrl.update(visiblePosition);
      }
    }
  }, [statusMap, visiblePositionByRealIndex]);

  useEffect(() => {
    if (!visible || visibleIndices.length === 0) {
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => {
      controllerRef.current?.refresh({ reveal: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [visible, visibleIndices, revealTick]);

  const menuIsCurrent =
    menuState.open
    && menuState.selectionKey === selectionKey
    && menuState.visibleIndices === visibleIndices
    && menuState.episodeList === episodeList;
  const menuEpisodeIndex = menuIsCurrent ? menuState.episodeIndex : -1;
  const menuEpisode = menuEpisodeIndex >= 0 ? episodeList[menuEpisodeIndex] : undefined;
  const menuKey =
    menuEpisodeIndex >= 0 && detailUrl
      ? JSON.stringify([detailUrl, sourceId, menuEpisodeIndex])
      : "";
  const isMenuMarked = Boolean(menuKey && watchedStoreRef.current?.has(menuKey));
  const safeShareUrl = safeActionUrl(menuEpisode?.url || "");

  const menuItems: ActionMenuItem[] = menuEpisode
    ? [
        {
          label: "分享本集",
          disabled: !safeShareUrl,
          onSelect: async () => {
            if (!safeShareUrl) {
              return;
            }
            const res = await shareEpisodeAddress(
              { url: safeShareUrl, title: `${dramaTitle} ${menuEpisode.title}`.trim() },
              document,
            );
            showToast(res === "copied" ? "本集地址已复制" : "已打开分享", "ok");
          },
        },
        {
          label: isMenuMarked ? "取消本设备已看" : "标记本设备已看",
          disabled: !menuKey,
          onSelect: () => {
            if (!menuKey || !watchedStoreRef.current) {
              return;
            }
            try {
              watchedStoreRef.current.set(menuKey, !isMenuMarked);
            } catch {
              // 隐私模式或配额不足时不打断选集。
              return;
            }
            const visiblePosition = visiblePositionByRealIndex.get(menuEpisodeIndex);
            if (visiblePosition !== undefined) {
              controllerRef.current?.update(visiblePosition);
            }
            showToast(isMenuMarked ? "已取消本设备已看标记" : "已标记为本设备已看", "ok");
          },
        },
      ]
    : [];

  if (loading) {
    return (
      <div class="episode-list is-loading" aria-busy="true">
        <div class="episode-loading" role="status" aria-live="polite">
          <span class="episode-loading-spinner" aria-hidden="true" />
          <span>{loadingMessage}</span>
        </div>
        <EpisodeSkeletonGrid />
      </div>
    );
  }

  return (
    <>
      {visibleIndices.length > 0 ? (
        <div
          ref={listRef}
          class="episode-list"
          role="listbox"
          aria-label="选集列表"
        />
      ) : (
        <div class="episode-list-empty" role="status" aria-live="polite">
          {episodeList.length > 0
            ? "没有找到匹配的剧集，试试集数或标题关键字。"
            : "暂无可播放的剧集。"}
        </div>
      )}
      <ActionMenu
        open={menuIsCurrent}
        title={menuEpisode ? `第 ${getEpisodeNumber(menuEpisode, menuEpisodeIndex)} 集 · ${menuEpisode.title}` : "选集操作"}
        x={menuState.x}
        y={menuState.y}
        items={menuItems}
        onClose={() => setMenuState((previous) => (previous.open ? CLOSED_MENU : previous))}
      />
    </>
  );
}
