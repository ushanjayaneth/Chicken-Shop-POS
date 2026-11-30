import {useLayoutEffect, useRef} from 'react';
import {reducedMotion} from './navigation-feedback';

export function usePriceModeMotion(mode: 'retail' | 'wholesale') {
  const indicator = useRef<HTMLSpanElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  const running = useRef<Animation | null>(null);

  useLayoutEffect(() => () => running.current?.cancel(), []);

  useLayoutEffect(() => {
    const pill = indicator.current;
    const group = pill?.parentElement;
    const active = group?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    const old = previous.current;
    previous.current = active ?? null;
    if (!pill || !group || !active || !old || old === active) return;

    const from = (pill.hidden ? old : pill).getBoundingClientRect();
    running.current?.cancel();
    running.current = null;
    pill.hidden = true;
    if (reducedMotion() || !pill.animate || !from.width) return;

    const to = active.getBoundingClientRect();
    const container = group.getBoundingClientRect();
    const style = getComputedStyle(active);
    if (!to.width) return;
    Object.assign(pill.style, {
      left: (to.left - container.left - group.clientLeft) + 'px',
      top: (to.top - container.top - group.clientTop) + 'px',
      width: to.width + 'px',
      height: to.height + 'px',
      background: style.backgroundImage === 'none' ? style.backgroundColor : style.backgroundImage,
      border: style.border,
      borderRadius: style.borderRadius,
      boxShadow: style.boxShadow,
    });
    pill.hidden = false;
    const offset = from.left - to.left;
    const animation = pill.animate([
      {transform: 'translateX(' + offset + 'px) scaleX(' + from.width / to.width + ')'},
      {transform: 'translateX(' + offset * .36 + 'px) scale(1.14,.91)', offset: .57},
      {transform: 'translateX(0) scale(1)', offset: 1},
    ], {duration: 310, easing: 'cubic-bezier(.23,.66,.37,1)'});
    running.current = animation;
    animation.onfinish = () => {
      if (running.current !== animation) return;
      running.current = null;
      pill.hidden = true;
    };
  }, [mode]);

  return indicator;
}
