import { useEffect, useRef } from "react";

import { Button } from "@/components/common/Button";

interface LoadMoreProps {
  hasMore: boolean;
  loading?: boolean;
  onLoadMore: () => void;
  label?: string;
}

/** Loads the next page on demand, and automatically as its sentinel nears the scroll viewport. */
export function LoadMore({ hasMore, loading = false, onLoadMore, label = "Load more" }: LoadMoreProps) {
  const sentinel = useRef<HTMLDivElement>(null);
  const callback = useRef(onLoadMore);

  useEffect(() => {
    callback.current = onLoadMore;
  }, [onLoadMore]);

  useEffect(() => {
    if (!hasMore || loading || typeof IntersectionObserver === "undefined") return;
    const node = sentinel.current;
    if (!node) return;
    const root = document.getElementById("main-scroll");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) callback.current();
      },
      { root: root && root.clientHeight > 0 ? root : null, rootMargin: "360px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loading]);

  if (!hasMore) return null;
  return (
    <div ref={sentinel} className="flex justify-center py-6">
      <Button size="sm" variant="ghost" disabled={loading} onClick={onLoadMore}>
        {loading ? "Loading…" : label}
      </Button>
    </div>
  );
}
