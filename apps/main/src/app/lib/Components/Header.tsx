"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import clsx from "clsx";
import type { SceneId } from "../../(landing)/scenes/types";
import type { RestPoint } from "../../(landing)/scenes/usePagedScroll";
import { site } from "../content/site";
import { Button } from "./museum";
import MobileMenu from "./MobileMenu";
import {
  headerTabs,
  showApplicationsClosed,
  type HeaderTab,
} from "./navigation";

/** Apply button: links to the portal, or falls back to the closed alert. */
const ApplyButton = () =>
  site.applicationUrl ? (
    <Button variant="gold" href={site.applicationUrl} external>
      Apply
    </Button>
  ) : (
    <Button variant="gold" onClick={showApplicationsClosed}>
      Apply
    </Button>
  );

const HeaderButtons = () => (
  <div className="flex items-center gap-3">
    <Button variant="ghost" href={site.sponsorUsHref} external>
      Sponsor us
    </Button>
    <ApplyButton />
  </div>
);

// Figma "Tab" (5346:5992): the underline is a hand-drawn stroke sitting 3px
// above the bottom of the tab. With `sliding`, the active underline is the
// nav's shared `ScrollUnderline` instead of the tab's own.
const Tab = ({
  label,
  id,
  active,
  sliding,
}: HeaderTab & { active: boolean; sliding: boolean }) => (
  <a
    href={`#${id}`}
    aria-current={active ? "true" : undefined}
    className="group flex flex-col items-center justify-center gap-1 rounded-sm pt-1 font-gothic text-xl uppercase leading-normal whitespace-nowrap text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
  >
    {label}
    <span aria-hidden data-tab={id} className="relative h-0 w-full">
      {!(active && sliding) && (
        <Image
          src={
            active
              ? "/header/tab-underline.svg"
              : "/header/tab-underline-hover.svg"
          }
          alt=""
          width={34}
          height={3}
          className={clsx(
            "absolute inset-x-0 -top-[3px] h-[3px] w-full max-w-none transition-opacity",
            active ? "opacity-100" : "opacity-0 group-hover:opacity-100",
          )}
        />
      )}
    </span>
  </a>
);

/**
 * Moves one underline across the tabs in step with the scroll: between two
 * scenes' resting points, it sits the same fraction of the way between their
 * tabs (position and width). Before the first tabbed scene (the hero) it
 * holds on the first tab; past the last (FAQ), on the last. Writes styles
 * directly, so scrolling doesn't re-render the header.
 */
function useScrollUnderline(
  nav: React.RefObject<HTMLElement>,
  bar: React.RefObject<HTMLElement>,
  restPoints: (() => RestPoint[] | null) | undefined,
) {
  useEffect(() => {
    const navEl = nav.current;
    const barEl = bar.current;
    if (!restPoints || !navEl || !barEl) return;

    /** Each tab's underline slot, relative to the nav. */
    let slots: { id: string; left: number; top: number; width: number }[] = [];
    const measure = () => {
      slots = Array.from(
        navEl.querySelectorAll<HTMLElement>("[data-tab]"),
        (el) => ({
          id: el.dataset.tab!,
          left: el.offsetLeft,
          top: el.offsetTop,
          width: el.offsetWidth,
        }),
      );
    };

    const update = () => {
      const stops =
        restPoints()?.flatMap((rest) => {
          const slot = slots.find((s) => s.id === rest.id);
          return slot ? [{ px: rest.px, ...slot }] : [];
        }) ?? [];
      if (!stops.length) {
        barEl.style.visibility = "hidden";
        return;
      }
      const y = window.scrollY;
      // The first stop below the scroll; the underline is between it and
      // the one before. Clamped to the first and last tabs.
      const next = stops.findIndex((s) => s.px > y);
      const a = stops[next === -1 ? stops.length - 1 : Math.max(0, next - 1)]!;
      const b = next > 0 ? stops[next]! : a;
      const t = b.px > a.px ? (y - a.px) / (b.px - a.px) : 0;
      const lerp = (p: number, q: number) => p + (q - p) * t;
      barEl.style.visibility = "visible";
      barEl.style.top = `${a.top - 3}px`;
      barEl.style.width = `${lerp(a.width, b.width)}px`;
      barEl.style.transform = `translateX(${lerp(a.left, b.left)}px)`;
    };

    // Tab widths shift with the nav's gap breakpoint and when fonts load.
    const observer = new ResizeObserver(() => {
      measure();
      update();
    });
    observer.observe(navEl);
    measure();
    update();
    // Lenis scrolls the window itself, so its scroll events arrive here too.
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", update);
    };
  }, [nav, bar, restPoints]);
}

type HeaderProps = {
  /** Tab to underline and mark `aria-current`. */
  activeSection?: SceneId;
  /**
   * The scroll stage's resting points (`useRestPoints()`). When given, the LG
   * underline slides between tabs with the scroll instead of jumping to the
   * active one.
   */
  restPoints?: () => RestPoint[] | null;
  /**
   * `false` fades the header out (opacity + translateY, 300ms) and disables
   * pointer events. The hero sets this; MS-401 wires it to scroll.
   */
  visible?: boolean;
  /**
   * `false` hides the logo below 640px while the header is over the page's
   * first screen. The landing page's SM hero has its MLH badge in the logo's
   * corner (SM hero `5615:22626` shows only the menu button); once the hero
   * scrolls away the logo comes back.
   */
  smLogo?: boolean;
};

/**
 * Site header.
 *
 * - LG (≥1280): logo, 8 section tabs, Sponsor Us + Apply
 * - MD (640–1279): logo, Sponsor Us + Apply, hamburger
 * - SM (<640): logo, hamburger
 *
 * The hamburger opens `MobileMenu`. The header is fixed at every size. On SM
 * (which scrolls normally) it's transparent over the first screen, then a
 * tinted, blurred bar so it stays readable over the sections below.
 */
/** True while the page is scrolled less than one screen (minus the bar). */
function useOverFirstScreen() {
  const [over, setOver] = useState(true);
  useEffect(() => {
    const update = () =>
      setOver(window.scrollY < window.innerHeight - HEADER_HEIGHT);
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return over;
}

/** Height of the SM bar (20px padding around the 40px menu button). */
const HEADER_HEIGHT = 80;

const Header = ({
  activeSection,
  restPoints,
  visible = true,
  smLogo = true,
}: HeaderProps) => {
  const [isMenuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const underlineRef = useRef<HTMLImageElement>(null);
  const sliding = Boolean(restPoints);
  useScrollUnderline(navRef, underlineRef, restPoints);

  // inert keeps the hidden header's links out of the tab order. Set it on the
  // DOM node because React 18 doesn't know the attribute.
  useEffect(() => {
    if (headerRef.current) headerRef.current.inert = !visible;
  }, [visible]);

  // SM: whether the bar still sits over the first screen (the hero).
  const overTop = useOverFirstScreen();

  // Restore focus on Esc/close, but not after a link click: focusing the
  // hamburger would scroll SM back to the top.
  const closeMenu = ({ restoreFocus }: { restoreFocus: boolean }) => {
    setMenuOpen(false);
    if (restoreFocus) menuButtonRef.current?.focus();
  };

  return (
    <header
      className={clsx(
        "fixed inset-x-0 top-0 z-50 w-full transition-[opacity,transform,background-color] duration-300 ease-out",
        !overTop && "max-sm:bg-[rgba(6,8,37,0.72)] max-sm:backdrop-blur-[8px]",
        !visible && "pointer-events-none -translate-y-2 opacity-0",
      )}
      ref={headerRef}
      aria-hidden={visible ? undefined : true}
    >
      <div className="flex items-center justify-between p-5 sm:py-4 xl:px-8 xl:py-5">
        <a
          href="#"
          aria-label="HackBeanpot home"
          className={clsx(
            "shrink-0 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white",
            "transition-[opacity,visibility] duration-300",
            !smLogo && overTop && "max-sm:invisible max-sm:opacity-0",
          )}
        >
          <Image
            src="/header/logo.png"
            alt=""
            width={163}
            height={52.395}
            priority
            className="h-[52.395px] w-[163px] object-cover hidden sm:block"
          />
          {/* SM uses the Mobile Menu navbar logo (5847:800) */}
          <span className="flex items-center gap-2 font-gothic text-[28px] leading-normal text-white sm:hidden">
            <Image
              src="/header/mobile-menu/logo-mark.svg"
              alt=""
              width={28}
              height={28}
              priority
            />
            HackBeanpot
          </span>
        </a>

        <nav
          ref={navRef}
          aria-label="Sections"
          className="relative hidden items-center justify-end gap-9 [@media(max-width:1399px)]:gap-6 xl:flex"
        >
          {headerTabs.map((tab) => (
            <Tab
              key={tab.id}
              {...tab}
              active={activeSection === tab.id}
              sliding={sliding}
            />
          ))}
          {sliding && (
            // Placed by `useScrollUnderline`; hidden until it measures.
            <Image
              ref={underlineRef}
              src="/header/tab-underline.svg"
              alt=""
              aria-hidden
              width={34}
              height={3}
              className={clsx(
                "pointer-events-none invisible absolute left-0 top-0 h-[3px] max-w-none",
                // No tab is active on the hero.
                !headerTabs.some((t) => t.id === activeSection) && "opacity-0",
              )}
            />
          )}
          <HeaderButtons />
        </nav>

        <div className="flex items-center gap-5 xl:hidden">
          <div className="hidden sm:block">
            <HeaderButtons />
          </div>
          <button
            ref={menuButtonRef}
            type="button"
            aria-label="Open menu"
            aria-expanded={isMenuOpen}
            aria-controls="mobile-menu"
            onClick={() => setMenuOpen(true)}
            // 40px hit area around the 25.8×19.2 icon without changing spacing
            className="-mx-[7px] flex size-10 items-center justify-center rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
          >
            <Image
              src="/header/menu.svg"
              alt=""
              width={25.8333}
              height={19.1667}
            />
          </button>
        </div>
      </div>

      {/* Portaled out of the header: its SM backdrop-filter (once scrolled
          past the first screen) makes it the containing block for fixed
          children, which would shrink the full-screen menu to the bar. */}
      {isMenuOpen &&
        createPortal(
          <MobileMenu
            id="mobile-menu"
            activeSection={activeSection}
            onClose={closeMenu}
          />,
          document.body,
        )}
    </header>
  );
};

export default Header;
