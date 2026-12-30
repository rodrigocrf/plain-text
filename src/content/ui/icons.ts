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

interface SvgPathOptions {
  readonly d: string;
  readonly strokeWidth?: string;
  readonly opacity?: string;
}

function appendPath(svg: SVGSVGElement, options: SvgPathOptions, doc: Document): void {
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', options.d);
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', options.strokeWidth ?? '1.65');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  if (options.opacity) {
    path.setAttribute('stroke-opacity', options.opacity);
  }
  svg.appendChild(path);
}

interface SvgCircleOptions {
  readonly cx: string;
  readonly cy: string;
  readonly r: string;
  readonly className?: string;
  readonly strokeWidth?: string;
  readonly filled?: boolean;
  readonly opacity?: string;
}

function appendCircle(svg: SVGSVGElement, options: SvgCircleOptions, doc: Document): void {
  const circle = doc.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', options.cx);
  circle.setAttribute('cy', options.cy);
  circle.setAttribute('r', options.r);
  if (options.className) {
    circle.setAttribute('class', options.className);
  }
  if (options.filled) {
    circle.setAttribute('fill', 'currentColor');
    if (options.opacity) {
      circle.setAttribute('fill-opacity', options.opacity);
    }
  } else {
    circle.setAttribute('stroke', 'currentColor');
    circle.setAttribute('stroke-width', options.strokeWidth ?? '1.6');
    if (options.opacity) {
      circle.setAttribute('stroke-opacity', options.opacity);
    }
  }
  svg.appendChild(circle);
}

export function createCheckingIcon(doc: Document = document): SVGSVGElement {
  const svg = createSvgRoot('pt-icon pt-checking-icon pt-spin', doc);
  svg.setAttribute('data-plain-text-checking-icon', 'true');
  appendCircle(
    svg,
    { cx: '8', cy: '8', r: '5.4', className: 'pt-checking-track', strokeWidth: '1.5' },
    doc
  );
  appendPath(svg, { d: 'M8 2.6A5.4 5.4 0 0 1 12.68 10.7', strokeWidth: '1.75' }, doc);
  appendCircle(
    svg,
    { cx: '8', cy: '8', r: '1.2', className: 'pt-checking-core', filled: true },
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
    appendCircle(svg, { cx: '8', cy: '8', r: '5.4', strokeWidth: '1.5', opacity: '0.2' }, doc);
    appendPath(svg, { d: 'M8 2.6A5.4 5.4 0 0 1 13.4 8', strokeWidth: '1.85' }, doc);
    return svg;
  }

  if (state === 'success') {
    const svg = createSvgRoot('pt-icon', doc);
    appendPath(
      svg,
      { d: 'M3.2 8.4C4.4 9.5 5.6 10.8 6.4 11.7C8.4 8.7 10.4 6.2 12.8 4.1', strokeWidth: '1.9' },
      doc
    );
    return svg;
  }

  if (state === 'error') {
    const svg = createSvgRoot('pt-icon', doc);
    appendCircle(svg, { cx: '8', cy: '8', r: '5.75', strokeWidth: '1.45', opacity: '0.88' }, doc);
    appendPath(svg, { d: 'M8 5.1v3.4', strokeWidth: '1.65' }, doc);
    appendCircle(svg, { cx: '8', cy: '11.05', r: '0.85', filled: true }, doc);
    return svg;
  }

  // idle: assinatura Plain Text — linhas editoriais suaves + gesto fluido de revisão
  const svg = createSvgRoot('pt-icon', doc);
  appendPath(svg, { d: 'M2.8 4.6h6.6', strokeWidth: '1.5', opacity: '0.58' }, doc);
  appendPath(svg, { d: 'M2.8 7.6h4.2', strokeWidth: '1.5', opacity: '0.46' }, doc);
  appendPath(
    svg,
    { d: 'M7.2 10.1C8 10.9 8.7 11.7 9.2 12.3C10.5 10.3 11.8 8.4 13.4 6.7', strokeWidth: '1.9' },
    doc
  );
  appendCircle(svg, { cx: '12.4', cy: '4.6', r: '0.95', filled: true, opacity: '0.78' }, doc);
  return svg;
}

export function createCleanBadgeIcon(doc: Document = document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'pt-clean-badge-icon');
  appendPath(svg, { d: 'M2.6 6.3L4.9 8.6L9.4 3.7', strokeWidth: '2' }, doc);
  return svg;
}
