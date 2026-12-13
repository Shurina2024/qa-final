
const express = require("express");
const prisma = require("../lib/prisma");

const router = express.Router();
const categories = ["授業", "課外活動", "その他"];

// 共通のエラー処理
const asyncRoute = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// ログイン確認
function requireLogin(req, res, next) {
  if (!req.session.user) {
    if (req.method === "GET") {
      return res.redirect("/auth/login");
    }
    return res.status(401).send("ログインしてください");
  }
  next();
}

// IDの入力チェック
function validId(value) {
  if (!/^[1-9]\d*$/.test(value)) return null;

  const id = Number(value);

  return Number.isSafeInteger(id) && id <= 2147483647
    ? id
    : null;
}

// 文字列の入力チェック
function validText(value, max) {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.trim().length <= max;
}

// 質問の入力チェック
function validQuestion(body = {}) {
  return body &&
    validText(body.title, 120) &&
    validText(body.content, 5000) &&
    categories.includes(body.category);
}

// ========================================
// READ：質問一覧・検索・並べ替え
// ========================================

router.get("/", asyncRoute(async (req, res) => {
  const keyword = typeof req.query.keyword === "string"
    ? req.query.keyword.trim().slice(0, 120)
    : "";

  const category = categories.includes(req.query.category)
    ? req.query.category
    : "";

  const status = ["resolved", "unresolved"].includes(req.query.status)
    ? req.query.status
    : "";

  const sort = req.query.sort === "answers"
    ? "answers"
    : "newest";

  const where = {};

  if (keyword) {
    where.OR = [
      { title: { contains: keyword, mode: "insensitive" } },
      { content: { contains: keyword, mode: "insensitive" } }
    ];
  }

  if (category) {
    where.category = category;
  }

  if (status) {
    where.resolved = status === "resolved";
  }

  const orderBy = sort === "answers"
    ? [
        { answers: { _count: "desc" } },
        { createdAt: "desc" },
        { id: "desc" }
      ]
    : [
        { createdAt: "desc" },
        { id: "desc" }
      ];

  const questions = await prisma.question.findMany({
    where,
    orderBy,
    include: {
      _count: {
        select: { answers: true }
      }
    }
  });

  res.render("index", {
    questions,
    keyword,
    category,
    categories,
    status,
    sort
  });
}));

// ========================================
// CREATE：質問の登録
// ========================================

router.get("/questions/new", requireLogin, (req, res) => {
  res.render("question-form", {
    question: null,
    categories
  });
});

router.post("/questions", requireLogin, asyncRoute(async (req, res) => {
  if (!validQuestion(req.body)) {
    return res.status(400).send("入力内容を確認してください");
  }

  const question = await prisma.question.create({
    data: {
      title: req.body.title.trim(),
      content: req.body.content.trim(),
      category: req.body.category,
      authorName: req.session.user.username,
      userId: req.session.user.id
    }
  });

  res.redirect(303, `/questions/${question.id}`);
}));

// ========================================
// READ：質問詳細
// ========================================

router.get("/questions/:id", asyncRoute(async (req, res) => {
  const id = validId(req.params.id);

  if (id === null) {
    return res.status(404).send("質問が見つかりません");
  }

  const question = await prisma.question.findUnique({
    where: { id },
    include: {
      answers: {
        orderBy: [
          { createdAt: "asc" },
          { id: "asc" }
        ],
        include: {
          _count: {
            select: { likes: true }
          },
          likes: {
            where: {
              userId: req.session.user?.id ?? 0
            },
            select: {
              userId: true
            }
          }
        }
      }
    }
  });

  if (!question) {
    return res.status(404).send("質問が見つかりません");
  }

  res.render("question", { question });
}));

// ========================================
// UPDATE：質問の編集
// ========================================

router.get("/questions/:id/edit", requireLogin, asyncRoute(async (req, res) => {
  const id = validId(req.params.id);

  if (id === null) {
    return res.status(404).send("質問が見つかりません");
  }

  const question = await prisma.question.findFirst({
    where: {
      id,
      userId: req.session.user.id
    }
  });

  if (!question) {
    return res.status(404).send("質問が見つからないか、編集権限がありません");
  }

  res.render("question-form", {
    question,
    categories
  });
}));

router.post("/questions/:id/edit", requireLogin, asyncRoute(async (req, res) => {
  const id = validId(req.params.id);

  if (id === null) {
    return res.status(404).send("質問が見つかりません");
  }

  if (!validQuestion(req.body)) {
    return res.status(400).send("入力内容を確認してください");
  }

  const result = await prisma.question.updateMany({
    where: {
      id,
      userId: req.session.user.id
    },
    data: {
      title: req.body.title.trim(),
      content: req.body.content.trim(),
      category: req.body.category
    }
  });

  if (result.count === 0) {
    return res.status(404).send("質問が見つからないか、編集権限がありません");
  }

  res.redirect(303, `/questions/${id}`);
}));

// ========================================
// DELETE：質問の削除
// ========================================

router.post("/questions/:id/delete", requireLogin, asyncRoute(async (req, res) => {
  const id = validId(req.params.id);

  if (id === null) {
    return res.status(404).send("質問が見つかりません");
  }

  const result = await prisma.question.deleteMany({
    where: {
      id,
      userId: req.session.user.id
    }
  });

  if (result.count === 0) {
    return res.status(404).send("質問が見つからないか、削除権限がありません");
  }

  res.redirect(303, "/");
}));

// ========================================
// CREATE：回答の投稿・通知の作成
// ========================================

router.post("/questions/:id/answers", requireLogin, asyncRoute(async (req, res) => {
  const id = validId(req.params.id);

  if (id === null) {
    return res.status(404).send("質問が見つかりません");
  }

  if (!validText(req.body?.content, 5000)) {
    return res.status(400).send("回答内容を確認してください");
  }

  const question = await prisma.question.findUnique({
    where: { id }
  });

  if (!question) {
    return res.status(404).send("質問が見つかりません");
  }

  // 回答と通知を一緒に登録
  await prisma.$transaction(async (tx) => {
    const answer = await tx.answer.create({
      data: {
        content: req.body.content.trim(),
        authorName: req.session.user.username,
        userId: req.session.user.id,
        questionId: id
      }
    });

    await tx.notification.create({
      data: {
        userId: question.userId,
        answerId: answer.id
      }
    });
  });

  res.redirect(303, `/questions/${id}`);
}));

// ========================================
// DELETE：回答の削除
// ========================================

router.post("/questions/:id/answers/:answerId/delete", requireLogin, asyncRoute(async (req, res) => {
  const id = validId(req.params.id);
  const answerId = validId(req.params.answerId);

  if (id === null || answerId === null) {
    return res.status(404).send("回答が見つかりません");
  }

  const result = await prisma.answer.deleteMany({
    where: {
      id: answerId,
      questionId: id,
      userId: req.session.user.id
    }
  });

  if (result.count === 0) {
    return res.status(404).send("回答が見つからないか、削除権限がありません");
  }

  res.redirect(303, `/questions/${id}`);
}));

// ========================================
// 発展：解決状態の変更
// ========================================

router.post("/questions/:id/status", requireLogin, asyncRoute(async (req, res) => {
  const id = validId(req.params.id);
  const status = req.body?.status;

  if (id === null || !["resolved", "unresolved"].includes(status)) {
    return res.status(400).send("入力内容が不正です");
  }

  const result = await prisma.question.updateMany({
    where: {
      id,
      userId: req.session.user.id
    },
    data: {
      resolved: status === "resolved"
    }
  });

  if (result.count === 0) {
    return res.status(404).send("変更権限がありません");
  }

  res.redirect(303, `/questions/${id}`);
}));

// ========================================
// 発展：ベストアンサー
// ========================================

router.post("/questions/:id/best-answer", requireLogin, asyncRoute(async (req, res) => {
  const id = validId(req.params.id);
  const answerId = validId(req.body?.answerId);

  if (id === null || answerId === null) {
    return res.status(400).send("入力内容が不正です");
  }

  const result = await prisma.question.updateMany({
    where: {
      id,
      userId: req.session.user.id,
      answers: {
        some: { id: answerId }
      }
    },
    data: {
      bestAnswerId: answerId
    }
  });

  if (result.count === 0) {
    return res.status(404).send("対象の回答が存在しないか、選択権限がありません");
  }

  res.redirect(303, `/questions/${id}`);
}));

// ========================================
// 発展：いいね・取り消し
// ========================================

router.post("/questions/:id/answers/:answerId/like", requireLogin, asyncRoute(async (req, res) => {
  const id = validId(req.params.id);
  const answerId = validId(req.params.answerId);
  const action = req.body?.action;

  if (
    id === null ||
    answerId === null ||
    !["like", "unlike"].includes(action)
  ) {
    return res.status(400).send("入力内容が不正です");
  }

  const answer = await prisma.answer.findFirst({
    where: {
      id: answerId,
      questionId: id
    }
  });

  if (!answer) {
    return res.status(404).send("回答が見つかりません");
  }

  const data = {
    userId: req.session.user.id,
    answerId
  };

  if (action === "like") {
    await prisma.like.createMany({
      data: [data],
      skipDuplicates: true
    });
  } else {
    await prisma.like.deleteMany({
      where: data
    });
  }

  res.redirect(303, `/questions/${id}`);
}));

// ========================================
// 発展：通知一覧
// ========================================

router.get("/notifications", requireLogin, asyncRoute(async (req, res) => {
  const notifications = await prisma.notification.findMany({
    where: {
      userId: req.session.user.id
    },
    orderBy: {
      createdAt: "desc"
    },
    include: {
      answer: {
        include: {
          question: true
        }
      }
    }
  });

  res.render("notifications", {
    notifications
  });
}));

// 通知の既読・未読の変更
router.post("/notifications/:id/read", requireLogin, asyncRoute(async (req, res) => {
  const id = validId(req.params.id);
  const status = req.body?.status;

  if (id === null || !["read", "unread"].includes(status)) {
    return res.status(400).send("入力内容が不正です");
  }

  const result = await prisma.notification.updateMany({
    where: {
      id,
      userId: req.session.user.id
    },
    data: {
      isRead: status === "read"
    }
  });

  if (result.count === 0) {
    return res.status(404).send("通知が見つかりません");
  }

  res.redirect(303, "/notifications");
}));

module.exports = router;
