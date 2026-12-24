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
  const result = (await res.json().catch(() => null)) as { photoBucket?: string } | null;
  if (!res.ok) throw new Error(`Daily cycle failed: HTTP ${res.status}`);
  if (result?.photoBucket === "public")
    throw new Error("The photo bucket in Supabase Storage is public. Make it private now: anyone with a file name can open the photos.");
}

export default {
  scheduled(_event: unknown, env: CronEnv, ctx: { waitUntil(work: Promise<unknown>): void }) {
    ctx.waitUntil(runDaily(env));
  },
};
