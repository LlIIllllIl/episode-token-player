import { computed } from "@preact/signals";
import { aiChatEnabled, authStatus } from "../../stores/auth";
import { quietMode } from "../../stores/era";
import { primaryIdol } from "../../stores/idols";
import { route } from "../../stores/router";
import { activeSheet, openSheet } from "../../stores/sheets";
import { hasOpenSheet } from "../primitives/BottomSheet";
import { StarlightMark } from "../icons";

const visible = computed(() => (
  authStatus.value === "authenticated"
  && aiChatEnabled.value
  && !quietMode.value
  && route.value !== "play"
  && activeSheet.value === null
  && !hasOpenSheet.value
));

export function FloatingCompanionOrb() {
  if (!visible.value) {
    return null;
  }

  const idol = primaryIdol.value;
  const mascotSrc = idol.mascotAvatarUrl;

  return (
    <button
      type="button"
      class="companion-orb"
      aria-label={`呼叫 AI 应援搭子 · ${idol.mascotName}`}
      title={`呼叫 ${idol.mascotName}`}
      onClick={() => openSheet("chat")}
    >
      {mascotSrc ? (
        <img
          class="orb-mascot"
          src={mascotSrc}
          alt=""
          width={38}
          height={38}
          loading="lazy"
          decoding="async"
          draggable={false}
        />
      ) : (
        <StarlightMark size={24} />
      )}
      <span class="orb-status" aria-hidden="true" />
    </button>
  );
}
