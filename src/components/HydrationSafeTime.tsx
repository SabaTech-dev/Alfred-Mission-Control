"use client";

import { useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";

type Mode = "distance" | "datetime";

interface Props {
  date: string | Date;
  mode?: Mode;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Renders time text only after client mount. React error #418 (hydration
 * mismatch) occurs when SSR HTML embeds a time-relative string ("5 minutes
 * ago", toLocaleString) that no longer matches the client's first render.
 * Pre-mount (and on the server) this renders a stable placeholder, so
 * SSR markup and hydration markup are identical by construction.
 */
export function HydrationSafeTime({ date, mode = "distance", className, style }: Props) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const d = typeof date === "string" ? new Date(date) : date;
  if (!mounted || Number.isNaN(d.getTime())) {
    return (
      <span className={className} style={style}>
        —
      </span>
    );
  }

  const text =
    mode === "distance" ? formatDistanceToNow(d, { addSuffix: true }) : d.toLocaleString();

  return (
    <span className={className} style={style}>
      {text}
    </span>
  );
}

export default HydrationSafeTime;
