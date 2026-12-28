import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { setUp } from './app.js';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';

const config = loadConfig();
const app = await NestFactory.create<NestExpressApplication>(AppModule.with(config), { rawBody: true });
setUp(app, config);
await app.listen(config.PORT);
