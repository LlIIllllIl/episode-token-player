import type { CSSProperties } from "preact";

function blockStyle(width: string, height: string, radius?: string): CSSProperties {
  return {
    width,
    height,
    borderRadius: radius,
  };
}

export function SkeletonBlock({
  width = "100%",
  height = "14px",
  class: className = "",
}: {
  width?: string;
  height?: string;
  class?: string;
}) {
  return (
    <span
      class={`skeleton ${className}`.trim()}
      style={blockStyle(width, height)}
      aria-hidden="true"
    />
  );
}

export function SkeletonCard({
  lines = 3,
  class: className = "",
}: {
  lines?: number;
  class?: string;
}) {
  return (
    <div class={`skeleton-card ${className}`.trim()} aria-hidden="true">
      <SkeletonBlock width="38%" height="10px" />
      {Array.from({ length: lines }, (_, index) => (
        <SkeletonBlock key={index} width={index === lines - 1 ? "66%" : "100%"} height="12px" />
      ))}
    </div>
  );
}

export function SearchSkeletonList({ count = 4 }: { count?: number }) {
  return (
    <div class="list-stack" aria-hidden="true" aria-busy="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} class="skeleton-card" style={{ display: "flex", gap: "12px" }}>
          <span class="skeleton" style={{ flex: "0 0 64px", height: "92px" }} />
          <div style={{ flex: "1", display: "grid", gap: "8px", alignContent: "start" }}>
            <SkeletonBlock width="72%" height="14px" />
            <SkeletonBlock width="46%" height="11px" />
            <SkeletonBlock width="100%" height="11px" />
            <SkeletonBlock width="82%" height="11px" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function RailSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div class="scroll-row" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          class="skeleton"
          style={{ width: "132px", height: "84px", borderRadius: "16px" }}
        />
      ))}
    </div>
  );
}

export function EpisodeSkeletonGrid({ count = 10 }: { count?: number }) {
  return (
    <div
      style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: "8px" }}
      aria-hidden="true"
    >
      {Array.from({ length: count }, (_, index) => (
        <span key={index} class="skeleton" style={{ height: "42px", borderRadius: "8px" }} />
      ))}
    </div>
  );
}

export function FeedSkeletonList({ count = 3 }: { count?: number }) {
  return (
    <div class="list-stack" aria-hidden="true" aria-busy="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} class="skeleton-card" style={{ gap: "10px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <span class="skeleton" style={{ width: "34px", height: "34px", borderRadius: "50%" }} />
            <SkeletonBlock width="34%" height="12px" />
          </div>
          <SkeletonBlock width="100%" height="12px" />
          <SkeletonBlock width="88%" height="12px" />
          <span class="skeleton" style={{ width: "100%", height: "168px", borderRadius: "12px" }} />
        </div>
      ))}
    </div>
  );
}

export function LibrarySkeletonList({ count = 3 }: { count?: number }) {
  return (
    <div class="list-stack" aria-hidden="true" aria-busy="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} class="skeleton-card" style={{ display: "flex", gap: "12px" }}>
          <span class="skeleton" style={{ flex: "0 0 52px", height: "70px" }} />
          <div style={{ flex: "1", display: "grid", gap: "8px", alignContent: "center" }}>
            <SkeletonBlock width="62%" height="13px" />
            <SkeletonBlock width="38%" height="10px" />
            <SkeletonBlock width="86%" height="8px" />
          </div>
        </div>
      ))}
    </div>
  );
}
