import { Users } from "lucide-react";

import { PagePlaceholder } from "@/components/common/PagePlaceholder";

export function ArtistPage() {
  return (
    <PagePlaceholder
      eyebrow="Milestone 2 · Interface"
      title="Artist"
      description="A portrait, the tracks people actually play, and everything else they released."
      icon={Users}
      features={[
        "Popular tracks and full discography",
        "Albums, singles and appearances",
        "Related artists when a provider supplies them",
      ]}
    />
  );
}
