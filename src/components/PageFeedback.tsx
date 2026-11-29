import {useLayoutEffect, useRef} from 'react';
import type {Page} from '../../shared/types';
import {lightweightMotion, reducedMotion} from '../lib/navigation-feedback';

export function PageLoading({label}: {label: string}) {
  return <div className="workspace-loading" role="status" aria-busy="true">
    <span>{label}</span>
    <div className="workspace-loading-track" aria-hidden="true"><span /></div>
  </div>;
}

const headingSelector = '.page-heading, .management-page-heading, .management-heading';
const detailSelector = '.management-stats, .operations-toolbar, .catalog-tools, .register-controls, .cash-shift-banner';

export function PageReveal({page}: {page: Page}) {
  const marker = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const workspace = marker.current?.parentElement;
    if (!workspace || reducedMotion()) return;
    const narrow = lightweightMotion();
    const heading = workspace.querySelector<HTMLElement>(headingSelector);
    const title = heading?.querySelector<HTMLElement>('h1') ?? workspace.querySelector<HTMLElement>('h1');
    const details = workspace.querySelector<HTMLElement>(detailSelector);
    // Animate at most two small sections. Large tables, charts, product grids
    // and the cart render immediately without allocating large compositor layers.
    const animations = [
      title?.animate?.([{opacity: .60}, {opacity: 1}], {duration: narrow ? 85 : 100, easing: 'ease-out'}),
      details?.animate?.([{opacity: .72}, {opacity: 1}], {duration: narrow ? 95 : 125, easing: 'ease-out'}),
    ];
    return () => animations.forEach(animation => animation?.cancel());
  }, [page]);

  return <span ref={marker} hidden aria-hidden="true" />;
}
