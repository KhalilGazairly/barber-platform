import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { ApiEnv } from '@barber/configuration';
import { ConnectionOptions, Queue, Worker } from 'bullmq';
import { ENV } from '../../config/env';
import { JobName, JobsService } from './jobs.service';

const QUEUE = 'maintenance';

export function redisOptions(url: string): ConnectionOptions {
  const u = new URL(url);
  return {
    host: u.hostname, port: Number(u.port || 6379), username: u.username || undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined, db: Number(u.pathname.slice(1) || 0),
    tls: u.protocol === 'rediss:' ? {} : undefined, maxRetriesPerRequest: null,
  };
}

/** Repeatable schedules (BullMQ job schedulers are idempotent upserts, safe with several API instances). */
export const SCHEDULES: { name: JobName; pattern?: string; every?: number }[] = [
  { name: 'notifications.dispatch', every: 30_000 },
  { name: 'campaigns.dispatch', every: 60_000 },
  { name: 'holds.cleanup', every: 5 * 60_000 },
  { name: 'subscriptions.expire', pattern: '7 * * * *' },
  { name: 'memberships.expire', pattern: '17 * * * *' },
  { name: 'rewards.expire', pattern: '27 * * * *' },
  { name: 'birthdays.send', pattern: '0 10 * * *' }, // 10:00 Cairo
];

@Injectable()
export class JobsScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('JobsScheduler');
  private queue?: Queue;
  private worker?: Worker;

  constructor(@Inject(ENV) private readonly env: ApiEnv, private readonly jobs: JobsService) {}

  async onModuleInit() {
    if (!this.env.JOBS_ENABLED) {
      this.logger.log('Background jobs disabled (JOBS_ENABLED=false)');
      return;
    }
    const connection = redisOptions(this.env.REDIS_URL);
    this.queue = new Queue(QUEUE, { connection });
    for (const s of SCHEDULES) {
      await this.queue.upsertJobScheduler(s.name, s.every ? { every: s.every } : { pattern: s.pattern!, tz: 'Africa/Cairo' }, {
        name: s.name, opts: { removeOnComplete: 100, removeOnFail: 500 },
      });
    }
    this.worker = new Worker(QUEUE, async (job) => this.jobs.run(job.name as JobName), { connection, concurrency: 1 });
    this.worker.on('failed', (job, err) => this.logger.error(`${job?.name} failed: ${err.message}`));
    this.logger.log(`Scheduled ${SCHEDULES.length} background jobs`);
  }

  async onApplicationShutdown() {
    await this.worker?.close();
    await this.queue?.close();
  }
}
