import { Disc3 } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function AlbumsPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 3 · Local music"
      title="Albums"
      description="Your collection by record, with artwork large enough to matter."
      icon={Disc3}
      features={[
        "Grid and list views with sort controls",
        "Album detail with full track listing",
        "Artwork cached and downscaled locally",
      ]}
    />
  );
}
