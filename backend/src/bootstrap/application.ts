import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter, type NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { isIP } from 'node:net';
import { timingSafeEqual } from 'node:crypto';
import express, { type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from '../app.module';
import { ENV, type Env } from '../config/env';
import type { AuthRequest } from '../common/decorators/auth';
import { ApiErrorFilter } from '../common/filters/api-error';
import { EnvelopeInterceptor } from '../common/interceptors/envelope';
import { REFRESH_COOKIE } from '../modules/auth/refresh-cookie';
import { FleetService } from '../modules/fleet/fleet.service';

export async function createApplication(runtime: 'standalone' | 'vercel') {
  const server = express();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, new ExpressAdapter(server), {
    bodyParser: false, abortOnError: false, logger: ['warn', 'error'],
  });
  const env = app.get<Env>(ENV);
  const fleet = app.get(FleetService);
  if (env.mqttServerlessFallback) {
    Logger.warn(`MQTT Serverless policy cannot guarantee per-Agent topic isolation. Using ${env.agentTransport} polling.`, 'AgentTransport');
  }
  server.disable('x-powered-by');
  if (runtime === 'standalone' && env.trustProxy.length) server.set('trust proxy', env.trustProxy);
  app.use(helmet({
    contentSecurityPolicy: { directives: { upgradeInsecureRequests: env.secureCookie ? [] : null } },
    strictTransportSecurity: env.secureCookie ? undefined : false,
  }));
  app.enableCors({
    origin: (origin, callback) => callback(null, Boolean(origin && env.origins.includes(origin))),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-CSRF-Protection'],
    exposedHeaders: ['Retry-After'],
    maxAge: 600,
  });
  app.use((request: AuthRequest, response: Response, next: () => void) => {
    const ip = runtime === 'vercel' && process.env.VERCEL === '1'
      ? request.get('x-vercel-forwarded-for')?.trim()
      : request.ip;
    if (ip && isIP(ip)) request.clientIp = ip;
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  const cronSecret = process.env.CRON_SECRET;
  server.get('/api/internal/server-cleanup', async (request, response) => {
    if (!cronSecret) return response.sendStatus(404);
    const expected = Buffer.from(`Bearer ${cronSecret}`);
    const actual = Buffer.from(request.get('Authorization') ?? '');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return response.sendStatus(401);
    try {
      return response.json({ processed: await fleet.runDeletedServerCleanup() });
    } catch {
      Logger.warn('Deleted server cleanup could not run', 'FleetService');
      return response.sendStatus(503);
    }
  });
  const normalJson = express.json({ limit: '16kb' });
  const fileRequestJson = express.json({ limit: '512kb', inflate: false });
  const fileJson = express.json({ limit: '2mb', inflate: false });
  server.use((request, response, next) => {
    const parser = request.method === 'POST' && /^\/api\/agent\/file-tasks\/[a-f0-9-]{36}\/result\/?$/i.test(request.path)
      ? fileJson : request.method === 'POST' && /^\/api\/servers\/[a-f0-9-]{36}\/files\/tasks\/?$/i.test(request.path)
        ? fileRequestJson : normalJson;
    return parser(request, response, next);
  });
  app.use(cookieParser());
  app.setGlobalPrefix('api');
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
  app.useGlobalFilters(new ApiErrorFilter());
  app.useGlobalInterceptors(new EnvelopeInterceptor());
  if (env.swagger) {
    const config = new DocumentBuilder().setTitle('VPSHub').setVersion('1')
      .addBearerAuth().addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'Agent credential' }, 'agent')
      .addCookieAuth(REFRESH_COOKIE, { type: 'apiKey' }, REFRESH_COOKIE).build();
    SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, config), {
      swaggerOptions: { persistAuthorization: false, withCredentials: true },
    });
  }
  await app.init();
  if (runtime === 'standalone') fleet.startDeletedServerCleanup();
  return { app, env, server };
}
