
require("dotenv").config();

const express = require("express");
const path = require("path");
const session = require("express-session");
const PgStore = require("connect-pg-simple")(session);
const helmet = require("helmet");
const crypto = require("node:crypto");

const authRouter = require("./routes/auth");

const app = express();

// Vercel環境の判定
const isVercel = process.env.VERCEL === "1";

if (process.env.NODE_ENV === "production" && !isVercel) {
  throw new Error("未設定の本番環境です");
}

if (isVercel) {
  app.set("trust proxy", 1);
}

// 環境変数の確認
if (!process.env.SESSION_SECRET ||
    process.env.SESSION_SECRET.length < 32 ||
    !process.env.DATABASE_URL) {
  throw new Error("環境変数の設定を確認してください");
}

// EJSの設定
app.set("views", path.join(__dirname, "views"));
app.set("view engine", "ejs");

app.disable("x-powered-by");

// セキュリティ対策
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      upgradeInsecureRequests: null
    }
  }
}));

app.use(express.json({ limit: "32kb" }));
app.use(express.urlencoded({
  extended: false,
  limit: "32kb"
}));

app.use(express.static(path.join(__dirname, "public")));

// セッション管理
app.use(session({
  name: "qa.sid",
  store: new PgStore({
    conString: process.env.DATABASE_URL,
    tableName: "session",
    createTableIfMissing: false
  }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: isVercel || process.env.NODE_ENV === "production",
    maxAge: 2 * 60 * 60 * 1000
  }
}));

// CSRF対策
app.use((req, res, next) => {
  res.set("Cache-Control", "no-store");

  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const token = req.body?._csrf;

    if (
      !req.session.csrfToken ||
      typeof token !== "string" ||
      token !== req.session.csrfToken
    ) {
      return res.status(403).send("不正なリクエストです");
    }
  }

  if (!req.session.csrfToken) {
    req.session.csrfToken =
      crypto.randomBytes(32).toString("hex");
  }

  res.locals.csrfToken = req.session.csrfToken;
  res.locals.currentUser = req.session.user || null;

  next();
});

// ルーティング
app.use("/auth", authRouter);

app.use("/", require("./routes/index"));

// 存在しないページ
app.use((req, res) => {
  res.status(404).send("ページが見つかりません");
});

// エラー処理
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  console.error("Application error:", err.code || err.name);
  res.status(500).send("エラーが発生しました");
});

module.exports = app;
