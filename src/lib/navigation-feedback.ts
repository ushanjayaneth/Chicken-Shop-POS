import {useLayoutEffect, useRef} from 'react';
import type {Page} from '../../shared/types';
import '../styles/navigation-feedback.css';

export function reducedMotion() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function lightweightMotion() {
  const memory = (navigator as Navigator & {deviceMemory?: number}).deviceMemory;
  return (memory !== undefined && memory <= 2) || matchMedia('(pointer: coarse)').matches;
}

export function useNavigationFeedback(page: Page | null) {
  const nav = useRef<HTMLElement>(null);
  const highlight = useRef<HTMLSpanElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const movement = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const list = nav.current, marker = highlight.current;
    if (!list || !marker) {
      previous.current = null;
      return;
    }

    const active = list.querySelector<HTMLElement>('[aria-current="page"]');
    const old = previous.current;
    previous.current = active;
    if (!active || !old || old === active || reducedMotion()) return;

    // Touch and memory-constrained devices skip the moving overlay and its
    // geometry reads. The active button changes in the same paint as the route.
    if (lightweightMotion()) return;
    const from = (movement.current ? marker : old).getBoundingClientRect();
    movement.current?.cancel();
    movement.current = null;
    marker.hidden = true;
    if (!marker.animate) return;

    const area = list.getBoundingClientRect();
    const to = active.getBoundingClientRect();
    if (!from.width || !to.width || from.bottom <= area.top || from.top >= area.bottom ||
        to.bottom <= area.top || to.top >= area.bottom) return;

    const style = getComputedStyle(active);
    Object.assign(marker.style, {
      left: `${to.left - area.left + list.scrollLeft}px`,
      top: `${to.top - area.top + list.scrollTop}px`,
      width: `${to.width}px`,
      height: `${to.height}px`,
      background: style.background,
      border: style.border,
      borderRadius: style.borderRadius,
    });
    marker.hidden = false;
    const animation = marker.animate([
      {transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)`, opacity: .75},
      {transform: 'translate(0, 0)', opacity: .4, offset: .8},
      {transform: 'translate(0, 0)', opacity: 0},
    ], {duration: 420, easing: 'cubic-bezier(.22, 1, .36, 1)'});
    movement.current = animation;
    animation.onfinish = () => {
      if (movement.current !== animation) return;
      movement.current = null;
      marker.hidden = true;
    };
  }, [page]);

  return {nav, highlight};
}
