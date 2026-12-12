require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const TelegramBot = require("node-telegram-bot-api");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const MONGO_URI =
  process.env.MONGO_URI ||
  "mongodb+srv://jbekmurodov377_db_user:maktab009@cluster0.bqyaf3p.mongodb.net/kino_portal?retryWrites=true&w=majority";
const BOT_TOKEN =
  process.env.BOT_TOKEN ||
  "9021359919:AAHqWigU0GYK8rJoP_LJwuei3XsIUw78sak";
const BOT_USERNAME = (process.env.BOT_USERNAME || "Kino_portali_bot").replace(/^@/, "");
const WEB_PORTAL_URL = process.env.WEB_PORTAL_URL || "https://webkino.vercel.app";
const TARGET_CHANNEL = (process.env.CHANNEL_USERNAME || "kino_portal_uz")
  .replace(/^@/, "")
  .toLowerCase();
const STORAGE_CHANNEL = (
  process.env.STORAGE_CHANNEL_USERNAME || "kino_portal_joylash"
)
  .replace(/^@/, "")
  .toLowerCase();
const DELETE_PASSWORD = String(process.env.DELETE_PASSWORD || "950778177").trim();

const REQUIRED_CHANNELS = [
  {
    username: "kino_portal_uz",
    title: "1-kanal: Kino Portal",
    url: "https://t.me/kino_portal_uz",
  },
  {
    username: "kino_portal_chat",
    title: "2-kanal: Kino Portal Chat",
    url: "https://t.me/kino_portal_chat",
  },
];

mongoose
  .connect(MONGO_URI)
  .then(() => console.log("MongoDB ulandi"))
  .catch((err) => console.error("MongoDB xatosi:", err));

const moviePartSchema = new mongoose.Schema(
  {
    label: { type: String, default: "" },
    telegramFileId: { type: String, required: true },
    telegramMediaType: { type: String, default: "video" },
    storageMessageId: { type: Number },
  },
  { _id: false }
);

const movieSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true },
    part: { type: String, default: "" },
    parts: { type: [moviePartSchema], default: [] },
    country: { type: String, default: "" },
    genre: { type: String, default: "" },
    language: { type: String, default: "" },
    playerUrl: { type: String, default: "" },
    downloadUrl: { type: String, default: "" },
    imageUrl: { type: String, default: "" },
    telegramPhotoFileId: { type: String, default: "" },
    telegramFileId: { type: String, default: "" },
    telegramMediaType: { type: String, default: "" },
    storageMessageId: { type: Number },
    downloads: { type: Number, default: 0 },
    rawText: { type: String, default: "" },
    telegramMessageId: { type: Number },
    channelUsername: { type: String },
  },
  { timestamps: true }
);

const Movie = mongoose.model("Movie", movieSchema);

const pendingDeleteByChat = new Map();
const pendingMovieCodeByUser = new Map();

function getWebSearchButtonRow() {
  return [{ text: "🌐 Vebdan kinolarni qidirish", url: WEB_PORTAL_URL }];
}

function parseMoviePost(text = "") {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const data = {
    code: "",
    title: "",
    part: "",
    hasExplicitPart: false,
    country: "",
    genre: "",
    language: "",
    playerUrl: "",
    downloadUrl: "",
    imageUrl: "",
  };

  for (const line of lines) {
    const clean = line.replace(/^[^\p{L}\p{N}]+/u, "");
    const lower = clean.toLowerCase();

    if (lower.startsWith("kodi:") || lower.startsWith("kod:")) {
      data.code = clean.split(":").slice(1).join(":").trim().replace(/^#/, "");
    } else if (lower.startsWith("nomi:") || lower.startsWith("film:")) {
      data.title = clean.split(":").slice(1).join(":").trim();
    } else if (
      lower.startsWith("qismi:") ||
      lower.startsWith("qism:") ||
      lower.startsWith("bo‘limi:") ||
      lower.startsWith("bo'limi:") ||
      lower.startsWith("bolimi:") ||
      lower.startsWith("bo‘lim:") ||
      lower.startsWith("bo'lim:") ||
      lower.startsWith("bolim:") ||
      lower.startsWith("seriyasi:") ||
      lower.startsWith("seriya:")
    ) {
      data.part = clean.split(":").slice(1).join(":").trim();
      data.hasExplicitPart = true;
    } else if (lower.startsWith("davlati:") || lower.startsWith("davlat:")) {
      data.country = clean.split(":").slice(1).join(":").trim();
    } else if (lower.startsWith("janri:") || lower.startsWith("janr:")) {
      data.genre = clean.split(":").slice(1).join(":").trim();
    } else if (lower.startsWith("tili:") || lower.startsWith("til:")) {
      data.language = clean.split(":").slice(1).join(":").trim();
    } else if (
      lower.startsWith("pleer:") ||
      lower.startsWith("video:") ||
      lower.startsWith("treyler:")
    ) {
      data.playerUrl = clean.split(":").slice(1).join(":").trim();
    } else if (lower.startsWith("yuklab olish:") || lower.startsWith("bot:")) {
      data.downloadUrl = clean.split(":").slice(1).join(":").trim();
    } else if (
      lower.startsWith("rasm:") ||
      lower.startsWith("poster:") ||
      lower.startsWith("muqova:")
    ) {
      data.imageUrl = clean.split(":").slice(1).join(":").trim();
    } else if (
      !data.part &&
      (lower.startsWith("holati:") || lower.startsWith("holat:")) &&
      /qism|bo.?lim|seriya/i.test(clean)
    ) {
      data.part = clean.split(":").slice(1).join(":").trim();
      data.hasExplicitPart = true;
    }
  }

  if (!data.code) {
    const codeMatch = text.match(/(?:kod(?:i)?\s*[:#-]?\s*|#)(\d{1,10})/i);
    if (codeMatch) data.code = codeMatch[1].trim();
  }

  if (!data.downloadUrl) {
    const tgMatch = text.match(/https?:\/\/t\.me\/\S+/i);
    if (tgMatch) data.downloadUrl = tgMatch[0];
  }

  return data;
}

function getMoviePartsList(movie) {
  if (Array.isArray(movie.parts) && movie.parts.length > 0) {
    return movie.parts
      .filter((p) => p && p.telegramFileId)
      .map((p) => ({
        label: (p.label || "").trim(),
        telegramFileId: p.telegramFileId,
        telegramMediaType: p.telegramMediaType || "video",
        storageMessageId: p.storageMessageId,
      }));
  }

  if (movie.telegramFileId) {
    return [
      {
        label: (movie.part || "").trim(),
        telegramFileId: movie.telegramFileId,
        telegramMediaType: movie.telegramMediaType || "video",
        storageMessageId: movie.storageMessageId,
      },
    ];
  }

  return [];
}

const bot = new TelegramBot(BOT_TOKEN, { polling: false });

let isRestartingPolling = false;
let last409LogAt = 0;

bot.on("polling_error", (error) => {
  const msg = error?.message || "";
  if (msg.includes("409 Conflict")) {
    const now = Date.now();
    if (now - last409LogAt > 15000) {
      last409LogAt = now;
      console.warn(
        "409 Conflict: Boshqa nusxa ham polling qilmoqda. 5 soniyadan so'ng qayta ulanadi..."
      );
    }
    if (!isRestartingPolling) {
      isRestartingPolling = true;
      bot
        .stopPolling()
        .catch(() => {})
        .finally(() => {
          setTimeout(() => {
            isRestartingPolling = false;
            bot.startPolling({ restart: true }).catch(() => {});
          }, 5000);
        });
    }
  } else {
    console.error("Polling xatosi:", msg);
  }
});

async function startBotSafely() {
  try {
    await bot.deleteWebHook({ drop_pending_updates: true });
    await bot.startPolling({ restart: true });
    console.log("Telegram bot polling rejimida ishga tushdi.");
  } catch (err) {
    console.error("Botni ishga tushirishda xato:", err.message);
  }
}

async function shutdownGracefully(signal) {
  console.log(`${signal} signali qabul qilindi, bot to'xtatilmoqda...`);
  try {
    if (bot.isPolling()) {
      await bot.stopPolling();
    }
  } catch (_) {}
  process.exit(0);
}

process.on("SIGTERM", () => shutdownGracefully("SIGTERM"));
process.on("SIGINT", () => shutdownGracefully("SIGINT"));

bot
  .setMyCommands([
    { command: "start", description: "Botni ishga tushirish yoki kod bilan kino olish" },
    { command: "list", description: "Oxirgi qo'shilgan kinolar ro'yxati" },
    { command: "top", description: "Eng ko'p yuklab olingan top kinolar" },
    { command: "random", description: "Tasodifiy kino tanlash" },
    { command: "delete", description: "Kod bo'yicha kinoni o'chirish (parol bilan)" },
    { command: "help", description: "Mavjud buyruqlar va yordam" },
  ])
  .then(() => console.log("Bot buyruqlari ro'yxati o'rnatildi"))
  .catch((err) => console.error("Buyruqlarni o'rnatishda xato:", err.message));

async function getMissingRequiredChannels(userId) {
  const notSubscribed = [];

  for (const ch of REQUIRED_CHANNELS) {
    try {
      const member = await bot.getChatMember(`@${ch.username}`, userId);
      const status = member?.status;
      const isMember =
        status === "creator" || status === "administrator" || status === "member";
      if (!isMember) {
        notSubscribed.push(ch);
      }
    } catch (err) {
      console.error(
        `Obunani tekshirishda xato (@${ch.username}, user ${userId}):`,
        err.message
      );
      notSubscribed.push(ch);
    }
  }

  return notSubscribed;
}

async function sendSubscriptionPrompt(chatId, missingChannels) {
  const inlineKeyboard = missingChannels.map((ch) => [
    { text: `📢 ${ch.title}`, url: ch.url },
  ]);
  inlineKeyboard.push([
    { text: "✅ Obunani tekshirish", callback_data: "check_subscriptions" },
  ]);

  const listText = REQUIRED_CHANNELS.map(
    (ch, idx) => `${idx + 1}. <a href="${ch.url}">@${ch.username}</a>`
  ).join("\n");

  return bot.sendMessage(
    chatId,
    `⚠️ <b>Kinolarni olish uchun quyidagi ${REQUIRED_CHANNELS.length} ta kanalga obuna bo‘ling:</b>\n\n` +
      `${listText}\n\n` +
      `Obuna bo‘lgach, pastdagi <b>«✅ Obunani tekshirish»</b> tugmasini bosing.`,
    {
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: {
        inline_keyboard: inlineKeyboard,
      },
    }
  );
}

async function ensureSubscribed(chatId, userId, codeInput = "") {
  if (!userId) return true;
  const cleanCode = (codeInput || "").replace(/^#/, "").trim();
  if (cleanCode) {
    pendingMovieCodeByUser.set(userId, cleanCode);
  }

  const missing = await getMissingRequiredChannels(userId);
  if (missing.length > 0) {
    await sendSubscriptionPrompt(chatId, missing);
    return false;
  }
  return true;
}

function buildMovieCaption(movie, downloadsCount, partLabel = "") {
  const cleanPart = (partLabel || "").trim();
  return (
    `🎬 <b>${movie.title}</b>\n` +
    (cleanPart ? `🎞 Qismi: ${cleanPart}\n` : "") +
    `🔢 Kodi: <code>${movie.code}</code>\n` +
    `🎭 Janri: ${movie.genre || "-"}\n` +
    `🗣 Tili: ${movie.language || "-"}` +
    (movie.country ? `\n🌍 Davlati: ${movie.country}` : "") +
    `\n📥 Yuklab olishlar: <b>${downloadsCount}</b>` +
    (movie.playerUrl ? `\n\n🎥 Online ko‘rish: ${movie.playerUrl}` : "")
  );
}

async function deliverSinglePart(chatId, movie, partObj, partLabelOverride = null) {
  const updatedMovie = await Movie.findOneAndUpdate(
    { _id: movie._id },
    { $inc: { downloads: 1 } },
    { new: true }
  );
  const downloadsCount = updatedMovie?.downloads ?? (movie.downloads || 0) + 1;
  const effectivePart =
    partLabelOverride !== null ? partLabelOverride : partObj.label || "";
  const caption = buildMovieCaption(movie, downloadsCount, effectivePart);
  const replyMarkup = {
    inline_keyboard: [getWebSearchButtonRow()],
  };

  try {
    if (partObj.telegramMediaType === "document") {
      return await bot.sendDocument(chatId, partObj.telegramFileId, {
        caption,
        parse_mode: "HTML",
        reply_markup: replyMarkup,
      });
    }
    return await bot.sendVideo(chatId, partObj.telegramFileId, {
      caption,
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    });
  } catch (mediaErr) {
    console.error(
      "Media yuborishda xato, zaxira usulga o'tilmoqda:",
      mediaErr.message
    );
    try {
      return await bot.sendDocument(chatId, partObj.telegramFileId, {
        caption,
        parse_mode: "HTML",
        reply_markup: replyMarkup,
      });
    } catch (docErr) {
      console.error("Document yuborishda ham xato:", docErr.message);
      return await bot.sendMessage(
        chatId,
        "⚠️ Video faylni yuborishda vaqtinchalik xato yuz berdi. Keyinroq qayta urinib ko‘ring.",
        { reply_markup: replyMarkup }
      );
    }
  }
}

async function sendMovieToUser(chatId, codeInput, userId = null) {
  try {
    const code = codeInput.replace(/^#/, "").trim();
    if (!code) return;

    if (userId) {
      const allowed = await ensureSubscribed(chatId, userId, code);
      if (!allowed) return;
    }

    const movie = await Movie.findOne({ code });

    if (!movie) {
      return await bot.sendMessage(chatId, `❌ #${code} kodli kino topilmadi.`, {
        reply_markup: { inline_keyboard: [getWebSearchButtonRow()] },
      });
    }

    const partsList = getMoviePartsList(movie);

    if (partsList.length === 0) {
      return await bot.sendMessage(
        chatId,
        `⚠️ <b>${movie.title}</b> (#${movie.code}) kinosi hali kanalga joylanmagan.`,
        {
          parse_mode: "HTML",
          reply_markup: { inline_keyboard: [getWebSearchButtonRow()] },
        }
      );
    }

    // Faqat 1 ta fayl bo'lsa — tugmasiz to'g'ridan-to'g'ri yuboriladi
    if (partsList.length === 1) {
      return await deliverSinglePart(chatId, movie, partsList[0], partsList[0].label);
    }

    // Bir xil kod ostida 2 va undan ortiq fayl bo'lsa — qism tugmalari + veb-qidiruv tugmasi chiqadi
    const keyboardRows = [];
    for (let i = 0; i < partsList.length; i += 2) {
      const row = [];
      for (let j = i; j < Math.min(i + 2, partsList.length); j++) {
        const buttonText = partsList[j].label || `${j + 1}-qism`;
        row.push({
          text: buttonText,
          callback_data: `part:${movie.code}:${j}`,
        });
      }
      keyboardRows.push(row);
    }
    keyboardRows.push(getWebSearchButtonRow());

    return await bot.sendMessage(
      chatId,
      `🎬 <b>${movie.title}</b>\n` +
        `🔢 Kodi: <code>${movie.code}</code>\n` +
        `🎞 Ushbu kino <b>${partsList.length} ta</b> qismga bo‘lingan. Kerakli qismni tanlang:`,
      {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: keyboardRows,
        },
      }
    );
  } catch (err) {
    console.error("sendMovieToUser xatosi:", err);
    return await bot.sendMessage(
      chatId,
      "❌ Kinoni yuborishda xatolik yuz berdi."
    );
  }
}

async function deleteMovieByCode(codeInput) {
  const code = (codeInput || "").replace(/^#/, "").trim();
  if (!code) {
    return { ok: false, message: "❌ Kino kodi kiritilmadi." };
  }
  const deleted = await Movie.findOneAndDelete({ code });
  if (!deleted) {
    return { ok: false, message: `❌ #${code} kodli kino bazada topilmadi.` };
  }
  return {
    ok: true,
    deleted,
    message: `✅ #${code} (${deleted.title}) bazadan va saytdan o'chirildi.`,
  };
}

function startDeleteFlow(chatId, targetCode = "") {
  const cleanCode = (targetCode || "").replace(/^#/, "").trim();
  pendingDeleteByChat.set(chatId, {
    step: "password",
    code: cleanCode,
    createdAt: Date.now(),
  });
  return cleanCode
    ? `🔐 #${cleanCode} kodli kinoni o‘chirish uchun parolni kiriting:`
    : `🔐 Kinoni o‘chirish uchun parolni kiriting:`;
}

async function handlePendingDeleteInput(chatId, rawText) {
  const state = pendingDeleteByChat.get(chatId);
  if (!state) return false;

  const input = (rawText || "").trim();

  if (state.step === "password") {
    if (input !== DELETE_PASSWORD) {
      pendingDeleteByChat.delete(chatId);
      await bot.sendMessage(chatId, "❌ Parol noto‘g‘ri! O‘chirish bekor qilindi.");
      return true;
    }

    if (state.code) {
      pendingDeleteByChat.delete(chatId);
      const res = await deleteMovieByCode(state.code);
      await bot.sendMessage(chatId, res.message);
      return true;
    }

    pendingDeleteByChat.set(chatId, {
      step: "code",
      code: "",
      createdAt: Date.now(),
    });
    await bot.sendMessage(
      chatId,
      "✅ Parol tasdiqlandi. Endi o‘chirmoqchi bo‘lgan kino kodini kiriting (masalan: 111):"
    );
    return true;
  }

  if (state.step === "code") {
    pendingDeleteByChat.delete(chatId);
    const res = await deleteMovieByCode(input);
    await bot.sendMessage(chatId, res.message);
    return true;
  }

  pendingDeleteByChat.delete(chatId);
  return false;
}

bot.on("callback_query", async (query) => {
  try {
    const data = query.data || "";
    const chatId = query.message?.chat?.id;
    const userId = query.from?.id;
    if (!chatId || !userId) return;

    if (data === "check_subscriptions") {
      const missing = await getMissingRequiredChannels(userId);
      if (missing.length > 0) {
        await bot.answerCallbackQuery(query.id, {
          text: "⚠️ Hali barcha kanallarga obuna bo‘lmadingiz!",
          show_alert: true,
        });
        await sendSubscriptionPrompt(chatId, missing);
        return;
      }

      await bot.answerCallbackQuery(query.id, {
        text: "✅ Obuna tasdiqlandi!",
      });

      const savedCode = pendingMovieCodeByUser.get(userId);
      if (savedCode) {
        pendingMovieCodeByUser.delete(userId);
        await sendMovieToUser(chatId, savedCode, userId);
      } else {
        await bot.sendMessage(
          chatId,
          "✅ Obuna tasdiqlandi! Endi kino kodini yuboring (masalan: 1)."
        );
      }
      return;
    }

    if (data.startsWith("part:")) {
      const [, code, idxStr] = data.split(":");
      const partIndex = Number(idxStr);

      const allowed = await ensureSubscribed(chatId, userId, code);
      if (!allowed) {
        await bot.answerCallbackQuery(query.id);
        return;
      }

      const movie = await Movie.findOne({ code });
      const partsList = movie ? getMoviePartsList(movie) : [];

      if (!movie || !Number.isInteger(partIndex) || !partsList[partIndex]) {
        await bot.answerCallbackQuery(query.id, {
          text: "❌ Ushbu qism topilmadi.",
          show_alert: true,
        });
        return;
      }

      const selectedPart = partsList[partIndex];
      const partLabel = selectedPart.label || `${partIndex + 1}-qism`;
      await bot.answerCallbackQuery(query.id, {
        text: `📥 ${partLabel} yuborilmoqda...`,
      });

      await deliverSinglePart(chatId, movie, selectedPart, selectedPart.label);
    }
  } catch (err) {
    console.error("callback_query xatosi:", err);
  }
});

bot.on("channel_post", async (msg) => {
  try {
    const chatId = msg.chat?.id;
    const chatUsername = (msg.chat?.username || "").toLowerCase();

    const isCatalogChannel = TARGET_CHANNEL && chatUsername === TARGET_CHANNEL;
    const isStorageChannel = STORAGE_CHANNEL && chatUsername === STORAGE_CHANNEL;

    if (!isCatalogChannel && !isStorageChannel) return;

    const text = (msg.text || msg.caption || "").trim();
    const mediaId = msg.video?.file_id || msg.document?.file_id || "";
    const mediaType = msg.video?.file_id
      ? "video"
      : msg.document?.file_id
      ? "document"
      : "";
    const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;

    if (!text && !mediaId && !hasPhoto) return;

    if (pendingDeleteByChat.has(chatId)) {
      await handlePendingDeleteInput(chatId, text);
      return;
    }

    const deleteMatch = text.match(
      /^(?:\/delete|o['’`]?chirish|delete)\s*(?::?\s*#?(\S+))?$/i
    );
    if (deleteMatch) {
      const targetCode = (deleteMatch[1] || "").trim();
      await bot.sendMessage(chatId, startDeleteFlow(chatId, targetCode));
      return;
    }

    const parsed = parseMoviePost(text);
    if (!parsed.code) {
      if (hasPhoto) {
        console.warn(
          `Kanal (@${chatUsername}) rasm postida kod topilmadi (msg_id: ${msg.message_id}). Matnga "Kodi: ..." yoki "#kod" yozing.`
        );
      }
      return;
    }

    if (isStorageChannel) {
      if (!mediaId) return;

      const existing = await Movie.findOne({ code: parsed.code });

      // Agar bazada eski parts massivi yo'q, lekin eski telegramFileId bo'lsa, uni 1-fayl sifatida saqlab olamiz
      let currentParts = [];
      if (existing && Array.isArray(existing.parts) && existing.parts.length > 0) {
        currentParts = existing.parts.filter((p) => p && p.telegramFileId);
      } else if (existing && existing.telegramFileId) {
        currentParts = [
          {
            label: (existing.part || "").trim(),
            telegramFileId: existing.telegramFileId,
            telegramMediaType: existing.telegramMediaType || "video",
            storageMessageId: existing.storageMessageId,
          },
        ];
      }

      const partLabel = parsed.hasExplicitPart ? parsed.part : "";

      const alreadyByMsgId = currentParts.some(
        (p) => p.storageMessageId === msg.message_id
      );

      let updatedParts = currentParts;
      if (!alreadyByMsgId) {
        updatedParts = [
          ...currentParts,
          {
            label: partLabel,
            telegramFileId: mediaId,
            telegramMediaType: mediaType,
            storageMessageId: msg.message_id,
          },
        ];
      }

      const firstPart = updatedParts[0] || {
        label: "",
        telegramFileId: mediaId,
        telegramMediaType: mediaType,
        storageMessageId: msg.message_id,
      };

      const storageSet = {
        parts: updatedParts,
        part: firstPart.label || "",
        telegramFileId: firstPart.telegramFileId,
        telegramMediaType: firstPart.telegramMediaType,
        storageMessageId: firstPart.storageMessageId,
        ...(parsed.country ? { country: parsed.country } : {}),
        ...(parsed.language ? { language: parsed.language } : {}),
        ...(parsed.genre ? { genre: parsed.genre } : {}),
        ...(parsed.downloadUrl ? { downloadUrl: parsed.downloadUrl } : {}),
      };
      if (parsed.title) {
        storageSet.title = parsed.title;
      }

      await Movie.findOneAndUpdate(
        { code: parsed.code },
        {
          $set: storageSet,
          $setOnInsert: {
            code: parsed.code,
            ...(!parsed.title ? { title: `Kino #${parsed.code}` } : {}),
            downloads: 0,
          },
        },
        { upsert: true, new: true }
      );

      console.log(
        `Ombor (@${chatUsername}) fayl uladi: #${parsed.code} (qismi: ${partLabel || "yo'q"}, jami fayllar: ${updatedParts.length})`
      );
      return;
    }

    if (isCatalogChannel) {
      let photoFileId = "";
      let photoUrl = parsed.imageUrl || "";

      if (hasPhoto) {
        const bestPhoto = msg.photo[msg.photo.length - 1];
        photoFileId = bestPhoto.file_id;
        try {
          photoUrl = await bot.getFileLink(bestPhoto.file_id);
        } catch (photoErr) {
          console.error("Rasm havolasini olishda xato:", photoErr.message);
        }
      }

      const existing = await Movie.findOne({ code: parsed.code });
      const hasStorageParts =
        existing && Array.isArray(existing.parts) && existing.parts.length > 0;

      const catalogSet = {
        ...(!hasStorageParts ? { part: parsed.hasExplicitPart ? parsed.part : "" } : {}),
        ...(parsed.country ? { country: parsed.country } : {}),
        ...(parsed.genre ? { genre: parsed.genre } : {}),
        ...(parsed.language ? { language: parsed.language } : {}),
        ...(parsed.playerUrl ? { playerUrl: parsed.playerUrl } : {}),
        ...(parsed.downloadUrl ? { downloadUrl: parsed.downloadUrl } : {}),
        ...(photoFileId ? { telegramPhotoFileId: photoFileId } : {}),
        ...(photoUrl ? { imageUrl: photoUrl } : {}),
        ...(text ? { rawText: text } : {}),
        telegramMessageId: msg.message_id,
        channelUsername: chatUsername,
      };
      if (parsed.title) {
        catalogSet.title = parsed.title;
      }

      await Movie.findOneAndUpdate(
        { code: parsed.code },
        {
          $set: catalogSet,
          $setOnInsert: {
            code: parsed.code,
            ...(!parsed.title ? { title: `Kino #${parsed.code}` } : {}),
            downloads: 0,
          },
        },
        { upsert: true, new: true }
      );

      console.log(
        `Katalog (@${chatUsername}) yangilandi: #${parsed.code} (rasm: ${photoFileId ? "Telegram photo" : photoUrl ? "URL" : "yo'q"})`
      );
    }
  } catch (err) {
    console.error("Kanal postini saqlashda xato:", err);
  }
});

bot.on("deleted_channel_post", async (msg) => {
  try {
    const chatUsername = (msg.chat?.username || "").toLowerCase();
    const isCatalogChannel = TARGET_CHANNEL && chatUsername === TARGET_CHANNEL;
    const isStorageChannel = STORAGE_CHANNEL && chatUsername === STORAGE_CHANNEL;
    if (!isCatalogChannel && !isStorageChannel) return;

    const messageIds = Array.isArray(msg.message_ids)
      ? msg.message_ids
      : msg.message_id
      ? [msg.message_id]
      : [];

    if (messageIds.length === 0) return;

    if (isStorageChannel) {
      const affectedMovies = await Movie.find({
        $or: [
          { storageMessageId: { $in: messageIds } },
          { "parts.storageMessageId": { $in: messageIds } },
        ],
      });

      for (const m of affectedMovies) {
        const remainingParts = (m.parts || []).filter(
          (p) => !messageIds.includes(p.storageMessageId)
        );
        const first = remainingParts[0];

        await Movie.updateOne(
          { _id: m._id },
          {
            $set: {
              parts: remainingParts,
              telegramFileId: first ? first.telegramFileId : "",
              telegramMediaType: first ? first.telegramMediaType : "",
              storageMessageId: first ? first.storageMessageId : null,
              part: first ? first.label || "" : "",
            },
          }
        );
      }

      console.log(
        `Ombor (@${chatUsername}) dan video o'chirildi (ID: ${messageIds.join(", ")})`
      );
      return;
    }

    if (isCatalogChannel) {
      const deleted = await Movie.deleteMany({
        telegramMessageId: { $in: messageIds },
      });
      console.log(
        `Katalog (@${chatUsername}) dan post o'chirildi (ID: ${messageIds.join(", ")}), o'chirilgan: ${deleted.deletedCount}`
      );
    }
  } catch (err) {
    console.error("O'chirilgan kanal postini bazadan o'chirishda xato:", err);
  }
});

bot.onText(/\/start(?:\s+(.+))?/, async (msg, match) => {
  pendingDeleteByChat.delete(msg.chat.id);
  const chatId = msg.chat.id;
  const userId = msg.from?.id;
  const param = (match?.[1] || "").trim();

  const allowed = await ensureSubscribed(chatId, userId, param);
  if (!allowed) return;

  if (!param) {
    return bot.sendMessage(
      chatId,
      `🎬 Kino Portal (@${BOT_USERNAME}) botiga xush kelibsiz!\n\nMavjud buyruqlar:\n/start [kod] — kod bo'yicha kino olish\n/list — so'nggi kinolar ro'yxati\n/top — eng ko'p yuklab olingan kinolar\n/random — tasodifiy kino\n/delete [kod] — kinoni o'chirish\n/help — yordam`,
      { reply_markup: { inline_keyboard: [getWebSearchButtonRow()] } }
    );
  }
  await sendMovieToUser(chatId, param, userId);
});

bot.onText(/\/help/, async (msg) => {
  return bot.sendMessage(
    msg.chat.id,
    `📌 <b>Mavjud buyruqlar:</b>\n\n` +
      `• <code>/start</code> — botni boshlash\n` +
      `• <code>/start 11</code> — 11 kodli kinoni olish\n` +
      `• <code>/list</code> — bazadagi oxirgi kinolar\n` +
      `• <code>/top</code> — eng ko'p yuklab olingan top kinolar\n` +
      `• <code>/random</code> — tasodifiy kino tanlash\n` +
      `• <code>/delete 11</code> — 11 kodli kinoni o'chirish (parol so'raladi)\n` +
      `• Yoki shunchaki kino kodini yuboring (masalan: <code>11</code>).`,
    {
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [getWebSearchButtonRow()] },
    }
  );
});

bot.onText(/\/list/, async (msg) => {
  const movies = await Movie.find({
    $or: [
      { telegramFileId: { $nin: ["", null] } },
      { "parts.0": { $exists: true } },
    ],
  })
    .sort({ createdAt: -1 })
    .limit(15);
  if (!movies.length) {
    return bot.sendMessage(
      msg.chat.id,
      "📭 Bazada hozircha videosi mavjud kinolar yo'q."
    );
  }
  const text = movies
    .map((m) => {
      const partsList = getMoviePartsList(m);
      const partInfo =
        partsList.length > 1
          ? ` (${partsList.length} qism)`
          : m.part
          ? ` (${m.part})`
          : "";
      return `• <code>${m.code}</code> — <b>${m.title}</b>${partInfo} — 📥 ${m.downloads || 0}`;
    })
    .join("\n");
  return bot.sendMessage(msg.chat.id, `🎬 <b>So'nggi kinolar:</b>\n\n${text}`, {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [getWebSearchButtonRow()] },
  });
});

bot.onText(/\/top/, async (msg) => {
  try {
    const topMovies = await Movie.find({
      $or: [
        { telegramFileId: { $nin: ["", null] } },
        { "parts.0": { $exists: true } },
      ],
    })
      .sort({ downloads: -1, createdAt: -1 })
      .limit(10);

    if (!topMovies.length) {
      return bot.sendMessage(
        msg.chat.id,
        "📭 Bazada hozircha top kinolar yo'q."
      );
    }

    const lines = topMovies.map((m, i) => {
      const partsList = getMoviePartsList(m);
      const partInfo =
        partsList.length > 1
          ? ` (${partsList.length} qism)`
          : m.part
          ? ` (${m.part})`
          : "";
      return `${i + 1}. <code>${m.code}</code> — <b>${m.title}</b>${partInfo} — 📥 <b>${m.downloads || 0}</b>`;
    });

    return bot.sendMessage(
      msg.chat.id,
      `🔥 <b>Eng ko'p yuklab olingan top kinolar:</b>\n\n${lines.join("\n")}\n\n` +
        `Kinoni olish uchun kodini yuboring (masalan: <code>${topMovies[0].code}</code>).`,
      {
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [getWebSearchButtonRow()] },
      }
    );
  } catch (err) {
    console.error("/top buyrug'ida xato:", err);
    return bot.sendMessage(
      msg.chat.id,
      "❌ Top kinolar ro'yxatini olishda xatolik yuz berdi."
    );
  }
});

bot.onText(/\/random/, async (msg) => {
  try {
    const chatId = msg.chat.id;
    const userId = msg.from?.id;

    if (userId) {
      const allowed = await ensureSubscribed(chatId, userId, "");
      if (!allowed) return;
    }

    const randomDocs = await Movie.aggregate([
      {
        $match: {
          $or: [
            { telegramFileId: { $nin: ["", null] } },
            { "parts.0": { $exists: true } },
          ],
        },
      },
      { $sample: { size: 1 } },
    ]);

    const picked = randomDocs?.[0];
    if (!picked?.code) {
      return bot.sendMessage(
        chatId,
        "📭 Bazada hozircha tasodifiy tanlash uchun videosi bor kinolar yo'q."
      );
    }

    await sendMovieToUser(chatId, String(picked.code), userId);
  } catch (err) {
    console.error("/random buyrug'ida xato:", err);
    return bot.sendMessage(
      chatId,
      "❌ Tasodifiy kinoni tanlashda xatolik yuz berdi."
    );
  }
});

bot.onText(/\/delete(?:\s+(.+))?/, async (msg, match) => {
  const code = (match?.[1] || "").replace(/^#/, "").trim();
  return bot.sendMessage(msg.chat.id, startDeleteFlow(msg.chat.id, code));
});

bot.on("message", async (msg) => {
  if (!msg.text || msg.text.startsWith("/")) return;

  if (pendingDeleteByChat.has(msg.chat.id)) {
    await handlePendingDeleteInput(msg.chat.id, msg.text);
    return;
  }

  await sendMovieToUser(msg.chat.id, msg.text, msg.from?.id);
});

function isValidDeletePassword(req) {
  const provided = String(
    req.query?.password || req.body?.password || req.headers["x-delete-password"] || ""
  ).trim();
  return provided === DELETE_PASSWORD;
}

app.get("/", (req, res) => {
  res.json({ status: "ok", service: "Kino Portal API", bot: `@${BOT_USERNAME}` });
});

app.get("/api/movies/:code/image", async (req, res) => {
  try {
    const code = req.params.code.replace(/^#/, "").trim();
    const movie = await Movie.findOne({ code });
    if (!movie) return res.status(404).json({ error: "Kino topilmadi" });

    let freshUrl = "";
    if (movie.telegramPhotoFileId) {
      try {
        freshUrl = await bot.getFileLink(movie.telegramPhotoFileId);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);
        const imgResponse = await fetch(freshUrl, { signal: controller.signal });
        clearTimeout(timeout);

        if (imgResponse.ok) {
          const contentType =
            imgResponse.headers.get("content-type") || "image/jpeg";
          const buffer = Buffer.from(await imgResponse.arrayBuffer());
          res.set("Content-Type", contentType);
          res.set("Cache-Control", "public, max-age=300");
          return res.send(buffer);
        }
      } catch (fetchErr) {
        console.warn(
          "Rasmni proxy orqali olishda vaqtinchalik xato, redirect qilinadi:",
          fetchErr.message
        );
      }
    }

    const fallbackUrl = freshUrl || movie.imageUrl;
    if (fallbackUrl) {
      return res.redirect(fallbackUrl);
    }

    return res.status(404).json({ error: "Rasm topilmadi" });
  } catch (err) {
    console.error("Rasmni uzatishda xato:", err.message);
    res.status(500).json({ error: "Rasmni yuklashda xato" });
  }
});

app.get("/api/movies", async (req, res) => {
  try {
    const q = (req.query.q || "").trim();
    const filter = q
      ? {
          $or: [
            { code: new RegExp(q, "i") },
            { title: new RegExp(q, "i") },
            { part: new RegExp(q, "i") },
            { genre: new RegExp(q, "i") },
          ],
        }
      : {};

    const movies = await Movie.find(filter).sort({ createdAt: -1 }).limit(100);
    res.json(movies);
  } catch (err) {
    res.status(500).json({ error: "Kinolarni olishda xato" });
  }
});

app.get("/api/movies/delete/:code", async (req, res) => {
  try {
    if (!isValidDeletePassword(req)) {
      return res.status(401).json({ error: "Noto'g'ri parol" });
    }
    const code = req.params.code.replace(/^#/, "").trim();
    const deleted = await Movie.findOneAndDelete({ code });
    if (!deleted) {
      return res.status(404).json({ error: `#${code} kodli kino topilmadi` });
    }
    res.json({ deleted: true, code, title: deleted.title });
  } catch (err) {
    res.status(500).json({ error: "Kinoni o'chirishda xato" });
  }
});

app.get("/api/movies/:code", async (req, res) => {
  try {
    const movie = await Movie.findOne({ code: req.params.code });
    if (!movie) return res.status(404).json({ error: "Topilmadi" });
    res.json(movie);
  } catch (err) {
    res.status(500).json({ error: "Server xatosi" });
  }
});

app.delete("/api/movies/:code", async (req, res) => {
  try {
    if (!isValidDeletePassword(req)) {
      return res.status(401).json({ error: "Noto'g'ri parol" });
    }
    const deleted = await Movie.findOneAndDelete({ code: req.params.code });
    if (!deleted) {
      return res.status(404).json({ error: "Bunday kodli kino topilmadi" });
    }
    res.json({ deleted: true, code: req.params.code });
  } catch (err) {
    res.status(500).json({ error: "Kinoni o'chirishda xato" });
  }
});

app.listen(PORT, async () => {
  console.log(`Server ${PORT}-portda ishga tushdi`);
  await startBotSafely();
});
