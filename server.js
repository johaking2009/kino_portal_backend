require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const TelegramBot = require("node-telegram-bot-api");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI || "mongodb+srv://jbekmurodov377_db_user:maktab009@cluster0.bqyaf3p.mongodb.net/kino_portal?retryWrites=true&w=majority";
const BOT_TOKEN = process.env.BOT_TOKEN || "9021359919:AAHqWigU0GYK8rJoP_LJwuei3XsIUw78sak";
const BOT_USERNAME = (process.env.BOT_USERNAME || "Kino_portali_bot").replace(/^@/, "");
const TARGET_CHANNEL = (process.env.CHANNEL_USERNAME || "bekmurodov_blog").replace(/^@/, "").toLowerCase();
  .replace(/^@/, "")
  .toLowerCase();

if (!MONGO_URI || !BOT_TOKEN) {
  console.error("XATO: MONGO_URI yoki BOT_TOKEN muhit o'zgaruvchisi kiritilmagan!");
  process.exit(1);
}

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
    rawText: { type: String, default: "" },
    telegramMessageId: { type: Number },
    channelUsername: { type: String },
  },
  { timestamps: true }
);

const Movie = mongoose.model("Movie", movieSchema);

function parseMoviePost(text = "") {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const data = {
    code: "",
    title: "",
    country: "",
    genre: "",
    language: "",
    playerUrl: "",
    downloadUrl: "",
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
    } else if (lower.startsWith("pleer:") || lower.startsWith("video:") || lower.startsWith("treyler:")) {
      data.playerUrl = clean.split(":").slice(1).join(":").trim();
    } else if (lower.startsWith("yuklab olish:") || lower.startsWith("bot:")) {
      data.downloadUrl = clean.split(":").slice(1).join(":").trim();
    }
  }

  if (!data.downloadUrl) {
    const tgMatch = text.match(/https?:\/\/t\.me\/\S+/i);
    if (tgMatch) data.downloadUrl = tgMatch[0];
  }

  return data;
}

const bot = new TelegramBot(BOT_TOKEN, { polling: true });

bot.on("channel_post", async (msg) => {
  try {
    const chatUsername = (msg.chat?.username || "").toLowerCase();
    if (TARGET_CHANNEL && chatUsername !== TARGET_CHANNEL) return;

    const text = msg.text || msg.caption || "";
    if (!text) return;

    const parsed = parseMoviePost(text);
    if (!parsed.code || !parsed.title) {
      console.log("Kino kodi yoki nomi topilmadi, post o'tkazib yuborildi.");
      return;
    }

    await Movie.findOneAndUpdate(
      { code: parsed.code },
      {
        ...parsed,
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

bot.onText(/\/start(?:\s+(.+))?/, async (msg, match) => {
  const param = (match?.[1] || "").trim();
  if (!param) {
    return bot.sendMessage(
      msg.chat.id,
      `🎬 Kino Portal (@${BOT_USERNAME}) botiga xush kelibsiz! Kino kodini yuboring (masalan: 101).`
    );
  }

  const movie = await Movie.findOne({ code: param });
  if (!movie) {
    return bot.sendMessage(msg.chat.id, `❌ #${param} kodli kino topilmadi.`);
  }

  bot.sendMessage(
    msg.chat.id,
    `🎬 <b>${movie.title}</b>\n🔢 Kodi: <code>${movie.code}</code>\n🎭 Janri: ${movie.genre || "-"}\n🗣 Tili: ${movie.language || "-"}\n\n${movie.playerUrl ? `🎥 Ko‘rish: ${movie.playerUrl}` : ""}`,
    { parse_mode: "HTML" }
  );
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

app.get("/api/movies/:code", async (req, res) => {
  try {
    const movie = await Movie.findOne({ code: req.params.code });
    if (!movie) return res.status(404).json({ error: "Topilmadi" });
    res.json(movie);
  } catch (err) {
    res.status(500).json({ error: "Server xatosi" });
  }
});

app.listen(PORT, () => {
  console.log(`Server ${PORT}-portda ishga tushdi`);
});
