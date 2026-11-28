import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <div className="text-center">
        <p className="font-display text-[88px] leading-none text-ink-3/30">404</p>
        <h1 className="mt-2 font-display text-[34px] tracking-[-0.02em]">
          This page does not exist.
        </h1>
        <Link
          to="/"
          className="mt-6 inline-flex h-9 items-center rounded-lg border border-line bg-white/[0.05] px-4 text-[12.5px] text-ink transition-colors hover:bg-white/[0.08]"
        >
          Back to Home
        </Link>
      </div>
    </div>
  );
}
