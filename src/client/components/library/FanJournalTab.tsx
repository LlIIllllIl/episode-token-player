import { useEffect, useRef, useState } from "preact/hooks";
import { saveTicketImage } from "../../features/ticketSave";
import { fanStats } from "../../stores/fan";
import {
  buildJournalExport,
  checkBadgeUnlocks,
  clearJournal,
  fanBookmarkCount,
  fanTickets,
  FAN_BADGES,
  FAN_MOOD_META,
  FAN_MOOD_ORDER,
  importJournalJson,
  TICKET_NOTE_MAX,
  unlockedBadgeIds,
  updateTicketNote,
  type FanMood,
  type FanTicket,
} from "../../stores/fanJournal";
import { showToast } from "../../stores/toast";

function formatTicketDate(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

function ticketMoodLine(ticket: FanTicket): string {
  return FAN_MOOD_ORDER
    .map((mood: FanMood) => {
      const count = ticket.moods[mood] || 0;
      return count > 0 ? `${FAN_MOOD_META[mood].emoji} ×${count}` : "";
    })
    .filter(Boolean)
    .join("  ");
}

export function FanJournalTab() {
  const tickets = fanTickets.value;
  const stats = fanStats.value;
  const unlocked = unlockedBadgeIds.value;
  const bookmarkCount = fanBookmarkCount.value;
  const [ticketIndex, setTicketIndex] = useState(0);
  const [exporting, setExporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const safeIndex = tickets.length > 0 ? Math.min(ticketIndex, tickets.length - 1) : 0;
  const ticket = tickets[safeIndex];

  useEffect(() => {
    checkBadgeUnlocks();
  }, []);

  const totalFeed = Math.max(1, stats.feedSulong + stats.feedPangbao);
  const sulongShare = Math.round((stats.feedSulong / totalFeed) * 100);
  const balanceStyle = { "--sulong-share": `${sulongShare}%` } as Record<string, string>;

  const moveTicket = (direction: number) => {
    if (tickets.length <= 1) {
      return;
    }
    setTicketIndex((current) => (current + direction + tickets.length) % tickets.length);
  };

  const handleExportImage = async () => {
    if (!ticket || exporting) {
      return;
    }
    setExporting(true);
    try {
      // 票根绘制模块只在用户点击导出时按需加载，不进入入口主 chunk。
      const { generateTicketImage } = await import("../../features/ticketCanvas");
      const image = await generateTicketImage(ticket);
      const outcome = await saveTicketImage(image);
      if (outcome === "preview") {
        showToast("长按票根图就能保存到相册", "ok", { durationMs: 2600 });
      } else if (outcome === "download") {
        showToast("票根图已经存到下载里啦", "ok");
      } else if (outcome === "failed") {
        showToast("票根图片暂时没生成出来，稍后再试", "warn");
      }
    } catch {
      showToast("票根图片暂时没生成出来，稍后再试", "warn");
    } finally {
      setExporting(false);
    }
  };

  const handleExportJson = () => {
    try {
      const blob = new Blob([buildJournalExport()], { type: "application/json" });
      if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
        throw new Error("unsupported");
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "fan-journal-0917-0327.json";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // 忽略释放失败。
        }
      }, 1500);
      showToast("手账备份已经导出", "ok");
    } catch {
      showToast("这台设备暂时导不出来，稍后再试", "warn");
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    try {
      const text = await file.text();
      const result = importJournalJson(text);
      showToast(result.message, result.ok ? "ok" : "warn");
    } catch {
      showToast("这个文件读不出来，换一份手账备份试试", "warn");
    }
  };

  return (
    <section class="collection-panel fan-journal" role="tabpanel" aria-label="观影手账">
      {ticket ? (
        <>
          <div class="fan-ticket-stage">
            <article class="fan-ticket" aria-label={`${ticket.dramaName} ${ticket.episodeTitle} 纪念票根`}>
              <header class="fan-ticket-head">
                <span class="fan-ticket-kicker">發發的放映室 · ADMIT ONE</span>
                <span class="fan-ticket-serial">{ticket.serialNo}</span>
              </header>

              <div class="fan-ticket-main">
                <h3>{ticket.dramaName}</h3>
                <p>{ticket.episodeTitle}</p>
                <div class="fan-ticket-meta">
                  <span>{`观影日期 ${formatTicketDate(ticket.watchedAt)}`}</span>
                  <span>{ticket.slotLabel}</span>
                </div>
              </div>

              <div class="fan-ticket-cast">
                <div class="fan-ticket-cast-item">
                  <img src="/assets/img/decor/sulong-mascot-v3.webp" alt="素龙" loading="lazy" decoding="async" />
                </div>
                <div class="fan-ticket-cast-item">
                  <img src="/assets/img/decor/pangbao-mascot-v4.webp" alt="胖宝" loading="lazy" decoding="async" />
                </div>
              </div>

              <div class="fan-ticket-stamps" aria-label="票根印章">
                <span class="fan-ticket-stamp is-sulong">素龙印</span>
                <span class="fan-ticket-stamp is-pangbao">胖宝印</span>
                {ticket.companion === "dual" ? <span class="fan-ticket-stamp is-dual">双担金印</span> : null}
              </div>

              <div class="fan-ticket-moods">{ticketMoodLine(ticket) || "这一集的心情，等你来贴"}</div>

              <div class="fan-ticket-tear" aria-hidden="true" />

              <label class="fan-ticket-note">
                <span>纪念短评</span>
                <input
                  type="text"
                  maxLength={TICKET_NOTE_MAX}
                  value={ticket.note}
                  placeholder={`写一句 ${TICKET_NOTE_MAX} 字以内的纪念短评`}
                  onInput={(event) => updateTicketNote(ticket.id, event.currentTarget.value)}
                />
                <small>{`${ticket.note.length}/${TICKET_NOTE_MAX}`}</small>
              </label>

              <div class="fan-ticket-barcode" aria-hidden="true">
                <span />
              </div>
              <span class="fan-ticket-scan">{ticket.serialNo}</span>
            </article>
          </div>

          <nav class="fan-ticket-pager" aria-label="票根翻页">
            <button
              type="button"
              class="btn btn-ghost fan-ticket-page-btn"
              aria-label="上一张票根"
              disabled={tickets.length <= 1}
              onClick={() => moveTicket(-1)}
            >
              ‹ 上一张
            </button>
            <span class="fan-ticket-page-count">{`${safeIndex + 1} / ${tickets.length}`}</span>
            <button
              type="button"
              class="btn btn-ghost fan-ticket-page-btn"
              aria-label="下一张票根"
              disabled={tickets.length <= 1}
              onClick={() => moveTicket(1)}
            >
              下一张 ›
            </button>
          </nav>
        </>
      ) : (
        <div class="fan-journal-empty">
          <span class="fan-journal-empty-mark" aria-hidden="true">🎟️</span>
          <strong>手账还空着</strong>
          <p>播放任意一集，进度走过大半或点一下打孔，就会收到第一张纪念票根。</p>
        </div>
      )}

      <button
        type="button"
        class="btn btn-primary fan-ticket-export"
        disabled={!ticket || exporting}
        onClick={() => void handleExportImage()}
      >
        {exporting ? "正在画票根…" : "📸 生成并保存纪念票根图"}
      </button>

      <div class="fan-journal-stats">
        <div class="fan-journal-balance" aria-label="双宝投喂端水条">
          <div class="fan-journal-balance-head">
            <span>{`素龙 ${stats.feedSulong}`}</span>
            <span>{`胖宝 ${stats.feedPangbao}`}</span>
          </div>
          <span class="fan-journal-balance-track" style={balanceStyle}>
            <i class="fan-journal-balance-sulong" />
            <i class="fan-journal-balance-pangbao" />
          </span>
          <small>{stats.feedSulong === stats.feedPangbao ? "端水稳稳的" : "今天谁陪你多一点？"}</small>
        </div>

        <div class="fan-journal-numbers">
          <div><strong>{tickets.length}</strong><span>已存票根</span></div>
          <div><strong>{stats.theaterSeenIds.length}</strong><span>已听相声</span></div>
          <div><strong>{bookmarkCount}</strong><span>高能书签</span></div>
        </div>
      </div>

      <div class="fan-badge-wall">
        <div class="fan-badge-wall-head">
          <h3>惊喜徽章墙</h3>
          <span>{`已点亮 ${unlocked.length} / ${FAN_BADGES.length}`}</span>
        </div>
        <div class="fan-badge-grid">
          {FAN_BADGES.map((badge) => {
            const lit = unlocked.includes(badge.id);
            return (
              <div key={badge.id} class={`fan-badge${lit ? " is-unlocked" : ""}`}>
                <span class="fan-badge-emoji" aria-hidden="true">{badge.emoji}</span>
                <strong>{badge.name}</strong>
                <small>{lit ? "已点亮" : badge.hint}</small>
              </div>
            );
          })}
        </div>
      </div>

      <div class="fan-journal-manage">
        <p>票根与徽章仅保存在本设备，退出登录不会清空。</p>
        <div class="fan-journal-manage-actions">
          <button type="button" class="btn btn-ghost" onClick={handleExportJson}>
            导出手账 JSON
          </button>
          <button
            type="button"
            class="btn btn-ghost"
            onClick={() => fileInputRef.current?.click()}
          >
            导入恢复
          </button>
          <button
            type="button"
            class="btn btn-danger"
            onClick={() => void clearJournal()}
          >
            清空本机手账
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          class="hidden"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            void handleImportFile(file);
          }}
        />
      </div>
    </section>
  );
}
