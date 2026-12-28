import React, { useEffect, useRef, useState } from 'react';
import type { ReaderLineHeightPreset } from '../../state/useAppStore';
import type { FrostedGlassTokens } from './frostedGlass';
import {
  IconAutoPlay,
  IconCheck,
  IconClose,
  IconMoon,
  IconPause,
  IconSun,
} from './ReaderIcons';
import {
  computeAutoPageSeconds,
  computeContrastRatio,
  PAGE_TURN_OPTIONS,
  PAPER_TEXTURE_OPTIONS,
  READER_FONT_STACKS,
  WEREAD_PRESET_THEME_LIST,
  WEREAD_THEMES,
  type DesktopReaderLayout,
  type MobileReaderFlow,
  type PageTurnMode,
  type PaperTexturePreset,
  type ReaderExtendedFontFamily,
  type ReaderVisualPrefs,
  type WeReadPaperTheme,
  type WeReadThemeTokens,
} from './readerVisualPrefs';

export type AaCabinKey = 'type' | 'paper' | 'read';

export interface ReaderAaIslandProps {
  open: boolean;
  isDesktop: boolean;
  isScrollFlow: boolean;
  theme: WeReadThemeTokens;
  glass: FrostedGlassTokens;
  visualPrefs: ReaderVisualPrefs;
  activeThemeKey: WeReadPaperTheme;
  readerFontSize: number;
  readerLineHeight: ReaderLineHeightPreset;
  extendedFont: ReaderExtendedFontFamily;
  autoReadActive: boolean;
  autoReadPaused: boolean;
  onClose: () => void;
  onUpdateVisualPrefs: (patch: Partial<ReaderVisualPrefs>) => void;
  onSetFontSize: (size: number) => void;
  onSetLineHeight: (lh: ReaderLineHeightPreset) => void;
  onSelectFont: (font: ReaderExtendedFontFamily) => void;
  onSelectPaperTheme: (key: WeReadPaperTheme) => void;
  onStartOrToggleAutoRead: () => void;
  onShowToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const CABIN_TABS: readonly { key: AaCabinKey; label: string }[] = [
  { key: 'type', label: '字排' },
  { key: 'paper', label: '纸色' },
  { key: 'read', label: '阅读' },
];

const FONT_OPTIONS: readonly { key: ReaderExtendedFontFamily; label: string }[] = [
  { key: 'sans', label: '系统黑体' },
  { key: 'serif', label: '书韵宋体' },
  { key: 'kai', label: '温润楷体' },
];

const LINE_HEIGHT_OPTIONS: readonly { key: ReaderLineHeightPreset; label: string }[] = [
  { key: 'compact', label: '紧凑' },
  { key: 'standard', label: '适中' },
  { key: 'relaxed', label: '宽松' },
];

const DESKTOP_LAYOUT_OPTIONS: readonly { key: DesktopReaderLayout; label: string }[] = [
  { key: 'spread', label: '双栏纸书' },
  { key: 'single', label: '单栏纸卡' },
  { key: 'scroll', label: '上下滚动' },
];

const MOBILE_FLOW_OPTIONS: readonly { key: MobileReaderFlow; label: string }[] = [
  { key: 'paginated', label: '左右翻页' },
  { key: 'scrolled', label: '上下滚动' },
];

export function ReaderAaIsland({
  open,
  isDesktop,
  isScrollFlow,
  theme,
  glass,
  visualPrefs,
  activeThemeKey,
  readerFontSize,
  readerLineHeight,
  extendedFont,
  autoReadActive,
  autoReadPaused,
  onClose,
  onUpdateVisualPrefs,
  onSetFontSize,
  onSetLineHeight,
  onSelectFont,
  onSelectPaperTheme,
  onStartOrToggleAutoRead,
  onShowToast,
}: ReaderAaIslandProps): React.JSX.Element | null {
  const [mounted, setMounted] = useState(open);
  const [cabin, setCabin] = useState<AaCabinKey>('type');
  const [cabinDir, setCabinDir] = useState<'left' | 'right' | null>(null);
  const [cabinSeq, setCabinSeq] = useState(0);
  const [draggingTrack, setDraggingTrack] = useState<'font' | 'brightness' | 'warmth' | null>(null);
  const [fontPulseSeq, setFontPulseSeq] = useState(0);
  const [brightPulseSeq, setBrightPulseSeq] = useState(0);
  const [warmPulseSeq, setWarmPulseSeq] = useState(0);
  const dragKindRef = useRef<'font' | 'brightness' | 'warmth' | null>(null);
  const themeRailRef = useRef<HTMLDivElement | null>(null);
  const lastFontRef = useRef(readerFontSize);
  const lastBrightRef = useRef(visualPrefs.brightness);
  const lastWarmRef = useRef(visualPrefs.warmth);

  useEffect(() => {
    lastFontRef.current = readerFontSize;
  }, [readerFontSize]);

  useEffect(() => {
    lastBrightRef.current = visualPrefs.brightness;
  }, [visualPrefs.brightness]);

  useEffect(() => {
    lastWarmRef.current = visualPrefs.warmth;
  }, [visualPrefs.warmth]);

  // 切入「纸色」舱时自动把当前选中的纸张主题滚到可视区中央（深色模式无需手滑就能看到「深夜」）
  useEffect(() => {
    if (!open || cabin !== 'paper') return;
    const timer = window.setTimeout(() => {
      const activeSwatch = themeRailRef.current?.querySelector?.('[data-theme-active="1"]') as
        | HTMLElement
        | null;
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      activeSwatch?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [open, cabin, activeThemeKey]);

  // 打开立即挂载；关闭播完弹性退场动效后再卸载
  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    setDraggingTrack(null);
    dragKindRef.current = null;
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, 190);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  if (!mounted) return null;

  const isDark = theme.isDark;
  const rim = isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(46, 38, 30, 0.09)';
  const divColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(46, 38, 30, 0.075)';
  const subtleBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(46, 38, 30, 0.065)';
  const cardBg = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(46, 38, 30, 0.036)';
  const thumbBg = isDark ? 'rgba(255, 255, 255, 0.15)' : '#FFFFFF';
  const accentInk = isDark ? '#5CE0AE' : glass.accent;
  const accentFill = isDark ? 'rgba(92, 224, 174, 0.22)' : 'rgba(25, 94, 71, 0.14)';
  const amberInk = isDark ? '#F2B256' : '#C96F1E';
  const amberFill = isDark ? 'rgba(242, 178, 86, 0.24)' : 'rgba(218, 128, 38, 0.16)';

  const surfaceCss: React.CSSProperties = isDark
    ? {
        backgroundColor: 'rgba(25, 28, 34, 0.965)',
        backdropFilter: 'blur(28px) saturate(165%)',
        WebkitBackdropFilter: 'blur(28px) saturate(165%)',
        boxShadow:
          '0 18px 46px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.09)',
      }
    : {
        backgroundColor: 'rgba(252, 249, 243, 0.965)',
        backdropFilter: 'blur(28px) saturate(165%)',
        WebkitBackdropFilter: 'blur(28px) saturate(165%)',
        boxShadow:
          '0 16px 42px rgba(34, 24, 14, 0.15), 0 2px 10px rgba(34, 24, 14, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
      };

  const pillSurfaceCss: React.CSSProperties = isDark
    ? {
        backgroundColor: 'rgba(27, 31, 38, 0.965)',
        backdropFilter: 'blur(24px) saturate(165%)',
        WebkitBackdropFilter: 'blur(24px) saturate(165%)',
        boxShadow:
          '0 10px 28px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.10)',
      }
    : {
        backgroundColor: 'rgba(252, 249, 243, 0.965)',
        backdropFilter: 'blur(24px) saturate(165%)',
        WebkitBackdropFilter: 'blur(24px) saturate(165%)',
        boxShadow:
          '0 10px 26px rgba(34, 24, 14, 0.11), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
      };

  const switchCabin = (next: AaCabinKey) => {
    if (next === cabin) return;
    const prevIdx = CABIN_TABS.findIndex((t) => t.key === cabin);
    const nextIdx = CABIN_TABS.findIndex((t) => t.key === next);
    setCabinDir(nextIdx > prevIdx ? 'right' : 'left');
    setCabinSeq((n) => n + 1);
    setCabin(next);
  };

  const applyFontSize = (nextSize: number) => {
    const clamped = Math.max(16, Math.min(28, Math.round(nextSize)));
    if (clamped !== lastFontRef.current) {
      lastFontRef.current = clamped;
      setFontPulseSeq((n) => n + 1);
      onSetFontSize(clamped);
    }
  };

  const applyBrightness = (nextVal: number) => {
    const clamped = Math.max(45, Math.min(100, Math.round(nextVal)));
    if (clamped !== lastBrightRef.current) {
      lastBrightRef.current = clamped;
      setBrightPulseSeq((n) => n + 1);
      onUpdateVisualPrefs({ brightness: clamped });
    }
  };

  const applyWarmth = (nextVal: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVal)));
    if (clamped !== lastWarmRef.current) {
      lastWarmRef.current = clamped;
      setWarmPulseSeq((n) => n + 1);
      onUpdateVisualPrefs({ warmth: clamped });
    }
  };

  const scrubTrack = (
    kind: 'font' | 'brightness' | 'warmth',
    el: HTMLElement,
    clientX: number
  ) => {
    const rect = el.getBoundingClientRect();
    const pad = kind === 'font' ? 34 : 10;
    const usable = Math.max(1, rect.width - pad * 2);
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left - pad) / usable));
    if (kind === 'font') applyFontSize(16 + ratio * 12);
    else if (kind === 'brightness') applyBrightness(45 + ratio * 55);
    else applyWarmth(ratio * 100);
  };

  const makeTrackHandlers = (kind: 'font' | 'brightness' | 'warmth') => ({
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!e.isPrimary || e.button !== 0) return;
      dragKindRef.current = kind;
      setDraggingTrack(kind);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      scrubTrack(kind, e.currentTarget, e.clientX);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.isPrimary && dragKindRef.current === kind) {
        scrubTrack(kind, e.currentTarget, e.clientX);
      }
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.isPrimary && dragKindRef.current === kind) {
        dragKindRef.current = null;
        setDraggingTrack(null);
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
      }
    },
    onLostPointerCapture: () => {
      if (dragKindRef.current === kind) {
        dragKindRef.current = null;
        setDraggingTrack(null);
      }
    },
    onPointerCancel: () => {
      if (dragKindRef.current === kind) {
        dragKindRef.current = null;
        setDraggingTrack(null);
      }
    },
  });

  const clampedFont = Math.max(16, Math.min(28, readerFontSize));
  const fontPct = ((clampedFont - 16) / 12) * 100;
  const brightPct = ((visualPrefs.brightness - 45) / 55) * 100;
  const warmPct = visualPrefs.warmth;
  const activeCabinIdx = Math.max(
    0,
    CABIN_TABS.findIndex((t) => t.key === cabin)
  );
  const fontIdx = Math.max(
    0,
    FONT_OPTIONS.findIndex((f) => f.key === extendedFont)
  );
  const lhIdx = Math.max(
    0,
    LINE_HEIGHT_OPTIONS.findIndex((l) => l.key === readerLineHeight)
  );
  const texIdx = Math.max(
    0,
    PAPER_TEXTURE_OPTIONS.findIndex((t) => t.key === visualPrefs.paperTexture)
  );
  const turnIdx = Math.max(
    0,
    PAGE_TURN_OPTIONS.findIndex((t) => t.key === visualPrefs.pageTurnMode)
  );
  const layoutIdx = isDesktop
    ? Math.max(
        0,
        DESKTOP_LAYOUT_OPTIONS.findIndex((o) => o.key === visualPrefs.desktopLayout)
      )
    : Math.max(
        0,
        MOBILE_FLOW_OPTIONS.findIndex((o) => o.key === visualPrefs.mobileFlow)
      );

  const cabinAnimClass =
    cabinDir === 'right'
      ? 'lt-aa-cabin-right'
      : cabinDir === 'left'
        ? 'lt-aa-cabin-left'
        : undefined;

  const customRatio = computeContrastRatio(
    visualPrefs.customColors.paperBg,
    visualPrefs.customColors.ink
  );
  const customRatioLabel =
    customRatio >= 7 ? '极佳' : customRatio >= 4.5 ? '舒适' : '偏低';

  const islandCore = (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 8,
        width: '100%',
        minHeight: 0,
        color: glass.ink,
        userSelect: 'none',
      }}
    >
      {/* 1. 顶部错峰悬浮 3 舱弹性药丸（字排 / 纸色 / 阅读） + 独立圆润关闭钮 */}
      <div
        className={open ? 'lt-auto-modepill-in' : 'lt-auto-modepill-out'}
        style={{
          display: 'flex',
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
        }}
      >
        <div
          role="tablist"
          aria-label="排版设置分舱"
          className="lt-frosted-grain"
          style={{
            position: 'relative',
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            width: 216,
            padding: 3,
            borderRadius: 999,
            border: `1px solid ${rim}`,
            ...pillSurfaceCss,
          }}
        >
          <div
            className="lt-aa-seg-thumb"
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: 3,
              bottom: 3,
              left: 3,
              width: 'calc((100% - 6px) / 3)',
              borderRadius: 999,
              background: isDark
                ? 'rgba(92, 224, 174, 0.22)'
                : 'rgba(25, 94, 71, 0.13)',
              border: `1px solid ${
                isDark ? 'rgba(92, 224, 174, 0.28)' : 'rgba(25, 94, 71, 0.18)'
              }`,
              transform: `translateX(${activeCabinIdx * 100}%)`,
              pointerEvents: 'none',
            }}
          />
          {CABIN_TABS.map((t) => {
            const active = cabin === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchCabin(t.key)}
                style={{
                  position: 'relative',
                  zIndex: 1,
                  minHeight: 30,
                  border: 'none',
                  borderRadius: 999,
                  background: 'transparent',
                  color: active ? accentInk : glass.muted,
                  fontSize: 12.5,
                  fontWeight: active ? 700 : 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  transition: 'color 0.2s ease',
                }}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="lt-drawer-close-btn lt-frosted-grain"
          onClick={onClose}
          aria-label="关闭排版面板"
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            border: `1px solid ${rim}`,
            color: glass.muted,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            ...pillSurfaceCss,
          }}
        >
          <IconClose size={14} />
        </button>
      </div>

      {/* 2. 主悬浮轻雾分舱卡片（高度精炼减半，实时露出上方真实书页正文） */}
      <div
        className={`${
          !isDesktop ? (open ? 'lt-aa-island-in' : 'lt-aa-island-out') : ''
        } lt-frosted-grain`}
        style={{
          width: '100%',
          borderRadius: 24,
          border: `1px solid ${rim}`,
          padding: 14,
          minHeight: 0,
          overflowX: 'hidden',
          overflowY: isDesktop ? 'hidden' : 'auto',
          overscrollBehavior: 'contain',
          ...surfaceCss,
        }}
      >
        <div
          key={`${cabin}-${cabinSeq}`}
          className={cabinAnimClass}
          style={{ display: 'flex', flexDirection: 'column', gap: 11 }}
        >
          {/* ============ 舱 1：字排（字号宽拉轨 + 真实字形 3 选 1 + 行距滑块 & 独立缩进） ============ */}
          {cabin === 'type' ? (
            <>
              <div
                role="slider"
                tabIndex={0}
                aria-label="正文字号"
                aria-valuemin={16}
                aria-valuemax={28}
                aria-valuenow={clampedFont}
                aria-valuetext={`字号 ${clampedFont}`}
                className={`lt-aa-wide-track${draggingTrack === 'font' ? ' dragging' : ''}`}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    applyFontSize(clampedFont - 1);
                  } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    applyFontSize(clampedFont + 1);
                  }
                }}
                {...makeTrackHandlers('font')}
                style={{
                  position: 'relative',
                  height: 42,
                  borderRadius: 999,
                  background: subtleBg,
                  border: `1px solid ${
                    draggingTrack === 'font' ? glass.accentBorder : divColor
                  }`,
                  boxShadow:
                    draggingTrack === 'font'
                      ? isDark
                        ? '0 0 0 3px rgba(92, 224, 174, 0.14)'
                        : '0 0 0 3px rgba(25, 94, 71, 0.10)'
                      : 'none',
                  overflow: 'hidden',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0 4px',
                  cursor: 'ew-resize',
                  touchAction: 'none',
                }}
              >
                <div
                  className="lt-aa-wide-fill"
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: 0,
                    width: `${Math.max(14, fontPct)}%`,
                    borderRadius: 999,
                    background: accentFill,
                    pointerEvents: 'none',
                    overflow: 'hidden',
                  }}
                >
                  {draggingTrack === 'font' ? (
                    <div
                      className="lt-auto-track-shimmer"
                      style={{
                        position: 'absolute',
                        inset: 0,
                        width: '46%',
                        background: isDark
                          ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.22), transparent)'
                          : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.52), transparent)',
                      }}
                    />
                  ) : null}
                </div>

                <button
                  type="button"
                  className="lt-auto-step-btn"
                  aria-label="减小字号"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    applyFontSize(clampedFont - 1);
                  }}
                  style={{
                    position: 'relative',
                    zIndex: 1,
                    width: 34,
                    height: 34,
                    borderRadius: 17,
                    border: 'none',
                    background: 'transparent',
                    color: glass.ink,
                    fontSize: 12.5,
                    fontWeight: 700,
                    opacity: clampedFont <= 16 ? 0.32 : 0.85,
                    cursor: 'pointer',
                  }}
                >
                  A-
                </button>

                <span
                  key={fontPulseSeq}
                  className={fontPulseSeq > 0 ? 'lt-aa-val-pop' : undefined}
                  style={{
                    position: 'relative',
                    zIndex: 1,
                    pointerEvents: 'none',
                    fontSize: 12.5,
                    fontWeight: 700,
                    fontVariantNumeric: 'tabular-nums',
                    color: accentInk,
                  }}
                >
                  字号 {clampedFont}
                </span>

                <button
                  type="button"
                  className="lt-auto-step-btn"
                  aria-label="增大字号"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    applyFontSize(clampedFont + 1);
                  }}
                  style={{
                    position: 'relative',
                    zIndex: 1,
                    width: 34,
                    height: 34,
                    borderRadius: 17,
                    border: 'none',
                    background: 'transparent',
                    color: glass.ink,
                    fontSize: 12.5,
                    fontWeight: 700,
                    opacity: clampedFont >= 28 ? 0.32 : 0.85,
                    cursor: 'pointer',
                  }}
                >
                  A+
                </button>
              </div>

              {/* 字体 3 选 1（自带真实黑/宋/楷字形预览 + 弹性滑块） */}
              <div
                role="group"
                aria-label="正文字体"
                style={{
                  position: 'relative',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  padding: 3,
                  borderRadius: 16,
                  background: subtleBg,
                  border: `1px solid ${divColor}`,
                }}
              >
                <div
                  className="lt-aa-seg-thumb"
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: 3,
                    bottom: 3,
                    left: 3,
                    width: 'calc((100% - 6px) / 3)',
                    borderRadius: 12,
                    background: thumbBg,
                    boxShadow: isDark
                      ? '0 2px 8px rgba(0, 0, 0, 0.34)'
                      : '0 2px 8px rgba(34, 24, 14, 0.08)',
                    transform: `translateX(${fontIdx * 100}%)`,
                    pointerEvents: 'none',
                  }}
                />
                {FONT_OPTIONS.map((opt) => {
                  const active = extendedFont === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectFont(opt.key)}
                      style={{
                        position: 'relative',
                        zIndex: 1,
                        minHeight: 36,
                        border: 'none',
                        borderRadius: 12,
                        background: 'transparent',
                        fontFamily: READER_FONT_STACKS[opt.key],
                        color: active ? accentInk : glass.muted,
                        fontSize: 12.5,
                        fontWeight: active ? 700 : 500,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        transition: 'color 0.2s ease',
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {/* 行距 3 格弹性滑块 + 独立首行缩进开关 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div
                  role="group"
                  aria-label="正文行距"
                  style={{
                    position: 'relative',
                    flex: 1,
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    padding: 3,
                    borderRadius: 999,
                    background: subtleBg,
                    border: `1px solid ${divColor}`,
                  }}
                >
                  <div
                    className="lt-aa-seg-thumb"
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: 3,
                      bottom: 3,
                      left: 3,
                      width: 'calc((100% - 6px) / 3)',
                      borderRadius: 999,
                      background: thumbBg,
                      boxShadow: isDark
                        ? '0 2px 8px rgba(0, 0, 0, 0.34)'
                        : '0 2px 8px rgba(34, 24, 14, 0.08)',
                      transform: `translateX(${lhIdx * 100}%)`,
                      pointerEvents: 'none',
                    }}
                  />
                  {LINE_HEIGHT_OPTIONS.map((opt) => {
                    const active = readerLineHeight === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onSetLineHeight(opt.key)}
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          minHeight: 32,
                          border: 'none',
                          borderRadius: 999,
                          background: 'transparent',
                          color: active ? accentInk : glass.muted,
                          fontSize: 12,
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          transition: 'color 0.2s ease',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="lt-drawer-dock-btn"
                  aria-pressed={visualPrefs.indent}
                  onClick={() => onUpdateVisualPrefs({ indent: !visualPrefs.indent })}
                  style={{
                    minHeight: 38,
                    padding: '0 14px',
                    borderRadius: 999,
                    border: `1px solid ${visualPrefs.indent ? glass.accentBorder : divColor}`,
                    background: visualPrefs.indent ? glass.accentSoft : subtleBg,
                    color: visualPrefs.indent ? accentInk : glass.muted,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    flexShrink: 0,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {visualPrefs.indent ? (
                    <span className="lt-aa-check-pop" style={{ display: 'inline-flex' }}>
                      <IconCheck size={12} strokeWidth={2.5} />
                    </span>
                  ) : null}
                  <span>缩进</span>
                </button>
              </div>
            </>
          ) : null}

          {/* ============ 舱 2：纸色（并排亮度/暖光双宽轨 + 纸张肌理 + 10 套纸色与自定义调色） ============ */}
          {cabin === 'paper' ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                {/* 亮度宽拉轨 */}
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="阅读亮度"
                  aria-valuemin={45}
                  aria-valuemax={100}
                  aria-valuenow={visualPrefs.brightness}
                  aria-valuetext={`${visualPrefs.brightness}%`}
                  className={`lt-aa-wide-track${draggingTrack === 'brightness' ? ' dragging' : ''}`}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      applyBrightness(visualPrefs.brightness - 5);
                    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      applyBrightness(visualPrefs.brightness + 5);
                    }
                  }}
                  {...makeTrackHandlers('brightness')}
                  style={{
                    position: 'relative',
                    height: 40,
                    borderRadius: 999,
                    background: subtleBg,
                    border: `1px solid ${
                      draggingTrack === 'brightness' ? glass.accentBorder : divColor
                    }`,
                    boxShadow:
                      draggingTrack === 'brightness'
                        ? isDark
                          ? '0 0 0 3px rgba(92, 224, 174, 0.14)'
                          : '0 0 0 3px rgba(25, 94, 71, 0.10)'
                        : 'none',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0 12px',
                    cursor: 'ew-resize',
                    touchAction: 'none',
                  }}
                >
                  <div
                    className="lt-aa-wide-fill"
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: 0,
                      bottom: 0,
                      left: 0,
                      width: `${Math.max(16, brightPct)}%`,
                      borderRadius: 999,
                      background: accentFill,
                      pointerEvents: 'none',
                      overflow: 'hidden',
                    }}
                  >
                    {draggingTrack === 'brightness' ? (
                      <div
                        className="lt-auto-track-shimmer"
                        style={{
                          position: 'absolute',
                          inset: 0,
                          width: '50%',
                          background: isDark
                            ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.22), transparent)'
                            : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.52), transparent)',
                        }}
                      />
                    ) : null}
                  </div>
                  <span
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      pointerEvents: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      fontSize: 12,
                      fontWeight: 600,
                      color: glass.ink,
                    }}
                  >
                    <IconSun size={14} style={{ color: accentInk }} />
                    <span>亮度</span>
                  </span>
                  <span
                    key={brightPulseSeq}
                    className={brightPulseSeq > 0 ? 'lt-aa-val-pop' : undefined}
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      pointerEvents: 'none',
                      fontSize: 12,
                      fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                      color: accentInk,
                    }}
                  >
                    {visualPrefs.brightness}%
                  </span>
                </div>

                {/* 暖光色温宽拉轨 */}
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="暖黄护眼色温"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={visualPrefs.warmth}
                  aria-valuetext={visualPrefs.warmth === 0 ? '自然' : `${visualPrefs.warmth}%`}
                  className={`lt-aa-wide-track${draggingTrack === 'warmth' ? ' dragging' : ''}`}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      applyWarmth(visualPrefs.warmth - 5);
                    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      applyWarmth(visualPrefs.warmth + 5);
                    }
                  }}
                  {...makeTrackHandlers('warmth')}
                  style={{
                    position: 'relative',
                    height: 40,
                    borderRadius: 999,
                    background: subtleBg,
                    border: `1px solid ${
                      draggingTrack === 'warmth'
                        ? isDark
                          ? 'rgba(242, 178, 86, 0.44)'
                          : 'rgba(201, 111, 30, 0.36)'
                        : divColor
                    }`,
                    boxShadow:
                      draggingTrack === 'warmth'
                        ? '0 0 0 3px rgba(242, 178, 86, 0.16)'
                        : 'none',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '0 12px',
                    cursor: 'ew-resize',
                    touchAction: 'none',
                  }}
                >
                  <div
                    className="lt-aa-wide-fill"
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: 0,
                      bottom: 0,
                      left: 0,
                      width: `${Math.max(12, warmPct)}%`,
                      borderRadius: 999,
                      background: amberFill,
                      pointerEvents: 'none',
                      overflow: 'hidden',
                    }}
                  >
                    {draggingTrack === 'warmth' ? (
                      <div
                        className="lt-auto-track-shimmer"
                        style={{
                          position: 'absolute',
                          inset: 0,
                          width: '50%',
                          background: isDark
                            ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.22), transparent)'
                            : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.52), transparent)',
                        }}
                      />
                    ) : null}
                  </div>
                  <span
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      pointerEvents: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      fontSize: 12,
                      fontWeight: 600,
                      color: glass.ink,
                    }}
                  >
                    <IconMoon size={13} style={{ color: visualPrefs.warmth > 0 ? amberInk : glass.muted }} />
                    <span>暖光</span>
                  </span>
                  <span
                    key={warmPulseSeq}
                    className={warmPulseSeq > 0 ? 'lt-aa-val-pop' : undefined}
                    style={{
                      position: 'relative',
                      zIndex: 1,
                      pointerEvents: 'none',
                      fontSize: 12,
                      fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                      color: visualPrefs.warmth > 0 ? amberInk : glass.muted,
                    }}
                  >
                    {visualPrefs.warmth === 0 ? '自然' : `${visualPrefs.warmth}%`}
                  </span>
                </div>
              </div>

              {/* 纸张肌理 3 档弹性胶囊 */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 600, color: glass.muted, paddingLeft: 4 }}>
                  纸张肌理
                </span>
                <div
                  role="group"
                  aria-label="纸张肌理"
                  style={{
                    position: 'relative',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    width: 196,
                    padding: 2,
                    borderRadius: 999,
                    background: subtleBg,
                    border: `1px solid ${divColor}`,
                  }}
                >
                  <div
                    className="lt-aa-seg-thumb"
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: 2,
                      bottom: 2,
                      left: 2,
                      width: 'calc((100% - 4px) / 3)',
                      borderRadius: 999,
                      background: thumbBg,
                      boxShadow: isDark
                        ? '0 2px 8px rgba(0, 0, 0, 0.34)'
                        : '0 2px 8px rgba(34, 24, 14, 0.08)',
                      transform: `translateX(${texIdx * 100}%)`,
                      pointerEvents: 'none',
                    }}
                  />
                  {PAPER_TEXTURE_OPTIONS.map((opt) => {
                    const active = visualPrefs.paperTexture === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          onUpdateVisualPrefs({
                            paperTexture: opt.key as PaperTexturePreset,
                          })
                        }
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          minHeight: 28,
                          border: 'none',
                          borderRadius: 999,
                          background: 'transparent',
                          color: active ? accentInk : glass.muted,
                          fontSize: 12,
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          transition: 'color 0.2s ease',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 10 套出版级微缩纸页主题卡 + 自定义卡 */}
              <div
                ref={themeRailRef}
                className="lt-wr-theme-rail"
                onWheel={(e) => {
                  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                    e.currentTarget.scrollLeft += e.deltaY;
                  }
                }}
              >
                {WEREAD_PRESET_THEME_LIST.map((key) => {
                  const t = WEREAD_THEMES[key];
                  const active = activeThemeKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      data-theme-active={active ? '1' : undefined}
                      className="lt-wr-theme-card"
                      aria-pressed={active}
                      onClick={() => onSelectPaperTheme(key)}
                      style={{
                        background: t.swatchBg,
                        color: t.swatchFg,
                        border: active
                          ? `2px solid ${accentInk}`
                          : `1px solid ${t.isDark ? 'rgba(255,255,255,0.14)' : 'rgba(34,37,42,0.14)'}`,
                        boxShadow: active
                          ? `0 0 0 2px ${glass.accentSoft}, 0 4px 10px rgba(0,0,0,0.10)`
                          : '0 1px 2px rgba(0,0,0,0.04)',
                      }}
                    >
                      {active ? (
                        <span
                          className="lt-aa-check-pop"
                          style={{
                            position: 'absolute',
                            top: 4,
                            right: 4,
                            width: 14,
                            height: 14,
                            borderRadius: 7,
                            background: accentInk,
                            color: isDark ? '#071D14' : '#FFFFFF',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <IconCheck size={9} strokeWidth={2.8} />
                        </span>
                      ) : null}
                      <div
                        style={{
                          width: '100%',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 3,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 13.5,
                            fontWeight: 700,
                            lineHeight: 1.15,
                            fontFamily: READER_FONT_STACKS.serif,
                            color: t.swatchFg,
                          }}
                        >
                          永
                        </span>
                        <div
                          style={{
                            width: '68%',
                            height: 2,
                            borderRadius: 1,
                            background: t.swatchFg,
                            opacity: 0.26,
                          }}
                        />
                        <div
                          style={{
                            width: '46%',
                            height: 2,
                            borderRadius: 1,
                            background: t.swatchFg,
                            opacity: 0.16,
                          }}
                        />
                      </div>
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: active ? 700 : 500,
                          color: t.swatchFg,
                          opacity: active ? 1 : 0.86,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {t.label}
                      </span>
                    </button>
                  );
                })}

                {/* 自定义调色主题卡 */}
                {(() => {
                  const customActive = activeThemeKey === 'custom';
                  const cBg = visualPrefs.customColors.paperBg;
                  const cInk = visualPrefs.customColors.ink;
                  return (
                    <button
                      type="button"
                      data-theme-active={customActive ? '1' : undefined}
                      className="lt-wr-theme-card"
                      aria-pressed={customActive}
                      onClick={() => onSelectPaperTheme('custom')}
                      style={{
                        background: cBg,
                        color: cInk,
                        border: customActive
                          ? `2px solid ${accentInk}`
                          : `1px dashed ${theme.inkMuted}`,
                        boxShadow: customActive
                          ? `0 0 0 2px ${glass.accentSoft}, 0 4px 10px rgba(0,0,0,0.10)`
                          : 'none',
                      }}
                    >
                      {customActive ? (
                        <span
                          className="lt-aa-check-pop"
                          style={{
                            position: 'absolute',
                            top: 4,
                            right: 4,
                            width: 14,
                            height: 14,
                            borderRadius: 7,
                            background: accentInk,
                            color: isDark ? '#071D14' : '#FFFFFF',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <IconCheck size={9} strokeWidth={2.8} />
                        </span>
                      ) : null}
                      <div
                        style={{
                          width: '100%',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          gap: 3,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 13.5,
                            fontWeight: 700,
                            lineHeight: 1.15,
                            fontFamily: READER_FONT_STACKS.serif,
                            color: cInk,
                          }}
                        >
                          调
                        </span>
                        <div
                          style={{
                            width: '72%',
                            height: 3,
                            borderRadius: 2,
                            background:
                              'linear-gradient(90deg, #E8963B 0%, #46B284 50%, #5E9CE8 100%)',
                            opacity: 0.88,
                          }}
                        />
                      </div>
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: customActive ? 700 : 500,
                          color: cInk,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        自定义
                      </span>
                    </button>
                  );
                })()}
              </div>

              {/* 自定义主题平滑展开调色条 */}
              <div className={`lt-aa-custom-collapse${activeThemeKey === 'custom' ? ' open' : ''}`}>
                <div className="lt-aa-custom-inner">
                  <div
                    style={{
                      padding: '8px 11px',
                      borderRadius: 12,
                      background: cardBg,
                      border: `1px solid ${divColor}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      flexWrap: 'wrap',
                    }}
                  >
                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        color: glass.ink,
                        cursor: 'pointer',
                      }}
                    >
                      <span>纸色</span>
                      <input
                        type="color"
                        value={visualPrefs.customColors.paperBg}
                        onChange={(e) =>
                          onUpdateVisualPrefs({
                            customColors: {
                              ...visualPrefs.customColors,
                              paperBg: e.target.value,
                            },
                          })
                        }
                        style={{
                          width: 24,
                          height: 24,
                          border: 'none',
                          background: 'transparent',
                          cursor: 'pointer',
                          padding: 0,
                        }}
                      />
                    </label>

                    <label
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        color: glass.ink,
                        cursor: 'pointer',
                      }}
                    >
                      <span>墨色</span>
                      <input
                        type="color"
                        value={visualPrefs.customColors.ink}
                        onChange={(e) =>
                          onUpdateVisualPrefs({
                            customColors: {
                              ...visualPrefs.customColors,
                              ink: e.target.value,
                            },
                          })
                        }
                        style={{
                          width: 24,
                          height: 24,
                          border: 'none',
                          background: 'transparent',
                          cursor: 'pointer',
                          padding: 0,
                        }}
                      />
                    </label>

                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 700,
                        padding: '3px 9px',
                        borderRadius: 999,
                        background:
                          customRatio >= 4.5 ? glass.accentSoft : 'rgba(209,75,63,0.14)',
                        color: customRatio >= 4.5 ? accentInk : theme.danger,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      对比度 {customRatio.toFixed(1)} · {customRatioLabel}
                    </span>
                  </div>
                </div>
              </div>
            </>
          ) : null}

          {/* ============ 舱 3：阅读（版式弹性槽 + 4 档翻页动画 + 一键自动阅读） ============ */}
          {cabin === 'read' ? (
            <>
              {/* 版式弹性滑块槽 */}
              <div
                role="group"
                aria-label="阅读版式"
                style={{
                  position: 'relative',
                  display: 'grid',
                  gridTemplateColumns: isDesktop ? 'repeat(3, 1fr)' : 'repeat(2, 1fr)',
                  padding: 3,
                  borderRadius: 999,
                  background: subtleBg,
                  border: `1px solid ${divColor}`,
                }}
              >
                <div
                  className="lt-aa-seg-thumb"
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: 3,
                    bottom: 3,
                    left: 3,
                    width: isDesktop ? 'calc((100% - 6px) / 3)' : 'calc((100% - 6px) / 2)',
                    borderRadius: 999,
                    background: thumbBg,
                    boxShadow: isDark
                      ? '0 2px 8px rgba(0, 0, 0, 0.34)'
                      : '0 2px 8px rgba(34, 24, 14, 0.08)',
                    transform: `translateX(${layoutIdx * 100}%)`,
                    pointerEvents: 'none',
                  }}
                />
                {isDesktop
                  ? DESKTOP_LAYOUT_OPTIONS.map((opt) => {
                      const active = visualPrefs.desktopLayout === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onUpdateVisualPrefs({ desktopLayout: opt.key })}
                          style={{
                            position: 'relative',
                            zIndex: 1,
                            minHeight: 36,
                            border: 'none',
                            borderRadius: 999,
                            background: 'transparent',
                            color: active ? accentInk : glass.muted,
                            fontSize: 12.5,
                            fontWeight: active ? 700 : 500,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                            transition: 'color 0.2s ease',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })
                  : MOBILE_FLOW_OPTIONS.map((opt) => {
                      const active = visualPrefs.mobileFlow === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onUpdateVisualPrefs({ mobileFlow: opt.key })}
                          style={{
                            position: 'relative',
                            zIndex: 1,
                            minHeight: 36,
                            border: 'none',
                            borderRadius: 999,
                            background: 'transparent',
                            color: active ? accentInk : glass.muted,
                            fontSize: 12.5,
                            fontWeight: active ? 700 : 500,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                            transition: 'color 0.2s ease',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
              </div>

              {/* 翻页动画 4 档弹性滑块槽 */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div
                  role="group"
                  aria-label="翻页动画"
                  style={{
                    position: 'relative',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, 1fr)',
                    padding: 3,
                    borderRadius: 999,
                    background: subtleBg,
                    border: `1px solid ${divColor}`,
                    opacity: isScrollFlow ? 0.68 : 1,
                    transition: 'opacity 0.2s ease',
                  }}
                >
                  <div
                    className="lt-aa-seg-thumb"
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: 3,
                      bottom: 3,
                      left: 3,
                      width: 'calc((100% - 6px) / 4)',
                      borderRadius: 999,
                      background: thumbBg,
                      boxShadow: isDark
                        ? '0 2px 8px rgba(0, 0, 0, 0.34)'
                        : '0 2px 8px rgba(34, 24, 14, 0.08)',
                      transform: `translateX(${turnIdx * 100}%)`,
                      pointerEvents: 'none',
                    }}
                  />
                  {PAGE_TURN_OPTIONS.map((opt) => {
                    const active = visualPrefs.pageTurnMode === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          onUpdateVisualPrefs({ pageTurnMode: opt.key as PageTurnMode });
                          if (isScrollFlow && opt.key !== 'none') {
                            onShowToast(
                              `已设为「${opt.label}」，切至左右翻页或切节时生效`,
                              'info'
                            );
                          }
                        }}
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          minHeight: 34,
                          border: 'none',
                          borderRadius: 999,
                          background: 'transparent',
                          color: active ? accentInk : glass.muted,
                          fontSize: 12,
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          transition: 'color 0.2s ease',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 移动端：沉浸隐藏系统状态栏开关（默认开启，点屏唤出菜单时自动恢复） */}
              {!isDesktop ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={visualPrefs.hideStatusBar}
                  aria-label="沉浸隐藏状态栏"
                  data-testid="reader-hide-status-bar-toggle"
                  onClick={() => {
                    const next = !visualPrefs.hideStatusBar;
                    onUpdateVisualPrefs({ hideStatusBar: next });
                    onShowToast(
                      next ? '已开启沉浸状态栏，点屏可唤出' : '已改为常驻显示状态栏',
                      'info'
                    );
                  }}
                  style={{
                    width: '100%',
                    minHeight: 44,
                    padding: '6px 12px',
                    borderRadius: 14,
                    border: `1px solid ${visualPrefs.hideStatusBar ? glass.accentBorder : divColor}`,
                    background: visualPrefs.hideStatusBar ? glass.accentSoft : subtleBg,
                    color: glass.ink,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'background 0.2s ease, border-color 0.2s ease',
                  }}
                >
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700, color: glass.ink }}>
                      沉浸隐藏状态栏
                    </span>
                    <span style={{ fontSize: 11, color: glass.muted }}>
                      看书隐藏顶栏，轻点屏幕随菜单唤出
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    style={{
                      width: 38,
                      height: 22,
                      borderRadius: 999,
                      padding: 2,
                      background: visualPrefs.hideStatusBar
                        ? accentInk
                        : isDark
                          ? 'rgba(255, 255, 255, 0.18)'
                          : 'rgba(24, 38, 32, 0.18)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: visualPrefs.hideStatusBar ? 'flex-end' : 'flex-start',
                      flexShrink: 0,
                      transition: 'background 0.2s ease',
                    }}
                  >
                    <span
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: 999,
                        background: '#FFFFFF',
                        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.22)',
                      }}
                    />
                  </span>
                </button>
              ) : null}

              {/* 醒目一键开启自动阅读卡片 */}
              <button
                type="button"
                className="lt-aa-auto-card"
                onClick={onStartOrToggleAutoRead}
                style={{
                  width: '100%',
                  minHeight: 46,
                  padding: '0 14px',
                  borderRadius: 16,
                  border: `1px solid ${glass.accentBorder}`,
                  background: glass.accentSoft,
                  color: accentInk,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  cursor: 'pointer',
                }}
              >
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 13,
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {autoReadActive && !autoReadPaused ? (
                    <IconPause size={14} />
                  ) : (
                    <IconAutoPlay size={16} />
                  )}
                  <span>
                    {autoReadActive
                      ? autoReadPaused
                        ? '继续自动阅读'
                        : '自动阅读中 · 调速'
                      : '开启自动阅读'}
                  </span>
                </span>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    opacity: 0.85,
                    fontVariantNumeric: 'tabular-nums',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {isScrollFlow
                    ? `匀速滚动 · ${visualPrefs.autoReadSpeed} 档`
                    : visualPrefs.autoReadMode === 'sweep'
                      ? `扫描覆盖 · ${visualPrefs.autoReadSpeed} 档`
                      : `整页定时 · ${computeAutoPageSeconds(visualPrefs.autoReadSpeed)}s`}
                </span>
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );

  // 桌面端：右侧工具栏旁悬浮三舱岛
  if (isDesktop) {
    return (
      <div
        role="dialog"
        aria-label="排版与护眼设置"
        data-aa-island="desktop"
        data-aa-state={open ? 'open' : 'closing'}
        className={open ? 'lt-aa-desk-in' : 'lt-aa-desk-out'}
        style={{
          position: 'absolute',
          right: 76,
          top: '50%',
          width: 372,
          zIndex: 42,
          pointerEvents: open ? 'auto' : 'none',
        }}
      >
        {islandCore}
      </div>
    );
  }

  // 手机端：底部极轻渐变遮罩（不暗化上半屏正文，确保调亮温/纸色所见即所得） + 四周留白悬浮三舱岛
  return (
    <>
      <div
        className={open ? 'lt-auto-backdrop-in' : 'lt-auto-backdrop-out'}
        onClick={() => {
          if (open) onClose();
        }}
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          background: isDark
            ? 'radial-gradient(120% 45% at 50% 100%, rgba(0, 0, 0, 0.34) 0%, transparent 72%)'
            : 'radial-gradient(120% 45% at 50% 100%, rgba(34, 24, 14, 0.12) 0%, transparent 72%)',
          zIndex: 35,
          pointerEvents: open ? 'auto' : 'none',
        }}
      />
      <div
        role="dialog"
        aria-label="排版与护眼设置"
        data-aa-island="mobile"
        data-aa-state={open ? 'open' : 'closing'}
        style={{
          position: 'absolute',
          left: '50%',
          transform: 'translateX(-50%)',
          bottom: 'max(14px, calc(var(--lt-reader-bottom, 0px) + 12px))',
          maxHeight: 'calc(100% - 26px - var(--lt-reader-top, 0px) - var(--lt-reader-bottom, 0px))',
          display: 'flex',
          flexDirection: 'column',
          width: 'min(372px, calc(100% - 24px))',
          zIndex: 36,
          pointerEvents: open ? 'auto' : 'none',
        }}
      >
        {islandCore}
      </div>
    </>
  );
}
