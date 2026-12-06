import { useState } from "preact/hooks";
import { HelpCircle, RotateCw, Sparkles } from "lucide-preact";
import { GACHA_CARDS } from "../../config/fanContent";
import {
  closeInspectCard,
  gachaCollectedCount,
  gachaTotalCount,
  gachaTotalOwnedCount,
  getGachaCardCount,
  inspectedCard,
  openInspectCard,
} from "../../stores/concert";
import { vibrate } from "../../services/haptics";
import { BottomSheet } from "../primitives/BottomSheet";
import { Button } from "../primitives/Button";
import { PhotocardArtwork } from "./PhotocardArtwork";

type BinderFilter = "all" | "sulong" | "pangbao" | "duo" | "owned";

const FILTER_OPTIONS: ReadonlyArray<{ id: BinderFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "sulong", label: "素龙" },
  { id: "pangbao", label: "胖宝" },
  { id: "duo", label: "双宝" },
  { id: "owned", label: "已持有" },
];

export function PhotocardBinder() {
  const collected = gachaCollectedCount.value;
  const totalOwned = gachaTotalOwnedCount.value;
  const currentInspect = inspectedCard.value;
  const [inspectBack, setInspectBack] = useState(false);
  const [filter, setFilter] = useState<BinderFilter>("all");
  const percent = Math.round((collected / Math.max(1, gachaTotalCount)) * 100);

  const visibleCards = GACHA_CARDS.filter((card) => {
    if (filter === "owned") {
      return getGachaCardCount(card.id) > 0;
    }
    if (filter === "all") {
      return true;
    }
    return card.idolTag === filter;
  });

  const inspectCount = currentInspect ? getGachaCardCount(currentInspect.id) : 0;

  return (
    <section class="concert-module binder-module" aria-labelledby="binder-title">
      <div class="section-head">
        <h2 id="binder-title">活页镭射小卡册</h2>
        <div class="binder-head-meta numeric">
          <span class="binder-progress-text">
            {collected === gachaTotalCount ? "全图鉴达成!" : `${collected} / ${gachaTotalCount}`}
          </span>
          {totalOwned > 0 ? (
            <span class="binder-total-chip">共 {totalOwned} 张</span>
          ) : null}
        </div>
      </div>

      <div
        class="binder-progress-bar"
        role="progressbar"
        aria-label="盲盒小卡收集进度"
        aria-valuenow={collected}
        aria-valuemin={0}
        aria-valuemax={gachaTotalCount}
      >
        <i style={{ width: `${percent}%` }} />
      </div>

      <div class="binder-filters" role="group" aria-label="小卡筛选">
        {FILTER_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            class={`binder-filter-chip${filter === option.id ? " is-active" : ""}`}
            aria-pressed={filter === option.id ? "true" : "false"}
            onClick={() => {
              setFilter(option.id);
              vibrate("tap");
            }}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div class="binder-rings" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>

      {visibleCards.length === 0 ? (
        <div class="concert-empty-line">
          <span>还没有拆到符合筛选的小卡，快去上方盲盒机撕一袋吧~</span>
        </div>
      ) : (
        <div class="binder-grid">
          {visibleCards.map((card) => {
            const count = getGachaCardCount(card.id);
            const owned = count > 0;
            return (
              <div key={card.id} class={`binder-sleeve${owned ? " is-owned" : " is-locked"}`}>
                {owned ? (
                  <PhotocardArtwork
                    card={card}
                    size="mini"
                    count={count}
                    onClick={() => {
                      setInspectBack(false);
                      openInspectCard(card);
                      vibrate("tap");
                    }}
                  />
                ) : (
                  <div
                    class={`binder-mystery is-${card.rarity}`}
                    aria-label={`未收集小卡 ${card.seriesCode}`}
                  >
                    <span class="binder-mystery-code numeric">{card.seriesCode}</span>
                    <HelpCircle size={20} strokeWidth={1.6} aria-hidden="true" />
                    <small>{card.rarity === "hidden" ? "隐藏款" : card.rarity === "foil" ? "闪卡" : "未收录"}</small>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <BottomSheet
        open={Boolean(currentInspect)}
        title={currentInspect ? currentInspect.name : "赏卡"}
        subtitle={currentInspect ? `${currentInspect.seriesCode} · ${currentInspect.subtitle}` : undefined}
        onClose={() => {
          setInspectBack(false);
          closeInspectCard();
        }}
        tier="modal"
        class="binder-inspect-sheet"
      >
        {currentInspect ? (
          <div class="binder-inspect-body">
            {inspectCount > 0 ? (
              <span class="binder-inspect-count numeric">
                当前持有 ×{inspectCount} 张
              </span>
            ) : null}
            <div class="binder-inspect-card">
              <PhotocardArtwork card={currentInspect} size="full" flipped={inspectBack} />
            </div>
            <p class="binder-inspect-tip">
              <Sparkles size={13} strokeWidth={1.8} aria-hidden="true" />
              手指滑动小卡可观赏 3D 全息反光
            </p>
            <Button
              variant="ghost"
              block
              onClick={() => {
                setInspectBack((current) => !current);
                vibrate("tap");
              }}
            >
              <RotateCw size={15} strokeWidth={1.8} aria-hidden="true" />
              {inspectBack ? "翻转回卡面" : "翻转看卡背寄语"}
            </Button>
          </div>
        ) : null}
      </BottomSheet>
    </section>
  );
}
