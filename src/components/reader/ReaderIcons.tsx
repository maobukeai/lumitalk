import React from 'react';

interface IconProps {
  size?: number;
  strokeWidth?: number;
  filled?: boolean;
  style?: React.CSSProperties;
}

const baseProps = (size: number, strokeWidth: number, style?: React.CSSProperties) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  style: { display: 'block', flexShrink: 0, ...style },
  'aria-hidden': true as const,
});

export function IconBack({ size = 18, strokeWidth = 1.8, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

export function IconChevronRight({ size = 16, strokeWidth = 1.8, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

export function IconChevronUp({ size = 15, strokeWidth = 1.9, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M6 15l6-6 6 6" />
    </svg>
  );
}

export function IconChevronDown({ size = 15, strokeWidth = 1.9, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function IconClose({ size = 16, strokeWidth = 1.8, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M17.5 6.5l-11 11M6.5 6.5l11 11" />
    </svg>
  );
}

export function IconToc({ size = 19, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M4.5 6.5h15M4.5 12h15M4.5 17.5h10" />
    </svg>
  );
}

export function IconSearch({ size = 18, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="M19.8 19.8l-4.2-4.2" />
    </svg>
  );
}

export function IconBookmark({
  size = 18,
  strokeWidth = 1.75,
  filled = false,
  style,
}: IconProps) {
  return (
    <svg
      {...baseProps(size, strokeWidth, style)}
      fill={filled ? 'currentColor' : 'none'}
    >
      <path d="M6.5 4.5A1.5 1.5 0 0 1 8 3h8a1.5 1.5 0 0 1 1.5 1.5v16l-5.5-3.6-5.5 3.6v-16z" />
    </svg>
  );
}

export function IconMore({ size = 18, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      style={{ display: 'block', flexShrink: 0, ...style }}
      aria-hidden="true"
    >
      <circle cx="5.5" cy="12" r="1.45" />
      <circle cx="12" cy="12" r="1.45" />
      <circle cx="18.5" cy="12" r="1.45" />
    </svg>
  );
}

export function IconHeadphones({ size = 19, strokeWidth = 1.7, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M4.2 14v-2a7.8 7.8 0 0 1 15.6 0v2" />
      <rect x="3.2" y="13.4" width="3.6" height="6.4" rx="1.8" />
      <rect x="17.2" y="13.4" width="3.6" height="6.4" rx="1.8" />
    </svg>
  );
}

export function IconMoon({ size = 18, strokeWidth = 1.7, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M20 13.3A8 8 0 1 1 10.7 4a6.2 6.2 0 0 0 9.3 9.3z" />
    </svg>
  );
}

export function IconSun({ size = 18, strokeWidth = 1.7, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <circle cx="12" cy="12" r="3.8" />
      <path d="M12 2.8v2M12 19.2v2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M2.8 12h2M19.2 12h2M5.2 18.8l1.4-1.4M17.4 6.6l1.4-1.4" />
    </svg>
  );
}

export function IconMic({ size = 18, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <rect x="9.2" y="3.2" width="5.6" height="10.2" rx="2.8" />
      <path d="M5.6 11.2a6.4 6.4 0 0 0 12.8 0M12 17.6v3.2M9.2 20.8h5.6" />
    </svg>
  );
}

export function IconLock({ size = 15, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <rect x="5" y="11" width="14" height="9.2" rx="2.2" />
      <path d="M8.2 11V7.8a3.8 3.8 0 0 1 7.6 0V11" />
    </svg>
  );
}

export function IconShield({ size = 15, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M12 3.2l6.8 2.7v5.4c0 4.5-2.9 7.7-6.8 9.2-3.9-1.5-6.8-4.7-6.8-9.2V5.9L12 3.2z" />
    </svg>
  );
}

export function IconCheck({ size = 15, strokeWidth = 1.9, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M5.2 12.4l4.3 4.3 9.3-9.3" />
    </svg>
  );
}

export function IconSpark({ size = 14, strokeWidth = 1.7, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M12 3.5l1.75 6.75L20.5 12l-6.75 1.75L12 20.5l-1.75-6.75L3.5 12l6.75-1.75L12 3.5z" />
    </svg>
  );
}

export function IconCalendar({ size = 15, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M7.5 3v4M16.5 3v4M3 10h18m-13 5 2.3 2.3 4.2-4.2" />
    </svg>
  );
}

export function IconQuiz({ size = 15, strokeWidth = 1.7, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <rect x="5" y="3.5" width="14" height="17" rx="2.2" />
      <path d="M9 8.5h6M9 12.5h6M9 16.5h3.8" />
    </svg>
  );
}

export function IconColumns({ size = 18, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M12 4.5v15" />
    </svg>
  );
}

export function IconScrollVertical({ size = 18, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <rect x="6" y="3.5" width="12" height="17" rx="2" />
      <path d="M12 7.5v9M9.5 14l2.5 2.5L14.5 14" />
    </svg>
  );
}

export function IconSinglePage({ size = 18, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <rect x="5.5" y="3.5" width="13" height="17" rx="2" />
      <path d="M9 8.5h6M9 12.5h6" />
    </svg>
  );
}

export function IconDirectionRtl({ size = 18, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M19 12H5M10 7l-5 5 5 5" />
    </svg>
  );
}

export function IconDirectionLtr({ size = 18, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M5 12h14M14 7l5 5-5 5" />
    </svg>
  );
}

export function IconSliders({ size = 18, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M4 7h16M4 17h16" />
      <circle cx="9" cy="7" r="2.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="17" r="2.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconZoomIn({ size = 16, strokeWidth = 1.8, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="M19.5 19.5l-4-4M10.8 8.2v5.2M8.2 10.8h5.2" />
    </svg>
  );
}

export function IconZoomOut({ size = 16, strokeWidth = 1.8, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <circle cx="10.8" cy="10.8" r="6.3" />
      <path d="M19.5 19.5l-4-4M8.2 10.8h5.2" />
    </svg>
  );
}

export function IconRefresh({ size = 16, strokeWidth = 1.8, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M19.2 11a7.2 7.2 0 1 1-2.1-5.1L19.5 8" />
      <path d="M19.5 3.8V8h-4.2" />
    </svg>
  );
}

export function IconPlay({ size = 15, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      style={{ display: 'block', flexShrink: 0, ...style }}
      aria-hidden="true"
    >
      <path d="M7.5 5.4c0-1.05 1.15-1.69 2.04-1.14l9.6 5.95a1.34 1.34 0 0 1 0 2.28l-9.6 5.95c-.89.55-2.04-.09-2.04-1.14V5.4z" />
    </svg>
  );
}

export function IconPause({ size = 15, style }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      style={{ display: 'block', flexShrink: 0, ...style }}
      aria-hidden="true"
    >
      <rect x="6.5" y="4.8" width="4" height="14.4" rx="1.4" />
      <rect x="13.5" y="4.8" width="4" height="14.4" rx="1.4" />
    </svg>
  );
}

export function IconAutoPlay({ size = 18, strokeWidth = 1.75, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M10.2 8.7l5.4 3.3-5.4 3.3V8.7z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconCopy({ size = 15, strokeWidth = 1.9, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <rect x="9" y="9" width="12" height="12" rx="2.4" />
      <path d="M5.5 15H4.8A2.3 2.3 0 0 1 2.5 12.7V4.8A2.3 2.3 0 0 1 4.8 2.5h7.9A2.3 2.3 0 0 1 15 4.8v.7" />
    </svg>
  );
}

export function IconHighlightPen({ size = 15, strokeWidth = 1.9, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export function IconTrash({ size = 15, strokeWidth = 1.9, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M3.5 6h17" />
      <path d="M18.5 6l-.9 13.2a2 2 0 0 1-2 1.8H8.4a2 2 0 0 1-2-1.8L5.5 6" />
      <path d="M9.5 6V4.2A1.2 1.2 0 0 1 10.7 3h2.6a1.2 1.2 0 0 1 1.2 1.2V6" />
      <path d="M10 11v5.5M14 11v5.5" />
    </svg>
  );
}

export function IconThought({ size = 15, strokeWidth = 1.9, style }: IconProps) {
  return (
    <svg {...baseProps(size, strokeWidth, style)}>
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}
