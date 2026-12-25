import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import morgan from "morgan";
import cookieParser from "cookie-parser";

import path from "node:path";

import routes from "./routes/index.js";

import { notFoundHandler } from "./common/middleware/notFoundHandler.js";

import { errorHandler } from "./common/middleware/errorHandler.js";

/* ========================================================================== */
/* EXPRESS APPLICATION                                                        */
/* ========================================================================== */

const app = express();

/* ========================================================================== */
/* ENVIRONMENT                                                                */
/* ========================================================================== */

const isProduction = process.env.NODE_ENV === "production";

/* ========================================================================== */
/* APPLICATION CONFIGURATION                                                  */
/* ========================================================================== */

app.disable("x-powered-by");

/* ========================================================================== */
/* CORS CONFIGURATION                                                         */
/* ========================================================================== */

const developmentOrigins = ["http://localhost:3000", "http://127.0.0.1:3000"];

const capacitorOrigins = [
  "http://localhost",
  "https://localhost",
  "capacitor://localhost",
];

const configuredOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const allowedOrigins = new Set([
  ...capacitorOrigins,

  ...configuredOrigins,

  ...(!isProduction ? developmentOrigins : []),
]);

/* ========================================================================== */
/* SECURITY HEADERS                                                           */
/* ========================================================================== */

app.use(helmet());

app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  next();
});

/* ========================================================================== */
/* CROSS-ORIGIN RESOURCE SHARING                                              */
/* ========================================================================== */

app.use(
  cors({
    origin: (origin, callback) => {
      /* -------------------------------------------------------------------- */
      /* NATIVE APPLICATIONS AND SERVER REQUESTS                              */
      /* -------------------------------------------------------------------- */

      if (!origin) {
        callback(null, true);
        return;
      }

      /* -------------------------------------------------------------------- */
      /* ALLOWED FRONTEND ORIGINS                                             */
      /* -------------------------------------------------------------------- */

      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }

      /* -------------------------------------------------------------------- */
      /* DISALLOWED ORIGINS                                                   */
      /* -------------------------------------------------------------------- */

      callback(null, false);
    },

    credentials: true,

    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],

    exposedHeaders: ["Content-Disposition"],

    maxAge: 600,
  }),
);

/* ========================================================================== */
/* RESPONSE COMPRESSION                                                       */
/* ========================================================================== */

app.use(compression());

/* ========================================================================== */
/* REQUEST LOGGING                                                            */
/* ========================================================================== */

app.use(morgan(isProduction ? "combined" : "dev"));

/* ========================================================================== */
/* COOKIE PARSER                                                              */
/* ========================================================================== */

app.use(cookieParser());

/* ========================================================================== */
/* REQUEST BODY PARSERS                                                       */
/* ========================================================================== */

app.use(
  express.json({
    limit: "2mb",
  }),
);

app.use(
  express.urlencoded({
    extended: true,

    limit: "1mb",

    parameterLimit: 1000,
  }),
);

/* ========================================================================== */
/* UPLOAD DIRECTORY                                                           */
/* ========================================================================== */

const uploadDirectory = path.resolve(
  process.cwd(),

  "uploads",
);

/* ========================================================================== */
/* STATIC UPLOADS                                                             */
/* ========================================================================== */

app.use(
  "/uploads",

  express.static(uploadDirectory, {
    dotfiles: "deny",

    index: false,

    redirect: false,

    fallthrough: true,

    etag: true,

    lastModified: true,

    maxAge: 0,

    setHeaders: (res, filePath) => {
      /* -------------------------------------------------------------------- */
      /* SECURITY HEADERS                                                     */
      /* -------------------------------------------------------------------- */

      res.setHeader(
        "X-Content-Type-Options",

        "nosniff",
      );

      res.setHeader(
        "Cross-Origin-Resource-Policy",

        "cross-origin",
      );

      res.setHeader(
        "Cache-Control",

        "no-store",
      );

      /* -------------------------------------------------------------------- */
      /* UNSUPPORTED INLINE FILE TYPES                                        */
      /* -------------------------------------------------------------------- */

      const extension = path.extname(filePath).toLowerCase();

      const inlineImageExtensions = [".jpg", ".jpeg", ".png", ".webp"];

      if (!inlineImageExtensions.includes(extension)) {
        res.setHeader(
          "Content-Disposition",

          "attachment",
        );

        res.setHeader(
          "Content-Type",

          "application/octet-stream",
        );
      }
    },
  }),
);

/* ========================================================================== */
/* ROOT API                                                                   */
/* ========================================================================== */

app.get("/api", (_req, res) => {
  res.status(200).json({
    success: true,

    message: "🚀 OneHub System API",

    version: "1.0.0",
  });
});

/* ========================================================================== */
/* MAIN API ROUTES                                                            */
/* ========================================================================== */

app.use("/api", routes);

/* ========================================================================== */
/* NOT FOUND HANDLER                                                          */
/* ========================================================================== */

app.use(notFoundHandler);

/* ========================================================================== */
/* GLOBAL ERROR HANDLER                                                       */
/* ========================================================================== */

app.use(errorHandler);

/* ========================================================================== */
/* EXPORT                                                                     */
/* ========================================================================== */

export default app;
