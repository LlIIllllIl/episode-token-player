import { closeTicketPreview, ticketPreview } from "../../stores/fanJournal";
import { BottomSheet } from "../primitives/BottomSheet";

export function TicketPreviewSheet() {
  const preview = ticketPreview.value;

  return (
    <BottomSheet
      id="ticketPreviewSheet"
      open={Boolean(preview)}
      title="纪念票根"
      accent="pink"
      size="lg"
      onClose={closeTicketPreview}
    >
      {preview ? (
        <div class="ticket-preview">
          <img class="ticket-preview-image" src={preview.dataUrl} alt="纪念票根预览" />
          <p class="ticket-preview-hint">长按上方图片保存到相册</p>
          <p class="ticket-preview-note">{preview.fileName}</p>
          <button type="button" class="btn btn-ghost ticket-preview-close" onClick={closeTicketPreview}>
            收好，回到手账
          </button>
        </div>
      ) : null}
    </BottomSheet>
  );
}
