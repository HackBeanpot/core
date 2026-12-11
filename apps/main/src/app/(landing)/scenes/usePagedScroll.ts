import type Lenis from "lenis";
import type { VirtualScrollData } from "lenis";
import { useEffect } from "react";
import type { SceneId } from "./types";

/**
 * The paged run, from `PAGED_FROM`'s resting point to `PAGED_TO`'s.
 * Each new wheel gesture plays exactly one scene transition as a fixed glide,
 * and input during a glide is ignored.
 * It starts at the hero, so any scroll down in it plays the whole dive into
 * the museum and lands on About. After the run (into the FAQ), scrolling is
 * free.
 */
const PAGED_FROM: SceneId = "hero";
const PAGED_TO: SceneId = "team";

/** One page turn, whatever its scroll distance. */
const PAGE_SECONDS = 1.6;
/**
 * Turns that take longer, keyed by the scene the turn starts from going down
 * (and lands on going up). The hero's is the dive into the museum, ~410vh.
 */
const PAGE_SECONDS_FROM: Partial<Record<SceneId, number>> = { hero: 3.5 };
/**
 * Ease-in-out quart: eases out of the current screen, moves fast through the
 * middle, then settles into the next one.
 */
const PAGE_EASE = (t: number) =>
  t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2;

/** Scroll px either side of a resting point that still count as on it. */
const REST_SLACK_PX = 2;
/** Quiet time after a scroll with no wheel input (scrollbar, touch) before it pages on. */
const SETTLE_IDLE_MS = 160;

/**
 * Telling a new wheel gesture from the momentum of the last one once a page
 * turn starts: momentum only decays, so input counts as new after a pause of
 * `GESTURE_GAP_MS`, a change of direction, or a delta clearly above the
 * smallest since (`GESTURE_RISE` times it, plus `GESTURE_RISE_PX`).
 */
const GESTURE_GAP_MS = 200;
const GESTURE_RISE = 1.5;
const GESTURE_RISE_PX = 4;
/**
 * A wheel gesture's axis is decided once, from its first `AXIS_DECIDE_PX` of
 * movement, and holds until a `GESTURE_GAP_MS` pause (as browsers latch a
 * scroll to one axis). Per event, a sideways trackpad swipe isn't sideways:
 * its first events and its momentum's last ones are often mostly vertical
 * jitter, which would turn a page. Vertical needs `AXIS_Y_BIAS` times the
 * sideways movement: a swipe that is only a bit off sideways stays sideways.
 */
const AXIS_DECIDE_PX = 24;
const AXIS_Y_BIAS = 1.5;

/** Keys that turn a page, and which way. Shift+Space goes up. */
const PAGE_KEYS: Record<string, 1 | -1> = {
  ArrowDown: 1,
  PageDown: 1,
  " ": 1,
  ArrowUp: -1,
  PageUp: -1,
};
/** Focus targets that keep their own keys (typing, pressing a button). */
const OWNS_KEYS =
  "input, textarea, select, button, a[href], [contenteditable], [role='button']";

/** A scene's resting point, in scroll px. */
export interface RestPoint {
  id: SceneId;
  px: number;
}

type Dir = 1 | -1;

/** The innermost element under a wheel event that can scroll sideways. */
function horizontalScroller(event: Event): HTMLElement | undefined {
  for (const node of event.composedPath()) {
    if (!(node instanceof HTMLElement)) continue;
    if (node === document.body || node === document.documentElement) break;
    const { overflowX } = getComputedStyle(node);
    if (
      (overflowX === "auto" || overflowX === "scroll") &&
      node.scrollWidth > node.clientWidth
    )
      return node;
  }
  return undefined;
}

/** Lenis' opt-out attributes for wheel scrolling (see its `prevent` option). */
function lenisPrevented(node: EventTarget) {
  return (
    node instanceof HTMLElement &&
    (node.hasAttribute("data-lenis-prevent") ||
      node.hasAttribute("data-lenis-prevent-wheel") ||
      node.hasAttribute("data-lenis-prevent-vertical"))
  );
}

/**
 * Tracks whether wheel input is still the gesture (or its momentum) that
 * turned the last page. See `GESTURE_GAP_MS`.
 */
type Axis = "x" | "y";

/** Latches each wheel gesture to one axis. See `AXIS_DECIDE_PX`. */
function createAxisLatch() {
  let axis: Axis | null = null;
  let sumX = 0;
  let sumY = 0;
  let netY = 0;
  let lastWheel = -Infinity;
  return {
    /** The gesture's axis, or `null` while it's still too small to tell. */
    update(timeStamp: number, deltaX: number, deltaY: number) {
      if (timeStamp - lastWheel > GESTURE_GAP_MS) {
        axis = null;
        sumX = sumY = netY = 0;
      }
      lastWheel = timeStamp;
      if (axis) return axis;
      sumX += Math.abs(deltaX);
      sumY += Math.abs(deltaY);
      netY += deltaY;
      if (sumX + sumY < AXIS_DECIDE_PX) return null;
      axis = sumY > sumX * AXIS_Y_BIAS ? "y" : "x";
      return axis;
    },
    /**
     * For a gesture that ended too small to latch: its vertical movement
     * (signed px) if it leaned vertical, else 0.
     */
    smallVertical() {
      return axis === null && sumY > sumX * AXIS_Y_BIAS ? netY : 0;
    },
  };
}

function createGestureTracker() {
  let spent = false;
  let spentMin = Infinity;
  let spentDir = 0;
  let lastWheel = -Infinity;
  return {
    /** A page turn started in `dir`: input from here on is spent until a new gesture. */
    turned(dir: Dir) {
      spent = true;
      spentMin = Infinity;
      spentDir = dir;
    },
    /**
     * Input during a turn: swallowed whole, a swipe's wind-up included, so
     * the rise is measured from its latest delta, not its smallest.
     */
    duringTurn(timeStamp: number, delta: number) {
      lastWheel = timeStamp;
      spentDir = Math.sign(delta);
      spentMin = Math.abs(delta);
    },
    /** Whether this input starts a new gesture. */
    isNew(timeStamp: number, delta: number) {
      const gap = timeStamp - lastWheel;
      lastWheel = timeStamp;
      const size = Math.abs(delta);
      if (
        !spent ||
        gap > GESTURE_GAP_MS ||
        Math.sign(delta) !== spentDir ||
        size > spentMin * GESTURE_RISE + GESTURE_RISE_PX
      ) {
        spent = false;
        return true;
      }
      spentMin = Math.min(spentMin, size);
      return false;
    },
  };
}

/**
 * Pages through the run (`PAGED_FROM` to `PAGED_TO`), fullPage.js-style.
 * On a resting point, each new wheel gesture or page key glides to the next
 * or previous scene; wheel input during a glide (and the momentum after it)
 * is swallowed. Sideways swipes never turn a page. Down from the run's last
 * scene is a new gesture too, then scrolls freely. Scrolling that isn't wheel
 * (scrollbar, touch) is free, and pages on once it stops between scenes.
 *
 * Only with Lenis (none with reduced motion or on SM). `restPoints` returns
 * every scene's resting point in page order, or `null` before the stage is
 * laid out; it should be stable (memoised).
 */
export function usePagedScroll(
  lenis: Lenis | null,
  restPoints: () => RestPoint[] | null,
) {
  useEffect(() => {
    if (!lenis) return;

    /** The run's resting points, or `null` if there is no run to page. */
    const runRests = () => {
      const all = restPoints();
      if (!all) return null;
      const from = all.findIndex((r) => r.id === PAGED_FROM);
      const to = all.findIndex((r) => r.id === PAGED_TO);
      return from < 0 || to <= from ? null : all.slice(from, to + 1);
    };
    const inRun = (rs: RestPoint[], px: number) =>
      px >= rs[0]!.px - REST_SLACK_PX &&
      px <= rs[rs.length - 1]!.px + REST_SLACK_PX;
    const onRest = (rs: RestPoint[], px: number) =>
      rs.some((r) => Math.abs(r.px - px) <= REST_SLACK_PX);
    /** The rest after (`dir` 1) or before (-1) `px`, or none past the run's ends. */
    const restFrom = (rs: RestPoint[], px: number, dir: Dir) =>
      dir === 1
        ? rs.find((r) => r.px > px + REST_SLACK_PX)
        : rs.findLast((r) => r.px < px - REST_SLACK_PX);

    const gesture = createGestureTracker();
    const axisLatch = createAxisLatch();
    let paging = false;
    /**
     * Whether a page turn is still running. Lenis replaces a running glide
     * (e.g. with a nav link's jump) without calling its `onComplete`, so
     * `paging` alone could stick; a turn only runs while Lenis is gliding.
     */
    const isPaging = () => (paging &&= lenis.isScrolling === "smooth");

    const pageTo = (rs: RestPoint[], target: RestPoint) => {
      const px = lenis.targetScroll;
      const dir: Dir = target.px > px ? 1 : -1;
      // The turn's upper scene: where it starts going down, lands going up.
      const upper = dir === 1 ? restFrom(rs, target.px, -1) : target;
      paging = true;
      gesture.turned(dir);
      lenis.scrollTo(target.px, {
        duration: (upper && PAGE_SECONDS_FROM[upper.id]) ?? PAGE_SECONDS,
        easing: PAGE_EASE,
        force: true,
        onComplete: () => {
          paging = false;
        },
      });
    };

    // Lenis' `virtualScroll` hook: returning false skips Lenis' own handling,
    // its preventDefault included, so `swallow` does that here.
    const onVirtualScroll = ({ event, deltaX, deltaY }: VirtualScrollData) => {
      if (!(event instanceof WheelEvent) || event.ctrlKey) return true;
      // Opted out of smooth scrolling (e.g. a scrollable panel): Lenis'
      // own checks, which this hook runs before, leave it alone.
      if (event.composedPath().some(lenisPrevented)) return true;
      const axis = axisLatch.update(event.timeStamp, deltaX, deltaY);
      const swallow = () => {
        if (event.cancelable) event.preventDefault();
        return false;
      };
      const rs = runRests();
      if (!rs) return true;
      // Where the scroll is heading (mid-coast, ahead of where it is).
      const px = lenis.targetScroll;

      // Only a vertical gesture turns a page. In the run, a sideways one
      // (e.g. on Team's strip) only scrolls the horizontal scroller under
      // it, if any, and one too small to tell yet does nothing.
      if (axis !== "y" || deltaY === 0) {
        if (!isPaging() && !inRun(rs, px)) return true;
        if (axis === null) {
          clearTimeout(smallTimer);
          smallTimer = setTimeout(onSmallGesture, GESTURE_GAP_MS + 1);
        }
        const scroller = axis === "x" && horizontalScroller(event);
        // Lenis' delta, normalised from lines or pages to px.
        if (scroller) scroller.scrollLeft += deltaX;
        return swallow();
      }
      if (isPaging()) {
        gesture.duringTurn(event.timeStamp, deltaY);
        return swallow();
      }
      const isNew = gesture.isNew(event.timeStamp, deltaY);
      const dir: Dir = deltaY > 0 ? 1 : -1;
      const first = rs[0]!;
      const last = rs[rs.length - 1]!;

      // Outside the run: free, but crossing into it lands on its end. Free
      // scrolling stops outside the slack, so it never rests just on an end.
      if (!inRun(rs, px)) {
        const crossing =
          dir === 1
            ? px < first.px && px + deltaY >= first.px - REST_SLACK_PX
            : px > last.px && px + deltaY <= last.px + REST_SLACK_PX;
        if (!crossing) return true;
        pageTo(rs, dir === 1 ? first : last);
        return swallow();
      }
      const next = restFrom(rs, px, dir);
      // Between scenes (e.g. after a scrollbar drag): go on this way.
      if (!onRest(rs, px)) {
        if (next) pageTo(rs, next);
        return swallow();
      }
      if (!isNew) return swallow();
      // Leaving the run: let this gesture scroll freely.
      if (!next) return true;
      pageTo(rs, next);
      return swallow();
    };

    // A gesture that ends before it latches an axis (a tiny nudge): if it
    // leaned vertical, it still turns the page, or scrolls on out of the run.
    let smallTimer: ReturnType<typeof setTimeout> | undefined;
    const onSmallGesture = () => {
      const deltaY = axisLatch.smallVertical();
      const rs = runRests();
      const px = lenis.targetScroll;
      if (!deltaY || isPaging() || !rs || !onRest(rs, px)) return;
      const next = restFrom(rs, px, deltaY > 0 ? 1 : -1);
      if (next) pageTo(rs, next);
      else lenis.scrollTo(px + deltaY);
    };

    const onKey = (event: KeyboardEvent) => {
      let dir = PAGE_KEYS[event.key];
      if (!dir || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === " " && event.shiftKey) dir = -1;
      if (event.target instanceof Element && event.target.closest(OWNS_KEYS))
        return;
      const rs = runRests();
      const px = lenis.targetScroll;
      if (!rs || !inRun(rs, px)) return;
      const next = restFrom(rs, px, dir);
      if (!next) return;
      event.preventDefault();
      // A held key turns one page, not one per repeat.
      if (!event.repeat && !isPaging()) pageTo(rs, next);
    };

    // Anything else that scrolls (scrollbar, touch): once the scroll stops
    // between two scenes, glide on the way it was going.
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        if (lenis.isScrolling || isPaging()) return;
        const rs = runRests();
        const px = lenis.scroll;
        if (!rs || !inRun(rs, px) || onRest(rs, px)) return;
        const next = restFrom(rs, px, lenis.direction === -1 ? -1 : 1);
        if (next) pageTo(rs, next);
      }, SETTLE_IDLE_MS);
    };

    // Lenis reads `options.virtualScroll` on every input, so it can be set
    // after construction; SmoothScroll leaves it unset.
    const prevHook = lenis.options.virtualScroll;
    lenis.options.virtualScroll = onVirtualScroll;
    window.addEventListener("keydown", onKey);
    const offScroll = lenis.on("scroll", onScroll);
    return () => {
      clearTimeout(settleTimer);
      clearTimeout(smallTimer);
      lenis.options.virtualScroll = prevHook;
      window.removeEventListener("keydown", onKey);
      offScroll();
    };
  }, [lenis, restPoints]);
}
