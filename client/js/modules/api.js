function buildHeaders(baseHeaders, extraHeaders) {
    return {
        ...baseHeaders,
        ...extraHeaders
    };
}

export function createApiClient({
    baseUrl = '/api',
    getAdminPassword,
    getEditPassword,
    onDataEpochChange = () => {}
}) {
    let knownSchedules = {};
    let scheduleRevision = 0;
    let readSequence = 0;
    let dataEpoch = '';
    let settingsRevision;
    function rememberDataEpoch(epoch) {
        if (!epoch || epoch === dataEpoch) return;
        const previous = dataEpoch;
        dataEpoch = epoch;
        if (previous) onDataEpochChange(epoch);
    }
    const clone = value => JSON.parse(JSON.stringify(value));
    function rememberSchedules(schedules, replace = false) {
        scheduleRevision++;
        if (replace) knownSchedules = {};
        Object.entries(schedules || {}).forEach(([date, projects]) => {
            if (Array.isArray(projects)) knownSchedules[date] = clone(projects);
        });
        return schedules;
    }
    async function readSchedules(query) {
        const revision = scheduleRevision;
        const sequence = ++readSequence;
        let epoch;
        const data = await request(`/schedules${query ? `?${query}` : ''}`, { onResponseHeaders: headers => { epoch = headers.get('x-data-epoch'); } });
        if (revision === scheduleRevision && sequence === readSequence) { rememberDataEpoch(epoch); rememberSchedules(data, !query); }
        return data;
    }
    async function saveDate(payload, expectedEpoch) {
        const body = { expectedProjects: clone(knownSchedules[payload.date] || []), ...payload };
        const result = await request('/schedules', {
            method: 'POST', body: JSON.stringify(body), headers: expectedEpoch ? { 'x-data-epoch': expectedEpoch } : {}
        });
        if (Array.isArray(result.projects)) rememberSchedules({ [payload.date]: result.projects });
        return result;
    }
    async function request(path, options = {}) {
        const method = options.method || 'GET';
        const headers = buildHeaders({
            'Content-Type': 'application/json'
        }, options.headers || {});

        const isAdminRequest = Boolean(options.admin);
        const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
        if (isMutation && dataEpoch && !headers['x-data-epoch']) headers['x-data-epoch'] = dataEpoch;

        if ((isAdminRequest || isMutation) && getAdminPassword && getAdminPassword()) {
            headers['x-admin-password'] = getAdminPassword();
        }

        if (isMutation && getEditPassword && getEditPassword()) {
            headers['x-edit-password'] = getEditPassword();
        }

        // 添加请求超时控制：30秒超时
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);

        try {
            const response = await fetch(`${baseUrl}${path}`, {
                ...options,
                headers,
                signal: controller.signal
            });

            clearTimeout(timeoutId);
            options.onResponseHeaders?.(response.headers);
            const responseEpoch = response.headers.get('x-data-epoch');
            if (response.ok && isMutation && path.startsWith('/schedules') && responseEpoch && dataEpoch && responseEpoch !== dataEpoch) {
                throw Object.assign(new Error('数据已恢复，旧请求结果已失效，请重新同步'), { code: 'DATA_RESTORED', status: 409 });
            }

            if (!response.ok) {
                let errorPayload = {};
                try {
                    errorPayload = await response.json();
                } catch (error) {
                    errorPayload = { message: response.statusText || '请求失败' };
                }

                const primaryMessage = errorPayload.message || errorPayload.error || response.statusText || '请求失败';
                const errorMessage = errorPayload.hint && !primaryMessage.includes(errorPayload.hint)
                    ? `${primaryMessage}；${errorPayload.hint}`
                    : primaryMessage;
                const apiError = new Error(errorMessage);
                apiError.status = response.status;
                apiError.code = errorPayload.code;
                apiError.hint = errorPayload.hint;
                if (errorPayload.code === 'DATA_RESTORED') rememberDataEpoch(response.headers.get('x-data-epoch'));
                throw apiError;
            }

            const responseType = response.headers.get('content-type') || '';
            if (responseType.includes('application/json')) {
                try {
                    return await response.json();
                } catch (error) {
                    throw new Error('服务器响应格式错误：无法解析 JSON');
                }
            }

            return response.text();
        } catch (error) {
            clearTimeout(timeoutId);

            // 处理超时错误
            if (error.name === 'AbortError') {
                throw new Error('请求超时，请检查网络连接');
            }

            throw error;
        }
    }

    return {
        getDataEpoch: () => dataEpoch,
        rememberDataEpoch(epoch) { readSequence++; scheduleRevision++; knownSchedules = {}; rememberDataEpoch(epoch); },
        getSettingsRevision: () => settingsRevision,
        rememberSettingsRevision: value => { settingsRevision = value; },
        health: () => request('/health'),
        version: () => request('/version'),
        getSchedules: (params = {}) => {
            const query = new URLSearchParams(params).toString();
            return readSchedules(query);
        },
        fetchSchedules: (startDate, endDate) => {
            const params = new URLSearchParams();
            if (startDate) params.append('startDate', startDate);
            if (endDate) params.append('endDate', endDate);
            const query = params.toString();
            return readSchedules(query);
        },
        rememberSchedule: (date, projects) => rememberSchedules({ [date]: projects || [] }),
        getScheduleSnapshot: (date) => clone(knownSchedules[date] || []),
        saveSchedule: saveDate,
        updateScheduleProject: async (id, payload) => {
            const result = await request(`/schedules/projects/${encodeURIComponent(id)}`, {
                method: 'PATCH', body: JSON.stringify(payload), headers: payload.expectedEpoch ? { 'x-data-epoch': payload.expectedEpoch } : {}
            });
            rememberSchedules(result.schedules, true);
            return result;
        },
        saveScheduleDates: async (changes, expectedEpoch) => {
            const result = await request('/schedules/dates', {
                method: 'POST', body: JSON.stringify({ changes }), headers: expectedEpoch ? { 'x-data-epoch': expectedEpoch } : {}
            });
            rememberSchedules(result.schedules, true);
            return result;
        },
        maintainPersonnel: async (payload) => {
            const result = await request('/schedules/personnel', { method: 'POST', body: JSON.stringify(payload) });
            rememberSchedules(result.schedules, true);
            return result;
        },
        createScheduleProject: async (payload) => {
            const result = await request('/schedules/projects', { method: 'POST', body: JSON.stringify(payload) });
            rememberSchedules({ [payload.date]: result.projects });
            return result;
        },
        deleteSchedule: async (date) => {
            const result = await request(`/schedules/${date}`, {
                method: 'DELETE', body: JSON.stringify({ expectedProjects: clone(knownSchedules[date] || []) })
            });
            rememberSchedules({ [date]: [] });
            return result;
        },
        batchSchedules: async (payload, expectedEpoch) => {
            const result = await request('/schedules/batch', {
                method: 'POST',
                body: JSON.stringify(payload),
                headers: expectedEpoch ? { 'x-data-epoch': expectedEpoch } : {}
            });
            if (result.schedules) rememberSchedules(result.schedules, true);
            return result;
        },
        getSettings: async () => { const data = await request('/settings'); settingsRevision = data.settingsRevision; return data; },
        saveSettings: (payload) => request('/settings', {
            method: 'POST',
            body: JSON.stringify({ expectedRevision: settingsRevision, ...payload })
        }),
        getTemplates: () => request('/settings/templates'),
        saveTemplate: (payload) => request('/settings/templates', {
            method: 'POST',
            body: JSON.stringify(payload)
        }),
        deleteTemplate: (templateId) => request(`/settings/templates/${templateId}`, {
            method: 'DELETE'
        }),
        verifyAdminPassword: (password) => request('/verify-password', {
            method: 'POST',
            body: JSON.stringify({ password })
        }),
        createBackup: () => request('/backup', {
            method: 'POST'
        }),
        getBackups: () => request('/backups', {
            admin: true
        }),
        getBackupStatus: () => request('/backups/status', { admin: true }),
        inspectBackupPath: (backupPath) => request('/backups/inspect', { method: 'POST', admin: true, body: JSON.stringify({ backupPath }) }),
        deleteBackup: (backupPath) => request('/backups', {
            method: 'DELETE',
            admin: true,
            body: JSON.stringify({ backupPath })
        }),
        restoreBackup: (backupPath) => request('/restore', {
            method: 'POST',
            admin: true,
            body: JSON.stringify({ backupPath })
        }),
        async stageBackupFile(file) {
            const upload = await request('/backups/uploads', {
                method: 'POST', admin: true, body: JSON.stringify({ size: file.size })
            });
            const uploadPath = `/backups/uploads/${upload.uploadId}`;
            try {
                for (let offset = 0; offset < file.size; offset += upload.chunkBytes) {
                    await request(`${uploadPath}?offset=${offset}`, {
                        method: 'PUT', admin: true,
                        headers: { 'Content-Type': 'application/octet-stream' },
                        body: file.slice(offset, offset + upload.chunkBytes)
                    });
                }
                const inspection = await request(`${uploadPath}/inspect`, { method: 'POST', admin: true });
                return { uploadId: upload.uploadId, inspection };
            } catch (error) {
                await request(uploadPath, { method: 'DELETE', admin: true }).catch(() => {});
                throw error;
            }
        },
        restoreBackupUpload: (uploadId) => request(`/backups/uploads/${uploadId}/restore`, { method: 'POST', admin: true }),
        cancelBackupUpload: (uploadId) => request(`/backups/uploads/${uploadId}`, { method: 'DELETE', admin: true }),
        exportBackupDocument: () => request('/backups/export', {
            admin: true
        }),
        getAccessSettings: () => request('/settings/access', {
            admin: true
        }),
        saveAccessSettings: (payload) => request('/settings/access', {
            method: 'POST',
            admin: true,
            body: JSON.stringify(payload)
        }),
        getApiAccessSettings: () => request('/settings/api-access', {
            admin: true
        }),
        saveApiAccessSettings: (payload) => request('/settings/api-access', {
            method: 'POST',
            admin: true,
            body: JSON.stringify(payload)
        }),
        getWebhookConfig: () => request('/settings/webhook-config', {
            admin: true
        }),
        saveWebhookConfig: (payload) => request('/settings/webhook-config', {
            method: 'POST',
            admin: true,
            body: JSON.stringify(payload)
        }),
        getHistory: (params = {}) => {
            const query = new URLSearchParams(params).toString();
            return request(`/history${query ? `?${query}` : ''}`, { admin: true });
        },
        clearHistory: () => request('/history', { method: 'DELETE', admin: true }),
        // Webhook
        testWebhook: () => request('/webhook/test', { method: 'POST', admin: true }),
        pushDailyNotice: (date) => request('/webhook/push/daily', { method: 'POST', admin: true, body: JSON.stringify({ date }) }),
        pushWeeklyNotice: (startDate, endDate) => request('/webhook/push/weekly', { method: 'POST', admin: true, body: JSON.stringify({ startDate, endDate }) }),
        getWebhookTemplates: () => request('/webhook/templates', { admin: true }),
        webhookPreview: async ({ type, date }) => {
            if (type === 'daily') {
                const schedules = await request('/schedules');
                const daySchedule = (Array.isArray(schedules) ? schedules : []).find(s => s.date === date);
                if (!daySchedule || !daySchedule.projects || daySchedule.projects.length === 0) {
                    return { preview: `${date} 没有排期项目` };
                }
                const lines = daySchedule.projects.map((p, i) => `${i + 1}. ${p.name} | ${p.location || '-'} | ${p.director || '-'} | ${p.startTime || '-'}`);
                return { preview: `📋 ${date} 通告\n\n${lines.join('\n')}` };
            }
            return { preview: '周通告预览请使用推送功能' };
        },
        webhookPush: async ({ type, date }) => {
            if (type === 'daily') {
                return request('/webhook/push/daily', { method: 'POST', admin: true, body: JSON.stringify({ date }) });
            }
            return { message: '请选择日通告或周通告' };
        },
        fetchBackupPayload: async (backupPath) => {
            const path = String(backupPath || '').replace(/^\/api/, '');
            if (!/^\/backups\/[a-zA-Z0-9._-]+\/backup\.json$/.test(path)) throw new Error('备份路径无效');
            return request(path, { admin: true });
        },
        getConflicts: (start, end) => request(`/schedules/conflicts?start=${start}&end=${end}`),
        get: (path) => request(path),
        post: (path, body) => request(path, { method: 'POST', body: JSON.stringify(body) }),
        getBlob: async (path) => {
            const adminPassword = getAdminPassword ? getAdminPassword() : '';
            const editPassword = getEditPassword ? getEditPassword() : '';
            const headers = {};
            if (adminPassword) headers['x-admin-password'] = adminPassword;
            if (editPassword) headers['x-edit-password'] = editPassword;
            const response = await fetch(`${baseUrl}${path}`, { headers });
            if (!response.ok) throw new Error(`请求失败: ${response.status}`);
            return response.blob();
        }
    };
}
