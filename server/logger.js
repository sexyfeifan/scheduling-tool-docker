const pino = require('pino');

const isProduction = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

const logger = pino({
  level: process.env.LOG_LEVEL || (isTest ? 'silent' : (isProduction ? 'info' : 'debug')),
  redact: {
    paths: [
      'req.headers["x-admin-password"]',
      'req.headers["x-edit-password"]',
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.shareToken',
      '*.token'
    ],
    censor: '[REDACTED]'
  },
  transport: isProduction || isTest
    ? undefined
    : { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' } }
});

const SENSITIVE_QUERY_KEYS = new Set(['token', 'shareToken', 'password', 'adminPassword', 'editPassword']);

function sanitizeUrl(value) {
  try {
    const parsed = new URL(String(value || '/'), 'http://local.invalid');
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEYS.has(key)) parsed.searchParams.set(key, '[REDACTED]');
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch (_) {
    return '/';
  }
}

function sanitizeRequest(request) {
  const headers = { ...(request.headers || {}) };
  for (const key of ['x-admin-password', 'x-edit-password', 'authorization', 'cookie']) {
    if (headers[key] !== undefined) headers[key] = '[REDACTED]';
  }
  const query = { ...(request.query || {}) };
  for (const key of Object.keys(query)) {
    if (SENSITIVE_QUERY_KEYS.has(key)) query[key] = '[REDACTED]';
  }
  return { ...request, url: sanitizeUrl(request.url), headers, query };
}

logger.requestSerializer = pino.stdSerializers.wrapRequestSerializer(sanitizeRequest);
logger.sanitizeRequest = sanitizeRequest;
logger.sanitizeUrl = sanitizeUrl;

module.exports = logger;
