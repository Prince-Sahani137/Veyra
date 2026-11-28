import { Compass } from "lucide-react";
import { Link } from "react-router-dom";

import { EmptyState } from "@/components/common/EmptyState";

export function NotFoundPage() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <div className="w-full max-w-[560px]">
        <p className="mb-4 text-center font-display text-[76px] leading-none text-ink-3/25" aria-hidden>
          404
        </p>
        <EmptyState
          icon={Compass}
          title="This page does not exist"
          description="The link may be out of date, or the screen moved somewhere else. Everything else is still where you left it."
          action={
            <Link
              to="/"
              className="inline-flex h-8 items-center rounded-full bg-accent px-4 text-[12px] font-medium text-on-accent transition-colors hover:bg-accent-hover"
            >
              Back to Home
            </Link>
          }
        />
      </div>
    </div>
  );
}
