import type { Page, Route } from "@playwright/test";
import { fakeJwt, SUPABASE_URL } from "./backend.ts";

export interface AuthError {
  status: number;
  code: string;
  msg?: string;
}
type Op = "signin" | "signup" | "recover" | "resend" | "verify" | "update";

interface Account {
  id: string;
  email: string;
  password: string;
  name: string;
  confirmed: boolean;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
  "x-supabase-api-version": "2024-01-01",
  "access-control-expose-headers": "x-supabase-api-version",
};

export class AuthDouble {
  accounts = new Map<string, Account>();
  calls: { op: string; body: Record<string, unknown> }[] = [];
  private failures = new Map<Op, AuthError>();
  private offline = new Set<Op>();

  addAccount(email: string, password: string, opts: { id?: string; name?: string; confirmed?: boolean } = {}) {
    const a = { id: opts.id ?? `sb-${this.accounts.size + 1}`, email, password, name: opts.name ?? "", confirmed: opts.confirmed ?? true };
    this.accounts.set(email, a);
    return a;
  }
  failNext(op: Op, error: AuthError) {
    this.failures.set(op, error);
  }
  dropNext(op: Op) {
    this.offline.add(op);
  }
  count(op: string) {
    return this.calls.filter((c) => c.op === op).length;
  }

  private user(a: Account) {
    return {
      id: a.id,
      aud: "authenticated",
      role: "authenticated",
      email: a.email,
      email_confirmed_at: a.confirmed ? "2027-01-01T00:00:00Z" : null,
      user_metadata: { name: a.name },
      app_metadata: { provider: "email" },
      identities: [{ id: a.id, provider: "email" }],
      created_at: "2027-01-01T00:00:00Z",
    };
  }
  private session(a: Account) {
    return {
      access_token: fakeJwt({ id: a.id, email: a.email, name: a.name }),
      token_type: "bearer",
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: `refresh-${a.id}`,
      user: this.user(a),
    };
  }

  async install(page: Page) {
    await page.route(`${SUPABASE_URL}/**`, (route) => this.handle(route));
  }

  private async handle(route: Route) {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/auth\/v1/, "");
    let body: Record<string, unknown> = {};
    try {
      body = (req.postDataJSON() as Record<string, unknown>) ?? {};
    } catch {}
    const json = (status: number, data: unknown) =>
      route.fulfill({ status, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(data) });
    const op: Op | null =
      path === "/token" && url.searchParams.get("grant_type") === "password"
        ? "signin"
        : path === "/signup"
          ? "signup"
          : path === "/recover"
            ? "recover"
            : path === "/resend"
              ? "resend"
              : path === "/verify"
                ? "verify"
                : path === "/user" && req.method() === "PUT"
                  ? "update"
                  : null;
    this.calls.push({ op: op ?? path, body });
    if (op && this.offline.delete(op)) return route.abort("internetdisconnected");
    const forced = op ? this.failures.get(op) : undefined;
    if (op && forced) {
      this.failures.delete(op);
      return json(forced.status, { code: forced.code, msg: forced.msg ?? `Raw provider text for ${forced.code}` });
    }
    const email = String(body.email ?? "")
      .trim()
      .toLowerCase();
    switch (op) {
      case "signin": {
        const a = this.accounts.get(email);
        if (!a || a.password !== body.password) return json(400, { code: "invalid_credentials", msg: "Invalid login credentials" });
        if (!a.confirmed) return json(400, { code: "email_not_confirmed", msg: "Email not confirmed" });
        return json(200, this.session(a));
      }
      case "signup": {
        if (this.accounts.has(email)) return json(422, { code: "user_already_exists", msg: "User already registered" });
        const data = (body.data ?? {}) as { name?: string };
        const a = this.addAccount(email, String(body.password ?? ""), { name: data.name ?? "", confirmed: false });
        return json(200, this.user(a));
      }
      case "recover":
      case "resend":
        return json(200, {});
      case "verify": {
        if (body.token_hash === "expired") return json(403, { code: "otp_expired", msg: "Email link is invalid or has expired" });
        const a = [...this.accounts.values()][0] ?? this.addAccount("asha@example.in", "old-password-1");
        return json(200, this.session(a));
      }
      case "update": {
        const a = [...this.accounts.values()][0];
        if (a && typeof body.password === "string") a.password = body.password;
        return json(200, a ? this.user(a) : {});
      }
    }
    if (path === "/logout") return route.fulfill({ status: 204, headers: CORS });
    if (path === "/token") {
      const a = [...this.accounts.values()][0];
      return a ? json(200, this.session(a)) : json(400, { code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
    }
    if (path === "/user") {
      const a = [...this.accounts.values()][0];
      return a ? json(200, this.user(a)) : json(401, { code: "no_authorization", msg: "No user" });
    }
    return json(404, { code: "not_found", msg: "Not found" });
  }
}
