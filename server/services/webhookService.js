/**
 * Webhook 推送服务
 * 支持：钉钉、飞书、企业微信、自定义 Webhook
 */

// 默认日通告模板（标题由平台 payload 的 title 字段提供，模板中不重复）
const DEFAULT_DAILY_TEMPLATE = `共 {{count}} 个项目：

{{#projects}}
{{index}}. **{{name}}**
⏰ {{startTime}}  📍 {{location}}
导演: {{director}}  摄影: {{photographer}}
制片: {{production}}  类型: {{type}}
{{/projects}}`;

// 默认周通告模板（每天序号独立从1开始）
const DEFAULT_WEEKLY_TEMPLATE = `本周共 {{totalCount}} 个项目：

{{#days}}
📅 **{{date}}** ({{dayCount}}个项目)
{{#projects}}
{{index}}. {{name}} | ⏰{{startTime}} | 📍{{location}} | {{type}}
{{/projects}}
{{/days}}`;

// ── 预设模板库 ──
const TEMPLATE_PRESETS = {
  daily: {
    standard: {
      name: '标准详细版',
      template: DEFAULT_DAILY_TEMPLATE
    },
    card: {
      name: '紧凑卡片版',
      template: `📢 今日通告 | 共 {{count}} 个项目
━━━━━━━━━━━━━━━━━━━━━━
{{#projects}}
🎬 {{index}}. {{name}}
   ⏰{{startTime}} | 📍{{location}} | {{type}}
   👤{{director}} / {{photographer}} / {{production}}
{{/projects}}
━━━━━━━━━━━━━━━━━━━━━━
祝拍摄顺利！🎉`
    },
    full: {
      name: '完整人员版',
      template: `📋 {{date}} 通告单

共 {{count}} 个项目：
{{#projects}}
━━━━━━━━━━━━━━━
{{index}}. **{{name}}**
   ⏰ {{startTime}} | 📍 {{location}} | 🏷️ {{type}}
   🎬 {{director}} | 📷 {{photographer}} | 📋 {{production}}
   👤 运营:{{operational}} | 研发:{{rd}} | 录音:{{audio}} | 商务:{{business}}
{{laodao}}
{{/projects}}

以上，请各位注意查看！`
    },
    minimal: {
      name: '极简版',
      template: `{{date}} | {{count}}个项目
{{#projects}}
{{index}}. {{name}} {{startTime}} {{location}}
{{/projects}}`
    },
    boxed: {
      name: '分类标签版',
      template: `🔔 {{date}} 通告

{{#projects}}
┌─────────────────────────
│ {{index}}. {{name}}
│ ⏰ {{startTime}}  📍 {{location}}
│ 🏷️ {{type}}
│ 👥 {{director}} | {{photographer}} | {{production}}
└─────────────────────────
{{/projects}}

共 {{count}} 个项目，祝一切顺利！✨`
    },
    markdown_table: {
      name: '表格版（钉钉/飞书）',
      template: `## 📋 {{date}} 通告单

> 共 **{{count}}** 个项目

{{#projects}}
---

### {{index}}. {{name}}

| 项目 | 详情 |
|------|------|
| ⏰ 时间 | {{startTime}} |
| 📍 场地 | {{location}} |
| 🏷️ 类型 | {{type}} |
| 🎬 导演 | {{director}} |
| 📷 摄影 | {{photographer}} |
| 📋 制片 | {{production}} |

{{/projects}}

---

> 请各组提前做好准备，祝拍摄顺利！🎬`
    },
    urgent: {
      name: '紧急通知版',
      template: `⚠️ 紧急通告 | {{date}}

{{#projects}}
🔴 {{index}}. {{name}}
   时间：{{startTime}}
   场地：{{location}}
   导演：{{director}} | 摄影：{{photographer}}
   制片：{{production}}
{{/projects}}

共 {{count}} 个项目，请各组立即确认！`
    }
  },
  weekly: {
    standard: {
      name: '标准详细版',
      template: DEFAULT_WEEKLY_TEMPLATE
    },
    compact: {
      name: '紧凑日历版',
      template: `📊 周通告 {{weekRange}}
━━━━━━━━━━━━━━━━━━━━━━
本周共 {{totalCount}} 个项目
━━━━━━━━━━━━━━━━━━━━━━
{{#days}}
📅 {{date}} [{{dayCount}}项]
{{#projects}}
  {{index}}. {{name}} ⏰{{startTime}} 📍{{location}}
{{/projects}}
{{/days}}
━━━━━━━━━━━━━━━━━━━━━━`
    },
    full: {
      name: '完整人员版',
      template: `📋 周通告 | {{weekRange}}

本周共 **{{totalCount}}** 个项目

{{#days}}
━━━━━━━━━━━━━━━
📅 **{{date}}** — {{dayCount}} 个项目
━━━━━━━━━━━━━━━
{{#projects}}
{{index}}. **{{name}}**
   ⏰ {{startTime}} | 📍 {{location}} | 🏷️ {{type}}
   🎬 {{director}} | 📷 {{photographer}} | 📋 {{production}}
   👤 运营:{{operational}} | 研发:{{rd}} | 录音:{{audio}} | 商务:{{business}}
{{/projects}}
{{/days}}

━━━━━━━━━━━━━━━
祝各位本周工作顺利！🎉`
    },
    minimal: {
      name: '极简版',
      template: `周通告 {{weekRange}} | 共{{totalCount}}个项目
{{#days}}
{{date}}: {{#projects}}{{name}} {{/projects}}
{{/days}}`
    },
    table: {
      name: '表格版（飞书/企微）',
      template: `## 📊 周通告 {{weekRange}}

> 本周共 **{{totalCount}}** 个项目

{{#days}}
### 📅 {{date}} ({{dayCount}}个项目)

| 序号 | 项目名称 | 时间 | 场地 | 类型 | 导演 | 摄影 |
|------|----------|------|------|------|------|------|
{{#projects}}
| {{index}} | {{name}} | {{startTime}} | {{location}} | {{type}} | {{director}} | {{photographer}} |
{{/projects}}

{{/days}}

> 请各部门提前协调资源，确保项目顺利推进！`
    },
    grouped: {
      name: '每日分组带统计版',
      template: `📈 周通告 | {{weekRange}}

本周统计：共 {{totalCount}} 个项目

{{#days}}
▎{{date}} · {{dayCount}}个项目
{{#projects}}
  {{index}}. {{name}}
     └ {{startTime}} | {{location}} | {{type}}
     └ {{director}} / {{photographer}} / {{production}}
{{/projects}}

{{/days}}

祝大家工作愉快！💪`
    }
  }
};

// 平台预设配置
const PLATFORM_PRESETS = {
  dingtalk: {
    name: '钉钉',
    receiptKeys: ['errcode'],
    contentType: 'application/json',
    buildPayload: (title, content) => ({
      msgtype: 'markdown',
      markdown: { title, text: content }
    })
  },
  feishu: {
    name: '飞书',
    receiptKeys: ['code', 'StatusCode'],
    contentType: 'application/json',
    buildPayload: (title, content) => ({
      msg_type: 'interactive',
      card: {
        header: { title: { tag: 'plain_text', content: title } },
        elements: [{ tag: 'markdown', content }]
      }
    })
  },
  wecom: {
    name: '企业微信',
    receiptKeys: ['errcode'],
    contentType: 'application/json',
    buildPayload: (title, content) => ({
      msgtype: 'markdown',
      markdown: { content: `## ${title}\n${content}` }
    })
  },
  custom: {
    name: '自定义',
    contentType: 'application/json',
    buildPayload: (title, content) => ({
      title,
      content,
      timestamp: new Date().toISOString()
    })
  }
};

const MAX_RECEIPT_BYTES = 64 * 1024;

function platformPreset(platform) {
  return Object.hasOwn(PLATFORM_PRESETS, platform) ? PLATFORM_PRESETS[platform] : PLATFORM_PRESETS.custom;
}

async function readReceipt(response) {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RECEIPT_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks, size).toString('utf8')); }
    catch { return null; }
  } finally { reader.releaseLock(); }
}

function getReceiptCode(receipt, keys) {
  const codes = keys.filter(key => Object.hasOwn(receipt || {}, key)).map(key => receipt[key]);
  const isCode = code => typeof code === 'number' && Number.isSafeInteger(code);
  if (!codes.length || !codes.every(isCode)) return undefined;
  return codes.find(code => code !== 0) ?? 0;
}

function createWebhookService({ timeoutMs = 10000 } = {}) {
  /**
   * 渲染模板：将 {{变量}} 和 {{#循环}} 替换为实际数据
   */
  function renderTemplate(template, data) {
    let result = template;

    // 递归替换循环块（支持嵌套）
    function processLoops(text, ctx) {
      return text.replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (match, key, inner) => {
        const items = ctx[key];
        if (!Array.isArray(items)) return '';
        return items.map((item, index) => {
          let block = inner;
          // 先处理嵌套循环（递归），再替换当前层的 {{index}}
          block = processLoops(block, item);
          block = block.replace(/\{\{index\}\}/g, String(index + 1));
          // 替换简单变量
          block = block.replace(/\{\{(\w+)\}\}/g, (m, k) => {
            return item[k] !== undefined ? String(item[k]) : '';
          });
          return block;
        }).join('');
      });
    }

    // 先处理循环块
    result = processLoops(result, data);

    // 再替换顶层简单变量
    result = result.replace(/\{\{(\w+)\}\}/g, (match, key) => {
      return data[key] !== undefined ? String(data[key]) : match;
    });

    return result.trim();
  }

  /**
   * 格式化日通告数据
   */
  function formatDailyNotice(dateStr, projects) {
    const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const d = new Date(dateStr + 'T00:00:00');
    const dateLabel = `${d.getMonth() + 1}月${d.getDate()}日 ${weekdays[d.getDay()]}`;

    return {
      date: dateLabel,
      count: projects.length,
      projects: projects.map((p, i) => ({
        index: i + 1,
        name: p.name || '',
        startTime: p.startTime || '未设置',
        location: p.location || '未设置',
        director: p.director || '',
        photographer: p.photographer || '',
        production: p.production || '',
        type: p.type || '-',
        operational: p.operational || '',
        rd: p.rd || '',
        audio: p.audio || '',
        laodao: p.laodao ? '🔥 老刀出镜' : '',
        directorLine: p.director ? `导演: ${p.director}` : '',
        photographerLine: p.photographer ? `摄影: ${p.photographer}` : '',
        productionLine: p.production ? `制片: ${p.production}` : '',
        operationalLine: p.operational ? `运营: ${p.operational}` : '',
        rdLine: p.rd ? `研发: ${p.rd}` : '',
        audioLine: p.audio ? `录音: ${p.audio}` : '',
        business: p.business || '',
        businessLine: p.business ? `商务: ${p.business}` : ''
      }))
    };
  }

  /**
   * 格式化周通告数据
   */
  function formatWeeklyNotice(startDate, endDate, scheduleData) {
    const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const days = [];
    let totalCount = 0;

    const dates = Object.keys(scheduleData).filter(date => date >= startDate && date <= endDate).sort();
    for (const date of dates) {
      const d = new Date(date + 'T00:00:00');
      const projects = scheduleData[date];
      if (projects.length > 0) {
        totalCount += projects.length;
        days.push({
          date: `${d.getMonth() + 1}月${d.getDate()}日 ${weekdays[d.getDay()]}`,
          dayCount: projects.length,
          projects: projects.map((p, i) => ({
            index: i + 1,
            name: p.name || '',
            startTime: p.startTime || '未设置',
            location: p.location || '未设置',
            type: p.type || '-',
            director: p.director || '-',
            photographer: p.photographer || '-',
            production: p.production || '-',
            operational: p.operational || '-',
            rd: p.rd || '-',
            audio: p.audio || '-',
            business: p.business || '-'
          }))
        });
      }
    }

    const start = new Date(startDate + 'T00:00:00');
    const end = new Date(endDate + 'T00:00:00');
    const weekRange = `${start.getMonth() + 1}/${start.getDate()} - ${end.getMonth() + 1}/${end.getDate()}`;

    return { weekRange, totalCount, days };
  }

  async function sendRequest(url, payload, preset) {
    let target;
    try { target = new URL(url); } catch {}
    if (!target || !['https:', 'http:'].includes(target.protocol) || target.username || target.password) {
      return { success: false, statusCode: null, message: 'Webhook 地址无效，请检查配置' };
    }

    const signal = globalThis.AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': preset.contentType },
        body: JSON.stringify(payload),
        redirect: 'manual',
        signal
      });
      const statusCode = response.status;
      if (!response.ok) {
        await response.body?.cancel();
        return { success: false, statusCode, message: `Webhook 请求失败（HTTP ${statusCode}）` };
      }
      if (!preset.receiptKeys) {
        await response.body?.cancel();
        return { success: true, statusCode };
      }
      const receipt = await readReceipt(response);
      const providerCode = getReceiptCode(receipt, preset.receiptKeys);
      if (providerCode === 0) return { success: true, statusCode };
      const message = providerCode === undefined
        ? `${preset.name}未返回有效的推送回执`
        : `${preset.name}拒绝接收（平台错误码 ${providerCode}）`;
      return { success: false, statusCode, providerCode, message };
    } catch {
      const message = signal.aborted ? 'Webhook 等待响应超时' : 'Webhook 连接中断或不可达，请检查配置与网络';
      return { success: false, statusCode: null, message };
    }
  }

  /**
   * 测试 webhook 连通性
   */
  async function testWebhook(webhookUrl, platform) {
    const preset = platformPreset(platform);
    const payload = preset.buildPayload(
      '🔗 Webhook 连通性测试',
      '这是一条来自罐头场通告排期系统的测试消息。\n\n如果你看到了这条消息，说明 Webhook 配置成功！✅'
    );
    return sendRequest(webhookUrl, payload, preset);
  }

  /**
   * 推送日通告
   */
  async function pushDailyNotice(webhookUrl, platform, dateStr, projects, template) {
    const preset = platformPreset(platform);
    const data = formatDailyNotice(dateStr, projects);
    const tpl = template || DEFAULT_DAILY_TEMPLATE;
    const content = renderTemplate(tpl, data);
    const title = `${data.date} 通告单`;
    const payload = preset.buildPayload(title, content);
    return sendRequest(webhookUrl, payload, preset);
  }

  /**
   * 推送周通告
   */
  async function pushWeeklyNotice(webhookUrl, platform, startDate, endDate, scheduleData, template) {
    const preset = platformPreset(platform);
    const data = formatWeeklyNotice(startDate, endDate, scheduleData);
    const tpl = template || DEFAULT_WEEKLY_TEMPLATE;
    const content = renderTemplate(tpl, data);
    const title = `${data.weekRange} 周通告`;
    const payload = preset.buildPayload(title, content);
    return sendRequest(webhookUrl, payload, preset);
  }

  return {
    testWebhook,
    pushDailyNotice,
    pushWeeklyNotice,
    renderTemplate,
    formatDailyNotice,
    formatWeeklyNotice,
    PLATFORM_PRESETS,
    TEMPLATE_PRESETS,
    DEFAULT_DAILY_TEMPLATE,
    DEFAULT_WEEKLY_TEMPLATE
  };
}

module.exports = { createWebhookService };
