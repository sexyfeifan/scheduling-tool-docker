/**
 * 公共工具函数
 */

export function escapeHtml(str) {
    const s = String(str == null ? '' : str);
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return s.replace(/[&<>"']/g, (ch) => map[ch]);
}

export function formatDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

export function shiftCalendarMonth(date, offset) {
    return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}

export function debounce(fn, ms) {
    let timer;
    return function (...args) {
        clearTimeout(timer);
        timer = setTimeout(() => fn.apply(this, args), ms);
    };
}

export function escapeAttr(str) {
    return String(str || '').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function getMonday(date) {
    const d = new Date(date);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    d.setDate(diff);
    return d;
}

// 类型色可来自管理员自定义（任意 hex）。在浅色卡片上直接用白字会低于 WCAG AA，
// 因此压暗到「白字对比度 ≥ 4.5」再做标签底色；原色仍保留给色点、边框等装饰。
function parseHexColor(hex) {
    if (typeof hex !== 'string') return null;
    let value = hex.trim().replace('#', '');
    if (value.length === 3) value = value.split('').map(c => c + c).join('');
    if (!/^[0-9a-f]{6}$/i.test(value)) return null;
    return [0, 2, 4].map(index => Number.parseInt(value.slice(index, index + 2), 16));
}

function luminance(rgb) {
    const channel = value => {
        const c = value / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

export function contrastOnWhite(hex) {
    const rgb = parseHexColor(hex);
    if (!rgb) return 0;
    return 1.05 / (luminance(rgb) + 0.05);
}

export function ensureTextContrast(hex, minimum = 4.5) {
    const rgb = parseHexColor(hex);
    if (!rgb) return hex;
    for (let amount = 0; amount <= 1.0001; amount += 0.04) {
        const mixed = rgb.map(value => Math.round(value * (1 - amount)));
        if (1.05 / (luminance(mixed) + 0.05) >= minimum) {
            return '#' + mixed.map(value => value.toString(16).padStart(2, '0')).join('');
        }
    }
    return '#000000';
}
