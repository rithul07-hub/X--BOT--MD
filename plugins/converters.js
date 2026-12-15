const {
  Sparky,
  isPublic,
  api,
  handleMediaUpload,
  extractViewOnce,
  hasViewOnceContent,
  recoverViewOnceFromStore,
  downloadMedia,
} = require("../lib");
const {
  getString,
  AudioData,
  parseAudioData,
  convertToMp3,
  getBuffer,
  getJson,
  audioToBlackVideo,
  webpToMp4,
  rotateMedia,
  trimMedia,
  audioSlow,
  audioSpeed,
  audioBass,
  audioBlow,
  audioDeep,
  audioEarrape,
  audioFast,
  audioFat,
  audioNightcore,
  audioReverse,
  audioSquirrel,
  detectMediaKind,
  downloadTargetMedia,
  aiTTS,
  AI_TTS_VOICES,
} = require("./pluginsCore");
const googleTTS = require("google-tts-api");
const config = require("../config.js");

const lang = getString("converters");

Sparky(
  {
    name: "url",
    fromMe: true,
    desc: "",
    category: "converters",
  },
  async ({ m }) => {
    if (!m.quoted) return m.reply("Reply to an Image/Video/Audio");
    try {
      await m.react("⏫");
      const mediaBuffer = await m.quoted.download();
      const mediaUrl = await handleMediaUpload(mediaBuffer);
      await m.react("✅");
      m.reply(mediaUrl);
    } catch (error) {
      await m.react("❌");
      m.reply(error);
    }
  }
);

Sparky(
  {
    name: "trt",
    fromMe: true,
    desc: "Translate text to a given language",
    category: "tools",
  },
  async ({ m, args }) => {
    try {
      if (!args) return await m.reply("Reply to any text with lang\nEg : trt ml");
      const trtxt = m.quoted?.text;
      if (!trtxt) return await m.reply("Reply to any text with lang\nEg : trt ml");
      const trt = await api.translate(trtxt, args);
      if (!trt?.result) return await m.reply("Translation failed.");
      return m.reply(`${trt.result}`);
    } catch (e) {
      console.error(e);
    }
  }
);

Sparky(
  {
    name: "vv",
    alias: ["👀👀"],
    fromMe: true,
    category: "converters",
    desc: "Resends the view Once message",
  },
  async ({ m, client, args }) => {
    if (!m.quoted) return await m.reply("Not a view once msg!");

    const rawQuoted = m.quoted.rawMessage || m.quoted.message;
    let vv = extractViewOnce(rawQuoted);

    if (!vv && m.quoted.isViewOnce && m.quoted.message) {
      const innerKeys = ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "extendedTextMessage", "conversation"];
      const foundType = innerKeys.find((k) => m.quoted.message[k] !== undefined);
      if (foundType) {
        const isText = foundType === "extendedTextMessage" || foundType === "conversation";
        const cleanedNode =
          typeof m.quoted.message[foundType] === "object"
            ? { ...m.quoted.message[foundType] }
            : m.quoted.message[foundType];
        if (cleanedNode && typeof cleanedNode === "object") delete cleanedNode.viewOnce;
        vv = {
          type: foundType,
          isText,
          text: isText ? (typeof cleanedNode === "string" ? cleanedNode : cleanedNode?.text || "") : undefined,
          message: { ...m.quoted.message, [foundType]: cleanedNode },
        };
      }
    }

    const quotedId = m.quoted.key?.id || m.quoted.stanzaId;
    if (!vv && quotedId) {
      const recovered = await recoverViewOnceFromStore(quotedId);
      if (recovered?.vv) vv = recovered.vv;
    }

    if (!vv) return await m.reply("Not a view once msg!");

    let targetJid = m.jid;
    const matchArg = (args || "").trim();
    if (matchArg && matchArg.includes("@")) {
      targetJid = matchArg.split(/\s+/)[0];
    }

    try {
      await m.react("⏫").catch(() => { });

      if (vv.isText) {
        let text = vv.text;
        if (!text && quotedId) {
          const recovered = await recoverViewOnceFromStore(quotedId);
          text = recovered?.vv?.text;
        }
        if (!text) {
          await m.react("❌").catch(() => { });
          return await m.reply("WhatsApp quoted this view-once text without content and it was not found in message history.");
        }
        await client.sendMessage(targetJid, { text });
        await m.react("✅").catch(() => { });
        return;
      }

      let sourceMsg = { key: m.quoted.key, message: vv.message };
      let activeVV = vv;

      if (!hasViewOnceContent(vv)) {
        const recovered = await recoverViewOnceFromStore(quotedId);
        if (!recovered?.vv) {
          await m.react("❌").catch(() => { });
          return await m.reply("WhatsApp quoted this view-once message without media details and it was not found in message history. Ensure antiviewonce/Android companion mode is active.");
        }
        activeVV = recovered.vv;
        sourceMsg = { key: recovered.stored?.key || m.quoted.key, message: recovered.vv.message };
      }

      try {
        if (typeof m.forwardMessage === "function") {
          await m.forwardMessage(targetJid, sourceMsg, {
            contextInfo: { isForwarded: false, forwardingScore: 0 },
          });
          await m.react("✅").catch(() => { });
          return;
        }
      } catch (fwdErr) {
        console.warn(".vv forwardMessage failed, falling back to download+send:", fwdErr?.message || fwdErr);
      }

      const buff = (await downloadMedia(activeVV.message)) || (await m.quoted.download().catch(() => null));
      if (!buff || !Buffer.isBuffer(buff) || buff.length === 0) {
        await m.react("❌").catch(() => { });
        return await m.reply("Failed to download view-once media.");
      }

      const mediaNode = activeVV.message[activeVV.type] || {};
      if (activeVV.type === "imageMessage") {
        await client.sendMessage(targetJid, { image: buff, caption: mediaNode.caption || undefined });
      } else if (activeVV.type === "videoMessage") {
        await client.sendMessage(targetJid, {
          video: buff,
          caption: mediaNode.caption || undefined,
          gifPlayback: Boolean(mediaNode.gifPlayback),
        });
      } else if (activeVV.type === "audioMessage") {
        await client.sendMessage(targetJid, {
          audio: buff,
          mimetype: mediaNode.mimetype || "audio/ogg; codecs=opus",
          ptt: mediaNode.ptt !== undefined ? Boolean(mediaNode.ptt) : true,
        });
      } else {
        await client.sendMessage(targetJid, {
          document: buff,
          mimetype: mediaNode.mimetype || "application/octet-stream",
          fileName: mediaNode.fileName || "viewonce_file",
          caption: mediaNode.caption || undefined,
        });
      }
      await m.react("✅").catch(() => { });
    } catch (e) {
      console.error(".vv error:", e?.message || e);
      await m.react("❌").catch(() => { });
      return await m.reply(`Failed to recover view-once message: ${e?.message || "Unknown error"}`);
    }
  }
);

Sparky(
  {
    name: "sticker",
    fromMe: isPublic,
    category: "converters",
    desc: lang.STICKER_DESC || "Converts photo or video to sticker",
    alias: ["s"],
  },
  async ({ m, args }) => {
    const { target, isImage, isVideo, isSticker } = detectMediaKind(m);
    if (!isImage && !isVideo && !isSticker) {
      return await m.reply(lang.STICKER_ALERT || "Reply to a photo or video to convert to sticker!");
    }
    await m.react("⏳");
    try {
      const defaultPack = config.STICKER_DATA ? config.STICKER_DATA.split(";")[0] : "X-BOT-MD";
      const defaultAuthor = config.STICKER_DATA && config.STICKER_DATA.split(";")[1] ? config.STICKER_DATA.split(";")[1] : "ASWIN SPARKY";
      const parts = (args || "").trim() ? (args || "").split(/[;,]/) : [];
      const packName = (parts[0] && parts[0].trim()) || defaultPack;
      const authorName = (parts[1] && parts[1].trim()) || defaultAuthor;
      const mediaBuffer = await downloadTargetMedia(m, target);

      await m.sendMsg(m.jid, mediaBuffer, { packName, authorName, quoted: m }, "sticker");
      return await m.react("✅");
    } catch (err) {
      console.error("Sticker error:", err);
      await m.react("❌");
      return await m.reply("Failed to create sticker: " + err.message);
    }
  }
);

async function buildTaggedMp3(mediaBuffer, args) {
  const rawMp3 = await convertToMp3(mediaBuffer);
  const meta = parseAudioData(args);
  let coverBuf = null;
  if (meta.image) {
    try {
      coverBuf = await getBuffer(meta.image);
    } catch { }
  }
  return await AudioData(rawMp3, {
    title: meta.title,
    body: meta.body,
    image: coverBuf || meta.image,
  });
}

Sparky(
  {
    name: "mp3",
    fromMe: isPublic,
    category: "converters",
    desc: lang.MP3_DESC || "Converts video or audio note to MP3 audio",
    alias: ["tomp3"],
  },
  async ({ m, client, args }) => {
    const { target, isAudio, isVideo } = detectMediaKind(m);
    if (!isAudio && !isVideo) {
      return await m.reply(lang.MP3_ALERT || "Reply to an audio or video message to convert to MP3!");
    }
    await m.react("⏳");
    try {
      const mediaBuffer = await downloadTargetMedia(m, target);
      const taggedMp3 = await buildTaggedMp3(mediaBuffer, args);
      await client.sendMessage(m.jid, { audio: taggedMp3, mimetype: "audio/mpeg" });
      return await m.react("✅");
    } catch (e) {
      console.error("MP3 conversion error:", e);
      await m.react("❌");
      return await m.reply("Failed to convert audio: " + e.message);
    }
  }
);

Sparky(
  {
    name: "take",
    fromMe: isPublic,
    category: "converters",
    desc: lang.TAKE_DESC,
  },
  async ({ m, args, client }) => {
    const { target, isSticker, isAudio, isImage, isVideo } = detectMediaKind(m);
    const isImageOrVideo = isImage || isVideo;
    if (!m.quoted || (!isSticker && !isAudio && !isImageOrVideo)) {
      return m.reply("reply to a sticker/audio");
    }

    await m.react("⏫");
    if (isSticker || isImageOrVideo) {
      args = args || config.STICKER_DATA;
      const parts = args.includes(";") ? args.split(";") : args.split(",");
      const packName = (parts[0] || config.STICKER_DATA.split(";")[0] || "X BOT MD").trim();
      const authorName = (parts[1] || config.STICKER_DATA.split(";")[1] || "ASWIN SPARKY").trim();
      return await m.sendMsg(m.jid, await target.download(), { packName, authorName }, "sticker");
    }
    if (isAudio) {
      const taggedMp3 = await buildTaggedMp3(await target.download(), args);
      await client.sendMessage(m.jid, { audio: taggedMp3, mimetype: "audio/mpeg" });
    }
    await m.react("✅");
  }
);

Sparky(
  {
    name: "photo",
    fromMe: isPublic,
    category: "converters",
    desc: lang.PHOTO_DESC,
  },
  async ({ m }) => {
    if (!m.quoted || !m.quoted.message.stickerMessage || m.quoted.message.stickerMessage.isAnimated) {
      return await m.reply(lang.PHOTO_ALERT);
    }
    await m.react("⏫");
    await m.sendMsg(m.jid, await m.quoted.download(), { quoted: m }, "image");
    return await m.react("✅");
  }
);

async function sendSmartTts(m, client, args, defaultLang = "en") {
  const query = (args || m.quoted?.text || "").trim();
  if (!query) return m.reply("Enter Query!");

  let LANG = defaultLang;
  if (/[ഀ-ൿ]+/.test(query)) LANG = "ml";
  let ttsMessage = query;
  let SPEED = 1.0;
  let VOICE = "coral";

  const langMatch = ttsMessage.match(/\{([a-z]{2})\}/i);
  if (langMatch) {
    LANG = langMatch[1].toLowerCase();
    ttsMessage = ttsMessage.replace(langMatch[0], "");
  }

  const speedMatch = ttsMessage.match(/\{([0-9]+(?:\.[0-9]+)?)\}/);
  if (speedMatch) {
    SPEED = parseFloat(speedMatch[1]) || 1.0;
    ttsMessage = ttsMessage.replace(speedMatch[0], "");
  }

  const voicePattern = new RegExp(`\\{(${AI_TTS_VOICES.join("|")})\\}`, "i");
  const voiceMatch = ttsMessage.match(voicePattern);
  if (voiceMatch) {
    VOICE = voiceMatch[1].toLowerCase();
    ttsMessage = ttsMessage.replace(voiceMatch[0], "");
  }

  if (!langMatch && /^.+:[a-z]{2}$/i.test(ttsMessage.trim())) {
    const idx = ttsMessage.lastIndexOf(":");
    LANG = ttsMessage.slice(idx + 1).trim().toLowerCase();
    ttsMessage = ttsMessage.slice(0, idx);
  }

  const finalText = ttsMessage.trim();
  if (!finalText) return m.reply("Enter Query!");

  const getGoogleTtsAudio = () => {
    const audioUrl = googleTTS.getAudioUrl(finalText, {
      lang: LANG,
      slow: false,
      host: "https://translate.google.com",
    });
    return { url: audioUrl };
  };

  let audio;
  if (LANG === "ml") {
    audio = getGoogleTtsAudio();
  } else {
    try {
      const ttsResult = await aiTTS(finalText, VOICE, SPEED.toFixed(2));
      if (ttsResult && ttsResult.url) {
        audio = { url: ttsResult.url };
      } else {
        throw new Error(ttsResult?.error || "AI TTS failed");
      }
    } catch (err) {
      console.error("AI TTS failed, falling back to google-tts:", err.message);
      audio = getGoogleTtsAudio();
    }
  }

  return await client.sendMessage(
    m.jid,
    { audio, mimetype: "audio/mpeg", ptt: false, fileName: "tts.mp3" },
    { quoted: m }
  );
}

Sparky(
  {
    name: "tts",
    alias: ["aitts"],
    fromMe: isPublic,
    category: "converters",
    desc: "Text to speech (AI voices & multi-language)",
  },
  async ({ m, client, args }) => sendSmartTts(m, client, args, "en")
);

Sparky(
  {
    name: "say",
    fromMe: isPublic,
    category: "converters",
    desc: "text to speech",
  },
  async ({ m, client, args }) => sendSmartTts(m, client, args, "en")
);

Sparky(
  {
    name: "mp4",
    fromMe: isPublic,
    category: "converters",
    desc: "Converts sticker or media to MP4 video",
  },
  async ({ m }) => {
    if (!m.quoted || !(m.quoted.message.stickerMessage || m.quoted.message.videoMessage)) {
      return await m.reply("Reply to a sticker or video message!");
    }
    try {
      await m.react("⏳");
      const buffer = await m.quoted.download();
      const mp4Buffer = await webpToMp4(buffer);
      await m.sendMsg(m.jid, mp4Buffer, { quoted: m }, "video");
      return await m.react("✅");
    } catch (e) {
      console.error("MP4 conversion error:", e);
      await m.react("❌");
      return await m.reply("Failed to convert to MP4 video.");
    }
  }
);

Sparky(
  {
    name: "gif",
    fromMe: isPublic,
    category: "converters",
    desc: "Converts sticker or video to animated GIF",
  },
  async ({ m }) => {
    if (!m.quoted || !(m.quoted.message.stickerMessage || m.quoted.message.videoMessage)) {
      return await m.reply("Reply to a sticker or video message!");
    }
    try {
      await m.react("⏳");
      const buffer = await m.quoted.download();
      const videoBuffer = m.quoted.message.stickerMessage ? await webpToMp4(buffer) : buffer;
      await m.sendMsg(m.jid, videoBuffer, { gifPlayback: true, quoted: m }, "video");
      return await m.react("✅");
    } catch (e) {
      console.error("GIF conversion error:", e);
      await m.react("❌");
      return await m.reply("Failed to convert to GIF.");
    }
  }
);

async function sendAudioToBlackVideo({ m }) {
  const { target, isAudio } = detectMediaKind(m);
  if (!isAudio) return await m.reply("Reply to an audio message!");
  try {
    await m.react("⏳");
    const audioBuffer = await downloadTargetMedia(m, target);
    const videoBuffer = await audioToBlackVideo(audioBuffer);
    await m.sendMsg(m.jid, videoBuffer, { quoted: m }, "video");
    return await m.react("✅");
  } catch (e) {
    console.error("Black video conversion error:", e);
    await m.react("❌");
    return await m.reply("Failed to convert audio to black video: " + e.message);
  }
}

Sparky({ name: "black", fromMe: isPublic, category: "converters", desc: "Converts audio to video with black background" }, sendAudioToBlackVideo);
Sparky({ name: "mixify", fromMe: isPublic, category: "converters", desc: "Mixes audio into a video with black background" }, sendAudioToBlackVideo);

Sparky(
  {
    name: "rotate",
    fromMe: isPublic,
    category: "converters",
    desc: "Rotate image or video in any direction (left, right, vertical, horizontal, 90, 180, 270)",
  },
  async ({ m, args }) => {
    const { target, isImage, isSticker, isVideo } = detectMediaKind(m);
    if (!isImage && !isSticker && !isVideo) {
      return await m.reply("Reply to an image or video!\nExample: .rotate left, right, vertical, horizontal, 90, 180");
    }
    let option = (args || "").trim().toLowerCase() || "right";
    if (option === "90") option = "right";
    else if (option === "180") option = "vertical";
    else if (option === "270") option = "left";

    if (!["left", "right", "vertical", "horizontal"].includes(option)) {
      return await m.reply("Please specify rotation direction: left, right, vertical, or horizontal\nExample: .rotate right");
    }
    try {
      await m.react("⏳");
      const ext = isVideo ? "mp4" : "jpg";
      const mediaBuffer = await downloadTargetMedia(m, target);
      const rotated = await rotateMedia(mediaBuffer, option, ext);
      await m.sendMsg(m.jid, rotated, { quoted: m }, isVideo ? "video" : "image");
      return await m.react("✅");
    } catch (e) {
      console.error("Rotate error:", e);
      await m.react("❌");
      return await m.reply("Failed to rotate media: " + e.message);
    }
  }
);

Sparky(
  {
    name: "trim",
    fromMe: isPublic,
    category: "converters",
    desc: "Trim audio or video by duration (start,end or start;end)",
  },
  async ({ m, args }) => {
    const { target, isAudio, isVideo } = detectMediaKind(m);
    if (!isAudio && !isVideo) {
      return await m.reply("Reply to an audio or video!\nExample: .trim 1.0,3.0");
    }
    const parts = String(args || "").trim().split(/[;,]/).map((s) => s.trim());
    if (parts.length !== 2 || parts.some((s) => !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(s))) {
      return await m.reply("Provide start and end seconds. Example: .trim 0,30 or .trim 0;30");
    }
    const [start, end] = parts.map(Number);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
      return await m.reply("End must be greater than start, and start cannot be negative.");
    }
    try {
      await m.react("⏳");
      const ext = isVideo ? "mp4" : "mp3";
      const mediaBuffer = await downloadTargetMedia(m, target);
      const trimmed = await trimMedia(mediaBuffer, String(start), String(end), ext);
      await m.sendMsg(m.jid, trimmed, { quoted: m, ...(isVideo ? {} : { mimetype: "audio/mpeg" }) }, isVideo ? "video" : "audio");
      return await m.react("✅");
    } catch (e) {
      console.error("Trim error:", e);
      await m.react("❌");
      return await m.reply("Failed to trim media: " + e.message);
    }
  }
);

const AUDIO_EFFECT_COMMANDS = [
  { name: "slow", alias: ["slowmo", "slow-mo"], desc: "Slows down music & decreases pitch (slowed audio)", fn: audioSlow },
  { name: "speed", desc: "Speeds up music & raises pitch", fn: audioSpeed },
  { name: "bass", desc: "Boosts bass frequencies of an audio", fn: (buf, args) => audioBass(buf, args ? parseInt(args, 10) || 20 : 20), errorMsg: "Failed to boost bass: " },
  { name: "blow", alias: ["blown"], desc: "Applies blown / bit crusher effect to audio", fn: audioBlow },
  { name: "deep", desc: "Applies deep pitch effect to audio", fn: audioDeep },
  { name: "rep", alias: ["earrape"], desc: "Increases volume / earrape effect", fn: audioEarrape },
  { name: "fast", desc: "Speeds up audio tempo", fn: audioFast },
  { name: "fat", desc: "Applies fat audio filter", fn: audioFat },
  { name: "nightcore", desc: "Applies nightcore pitch and tempo effect", fn: audioNightcore },
  { name: "reverse", desc: "Reverses the audio clip", fn: audioReverse },
  { name: "squirrel", desc: "High pitched squirrel / chipmunk effect", fn: audioSquirrel },
];

for (const effect of AUDIO_EFFECT_COMMANDS) {
  Sparky(
    {
      name: effect.name,
      fromMe: isPublic,
      category: "converters",
      desc: effect.desc,
      ...(effect.alias ? { alias: effect.alias } : {}),
    },
    async ({ m, client, args }) => {
      const { target, isAudio, isVideo } = detectMediaKind(m);
      if (!isAudio && !isVideo) {
        return await m.reply("Reply to an audio or video message!");
      }
      try {
        await m.react("⏳");
        const mediaBuffer = await downloadTargetMedia(m, target);
        const processed = await effect.fn(mediaBuffer, args);
        await client.sendMessage(m.jid, { audio: processed, mimetype: "audio/mpeg" }, { quoted: m });
        return await m.react("✅");
      } catch (e) {
        console.error(`${effect.name} error:`, e);
        await m.react("❌");
        return await m.reply(`${effect.errorMsg || "Failed to process audio: "}${e.message}`);
      }
    }
  );
}
// ============================================================
// FORK CONTRIBUTIONS — document conversion, OCR, audio queue, UPI
// Optional dependencies are loaded only by the commands that use them.
// ============================================================

function quotedMediaNode(m) {
  const message = m.quoted?.message;
  if (!message) return null;
  for (const type of ["imageMessage", "videoMessage", "audioMessage", "documentMessage", "stickerMessage"]) {
    if (message[type]) return { type, node: message[type] };
  }
  return null;
}

const MEDIA_DEFAULT_MIME = {
  imageMessage: "image/jpeg",
  videoMessage: "video/mp4",
  audioMessage: "audio/ogg",
  stickerMessage: "image/webp",
  documentMessage: "application/octet-stream",
};
const MIME_EXTENSIONS = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
  "video/mp4": "mp4", "audio/mpeg": "mp3", "audio/mp4": "m4a",
  "audio/ogg": "ogg", "audio/wav": "wav", "application/pdf": "pdf",
  "application/zip": "zip", "application/octet-stream": "bin",
};

Sparky({
  name: "doc", fromMe: isPublic, category: "converters",
  desc: "Convert replied media to a document",
}, async ({ m, client, args }) => {
  const media = quotedMediaNode(m);
  if (!media) return await m.reply("Reply to an image, video, audio, sticker or document.");
  try {
    await m.react("☠️");
    const buffer = await m.quoted.download();
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Empty media");
    const mimetype = media.node.mimetype || MEDIA_DEFAULT_MIME[media.type];
    const mime = mimetype.split(";")[0].trim().toLowerCase();
    const ext = MIME_EXTENSIONS[mime] || "bin";
    let filename = String(args || media.node.fileName || "xbotmd").trim()
      .replace(/[\\/\u0000-\u001f\u007f]/g, "_") || "xbotmd";
    if (!/\.[a-z0-9]{1,12}$/i.test(filename)) filename += `.${ext}`;
    await client.sendMessage(m.jid, { document: buffer, mimetype, fileName: filename }, { quoted: m });
    return await m.react("🍻");
  } catch (err) {
    console.error("Document conversion error:", err);
    await m.react("❌").catch(() => {});
    return await m.reply("Failed to convert media to document.");
  }
});

Sparky({
  name: "returnog", fromMe: isPublic, category: "converters",
  desc: "Return document back to original media",
}, async ({ m, client }) => {
  const doc = m.quoted?.message?.documentMessage;
  if (!doc) return await m.reply("Reply to a document message.");
  try {
    await m.react("☠️");
    const buffer = await m.quoted.download();
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Empty document");
    const mime = String(doc.mimetype || "application/octet-stream").split(";")[0].trim().toLowerCase();
    let type = "document";
    if (mime.startsWith("image/")) type = "image";
    else if (mime.startsWith("video/")) type = "video";
    else if (mime.startsWith("audio/")) type = "audio";
    if (type === "document") {
      await client.sendMessage(m.jid, { document: buffer, mimetype: mime, fileName: doc.fileName || "xbotmd" }, { quoted: m });
    } else {
      await m.sendMsg(m.jid, buffer, { mimetype: mime, quoted: m }, type);
    }
    return await m.react("🍻");
  } catch (err) {
    console.error("Restore media error:", err);
    await m.react("❌").catch(() => {});
    return await m.reply("Error restoring media.");
  }
});

function formatOcrText(input) {
  return String(input || "").replace(/\r/g, "").replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n").replace(/([a-z])\n([a-z])/g, "$1 $2")
    .replace(/[ \t]+([.,!?])/g, "$1").split("\n").map((line) => {
      const l = line.trim();
      return l && l.length < 40 && /^[A-Z0-9\s]+$/.test(l) ? `\n🔹 ${l}\n` : l;
    }).join("\n").trim();
}

Sparky({
  name: "returntext", fromMe: isPublic, category: "ai",
  desc: "Extract formatted text from images (OCR.space with local fallback)",
}, async ({ m, client }) => {
  const media = quotedMediaNode(m);
  if (media?.type !== "imageMessage") return await m.reply("Reply to an image.");
  try {
    await m.react("☠️");
    const buffer = await m.quoted.download();
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Empty image");
    let text = "";
    // Use external OCR only if explicitly configured by the bot operator.
    // Otherwise, keep the image local via Tesseract.
    if (process.env.OCR_SPACE_API_KEY) {
      try {
        const mime = media.node.mimetype || "image/jpeg";
        const body = new URLSearchParams({
          base64Image: `data:${mime};base64,${buffer.toString("base64")}`,
          language: "eng", isOverlayRequired: "false",
        });
        const res = await fetch("https://api.ocr.space/parse/image", {
          method: "POST", headers: { apikey: process.env.OCR_SPACE_API_KEY },
          body, signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) throw new Error(`OCR HTTP ${res.status}`);
        const data = await res.json();
        text = (data.ParsedResults || []).map((r) => r.ParsedText || "").join("\n");
      } catch (err) { console.warn("OCR.space failed; using local OCR:", err.message); }
    }
    if (!text.trim()) {
      const Tesseract = require("tesseract.js");
      const { data } = await Tesseract.recognize(buffer, "eng");
      text = data.text || "";
    }
    const cleanText = formatOcrText(text);
    if (!cleanText) {
      await m.react("❌");
      return await m.reply("No text found.");
    }
    if (cleanText.length > 4000) {
      await client.sendMessage(m.jid, {
        document: Buffer.from(cleanText, "utf8"), mimetype: "text/plain", fileName: "ocr.txt",
      }, { quoted: m });
    } else {
      await m.reply(`➤ RESULT:\n\n${cleanText}`);
    }
    return await m.react("🍻");
  } catch (err) {
    console.error("OCR error:", err);
    await m.react("❌").catch(() => {});
    return await m.reply(err.code === "MODULE_NOT_FOUND" ? "OCR dependency missing. Install tesseract.js." : "Error extracting text.");
  }
});

// In-memory audio queues, isolated per chat. No database dependency.
const audioQueue = new Map();
const mergingChats = new Set();
const MAX_QUEUE_TRACKS = 10;
const MAX_QUEUE_BYTES = 32 * 1024 * 1024;

Sparky({
  name: "addmp3", fromMe: true, category: "converters",
  desc: "Add audio to merge queue",
}, async ({ m }) => {
  const { target, isAudio } = detectMediaKind(m);
  if (!isAudio) return await m.reply("Reply to an audio.");
  if (mergingChats.has(m.jid)) return await m.reply("A merge is already running in this chat.");
  try {
    await m.react("☠️");
    const buffer = await downloadTargetMedia(m, target);
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Empty audio");
    if (mergingChats.has(m.jid)) return await m.reply("A merge is already running in this chat.");
    const queue = audioQueue.get(m.jid) || [];
    if (queue.length >= MAX_QUEUE_TRACKS || queue.reduce((n, b) => n + b.length, 0) + buffer.length > MAX_QUEUE_BYTES) {
      await m.react("❌");
      return await m.reply("Queue limit reached (10 tracks or 32 MB per chat).");
    }
    queue.push(buffer);
    audioQueue.set(m.jid, queue);
    await m.react("🍻");
    return await m.reply(`➤ Added to queue (${queue.length})`);
  } catch (err) {
    console.error("Audio queue error:", err);
    await m.react("❌").catch(() => {});
    return await m.reply("Failed to add audio.");
  }
});

Sparky({
  name: "showmp3", fromMe: true, category: "converters", desc: "Show audio queue",
}, async ({ m }) => {
  const queue = audioQueue.get(m.jid) || [];
  if (!queue.length) return await m.reply("➤ Queue empty");
  return await m.reply("╭━━━〔 audio queue 〕━━>\n┃\n" + queue.map((_, i) => `┃• track ${i + 1}`).join("\n") + "\n╰━━━━━━━━━━━━━>");
});

function getMergeFfmpeg() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try {
    const bundled = require("ffmpeg-static");
    if (typeof bundled === "string" && bundled) return bundled;
  } catch (_) { /* use system ffmpeg */ }
  return "ffmpeg";
}

async function mergeQueuedAudio(queue) {
  const fs = require("node:fs/promises");
  const os = require("node:os");
  const path = require("node:path");
  const { execFile } = require("node:child_process");
  const run = require("node:util").promisify(execFile);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "xbot-audio-"));
  try {
    const inputs = [];
    for (let i = 0; i < queue.length; i++) {
      const filename = path.join(directory, `track-${i}.input`);
      await fs.writeFile(filename, queue[i]);
      inputs.push("-i", filename);
    }
    const normalized = queue.map((_, i) => `[${i}:a:0]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`).join(";");
    const concat = queue.map((_, i) => `[a${i}]`).join("") + `concat=n=${queue.length}:v=0:a=1[out]`;
    const output = path.join(directory, "merged.mp3");
    await run(getMergeFfmpeg(), ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", ...inputs,
      "-filter_complex", `${normalized};${concat}`, "-map", "[out]", "-c:a", "libmp3lame", "-b:a", "128k", output],
      { timeout: 180000, maxBuffer: 1024 * 1024 });
    return await fs.readFile(output);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

Sparky({
  name: "mergemp3", fromMe: true, category: "converters", desc: "Merge all queued audios",
}, async ({ m }) => {
  const queue = audioQueue.get(m.jid);
  if (!queue || queue.length < 2) return await m.reply("Need at least 2 audios.");
  if (mergingChats.has(m.jid)) return await m.reply("A merge is already running in this chat.");
  mergingChats.add(m.jid);
  try {
    await m.react("☠️");
    const merged = await mergeQueuedAudio(queue);
    await m.sendMsg(m.jid, merged, { mimetype: "audio/mpeg", quoted: m }, "audio");
    audioQueue.delete(m.jid);
    return await m.react("🍻");
  } catch (err) {
    console.error("Merge audio error:", err);
    await m.react("❌").catch(() => {});
    return await m.reply(err.code === "ENOENT" ? "FFmpeg not found. Install FFmpeg or set FFMPEG_PATH." : "Merge failed. Your queue has been retained.");
  } finally {
    mergingChats.delete(m.jid);
  }
});

Sparky({
  name: "clearmp3", fromMe: true, category: "converters", desc: "Clear audio queue",
}, async ({ m }) => {
  if (mergingChats.has(m.jid)) return await m.reply("A merge is already running in this chat.");
  audioQueue.delete(m.jid);
  return await m.reply("➤ Queue cleared");
});

function parseUpiAmount(value) {
  const raw = String(value || "").trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  return Number.isFinite(amount) && amount > 0 && Number.isSafeInteger(Math.round(amount * 100)) ? amount.toFixed(2) : null;
}
function validUpiId(value) {
  return /^[a-z0-9._-]+@[a-z0-9][a-z0-9.-]*$/i.test(value);
}
function buildUpiLink(amount, upiId, payeeName) {
  return `upi://pay?pa=${encodeURIComponent(upiId)}${payeeName ? `&pn=${encodeURIComponent(payeeName)}` : ""}&am=${amount}&cu=INR`;
}

Sparky({
  name: "returnqr", fromMe: isPublic, category: "converters", desc: "Generate a UPI payment QR",
}, async ({ m, client, args }) => {
  const amount = parseUpiAmount(args);
  if (!amount) return await m.reply("Enter a valid positive amount. Example: returnqr 250");
  const upiId = String(process.env.UPI_ID || "thejus0644p-1@oksbi").trim();
  const payeeName = String(process.env.UPI_PAYEE_NAME || "Thejus").trim();
  if (!validUpiId(upiId)) return await m.reply("Invalid configured UPI ID.");
  try {
    const QRCode = require("qrcode");
    const qr = await QRCode.toBuffer(buildUpiLink(amount, upiId, payeeName), { type: "png", width: 512, margin: 4, errorCorrectionLevel: "M" });
    return await client.sendMessage(m.jid, { image: qr, caption: `💳 Scan to pay ₹${amount}\nPayee: ${payeeName}\nUPI ID: ${upiId}` }, { quoted: m });
  } catch (err) {
    console.error("UPI QR error:", err);
    return await m.reply(err.code === "MODULE_NOT_FOUND" ? "QR dependency missing. Install qrcode." : "Failed to generate payment QR.");
  }
});

Sparky({
  name: "sendinr", fromMe: isPublic, category: "converters", desc: "Generate UPI payment intent link",
}, async ({ m, args }) => {
  const parts = String(args || "").split(",").map((x) => x.trim());
  if (parts.length !== 2) return await m.reply("Usage: sendinr amount,upiid\nExample: sendinr 250,test@okaxis");
  const amount = parseUpiAmount(parts[0]);
  const upiId = parts[1];
  if (!amount) return await m.reply("Enter a valid positive amount.");
  if (!validUpiId(upiId)) return await m.reply("Please provide a valid UPI ID.");
  const intent = buildUpiLink(amount, upiId);
  return await m.reply(`💳 *UPI Payment Request*\n\n💰 Amount: ₹${amount}\n🏦 UPI ID: ${upiId}\n\nVerify the recipient in your UPI app before paying:\n\n${intent}`);
});
