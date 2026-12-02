import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentType } from "preact";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Coffee,
  Download,
  Heart,
  Leaf,
  Lock,
  Megaphone,
  Mic,
  Moon,
  Music2,
  PenLine,
  Sparkles,
  Star,
  StickyNote,
  Sun,
  Ticket,
  Trash2,
  Upload,
  Zap,
} from "lucide-preact";
import { BADGE_DEFINITIONS, FAN_MOOD_META } from "../../config/fanContent";
import { downloadTextFile } from "../../services/download";
import { vibrate } from "../../services/haptics";
import {
  bookmarkCount,
  buildJournalExport,
  clearJournal,
  importJournalJson,
  issueTicket,
  savedFeedCount,
  ticketCount,
  tickets,
  TICKET_NOTE_MAX,
  unlockedBadgeIds,
  updateTicketNote,
} from "../../stores/journal";
import { era } from "../../stores/era";
import { recentPlays } from "../../stores/library";
import { setRoute } from "../../stores/router";
import { openSheet } from "../../stores/sheets";
import { dispatchBurst, showToast } from "../../stores/ui";
import { formatMediaTime, formatTicketDate, localDateKey } from "../../utils/time";
import { LightstickIcon } from "../icons";
import { Button } from "../primitives/Button";
import { FoilCard } from "../primitives/FoilCard";
import type { BadgeId, FanMood, FanTicket } from "../../types";

type BadgeIcon = ComponentType<{ size?: number; strokeWidth?: number }>;

const BADGE_ICONS: Record<BadgeId, BadgeIcon> = {
  "sanctuary-first": Ticket,
  "volt-triple": Zap,
  "dawn-watch": Moon,
  "led-banner": Megaphone,
  "daily-oracle": Sun,
  "theater-expert": Mic,
  "ticket-crafter": PenLine,
  "star-code": Star,
  "high-energy-note": StickyNote,
  "lightstick-wave": LightstickIcon,
  "lyric-master": Music2,
  "feed-collector": Bookmark,
};

const MOOD_ICONS: Record<FanMood, BadgeIcon> = {
  volt: Zap,
  coffee: Coffee,
  leaf: Leaf,
  tissue: Sparkles,
};

function ticketStyleClass(ticket: FanTicket): string {
  if (ticket.style === "editorial") {
    return " is-editorial";
  }
  if (ticket.style === "romanova") {
    return " is-sakura";
  }
  return "";
}

export function JournalTicketsTab() {
  const journalTickets = tickets.value;
  const unlocked = new Set(unlockedBadgeIds.value);
  const [ticketIndex, setTicketIndex] = useState(0);
  const [posterBusy, setPosterBusy] = useState(false);
  const swipeStartRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const safeIndex = journalTickets.length > 0
    ? Math.min(ticketIndex, journalTickets.length - 1)
    : 0;
  const ticket = journalTickets[safeIndex];

  useEffect(() => {
    if (journalTickets.length === 0 && ticketIndex !== 0) {
      setTicketIndex(0);
    } else if (journalTickets.length > 0 && ticketIndex >= journalTickets.length) {
      setTicketIndex(0);
    }
  }, [journalTickets.length, ticketIndex]);

  const moveTicket = (direction: number) => {
    if (journalTickets.length <= 1) {
      return;
    }
    setTicketIndex((current) => (
      (Math.min(current, journalTickets.length - 1) + direction + journalTickets.length)
      % journalTickets.length
    ));
    vibrate("tap");
  };

  const handleSwipeStart = (event: PointerEvent) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, button, a, textarea")) {
      return;
    }
    swipeStartRef.current = event.clientX;
  };

  const handleSwipeEnd = (event: PointerEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (start === null) {
      return;
    }
    const delta = event.clientX - start;
    if (Math.abs(delta) < 42) {
      return;
    }
    moveTicket(delta < 0 ? 1 : -1);
  };

  const handlePoster = async () => {
    if (!ticket || posterBusy) {
      return;
    }
    setPosterBusy(true);
    try {
      // 票根绘制与保存逻辑按需懒加载，绝不进入首屏入口包。
      const poster = await import("../../services/ticketPoster");
      const result = await poster.generateTicketPoster(ticket, { style: era.value });
      const outcome = await poster.saveTicketPoster(result);
      if (outcome === "preview") {
        showToast("长按票根海报即可保存到相册", "ok", { durationMs: 3200 });
      } else if (outcome === "download") {
        showToast("高清票根已开始下载", "ok");
      } else {
        showToast("这张票根暂时没保存成功，稍后再试", "warn");
      }
    } catch {
      showToast("票根海报暂时画不出来，稍后再试", "warn");
    } finally {
      setPosterBusy(false);
    }
  };

  const handleSignFromRecent = () => {
    const latest = recentPlays.value[0];
    if (!latest) {
      setRoute("stage");
      return;
    }
    const dayKey = localDateKey(Date.now());
    const existingIndex = journalTickets.findIndex((item) => (
      item.detailUrl === latest.detailUrl
      && item.episodeNumber === latest.episodeNumber
      && localDateKey(item.issuedAt) === dayKey
    ));
    if (existingIndex >= 0) {
      setTicketIndex(existingIndex);
      showToast("这一集今天已经签过票根了", "ok");
      return;
    }
    const created = issueTicket({
      detailUrl: latest.detailUrl,
      dramaName: latest.dramaName,
      episodeNumber: latest.episodeNumber,
      episodeTitle: latest.episodeTitle,
      progressSeconds: latest.progressSeconds,
      durationSeconds: latest.durationSeconds,
      mood: "volt",
      style: era.value,
    });
    if (created) {
      setTicketIndex(0);
      vibrate("success");
      dispatchBurst("ticket");
    }
  };

  const handleExportJson = () => {
    const ok = downloadTextFile(
      buildJournalExport(),
      "starlight-journal-0917-0327.json",
    );
    showToast(ok ? "手账备份已经导出" : "这台设备暂时导不出来，稍后再试", ok ? "ok" : "warn");
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    if (file.size > 2_000_000) {
      showToast("手账备份超过 2MB，无法导入", "warn");
      return;
    }
    try {
      const result = importJournalJson(await file.text());
      showToast(result.message, result.ok ? "ok" : "warn", { durationMs: 3200 });
      if (result.ok) {
        setTicketIndex(0);
      }
    } catch {
      showToast("这个文件读不出来，换一份手账备份试试", "warn");
    }
  };

  return (
    <div class="library-tab-panel journal-panel">
      {ticket ? (
        <section class="journal-ticket-section" aria-label="纪念票根轮播">
          <div
            class="journal-ticket-stage"
            onPointerDown={handleSwipeStart}
            onPointerUp={handleSwipeEnd}
            onPointerCancel={() => {
              swipeStartRef.current = null;
            }}
          >
            <FoilCard
              class="journal-ticket-foil"
              label={`${ticket.dramaName} ${ticket.episodeTitle} 纪念票根`}
            >
              <article class={`journal-ticket${ticketStyleClass(ticket)}`}>
                <header class="journal-ticket-head">
                  <span class="journal-ticket-brand">發發的放映室 · ADMIT ONE</span>
                  <span class="journal-ticket-serial numeric">{ticket.serial}</span>
                </header>

                <div class="journal-ticket-title">
                  <h3>{ticket.dramaName}</h3>
                  <p>{ticket.episodeTitle}</p>
                  <span class="journal-ticket-meta">
                    {formatTicketDate(ticket.issuedAt)}
                    {ticket.durationSeconds > 0
                      ? ` · 已看 ${formatMediaTime(ticket.progressSeconds)}`
                      : " · 双宝在场"}
                  </span>
                </div>

                <div class="journal-ticket-cast" aria-hidden="true">
                  <img
                    src="/assets/img/decor/sulong-mascot-v3.webp"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                  />
                  <span class="journal-ticket-duo numeric">0917 × 0327</span>
                  <img
                    src="/assets/img/decor/pangbao-mascot-v4.webp"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                  />
                </div>

                <div class="journal-ticket-stamps" aria-label="票根印章">
                  <span class="is-sulong">素龙印</span>
                  <span class="is-pangbao">胖宝印</span>
                  <span class="is-duo">双担金印</span>
                </div>

                <div class="journal-ticket-tear" aria-hidden="true" />

                <div class="journal-ticket-mood">
                  {(() => {
                    const MoodIcon = MOOD_ICONS[ticket.mood];
                    return <MoodIcon size={15} strokeWidth={1.6} />;
                  })()}
                  <span>{FAN_MOOD_META[ticket.mood].label}</span>
                  <strong class="numeric">×{ticket.moodCount}</strong>
                </div>

                <label class="journal-ticket-note">
                  <span>纪念短评 · 最多 {TICKET_NOTE_MAX} 字</span>
                  <input
                    type="text"
                    maxLength={TICKET_NOTE_MAX}
                    value={ticket.note}
                    placeholder="写一句这一集的心情"
                    onInput={(event) => updateTicketNote(ticket.id, event.currentTarget.value)}
                  />
                  <small class="numeric">{ticket.note.length}/{TICKET_NOTE_MAX}</small>
                </label>

                <div class="journal-ticket-barcode" aria-hidden="true" />
                <span class="journal-ticket-scan numeric">{ticket.serial}</span>
              </article>
            </FoilCard>
          </div>

          <nav class="journal-ticket-pager" aria-label="票根翻页">
            <button
              type="button"
              class="journal-pager-btn"
              aria-label="上一张票根"
              disabled={journalTickets.length <= 1}
              onClick={() => moveTicket(-1)}
            >
              <ChevronLeft size={18} strokeWidth={1.6} aria-hidden="true" />
            </button>
            <span class="numeric journal-pager-count">
              {safeIndex + 1} / {journalTickets.length}
            </span>
            <button
              type="button"
              class="journal-pager-btn"
              aria-label="下一张票根"
              disabled={journalTickets.length <= 1}
              onClick={() => moveTicket(1)}
            >
              <ChevronRight size={18} strokeWidth={1.6} aria-hidden="true" />
            </button>
          </nav>

          <Button
            variant="foil"
            block
            loading={posterBusy}
            class="journal-poster-btn"
            onClick={() => void handlePoster()}
          >
            <Sparkles size={17} strokeWidth={1.5} aria-hidden="true" />
            {posterBusy ? "正在烫金海报…" : "生成高清纪念票根海报"}
          </Button>
          <p class="journal-poster-note">750 × 1334 PNG · 依据当前 Era 生成暗夜烫金或高定画报风格</p>
        </section>
      ) : (
        <div class="empty-state journal-empty">
          <span class="empty-icon" aria-hidden="true">
            <Ticket size={27} strokeWidth={1.5} />
          </span>
          <strong>手账还空着</strong>
          <span>播放任意一集，进度走过大半或点一下打孔，就会收到第一张纪念票根。</span>
          <button type="button" class="btn btn-ghost" onClick={handleSignFromRecent}>
            {recentPlays.value.length > 0 ? "从最近播放补签一张票根" : "去星光大厅找一部剧"}
          </button>
        </div>
      )}

      <section class="journal-stats" aria-labelledby="journal-stats-title">
        <div class="section-head">
          <h2 id="journal-stats-title">手账统计</h2>
          <span class="state-chip">0917 × 0327</span>
        </div>
        <div class="journal-numbers">
          <div>
            <strong class="numeric">{ticketCount.value}</strong>
            <span>纪念票根</span>
          </div>
          <div>
            <strong class="numeric">{bookmarkCount.value}</strong>
            <span>高能书签</span>
          </div>
          <div>
            <strong class="numeric">{savedFeedCount.value}</strong>
            <span>收藏动态</span>
          </div>
        </div>
      </section>

      <section class="vault-wall" aria-labelledby="vault-wall-title">
        <div class="section-head">
          <div class="vault-wall-title">
            <h2 id="vault-wall-title">The Vault · 星章墙</h2>
            <span class="badge is-foil">限定</span>
          </div>
          <span class="vault-wall-actions">
            <button
              type="button"
              class="icon-btn is-bordered"
              aria-label="打开 The Vault 秘密金库"
              title="打开秘密金库"
              onClick={() => openSheet("vault")}
            >
              <Lock size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
            <span class="state-chip">{unlocked.size} / {BADGE_DEFINITIONS.length}</span>
          </span>
        </div>
        <p class="vault-wall-sub">搜索暗号、深夜追剧、双宝互动与企划馆玩法，都会在这里点亮星章。</p>
        <div class="vault-badge-grid" role="list" aria-label="Vault 星章">
          {BADGE_DEFINITIONS.map((badge) => {
            const lit = unlocked.has(badge.id);
            const Icon = BADGE_ICONS[badge.id];
            return (
              <div
                key={badge.id}
                class={`vault-badge${lit ? " is-unlocked" : ""}`}
                role="listitem"
                aria-label={`${badge.name}，${lit ? "已点亮" : badge.hint}`}
              >
                <span class="vault-badge-icon" aria-hidden="true">
                  <Icon size={20} strokeWidth={1.5} />
                  {lit ? null : (
                    <span class="vault-badge-lock">
                      <Lock size={9} strokeWidth={1.8} />
                    </span>
                  )}
                </span>
                <strong>{badge.name}</strong>
                <small>{lit ? "已点亮" : badge.hint}</small>
              </div>
            );
          })}
        </div>
      </section>

      <section class="journal-manage" aria-labelledby="journal-manage-title">
        <div class="section-head">
          <h2 id="journal-manage-title">本机手账备份</h2>
          <span class="badge">JSON</span>
        </div>
        <p>票根、收藏与星章只保存在这台设备；退出登录不会清空，换设备请先导出备份。</p>
        <div class="journal-manage-actions">
          <Button variant="ghost" onClick={handleExportJson}>
            <Download size={16} strokeWidth={1.5} aria-hidden="true" />
            导出手账 JSON
          </Button>
          <Button variant="ghost" onClick={() => fileInputRef.current?.click()}>
            <Upload size={16} strokeWidth={1.5} aria-hidden="true" />
            导入恢复
          </Button>
          <Button variant="danger" block onClick={() => void clearJournal()}>
            <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
            清空本机手账
          </Button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          class="visually-hidden"
          tabIndex={-1}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            void handleImportFile(file);
          }}
        />
        <div class="journal-manage-mini">
          <span><Heart size={13} strokeWidth={1.5} aria-hidden="true" /> 收藏动态随 JSON 一起备份</span>
          <span><Bookmark size={13} strokeWidth={1.5} aria-hidden="true" /> 徽章解锁后永久留在本机</span>
        </div>
      </section>
    </div>
  );
}
