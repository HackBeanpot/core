"use client";

import React, { useEffect, useRef } from "react";
import type { SceneId } from "./types";
import type { RestPoint } from "./usePagedScroll";

/**
 * The fade fills in from this scene's resting point to `FADE_TO`'s, then
 * stays for the rest of the page: past Team's snap the page scrolls freely
 * up into the FAQ and footer, under the header.
 */
const FADE_FROM: SceneId = "team";
const FADE_TO: SceneId = "faq";
/** Height of the fade below the top of the window; the header is ~92px. */
const FADE_HEIGHT_PX = 200;
/** The header's dark navy (its SM background), fading to clear. */
const FADE_BACKGROUND =
  "linear-gradient(to bottom, rgba(6, 8, 37, 0.7) 0%, rgba(6, 8, 37, 0.45) 45%, rgba(6, 8, 37, 0) 100%)";

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/**
 * A dark fade under the header that the page scrolls up into, once the user
 * scrolls on past Team. LG/MD only: on SM the stage isn't laid out
 * (`restPoints` is `null`) and the header has its own background.
 */
export function HeaderFade({
  restPoints,
}: {
  restPoints: () => RestPoint[] | null;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const rests = restPoints();
      const from = rests?.find((r) => r.id === FADE_FROM)?.px;
      const to = rests?.find((r) => r.id === FADE_TO)?.px;
      const t =
        from === undefined || to === undefined || to <= from
          ? 0
          : Math.min(1, Math.max(0, (window.scrollY - from) / (to - from)));
      el.style.opacity = String(smoothstep(t));
    };
    update();
    // Lenis scrolls the window itself, so its scroll events arrive here too.
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [restPoints]);

  return (
    <div
      ref={ref}
      aria-hidden
      // Under the header (z-50), over the page.
      className="pointer-events-none fixed inset-x-0 top-0 z-40 max-sm:hidden"
      style={{
        height: FADE_HEIGHT_PX,
        background: FADE_BACKGROUND,
        opacity: 0,
      }}
    />
  );
}
