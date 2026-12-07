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
const TARGET_CHANNEL = (process.env.CHANNEL_USERNAME || "kino_portal_uz").replace(/^@/, "").toLowerCase();

mongoose
  .connect(MONGO_URI)
  .then(() => console.log("MongoDB ulandi"))
  .catch((err) => console.error("MongoDB xatosi:", err));

const movieSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true },
    country: { type: String, default: "" },
    genre: { type: String, default: "" },
    language: { type: String, default: "" },
    playerUrl: { type: String, default: "" },
    downloadUrl: { type: String, default: "" },
    imageUrl: { type: String, default: "" },
    telegramFileId: { type: String, default: "" },
    rawText: { type: String, default: "" },
    telegramMessageId: { type: Number },
    channelUsername: { type: String },
  },
  { timestamps: true }
);

const Movie = mongoose.model("Movie", movieSchema);

// Har bir kanal uchun o'chirish kodi kutilayotgan holat
const pendingDeleteByChat = new Map();

function parseMoviePost(text = "") {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const data = {
    code: "",
    title: "",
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
    }
  }

  if (!data.downloadUrl) {
    const tgMatch = text.match(/https?:\/\/t\.me\/\S+/i);
    if (tgMatch) data.downloadUrl = tgMatch[0];
  }

  return data;
}

const bot = new TelegramBot(BOT_TOKEN, { polling: true });

async function sendMovieToUser(chatId, codeInput) {
  const code = codeInput.replace(/^#/, "").trim();
  const movie = await Movie.findOne({ code });

  if (!movie) {
    return bot.sendMessage(chatId, `❌ #${code} kodli kino topilmadi.`);
  }

  const caption =
    `🎬 <b>${movie.title}</b>\n` +
    `🔢 Kodi: <code>${movie.code}</code>\n` +
    `🎭 Janri: ${movie.genre || "-"}\n` +
    `🗣 Tili: ${movie.language || "-"}` +
    (movie.country ? `\n🌍 Davlati: ${movie.country}` : "") +
    (movie.playerUrl ? `\n\n🎥 Online ko‘rish: ${movie.playerUrl}` : "");

  if (movie.telegramFileId) {
    return bot.sendVideo(chatId, movie.telegramFileId, {
      caption,
      parse_mode: "HTML",
    });
  }

  if (movie.imageUrl) {
    return bot.sendPhoto(chatId, movie.imageUrl, {
      caption,
      parse_mode: "HTML",
    });
  }

  return bot.sendMessage(chatId, caption, { parse_mode: "HTML" });
}

bot.on("channel_post", async (msg) => {
  try {
    const chatId = msg.chat?.id;
    const chatUsername = (msg.chat?.username || "").toLowerCase();
    if (TARGET_CHANNEL && chatUsername !== TARGET_CHANNEL) return;

    const text = (msg.text || msg.caption || "").trim();
    if (!text) return;

    // 1. Darhol kod bilan: "O'chirish: 110" yoki "Ochirish: #110"
    const directDeleteMatch = text.match(/^(?:o['’`]?chirish|delete)\s*:\s*#?(\S+)/i);
    if (directDeleteMatch) {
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

    // 2. Faqat "O'chirish" deb yuborilsa -> kod so'rash
    if (/^(?:o['’`]?chirish|delete)\s*:?\s*$/i.test(text)) {
      pendingDeleteByChat.set(chatId, Date.now());
      await bot.sendMessage(
        chatId,
        "🗑 O'chirmoqchi bo'lgan kino kodini kiriting (masalan: 111):"
      );
      return;
    }

    // 3. Agar oldin "O'chirish" so'ralgan bo'lsa, keyingi xabardagi kodni o'chirish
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

    // 4. Oddiy kino postini parse qilish va saqlash
    const parsed = parseMoviePost(text);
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

    const fileId = msg.video?.file_id || msg.document?.file_id || "";

    await Movie.findOneAndUpdate(
      { code: parsed.code },
      {
        ...parsed,
        imageUrl: photoUrl,
        ...(fileId ? { telegramFileId: fileId } : {}),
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
    if (TARGET_CHANNEL && chatUsername && chatUsername !== TARGET_CHANNEL) return;

    const messageIds = Array.isArray(msg.message_ids)
      ? msg.message_ids
      : msg.message_id
      ? [msg.message_id]
      : [];

    if (messageIds.length === 0) return;

    const result = await Movie.deleteMany({
      telegramMessageId: { $in: messageIds },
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
      `🎬 Kino Portal (@${BOT_USERNAME}) botiga xush kelibsiz! Kino kodini yuboring (masalan: 101).`
    );
  }
  await sendMovieToUser(msg.chat.id, param);
});

bot.on("message", async (msg) => {
  if (!msg.text || msg.text.startsWith("/")) return;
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
