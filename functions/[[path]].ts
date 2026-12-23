import { handle, type PagesEnv } from "../server/handler.ts";

interface PagesContext {
  request: Request;
  env: PagesEnv;
  waitUntil(work: Promise<unknown>): void;
}

export const onRequest = (ctx: PagesContext) => handle(ctx.request, ctx.env, (work) => ctx.waitUntil(work));
