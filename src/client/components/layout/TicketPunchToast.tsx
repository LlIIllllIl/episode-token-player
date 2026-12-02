import { useEffect, useState } from "preact/hooks";
import { playFanSound } from "../../features/fanSound";
import { dismissTicketPunch, ticketPunch } from "../../stores/fan";
import { showToast } from "../../stores/toast";

function prefersReducedMotion(): boolean {
  try {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  } catch {
    return false;
  }
}

export function TicketPunchToast() {
  const punch = ticketPunch.value;
  const [reduced] = useState(prefersReducedMotion);

  useEffect(() => {
    if (!punch) {
      return undefined;
    }
    void playFanSound("ticket_tear");
    if (reduced) {
      showToast(`${punch.nickname}，${punch.seat} · 入场成功`, "ok", { durationMs: 1600 });
      dismissTicketPunch();
      return undefined;
    }
    const timer = window.setTimeout(dismissTicketPunch, 950);
    return () => window.clearTimeout(timer);
  }, [punch?.date, punch?.seat, punch?.nickname, reduced]);

  if (!punch || reduced) {
    return null;
  }

  return (
    <div class="ticket-punch-toast" aria-live="polite">
      <button
        type="button"
        class="ticket-punch-card"
        aria-label="收好检票副券"
        onClick={dismissTicketPunch}
      >
        <span class="ticket-punch-main">
          <span class="ticket-punch-kicker">今日入场 · {punch.date}</span>
          <strong class="ticket-punch-name">{punch.nickname}</strong>
          <span class="ticket-punch-seat">{punch.seat}</span>
        </span>
        <span class="ticket-punch-stub" aria-hidden="true">
          <span>ADMIT</span>
          <span>0917</span>
        </span>
      </button>
    </div>
  );
}
