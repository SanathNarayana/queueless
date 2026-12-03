
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { frontendOrigin } from './guest/guest.config.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  app.enableCors({
    origin: frontendOrigin(),
    credentials: true,
    allowedHeaders: ['Content-Type', 'x-staff-key', 'x-queueless-csrf'],
    methods: ['GET', 'POST', 'OPTIONS'],
  });

  await app.listen(process.env.PORT ?? 4000);
}

void bootstrap();
export default bootstrap;