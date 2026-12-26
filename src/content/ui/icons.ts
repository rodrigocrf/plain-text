const SVG_NS = 'http://www.w3.org/2000/svg';

export type TriggerVisualState = 'idle' | 'loading' | 'success' | 'error';

function createSvgRoot(className: string, doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  return svg;
}

function appendPath(svg: SVGSVGElement, d: string, doc: Document, strokeWidth = '1.8'): void {
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', strokeWidth);
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
}

interface SvgCircleOptions {
  readonly cx: string;
  readonly cy: string;
  readonly r: string;
  readonly className: string;
  readonly strokeWidth?: string;
  readonly filled?: boolean;
}

function appendCircle(svg: SVGSVGElement, options: SvgCircleOptions, doc: Document): void {
  const circle = doc.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', options.cx);
  circle.setAttribute('cy', options.cy);
  circle.setAttribute('r', options.r);
  circle.setAttribute('class', options.className);
  if (options.filled) {
    circle.setAttribute('fill', 'currentColor');
  } else {
    circle.setAttribute('stroke', 'currentColor');
    circle.setAttribute('stroke-width', options.strokeWidth ?? '1.8');
  }
  svg.appendChild(circle);
}

export function createCheckingIcon(doc: Document = document): SVGSVGElement {
  const svg = createSvgRoot('pt-icon pt-checking-icon pt-spin', doc);
  svg.setAttribute('data-plain-text-checking-icon', 'true');
  appendCircle(
    svg,
    { cx: '8', cy: '8', r: '5.5', className: 'pt-checking-track', strokeWidth: '1.8' },
    doc
  );
  appendPath(svg, 'M8 2.5A5.5 5.5 0 0 1 12.76 10.75', doc, '2');
  appendCircle(
    svg,
    { cx: '8', cy: '8', r: '1.4', className: 'pt-checking-core', filled: true },
    doc
  );
  return svg;
}

export function createStateIcon(
  state: TriggerVisualState,
  doc: Document = document
): SVGSVGElement {
  if (state === 'loading') {
    const svg = createSvgRoot('pt-icon pt-spin', doc);
    appendPath(svg, 'M8 2a6 6 0 1 1-4.24 1.76', doc, '2');
    return svg;
  }

  if (state === 'success') {
    const svg = createSvgRoot('pt-icon', doc);
    appendPath(svg, 'M3 8.5L6.5 12L13 4.5', doc, '2');
    return svg;
  }

  if (state === 'error') {
    const svg = createSvgRoot('pt-icon', doc);
    appendPath(svg, 'M8 3v5.5', doc);
    appendPath(svg, 'M8 11.75h.01', doc, '2.2');
    appendPath(svg, 'M8 1.75L14.25 13.5H1.75L8 1.75Z', doc, '1.4');
    return svg;
  }

  // idle: símbolo de revisão ortográfica (traço + check)
  const svg = createSvgRoot('pt-icon', doc);
  appendPath(svg, 'M2.5 5h6', doc);
  appendPath(svg, 'M2.5 8.5h4.5', doc);
  appendPath(svg, 'M8.5 10.5l2 2l3.5-4', doc);
  return svg;
}

export function createCleanBadgeIcon(doc: Document = document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'pt-clean-badge-icon');
  appendPath(svg, 'M2.5 6.3L4.9 8.7L9.5 3.6', doc, '2');
  return svg;
}
