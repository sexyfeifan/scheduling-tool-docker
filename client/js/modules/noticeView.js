import { escapeHtml } from "./utils.js";
import { getStoredRoleValue } from "./formValues.js";
import { renderToCanvas as html2canvas } from "./exportImage.js";

export function renderNoticeModal(dateStr, { schedules: scheduleData, roles: roleCategories, showToast }) {
    const modal = document.getElementById('notice-modal');
    if (!modal) return;

    const date = new Date(dateStr + 'T00:00:00');
    const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const dateLabel = `${date.getMonth() + 1}月${date.getDate()}日 ${weekdays[date.getDay()]}`;

    document.getElementById('notice-header-info').innerHTML = `<strong>${dateLabel}</strong> 共 ${(scheduleData[dateStr] || []).length} 个项目`;

    const projects = scheduleData[dateStr] || [];
    const body = document.getElementById('notice-body');

    if (projects.length === 0) {
        body.innerHTML = '<p style="color:var(--text-secondary);text-align:center;padding:20px 0">当日暂无项目</p>';
    } else {
        body.innerHTML = projects.map((p, i) => {
            const meta = [
                p.startTime ? `时间: ${escapeHtml(p.startTime)}` : '',
                p.location ? `地点: ${escapeHtml(p.location)}` : ''
            ];
            const cats = (roleCategories || []).filter(c => c.key !== 'location');
            cats.forEach(cat => {
                const val = getStoredRoleValue(p, cat.key);
                if (val) meta.push(`${escapeHtml(cat.label)}: ${escapeHtml(val)}`);
            });
            if (p.type) meta.push(`类型: ${escapeHtml(p.type)}`);
            if (p.isAdvertiser && p.advertiserNo) meta.push(`商单 #${escapeHtml(p.advertiserNo)}`);
            const metaFiltered = meta.filter(Boolean);
            return `<div class="notice-project-row">
                <div class="notice-index">${i + 1}</div>
                <div class="notice-project-info">
                    <div class="notice-project-name">${escapeHtml(p.name)}</div>
                    <div class="notice-project-meta">${metaFiltered.map(m => `<span>${m}</span>`).join('')}</div>
                </div>
            </div>`;
        }).join('');
    }

    document.getElementById('close-notice-modal').onclick = () => { modal.style.display = 'none'; };
    document.getElementById('close-notice-action-btn').onclick = () => { modal.style.display = 'none'; };
    document.getElementById('print-notice-btn').onclick = () => { window.print(); };

    // Build an emoji-free off-screen element for reliable image capture
    const buildNoticeImageElement = () => {
        const wrapper = document.createElement('div');
        wrapper.style.cssText = [
            'background:#fff', 'padding:48px 56px', 'width:660px',
            'font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif',
            'position:fixed', 'top:-9999px', 'left:0', 'box-sizing:border-box'
        ].join(';');

        const rows = projects.length === 0
            ? '<p style="color:#999;text-align:center;padding:24px 0">当日暂无项目</p>'
            : projects.map((p, i) => {
                const metaParts = [
                    p.startTime    ? `时间: ${p.startTime}`    : '',
                    p.location     ? `地点: ${p.location}`     : ''
                ];
                const cats = (roleCategories || []).filter(c => c.key !== 'location');
                cats.forEach(cat => {
                    const val = getStoredRoleValue(p, cat.key);
                    if (val) metaParts.push(`${cat.label}: ${val}`);
                });
                if (p.type) metaParts.push(`类型: ${p.type}`);
                if (p.isAdvertiser && p.advertiserNo) metaParts.push(`商单 #${escapeHtml(p.advertiserNo)}`);
                const meta = metaParts.filter(Boolean).map(escapeHtml).join('　');
                const advStyle = (p.isAdvertiser && p.advertiserNo) ? `<div style="font-size:11px;font-style:italic;color:#5856d6;margin-top:3px;">商单 #${escapeHtml(p.advertiserNo)}</div>` : '';
                const border = i < projects.length - 1 ? 'border-bottom:1px solid #ececec;' : '';
                return `<div style="display:flex;gap:18px;padding:18px 0;${border}align-items:flex-start">
                    <div style="font-size:13px;font-weight:600;color:#bbb;min-width:18px;padding-top:3px">${i + 1}</div>
                    <div style="flex:1">
                        <div style="font-size:18px;font-weight:700;color:#111;margin-bottom:6px;line-height:1.3">${escapeHtml(p.name)}</div>
                        <div style="font-size:13px;color:#666;line-height:1.7">${meta || '—'}</div>
                        ${advStyle}
                    </div>
                </div>`;
            }).join('');

        wrapper.innerHTML = `
            <div style="font-size:28px;font-weight:800;color:#111;margin-bottom:22px;letter-spacing:-0.5px">通告单</div>
            <div style="font-size:15px;color:#555;margin-bottom:28px;padding-bottom:18px;border-bottom:2px solid #111">
                <strong style="color:#111;font-size:16px">${dateLabel}</strong>&nbsp;&nbsp;共 ${projects.length} 个项目
            </div>
            ${rows}
        `;
        document.body.appendChild(wrapper);
        return wrapper;
    };

    const captureNotice = () => {
        const el = buildNoticeImageElement();
        return html2canvas(el, { scale: 2, useCORS: true, backgroundColor: '#ffffff' })
            .then(canvas => { document.body.removeChild(el); return canvas; })
            .catch(err => { document.body.removeChild(el); throw err; });
    };

    document.getElementById('notice-save-image-btn').onclick = async () => {
        const btn = document.getElementById('notice-save-image-btn');
        btn.disabled = true;
        btn.textContent = '生成中…';
        try {
            const canvas = await captureNotice();
            const link = document.createElement('a');
            link.download = `通告单_${dateLabel}.png`;
            link.href = canvas.toDataURL('image/png');
            link.click();
        } catch (err) {
            showToast('图片生成失败', 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = '保存为图片';
        }
    };

    document.getElementById('notice-open-image-btn').onclick = async () => {
        const btn = document.getElementById('notice-open-image-btn');
        btn.disabled = true;
        btn.textContent = '生成中…';
        try {
            const canvas = await captureNotice();
            const dataUrl = canvas.toDataURL('image/png');
            const win = window.open('', '_blank');
            if (!win) {
                showToast('浏览器拦截了弹出窗口，请允许弹窗后重试', 'warning');
                return;
            }
            win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>通告单 ${dateLabel}</title><style>body{margin:0;display:flex;justify-content:center;background:#f0f0f0;}img{max-width:100%;}</style></head><body><img src="${dataUrl}"></body></html>`);
            win.document.close();
        } catch (err) {
            showToast('图片生成失败', 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = '在新窗口打开';
        }
    };

    modal.onclick = (e) => { if (e.target === modal) modal.style.display = 'none'; };

    modal.style.display = 'block';
}
