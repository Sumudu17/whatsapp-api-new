import express from "express";
import path from "path";
import authRoutes from "./routes/auth.routes";
import adminRoutes from "./routes/admin.routes";
import apiKeysRoutes from "./routes/apiKeys.routes";
import alertsRoutes from "./routes/alerts.routes";
import whatsappRoutes from "./routes/whatsapp.routes";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware";
import { logger } from "./utils/logger";
import { getAllStates } from "./whatsapp/state";

import { RequestHandler } from "express";

export const createApp = (sessionMiddleware: RequestHandler) => {
  const app = express();

  // When behind nginx (or any reverse proxy), the proxy usually sets
  // `X-Forwarded-For`. `express-rate-limit` requires Express `trust proxy`
  // to be enabled, otherwise it throws ERR_ERL_UNEXPECTED_X_FORWARDED_FOR.
  //
  // Default: trust the first proxy hop (`1`) since your deployment uses nginx.
  const trustProxyEnv = process.env.TRUST_PROXY;
  let trustProxy: boolean | number = 1;
  if (trustProxyEnv !== undefined) {
    const v = trustProxyEnv.toLowerCase();
    if (v === "false" || v === "0") {
      trustProxy = false;
    } else if (v === "true" || v === "1") {
      trustProxy = 1;
    } else {
      const n = Number(trustProxyEnv);
      trustProxy = Number.isNaN(n) ? 1 : n;
    }
  }
  app.set("trust proxy", trustProxy);

  app.use(express.json({ limit: "1mb" }));
  app.use((req, res, next) => {
    if (req.path.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
    }
    next();
  });

  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      logger.info(
        {
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs: Date.now() - start,
          ip: req.ip,
        },
        "request"
      );
    });
    next();
  });

  app.use(sessionMiddleware);

  const frontendPath = path.resolve(process.cwd(), "frontend");
  
  // Public registration page is disabled (page route and its static file)
  app.use(["/register", "/register.html"], (_req, res) => {
    res.status(404).type("html").send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>404 - Page not found</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<style>
body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; font-family: system-ui, sans-serif; background: #f5f7f9; color: #1f2933; text-align: center; }
h1 { font-size: 96px; line-height: 1; margin: 0; color: #128c7e; }
p { font-size: 18px; margin: 16px 0 24px; }
a { display: inline-block; padding: 10px 20px; border-radius: 6px; background: #128c7e; color: #fff; text-decoration: none; }
</style>
</head>
<body>
<main>
<h1>404</h1>
<p>Page not found</p>
<a href="/login">Go to login</a>
</main>
</body>
</html>`);
  });

  // Serve static files, but exclude index.html (it will be served via route)
  app.use(express.static(frontendPath, {
    index: false, // Don't serve index.html automatically
  }));

  // Protect all routes except login and public assets
  app.use((req, res, next) => {
    // Allow login page, auth API, health, version, and static assets
    if (
      req.path === "/login" ||
      req.path === "/register" ||
      req.path === "/verify-email" ||
      req.path === "/forgot-password" ||
      req.path === "/reset-password" ||
      req.path.startsWith("/api/auth/login") ||
      req.path.startsWith("/api/auth/register") ||
      req.path.startsWith("/api/auth/verify-email-otp") ||
      req.path.startsWith("/api/auth/resend-email-otp") ||
      req.path.startsWith("/api/auth/forgot-password") ||
      req.path.startsWith("/api/auth/reset-password") ||
      req.path === "/api/health" ||
      req.path === "/api/version" ||
      req.path.startsWith("/styles.css") ||
      req.path.startsWith("/app.js") ||
      req.path.startsWith("/favicon.svg") ||
      req.path.startsWith("/socket.io/")
    ) {
      return next();
    }

    // For API routes, check if API_AUTH_REQUIRED is enabled
    if (req.path.startsWith("/api/")) {
      const apiAuthRequired = (process.env.API_AUTH_REQUIRED ?? "false").toLowerCase() === "true";
      if (apiAuthRequired) {
        // API-key based endpoint: does not rely on session auth.
        if (
          !req.path.startsWith("/api/whatsapp/send") &&
          !req.path.startsWith("/api/whatsapp/send-api-key") &&
          !req.path.startsWith("/api/whatsapp/status") &&
          !req.path.startsWith("/api/whatsapp/status-api-key") &&
          !req.path.startsWith("/api/whatsapp/messages")
        ) {
          const sessionData: any = (req as any).session;
          if (!sessionData?.user) {
            return res.status(401).json({ success: false, error: "Unauthorized" });
          }
        }
      }
      return next();
    }

    // For non-API routes (like /, /index.html), always require authentication
    const sessionData: any = (req as any).session;
    if (!sessionData?.user) {
      return res.redirect("/login");
    }
    return next();
  });

  app.get("/login", (_req, res) => {
    res.sendFile(path.join(frontendPath, "login.html"));
  });

  app.get("/register", (_req, res) => {
    res.sendFile(path.join(frontendPath, "register.html"));
  });

  app.get("/verify-email", (_req, res) => {
    res.sendFile(path.join(frontendPath, "verify-email.html"));
  });

  app.get("/forgot-password", (_req, res) => {
    res.sendFile(path.join(frontendPath, "forgot-password.html"));
  });

  app.get("/reset-password", (_req, res) => {
    res.sendFile(path.join(frontendPath, "reset-password.html"));
  });

  app.get("/api", (_req, res) => {
    res.sendFile(path.join(frontendPath, "api-keys.html"));
  });

  // Backward-compatible route
  app.get("/api-keys", (_req, res) => {
    return res.redirect("/api");
  });

  app.get("/profile", (_req, res) => {
    res.sendFile(path.join(frontendPath, "profile.html"));
  });

  app.get("/connection", (_req, res) => {
    res.sendFile(path.join(frontendPath, "connection.html"));
  });

  app.get("/admin", (_req, res) => {
    res.sendFile(path.join(frontendPath, "admin.html"));
  });

  app.get("/message-logs", (_req, res) => {
    res.sendFile(path.join(frontendPath, "message-logs.html"));
  });

  app.get("/", (req, res) => {
    const sessionData: any = (req as any).session;
    if (!sessionData?.user) {
      return res.redirect("/login");
    }
    return res.sendFile(path.join(frontendPath, "index.html"));
  });

  // Also protect direct access to index.html
  app.get("/index.html", (req, res) => {
    const sessionData: any = (req as any).session;
    if (!sessionData?.user) {
      return res.redirect("/login");
    }
    return res.sendFile(path.join(frontendPath, "index.html"));
  });

  app.get("/api/health", (_req, res) => {
    const allStates = getAllStates();
    const anyReady = allStates.some(({ state }) => state.status === "READY");
    const anyQrRequired = allStates.some(
      ({ state }) => state.status === "QR_REQUIRED"
    );
    const whatsapp = anyReady
      ? "READY"
      : anyQrRequired
      ? "QR_REQUIRED"
      : "NOT_READY";
    res.json({
      status: "ok",
      whatsapp,
    });
  });

  app.get("/api/version", (_req, res) => {
    const pkg = require("../package.json");
    res.json({ version: pkg.version });
  });

  app.use("/api/auth", authRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/api-keys", apiKeysRoutes);
  app.use("/api/alerts", alertsRoutes);
  app.use("/api/whatsapp", whatsappRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};
