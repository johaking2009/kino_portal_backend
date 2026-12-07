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
const TARGET_CHANNEL = (process.env.CHANNEL_USERNAME || "kino_portal_uz")
  .replace(/^@/, "")
  .toLowerCase();
const STORAGE_CHANNEL = (
  process.env.STORAGE_CHANNEL_USERNAME || "kino_portal_joylash"
)
  .replace(/^@/, "")
  .toLowerCase();

mongoose
  .connect(MONGO_URI)
  .then(() => console.log("MongoDB ulandi"))
  .catch((err) => console.error("MongoDB xatosi:", err));

const movieSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true },
    part: { type: String, default: "" },
    country: { type: String, default: "" },
    genre: { type: String, default: "" },
    language: { type: String, default: "" },
    playerUrl: { type: String, default: "" },
    downloadUrl: { type: String, default: "" },
    imageUrl: { type: String, default: "" },
    telegramFileId: { type: String, default: "" },
    telegramMediaType: { type: String, default: "" },
    storageMessageId: { type: Number },
    rawText: { type: String, default: "" },
    telegramMessageId: { type: Number },
    channelUsername: { type: String },
  },
  { timestamps: true }
);

const Movie = mongoose.model("Movie", movieSchema);

// Har bir chat/kanal uchun o'chirish kodi kutilayotgan holat
const pendingDeleteByChat = new Map();

function parseMoviePost(text = "") {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const data = {
    code: "",
    title: "",
    part: "",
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
      lower.startsWith("seriyasi:") ||
      lower.startsWith("seriya:")
    ) {
      data.part = clean.split(":").slice(1).join(":").trim();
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
      /qism|seriya/i.test(clean)
    ) {
      data.part = clean.split(":").slice(1).join(":").trim();
    }
  }

  if (!data.part) {
    const partMatch = text.match(/(\d+\s*-\s*qism|\d+\s*-?\s*qism)/i);
    if (partMatch) data.part = partMatch[1].trim();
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

const bot = new TelegramBot(BOT_TOKEN, { polling: true });

// "/" bosilganda bot menyusida ko'rinadigan buyruqlar ro'yxati
bot
  .setMyCommands([
    { command: "start", description: "Botni ishga tushirish yoki kod bilan kino olish" },
    { command: "help", description: "Mavjud buyruqlar va foydalanish qo'llanmasi" },
    { command: "list", description: "Oxirgi qo'shilgan kinolar ro'yxati" },
    { command: "delete", description: "Kod bo'yicha kinoni o'chirish (masalan: /delete 111)" },
  ])
  .then(() => console.log("Bot buyruqlari ro'yxati o'rnatildi"))
  .catch((err) => console.error("Buyruqlarni o'rnatishda xato:", err.message));

async function sendMovieToUser(chatId, codeInput) {
  try {
    const code = codeInput.replace(/^#/, "").trim();
    const movie = await Movie.findOne({ code });

    if (!movie) {
      return await bot.sendMessage(chatId, `❌ #${code} kodli kino topilmadi.`);
    }

    const caption =
      `🎬 <b>${movie.title}</b>\n` +
      (movie.part ? `🎞 Qismi: ${movie.part}\n` : "") +
      `🔢 Kodi: <code>${movie.code}</code>\n` +
      `🎭 Janri: ${movie.genre || "-"}\n` +
      `🗣 Tili: ${movie.language || "-"}` +
      (movie.country ? `\n🌍 Davlati: ${movie.country}` : "") +
      (movie.playerUrl ? `\n\n🎥 Online ko‘rish: ${movie.playerUrl}` : "");

    if (movie.telegramFileId) {
      try {
        if (movie.telegramMediaType === "document") {
          return await bot.sendDocument(chatId, movie.telegramFileId, {
            caption,
            parse_mode: "HTML",
          });
        }
        return await bot.sendVideo(chatId, movie.telegramFileId, {
          caption,
          parse_mode: "HTML",
        });
      } catch (mediaErr) {
        console.error(
          "Media yuborishda xato, zaxira usulga o'tilmoqda:",
          mediaErr.message
        );
        try {
          return await bot.sendDocument(chatId, movie.telegramFileId, {
            caption,
            parse_mode: "HTML",
          });
        } catch (docErr) {
          console.error("Document yuborishda ham xato:", docErr.message);
          return await bot.sendMessage(
            chatId,
            `${caption}\n\n⚠️ Video faylni yuborishda vaqtinchalik xato yuz berdi.`,
            { parse_mode: "HTML" }
          );
        }
      }
    }

    if (movie.imageUrl) {
      try {
        return await bot.sendPhoto(chatId, movie.imageUrl, {
          caption,
          parse_mode: "HTML",
        });
      } catch (photoErr) {
        console.error("Rasm URL yuborishda xato:", photoErr.message);
      }
    }

    return await bot.sendMessage(chatId, caption, { parse_mode: "HTML" });
  } catch (err) {
    console.error("sendMovieToUser xatosi:", err);
    return await bot.sendMessage(
      chatId,
      "❌ Kinoni yuborishda xatolik yuz berdi."
    );
  }
}

bot.on("channel_post", async (msg) => {
  try {
    const chatId = msg.chat?.id;
    const chatUsername = (msg.chat?.username || "").toLowerCase();

    const isMainChannel = TARGET_CHANNEL && chatUsername === TARGET_CHANNEL;
    const isStorageChannel = STORAGE_CHANNEL && chatUsername === STORAGE_CHANNEL;

    if (!isMainChannel && !isStorageChannel) return;

    const text = (msg.text || msg.caption || "").trim();
    const mediaId = msg.video?.file_id || msg.document?.file_id || "";
    const mediaType = msg.video?.file_id
      ? "video"
      : msg.document?.file_id
      ? "document"
      : "";

    if (!text && !mediaId) return;

    // 1. Darhol kod bilan: "O'chirish: 110" yoki "/delete 110"
    const directDeleteMatch = text.match(
      /^(?:\/delete|o['’`]?chirish|delete)\s*:?\s*#?(\S+)/i
    );
    if (directDeleteMatch && directDeleteMatch[1]) {
      const targetCode = directDeleteMatch[1].trim();
      const deleted = await Movie.findOneAndDelete({ code: targetCode });
      pendingDeleteByChat.delete(chatId);
      await bot.sendMessage(
        chatId,
        deleted
          ? `✅ #${targetCode} (${deleted.title}) bazadan va saytdan o'chirildi.`
          : `❌ #${targetCode} kodli kino bazada topilmadi.`
      );
      return;
    }

    // 2. Faqat "O'chirish" yoki "/delete" deb yuborilsa -> kod so'rash
    if (/^(?:\/delete|o['’`]?chirish|delete)\s*:?\s*$/i.test(text)) {
      pendingDeleteByChat.set(chatId, Date.now());
      await bot.sendMessage(
        chatId,
        "🗑 O'chirmoqchi bo'lgan kino kodini kiriting (masalan: 111):"
      );
      return;
    }

    // 3. Oldin "O'chirish" so'ralgan bo'lsa, keyingi xabardagi kodni o'chirish
    if (pendingDeleteByChat.has(chatId)) {
      const cleanCode = text.replace(/^#/, "").trim();
      pendingDeleteByChat.delete(chatId);
      const deleted = await Movie.findOneAndDelete({ code: cleanCode });
      await bot.sendMessage(
        chatId,
        deleted
          ? `✅ #${cleanCode} (${deleted.title}) bazadan va saytdan o'chirildi.`
          : `❌ #${cleanCode} kodli kino bazada topilmadi.`
      );
      return;
    }

    const parsed = parseMoviePost(text);

    // @kino_portal_joylash kanalidan kelgan to'liq video yoki faylni kodga ulash
    if (isStorageChannel && mediaId && parsed.code) {
      await Movie.findOneAndUpdate(
        { code: parsed.code },
        {
          $set: {
            telegramFileId: mediaId,
            telegramMediaType: mediaType,
            storageMessageId: msg.message_id,
            ...(parsed.title ? { title: parsed.title } : {}),
            ...(parsed.part ? { part: parsed.part } : {}),
            ...(parsed.language ? { language: parsed.language } : {}),
            ...(parsed.genre ? { genre: parsed.genre } : {}),
          },
          $setOnInsert: {
            code: parsed.code,
            title: parsed.title || `Kino #${parsed.code}`,
          },
        },
        { upsert: true, new: true }
      );
      console.log(`Video/fayl ulandi: #${parsed.code} (${mediaType})`);
      return;
    }

    // 4. Oddiy kino postini parse qilish va saqlash
    if (!parsed.code || !parsed.title) return;

    let photoUrl = parsed.imageUrl || "";
    if (!photoUrl && Array.isArray(msg.photo) && msg.photo.length > 0) {
      const bestPhoto = msg.photo[msg.photo.length - 1];
      try {
        photoUrl = await bot.getFileLink(bestPhoto.file_id);
      } catch (photoErr) {
        console.error("Rasm havolasini olishda xato:", photoErr.message);
      }
    }

    await Movie.findOneAndUpdate(
      { code: parsed.code },
      {
        ...parsed,
        imageUrl: photoUrl,
        ...(mediaId ? { telegramFileId: mediaId, telegramMediaType: mediaType } : {}),
        rawText: text,
        telegramMessageId: msg.message_id,
        channelUsername: chatUsername,
      },
      { upsert: true, new: true }
    );

    console.log(`Baza yangilandi: #${parsed.code} - ${parsed.title}`);
  } catch (err) {
    console.error("Kanal postini saqlashda xato:", err);
  }
});

bot.on("deleted_channel_post", async (msg) => {
  try {
    const chatUsername = (msg.chat?.username || "").toLowerCase();
    const isAllowed =
      !chatUsername ||
      (TARGET_CHANNEL && chatUsername === TARGET_CHANNEL) ||
      (STORAGE_CHANNEL && chatUsername === STORAGE_CHANNEL);
    if (!isAllowed) return;

    const messageIds = Array.isArray(msg.message_ids)
      ? msg.message_ids
      : msg.message_id
      ? [msg.message_id]
      : [];

    if (messageIds.length === 0) return;

    const result = await Movie.deleteMany({
      $or: [
        { telegramMessageId: { $in: messageIds } },
        { storageMessageId: { $in: messageIds } },
      ],
    });

    console.log(
      `Kanaldan o'chirildi (ID: ${messageIds.join(", ")}), bazadan o'chirilgan soni: ${result.deletedCount}`
    );
  } catch (err) {
    console.error("O'chirilgan kanal postini bazadan o'chirishda xato:", err);
  }
});

bot.onText(/\/start(?:\s+(.+))?/, async (msg, match) => {
  const param = (match?.[1] || "").trim();
  if (!param) {
    return bot.sendMessage(
      msg.chat.id,
      `🎬 Kino Portal (@${BOT_USERNAME}) botiga xush kelibsiz!\n\nMavjud buyruqlar:\n/start [kod] — kod bo'yicha kino olish\n/list — so'nggi kinolar ro'yxati\n/delete [kod] — kinoni o'chirish\n/help — yordam`
    );
  }
  await sendMovieToUser(msg.chat.id, param);
});

bot.onText(/\/help/, async (msg) => {
  return bot.sendMessage(
    msg.chat.id,
    `📌 <b>Mavjud buyruqlar:</b>\n\n` +
      `• <code>/start</code> — botni boshlash\n` +
      `• <code>/start 111</code> — 111 kodli kinoni olish\n` +
      `• <code>/list</code> — bazadagi oxirgi kinolar\n` +
      `• <code>/delete 111</code> — 111 kodli kinoni o'chirish\n` +
      `• Yoki shunchaki kino kodini yuboring (masalan: <code>111</code>).`,
    { parse_mode: "HTML" }
  );
});

bot.onText(/\/list/, async (msg) => {
  const movies = await Movie.find({}).sort({ createdAt: -1 }).limit(15);
  if (!movies.length) {
    return bot.sendMessage(msg.chat.id, "📭 Bazada hozircha kinolar yo'q.");
  }
  const text = movies
    .map((m) => `• <code>${m.code}</code> — <b>${m.title}</b>${m.part ? ` (${m.part})` : ""}`)
    .join("\n");
  return bot.sendMessage(msg.chat.id, `🎬 <b>So'nggi kinolar:</b>\n\n${text}`, {
    parse_mode: "HTML",
  });
});

bot.onText(/\/delete(?:\s+(.+))?/, async (msg, match) => {
  const code = (match?.[1] || "").replace(/^#/, "").trim();
  if (!code) {
    pendingDeleteByChat.set(msg.chat.id, Date.now());
    return bot.sendMessage(
      msg.chat.id,
      "🗑 O'chirmoqchi bo'lgan kino kodini kiriting (masalan: 111):"
    );
  }
  const deleted = await Movie.findOneAndDelete({ code });
  return bot.sendMessage(
    msg.chat.id,
    deleted
      ? `✅ #${code} (${deleted.title}) bazadan va saytdan o'chirildi.`
      : `❌ #${code} kodli kino bazada topilmadi.`
  );
});

bot.on("message", async (msg) => {
  if (!msg.text || msg.text.startsWith("/")) return;

  if (pendingDeleteByChat.has(msg.chat.id)) {
    const code = msg.text.replace(/^#/, "").trim();
    pendingDeleteByChat.delete(msg.chat.id);
    const deleted = await Movie.findOneAndDelete({ code });
    return bot.sendMessage(
      msg.chat.id,
      deleted
        ? `✅ #${code} (${deleted.title}) bazadan va saytdan o'chirildi.`
        : `❌ #${code} kodli kino bazada topilmadi.`
    );
  }

  await sendMovieToUser(msg.chat.id, msg.text);
});

app.get("/", (req, res) => {
  res.json({ status: "ok", service: "Kino Portal API", bot: `@${BOT_USERNAME}` });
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
    const deleted = await Movie.findOneAndDelete({ code: req.params.code });
    if (!deleted) {
      return res.status(404).json({ error: "Bunday kodli kino topilmadi" });
    }
    res.json({ deleted: true, code: req.params.code });
  } catch (err) {
    res.status(500).json({ error: "Kinoni o'chirishda xato" });
  }
});

app.listen(PORT, () => {
  console.log(`Server ${PORT}-portda ishga tushdi`);
});
