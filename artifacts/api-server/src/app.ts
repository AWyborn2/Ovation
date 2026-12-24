import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { tenantContext } from "./middlewares/tenant-context";
import { requireAdmin } from "./middlewares/require-admin";
import internalDraftSweepRouter from "./routes/internal-draft-sweep";
import internalPlayhqIngestRouter from "./routes/internal-playhq-ingest";
import metaCallbacksRouter from "./routes/meta-callbacks";
import figmaCallbacksRouter from "./routes/figma-callbacks";
import internalPublishSweepRouter from "./routes/internal-publish-sweep";
import { billingWebhookHandler } from "./routes/billing";
import { goRedirectRouter } from "./routes/social-drafts";
import { MAX_SET_DOCUMENT_BYTES } from "@workspace/scorecard/kind-templates";
import { logger } from "./lib/logger";
import { ensureSeedAdmin, ensureSeedPlatformAdmin } from "./lib/auth";
import { env } from "./config";
import { buildAllowedOrigins } from "./lib/cors-origins";

const app: Express = express();

// The API runs behind Replit's reverse proxy; trust the first hop so that
// req.ip reflects the real client (needed for per-client rate limiting).
app.set("trust proxy", 1);

// Only allow credentialed cross-origin requests from the club's own dev and
// published domains (derived from the platform env vars). Requests with no
// Origin header (same-origin browser requests, native mobile fetches, curl)
// are allowed through.
const allowedOrigins = buildAllowedOrigins({
  domains: env.REPLIT_DOMAINS(),
  devDomain: env.REPLIT_DEV_DOMAIN(),
  expoDevDomain: env.REPLIT_EXPO_DEV_DOMAIN(),
  production: env.isProduction(),
});

/**
 * The request path as logged: the query string dropped, and the secret in a
 * no-sign-in link replaced with `[token]`: the player availability link
 * (`/availability/respond/`) and the awards night presenter link
 * (`/awards-night-show/`, `/present/`). Each is its page's only credential,
 * so it never reaches a log line. Case-insensitive, like Express routing.
 */
export function logUrl(url: string | undefined): string | undefined {
  return url
    ?.split("?")[0]
    .replace(/(\/(?:availability\/respond|awards-night-show|present)\/)[^/]+/gi, "$1[token]");
}

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: logUrl(req.url),
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(
  helmet({
    // Allow assets served by the API (e.g. stored images) to be embedded by
    // the web/mobile clients, which may live on a different origin.
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
  }),
);
app.use(cookieParser());

// The billing webhook needs the RAW body for signature verification, so it must
// be mounted before the JSON body parser. Answers 404 while billing is disabled
// (a dormant endpoint must not acknowledge unauthenticated POSTs with a 200) and
// 503 if billing is enabled without a configured provider.
app.post(
  "/billing/webhook",
  // Explicit ceiling: this parser is mounted before the global one, so it does
  // not inherit it. Stripe event payloads sit well under 100kb.
  express.raw({ type: "application/json", limit: "100kb" }),
  billingWebhookHandler,
);

// PlayHQ sync ingest: secret-protected and tenant-agnostic like the draft sweep, but its
// bodies are whole harness dumps, so it is mounted ahead of the global 100kb parser and
// parses its own body (after the secret check) with a higher ceiling.
app.use("/api/internal/playhq", internalPlayhqIngestRouter);

// A carousel stores up to 20 editable slide/content snapshots, not just a
// small settings patch. Authenticate before accepting the larger JSON body.
// Only creation and editing get this allowance; actions and other API routes
// retain the global 100kb ceiling. The route handlers still validate the draft.
const socialDraftBodies = express.Router();
const socialDraftJson = express.json({ limit: "2mb" });
socialDraftBodies.post("/", tenantContext, requireAdmin, socialDraftJson);
socialDraftBodies.patch("/:id", tenantContext, requireAdmin, socialDraftJson);
// A carousel set's own design (the set editor's save) is a whole set document:
// every page's layers, plus a full page for each slide given its own layout. The
// set validator allows up to MAX_SET_DOCUMENT_BYTES (3 MB), so this one route
// takes that plus a little room for the rest of the body; anything larger still
// gets a 413 here, and the handler still validates the document.
const setDesignJson = express.json({ limit: MAX_SET_DOCUMENT_BYTES + 512 * 1024 });
socialDraftBodies.put("/:id/set-design", tenantContext, requireAdmin, setDesignJson);
app.use("/api/social-drafts", socialDraftBodies);
// A club's own template copy is a whole template document (a set template is a
// set document, up to MAX_SET_DOCUMENT_BYTES): saving or creating one takes the
// set editor's limit, signed in first (round 3 retest follow-up). Other template
// routes keep the global 100kb ceiling.
const clubTemplateBodies = express.Router();
clubTemplateBodies.post("/", tenantContext, requireAdmin, setDesignJson);
clubTemplateBodies.put("/:id", tenantContext, requireAdmin, setDesignJson);
app.use("/api/club-templates", clubTemplateBodies);

// An awards night save sends the whole deck: up to 150 slides with MC notes
// (about 470 KB at the schema's limits). Signed in first; only this one route.
const awardsNightBodies = express.Router();
awardsNightBodies.patch("/:id", tenantContext, requireAdmin, express.json({ limit: "1mb" }));
app.use("/api/awards-nights", awardsNightBodies);
// The junior awards night (Phase 7) saves the same deck shape.
app.use("/api/juniors/awards-nights", awardsNightBodies);

// Explicit body ceilings, pinned at body-parser's own default rather than left
// implicit. Bodies here are small JSON (settings patches, import reconcile
// maps); images and logos travel as URLs and file uploads go through multer's
// multipart handling in `imports.ts`, so neither is affected. Raising this is a
// relaxation, not hardening — if a route ever needs a larger body, give that
// route its own limit instead of widening the global one.
// JSON only. No route reads a form-encoded body, and leaving the urlencoded
// parser mounted would let a cross-site HTML form POST reach a handler.
app.use(express.json({ limit: "100kb" }));

// Machine-to-machine drafting sweep: secret-protected, and the tenant comes
// from the body, so it is mounted ahead of host-based tenant resolution.
app.use("/api/internal", internalDraftSweepRouter);
app.use("/api/internal", internalPublishSweepRouter);

// Meta's OAuth callback and app callbacks live on the one platform host Meta
// knows; the tenant comes from a signed state or signed request, never the host.
app.use("/api/meta", metaCallbacksRouter);
// Figma's sign-in callback: one registered address; the club comes from the signed state.
app.use("/api/figma", figmaCallbacksRouter);

// Resolve the tenant (header → env → default) for every API request before the
// routes run, so handlers can read it via getTenantId(req).
app.use("/api", tenantContext, router);
// /go/:slug is mounted at the app root (a public short link may be shared
// without the /api prefix), but tracked links are tenant-scoped, so it needs
// the same host-based tenant resolution as /api — a slug is only unique
// within its own tenant.
app.use(tenantContext, goRedirectRouter);

// Central error handler: an error carrying a numeric `status` (e.g.
// TenantNotFoundError → 404) is surfaced as that status with a clean body,
// instead of Express's default 500. This is how "fail closed" tenant resolution
// reaches the client — a request for an unprovisioned/misconfigured tenant gets
// a 404, never another tenant's data. Anything else is a genuine 500.
app.use((err: unknown, req: Request, res: Response, next: NextFunction): void => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status =
    typeof (err as { status?: unknown }).status === "number"
      ? (err as { status: number }).status
      : 500;
  if (status >= 500) {
    req.log?.error?.({ err }, "unhandled request error");
  }
  const message = err instanceof Error ? err.message : "Internal Server Error";
  res.status(status).json({ error: status >= 500 ? "Internal Server Error" : message });
});

// Seed the demo tenant's first admin from ADMIN_PASSWORD if it has none, and the
// platform super-admin from PLATFORM_ADMIN_EMAIL/PASSWORD (both no-ops if unset).
ensureSeedAdmin().catch((err) => {
  logger.error({ err }, "ensureSeedAdmin failed");
});
ensureSeedPlatformAdmin().catch((err) => {
  logger.error({ err }, "ensureSeedPlatformAdmin failed");
});

export default app;
