export function SearchSkeletonList() {
  return (
    <ul class="result-list" aria-hidden="true">
      {[0, 1, 2, 3].map((item) => (
        <li key={item} class="result-item">
          <div class="result-cover skeleton-shimmer" />
          <div class="result-body">
            <div class="result-skeleton-lines skeleton-shimmer" />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function CollectionSkeletonList() {
  return (
    <div class="collection-list" aria-hidden="true">
      {[0, 1, 2].map((item) => (
        <div key={item} class="collection-placeholder skeleton-shimmer" />
      ))}
    </div>
  );
}

export function EpisodeSkeletonGrid() {
  return (
    <div class="episode-skeleton-grid" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((item) => (
        <div key={item} class="episode-skeleton skeleton-shimmer" />
      ))}
    </div>
  );
}
