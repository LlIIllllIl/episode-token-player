import "../../styles/library.css";
import { closeTicketPreview, ticketPreview } from "../../stores/journal";
import { BottomSheet } from "../primitives/BottomSheet";
import { Button } from "../primitives/Button";

export function TicketPreviewSheet() {
  const preview = ticketPreview.value;

  return (
    <BottomSheet
      open={Boolean(preview)}
      title="长按保存票根"
      onClose={closeTicketPreview}
      tier="nested"
      tall
    >
      {preview ? (
        <div class="ticket-preview">
          <img
            class="ticket-preview-image"
            src={preview.dataUrl}
            alt="纪念票根海报，长按可保存到相册"
            width={750}
            height={1334}
            decoding="async"
          />
          <Button variant="ghost" block onClick={closeTicketPreview}>
            完成
          </Button>
        </div>
      ) : null}
    </BottomSheet>
  );
}
