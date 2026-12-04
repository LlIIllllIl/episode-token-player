import { confirmState, resolveConfirm } from "../../stores/ui";
import { BottomSheet } from "./BottomSheet";
import { Button } from "./Button";

export function ConfirmSheet() {
  const pending = confirmState.value;

  return (
    <BottomSheet
      open={pending.open}
      title={pending.title || "请确认"}
      tier="confirm"
      class="confirm-sheet"
      onClose={() => resolveConfirm(false)}
      closeLabel="取消并关闭"
      footer={
        <>
          <Button
            variant="ghost"
            block
            onClick={() => resolveConfirm(false)}
          >
            {pending.cancelLabel || "取消"}
          </Button>
          <Button
            variant={pending.danger ? "danger" : "primary"}
            block
            onClick={() => resolveConfirm(true)}
          >
            {pending.confirmLabel || "确认"}
          </Button>
        </>
      }
    >
      <p class="confirm-copy" role="alert">{pending.message}</p>
    </BottomSheet>
  );
}
