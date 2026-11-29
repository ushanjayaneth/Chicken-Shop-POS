import {useLayoutEffect, useRef} from 'react';
import type {Page} from '../../shared/types';
import '../styles/navigation-feedback.css';

let context: AudioContext | undefined;
let lastTap = -Infinity;

export function playNavigationTap() {
  if (!window.AudioContext || performance.now() - lastTap < 55) return;
  try {
    const audio = context ??= new AudioContext();
    lastTap = performance.now();
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
    const start = audio.currentTime;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(760, start);
    tone.frequency.exponentialRampToValueAtTime(420, start + .046);
    volume.gain.setValueAtTime(.001, start);
    volume.gain.linearRampToValueAtTime(.052, start + .006);
    volume.gain.exponentialRampToValueAtTime(.001, start + .054);
    tone.connect(volume);
    volume.connect(audio.destination);
    tone.addEventListener('ended', () => {tone.disconnect(); volume.disconnect();}, {once: true});
    tone.start(start);
    tone.stop(start + .058);
  } catch {
    // Audio feedback is optional and must never block navigation.
  }
}

export function useNavigationFeedback(page: Page | null) {
  const nav = useRef<HTMLElement>(null);
  const highlight = useRef<HTMLSpanElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const movement = useRef<Animation | null>(null);
  const reveal = useRef<Animation | null>(null);

  useLayoutEffect(() => {
    const list = nav.current, marker = highlight.current;
    if (!list || !marker) {previous.current = null; return;}
    const active = list.querySelector<HTMLElement>('[aria-current="page"]');
    const old = previous.current;
    previous.current = active;
    if (!old || old === active) return;

    const from = (movement.current ? marker : old).getBoundingClientRect();
    movement.current?.cancel();
    movement.current = null;
    marker.hidden = true;
    delete list.dataset.feedbackMoving;
    reveal.current?.cancel();
    reveal.current = null;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    reveal.current = workspace.current?.animate?.([{opacity: .72}, {opacity: 1}], {
      duration: 145, easing: 'ease-out',
    }) ?? null;
    if (!active || !marker.animate) return;

    const area = list.getBoundingClientRect();
    const to = active.getBoundingClientRect();
    if (area.right <= 0 || !from.width || from.bottom <= area.top || from.top >= area.bottom ||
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
      boxShadow: style.boxShadow,
    });
    marker.hidden = false;
    list.dataset.feedbackMoving = 'true';
    const animation = marker.animate([
      {transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`},
      {transform: 'translate(0, 0) scale(1, 1)'},
    ], {duration: 190, easing: 'cubic-bezier(.2, .65, .25, 1)'});
    movement.current = animation;
    animation.onfinish = () => {
      if (movement.current !== animation) return;
      movement.current = null;
      marker.hidden = true;
      delete list.dataset.feedbackMoving;
    };
  }, [page]);

  return {nav, highlight, workspace};
}
