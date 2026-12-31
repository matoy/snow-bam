import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import compress from '@fastify/compress';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { getEnv, getTrustProxy } from './config.js';
import { checkDbHealth } from './db/client.js';
import { getBuildInfo } from './services/version.service.js';
import { loadSessionHook, verifyCsrfOrigin } from './security/auth.js';
import { rateLimitKey } from './security/client-ip.js';
import { apiErrorHandler } from './security/error-handler.js';
import { PostgresRateLimitStore } from './security/rate-limit-store.js';
import { authRoutes } from './routes/auth.routes.js';
import { adminRoutes } from './routes/admin.routes.js';
import { governanceRoutes } from './routes/governance.routes.js';
import { domainsRoutes } from './routes/domains.routes.js';
import { applicationsRoutes } from './routes/applications.routes.js';
import { diagramRoutes } from './routes/diagram.routes.js';
import { downtimeRoutes } from './routes/downtime.routes.js';
import { openApiRoutes } from './routes/openapi.routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function buildApp() {
  const env = getEnv();
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
    },
    trustProxy: getTrustProxy(),
    bodyLimit: 2 * 1024 * 1024,
  });

  app.setErrorHandler(apiErrorHandler);

  await app.register(compress, {
    threshold: 1024,
  });

  await app.register(rateLimit, {
    global: false,
    keyGenerator: rateLimitKey,
    store: PostgresRateLimitStore,
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        formAction: ["'self'"],
      },
    },
  });

  await app.register(cookie, {
    secret: env.SESSION_SECRET,
  });

  // Allow uploading compressed gzip database backups directly as binary buffers
  app.addContentTypeParser('application/gzip', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer' },
    (_req, body, done) => {
      done(null, body);
    },
  );

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );
    return payload;
  });

  app.addHook('onRequest', async (req, reply) => {
    if (!verifyCsrfOrigin(req, reply)) return;
    await loadSessionHook(req);
  });

  // Container health probes
  app.get('/healthz', async () => {
    const info = getBuildInfo();
    return {
      status: 'ok',
      service: 'snow-bam',
      version: info.version,
      gitSha: info.gitSha,
      buildDate: info.buildDate,
    };
  });
  app.get('/readyz', async (_req, reply) => {
    const dbOk = await checkDbHealth();
    if (!dbOk) {
      return reply.code(503).send({ status: 'unavailable', database: 'down' });
    }
    return { status: 'ready', database: 'up' };
  });

  await app.register(authRoutes);
  await app.register(adminRoutes);
  await app.register(governanceRoutes);
  await app.register(domainsRoutes);
  await app.register(applicationsRoutes);
  await app.register(diagramRoutes);
  await app.register(downtimeRoutes);
  await app.register(openApiRoutes);

  // Serve built React SPA when present (production single-container mode)
  const webDistDir = path.resolve(__dirname, '../../web/dist');
  const shouldServeStatic = env.SERVE_STATIC !== 'false' && fs.existsSync(webDistDir);
  if (shouldServeStatic) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      wildcard: false,
      setHeaders(res, filePath) {
        const normalized = filePath.replace(/\\/g, '/');
        if (normalized.includes('/assets/')) {
          res.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (normalized.endsWith('/index.html')) {
          res.header('Cache-Control', 'no-cache');
        }
      },
    });
    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'API route not found' });
      }
      reply.header('Cache-Control', 'no-cache');
      return reply.sendFile('index.html');
    });
  }

  return app;
}
