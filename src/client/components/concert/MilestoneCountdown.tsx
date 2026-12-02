import { useEffect, useState } from "preact/hooks";
import { CalendarDays, Cake, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-preact";
import { findIdol } from "../../stores/idols";
import {
  addMilestoneFromDate,
  celebrateMilestone,
  hiddenBuiltinMilestoneCount,
  isMilestoneCelebration,
  milestoneCountdown,
  milestones,
  removeMilestone,
  restoreDefaultMilestones,
  tickMilestones,
} from "../../stores/concert";
import { showToast } from "../../stores/ui";
import { BottomSheet } from "../primitives/BottomSheet";
import { Button } from "../primitives/Button";
import type { MilestoneItem } from "../../types";

function pad(value: number): string {
  return String(Math.max(0, value)).padStart(2, "0");
}

export function MilestoneCountdown() {
  const list = milestones.value;
  const hiddenBuiltinCount = hiddenBuiltinMilestoneCount.value;
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [celebration, setCelebration] = useState<MilestoneItem | null>(null);
  const customCount = list.filter((item) => item.isCustom).length;

  useEffect(() => {
    tickMilestones();
    const timer = window.setInterval(() => tickMilestones(), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const handleCard = (milestone: MilestoneItem) => {
    if (celebrateMilestone(milestone)) {
      setCelebration(milestone);
      return;
    }
    const countdown = milestoneCountdown(milestone.targetAt);
    showToast(
      `距离 ${milestone.title} 还有 ${countdown.days} 天 ${countdown.hours} 小时`,
      "ok",
      { durationMs: 2200 },
    );
  };

  const handleAdd = (event: Event) => {
    event.preventDefault();
    if (addMilestoneFromDate(title, date)) {
      setTitle("");
      setDate("");
      setShowAdd(false);
    }
  };

  const idol = celebration ? findIdol(celebration.idolId) : null;

  return (
    <section class="concert-module milestone-module" aria-labelledby="milestone-title">
      <div class="section-head">
        <div>
          <p class="eyebrow">STARLIGHT COUNTDOWN</p>
          <h2 id="milestone-title">巡演与生日星光倒计时</h2>
        </div>
        <div class="milestone-head-actions">
          {hiddenBuiltinCount > 0 ? (
            <button
              type="button"
              class="section-link"
              onClick={() => restoreDefaultMilestones()}
            >
              <RotateCcw size={14} strokeWidth={1.5} aria-hidden="true" />
              恢复默认
            </button>
          ) : null}
          <button
            type="button"
            class="section-link"
            onClick={() => setShowAdd((current) => !current)}
            aria-expanded={showAdd ? "true" : "false"}
          >
            <Plus size={15} strokeWidth={1.5} aria-hidden="true" />
            添加站次
          </button>
        </div>
      </div>

      <div class="milestone-rail">
        {list.length === 0 ? (
          <p class="concert-empty-line">还没有可倒数的星光日期，先添加一个见面日。</p>
        ) : list.map((milestone) => {
          const celebrating = isMilestoneCelebration(milestone);
          const countdown = milestoneCountdown(milestone.targetAt);
          return (
            <article
              key={milestone.id}
              class={`milestone-card${celebrating ? " is-celebrating" : ""}`}
              style={{ "--milestone-accent": milestone.accentColor } as Record<string, string>}
            >
              <button
                type="button"
                class="milestone-card-main"
                aria-label={`${milestone.title}${celebrating ? "，今日盛典" : "，查看倒计时"}`}
                onClick={() => handleCard(milestone)}
              >
                <span class="milestone-card-eyebrow">
                  {celebrating
                    ? milestone.isBirthday ? "HAPPY BIRTHDAY · 今日盛典" : "SHOWTIME · 今夜开演"
                    : milestone.isBirthday ? "BIRTHDAY · 星光生日" : "NEXT MILESTONE"}
                </span>
                <strong class="milestone-card-title">{milestone.title}</strong>
                <span class="milestone-card-sub">{milestone.subtitle}</span>
                <span class="milestone-card-date numeric">{milestone.dateText}</span>
                {celebrating ? (
                  <span class="milestone-celebrate-badge">
                    <Cake size={15} strokeWidth={1.5} aria-hidden="true" />
                    点击点亮庆典
                  </span>
                ) : (
                  <span class="milestone-countdown numeric" aria-label={`剩余 ${countdown.days} 天 ${countdown.hours} 小时 ${countdown.minutes} 分 ${countdown.seconds} 秒`}>
                    <span><strong>{countdown.days}</strong><small>天</small></span>
                    <span><strong>{pad(countdown.hours)}</strong><small>时</small></span>
                    <span><strong>{pad(countdown.minutes)}</strong><small>分</small></span>
                    <span><strong>{pad(countdown.seconds)}</strong><small>秒</small></span>
                  </span>
                )}
              </button>
              <button
                type="button"
                class="milestone-remove"
                aria-label={`删除站次 ${milestone.title}`}
                onClick={() => {
                  if (celebration?.id === milestone.id) {
                    setCelebration(null);
                  }
                  removeMilestone(milestone.id);
                }}
              >
                <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </article>
          );
        })}
      </div>

      {showAdd ? (
        <form class="milestone-add-form" onSubmit={handleAdd}>
          <div class="milestone-add-head">
            <CalendarDays size={17} strokeWidth={1.5} aria-hidden="true" />
            <strong>添加见面日 / 巡演站次</strong>
            <span class="badge is-sm">{customCount} / 6</span>
          </div>
          <div class="feed-form-row">
            <label class="field">
              <span class="field-label">站次名称</span>
              <input
                class="input"
                value={title}
                maxLength={40}
                placeholder="十万伏特 · 北京鸟巢站"
                onInput={(event) => setTitle((event.currentTarget as HTMLInputElement).value)}
              />
            </label>
            <label class="field">
              <span class="field-label">日期</span>
              <input
                class="input"
                type="date"
                value={date}
                onInput={(event) => setDate((event.currentTarget as HTMLInputElement).value)}
              />
            </label>
          </div>
          <Button type="submit" variant="primary" size="sm" disabled={customCount >= 6}>
            <Plus size={15} strokeWidth={1.5} aria-hidden="true" />
            加入倒计时
          </Button>
        </form>
      ) : null}

      <BottomSheet
        open={Boolean(celebration)}
        title={celebration?.isBirthday ? "生日快乐 · 今日盛典" : "SHOWTIME · 今夜开演"}
        subtitle="星光祝福卡已为你展开"
        onClose={() => setCelebration(null)}
        tier="nested"
        class="milestone-celebration-sheet"
      >
        {celebration ? (
          <div class="milestone-celebration">
            <span class="milestone-celebration-mark" aria-hidden="true">
              <Sparkles size={30} strokeWidth={1.4} />
            </span>
            <strong>{celebration.title}</strong>
            <p>
              {idol
                ? `${idol.fandomName} 把今晚的灯海调成了最亮的颜色。愿每一次相见都值得被记住。`
                : "愿今晚的星光照亮每一段等待，也照亮你的追剧夜。"}
            </p>
            <span class="milestone-celebration-date numeric">{celebration.dateText}</span>
            <Button variant="foil" block onClick={() => setCelebration(null)}>
              收下这份星光祝福
            </Button>
          </div>
        ) : null}
      </BottomSheet>
    </section>
  );
}
