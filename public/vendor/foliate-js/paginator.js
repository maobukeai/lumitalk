const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

const debounce = (f, wait, immediate) => {
    let timeout
    return (...args) => {
        const later = () => {
            timeout = null
            if (!immediate) f(...args)
        }
        const callNow = immediate && !timeout
        if (timeout) clearTimeout(timeout)
        timeout = setTimeout(later, wait)
        if (callNow) f(...args)
    }
}

const lerp = (min, max, x) => x * (max - min) + min
const easeOutQuad = x => 1 - (1 - x) * (1 - x)
const easeOutCubic = x => 1 - Math.pow(1 - x, 3)
const easeOutQuint = x => 1 - Math.pow(1 - x, 2.75)
const easeInOutSine = x => -(Math.cos(Math.PI * x) - 1) / 2
const easeCurl = x => (x < 0.35
    ? easeInOutSine(x / 0.7) * 0.62
    : 0.31 + (1 - Math.pow(1 - (x - 0.35) / 0.65, 2.15)) * 0.69)
const easeSlide = x => 1 - Math.pow(1 - x, 3.0)
const isDarkColor = color => {
    if (!color || typeof color !== 'string') return false
    const c = color.trim()
    let r = 240, g = 235, b = 225
    const hex = c.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
    if (hex) {
        const h = hex[1]
        if (h.length === 3) {
            r = parseInt(h[0] + h[0], 16)
            g = parseInt(h[1] + h[1], 16)
            b = parseInt(h[2] + h[2], 16)
        } else {
            r = parseInt(h.slice(0, 2), 16)
            g = parseInt(h.slice(2, 4), 16)
            b = parseInt(h.slice(4, 6), 16)
        }
    } else {
        const rgb = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i)
        if (rgb) {
            r = Number(rgb[1]); g = Number(rgb[2]); b = Number(rgb[3])
        } else {
            return false
        }
    }
    return (0.299 * r + 0.587 * g + 0.114 * b) < 128
}
const prefersReducedMotion = () => {
    try {
        return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
    } catch {
        return false
    }
}
const animate = (a, b, duration, ease, render) => new Promise(resolve => {
    let start
    const step = now => {
        if (document.hidden) {
            render(lerp(a, b, 1))
            return resolve()
        }
        start ??= now
        const fraction = Math.min(1, (now - start) / duration)
        render(lerp(a, b, ease(fraction)))
        if (fraction < 1) requestAnimationFrame(step)
        else resolve()
    }
    if (document.hidden) {
        render(lerp(a, b, 1))
        return resolve()
    }
    requestAnimationFrame(step)
})

// collapsed range doesn't return client rects sometimes (or always?)
// try make get a non-collapsed range or element
const uncollapse = range => {
    if (!range?.collapsed) return range
    const { endOffset, endContainer } = range
    if (endContainer.nodeType === 1) {
        const node = endContainer.childNodes[endOffset]
        if (node?.nodeType === 1) return node
        return endContainer
    }
    if (endOffset + 1 < endContainer.length) range.setEnd(endContainer, endOffset + 1)
    else if (endOffset > 1) range.setStart(endContainer, endOffset - 1)
    else return endContainer.parentNode
    return range
}

const makeRange = (doc, node, start, end = start) => {
    const range = doc.createRange()
    range.setStart(node, start)
    range.setEnd(node, end)
    return range
}

// use binary search to find an offset value in a text node
const bisectNode = (doc, node, cb, start = 0, end = node.nodeValue.length) => {
    if (end - start === 1) {
        const result = cb(makeRange(doc, node, start), makeRange(doc, node, end))
        return result < 0 ? start : end
    }
    const mid = Math.floor(start + (end - start) / 2)
    const result = cb(makeRange(doc, node, start, mid), makeRange(doc, node, mid, end))
    return result < 0 ? bisectNode(doc, node, cb, start, mid)
        : result > 0 ? bisectNode(doc, node, cb, mid, end) : mid
}

const { SHOW_ELEMENT, SHOW_TEXT, SHOW_CDATA_SECTION,
    FILTER_ACCEPT, FILTER_REJECT, FILTER_SKIP } = NodeFilter

const filter = SHOW_ELEMENT | SHOW_TEXT | SHOW_CDATA_SECTION

// needed cause there seems to be a bug in `getBoundingClientRect()` in Firefox
// where it fails to include rects that have zero width and non-zero height
// (CSSOM spec says "rectangles [...] of which the height or width is not zero")
// which makes the visible range include an extra space at column boundaries
const getBoundingClientRect = target => {
    let top = Infinity, right = -Infinity, left = Infinity, bottom = -Infinity
    for (const rect of target.getClientRects()) {
        left = Math.min(left, rect.left)
        top = Math.min(top, rect.top)
        right = Math.max(right, rect.right)
        bottom = Math.max(bottom, rect.bottom)
    }
    return new DOMRect(left, top, right - left, bottom - top)
}

const getVisibleRange = (doc, start, end, mapRect) => {
    // first get all visible nodes
    const acceptNode = node => {
        const name = node.localName?.toLowerCase()
        // ignore all scripts, styles, and their children
        if (name === 'script' || name === 'style') return FILTER_REJECT
        if (node.nodeType === 1) {
            const { left, right } = mapRect(node.getBoundingClientRect())
            // no need to check child nodes if it's completely out of view
            if (right < start || left > end) return FILTER_REJECT
            // elements must be completely in view to be considered visible
            // because you can't specify offsets for elements
            if (left >= start && right <= end) return FILTER_ACCEPT
            // TODO: it should probably allow elements that do not contain text
            // because they can exceed the whole viewport in both directions
            // especially in scrolled mode
        } else {
            // ignore empty text nodes
            if (!node.nodeValue?.trim()) return FILTER_SKIP
            // create range to get rect
            const range = doc.createRange()
            range.selectNodeContents(node)
            const { left, right } = mapRect(range.getBoundingClientRect())
            // it's visible if any part of it is in view
            if (right >= start && left <= end) return FILTER_ACCEPT
        }
        return FILTER_SKIP
    }
    const walker = doc.createTreeWalker(doc.body, filter, { acceptNode })
    const nodes = []
    for (let node = walker.nextNode(); node; node = walker.nextNode())
        nodes.push(node)

    // we're only interested in the first and last visible nodes
    const from = nodes[0] ?? doc.body
    const to = nodes[nodes.length - 1] ?? from

    // find the offset at which visibility changes
    const startOffset = from.nodeType === 1 ? 0
        : bisectNode(doc, from, (a, b) => {
            const p = mapRect(getBoundingClientRect(a))
            const q = mapRect(getBoundingClientRect(b))
            if (p.right < start && q.left > start) return 0
            return q.left > start ? -1 : 1
        })
    const endOffset = to.nodeType === 1 ? 0
        : bisectNode(doc, to, (a, b) => {
            const p = mapRect(getBoundingClientRect(a))
            const q = mapRect(getBoundingClientRect(b))
            if (p.right < end && q.left > end) return 0
            return q.left > end ? -1 : 1
        })

    const range = doc.createRange()
    range.setStart(from, startOffset)
    range.setEnd(to, endOffset)
    return range
}

const selectionIsBackward = sel => {
    const range = document.createRange()
    range.setStart(sel.anchorNode, sel.anchorOffset)
    range.setEnd(sel.focusNode, sel.focusOffset)
    return range.collapsed
}

const setSelectionTo = (target, collapse) => {
    let range
    if (target.startContainer) range = target.cloneRange()
    else if (target.nodeType) {
        range = document.createRange()
        range.selectNode(target)
    }
    if (range) {
        const sel = range.startContainer.ownerDocument.defaultView.getSelection()
        if (sel) {
            sel.removeAllRanges()
            if (collapse === -1) range.collapse(true)
            else if (collapse === 1) range.collapse()
            sel.addRange(range)
        }
    }
}

const getDirection = doc => {
    const { defaultView } = doc
    const { writingMode, direction } = defaultView.getComputedStyle(doc.body)
    const vertical = writingMode === 'vertical-rl'
        || writingMode === 'vertical-lr'
    const rtl = doc.body.dir === 'rtl'
        || direction === 'rtl'
        || doc.documentElement.dir === 'rtl'
    return { vertical, rtl }
}

const getBackground = doc => {
    const bodyStyle = doc.defaultView.getComputedStyle(doc.body)
    return bodyStyle.backgroundColor === 'rgba(0, 0, 0, 0)'
        && bodyStyle.backgroundImage === 'none'
        ? doc.defaultView.getComputedStyle(doc.documentElement).background
        : bodyStyle.background
}

const makeMarginals = (length, part) => Array.from({ length }, () => {
    const div = document.createElement('div')
    const child = document.createElement('div')
    div.append(child)
    child.setAttribute('part', part)
    return div
})

const setStylesImportant = (el, styles) => {
    const { style } = el
    for (const [k, v] of Object.entries(styles)) style.setProperty(k, v, 'important')
}

class View {
    #observer = new ResizeObserver(() => this.expand())
    #element = document.createElement('div')
    #iframe = document.createElement('iframe')
    #contentRange = document.createRange()
    #overlayer
    #vertical = false
    #rtl = false
    #column = true
    #size
    #layout = {}
    #lastExpandedSize = 0
    #lastPadding = '0'
    constructor({ container, onExpand }) {
        this.container = container
        this.onExpand = onExpand
        this.#iframe.setAttribute('part', 'filter')
        this.#element.append(this.#iframe)
        Object.assign(this.#element.style, {
            boxSizing: 'content-box',
            position: 'relative',
            overflow: 'hidden',
            flex: '0 0 auto',
            width: '100%', height: '100%',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
        })
        Object.assign(this.#iframe.style, {
            overflow: 'hidden',
            border: '0',
            display: 'none',
            width: '100%', height: '100%',
        })
        // `allow-scripts` is needed for events because of WebKit bug
        // https://bugs.webkit.org/show_bug.cgi?id=218086
        this.#iframe.setAttribute('sandbox', 'allow-same-origin allow-scripts')
        this.#iframe.setAttribute('scrolling', 'no')
    }
    get element() {
        return this.#element
    }
    get document() {
        return this.#iframe.contentDocument
    }
    async load(src, afterLoad, beforeRender, markup) {
        if (typeof src !== 'string' && markup == null) throw new Error(`${src} is not string`)
        return new Promise((resolve, reject) => {
            const onLoad = () => {
                const doc = this.document
                if (doc?.URL === 'about:blank' && (markup != null || src !== 'about:blank')) return
                this.#iframe.removeEventListener('load', onLoad)
                try {
                    if (!doc?.body) throw new Error('Reading section did not load a body')
                    afterLoad?.(doc)

                    // it needs to be visible for Firefox to get computed style
                    this.#iframe.style.display = 'block'
                    const { vertical, rtl } = getDirection(doc)
                    const background = getBackground(doc)
                    this.#iframe.style.display = 'none'

                    this.#vertical = vertical
                    this.#rtl = rtl

                    this.#contentRange.selectNodeContents(doc.body)
                    const layout = beforeRender?.({ vertical, rtl, background })
                    this.#iframe.style.display = 'block'
                    this.render(layout)
                    this.#observer.observe(doc.body)

                    // Firefox does not always observe edits inside the frame.
                    doc.fonts.ready.then(() => this.expand())
                    resolve()
                } catch (error) {
                    reject(error)
                }
            }
            this.#iframe.addEventListener('load', onLoad)
            // 晴语的虚拟章节是已转义的正文，可直接在不支持 blob 导航的 WebView 中显示。
            if (markup != null) this.#iframe.srcdoc = markup
            else this.#iframe.src = src
        })
    }
    render(layout) {
        if (!layout) return
        this.#column = layout.flow !== 'scrolled'
        this.#layout = layout
        if (this.#column) this.columnize(layout)
        else this.scrolled(layout)
    }
    scrolled({ gap, columnWidth }) {
        const vertical = this.#vertical
        const doc = this.document
        setStylesImportant(doc.documentElement, {
            'box-sizing': 'border-box',
            'padding': vertical ? `${gap}px 0` : `0 ${gap}px`,
            'column-width': 'auto',
            'height': 'auto',
            'width': 'auto',
        })
        setStylesImportant(doc.body, {
            [vertical ? 'max-height' : 'max-width']: `${columnWidth}px`,
            'margin': 'auto',
        })
        this.setImageSize()
        this.expand()
    }
    columnize({ width, height, gap, margin, columnWidth }) {
        const vertical = this.#vertical
        this.#size = vertical ? height : width
        const padBlock = Math.max(0, Math.round(margin || 0))
        const padInline = gap / 2

        const doc = this.document
        setStylesImportant(doc.documentElement, {
            'box-sizing': 'border-box',
            'column-width': `${Math.floor(columnWidth)}px`,
            'column-gap': `${gap}px`,
            'column-fill': 'auto',
            ...(vertical
                ? { 'width': `${width}px` }
                : { 'height': `${height}px` }),
            'padding': vertical
                ? `${padInline}px ${padBlock}px`
                : `${padBlock}px ${padInline}px`,
            'overflow': 'hidden',
            // force wrap long words
            'overflow-wrap': 'break-word',
            // reset some potentially problematic props
            'position': 'static', 'border': '0', 'margin': '0',
            'max-height': 'none', 'max-width': 'none',
            'min-height': 'none', 'min-width': 'none',
            // fix glyph clipping in WebKit
            '-webkit-line-box-contain': 'block glyphs replaced',
        })
        setStylesImportant(doc.body, {
            'max-height': 'none',
            'max-width': 'none',
            'margin': '0',
        })
        this.setImageSize()
        this.expand()
    }
    setImageSize() {
        const { width, height, margin } = this.#layout
        const vertical = this.#vertical
        const doc = this.document
        for (const el of doc.body.querySelectorAll('img, svg, video')) {
            // preserve max size if they are already set
            const { maxHeight, maxWidth } = doc.defaultView.getComputedStyle(el)
            setStylesImportant(el, {
                'max-height': vertical
                    ? (maxHeight !== 'none' && maxHeight !== '0px' ? maxHeight : '100%')
                    : `${height - margin * 2}px`,
                'max-width': vertical
                    ? `${width - margin * 2}px`
                    : (maxWidth !== 'none' && maxWidth !== '0px' ? maxWidth : '100%'),
                'object-fit': 'contain',
                'page-break-inside': 'avoid',
                'break-inside': 'avoid',
                'box-sizing': 'border-box',
            })
        }
    }
    expand() {
        const { documentElement } = this.document
        if (this.#column) {
            const side = this.#vertical ? 'height' : 'width'
            const otherSide = this.#vertical ? 'width' : 'height'
            const contentRect = this.#contentRange.getBoundingClientRect()
            const rootRect = documentElement.getBoundingClientRect()
            // offset caused by column break at the start of the page
            // which seem to be supported only by WebKit and only for horizontal writing
            const contentStart = this.#vertical ? 0
                : this.#rtl ? rootRect.right - contentRect.right : contentRect.left - rootRect.left
            const contentSize = contentStart + contentRect[side]
            const pageCount = Math.ceil(contentSize / this.#size)
            const expandedSize = pageCount * this.#size
            this.#lastExpandedSize = expandedSize
            this.#lastPadding = '0'
            this.#element.style.padding = '0'
            this.#iframe.style[side] = `${expandedSize}px`
            this.#element.style[side] = `${expandedSize + this.#size * 2}px`
            this.#iframe.style[otherSide] = '100%'
            this.#element.style[otherSide] = '100%'
            documentElement.style[side] = `${this.#size}px`
            this.#syncOverlayer()
        } else {
            const side = this.#vertical ? 'width' : 'height'
            const otherSide = this.#vertical ? 'height' : 'width'
            const contentSize = documentElement.getBoundingClientRect()[side]
            const expandedSize = contentSize
            const { margin } = this.#layout
            const padding = this.#vertical ? `0 ${margin}px` : `${margin}px 0`
            this.#lastExpandedSize = expandedSize
            this.#lastPadding = padding
            this.#element.style.padding = padding
            this.#iframe.style[side] = `${expandedSize}px`
            this.#element.style[side] = `${expandedSize}px`
            this.#iframe.style[otherSide] = '100%'
            this.#element.style[otherSide] = '100%'
            this.#syncOverlayer()
        }
        this.onExpand()
    }
    #syncOverlayer() {
        if (!this.#overlayer) return
        if (this.#column) {
            if (!this.#size) return
            const side = this.#vertical ? 'height' : 'width'
            this.#overlayer.element.style.margin = '0'
            this.#overlayer.element.style.left = this.#vertical ? '0' : `${this.#size}px`
            this.#overlayer.element.style.top = this.#vertical ? `${this.#size}px` : '0'
            this.#overlayer.element.style[side] = `${this.#lastExpandedSize}px`
            this.#overlayer.redraw()
        } else {
            const side = this.#vertical ? 'width' : 'height'
            this.#overlayer.element.style.margin = this.#lastPadding
            this.#overlayer.element.style.left = '0'
            this.#overlayer.element.style.top = '0'
            this.#overlayer.element.style[side] = `${this.#lastExpandedSize}px`
            this.#overlayer.redraw()
        }
    }
    set overlayer(overlayer) {
        this.#overlayer = overlayer
        this.#element.append(overlayer.element)
        this.#syncOverlayer()
    }
    get overlayer() {
        return this.#overlayer
    }
    destroy() {
        if (this.document?.body) this.#observer.unobserve(this.document.body)
        this.#observer.disconnect()
    }
}

const sameStyles = (a, b) => {
    if (a === b) return true
    if (Array.isArray(a) && Array.isArray(b))
        return a.length === b.length && a.every((v, i) => v === b[i])
    return false
}

// NOTE: everything here assumes the so-called "negative scroll type" for RTL
export class Paginator extends HTMLElement {
    static observedAttributes = [
        'flow', 'gap', 'margin',
        'max-inline-size', 'max-block-size', 'max-column-count',
        'page-turn', 'page-bg', 'page-accent',
        'page-head', 'page-head-right', 'page-head-bm', 'page-foot-left', 'page-foot-right', 'page-chrome-ink',
    ]
    #root = this.attachShadow({ mode: 'closed' })
    #observer = new ResizeObserver(() => this.render())
    #top
    #background
    #viewport
    #header
    #footer
    #view
    #activeSlot = null
    #slots = new Map()
    #preloadTimer = null
    #peekSlot = null
    #peekDir = 0
    #navToken = 0
    #stylesVersion = 0
    #turnFxEls = new Set()
    #animFinish = null
    #pendingTurn = null
    #dragSession = null
    #autoSweep = null
    #vertical = false
    #rtl = false
    #margin = 0
    #index = -1
    #anchor = 0 // anchor view to a fraction (0-1), Range, or Element
    #justAnchored = false
    #locked = false // while true, prevent any further navigation
    #styles
    #styleMap = new WeakMap()
    #mediaQuery = matchMedia('(prefers-color-scheme: dark)')
    #mediaQueryListener
    #scrollBounds
    #touchState
    #touchScrolled
    #interruptTouch = () => this.#onTouchCancel()
    #checkVisibility = () => { if (document.hidden) this.#onTouchCancel() }
    #lastVisibleRange
    constructor() {
        super()
        this.#root.innerHTML = `<style>
        :host {
            display: block;
            container-type: size;
        }
        :host, #top {
            box-sizing: border-box;
            position: relative;
            overflow: hidden;
            width: 100%;
            height: 100%;
        }
        #top {
            --_gap: 7%;
            --_margin: 48px;
            --_max-inline-size: 720px;
            --_max-block-size: 1440px;
            --_max-column-count: 2;
            --_max-column-count-portrait: 1;
            --_max-column-count-spread: var(--_max-column-count);
            --_half-gap: calc(var(--_gap) / 2);
            --_max-width: calc(var(--_max-inline-size) * var(--_max-column-count-spread));
            --_max-height: var(--_max-block-size);
            display: grid;
            grid-template-columns:
                minmax(var(--_half-gap), 1fr)
                var(--_half-gap)
                minmax(0, calc(var(--_max-width) - var(--_gap)))
                var(--_half-gap)
                minmax(var(--_half-gap), 1fr);
            grid-template-rows:
                minmax(var(--_margin), 1fr)
                minmax(0, var(--_max-height))
                minmax(var(--_margin), 1fr);
            &.vertical {
                --_max-column-count-spread: var(--_max-column-count-portrait);
                --_max-width: var(--_max-block-size);
                --_max-height: calc(var(--_max-inline-size) * var(--_max-column-count-spread));
            }
            @container (orientation: portrait) {
                & {
                    --_max-column-count-spread: var(--_max-column-count-portrait);
                }
                &.vertical {
                    --_max-column-count-spread: var(--_max-column-count);
                }
            }
        }
        #background {
            grid-column: 1 / -1;
            grid-row: 1 / -1;
        }
        #viewport {
            grid-column: 1 / -1;
            grid-row: 1 / -1;
            position: relative;
            overflow: hidden;
        }
        :host([flow="scrolled"]) #viewport {
            grid-column: 1 / -1;
            grid-row: 1 / -1;
        }
        .slot {
            position: absolute;
            inset: 0;
            overflow: hidden;
            visibility: hidden;
            pointer-events: none;
            z-index: 1;
            will-change: transform;
        }
        :host([flow="scrolled"]) .slot {
            overflow: auto;
        }
        .slot[data-active="true"] {
            visibility: visible;
            pointer-events: auto;
            z-index: 2;
        }
        .slot[data-peeking="true"] {
            visibility: visible;
            pointer-events: none;
            z-index: 3;
        }
        #header {
            grid-column: 3 / 4;
            grid-row: 1;
        }
        #footer {
            grid-column: 3 / 4;
            grid-row: 3;
            align-self: end;
        }
        #header, #footer {
            display: grid;
            height: var(--_margin);
        }
        :is(#header, #footer) > * {
            display: flex;
            align-items: center;
            min-width: 0;
        }
        :is(#header, #footer) > * > * {
            width: 100%;
            overflow: hidden;
            white-space: nowrap;
            text-overflow: ellipsis;
            text-align: center;
            font-size: .75em;
            opacity: .6;
        }
        @keyframes ltSweepBreath {
            0%, 100% { opacity: 0.96; filter: brightness(1.06); }
            50% { opacity: 0.46; filter: brightness(0.92); }
        }
        .lt-sweep-line {
            transition: opacity 0.22s ease, box-shadow 0.22s ease;
        }
        .lt-sweep-line.paused {
            animation: ltSweepBreath 2.1s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
            .lt-sweep-line,
            .lt-sweep-line.paused {
                animation: none !important;
                transition: none !important;
            }
        }
        </style>
        <div id="top">
            <div id="background" part="filter"></div>
            <div id="header"></div>
            <div id="viewport"></div>
            <div id="footer"></div>
        </div>
        `

        this.#top = this.#root.getElementById('top')
        this.#background = this.#root.getElementById('background')
        this.#viewport = this.#root.getElementById('viewport')
        this.#header = this.#root.getElementById('header')
        this.#footer = this.#root.getElementById('footer')

        this.#observer.observe(this.#viewport)

        const opts = { passive: false }
        this.addEventListener('touchstart', this.#onTouchStart.bind(this), opts)
        this.addEventListener('touchmove', this.#onTouchMove.bind(this), opts)
        this.addEventListener('touchend', this.#onTouchEnd.bind(this))
        this.addEventListener('touchcancel', this.#onTouchCancel.bind(this))
        window.addEventListener('blur', this.#interruptTouch)
        window.addEventListener('pagehide', this.#interruptTouch)
        document.addEventListener('visibilitychange', this.#checkVisibility)
        this.addEventListener('load', ({ detail: { doc } }) => {
            doc.addEventListener('touchstart', this.#onTouchStart.bind(this), opts)
            doc.addEventListener('touchmove', this.#onTouchMove.bind(this), opts)
            doc.addEventListener('touchend', this.#onTouchEnd.bind(this))
            doc.addEventListener('touchcancel', this.#onTouchCancel.bind(this))
        })

        this.addEventListener('relocate', ({ detail }) => {
            if (detail.reason === 'selection') setSelectionTo(this.#anchor, 0)
            else if (detail.reason === 'navigation') {
                if (this.#anchor === 1) setSelectionTo(detail.range, 1)
                else if (typeof this.#anchor === 'number')
                    setSelectionTo(detail.range, -1)
                else setSelectionTo(this.#anchor, -1)
            }
        })
        const checkPointerSelection = debounce((range, sel) => {
            if (!sel.rangeCount) return
            const selRange = sel.getRangeAt(0)
            const backward = selectionIsBackward(sel)
            if (backward && selRange.compareBoundaryPoints(Range.START_TO_START, range) < 0)
                this.prev()
            else if (!backward && selRange.compareBoundaryPoints(Range.END_TO_END, range) > 0)
                this.next()
        }, 700)
        this.addEventListener('load', ({ detail: { doc } }) => {
            let isPointerSelecting = false
            doc.addEventListener('pointerdown', () => isPointerSelecting = true)
            doc.addEventListener('pointerup', () => isPointerSelecting = false)
            let isKeyboardSelecting = false
            doc.addEventListener('keydown', () => isKeyboardSelecting = true)
            doc.addEventListener('keyup', () => isKeyboardSelecting = false)
            doc.addEventListener('selectionchange', () => {
                if (this.scrolled) return
                const range = this.#lastVisibleRange
                if (!range) return
                const sel = doc.getSelection()
                if (!sel.rangeCount) return
                if (isPointerSelecting && sel.type === 'Range')
                    checkPointerSelection(range, sel)
                else if (isKeyboardSelecting) {
                    const selRange = sel.getRangeAt(0).cloneRange()
                    const backward = selectionIsBackward(sel)
                    if (!backward) selRange.collapse()
                    this.#scrollToAnchor(selRange)
                }
            })
            doc.addEventListener('focusin', e => this.scrolled ? null :
                // NOTE: `requestAnimationFrame` is needed in WebKit
                requestAnimationFrame(() => this.#scrollToAnchor(e.target)))
        })

        this.#mediaQueryListener = () => {
            if (!this.#view) return
            this.#background.style.background = getBackground(this.#view.document)
        }
        this.#mediaQuery.addEventListener('change', this.#mediaQueryListener)
    }
    attributeChangedCallback(name, _, value) {
        switch (name) {
            case 'flow':
                this.render()
                break
            case 'gap':
            case 'margin':
                this.#top.style.setProperty('--_' + name, value)
                this.render()
                break
            case 'max-block-size':
            case 'max-column-count':
                this.#top.style.setProperty('--_' + name, value)
                break
            case 'max-inline-size':
                // needs explicit `render()` as it doesn't necessarily resize
                this.#top.style.setProperty('--_' + name, value)
                this.render()
                break
        }
    }
    open(book) {
        this.bookDir = book.dir
        this.sections = book.sections
        book.transformTarget?.addEventListener('data', ({ detail }) => {
            if (detail.type !== 'text/css') return
            const w = innerWidth
            const h = innerHeight
            detail.data = Promise.resolve(detail.data).then(data => data
                // unprefix as most of the props are (only) supported unprefixed
                .replace(/(?<=[{\s;])-epub-/gi, '')
                // replace vw and vh as they cause problems with layout
                .replace(/(\d*\.?\d+)vw/gi, (_, d) => parseFloat(d) * w / 100 + 'px')
                .replace(/(\d*\.?\d+)vh/gi, (_, d) => parseFloat(d) * h / 100 + 'px')
                // `page-break-*` unsupported in columns; replace with `column-break-*`
                .replace(/page-break-(after|before|inside)\s*:/gi, (_, x) =>
                    `-webkit-column-break-${x}:`)
                .replace(/break-(after|before|inside)\s*:\s*(avoid-)?page/gi, (_, x, y) =>
                    `break-${x}: ${y ?? ''}column`))
        })
    }
    get #activeContainer() {
        return this.#activeSlot?.container ?? this.#viewport
    }
    get preloadedIndices() {
        const result = []
        for (const [idx, slot] of this.#slots) {
            if (slot !== this.#activeSlot && slot.ready && !slot.destroyed) {
                result.push(idx)
            }
        }
        return result
    }
    #applyStylesToDoc(doc, styles) {
        const $$styles = this.#styleMap.get(doc)
        if (!$$styles || styles == null) return
        const [$beforeStyle, $style] = $$styles
        if (Array.isArray(styles)) {
            const [beforeStyle, style] = styles
            $beforeStyle.textContent = beforeStyle
            $style.textContent = style
        } else $style.textContent = styles
    }
    #computeLayout({ vertical, rtl }) {
        const { width, height } = this.#viewport.getBoundingClientRect()
        const size = vertical ? height : width

        const style = getComputedStyle(this.#top)
        const maxInlineSize = parseFloat(style.getPropertyValue('--_max-inline-size'))
        const maxColumnCount = parseInt(style.getPropertyValue('--_max-column-count-spread'))
        const margin = parseFloat(style.getPropertyValue('--_margin'))

        const g = parseFloat(style.getPropertyValue('--_gap')) / 100
        const flow = this.getAttribute('flow')
        if (flow === 'scrolled') {
            const gap = Math.max(16, Math.round(size * g))
            return { flow, margin, gap, columnWidth: maxInlineSize, vertical, rtl }
        }

        const divisor = Math.min(maxColumnCount, Math.ceil(size / maxInlineSize))
        const baseGap = Math.max(24, Math.round(size * g))
        const colSlot = size / divisor
        const maxColBudget = Math.max(200, Math.min(maxInlineSize, colSlot - baseGap))
        const gap = Math.max(baseGap, colSlot - maxColBudget)
        const columnWidth = colSlot - gap
        const marginalDivisor = vertical
            ? Math.min(2, Math.ceil(width / maxInlineSize))
            : divisor

        return { height, width, margin, gap, columnWidth, marginalDivisor, vertical, rtl }
    }
    #applyChromeLayout(slot) {
        const { vertical, rtl, background, layout } = slot
        this.#vertical = vertical
        this.#rtl = rtl
        this.#margin = layout?.margin ?? this.#margin
        this.#top.classList.toggle('vertical', vertical)
        if (background != null) this.#background.style.background = background

        const flow = this.getAttribute('flow')
        if (flow === 'scrolled') {
            this.setAttribute('dir', vertical ? 'rtl' : 'ltr')
            this.#top.style.padding = '0'
            this.heads = null
            this.feet = null
            this.#header.replaceChildren()
            this.#footer.replaceChildren()
            return
        }

        this.setAttribute('dir', rtl ? 'rtl' : 'ltr')
        const marginalDivisor = layout?.marginalDivisor ?? 1
        const gap = layout?.gap ?? 0
        const marginalStyle = {
            gridTemplateColumns: `repeat(${marginalDivisor}, 1fr)`,
            gap: `${gap}px`,
            direction: this.bookDir === 'rtl' ? 'rtl' : 'ltr',
        }
        Object.assign(this.#header.style, marginalStyle)
        Object.assign(this.#footer.style, marginalStyle)
        const heads = makeMarginals(marginalDivisor, 'head')
        const feet = makeMarginals(marginalDivisor, 'foot')
        this.heads = heads.map(el => el.children[0])
        this.feet = feet.map(el => el.children[0])
        this.#header.replaceChildren(...heads)
        this.#footer.replaceChildren(...feet)
    }
    #positionSlotAtEdge(slot, edge) {
        if (!slot || slot.destroyed) return
        const vertical = slot.vertical
        const rtl = slot.rtl
        const scrolled = this.scrolled
        const scrollProp = vertical
            ? (scrolled ? 'scrollLeft' : 'scrollTop')
            : (scrolled ? 'scrollTop' : 'scrollLeft')
        const sideProp = vertical
            ? (scrolled ? 'width' : 'height')
            : (scrolled ? 'height' : 'width')
        const size = this.#viewport.getBoundingClientRect()[sideProp]
        if (!size) return
        const viewSize = slot.view.element.getBoundingClientRect()[sideProp]
        if (scrolled) {
            const target = edge === 1 ? Math.max(0, viewSize - size) : 0
            slot.container[scrollProp] = vertical ? -target : target
            return
        }
        const pages = Math.max(3, Math.round(viewSize / size))
        const targetPage = edge === 1 ? Math.max(1, pages - 2) : 1
        const offset = size * (rtl ? -targetPage : targetPage)
        slot.container[scrollProp] = offset
    }
    #destroySlot(slot) {
        if (!slot || slot.destroyed) return
        slot.destroyed = true
        if (this.#slots.get(slot.index) === slot) this.#slots.delete(slot.index)
        if (this.#peekSlot === slot) {
            this.#peekSlot = null
            this.#peekDir = 0
        }
        slot.view.destroy()
        slot.container.remove()
        this.sections?.[slot.index]?.unload?.()
    }
    #pruneSlots() {
        const keep = new Set()
        if (this.#index >= 0) keep.add(this.#index)
        const nextIdx = this.#adjacentIndex(1)
        const prevIdx = this.#adjacentIndex(-1)
        if (nextIdx != null) keep.add(nextIdx)
        if (prevIdx != null) keep.add(prevIdx)
        for (const [idx, slot] of Array.from(this.#slots.entries())) {
            if (!keep.has(idx) && slot !== this.#activeSlot && slot !== this.#peekSlot) {
                this.#destroySlot(slot)
            }
        }
    }
    #schedulePreload() {
        if (this.#preloadTimer) {
            clearTimeout(this.#preloadTimer)
            this.#preloadTimer = null
        }
        const baseIndex = this.#index
        if (baseIndex < 0 || !this.sections?.length) return
        this.#preloadTimer = setTimeout(async () => {
            this.#preloadTimer = null
            if (this.#index !== baseIndex) return
            this.#pruneSlots()
            const nextIdx = this.#adjacentIndex(1)
            if (nextIdx != null && this.#index === baseIndex) {
                await this.#ensureSlot(nextIdx, 0)
            }
            const prevIdx = this.#adjacentIndex(-1)
            if (prevIdx != null && this.#index === baseIndex) {
                await this.#ensureSlot(prevIdx, 1)
            }
        }, 40)
    }
    #ensureSlot(index, edgeAnchor = 0) {
        if (!this.#canGoToIndex(index)) return Promise.resolve(null)
        const existing = this.#slots.get(index)
        if (existing && !existing.destroyed) {
            if (existing !== this.#activeSlot) {
                existing.edgeAnchor = edgeAnchor
                if (existing.ready) {
                    if (existing.stylesVersion !== this.#stylesVersion) {
                        this.#applyStylesToDoc(existing.view.document, this.#styles)
                        existing.stylesVersion = this.#stylesVersion
                        const layout = this.#computeLayout({
                            vertical: existing.vertical,
                            rtl: existing.rtl,
                        })
                        existing.layout = layout
                        existing.view.render(layout)
                    } else {
                        this.#positionSlotAtEdge(existing, edgeAnchor)
                    }
                }
            }
            return existing.loadPromise
        }

        const container = document.createElement('div')
        container.className = 'slot'

        const slot = {
            index,
            container,
            view: null,
            vertical: false,
            rtl: false,
            background: '',
            layout: null,
            ready: false,
            loadPromise: null,
            overlayerCreated: false,
            edgeAnchor,
            stylesVersion: this.#stylesVersion,
            destroyed: false,
        }

        const view = new View({
            container: this,
            onExpand: () => {
                if (slot.destroyed) return
                if (slot === this.#activeSlot) {
                    this.#scrollToAnchor(this.#anchor)
                } else if (slot.edgeAnchor !== null) {
                    this.#positionSlotAtEdge(slot, slot.edgeAnchor)
                }
            },
        })
        slot.view = view
        container.append(view.element)
        this.#viewport.append(container)

        container.addEventListener('scroll', () => {
            if (slot === this.#activeSlot) this.dispatchEvent(new Event('scroll'))
        })
        container.addEventListener('scroll', debounce(() => {
            if (slot === this.#activeSlot && this.scrolled) {
                if (this.#justAnchored) this.#justAnchored = false
                else this.#afterScroll('scroll')
            }
        }, 250))

        this.#slots.set(index, slot)

        const section = this.sections[index]
        const chapterMarkup = section.loadMarkup?.()
        slot.loadPromise = Promise.resolve(chapterMarkup == null ? section.load() : null)
            .then(async src => {
                if (slot.destroyed || (!src && chapterMarkup == null)) return null
                const afterLoad = doc => {
                    if (doc.head) {
                        const $styleBefore = doc.createElement('style')
                        doc.head.prepend($styleBefore)
                        const $style = doc.createElement('style')
                        doc.head.append($style)
                        this.#styleMap.set(doc, [$styleBefore, $style])
                    }
                    this.#applyStylesToDoc(doc, this.#styles)
                    this.dispatchEvent(new CustomEvent('load', { detail: { doc, index } }))
                }
                const beforeRender = ({ vertical, rtl, background }) => {
                    slot.vertical = vertical
                    slot.rtl = rtl
                    slot.background = background
                    const layout = this.#computeLayout({ vertical, rtl })
                    slot.layout = layout
                    if (slot === this.#activeSlot) this.#applyChromeLayout(slot)
                    return layout
                }
                await view.load(src, afterLoad, beforeRender, chapterMarkup)
                if (slot.destroyed) return null
                slot.stylesVersion = this.#stylesVersion
                slot.ready = true
                if (slot !== this.#activeSlot && slot.edgeAnchor !== null) {
                    this.#positionSlotAtEdge(slot, slot.edgeAnchor)
                }
                return slot
            })
            .catch(e => {
                console.warn(e)
                console.warn(new Error(`Failed to load section ${index}`))
                this.#destroySlot(slot)
                return null
            })

        return slot.loadPromise
    }
    #attachOverlayerIfNeeded(slot) {
        if (!slot || slot.destroyed || slot.overlayerCreated) return
        slot.overlayerCreated = true
        this.dispatchEvent(new CustomEvent('create-overlayer', {
            detail: {
                doc: slot.view.document,
                index: slot.index,
                attach: overlayer => slot.view.overlayer = overlayer,
            },
        }))
    }
    #clearPeek() {
        if (this.#peekSlot) {
            this.#peekSlot.container.removeAttribute('data-peeking')
            this.#peekSlot.container.style.transform = ''
            this.#peekSlot = null
            this.#peekDir = 0
        }
    }
    #syncPeekDuringDrag() {
        if (this.scrolled || this.#vertical || this.#rtl || !this.#activeSlot) {
            this.#clearPeek()
            return
        }
        const size = this.size
        const pages = this.pages
        if (!size || pages < 3) {
            this.#clearPeek()
            return
        }
        const pos = this.#activeSlot.container.scrollLeft
        const firstPageOffset = size
        const lastPageOffset = (pages - 2) * size

        if (pos > lastPageOffset + 0.5) {
            const overscroll = Math.min(size, pos - lastPageOffset)
            const nextIdx = this.#adjacentIndex(1)
            const nextSlot = nextIdx != null ? this.#slots.get(nextIdx) : null
            if (nextSlot && nextSlot.ready && !nextSlot.destroyed) {
                if (this.#peekSlot && this.#peekSlot !== nextSlot) this.#clearPeek()
                if (this.#peekSlot !== nextSlot) {
                    this.#positionSlotAtEdge(nextSlot, 0)
                    nextSlot.container.setAttribute('data-peeking', 'true')
                    this.#peekSlot = nextSlot
                    this.#peekDir = 1
                }
                nextSlot.container.style.transform = `translate3d(${size - overscroll}px, 0, 0)`
            } else {
                this.#clearPeek()
                if (nextIdx != null) void this.#ensureSlot(nextIdx, 0)
            }
        } else if (pos < firstPageOffset - 0.5) {
            const overscroll = Math.min(size, firstPageOffset - pos)
            const prevIdx = this.#adjacentIndex(-1)
            const prevSlot = prevIdx != null ? this.#slots.get(prevIdx) : null
            if (prevSlot && prevSlot.ready && !prevSlot.destroyed) {
                if (this.#peekSlot && this.#peekSlot !== prevSlot) this.#clearPeek()
                if (this.#peekSlot !== prevSlot) {
                    this.#positionSlotAtEdge(prevSlot, 1)
                    prevSlot.container.setAttribute('data-peeking', 'true')
                    this.#peekSlot = prevSlot
                    this.#peekDir = -1
                }
                prevSlot.container.style.transform = `translate3d(${-(size - overscroll)}px, 0, 0)`
            } else {
                this.#clearPeek()
                if (prevIdx != null) void this.#ensureSlot(prevIdx, 1)
            }
        } else {
            this.#clearPeek()
        }
    }
    render() {
        this.cancelAutoSweep()
        this.#clearPeek()
        if (!this.#activeSlot || !this.#view) return
        const activeLayout = this.#computeLayout({
            vertical: this.#activeSlot.vertical,
            rtl: this.#activeSlot.rtl,
        })
        this.#activeSlot.layout = activeLayout
        this.#applyChromeLayout(this.#activeSlot)
        this.#activeSlot.view.render(activeLayout)
        this.#scrollToAnchor(this.#anchor)

        requestAnimationFrame(() => {
            for (const slot of this.#slots.values()) {
                if (slot === this.#activeSlot || !slot.ready || slot.destroyed) continue
                const slotLayout = this.#computeLayout({
                    vertical: slot.vertical,
                    rtl: slot.rtl,
                })
                slot.layout = slotLayout
                slot.view.render(slotLayout)
            }
        })
    }
    get scrolled() {
        return this.getAttribute('flow') === 'scrolled'
    }
    get #pageTurnMode() {
        if (prefersReducedMotion()) return 'none'
        const attr = this.getAttribute('page-turn')
        if (attr === 'slide' || attr === 'cover' || attr === 'curl' || attr === 'none') return attr
        return this.hasAttribute('animated') ? 'slide' : 'none'
    }
    #clearTurnFx() {
        this.cancelAutoSweep()
        this.#animFinish?.()
        this.#animFinish = null
        if (this.#dragSession) {
            try { this.#dragSession.abort() } catch { /* ignore */ }
            this.#dragSession = null
        }
        for (const el of this.#turnFxEls) {
            try { el.remove() } catch { /* ignore */ }
        }
        this.#turnFxEls.clear()
        if (this.#viewport) {
            this.#viewport.style.perspective = ''
            this.#viewport.style.perspectiveOrigin = ''
        }
    }
    #runAnim(a, b, duration, ease, render) {
        if (duration <= 0 || document.hidden) {
            render(b)
            return Promise.resolve()
        }
        return new Promise(resolve => {
            let start
            let rafId = 0
            let done = false
            const complete = () => {
                if (done) return
                done = true
                if (rafId) cancelAnimationFrame(rafId)
                if (this.#animFinish === complete) this.#animFinish = null
                render(b)
                resolve()
            }
            this.#animFinish = complete
            const step = now => {
                if (done) return
                if (document.hidden) return complete()
                start ??= now
                const fraction = Math.min(1, (now - start) / duration)
                render(lerp(a, b, ease(fraction)))
                if (fraction < 1) rafId = requestAnimationFrame(step)
                else complete()
            }
            rafId = requestAnimationFrame(step)
        })
    }
    #getPaperBg(doc) {
        const computedBodyBg = doc?.defaultView?.getComputedStyle?.(doc.body)?.backgroundColor
        const computedRootBg = doc?.defaultView?.getComputedStyle?.(doc.documentElement)?.backgroundColor
        const attrBg = this.getAttribute('page-bg')
        const isTransparent = c => !c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)'
        return !isTransparent(computedBodyBg)
            ? computedBodyBg
            : !isTransparent(computedRootBg)
                ? computedRootBg
                : attrBg || '#F4EDE0'
    }
    #attachPageChromeOverlay(container) {
        const headText = this.getAttribute('page-head') || ''
        const headRight = this.getAttribute('page-head-right') || ''
        const headBm = this.getAttribute('page-head-bm') === '1'
        const footLeft = this.getAttribute('page-foot-left') || ''
        const footRight = this.getAttribute('page-foot-right') || ''
        if (!headText && !headRight && !footLeft && !footRight) return []
        const ink = this.getAttribute('page-chrome-ink') || 'rgba(46, 38, 30, 0.48)'
        const created = []
        if (headText || headRight) {
            const head = document.createElement('div')
            head.setAttribute('aria-hidden', 'true')
            head.style.cssText = [
                'position:absolute;top:0;left:0;right:0;height:32px;',
                'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 20px 0;',
                `font-size:12px;color:${ink};pointer-events:none;z-index:2;`,
                'font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei",-apple-system,sans-serif;',
                'box-sizing:border-box;',
            ].join('')
            const hl = document.createElement('span')
            hl.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
            hl.textContent = headText
            head.appendChild(hl)
            if (headRight) {
                const hr = document.createElement('span')
                hr.style.cssText = [
                    'flex-shrink:0;white-space:nowrap;font-variant-numeric:tabular-nums;letter-spacing:0.01em;',
                    headBm ? 'margin-right:14px;' : '',
                ].join('')
                hr.textContent = headRight
                head.appendChild(hr)
            }
            container.appendChild(head)
            created.push(head)
        }
        if (footLeft || footRight) {
            const foot = document.createElement('div')
            foot.setAttribute('aria-hidden', 'true')
            foot.style.cssText = [
                'position:absolute;bottom:0;left:0;right:0;height:32px;',
                'display:flex;align-items:center;justify-content:space-between;padding:2px 20px 8px;',
                `font-size:12px;color:${ink};pointer-events:none;z-index:2;`,
                'font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei",-apple-system,sans-serif;',
                'box-sizing:border-box;',
            ].join('')
            const l = document.createElement('span')
            l.textContent = footLeft
            const r = document.createElement('span')
            r.textContent = footRight
            foot.appendChild(l)
            foot.appendChild(r)
            container.appendChild(foot)
            created.push(foot)
        }
        return created
    }
    #capturePageGhost(slot, scrollOffset, options = {}) {
        if (this.scrolled || this.#vertical || this.#rtl) return null
        const doc = slot?.view?.document
        if (!doc?.body || !this.#viewport) return null
        const vpRect = this.#viewport.getBoundingClientRect()
        if (!vpRect.width || !vpRect.height) return null
        try {
            if (doc.body.querySelectorAll('*').length > 1800) return null
        } catch {
            return null
        }
        const bg = this.#getPaperBg(doc)

        const outer = document.createElement('div')
        outer.setAttribute('aria-hidden', 'true')
        outer.style.cssText = [
            'position:absolute',
            'inset:0',
            'overflow:hidden',
            'pointer-events:none',
            `background:${bg}`,
            'will-change:transform,clip-path',
        ].join(';')

        const contentHost = document.createElement('div')
        contentHost.style.cssText = [
            'position:absolute',
            'inset:0',
            'overflow:hidden',
            'pointer-events:none',
            `background:${bg}`,
        ].join(';')

        try {
            const shadow = contentHost.attachShadow({ mode: 'open' })
            const styleEl = document.createElement('style')
            const collected = []
            for (const s of doc.head?.querySelectorAll('style') ?? []) {
                if (s.textContent) collected.push(s.textContent)
            }
            const rewritten = collected.join('\n')
                .replace(/(^|[\s,}])(html|:root)(?=[\s,{:.#>+~[])/gi, '$1.lt-ghost-html')
            styleEl.textContent = `
                :host { display:block; width:100%; height:100%; overflow:hidden; background:${bg}; }
                .lt-ghost-html { position:relative; overflow:visible !important; }
                .lt-ghost-html > .lt-ghost-body { margin:0 !important; max-width:none !important; max-height:none !important; }
                ${rewritten}
            `
            shadow.appendChild(styleEl)

            const wrap = document.createElement('div')
            wrap.className = 'lt-ghost-html'
            wrap.style.cssText = doc.documentElement.style.cssText
            wrap.style.overflow = 'visible'
            wrap.style.height = `${vpRect.height}px`
            wrap.style.width = `${vpRect.width}px`
            const docOffset = Math.max(0, scrollOffset - vpRect.width)
            wrap.style.transform = `translate3d(${-docOffset}px, 0, 0)`

            const bodyWrap = document.createElement('div')
            bodyWrap.className = `lt-ghost-body ${doc.body.className || ''}`.trim()
            bodyWrap.style.cssText = doc.body.style.cssText
            const bodyStyle = doc.defaultView?.getComputedStyle?.(doc.body)
            if (bodyStyle) {
                bodyWrap.style.fontFamily = bodyStyle.fontFamily
                bodyWrap.style.fontSize = bodyStyle.fontSize
                bodyWrap.style.lineHeight = bodyStyle.lineHeight
                bodyWrap.style.color = bodyStyle.color
                bodyWrap.style.letterSpacing = bodyStyle.letterSpacing
                bodyWrap.style.textAlign = bodyStyle.textAlign
                bodyWrap.style.textIndent = bodyStyle.textIndent
                bodyWrap.style.padding = bodyStyle.padding
            }
            const bodyClone = document.importNode(doc.body, true)
            for (const bad of bodyClone.querySelectorAll('script, iframe, object, embed')) {
                bad.remove()
            }
            for (const el of bodyClone.querySelectorAll('*')) {
                for (const attr of Array.from(el.attributes)) {
                    if (attr.name.toLowerCase().startsWith('on')) el.removeAttribute(attr.name)
                }
            }
            while (bodyClone.firstChild) bodyWrap.appendChild(bodyClone.firstChild)
            wrap.appendChild(bodyWrap)
            shadow.appendChild(wrap)

            outer.appendChild(contentHost)
            if (options.includeChrome !== false) {
                this.#attachPageChromeOverlay(outer)
            }
            if (options.mount !== false) {
                this.#viewport.appendChild(outer)
                this.#turnFxEls.add(outer)
            }
            return {
                el: outer,
                bg,
                destroy: () => {
                    this.#turnFxEls.delete(outer)
                    try { outer.remove() } catch { /* ignore */ }
                },
            }
        } catch {
            try { outer.remove() } catch { /* ignore */ }
            return null
        }
    }
    #createCoverSession(leavingEl, enteringEl, dir) {
        const bg = this.#getPaperBg(this.#view?.document)
        const dark = isDarkColor(bg)
        const vpWidth = this.#viewport.getBoundingClientRect().width || 1
        const topEl = dir > 0 ? leavingEl : enteringEl
        const bottomEl = dir > 0 ? enteringEl : leavingEl
        const savedTop = {
            z: topEl.style.zIndex, tf: topEl.style.transform,
            bg: topEl.style.backgroundColor,
        }
        const savedBottom = { z: bottomEl.style.zIndex, tf: bottomEl.style.transform }
        const tempChrome = dir < 0 ? this.#attachPageChromeOverlay(topEl) : []
        if (dir < 0 && (!topEl.style.backgroundColor || topEl.style.backgroundColor === 'transparent')) {
            topEl.style.backgroundColor = bg
        }

        const shade = document.createElement('div')
        shade.setAttribute('aria-hidden', 'true')
        shade.style.cssText = `position:absolute;inset:0;pointer-events:none;background:${dark ? '#000' : '#241B10'};opacity:0;z-index:3;`

        const castEdge = document.createElement('div')
        castEdge.setAttribute('aria-hidden', 'true')
        castEdge.style.cssText = [
            'position:absolute;top:0;bottom:0;left:0;width:32px;pointer-events:none;z-index:5;will-change:transform,opacity;',
            dark
                ? 'background:linear-gradient(90deg, rgba(0,0,0,0.48) 0%, rgba(0,0,0,0.20) 40%, rgba(0,0,0,0.05) 75%, transparent 100%);'
                : 'background:linear-gradient(90deg, rgba(28,20,12,0.24) 0%, rgba(28,20,12,0.10) 38%, rgba(28,20,12,0.025) 75%, transparent 100%);',
        ].join('')

        const rim = document.createElement('div')
        rim.setAttribute('aria-hidden', 'true')
        rim.style.cssText = [
            'position:absolute;top:0;bottom:0;right:0;width:12px;pointer-events:none;z-index:6;',
            dark
                ? 'background:linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.08) 92%, rgba(255,255,255,0.18) 100%);'
                : 'background:linear-gradient(90deg, transparent 0%, rgba(28,20,12,0.06) 86%, rgba(255,252,246,0.72) 100%);',
        ].join('')

        this.#viewport.appendChild(shade)
        this.#viewport.appendChild(castEdge)
        topEl.appendChild(rim)
        this.#turnFxEls.add(shade)
        this.#turnFxEls.add(castEdge)
        this.#turnFxEls.add(rim)
        bottomEl.style.zIndex = '2'
        topEl.style.zIndex = '4'

        const setProgress = rawT => {
            const t = Math.max(0, Math.min(1, rawT))
            const edgeX = dir > 0 ? (1 - t) * vpWidth : t * vpWidth
            const tx = dir > 0 ? -t * vpWidth : -(1 - t) * vpWidth
            topEl.style.transform = `translate3d(${tx.toFixed(1)}px, 0, 0)`
            castEdge.style.transform = `translate3d(${edgeX.toFixed(1)}px, 0, 0)`
            const edgeFade = Math.min(1, edgeX / 24, (vpWidth - edgeX) / 14)
            castEdge.style.opacity = String(Math.max(0, edgeFade).toFixed(3))
            const dimAmt = dark ? 0.16 : 0.075
            shade.style.opacity = String(((dir > 0 ? 1 - t : t) * dimAmt).toFixed(3))
        }
        setProgress(0)

        let destroyed = false
        const destroy = () => {
            if (destroyed) return
            destroyed = true
            this.#turnFxEls.delete(shade)
            this.#turnFxEls.delete(castEdge)
            this.#turnFxEls.delete(rim)
            try { shade.remove() } catch { /* ignore */ }
            try { castEdge.remove() } catch { /* ignore */ }
            try { rim.remove() } catch { /* ignore */ }
            for (const c of tempChrome) {
                try { c.remove() } catch { /* ignore */ }
            }
            topEl.style.zIndex = savedTop.z
            topEl.style.transform = savedTop.tf
            topEl.style.backgroundColor = savedTop.bg
            bottomEl.style.zIndex = savedBottom.z
            bottomEl.style.transform = savedBottom.tf
        }
        return { setProgress, destroy }
    }
    async #runCoverTurn(leavingEl, enteringEl, dir, duration = 300) {
        const session = this.#createCoverSession(leavingEl, enteringEl, dir)
        try {
            await this.#runAnim(0, 1, duration, easeOutQuint, t => session.setProgress(t))
        } finally {
            session.destroy()
        }
    }
    #createCurlSession(frontGhost, mirrorGhost, underEl, dir) {
        const vp = this.#viewport
        const vpRect = vp.getBoundingClientRect()
        const W = vpRect.width || 1
        const bg = frontGhost.bg || this.#getPaperBg(this.#view?.document)
        const dark = isDarkColor(bg)
        const maxCurl = W >= 760
            ? Math.min(156, Math.max(112, Math.round(W * 0.155)))
            : Math.min(136, Math.max(80, Math.round(W * 0.24)))

        const savedUnder = { z: underEl.style.zIndex }
        underEl.style.zIndex = '2'

        frontGhost.el.style.zIndex = '4'
        frontGhost.el.style.clipPath = 'inset(0 0 0 0)'

        const rightShadow = document.createElement('div')
        rightShadow.setAttribute('aria-hidden', 'true')
        rightShadow.style.cssText = [
            'position:absolute;top:0;bottom:0;left:0;width:52px;pointer-events:none;z-index:3;will-change:transform,opacity;',
            dark
                ? 'background:linear-gradient(90deg, rgba(0,0,0,0.54) 0%, rgba(0,0,0,0.22) 34%, rgba(0,0,0,0.06) 68%, transparent 100%);'
                : 'background:linear-gradient(90deg, rgba(24,18,10,0.26) 0%, rgba(24,18,10,0.11) 36%, rgba(24,18,10,0.025) 70%, transparent 100%);',
        ].join('')

        const leftShadow = document.createElement('div')
        leftShadow.setAttribute('aria-hidden', 'true')
        leftShadow.style.cssText = [
            'position:absolute;top:0;bottom:0;left:0;width:30px;pointer-events:none;z-index:5;will-change:transform,opacity;',
            dark
                ? 'background:linear-gradient(270deg, rgba(0,0,0,0.40) 0%, rgba(0,0,0,0.13) 48%, transparent 100%);'
                : 'background:linear-gradient(270deg, rgba(24,18,10,0.18) 0%, rgba(24,18,10,0.055) 50%, transparent 100%);',
        ].join('')

        const curlStrip = document.createElement('div')
        curlStrip.setAttribute('aria-hidden', 'true')
        curlStrip.style.cssText = [
            'position:absolute;top:0;bottom:0;left:0;width:0px;overflow:hidden;pointer-events:none;z-index:6;',
            `background:${bg};`,
            'will-change:transform,width;',
        ].join('')

        const mirrorWrap = document.createElement('div')
        mirrorWrap.style.cssText = [
            `position:absolute;top:0;bottom:0;left:0;width:${W}px;pointer-events:none;`,
            'transform-origin:left top;',
            `opacity:${dark ? '0.15' : '0.13'};`,
            'will-change:transform;',
        ].join('')
        mirrorGhost.el.style.position = 'absolute'
        mirrorGhost.el.style.inset = '0'
        mirrorGhost.el.style.background = 'transparent'
        mirrorWrap.appendChild(mirrorGhost.el)
        curlStrip.appendChild(mirrorWrap)

        // Smooth plush cylindrical paper lighting with parabolic specular crest
        const cylinderShade = document.createElement('div')
        cylinderShade.style.cssText = [
            'position:absolute;inset:0;pointer-events:none;z-index:4;',
            dark
                ? 'background:linear-gradient(90deg, rgba(255,255,255,0.12) 0%, rgba(0,0,0,0.22) 8%, rgba(255,255,255,0.03) 34%, rgba(255,255,255,0.14) 58%, rgba(0,0,0,0.16) 86%, rgba(0,0,0,0.42) 100%);'
                : 'background:linear-gradient(90deg, rgba(255,253,248,0.68) 0%, rgba(36,26,16,0.13) 6%, rgba(36,26,16,0.04) 24%, rgba(255,254,250,0.50) 58%, rgba(36,26,16,0.09) 86%, rgba(26,18,10,0.24) 100%);',
        ].join('')
        curlStrip.appendChild(cylinderShade)

        vp.appendChild(rightShadow)
        vp.appendChild(leftShadow)
        vp.appendChild(curlStrip)
        this.#turnFxEls.add(rightShadow)
        this.#turnFxEls.add(leftShadow)
        this.#turnFxEls.add(curlStrip)

        const setProgress = rawT => {
            const t = Math.max(0, Math.min(1, rawT))
            const u = dir > 0 ? t : 1 - t
            const foldX = (1 - u) * W
            const peeled = W - foldX
            const curlW = Math.min(maxCurl, peeled * 0.62)
            const curlLeft = foldX - curlW

            frontGhost.el.style.clipPath = `inset(0 ${Math.max(0, W - foldX).toFixed(1)}px 0 0)`
            curlStrip.style.width = `${Math.max(0, curlW).toFixed(1)}px`
            curlStrip.style.transform = `translate3d(${curlLeft.toFixed(1)}px, 0, 0)`
            mirrorWrap.style.transform = `translate3d(${(foldX + curlW).toFixed(1)}px, 0, 0) scaleX(-1)`

            const rAlpha = Math.min(1, foldX / 36, peeled / 18)
            rightShadow.style.transform = `translate3d(${foldX.toFixed(1)}px, 0, 0)`
            rightShadow.style.opacity = String(Math.max(0, rAlpha).toFixed(3))

            const lAlpha = Math.min(1, curlW / 24, Math.max(0, (curlLeft + 30) / 30))
            leftShadow.style.transform = `translate3d(${(curlLeft - 30).toFixed(1)}px, 0, 0)`
            leftShadow.style.opacity = String(Math.max(0, lAlpha).toFixed(3))
        }
        setProgress(0)

        let destroyed = false
        const destroy = () => {
            if (destroyed) return
            destroyed = true
            this.#turnFxEls.delete(rightShadow)
            this.#turnFxEls.delete(leftShadow)
            this.#turnFxEls.delete(curlStrip)
            try { rightShadow.remove() } catch { /* ignore */ }
            try { leftShadow.remove() } catch { /* ignore */ }
            try { curlStrip.remove() } catch { /* ignore */ }
            underEl.style.zIndex = savedUnder.z
        }
        return { setProgress, destroy }
    }
    async #runCylindricalCurlTurn(frontGhost, mirrorGhost, underEl, dir, duration = 420) {
        const session = this.#createCurlSession(frontGhost, mirrorGhost, underEl, dir)
        try {
            await this.#runAnim(0, 1, duration, easeCurl, t => session.setProgress(t))
        } finally {
            session.destroy()
        }
    }
    isAutoSweepActive() {
        return Boolean(this.#autoSweep)
    }
    cancelAutoSweep() {
        const s = this.#autoSweep
        if (!s) return
        this.#autoSweep = null
        this.#turnFxEls.delete(s.sweepLine)
        try { s.sweepLine.remove() } catch { /* ignore */ }
        try { s.nextGhost.destroy() } catch { /* ignore */ }
    }
    async startAutoSweep() {
        this.cancelAutoSweep()
        if (this.scrolled || this.#vertical || this.#rtl || !this.#activeSlot || !this.#viewport) {
            return { ready: false, atBookEnd: false, totalSpan: 0, isSpread: false }
        }
        const vpRect = this.#viewport.getBoundingClientRect()
        const W = vpRect.width
        const H = vpRect.height
        if (!W || !H) {
            return { ready: false, atBookEnd: false, totalSpan: 0, isSpread: false }
        }
        const maxCols = Number(this.getAttribute('max-column-count') || '1')
        const isSpread = maxCols >= 2 && W >= 760
        const margin = parseFloat(getComputedStyle(this.#top).getPropertyValue('--_margin')) || 36
        const startY = Math.max(6, Math.round(margin - 12))
        const endY = Math.min(H - 6, Math.round(H - margin + 12))
        const spanY = Math.max(80, endY - startY)

        let kind = 'intra'
        let targetOffset = 0
        let targetIdx = -1
        let nextSlot = null
        let nextGhost = null

        if (this.pages >= 3 && this.page < this.pages - 2) {
            kind = 'intra'
            targetOffset = (this.page + 1) * this.size
            nextGhost = this.#capturePageGhost(this.#activeSlot, targetOffset)
        } else {
            targetIdx = this.#adjacentIndex(1)
            if (targetIdx == null) {
                return { ready: false, atBookEnd: true, totalSpan: 0, isSpread }
            }
            kind = 'section'
            nextSlot = await this.#ensureSlot(targetIdx, 0)
            if (!nextSlot || nextSlot.destroyed || !nextSlot.ready) {
                return { ready: false, atBookEnd: false, totalSpan: 0, isSpread }
            }
            this.#positionSlotAtEdge(nextSlot, 0)
            nextGhost = this.#capturePageGhost(nextSlot, nextSlot.container[this.scrollProp])
        }

        if (!nextGhost) {
            return { ready: false, atBookEnd: false, totalSpan: 0, isSpread }
        }

        const bg = nextGhost.bg || this.#getPaperBg(this.#view?.document)
        const dark = isDarkColor(bg)
        const accent = this.getAttribute('page-accent') || (dark ? '#5CE0AE' : '#1B7655')

        nextGhost.el.style.zIndex = '4'
        nextGhost.el.style.clipPath = isSpread
            ? `polygon(0 0, 50% 0, 50% ${startY}px, 0 ${startY}px)`
            : `inset(0 0 ${Math.max(0, H - startY)}px 0)`

        const sweepLine = document.createElement('div')
        sweepLine.className = 'lt-sweep-line'
        sweepLine.setAttribute('aria-hidden', 'true')
        sweepLine.style.cssText = [
            'position:absolute;top:0;left:0;height:2px;pointer-events:none;z-index:7;will-change:transform,opacity;',
            `width:${isSpread ? '50%' : '100%'};`,
            `transform:translate3d(0, ${startY}px, 0);`,
            `background:linear-gradient(90deg, transparent 0%, ${accent} 5%, ${accent} 95%, transparent 100%);`,
            `box-shadow:0 0 ${dark ? '10px' : '7px'} ${dark ? 'rgba(92,224,174,0.42)' : 'rgba(25,94,71,0.28)'};`,
            `opacity:${dark ? '0.92' : '0.86'};`,
        ].join('')

        const feather = document.createElement('div')
        feather.style.cssText = [
            'position:absolute;top:2px;left:0;right:0;height:12px;pointer-events:none;',
            dark
                ? 'background:linear-gradient(180deg, rgba(0,0,0,0.44) 0%, rgba(0,0,0,0.12) 48%, transparent 100%);'
                : 'background:linear-gradient(180deg, rgba(28,22,14,0.13) 0%, rgba(28,22,14,0.04) 50%, transparent 100%);',
        ].join('')
        sweepLine.appendChild(feather)

        this.#viewport.appendChild(sweepLine)
        this.#turnFxEls.add(sweepLine)

        const totalSpan = isSpread ? spanY * 2 : spanY
        this.#autoSweep = {
            kind,
            targetOffset,
            targetIdx,
            nextSlot,
            nextGhost,
            sweepLine,
            W,
            H,
            isSpread,
            startY,
            endY,
            spanY,
            totalSpan,
            progressPx: 0,
        }
        return { ready: true, atBookEnd: false, totalSpan, isSpread }
    }
    setAutoSweepPaused(paused) {
        const s = this.#autoSweep
        if (!s?.sweepLine) return
        s.sweepLine.classList.toggle('paused', Boolean(paused))
    }
    isAutoSweepPaused() {
        return Boolean(this.#autoSweep?.sweepLine?.classList?.contains('paused'))
    }
    setAutoSweepProgress(px) {
        const s = this.#autoSweep
        if (!s) return { done: false, progressPx: 0, totalSpan: 0 }
        const p = Math.max(0, Math.min(s.totalSpan, px))
        s.progressPx = p
        if (!s.isSpread) {
            const y = s.startY + p
            s.nextGhost.el.style.clipPath = `inset(0 0 ${Math.max(0, s.H - y).toFixed(1)}px 0)`
            s.sweepLine.style.width = '100%'
            s.sweepLine.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)`
        } else if (p <= s.spanY) {
            const yL = s.startY + p
            s.nextGhost.el.style.clipPath =
                `polygon(0 0, 50% 0, 50% ${yL.toFixed(1)}px, 0 ${yL.toFixed(1)}px)`
            s.sweepLine.style.width = '50%'
            s.sweepLine.style.transform = `translate3d(0, ${yL.toFixed(1)}px, 0)`
        } else {
            const yR = s.startY + (p - s.spanY)
            s.nextGhost.el.style.clipPath =
                `polygon(0 0, 100% 0, 100% ${yR.toFixed(1)}px, 50% ${yR.toFixed(1)}px, 50% 100%, 0 100%)`
            s.sweepLine.style.width = '50%'
            s.sweepLine.style.transform = `translate3d(100%, ${yR.toFixed(1)}px, 0)`
        }
        return { done: p >= s.totalSpan - 0.5, progressPx: p, totalSpan: s.totalSpan }
    }
    async commitAutoSweep() {
        const s = this.#autoSweep
        if (!s) return false
        this.#autoSweep = null
        // Hold full-opacity nextGhost on top until underlying scroll/slot paints, ensuring zero 1-frame flash
        s.nextGhost.el.style.clipPath = 'none'
        s.sweepLine.style.opacity = '0'
        try {
            if (s.kind === 'intra') {
                const el = this.#activeContainer
                const sp = this.scrollProp
                el[sp] = s.targetOffset
                this.#scrollBounds = [s.targetOffset, this.atStart ? 0 : this.size, this.atEnd ? 0 : this.size]
                this.#afterScroll('page')
            } else if (s.nextSlot && !s.nextSlot.destroyed) {
                await this.#activateSlot(s.nextSlot, {
                    anchor: () => 0,
                    transitionDir: 0,
                    fromPeek: true,
                })
            }
            await new Promise(r => requestAnimationFrame(() => r()))
            return true
        } finally {
            this.#turnFxEls.delete(s.sweepLine)
            try { s.sweepLine.remove() } catch { /* ignore */ }
            try { s.nextGhost.destroy() } catch { /* ignore */ }
        }
    }
    autoScrollBy(dy) {
        if (!this.scrolled || !this.#activeSlot) {
            return { atEnd: false, atStart: true, scrollPos: 0, maxScroll: 0 }
        }
        const el = this.#activeContainer
        const sp = this.scrollProp
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
        const next = Math.max(0, Math.min(maxScroll, el[sp] + dy))
        el[sp] = next
        return {
            atEnd: maxScroll <= 2 ? true : next >= maxScroll - 2,
            atStart: next <= 1,
            scrollPos: next,
            maxScroll,
        }
    }
    getScrollState() {
        if (!this.#activeSlot) {
            return { scrolled: this.scrolled, scrollPos: 0, viewSize: 0, viewportSize: 0, atEnd: true, atStart: true }
        }
        if (this.scrolled) {
            const el = this.#activeContainer
            const sp = this.scrollProp
            const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
            const scrollPos = el[sp]
            return {
                scrolled: true,
                scrollPos,
                viewSize: el.scrollHeight,
                viewportSize: el.clientHeight,
                atEnd: maxScroll <= 2 || scrollPos >= maxScroll - 2,
                atStart: scrollPos <= 1,
            }
        }
        return {
            scrolled: false,
            scrollPos: this.start,
            viewSize: this.viewSize,
            viewportSize: this.size,
            atEnd: this.atEnd,
            atStart: this.atStart,
        }
    }
    hasAdjacentSection(dir) {
        return this.#adjacentIndex(dir) != null
    }
    get scrollProp() {
        const { scrolled } = this
        return this.#vertical ? (scrolled ? 'scrollLeft' : 'scrollTop')
            : scrolled ? 'scrollTop' : 'scrollLeft'
    }
    get sideProp() {
        const { scrolled } = this
        return this.#vertical ? (scrolled ? 'width' : 'height')
            : scrolled ? 'height' : 'width'
    }
    get size() {
        return this.#viewport.getBoundingClientRect()[this.sideProp]
    }
    get viewSize() {
        return this.#view ? this.#view.element.getBoundingClientRect()[this.sideProp] : 0
    }
    get start() {
        return Math.abs(this.#activeContainer[this.scrollProp])
    }
    get end() {
        return this.start + this.size
    }
    get page() {
        return Math.floor(((this.start + this.end) / 2) / this.size)
    }
    get pages() {
        return Math.round(this.viewSize / this.size)
    }
    scrollBy(dx, dy) {
        const delta = this.#vertical ? dy : dx
        const element = this.#activeContainer
        const { scrollProp } = this
        const [offset, a, b] = this.#scrollBounds
        const rtl = this.#rtl
        const min = rtl ? offset - b : offset - a
        const max = rtl ? offset + a : offset + b
        element[scrollProp] = Math.max(min, Math.min(max,
            element[scrollProp] + delta))
        this.#syncPeekDuringDrag()
    }
    snap(vx, vy) {
        if (this.#locked || !this.#activeSlot) return
        const velocity = this.#vertical ? vy : vx
        const [offset, a, b] = this.#scrollBounds
        const { start, end, pages, size } = this
        const min = Math.abs(offset) - a
        const max = Math.abs(offset) + b
        const d = velocity * (this.#rtl ? -size : size)
        const clamped = Math.max(min, Math.min(max, (start + end) / 2
            + (isNaN(d) ? 0 : d)))
        const page = Math.floor(clamped / size)

        let dir = page <= 0 ? -1 : page >= pages - 1 ? 1 : null
        // 当已处于当前载入书目首尾时 scrollBounds 会把偏移夹紧，这里通过滑动力度识别“翻越边界加载上/下一章”
        if (!dir && !this.scrolled) {
            const rawDir = this.#rtl ? -velocity : velocity
            if (this.atEnd && rawDir > 0.14) dir = 1
            else if (this.atStart && rawDir < -0.14) dir = -1
        }
        if (dir) {
            const targetIdx = this.#adjacentIndex(dir)
            if (targetIdx == null) {
                const clampPage = dir > 0 ? Math.max(1, pages - 2) : 1
                void this.#scrollToPage(clampPage, 'snap').then(() => this.#clearPeek())
                this.dispatchEvent(new CustomEvent('boundary-turn', { detail: { dir } }))
                return
            }
            this.#locked = true
            const finishBoundarySnap = async () => {
                try {
                    const edge = dir > 0 ? 0 : 1
                    const canLivePeek = !this.scrolled && !this.#vertical && !this.#rtl
                    if (canLivePeek) {
                        let targetSlot = this.#slots.get(targetIdx)
                        if (!targetSlot?.ready) {
                            targetSlot = await this.#ensureSlot(targetIdx, edge)
                        }
                        if (targetSlot && !targetSlot.destroyed && targetSlot.ready) {
                            this.#syncPeekDuringDrag()
                            if (this.#peekSlot !== targetSlot) {
                                this.#clearPeek()
                                this.#positionSlotAtEdge(targetSlot, edge)
                                targetSlot.container.setAttribute('data-peeking', 'true')
                                this.#peekSlot = targetSlot
                                this.#peekDir = dir
                                this.#syncPeekDuringDrag()
                            }
                            const targetOffset = size * (this.#rtl ? -page : page)
                            const el = this.#activeContainer
                            const sp = this.scrollProp
                            if (this.hasAttribute('animated') && el[sp] !== targetOffset) {
                                await animate(el[sp], targetOffset, 220, easeOutQuad, x => {
                                    el[sp] = x
                                    this.#syncPeekDuringDrag()
                                })
                            } else {
                                el[sp] = targetOffset
                                this.#syncPeekDuringDrag()
                            }
                            await this.#activateSlot(targetSlot, {
                                anchor: dir < 0 ? () => 1 : () => 0,
                                transitionDir: 0,
                                fromPeek: true,
                            })
                            return
                        }
                    }
                    await this.#goTo({
                        index: targetIdx,
                        anchor: dir < 0 ? () => 1 : () => 0,
                        transitionDir: dir,
                    })
                } finally {
                    this.#clearPeek()
                    this.#locked = false
                }
            }
            void finishBoundarySnap()
            return
        }

        void this.#scrollToPage(page, 'snap').then(() => this.#clearPeek())
    }
    #startInteractiveDrag(dir) {
        const mode = this.#pageTurnMode
        if (this.scrolled || this.#vertical || this.#rtl || !this.#activeSlot) return null
        if (mode !== 'cover' && mode !== 'curl') return null
        const element = this.#activeContainer
        const { scrollProp, size, page, pages } = this
        if (!size) return null

        const targetPage = page + dir
        const isIntra = pages >= 3 && targetPage >= 1 && targetPage <= pages - 2

        if (isIntra) {
            const origOffset = element[scrollProp]
            const targetOffset = size * targetPage
            const ghosts = []
            let session = null

            if (mode === 'curl') {
                if (dir > 0) {
                    const frontGhost = this.#capturePageGhost(this.#activeSlot, origOffset)
                    const mirrorGhost = frontGhost
                        ? this.#capturePageGhost(this.#activeSlot, origOffset, { mount: false, includeChrome: false })
                        : null
                    if (frontGhost && mirrorGhost) {
                        ghosts.push(frontGhost, mirrorGhost)
                        element[scrollProp] = targetOffset
                        session = this.#createCurlSession(frontGhost, mirrorGhost, element, 1)
                    } else {
                        frontGhost?.destroy()
                        mirrorGhost?.destroy()
                    }
                } else {
                    const oldGhost = this.#capturePageGhost(this.#activeSlot, origOffset)
                    const newFront = oldGhost
                        ? this.#capturePageGhost(this.#activeSlot, targetOffset)
                        : null
                    const newMirror = newFront
                        ? this.#capturePageGhost(this.#activeSlot, targetOffset, { mount: false, includeChrome: false })
                        : null
                    if (oldGhost && newFront && newMirror) {
                        ghosts.push(oldGhost, newFront, newMirror)
                        element[scrollProp] = targetOffset
                        session = this.#createCurlSession(newFront, newMirror, oldGhost.el, -1)
                    } else {
                        oldGhost?.destroy()
                        newFront?.destroy()
                        newMirror?.destroy()
                    }
                }
            }
            if (!session) {
                const ghost = this.#capturePageGhost(this.#activeSlot, origOffset)
                if (!ghost) return null
                ghosts.push(ghost)
                element[scrollProp] = targetOffset
                session = this.#createCoverSession(ghost.el, element, dir)
            }

            let cleaned = false
            const cleanup = () => {
                if (cleaned) return
                cleaned = true
                try { session.destroy() } catch { /* ignore */ }
                for (const g of ghosts) {
                    try { g.destroy() } catch { /* ignore */ }
                }
            }
            return {
                dir,
                mode,
                currentT: 0,
                atBoundary: false,
                setProgress: t => session.setProgress(t),
                commit: () => {
                    element[scrollProp] = targetOffset
                    this.#scrollBounds = [targetOffset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
                    cleanup()
                    this.#afterScroll('snap')
                },
                rollback: () => {
                    element[scrollProp] = origOffset
                    this.#scrollBounds = [origOffset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
                    cleanup()
                },
                abort: () => {
                    element[scrollProp] = origOffset
                    cleanup()
                },
            }
        }

        // Cross-section live drag when adjacent section is already preloaded
        const targetIdx = this.#adjacentIndex(dir)
        if (targetIdx == null) {
            return {
                dir,
                mode,
                currentT: 0,
                atBoundary: true,
                setProgress: () => {},
                commit: () => {
                    this.dispatchEvent(new CustomEvent('boundary-turn', { detail: { dir } }))
                },
                rollback: () => {},
                abort: () => {},
            }
        }

        const targetSlot = this.#slots.get(targetIdx)
        if (!targetSlot || !targetSlot.ready || targetSlot.destroyed) {
            void this.#ensureSlot(targetIdx, dir > 0 ? 0 : 1)
            return {
                dir,
                mode,
                currentT: 0,
                atBoundary: false,
                deferredSection: targetIdx,
                setProgress: () => {},
                commit: async () => {
                    await this.#goTo({
                        index: targetIdx,
                        anchor: dir < 0 ? () => 1 : () => 0,
                        transitionDir: dir,
                    })
                },
                rollback: () => {},
                abort: () => {},
            }
        }

        const oldSlot = this.#activeSlot
        const edge = dir > 0 ? 0 : 1
        this.#positionSlotAtEdge(targetSlot, edge)
        targetSlot.container.setAttribute('data-peeking', 'true')
        targetSlot.container.style.transform = 'translate3d(0%, 0, 0)'

        const ghosts = []
        let session = null
        if (mode === 'curl') {
            const srcSlot = dir > 0 ? oldSlot : targetSlot
            const underContainer = dir > 0 ? targetSlot.container : oldSlot.container
            const srcOff = srcSlot.container[scrollProp]
            const frontGhost = this.#capturePageGhost(srcSlot, srcOff)
            const mirrorGhost = frontGhost
                ? this.#capturePageGhost(srcSlot, srcOff, { mount: false, includeChrome: false })
                : null
            if (frontGhost && mirrorGhost) {
                ghosts.push(frontGhost, mirrorGhost)
                session = this.#createCurlSession(frontGhost, mirrorGhost, underContainer, dir)
            } else {
                frontGhost?.destroy()
                mirrorGhost?.destroy()
            }
        }
        if (!session) {
            session = this.#createCoverSession(oldSlot.container, targetSlot.container, dir)
        }

        let cleaned = false
        const cleanup = () => {
            if (cleaned) return
            cleaned = true
            try { session.destroy() } catch { /* ignore */ }
            for (const g of ghosts) {
                try { g.destroy() } catch { /* ignore */ }
            }
        }
        return {
            dir,
            mode,
            currentT: 0,
            atBoundary: false,
            setProgress: t => session.setProgress(t),
            commit: async () => {
                cleanup()
                await this.#activateSlot(targetSlot, {
                    anchor: dir < 0 ? () => 1 : () => 0,
                    transitionDir: 0,
                    fromPeek: true,
                })
            },
            rollback: () => {
                cleanup()
                targetSlot.container.removeAttribute('data-peeking')
                targetSlot.container.style.transform = ''
            },
            abort: () => {
                cleanup()
                targetSlot.container.removeAttribute('data-peeking')
                targetSlot.container.style.transform = ''
            },
        }
    }
    #onTouchStart(e) {
        if (e.touches.length !== 1 || this.#locked || this.#dragSession) {
            this.#onTouchCancel()
            return
        }
        const touch = e.changedTouches[0]
        this.#touchState = {
            startX: touch?.screenX ?? 0,
            startY: touch?.screenY ?? 0,
            x: touch?.screenX ?? 0,
            y: touch?.screenY ?? 0,
            t: e.timeStamp,
            vx: 0,
            vy: 0,
            intent: null,
        }
    }
    #onTouchMove(e) {
        const state = this.#touchState
        if (!state || this.#locked || this.scrolled) return
        if (e.touches.length !== 1 || globalThis.visualViewport?.scale > 1) {
            this.#onTouchCancel()
            return
        }
        const touch = e.changedTouches[0]
        const x = touch.screenX, y = touch.screenY
        const totalDx = state.startX - x
        const totalDy = state.startY - y
        if (!state.intent) {
            if (Math.hypot(totalDx, totalDy) < 8) return
            state.intent = Math.abs(totalDx) > Math.abs(totalDy) * 1.15 ? 'h' : 'v'
        }
        if (state.intent !== 'h') return
        if (this.#autoSweep) {
            this.cancelAutoSweep()
        }
        e.preventDefault()

        const dx = state.x - x, dy = state.y - y
        const dt = e.timeStamp - state.t
        state.x = x
        state.y = y
        state.t = e.timeStamp
        state.vx = dt > 0 ? dx / dt : 0
        state.vy = dt > 0 ? dy / dt : 0
        this.#touchScrolled = true

        const mode = this.#pageTurnMode
        if (mode === 'none') return

        if ((mode === 'cover' || mode === 'curl') && !this.#vertical && !this.#rtl) {
            const dragDir = totalDx >= 0 ? 1 : -1
            if (!this.#dragSession) {
                this.#dragSession = this.#startInteractiveDrag(dragDir)
            }
            if (this.#dragSession) {
                const vpW = this.#viewport.getBoundingClientRect().width || this.size || 1
                const signed = this.#dragSession.dir > 0 ? totalDx : -totalDx
                const rawT = Math.max(0, Math.min(0.98, signed / vpW))
                const nextT = this.#dragSession.atBoundary ? rawT * 0.2 : rawT
                this.#dragSession.currentT = nextT
                this.#dragSession.setProgress(nextT)
                return
            }
        }
        this.scrollBy(dx, dy)
    }
    #onTouchCancel() {
        const restore = this.#touchScrolled && !this.scrolled && !this.#locked
        this.#touchScrolled = false
        this.#touchState = null
        if (this.#dragSession) {
            const drag = this.#dragSession
            this.#dragSession = null
            drag.abort()
        } else if (restore && this.#activeSlot && this.#scrollBounds) {
            // 平移翻页直接移动滚动容器。被打断时还原页首并撤下邻章预览。
            this.#activeContainer[this.scrollProp] = this.#scrollBounds[0]
            this.#clearPeek()
        }
    }
    #onTouchEnd(e) {
        const touch = this.#touchState
        if (e.touches.length || (this.#touchScrolled && touch && Math.abs(touch.startX - touch.x) < 22)) {
            this.#onTouchCancel()
            return
        }
        if (touch && e.timeStamp - touch.t > 120) touch.vx = touch.vy = 0
        const wasScrolled = this.#touchScrolled
        this.#touchScrolled = false
        const state = this.#touchState
        this.#touchState = null
        if (this.scrolled || !state || this.#locked) return

        const mode = this.#pageTurnMode
        if (this.#dragSession) {
            const drag = this.#dragSession
            this.#dragSession = null
            const dirVelocity = drag.dir > 0 ? state.vx : -state.vx
            const shouldCommit = !drag.atBoundary && (drag.currentT >= 0.18 || dirVelocity >= 0.26)
            const finishDrag = async () => {
                this.#locked = true
                try {
                    if (drag.atBoundary) {
                        if (drag.currentT >= 0.08 || dirVelocity >= 0.26) drag.commit()
                        return
                    }
                    if (drag.deferredSection != null) {
                        if (shouldCommit) await drag.commit()
                        return
                    }
                    if (shouldCommit) {
                        const baseDur = drag.mode === 'curl' ? 380 : 280
                        const remDur = Math.max(120, Math.round((1 - drag.currentT) * baseDur))
                        await this.#runAnim(drag.currentT, 1, remDur, easeOutQuint, t => drag.setProgress(t))
                        await drag.commit()
                    } else {
                        const backDur = Math.max(110, Math.round(drag.currentT * 240))
                        await this.#runAnim(drag.currentT, 0, backDur, easeOutCubic, t => drag.setProgress(t))
                        drag.rollback()
                    }
                } finally {
                    this.#locked = false
                }
            }
            void finishDrag()
            return
        }

        if (mode === 'none') {
            if (!wasScrolled || state.intent !== 'h') return
            const totalDx = state.startX - state.x
            if (Math.abs(totalDx) >= 36 || Math.abs(state.vx) >= 0.28) {
                const dir = totalDx > 0 ? 1 : -1
                void this.#turnPage(dir)
            }
            return
        }

        if (!wasScrolled) return
        const { vx, vy } = state
        requestAnimationFrame(() => {
            if (globalThis.visualViewport.scale === 1)
                this.snap(vx, vy)
        })
    }
    // allows one to process rects as if they were LTR and horizontal
    #getRectMapper() {
        if (this.scrolled) {
            const size = this.viewSize
            const margin = this.#margin
            return this.#vertical
                ? ({ left, right }) =>
                    ({ left: size - right - margin, right: size - left - margin })
                : ({ top, bottom }) => ({ left: top + margin, right: bottom + margin })
        }
        const pxSize = this.pages * this.size
        return this.#rtl
            ? ({ left, right }) =>
                ({ left: pxSize - right, right: pxSize - left })
            : this.#vertical
                ? ({ top, bottom }) => ({ left: top, right: bottom })
                : f => f
    }
    async #scrollToRect(rect, reason) {
        if (this.scrolled) {
            const offset = this.#getRectMapper()(rect).left - this.#margin
            return this.#scrollTo(offset, reason)
        }
        const offset = this.#getRectMapper()(rect).left
        return this.#scrollToPage(Math.floor(offset / this.size) + (this.#rtl ? -1 : 1), reason)
    }
    async #scrollTo(offset, reason, smooth) {
        const element = this.#activeContainer
        const { scrollProp, size } = this
        const prevOffset = element[scrollProp]
        if (prevOffset === offset) {
            this.#scrollBounds = [offset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
            this.#afterScroll(reason)
            return
        }
        // FIXME: vertical-rl only, not -lr
        if (this.scrolled && this.#vertical) offset = -offset
        const mode = this.#pageTurnMode
        const shouldAnimate = (reason === 'snap' || smooth) && mode !== 'none'

        if (
            shouldAnimate &&
            (reason === 'page' || reason === 'snap') &&
            !this.scrolled && !this.#vertical && !this.#rtl &&
            (mode === 'cover' || mode === 'curl') &&
            this.#activeSlot
        ) {
            const dir = offset > prevOffset ? 1 : -1
            if (mode === 'curl') {
                if (dir > 0) {
                    const frontGhost = this.#capturePageGhost(this.#activeSlot, prevOffset)
                    const mirrorGhost = frontGhost
                        ? this.#capturePageGhost(this.#activeSlot, prevOffset, { mount: false, includeChrome: false })
                        : null
                    if (frontGhost && mirrorGhost) {
                        element[scrollProp] = offset
                        this.#scrollBounds = [offset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
                        try {
                            await this.#runCylindricalCurlTurn(frontGhost, mirrorGhost, element, 1, 420)
                        } finally {
                            frontGhost.destroy()
                            mirrorGhost.destroy()
                        }
                        this.#afterScroll(reason)
                        return
                    }
                    frontGhost?.destroy()
                    mirrorGhost?.destroy()
                } else {
                    const oldGhost = this.#capturePageGhost(this.#activeSlot, prevOffset)
                    const newFrontGhost = oldGhost
                        ? this.#capturePageGhost(this.#activeSlot, offset)
                        : null
                    const newMirrorGhost = newFrontGhost
                        ? this.#capturePageGhost(this.#activeSlot, offset, { mount: false, includeChrome: false })
                        : null
                    if (oldGhost && newFrontGhost && newMirrorGhost) {
                        element[scrollProp] = offset
                        this.#scrollBounds = [offset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
                        try {
                            await this.#runCylindricalCurlTurn(newFrontGhost, newMirrorGhost, oldGhost.el, -1, 420)
                        } finally {
                            oldGhost.destroy()
                            newFrontGhost.destroy()
                            newMirrorGhost.destroy()
                        }
                        this.#afterScroll(reason)
                        return
                    }
                    oldGhost?.destroy()
                    newFrontGhost?.destroy()
                    newMirrorGhost?.destroy()
                }
            }
            const ghost = this.#capturePageGhost(this.#activeSlot, prevOffset)
            if (ghost) {
                element[scrollProp] = offset
                this.#scrollBounds = [offset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
                try {
                    await this.#runCoverTurn(ghost.el, element, dir, 300)
                } finally {
                    ghost.destroy()
                }
                this.#afterScroll(reason)
                return
            }
        }

        if (shouldAnimate) {
            const isPagedSlide = !this.scrolled && !this.#vertical && !this.#rtl
            const vpW = isPagedSlide ? (this.#viewport.getBoundingClientRect().width || size || 1) : 1
            const dark = isPagedSlide ? isDarkColor(this.#getPaperBg(this.#view?.document)) : false
            let seam = null
            if (isPagedSlide && Math.abs(offset - prevOffset) >= 20) {
                seam = document.createElement('div')
                seam.setAttribute('aria-hidden', 'true')
                seam.style.cssText = [
                    'position:absolute;top:0;bottom:0;left:0;width:16px;pointer-events:none;z-index:5;will-change:transform,opacity;',
                    dark
                        ? 'background:linear-gradient(90deg, rgba(255,255,255,0.06) 0%, rgba(0,0,0,0.34) 22%, transparent 100%);'
                        : 'background:linear-gradient(90deg, rgba(255,252,246,0.5) 0%, rgba(28,20,12,0.14) 18%, transparent 100%);',
                ].join('')
                this.#viewport.appendChild(seam)
                this.#turnFxEls.add(seam)
            }
            const dir = offset > prevOffset ? 1 : -1
            const span = Math.abs(offset - prevOffset) || 1
            return this.#runAnim(
                prevOffset, offset, 280, easeSlide,
                x => {
                    element[scrollProp] = x
                    if (reason === 'snap') this.#syncPeekDuringDrag()
                    if (seam) {
                        const frac = Math.max(0, Math.min(1, Math.abs(x - prevOffset) / span))
                        const seamX = dir > 0 ? (1 - frac) * vpW : frac * vpW
                        seam.style.transform = `translate3d(${seamX.toFixed(1)}px, 0, 0)`
                        seam.style.opacity = String(Math.sin(frac * Math.PI).toFixed(3))
                    }
                },
            ).finally(() => {
                if (seam) {
                    this.#turnFxEls.delete(seam)
                    try { seam.remove() } catch { /* ignore */ }
                }
            }).then(() => {
                this.#scrollBounds = [offset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
                this.#afterScroll(reason)
            })
        }
        else {
            element[scrollProp] = offset
            this.#scrollBounds = [offset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
            this.#afterScroll(reason)
        }
    }
    async #scrollToPage(page, reason, smooth) {
        const offset = this.size * (this.#rtl ? -page : page)
        return this.#scrollTo(offset, reason, smooth)
    }
    async scrollToAnchor(anchor, select) {
        return this.#scrollToAnchor(anchor, select ? 'selection' : 'navigation')
    }
    async #scrollToAnchor(anchor, reason = 'anchor') {
        this.#anchor = anchor
        const rects = uncollapse(anchor)?.getClientRects?.()
        // if anchor is an element or a range
        if (rects) {
            // when the start of the range is immediately after a hyphen in the
            // previous column, there is an extra zero width rect in that column
            const rect = Array.from(rects)
                .find(r => r.width > 0 && r.height > 0) || rects[0]
            if (!rect) return
            await this.#scrollToRect(rect, reason)
            return
        }
        // if anchor is a fraction
        if (this.scrolled) {
            await this.#scrollTo(anchor * this.viewSize, reason)
            return
        }
        const { pages } = this
        if (!pages) return
        const textPages = pages - 2
        const newPage = Math.round(anchor * (textPages - 1))
        await this.#scrollToPage(newPage + 1, reason)
    }
    #getVisibleRange() {
        if (this.scrolled) return getVisibleRange(this.#view.document,
            this.start + this.#margin, this.end - this.#margin, this.#getRectMapper())
        const size = this.#rtl ? -this.size : this.size
        return getVisibleRange(this.#view.document,
            this.start - size, this.end - size, this.#getRectMapper())
    }
    #afterScroll(reason) {
        const range = this.#getVisibleRange()
        this.#lastVisibleRange = range
        // don't set new anchor if relocation was to scroll to anchor
        if (reason !== 'selection' && reason !== 'navigation' && reason !== 'anchor')
            this.#anchor = range
        else this.#justAnchored = true

        const index = this.#index
        const detail = { reason, range, index }
        if (this.scrolled) detail.fraction = this.start / this.viewSize
        else if (this.pages > 0) {
            const { page, pages } = this
            this.#header.style.visibility = page > 1 ? 'visible' : 'hidden'
            detail.fraction = (page - 1) / (pages - 2)
            detail.size = 1 / (pages - 2)
        }
        this.dispatchEvent(new CustomEvent('relocate', { detail }))
    }
    async #activateSlot(slot, { anchor, select, transitionDir = 0, fromPeek = false } = {}) {
        const oldSlot = this.#activeSlot
        const hasFocus = oldSlot?.view?.document?.hasFocus?.()
        const resolvedAnchor = (typeof anchor === 'function'
            ? anchor(slot.view.document) : anchor) ?? 0

        const mode = this.#pageTurnMode
        const shouldCrossAnimate = Boolean(
            oldSlot && oldSlot !== slot && !fromPeek && transitionDir !== 0 &&
            !this.scrolled && mode !== 'none' &&
            !slot.vertical && !slot.rtl && !oldSlot.vertical && !oldSlot.rtl
        )
        const shouldScrolledFade = Boolean(
            oldSlot && oldSlot !== slot && transitionDir !== 0 &&
            this.scrolled && mode !== 'none'
        )

        if (shouldCrossAnimate) {
            const edge = transitionDir > 0 ? 0 : 1
            this.#positionSlotAtEdge(slot, edge)
            slot.container.setAttribute('data-peeking', 'true')
            if (mode === 'slide') {
                slot.container.style.transform = `translate3d(${transitionDir * 100}%, 0, 0)`
                await this.#runAnim(0, 1, 280, easeSlide, t => {
                    oldSlot.container.style.transform = `translate3d(${-transitionDir * t * 100}%, 0, 0)`
                    slot.container.style.transform = `translate3d(${transitionDir * (1 - t) * 100}%, 0, 0)`
                })
                slot.container.style.transform = 'translate3d(0%, 0, 0)'
            } else if (mode === 'cover') {
                await this.#runCoverTurn(oldSlot.container, slot.container, transitionDir, 300)
            } else if (mode === 'curl') {
                const oldOff = oldSlot.container[this.scrollProp]
                const newOff = slot.container[this.scrollProp]
                if (transitionDir > 0) {
                    const frontGhost = this.#capturePageGhost(oldSlot, oldOff)
                    const mirrorGhost = frontGhost
                        ? this.#capturePageGhost(oldSlot, oldOff, { mount: false, includeChrome: false })
                        : null
                    if (frontGhost && mirrorGhost) {
                        slot.container.style.transform = 'translate3d(0%, 0, 0)'
                        try {
                            await this.#runCylindricalCurlTurn(frontGhost, mirrorGhost, slot.container, 1, 420)
                        } finally {
                            frontGhost.destroy()
                            mirrorGhost.destroy()
                        }
                    } else {
                        frontGhost?.destroy()
                        mirrorGhost?.destroy()
                        await this.#runCoverTurn(oldSlot.container, slot.container, transitionDir, 300)
                    }
                } else {
                    const frontGhost = this.#capturePageGhost(slot, newOff)
                    const mirrorGhost = frontGhost
                        ? this.#capturePageGhost(slot, newOff, { mount: false, includeChrome: false })
                        : null
                    if (frontGhost && mirrorGhost) {
                        try {
                            await this.#runCylindricalCurlTurn(frontGhost, mirrorGhost, oldSlot.container, -1, 420)
                        } finally {
                            frontGhost.destroy()
                            mirrorGhost.destroy()
                        }
                    } else {
                        frontGhost?.destroy()
                        mirrorGhost?.destroy()
                        await this.#runCoverTurn(oldSlot.container, slot.container, transitionDir, 300)
                    }
                }
            }
        }

        this.#index = slot.index
        this.#activeSlot = slot
        this.#view = slot.view
        this.#applyChromeLayout(slot)
        this.#attachOverlayerIfNeeded(slot)

        await this.#scrollToAnchor(
            resolvedAnchor,
            select ? 'selection' : (transitionDir !== 0 || fromPeek ? 'page' : 'navigation'),
        )

        slot.container.setAttribute('data-active', 'true')
        slot.container.removeAttribute('data-peeking')
        slot.container.style.transform = ''

        if (oldSlot && oldSlot !== slot && !oldSlot.destroyed) {
            oldSlot.container.removeAttribute('data-active')
            oldSlot.container.removeAttribute('data-peeking')
            oldSlot.container.style.transform = ''
            oldSlot.edgeAnchor = oldSlot.index < slot.index ? 1 : 0
            this.#positionSlotAtEdge(oldSlot, oldSlot.edgeAnchor)
        }
        this.#peekSlot = null
        this.#peekDir = 0

        if (shouldScrolledFade && !slot.destroyed) {
            slot.container.style.opacity = '0.28'
            slot.container.style.transform = `translate3d(0, ${transitionDir > 0 ? 14 : -14}px, 0)`
            await animate(0, 1, 190, easeOutCubic, t => {
                slot.container.style.opacity = String((0.28 + t * 0.72).toFixed(3))
                slot.container.style.transform = `translate3d(0, ${((1 - t) * (transitionDir > 0 ? 14 : -14)).toFixed(1)}px, 0)`
            })
            slot.container.style.opacity = ''
            slot.container.style.transform = ''
        }

        if (hasFocus) this.focusView()
        this.#pruneSlots()
        this.#schedulePreload()
    }
    #canGoToIndex(index) {
        return index >= 0 && index <= this.sections.length - 1
    }
    async #goTo({ index, anchor, select, transitionDir = 0, fromPeek = false }) {
        const token = ++this.#navToken
        if (index === this.#index && this.#activeSlot?.ready) {
            const resolvedAnchor = (typeof anchor === 'function'
                ? anchor(this.#view.document) : anchor) ?? 0
            await this.scrollToAnchor(resolvedAnchor, select)
            return
        }
        const edgeHint = transitionDir < 0 ? 1 : 0
        const slot = await this.#ensureSlot(index, edgeHint)
        if (!slot || slot.destroyed || token !== this.#navToken) return
        if (slot.stylesVersion !== this.#stylesVersion) {
            this.#applyStylesToDoc(slot.view.document, this.#styles)
            slot.stylesVersion = this.#stylesVersion
            const layout = this.#computeLayout({
                vertical: slot.vertical,
                rtl: slot.rtl,
            })
            slot.layout = layout
            slot.view.render(layout)
        }
        await this.#activateSlot(slot, { anchor, select, transitionDir, fromPeek })
    }
    async goTo(target) {
        if (this.#locked) return
        const resolved = await target
        if (this.#canGoToIndex(resolved.index)) return this.#goTo(resolved)
    }
    #scrollPrev(distance) {
        if (!this.#view) return true
        if (this.scrolled) {
            if (this.start > 0) return this.#scrollTo(
                Math.max(0, this.start - (distance ?? this.size)), null, true)
            return true
        }
        if (this.atStart) return
        const page = this.page - 1
        return this.#scrollToPage(page, 'page', true).then(() => page <= 0)
    }
    #scrollNext(distance) {
        if (!this.#view) return true
        if (this.scrolled) {
            if (this.viewSize - this.end > 2) return this.#scrollTo(
                Math.min(this.viewSize, distance ? this.start + distance : this.end), null, true)
            return true
        }
        if (this.atEnd) return
        const page = this.page + 1
        const pages = this.pages
        return this.#scrollToPage(page, 'page', true).then(() => page >= pages - 1)
    }
    get atStart() {
        return this.#adjacentIndex(-1) == null && this.page <= 1
    }
    get atEnd() {
        return this.#adjacentIndex(1) == null && this.page >= this.pages - 2
    }
    #adjacentIndex(dir) {
        for (let index = this.#index + dir; this.#canGoToIndex(index); index += dir)
            if (this.sections[index]?.linear !== 'no') return index
    }
    async #turnPage(dir, distance) {
        if (this.#autoSweep) {
            this.cancelAutoSweep()
        }
        if (this.#locked) {
            // Fast-tap interrupt: snap current turn cleanly and queue the latest tap so rapid flipping never drops clicks
            this.#pendingTurn = { dir, distance }
            this.#animFinish?.()
            return
        }
        this.#locked = true
        try {
            const prev = dir === -1
            if (!this.scrolled && this.#view && this.pages >= 3) {
                const atEdge = prev ? this.page <= 1 : this.page >= this.pages - 2
                if (atEdge) {
                    const targetIdx = this.#adjacentIndex(dir)
                    if (targetIdx != null) {
                        await this.#goTo({
                            index: targetIdx,
                            anchor: prev ? () => 1 : () => 0,
                            transitionDir: dir,
                        })
                        if (!this.hasAttribute('animated')) await wait(60)
                    } else {
                        this.dispatchEvent(new CustomEvent('boundary-turn', { detail: { dir } }))
                    }
                    return
                }
            }
            const shouldGo = await (prev ? this.#scrollPrev(distance) : this.#scrollNext(distance))
            if (shouldGo) {
                const targetIdx = this.#adjacentIndex(dir)
                if (targetIdx != null) {
                    await this.#goTo({
                        index: targetIdx,
                        anchor: prev ? () => 1 : () => 0,
                        transitionDir: this.scrolled ? 0 : dir,
                    })
                } else {
                    this.dispatchEvent(new CustomEvent('boundary-turn', { detail: { dir } }))
                }
            }
            if (!this.hasAttribute('animated')) await wait(60)
        } finally {
            this.#locked = false
            const queued = this.#pendingTurn
            this.#pendingTurn = null
            if (queued && this.#activeSlot) {
                void this.#turnPage(queued.dir, queued.distance)
            }
        }
    }
    prev(distance) {
        return this.#turnPage(-1, distance)
    }
    next(distance) {
        return this.#turnPage(1, distance)
    }
    prevSection() {
        const index = this.#adjacentIndex(-1)
        if (index == null) return
        return this.#goTo({ index, anchor: () => 0, transitionDir: -1 })
    }
    nextSection() {
        const index = this.#adjacentIndex(1)
        if (index == null) return
        return this.#goTo({ index, anchor: () => 0, transitionDir: 1 })
    }
    firstSection() {
        const index = this.sections.findIndex(section => section.linear !== 'no')
        return this.goTo({ index })
    }
    lastSection() {
        const index = this.sections.findLastIndex(section => section.linear !== 'no')
        return this.goTo({ index })
    }
    getContents() {
        if (this.#view) return [{
            index: this.#index,
            overlayer: this.#view.overlayer,
            doc: this.#view.document,
        }]
        return []
    }
    setStyles(styles) {
        const changed = !sameStyles(this.#styles, styles)
        this.#styles = styles
        if (changed) this.#stylesVersion += 1

        if (this.#view?.document) {
            this.#applyStylesToDoc(this.#view.document, styles)
            // NOTE: needs `requestAnimationFrame` in Chromium
            requestAnimationFrame(() => {
                if (this.#view?.document)
                    this.#background.style.background = getBackground(this.#view.document)
            })
            // needed because the resize observer doesn't work in Firefox
            this.#view.document.fonts?.ready?.then(() => this.#view?.expand())
        }

        if (changed) {
            for (const slot of this.#slots.values()) {
                if (slot === this.#activeSlot || !slot.ready || slot.destroyed) continue
                if (slot.view?.document) {
                    this.#applyStylesToDoc(slot.view.document, styles)
                    slot.stylesVersion = this.#stylesVersion
                    slot.view.expand()
                }
            }
        }
    }
    focusView() {
        this.#view?.document?.defaultView?.focus()
    }
    destroy() {
        window.removeEventListener('blur', this.#interruptTouch)
        window.removeEventListener('pagehide', this.#interruptTouch)
        document.removeEventListener('visibilitychange', this.#checkVisibility)
        this.#onTouchCancel()
        if (this.#preloadTimer) {
            clearTimeout(this.#preloadTimer)
            this.#preloadTimer = null
        }
        this.#pendingTurn = null
        this.#clearTurnFx()
        this.#observer.disconnect()
        for (const slot of Array.from(this.#slots.values())) {
            this.#destroySlot(slot)
        }
        this.#slots.clear()
        this.#activeSlot = null
        this.#view = null
        this.#peekSlot = null
        this.#peekDir = 0
        this.#mediaQuery.removeEventListener('change', this.#mediaQueryListener)
    }
}

customElements.define('foliate-paginator', Paginator)
