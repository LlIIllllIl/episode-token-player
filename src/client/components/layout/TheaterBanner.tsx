import { useEffect, useState } from "preact/hooks";
import { pickTheaterScript, type TheaterScript } from "../../features/fanTheater";
import { authStatus } from "../../stores/auth";
import { fanStats, markTheaterSeen, quietMode } from "../../stores/fan";

export function TheaterBanner() {
  const auth = authStatus.value;
  const [script, setScript] = useState<TheaterScript>(() => pickTheaterScript(fanStats.value.theaterSeenIds));

  useEffect(() => {
    if (auth === "authenticated" && !quietMode.value) {
      markTheaterSeen(script.id);
    }
  }, [script.id, auth, quietMode.value]);

  if (auth !== "authenticated" || quietMode.value) {
    return null;
  }

  const handleNext = () => {
    const next = pickTheaterScript(fanStats.value.theaterSeenIds, script.id);
    markTheaterSeen(next.id);
    setScript(next);
  };

  return (
    <section class="theater-banner" aria-label="双宝舞台小剧场">
      <div class="theater-banner-lines">
        <p class="theater-line theater-line-sulong">
          <span class="theater-tag">素龙</span>
          <span>{script.sulong}</span>
        </p>
        <p class="theater-line theater-line-pangbao">
          <span class="theater-tag">胖宝</span>
          <span>{script.pangbao}</span>
        </p>
      </div>
      <button type="button" class="theater-next" onClick={handleNext} aria-label="换一段双宝相声">
        换一段 ↻
      </button>
    </section>
  );
}
