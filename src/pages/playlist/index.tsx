import { ListMusic } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function PlaylistPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 2 · Interface"
      title="Playlist"
      description="Mosaic artwork, inline rename and drag-to-reorder that persists in a single transaction."
      icon={ListMusic}
      features={[
        "Editable title and description",
        "Drag reorder with undo",
        "Play, shuffle and export",
      ]}
    />
  );
}
