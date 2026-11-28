import { ListMusic } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function PlaylistsPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 3 · Local music"
      title="Playlists"
      description="Collections that are yours: create, reorder, rename and keep them on disk."
      icon={ListMusic}
      features={[
        "Create, rename and delete playlists",
        "Drag to reorder, with transactional persistence",
        "Generated mosaic artwork from the first four tracks",
      ]}
    />
  );
}
