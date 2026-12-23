interface CronEnv {
  APP_URL: string;
  CRON_SECRET: string;
}

async function runDaily(env: CronEnv) {
  if (!env.APP_URL || !env.CRON_SECRET) throw new Error("Daily cycle skipped: set APP_URL and the CRON_SECRET secret on the pos-cron Worker.");
  const res = await fetch(new URL("/api/cron/daily", env.APP_URL), {
    method: "POST",
    headers: { authorization: `Bearer ${env.CRON_SECRET}` },
  });
  if (!res.ok) throw new Error(`Daily cycle failed: HTTP ${res.status} ${await res.text()}`);
}

export default {
  scheduled(_event: unknown, env: CronEnv, ctx: { waitUntil(work: Promise<unknown>): void }) {
    ctx.waitUntil(runDaily(env));
  },
};
