import type { LucideIcon } from "lucide-react";

import { GlassPanel } from "@/components/common/GlassPanel";

interface PagePlaceholderProps {
  eyebrow: string;
  title: string;
  description: string;
  features: string[];
  icon: LucideIcon;
}

/**
 * A designed placeholder for screens that arrive in a later milestone. It is
 * explicit about what is coming and when — no fake content, no dead controls.
 */
export function PagePlaceholder({
  eyebrow,
  title,
  description,
  features,
  icon: Icon,
}: PagePlaceholderProps) {
  return (
    <div className="pb-10">
      <header className="mb-10">
        <p className="text-[12px] text-ink-3">{eyebrow}</p>
        <h1 className="mt-2 font-display text-[52px] leading-[1.04] tracking-[-0.02em]">
          {title}
        </h1>
        <p className="mt-3 max-w-[560px] text-[14px] leading-relaxed text-ink-2">
          {description}
        </p>
      </header>

      <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
        <GlassPanel className="p-6">
          <p className="text-[12px] text-ink-3">Planned here</p>
          <ul className="mt-4 space-y-3">
            {features.map((feature) => (
              <li key={feature} className="flex items-start gap-3 text-[13.5px] text-ink-2">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                {feature}
              </li>
            ))}
          </ul>
        </GlassPanel>

        <div className="relative grid min-h-[220px] place-items-center overflow-hidden rounded-[16px] border border-line bg-raised/30">
          <div className="grid h-24 w-24 place-items-center rounded-[16px] border border-line bg-surface">
            <Icon size={34} strokeWidth={1.5} className="text-ink-2" aria-hidden />
          </div>
        </div>
      </div>
    </div>
  );
}
