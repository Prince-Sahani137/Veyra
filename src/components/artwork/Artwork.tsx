import { useState } from "react";
import { ArtworkPlaceholder } from "@/components/artwork/ArtworkPlaceholder";
import { cn } from "@/utils/cn";

interface ArtworkProps { src?: string | null; alt: string; className?: string; imageClassName?: string; priority?: boolean; sizes?: string; }
export function Artwork({ src, alt, className, imageClassName, priority = false, sizes }: ArtworkProps) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return <div className={cn("relative overflow-hidden bg-raised", className)}>
    {src && failedSrc !== src ? <img key={src} src={src} alt={alt} sizes={sizes} loading={priority ? "eager" : "lazy"} decoding="async" draggable={false} onLoad={() => setLoadedSrc(src)} onError={() => setFailedSrc(src)} data-loaded={loadedSrc === src} className={cn("artwork-img h-full w-full object-cover", imageClassName)} /> : <ArtworkPlaceholder label={alt || undefined} />}
  </div>;
}
