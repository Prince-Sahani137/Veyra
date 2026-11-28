import { Users } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function ArtistsPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 3 · Local music"
      title="Artists"
      description="Everyone in your library, grouped from tags rather than guessed from filenames."
      icon={Users}
      features={[
        "Artist pages with popular tracks and albums",
        "Related artists when a provider supplies them",
        "Portrait artwork with a graceful fallback",
      ]}
    />
  );
}
