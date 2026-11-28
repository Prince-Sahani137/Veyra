import { useEffect, useState } from "react";

import { ArtworkPlaceholder } from "@/components/artwork/ArtworkPlaceholder";
import { cn } from "@/utils/cn";

interface ArtworkProps {
  src?: string | null;
  /** Empty string for decorative covers that sit next to their own title. */
  alt: string;
  className?: string;
  imageClassName?: string;
  /** Above-the-fold artwork skips lazy loading. */
  priority?: boolean;
  sizes?: string;
}

/**
 * Artwork with lazy loading, a fixed aspect box (no layout shift) and a neutral
 * fallback when the image is missing or fails.
 */
export function Artwork({
  src,
  alt,
  className,
  imageClassName,
  priority = false,
  sizes,
}: ArtworkProps) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    setStatus("loading");
  }, [src]);

  return (
    <div className={cn("relative overflow-hidden bg-raised", className)}>
      {src && status !== "error" ? (
        <img
          src={src}
          alt={alt}
          sizes={sizes}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          onLoad={() => setStatus("ready")}
          onError={() => setStatus("error")}
          data-loaded={status === "ready"}
          className={cn("artwork-img h-full w-full object-cover", imageClassName)}
        />
      ) : (
        <ArtworkPlaceholder label={alt || undefined} />
      )}
    </div>
  );
}
