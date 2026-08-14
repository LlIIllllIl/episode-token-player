export function createUpdateAnnouncementTemplate() {
  return `
    <div id="updateAnnouncement" class="update-announcement" hidden>
      <section
        class="update-announcement-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="updateAnnouncementTitle"
        aria-describedby="updateAnnouncementSummary"
      >
        <button
          id="updateAnnouncementClose"
          class="update-announcement-close"
          type="button"
          aria-label="关闭更新公告"
          title="关闭"
        >×</button>
        <p id="updateAnnouncementLabel" class="update-announcement-label"></p>
        <h2 id="updateAnnouncementTitle"></h2>
        <p id="updateAnnouncementSummary" class="update-announcement-summary"></p>
        <ul id="updateAnnouncementList" class="update-announcement-list"></ul>
        <button id="updateAnnouncementConfirm" class="update-announcement-confirm" type="button">
          知道了
        </button>
      </section>
    </div>
  `;
}
