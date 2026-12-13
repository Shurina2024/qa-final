
const crypto = require("node:crypto");
const prisma = require("./prisma");

// IPアドレスなどをそのままDBに保存しない
function makeKey(value) {
  return crypto
    .createHmac("sha256", process.env.SESSION_SECRET)
    .update(value)
    .digest("hex");
}

// 操作回数を記録する
async function consume(value, limit, minutes) {
  const key = makeKey(value);
  const now = new Date();
  const expiresAt = new Date(
    now.getTime() + minutes * 60 * 1000
  );

  const rows = await prisma.$queryRaw`
    INSERT INTO "RateLimit" ("key", "count", "expiresAt")
    VALUES (${key}, 1, ${expiresAt})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE
        WHEN "RateLimit"."expiresAt" <= ${now}
        THEN 1
        ELSE LEAST("RateLimit"."count" + 1, 1000000)
      END,
      "expiresAt" = CASE
        WHEN "RateLimit"."expiresAt" <= ${now}
        THEN ${expiresAt}
        ELSE "RateLimit"."expiresAt"
      END
    RETURNING "count"
  `;

  return rows[0].count <= limit;
}

// ログイン・新規登録の制限
function authLimit(type) {
  return async (req, res, next) => {
    try {
      const ip = req.ip || "unknown";

      const allowed = await consume(
        `${type}:ip:${ip}`,
        type === "register" ? 10 : 30,
        10
      );

      if (!allowed) {
        return res.status(429).send(
          "操作回数が多すぎます。時間をおいて再試行してください。"
        );
      }

      if (type === "login") {
        const username = req.body?.username;

        if (
          typeof username === "string" &&
          /^[a-zA-Z0-9_]{3,20}$/.test(username)
        ) {
          const accountAllowed = await consume(
            `login:user:${username.toLowerCase()}`,
            5,
            5
          );

          if (!accountAllowed) {
            return res.status(429).send(
              "操作回数が多すぎます。時間をおいて再試行してください。"
            );
          }
        }
      }

      // 期限切れの記録を削除
      await prisma.rateLimit.deleteMany({
        where: {
          expiresAt: { lt: new Date() }
        }
      });

      next();

    } catch (error) {
      next(error);
    }
  };
}

module.exports = authLimit;
