import { waitForCardIcons } from './cardIcons.js';

export function planImageTiles(width, height, scale = 2) {
    if (![width, height, scale].every(value => Number.isFinite(value) && value > 0)) throw new Error('导出尺寸无效');
    const tileWidth = Math.min(Math.ceil(width), Math.floor(8192 / scale));
    const tileHeight = Math.min(Math.ceil(height), Math.floor(8192 / scale), Math.floor(16000000 / (tileWidth * scale * scale)));
    const count = Math.ceil(width / tileWidth) * Math.ceil(height / tileHeight);
    if (count > 40) throw new Error('内容过多，请缩小日期范围后分批导出');
    const tiles = [];
    for (let y = 0; y < height; y += tileHeight) for (let x = 0; x < width; x += tileWidth) {
        tiles.push({ x, y, width: Math.min(tileWidth, width - x), height: Math.min(tileHeight, height - y), scale });
    }
    return tiles;
}

export async function waitForExportReady(root) {
    let timer;
    try {
        if (document.fonts?.ready) await Promise.race([document.fonts.ready,
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('字体加载超时，请重试')), 8000); })]);
        await waitForCardIcons(root);
        if ([...root.querySelectorAll('img[data-card-icon]')].some(img => !img.complete || !img.naturalWidth)) {
            throw new Error('部分图标未加载完成，请重试导出');
        }
    } finally { clearTimeout(timer); }
}

function cleanExportDocument(doc) {
    doc.querySelectorAll('.card-more, .card-actions, .delete-btn, .copy-btn, .empty-add-btn, .add-btn, .notice-day-btn, .sort-day-btn, .project-card-open').forEach(el => el.remove());
    doc.querySelectorAll('*').forEach(el => {
        el.style?.setProperty('animation', 'none', 'important');
        el.style?.setProperty('transition', 'none', 'important');
    });
    // html2canvas can composite an outer shadow over the card fill. Printed
    // cards use their exact fill/border colors without decorative elevation.
    doc.querySelectorAll('.project-card, .ro-card, .ro-person-tag, .ro-month-project').forEach(el => {
        el.style.setProperty('box-shadow', 'none', 'important');
    });
}

function opaqueBackground(element) {
    const channels = [0, 0, 0]; let remaining = 1;
    for (let node = element; node && remaining > 0.001; node = node.parentElement) {
        const parts = getComputedStyle(node).backgroundColor.match(/[\d.]+/g)?.map(Number);
        if (!parts || parts.length < 3) continue;
        const alpha = parts[3] ?? 1;
        for (let index = 0; index < 3; index++) channels[index] += parts[index] * alpha * remaining;
        remaining *= 1 - alpha;
    }
    return `rgb(${channels.map(value => Math.round(value + 255 * remaining)).join(',')})`;
}

function bakeExportColors(source, clone) {
    const originals = [source, ...source.querySelectorAll('*')];
    const copies = [clone, ...clone.querySelectorAll('*')];
    originals.forEach((element, index) => {
        const copy = copies[index], style = getComputedStyle(element);
        copy.style.color = style.color;
        copy.style.borderColor = style.borderColor;
        // Transparent text/icon wrappers must stay transparent; making them
        // opaque is the source of the old white-capsule export regression.
        if (element.matches('.project-card, .ro-card, .ro-person-tag, .ro-month-project, .badge-tag, .status-badge, .project-location')) {
            const alpha = style.backgroundColor.match(/[\d.]+/g)?.map(Number);
            if (alpha && (alpha[3] ?? 1) > 0) copy.style.backgroundColor = opaqueBackground(element);
        }
    });
}

export async function renderToCanvas(element, options = {}) {
    if (!window.html2canvas) throw new Error('图片组件尚未加载，请稍后重试');
    await waitForExportReady(element);
    const width = options.width || Math.ceil(Math.max(element.scrollWidth, element.getBoundingClientRect().width));
    const height = options.height || Math.ceil(Math.max(element.scrollHeight, element.getBoundingClientRect().height));
    const scale = Math.min(options.scale || 2, 8192 / width, 8192 / height, Math.sqrt(16000000 / (width * height)));
    if (scale < 0.5) throw new Error('图片过大，请减少日期范围或使用分段导出');
    const originalOnClone = options.onclone;
    return window.html2canvas(element, {
        ...options, scale, useCORS: true, allowTaint: false, logging: false, removeContainer: true,
        onclone: (doc, target) => { cleanExportDocument(doc); originalOnClone?.(doc, target); }
    });
}

function getExportHeight(content) {
    return Math.ceil(Math.max(content.scrollHeight, content.getBoundingClientRect().height));
}

export async function captureImagePages(element, { backgroundColor, scale = 2 } = {}) {
    backgroundColor ||= opaqueBackground(element);
    const host = document.createElement('div');
    host.className = 'export-render-root';
    host.style.cssText = `position:absolute;left:0;top:-100000px;background:${backgroundColor};overflow:hidden;`;
    const clone = element.cloneNode(true);
    const scrollingSelectors = '.ro-panorama-scroll, .ro-personnel-scroll, .ro-week-scroll, .ro-month-scroll, .personnel-matrix';
    const sourceRect = element.getBoundingClientRect();
    const sourceScrollers = [...element.querySelectorAll(scrollingSelectors)];
    const width = Math.ceil(Math.max(element.scrollWidth, sourceRect.width,
        ...sourceScrollers.map(item => item.scrollWidth + Math.max(0, item.getBoundingClientRect().left - sourceRect.left))));
    const clonedScrollers = [...clone.querySelectorAll(scrollingSelectors)];
    clonedScrollers.forEach((item, index) => {
        item.style.overflow = 'visible'; item.style.maxWidth = 'none';
        item.style.width = `${sourceScrollers[index].scrollWidth}px`; item.scrollLeft = 0; item.scrollTop = 0;
    });
    // The host positions the export offscreen. Keep the cloned content inside
    // the host instead of carrying the source's staging offsets into each tile.
    clone.style.position = 'relative';
    clone.style.inset = 'auto';
    clone.style.width = `${width}px`; clone.style.maxWidth = 'none'; clone.style.margin = '0';
    host.appendChild(clone); document.body.appendChild(host);
    try {
        bakeExportColors(element, clone);
        await waitForExportReady(clone);
        let height = getExportHeight(clone);
        const pixelBudget = window.innerWidth <= 720 ? 24000000 : 48000000;
        for (let attempt = 0; attempt < 3; attempt++) {
            const outputScale = Math.min(scale, Math.sqrt(pixelBudget / (width * height)));
            if (outputScale < 0.75) throw new Error('内容过多，请缩小日期范围或按人员分批导出');
            const tiles = planImageTiles(width, height, outputScale);
            const pages = [];
            let renderedHeight = height;
            for (const tile of tiles) {
                host.style.width = `${tile.width}px`; host.style.height = `${tile.height}px`;
                clone.style.transform = `translate(${-tile.x}px, ${-tile.y}px)`;
                clone.style.transformOrigin = 'top left';
                const canvas = await renderToCanvas(host, {
                    width: tile.width, height: tile.height, scale: tile.scale, backgroundColor,
                    onclone(_doc, target) {
                        // The renderer may load fonts that reflow the cloned content.
                        renderedHeight = Math.max(renderedHeight, getExportHeight(target.firstElementChild));
                    }
                });
                if (renderedHeight === height) {
                    pages.push({ url: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height, x: tile.x, y: tile.y });
                }
                canvas.width = 0; canvas.height = 0;
                if (renderedHeight > height) break;
            }
            if (renderedHeight === height) return pages;
            height = renderedHeight;
        }
        throw new Error('导出内容仍在调整，请稍后重试');
    } finally { host.remove(); }
}

export function showImagePages(pages, title) {
    document.getElementById('image-pages-preview')?.remove();
    const overlay = document.createElement('div'); overlay.id = 'image-pages-preview'; overlay.className = 'image-pages-preview';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-label', title); overlay.setAttribute('aria-modal', 'true');
    const previousFocus = document.activeElement;
    const dismiss = () => { overlay.remove(); if (previousFocus?.isConnected) previousFocus.focus(); };
    const panel = document.createElement('div'); panel.className = 'image-pages-panel';
    const heading = document.createElement('h2'); heading.textContent = `${title} · ${pages.length} 张图片`; panel.appendChild(heading);
    const close = document.createElement('button'); close.className = 'btn'; close.textContent = '关闭预览'; close.onclick = dismiss; panel.appendChild(close);
    pages.forEach((page, index) => {
        const image = document.createElement('img'); image.src = page.url; image.alt = `${title} 第 ${index + 1} 张`;
        const link = document.createElement('a'); link.className = 'btn'; link.textContent = `下载第 ${index + 1} 张 (${page.width}×${page.height})`;
        link.href = page.url; link.download = `${title}_${new Date().toISOString().slice(0, 10)}_${index + 1}.png`;
        panel.append(image, link);
    });
    overlay.appendChild(panel); document.body.appendChild(overlay); close.focus();
    overlay.addEventListener('keydown', event => {
        if (event.key === 'Escape') dismiss();
        if (event.key === 'Tab') {
            const controls = [...overlay.querySelectorAll('button, a[href]')], first = controls[0], last = controls.at(-1);
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
    });
}
