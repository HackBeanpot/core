import { useCallback, useEffect, useRef, type RefObject } from "react";
import { gsap } from "../gsap";

/** How fast the strip drifts left, in artboard px per second. */
const DRIFT_UNITS_PER_SECOND = 18;
/**
 * After the user moves the strip (wheel, touch, arrows, keys), the drift
 * waits this long, then eases back up to speed over `RAMP_MS`.
 */
const RESUME_AFTER_MS = 2500;
const RAMP_MS = 1200;
/** Quiet time after a scroll before its position is wrapped back to the middle copies. */
const WRAP_IDLE_MS = 200;
/**
 * Mid-scroll, wrap at once outside these bounds (in periods). The track
 * holds 4 copies, and the drift transform can take up one, so a scroll past
 * ~2.6 periods (less a screen) would hit the end.
 */
const WRAP_NOW = { below: 0.25, above: 2.25 };
/** How often the drift checks whether the strip is visible (the stage hides off-screen scenes). */
const VISIBILITY_CHECK_MS = 250;

/**
 * An endless, slowly drifting strip. The content must repeat its items in
 * identical copies, each exactly one period wide, so that moving by one
 * period changes nothing on screen:
 *
 * - The drift is a transform on `contentRef`, wrapped modulo the period; a
 *   transform moves by sub-pixels, so the slow drift stays smooth.
 * - The user scrolls `trackRef` natively (wheel, touch, keys, `prev`/`next`).
 *   Once a scroll settles, its position is wrapped by one period into the
 *   middle copies, so it never reaches an end either way.
 *
 * `measurePeriod` returns the period in px (0 if not laid out);
 * `periodUnits` is the same in artboard px, to scale the drift speed.
 * `layoutKey` changes whenever the copies are re-laid out (new order, new
 * artboard), which recentres the strip. With `prefers-reduced-motion` the
 * strip is still endless but doesn't drift.
 */
export function useInfiniteStrip({
  trackRef,
  contentRef,
  measurePeriod,
  periodUnits,
  layoutKey,
}: {
  trackRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  measurePeriod: () => number;
  periodUnits: number;
  layoutKey: unknown;
}) {
  const lastInput = useRef(-Infinity);
  const markInput = useCallback(() => {
    lastInput.current = performance.now();
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    const content = contentRef.current;
    if (!track || !content) return;

    let period = measurePeriod();
    let drift = 0;
    // Start on the second copy, so there is room to scroll back too.
    track.scrollLeft = period;

    /** Our own `scrollLeft` writes, so their scroll events aren't taken as input. */
    let ownScroll = false;
    const setScroll = (px: number) => {
      // No change, no scroll event to swallow.
      if (Math.abs(track.scrollLeft - px) < 0.5) return;
      ownScroll = true;
      track.scrollLeft = px;
    };
    /** Move the scroll by whole periods to within half a period of the second copy. */
    const wrapScroll = () => {
      if (!period) return;
      const s = track.scrollLeft;
      const offset = (((s - period * 0.5) % period) + period) % period;
      setScroll(period * 0.5 + offset);
    };

    let wrapTimer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      if (ownScroll) {
        ownScroll = false;
        return;
      }
      markInput();
      clearTimeout(wrapTimer);
      // A long fling can near an end before it settles: wrap right away.
      const s = track.scrollLeft;
      if (
        period &&
        (s < period * WRAP_NOW.below || s > period * WRAP_NOW.above)
      )
        wrapScroll();
      else wrapTimer = setTimeout(wrapScroll, WRAP_IDLE_MS);
    };

    // A resize changes the period: keep the same spot, in proportion.
    const resize = new ResizeObserver(() => {
      const next = measurePeriod();
      if (!next || next === period) return;
      if (period) {
        drift = (drift / period) * next;
        setScroll((track.scrollLeft / period) * next);
      }
      period = next;
      wrapScroll();
    });
    resize.observe(content);

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let lastVisibilityCheck = -Infinity;
    const tick = (_time: number, deltaMs: number) => {
      const now = performance.now();
      if (now - lastVisibilityCheck > VISIBILITY_CHECK_MS) {
        lastVisibilityCheck = now;
        visible = getComputedStyle(track).visibility === "visible";
      }
      if (!visible || reduced.matches || !period) return;
      const idle = now - lastInput.current - RESUME_AFTER_MS;
      if (idle <= 0) return;
      const ramp = Math.min(1, idle / RAMP_MS);
      const pxPerMs = (DRIFT_UNITS_PER_SECOND * period) / periodUnits / 1000;
      drift = (drift + pxPerMs * ramp * Math.min(deltaMs, 100)) % period;
      content.style.transform = `translate3d(${-drift}px, 0, 0)`;
    };

    const inputs = ["wheel", "pointerdown", "touchstart", "keydown"] as const;
    inputs.forEach((type) =>
      track.addEventListener(type, markInput, { passive: true }),
    );
    track.addEventListener("scroll", onScroll, { passive: true });
    gsap.ticker.add(tick);
    return () => {
      gsap.ticker.remove(tick);
      clearTimeout(wrapTimer);
      resize.disconnect();
      inputs.forEach((type) => track.removeEventListener(type, markInput));
      track.removeEventListener("scroll", onScroll);
      content.style.transform = "";
    };
  }, [trackRef, contentRef, measurePeriod, periodUnits, layoutKey, markInput]);

  /** Scroll by one strip width; never at an end, so there's nothing to disable. */
  const page = useCallback(
    (dir: 1 | -1) => {
      const track = trackRef.current;
      if (!track) return;
      markInput();
      const reduced = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      track.scrollBy({
        left: dir * track.clientWidth,
        behavior: reduced ? "auto" : "smooth",
      });
    },
    [trackRef, markInput],
  );

  return { prev: () => page(-1), next: () => page(1) };
}
