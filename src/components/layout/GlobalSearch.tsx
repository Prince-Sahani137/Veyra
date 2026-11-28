import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { SearchInput } from "@/components/search/SearchInput";

/** Compact global search in the title bar; `/` focuses it from anywhere. */
export function GlobalSearch() {
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (location.pathname !== "/search") return;
    const query = new URLSearchParams(location.search).get("q");
    if (query !== null) setValue(query);
  }, [location]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      input.current?.focus();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <SearchInput
      ref={input}
      value={value}
      onChange={setValue}
      onSubmit={() => {
        const query = value.trim();
        if (query) navigate(`/search?q=${encodeURIComponent(query)}`);
      }}
      placeholder="Search"
      className="hidden w-[240px] sm:flex"
    />
  );
}
