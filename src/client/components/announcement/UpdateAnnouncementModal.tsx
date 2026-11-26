import { useEffect, useRef } from "preact/hooks";
import { announcement, dismissAnnouncement } from "../../stores/auth";

export function UpdateAnnouncementModal() {
  const current = announcement.value;
  const confirmRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!current) {
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => {
      confirmRef.current?.focus({ preventScroll: true });
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        dismissAnnouncement();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [current]);

  if (!current) {
    return null;
  }

  return (
    <div
      id="updateAnnouncement"
      class="update-announcement-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          dismissAnnouncement();
        }
      }}
    >
      <section
        class="update-announcement-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="updateAnnouncementTitle"
        aria-describedby="updateAnnouncementSummary"
      >
        <button
          id="updateAnnouncementClose"
          class="btn btn-icon sheet-close"
          type="button"
          aria-label="关闭更新公告"
          title="关闭"
          style={{
            position: "absolute",
            top: "12px",
            right: "12px",
            color: "var(--ink-strong)",
            borderColor: "var(--border-subtle)",
          }}
          onClick={dismissAnnouncement}
        >
          ×
        </button>
        <p id="updateAnnouncementLabel" class="update-announcement-label">
          {current.label || "更新公告"}
        </p>
        <h2 id="updateAnnouncementTitle">{current.title}</h2>
        <p id="updateAnnouncementSummary" class="update-announcement-summary">
          {current.summary}
        </p>
        {current.items.length > 0 ? (
          <ul id="updateAnnouncementList" class="update-announcement-list">
            {current.items.map((item, idx) => (
              <li key={idx}>{item}</li>
            ))}
          </ul>
        ) : null}
        <button
          ref={confirmRef}
          id="updateAnnouncementConfirm"
          class="btn btn-primary"
          type="button"
          style={{ width: "100%" }}
          onClick={dismissAnnouncement}
        >
          知道了
        </button>
      </section>
    </div>
  );
}
