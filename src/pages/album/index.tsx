import { Disc3 } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function AlbumPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 2 · Interface"
      title="Album"
      description="Large artwork, release details and a track list that starts playing exactly where you click."
      icon={Disc3}
      features={[
        "Hero artwork with dynamic accent extraction",
        "Track list with per-track actions",
        "Play, shuffle and add to library",
      ]}
    />
  );
}
