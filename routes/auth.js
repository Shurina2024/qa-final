
const express = require("express");
const bcrypt = require("bcryptjs");
const prisma = require("../lib/prisma");
const authLimit = require("../lib/rateLimit");

const router = express.Router();

function validUsername(username) {
  return typeof username === "string" &&
    /^[a-zA-Z0-9_]{3,20}$/.test(username);
}

function validPassword(password) {
  return typeof password === "string" &&
    password.length >= 15 &&
    Buffer.byteLength(password, "utf8") <= 72;
}

// 新規登録画面
router.get("/register", (req, res) => {
  res.render("auth", {
    mode: "register",
    error: null
  });
});

// 新規登録処理
router.post("/register", authLimit("register"), async (req, res, next) => {
  try {
    const { username, password } = req.body;

    if (!validUsername(username) ||
        !validPassword(password)) {
      return res.status(400).render("auth", {
        mode: "register",
        error: "入力条件を確認してください"
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await prisma.user.create({
      data: {
        username,
        passwordHash
      }
    });

    res.redirect("/auth/login");

  } catch (error) {
    if (error.code === "P2002") {
      return res.status(400).render("auth", {
        mode: "register",
        error: "このユーザー名は使用できません"
      });
    }

    next(error);
  }
});

// ログイン画面
router.get("/login", (req, res) => {
  res.render("auth", {
    mode: "login",
    error: null
  });
});

// ログイン処理
router.post("/login", authLimit("login"), async (req, res, next) => {
  try {
    const { username, password } = req.body;

    const fail = () => res.status(401).render("auth", {
      mode: "login",
      error: "ユーザー名またはパスワードが違います"
    });

    if (!validUsername(username) ||
        !validPassword(password)) {
      return fail();
    }

    const user = await prisma.user.findUnique({
      where: { username }
    });

    if (!user ||
        !(await bcrypt.compare(password, user.passwordHash))) {
      return fail();
    }

    // ログイン時にセッションIDを再生成
    req.session.regenerate((error) => {
      if (error) return next(error);

      req.session.user = {
        id: user.id,
        username: user.username
      };

      req.session.save((error) => {
        if (error) return next(error);
        res.redirect("/");
      });
    });

  } catch (error) {
    next(error);
  }
});

// ログアウト処理
router.post("/logout", (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);

    res.clearCookie("qa.sid", { path: "/" });
    res.redirect("/");
  });
});

module.exports = router;
