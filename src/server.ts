import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { Queue, QueueEvents } from "bullmq";
import Fastify from "fastify";
import IORedis from "ioredis";
import { PACING_CONFIG } from "./agents/creative-director.js";
import { getArchetype, listArchetypes } from "./config/archetype-registry.js";
import { PLATFORMS } from "./config/platforms.js";
import { DirectorScore } from "./schema/director-score.js";
import type { SearchProviderKey } from "./schema/providers.js";

const REDIS_URL = process.env["REDIS_URL"] ?? "redis://localhost:6379";
const PORT = Number(process.env["PORT"] ?? 3000);
const HOST = process.env["HOST"] ?? "0.0.0.0";
const JOBS_DIR = process.env["JOBS_DIR"] ?? path.join(process.cwd(), "jobs");
const MAX_JOBS = process.env["MAX_JOBS"] ? Number(process.env["MAX_JOBS"]) : 0;
const WEB_DIST = path.join(process.cwd(), "web", "dist");

// Ensure jobs directory exists
fs.mkdirSync(JOBS_DIR, { recursive: true });

/** Validate job ID to prevent path traversal — must be alphanumeric/hyphen/underscore only */
function isValidJobId(id: string): boolean {
  return /^[\w-]+$/.test(id);
}

const redis = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
const queue = new Queue("openreels", { connection: redis });
const queueEvents = new QueueEvents("openreels", { connection: redis.duplicate() });

const app = Fastify({ logger: true, bodyLimit: 15 * 1024 * 1024 });

await app.register(cors, { origin: true });

// Serve job artifacts from the jobs directory
await app.register(fastifyStatic, {
  root: JOBS_DIR,
  prefix: "/api/v1/jobs/",
  serve: false, // we handle serving manually for path traversal protection
});

// --- Health check ---
app.get("/api/v1/health", async () => {
  let redisOk = false;
  try {
    await redis.ping();
    redisOk = true;
  } catch {}

  const jobsDirStats = fs.statSync(JOBS_DIR, { throwIfNoEntry: false });

  return {
    status: redisOk ? "healthy" : "degraded",
    redis: redisOk ? "connected" : "disconnected",
    jobsDir: jobsDirStats ? "exists" : "missing",
    keys: {
      ANTHROPIC_API_KEY: !!process.env["ANTHROPIC_API_KEY"],
      OPENAI_API_KEY: !!process.env["OPENAI_API_KEY"],
      GOOGLE_API_KEY: !!process.env["GOOGLE_API_KEY"],
      ELEVENLABS_API_KEY: !!process.env["ELEVENLABS_API_KEY"],
      INWORLD_TTS_API_KEY: !!process.env["INWORLD_TTS_API_KEY"],
      PEXELS_API_KEY: !!process.env["PEXELS_API_KEY"],
      PIXABAY_API_KEY: !!process.env["PIXABAY_API_KEY"],
    },
  };
});

// --- Aggregate stats ---
app.get("/api/v1/stats", async () => {
  if (!fs.existsSync(JOBS_DIR)) {
    return { totalJobs: 0, completedJobs: 0, failedJobs: 0, activeJobs: 0, totalCost: 0 };
  }

  let totalJobs = 0;
  let completedJobs = 0;
  let failedJobs = 0;
  let activeJobs = 0;
  let totalCost = 0;

  const dirs = fs.readdirSync(JOBS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  await Promise.all(
    dirs.map(async (d) => {
      const metaPath = path.join(JOBS_DIR, d.name, "meta.json");
      try {
        const raw = await fs.promises.readFile(metaPath, "utf-8");
        const meta = JSON.parse(raw);
        totalJobs++;
        if (meta.status === "completed") {
          completedJobs++;
          const cost = meta.actualCost?.totalCost ?? meta.costEstimate?.totalCost ?? 0;
          totalCost += cost;
        } else if (meta.status === "failed" || meta.status === "cancelled") {
          failedJobs++;
        } else if (meta.status === "running" || meta.status === "queued") {
          activeJobs++;
        }
      } catch {}
    }),
  );

  return {
    totalJobs,
    completedJobs,
    failedJobs,
    activeJobs,
    totalCost: Math.round(totalCost * 100) / 100,
  };
});

// --- Archetypes ---
app.get("/api/v1/archetypes", async () => {
  const names = listArchetypes();
  return names.map((name) => {
    const config = getArchetype(name);
    return {
      name,
      captionStyle: config.captionStyle,
      artStyle: config.artStyle,
      mood: config.mood,
      colorPalette: config.colorPalette,
      visualColorPalette: config.visualColorPalette,
      scenePacing: config.scenePacing,
      motionIntensity: config.motionIntensity,
    };
  });
});

// --- Platforms ---
app.get("/api/v1/platforms", async () => {
  return Object.entries(PLATFORMS).map(([name, config]) => ({
    name,
    width: config.width,
    height: config.height,
    fps: config.fps,
    maxDurationSeconds: config.maxDurationSeconds,
  }));
});

// --- Providers list ---
app.get("/api/v1/providers", async () => ({
  llm: [
    { key: "anthropic", label: "Anthropic (Claude)" },
    { key: "openai", label: "OpenAI (GPT)" },
    { key: "gemini", label: "Google Gemini" },
    { key: "openrouter", label: "OpenRouter" },
    { key: "openai-compatible", label: "Custom (OpenAI-compatible)" },
  ],
  search: [
    { key: "native", label: "Native (provider built-in)" },
    { key: "tavily", label: "Tavily" },
    { key: "none", label: "None (parametric knowledge)" },
  ],
  tts: [
    { key: "elevenlabs", label: "ElevenLabs" },
    { key: "inworld", label: "Inworld" },
    { key: "kokoro", label: "Kokoro (Local)" },
    { key: "gemini-tts", label: "Gemini TTS" },
    { key: "openai-tts", label: "OpenAI TTS" },
  ],
  image: [
    { key: "gemini", label: "Google Gemini" },
    { key: "openai", label: "OpenAI (GPT Image)" },
  ],
  video: [
    { key: "gemini", label: "Google Veo" },
    { key: "fal", label: "fal.ai (Kling, Wan, etc.)" },
  ],
}));

// --- Private character reference library ---
// Files live on Railway's persistent /app/jobs volume and are never served as static assets.
const CHARACTER_REFS_DIR = path.join(JOBS_DIR, "_character_refs");
fs.mkdirSync(CHARACTER_REFS_DIR, { recursive: true });
const CHARACTER_REF_TOKEN = process.env["CHARACTER_REF_ADMIN_TOKEN"] ?? "";
const ALLOWED_CHARACTERS = new Set(["tamim", "marita", "ali"]);
const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

function authorizedCharacterRequest(request: { headers: Record<string, unknown> }): boolean {
  const supplied = request.headers["x-character-admin-token"];
  if (!CHARACTER_REF_TOKEN || typeof supplied !== "string") return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(CHARACTER_REF_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

app.get("/api/v1/character-references", async (request, reply) => {
  if (!authorizedCharacterRequest(request)) return reply.status(401).send({ error: "Unauthorized" });
  const items = await Promise.all([...ALLOWED_CHARACTERS].map(async (character) => {
    const metaPath = path.join(CHARACTER_REFS_DIR, character, "meta.json");
    try {
      const meta = JSON.parse(await fs.promises.readFile(metaPath, "utf-8"));
      return { character, uploaded: true, filename: meta.filename, contentType: meta.contentType, updatedAt: meta.updatedAt };
    } catch {
      return { character, uploaded: false };
    }
  }));
  return { items, storage: "private-persistent-volume" };
});

app.post<{ Body: { character: string; filename: string; contentType: string; dataBase64: string } }>(
  "/api/v1/character-references",
  async (request, reply) => {
    if (!authorizedCharacterRequest(request)) return reply.status(401).send({ error: "Unauthorized" });
    const { character, filename, contentType, dataBase64 } = request.body ?? {};
    if (!ALLOWED_CHARACTERS.has(character)) return reply.status(400).send({ error: "Unknown character" });
    if (!ALLOWED_IMAGE_TYPES[contentType]) return reply.status(415).send({ error: "Only JPEG, PNG, and WebP images are allowed" });
    if (typeof filename !== "string" || filename.length > 160 || typeof dataBase64 !== "string") {
      return reply.status(400).send({ error: "Invalid image payload" });
    }
    const cleanBase64 = dataBase64.replace(/^data:[^;]+;base64,/, "");
    if (cleanBase64.length > 12 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleanBase64)) {
      return reply.status(413).send({ error: "Image too large or invalid base64" });
    }
    const bytes = Buffer.from(cleanBase64, "base64");
    if (!bytes.length || bytes.length > 9 * 1024 * 1024) return reply.status(413).send({ error: "Image must be smaller than 9 MB" });
    // Verify file signatures; do not trust the browser-provided MIME type alone.
    const validSignature =
      (contentType === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
      (contentType === "image/png" && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) ||
      (contentType === "image/webp" && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP");
    if (!validSignature) return reply.status(400).send({ error: "Image signature does not match its file type" });
    const dir = path.join(CHARACTER_REFS_DIR, character);
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    const ext = ALLOWED_IMAGE_TYPES[contentType]!;
    const target = path.join(dir, "reference" + ext);
    await fs.promises.writeFile(target, bytes, { mode: 0o600 });
    const meta = { character, filename: path.basename(filename), contentType, sizeBytes: bytes.length, updatedAt: new Date().toISOString() };
    await fs.promises.writeFile(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2), { mode: 0o600 });
    return reply.status(201).send({ ok: true, character, sizeBytes: bytes.length, storage: "private-persistent-volume" });
  },
);

// --- Free, deterministic Alanoo Kids storyboard planner (no external AI calls) ---
app.get("/api/v1/free-plans/five-senses", async () => {
  const scenes = [
    { number: 1, sense: "Sight", character: "Tamim", seconds: 8, line: "I can see beautiful colors with my eyes!", visual: "Tamim points to colorful flowers and butterflies in the same magical garden.", sfx: ["gentle garden ambience", "butterfly wings", "soft sparkle"] },
    { number: 2, sense: "Hearing", character: "Marita", seconds: 8, line: "I hear the birds singing with my ears!", visual: "Marita cups one hand behind her ear while birds sing on a nearby branch.", sfx: ["clear birdsong", "leaves rustling", "soft breeze"] },
    { number: 3, sense: "Smell", character: "Ali", seconds: 8, line: "I smell a lovely flower with my nose!", visual: "Ali gently smells a flower as its petals move in a light breeze.", sfx: ["soft breeze", "flower and leaf rustle"] },
    { number: 4, sense: "Taste", character: "Tamim", seconds: 8, line: "Yum! This strawberry tastes sweet!", visual: "Tamim takes a small bite of a clean red strawberry and smiles.", sfx: ["gentle bite", "happy sparkle"] },
    { number: 5, sense: "Touch", character: "Tamim, Marita and Ali", seconds: 8, line: "We feel the world with our skin! Five senses, five ways to explore!", visual: "All three friends gently touch tree bark, then smile toward the camera.", sfx: ["fingers brushing bark", "soft magical chime", "gentle clap"] }
  ];
  const identityLock = "Use the privately stored approved Alanoo Kids reference images. Preserve exact facial identity, hairstyle, glasses, age appearance, body proportions and original clothing. Never substitute, blend, redesign or beautify the children. Keep one consistent magical garden, lighting and color palette. No music, no watermark, no generated lettering.";
  const formats = ["9:16", "16:9"].map(ratio => ({
    ratio,
    scenes: scenes.map(scene => ({
      ...scene,
      imagePrompt: "Cinematic 3D educational cartoon for children. " + scene.visual + " " + identityLock + (ratio === "9:16" ? " Compose vertically in 9:16; keep full character safely inside frame with subtitle-safe space." : " Compose horizontally in 16:9; keep all characters and actions fully inside frame with subtitle-safe space."),
      motionPrompt: "8-second gentle cinematic motion. " + scene.visual + " Natural blinking and restrained gestures; slow camera push-in; maintain exact character identity and clothing; no morphing or face changes.",
      audio: { language: "American English", delivery: "slow, clear, child-friendly", dialogue: scene.line, soundEffects: scene.sfx, music: "none" }
    }))
  }));
  return {
    project: "Alanoo Kids — The Amazing Five Senses",
    mode: "free-planning-only",
    externalAIRequests: 0,
    durationSeconds: 40,
    sceneCount: 5,
    sceneDurationSeconds: 8,
    language: "American English",
    identityLock,
    formats,
    note: "This is a planning manifest only. It does not generate images, audio or video and incurs no AI provider charges."
  };
});

// --- Google Flow-ready shot pack: one independent clip per prompt, no storyboard grids ---
app.get("/api/v1/free-plans/five-senses/google-flow", async () => {
  const continuity = "ALANOO KIDS CONTINUITY: Use the uploaded approved character reference for the named child only. Preserve that child's exact face, hairstyle, glasses, age appearance, body proportions and original clothes. Do not invent, replace, merge or redesign characters. Premium cinematic 3D children's animation, warm natural lighting, expressive but subtle acting, clean family-friendly composition. No captions, no subtitles, no logos, no watermark, no music. Generate only this single shot; never create a collage, storyboard, contact sheet, split screen or multiple panels.";
  const shots = [
    { id: "FLOW-01", sense: "Sight", seconds: 8, reference: "Tamim", prompt: "A single horizontal 16:9 cinematic shot in a colorful magical garden. Tamim, a five-year-old boy, stands beside vivid flowers and watches a bright blue butterfly flutter past his eyes. He points toward the butterfly with a delighted expression. Show his full body and the butterfly clearly in the same composition. Camera: begin with a gentle wide establishing view, then slowly dolly toward a medium shot. Keep the garden location and warm morning light consistent for all following shots.", dialogue: "I can see so many beautiful colors with my eyes!", sfx: "Gentle garden ambience, butterfly wings, soft leaves rustling." },
    { id: "FLOW-02", sense: "Hearing", seconds: 8, reference: "Marita", prompt: "A single horizontal 16:9 cinematic shot in the exact same colorful magical garden and same warm morning light. Marita, a nine-year-old girl, pauses beneath a leafy branch, cups one hand behind her ear and looks up at two small birds singing on the branch. Show Marita clearly in the foreground and the birds visibly singing. Camera: medium eye-level shot, gentle tilt up to the birds and back to her expression. Preserve continuity with the previous garden shot.", dialogue: "I hear the little birds singing!", sfx: "Clear gentle birdsong, leaves rustling, soft breeze." },
    { id: "FLOW-03", sense: "Smell", seconds: 8, reference: "Ali", prompt: "A single horizontal 16:9 cinematic shot in the exact same magical garden, same time of day and lighting. Ali, a fourteen-year-old boy, stands beside a flower patch, gently brings one flower near his nose without picking it, takes a small sniff and smiles because it smells wonderful. Keep Ali's face unobstructed and the flower clearly visible. Camera: medium shot with a subtle slow lateral move, then a brief close view of the flower and his delighted expression. Preserve continuity.", dialogue: "Mmm! This flower smells wonderful!", sfx: "Soft breeze, gentle petals and leaves rustling." },
    { id: "FLOW-04", sense: "Taste", seconds: 8, reference: "Tamim", prompt: "A single horizontal 16:9 cinematic shot at a small picnic table in the exact same magical garden, same warm morning light. Tamim, matching his approved reference exactly, picks up one clean ripe red strawberry, takes one small bite and smiles with delight. Show both the strawberry and Tamim's face clearly. Camera: close view of the strawberry, then a smooth gentle push to Tamim's happy reaction. Child-safe natural action, no exaggerated mouth movement. Preserve continuity.", dialogue: "Yum! This strawberry tastes sweet!", sfx: "Soft strawberry bite, subtle happy chime, quiet garden ambience." },
    { id: "FLOW-05", sense: "Touch", seconds: 8, reference: "Tamim, Marita and Ali", prompt: "A single horizontal 16:9 cinematic group shot beside a large friendly tree in the same magical garden, same warm morning light. Tamim, Marita and Ali, each matching their own approved reference exactly, stand together and gently run their fingertips over the textured tree bark to feel its rough surface. Show all three children clearly with correct relative heights and original clothes; their hands visibly touch the bark. They exchange happy smiles. Camera: medium three-shot with a slow smooth arc around the group. End on their shared smile to create a satisfying conclusion.", dialogue: "We feel the world with our skin. Five senses, five ways to explore!", sfx: "Fingers brushing rough bark, leaves rustling, gentle closing chime." }
  ];
  return {
    project: "Alanoo Kids — The Amazing Five Senses",
    target: "Google Flow",
    mode: "one-shot-at-a-time",
    storyboardGrid: false,
    totalDurationSeconds: 40,
    clipCount: shots.length,
    aspectRatio: "16:9",
    language: "American English",
    globalContinuityInstruction: continuity,
    instructions: [
      "Create each clip separately in Google Flow; do not ask Flow for a 3x3 board or collage.",
      "Attach the named approved character reference image(s) to each shot before generating.",
      "Use the previous clip as a visual reference when Flow supports it, to preserve the same garden and lighting.",
      "Generate one 8-second shot per prompt, then assemble the five clips in order.",
      "Add the dialogue as a separate American-English voice track and the listed sound effects; keep music off.",
      "Review face, clothing, hands, props and scene continuity before accepting each clip."
    ],
    shots: shots.map(shot => ({ ...shot, prompt: continuity + " " + shot.prompt, audioDirection: { dialogue: shot.dialogue, delivery: "American English, child-friendly, clear and unhurried", soundEffects: shot.sfx, music: "none" } })),
    note: "Prompt pack only. It does not call Google Flow or any paid provider and does not generate media."
  };
});

// --- Free local MP4 assembly from privately stored character stills ---
const renderFiveSenses = async (request: any, reply: any) => {
  const plan = [
    { character: "tamim", label: "SIGHT", line: "I can see beautiful colors with my eyes!" },
    { character: "marita", label: "HEARING", line: "I hear the birds singing with my ears!" },
    { character: "ali", label: "SMELL", line: "I smell a lovely flower with my nose!" },
    { character: "tamim", label: "TASTE", line: "Yum! This strawberry tastes sweet!" },
    { character: "tamim", label: "TOUCH", line: "We feel the world with our skin! Five senses, five ways to explore!" }
  ];
  const refs = plan.map((scene) => {
    const dir = path.join(CHARACTER_REFS_DIR, scene.character);
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf-8")) as { contentType?: string };
      const ext = meta.contentType === "image/jpeg" ? ".jpg" : meta.contentType === "image/png" ? ".png" : meta.contentType === "image/webp" ? ".webp" : "";
      const file = path.join(dir, "reference" + ext);
      return ext && fs.existsSync(file) ? file : null;
    } catch { return null; }
  });
  const missing = [...new Set(plan.filter((_, i) => !refs[i]).map(x => x.character))];
  if (missing.length) return reply.status(409).send({ error: "Missing private character references", missing, mode: "no-cost" });
  const outputDir = path.join(JOBS_DIR, "_free_five_senses");
  await fs.promises.mkdir(outputDir, { recursive: true, mode: 0o700 });
  const font = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
  const segments: string[] = [];
  try {
    for (let i = 0; i < plan.length; i++) {
      const scene = plan[i]!;
      const input = refs[i]!;
      const textFile = path.join(outputDir, "caption-" + (i + 1) + ".txt");
      const segment = path.join(outputDir, "scene-" + (i + 1) + ".mp4");
      const speechFile = path.join(outputDir, "voice-" + (i + 1) + ".wav");
      await fs.promises.writeFile(textFile, scene.label + "  |  " + scene.line, { mode: 0o600 });
      // Offline American-English narration; fail clearly if the binary is missing.
      execFileSync("/usr/bin/espeak-ng", ["-v", "en-us+f3", "-s", "138", "-a", "165", "-w", speechFile, scene.line], { stdio:"pipe", timeout:30000 });
      const filters = [
        // Build a full-frame blurred backdrop, foreground character and a
        // labeled motion chain so zoompan receives the composed video stream.
        "split[bg][fg]",
        "[bg]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,boxblur=28:12[backdrop]",
        "[fg]crop=235:445:10:65,scale=520:680:force_original_aspect_ratio=decrease[character]",
        "[backdrop][character]overlay=(W-w)/2:(H-h)/2:shortest=1[composite]",
        "[composite]zoompan=z='min(zoom+0.0012,1.10)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=96:s=1280x720:fps=12[motion]",
        "[motion]drawbox=x=0:y=ih-130:w=iw:h=130:color=black@0.52:t=fill,drawtext=fontfile=" + font + ":textfile=" + textFile + ":fontcolor=white:fontsize=28:x=(w-text_w)/2:y=h-85[vout]",
        "[1:a]apad,atrim=duration=8,volume=1.0[aout]"
      ].join(";");
      execFileSync("ffmpeg", ["-y","-loop","1","-i",input,"-i",speechFile,"-filter_complex",filters,"-map","[vout]","-map","[aout]","-t","8","-r","12","-c:v","libx264","-preset","ultrafast","-crf","27","-threads","2","-c:a","aac","-b:a","96k","-ar","44100","-pix_fmt","yuv420p",segment], { stdio:"pipe", timeout:120000 });
      segments.push(segment);
    }
    const listPath = path.join(outputDir,"concat.txt");
    await fs.promises.writeFile(listPath,segments.map(f => "file '" + f.replace(/'/g,"'\\''") + "'").join("\n"),{mode:0o600});
    const finalPath = path.join(outputDir,"Alanoo-Kids-Five-Senses-40s.mp4");
    execFileSync("ffmpeg",["-y","-f","concat","-safe","0","-i",listPath,"-c","copy","-movflags","+faststart",finalPath],{stdio:"pipe",timeout:120000});
    return { ok:true, mode:"free-local-assembly", video:"/api/v1/free-render/five-senses/download", durationSeconds:40, scenes:5, resolution:"1280x720", fps:12, audio:"offline American-English narration (espeak-ng); no music", note:"Still-image pan/zoom with locally generated narration; no paid API or external AI media generation." };
  } catch (error) {
    request.log.error(error);
    return reply.status(500).send({ error:"Local FFmpeg assembly failed", detail:String(error).slice(0,500), mode:"no-cost" });
  }
};

app.post("/api/v1/free-render/five-senses", renderFiveSenses);
app.get("/api/v1/free-render/five-senses/render", renderFiveSenses);

app.get("/api/v1/free-render/five-senses/status", async () => {
  const file = path.join(JOBS_DIR,"_free_five_senses","Alanoo-Kids-Five-Senses-40s.mp4");
  if (!fs.existsSync(file)) return { ready: false, message: "MP4 file not found on persistent job volume." };
  const stat = await fs.promises.stat(file);
  return { ready: true, filename: "Alanoo-Kids-Five-Senses-40s.mp4", bytes: stat.size, sizeMB: Number((stat.size / 1048576).toFixed(2)), durationSeconds: 40, resolution: "1280x720", fps: 12, audio: "offline American-English narration; no music", download: "/api/v1/free-render/five-senses/download" };
});

app.get("/api/v1/free-render/five-senses/download", async (_request, reply) => {
  const file = path.join(JOBS_DIR,"_free_five_senses","Alanoo-Kids-Five-Senses-40s.mp4");
  if (!fs.existsSync(file)) return reply.status(404).send({error:"Video not rendered yet"});
  return reply.type("video/mp4").header("Content-Disposition",'attachment; filename="Alanoo-Kids-Five-Senses-40s.mp4"').send(fs.createReadStream(file));
});

// --- Job creation ---
interface CreateJobBody {
  topic: string;
  durationSeconds?: number;
  archetype?: string;
  pacing?: string;
  platform?: string;
  dryRun?: boolean;
  noMusic?: boolean;
  noVideo?: boolean;
  direction?: string;
  score?: Record<string, unknown>;
  providers?: {
    llm?: string;
    tts?: string;
    image?: string;
    stock?: string;
    video?: string;
    videoModel?: string;
    music?: string;
    llmModel?: string;
    llmBaseUrl?: string;
    searchProvider?: SearchProviderKey;
  };
  keys?: Record<string, string>;
}

app.post<{ Body: CreateJobBody }>("/api/v1/jobs", async (request, reply) => {
  const { topic, durationSeconds, archetype, pacing, platform, dryRun, noMusic, noVideo, direction, score, providers, keys } =
    request.body ?? {};

  // No-cost mode: fail closed before enqueueing any worker task or external provider call.
  if (process.env["ALLOW_PAID_GENERATION"] !== "true") {
    return reply.status(403).send({
      error: "Generation is disabled in no-cost mode. No external generation request was started.",
      mode: "no-cost",
      generationEnabled: false,
    });
  }

  if (!topic || typeof topic !== "string" || topic.trim().length === 0) {
    return reply.status(400).send({ error: "topic is required" });
  }
  if (topic.trim().length > 500) {
    return reply.status(400).send({ error: "topic must be 500 characters or fewer" });
  }

  // Validate archetype if provided
  if (archetype) {
    try {
      getArchetype(archetype);
    } catch {
      return reply.status(400).send({ error: `Unknown archetype: ${archetype}` });
    }
  }

  // Validate pacing tier if provided
  const validPacingTiers = Object.keys(PACING_CONFIG);
  if (pacing && !validPacingTiers.includes(pacing)) {
    return reply
      .status(400)
      .send({ error: `Unknown pacing tier: ${pacing}. Available: ${validPacingTiers.join(", ")}` });
  }

  // Resolve platform from requested duration before queueing.
  // Never silently route a long-form request to vertical YouTube Shorts.
  if (durationSeconds != null && (!Number.isFinite(durationSeconds) || durationSeconds <= 0)) {
    return reply.status(400).send({ error: "durationSeconds must be a positive number" });
  }
  const resolvedPlatform = platform ?? (durationSeconds != null && durationSeconds > 60 ? "youtube-long" : "youtube");
  const validPlatforms = Object.keys(PLATFORMS);
  if (!validPlatforms.includes(resolvedPlatform)) {
    return reply
      .status(400)
      .send({ error: `Unknown platform: ${resolvedPlatform}. Available: ${validPlatforms.join(", ")}` });
  }
  const platformConfig = PLATFORMS[resolvedPlatform];
  if (durationSeconds != null && durationSeconds > platformConfig.maxDurationSeconds) {
    return reply.status(400).send({
      error: `Requested duration (${durationSeconds}s) exceeds ${resolvedPlatform} maximum (${platformConfig.maxDurationSeconds}s)`,
    });
  }
  if (durationSeconds != null && durationSeconds > 60 && resolvedPlatform !== "youtube-long") {
    return reply.status(400).send({ error: "Long-form videos must use youtube-long (16:9), not a vertical Shorts profile." });
  }

  // Validate direction text size if provided
  if (direction != null) {
    if (typeof direction !== "string") {
      return reply.status(400).send({ error: "direction must be a string" });
    }
    if (Buffer.byteLength(direction, "utf-8") > 10240) {
      return reply.status(400).send({ error: "direction exceeds 10KB limit" });
    }
  }

  // Validate score (DirectorScore) if provided for replay
  let validatedScore: unknown | undefined;
  if (score != null) {
    const result = DirectorScore.safeParse(score);
    if (!result.success) {
      return reply.status(400).send({ error: `Invalid DirectorScore: ${result.error.message}` });
    }
    // Validate archetype exists in the registry (Zod accepts any string, but getArchetype throws for unknown names)
    try {
      getArchetype((result.data as { archetype: string }).archetype);
    } catch {
      return reply.status(400).send({
        error: `Score references unknown archetype: ${(result.data as { archetype: string }).archetype}`,
      });
    }
    validatedScore = result.data;
  }

  const job = await queue.add("render", {
    topic: topic.trim(),
    archetype,
    pacing,
    platform: resolvedPlatform,
    durationSeconds,
    dryRun: dryRun ?? false,
    noMusic: noMusic !== false,
    noVideo: noVideo !== false,
    ...(direction?.trim() ? { direction: direction.trim() } : {}),
    ...(validatedScore ? { score: validatedScore } : {}),
    providers: {
      llm: providers?.llm ?? "anthropic",
      tts: providers?.tts ?? "kokoro",
      image: providers?.image ?? "gemini",
      stock: providers?.stock ?? "pexels",
      video: providers?.video,
      videoModel: providers?.videoModel,
      music: providers?.music ?? "bundled",
      llmModel: providers?.llmModel,
      llmBaseUrl: providers?.llmBaseUrl,
      searchProvider: providers?.searchProvider,
    },
    keys: keys ?? {},
    jobsDir: JOBS_DIR,
  });

  // Create placeholder meta.json so GET /jobs/:id never 404s for a queued job
  const jobDir = path.join(JOBS_DIR, job.id!);
  fs.mkdirSync(jobDir, { recursive: true });
  const placeholderMeta = {
    id: job.id,
    topic: topic.trim(),
    archetype,
    pacing,
    platform: resolvedPlatform,
    durationSeconds,
    status: "queued",
    createdAt: new Date().toISOString(),
    stages: Object.fromEntries(
      ["research", "director", "tts", "visuals", "assembly", "critic"].map((s) => [
        s,
        { status: "pending" },
      ]),
    ),
  };
  fs.writeFileSync(path.join(jobDir, "meta.json"), JSON.stringify(placeholderMeta, null, 2));

  return reply.status(201).send({
    id: job.id,
    topic: topic.trim(),
    archetype,
    status: "queued",
  });
});

// --- Job listing ---
app.get("/api/v1/jobs", async (request) => {
  const { limit = "20", offset = "0" } = request.query as Record<string, string>;
  const limitNum = Math.min(Number(limit) || 20, 100);
  const offsetNum = Number(offset) || 0;

  if (!fs.existsSync(JOBS_DIR)) return { jobs: [], total: 0 };

  const dirents = fs.readdirSync(JOBS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  const entries = await Promise.all(
    dirents.map(async (d) => {
      const metaPath = path.join(JOBS_DIR, d.name, "meta.json");
      try {
        const raw = await fs.promises.readFile(metaPath, "utf-8");
        const meta = JSON.parse(raw);
        return { id: d.name, ...meta };
      } catch {
        return { id: d.name, status: "unknown" };
      }
    }),
  );
  entries.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

  return {
    jobs: entries.slice(offsetNum, offsetNum + limitNum),
    total: entries.length,
  };
});

// --- Job detail ---
app.get<{ Params: { id: string } }>("/api/v1/jobs/:id", async (request, reply) => {
  if (!isValidJobId(request.params.id)) {
    return reply.status(400).send({ error: "Invalid job ID" });
  }
  const jobDir = path.join(JOBS_DIR, request.params.id);
  const metaPath = path.join(jobDir, "meta.json");

  if (!fs.existsSync(metaPath)) {
    return reply.status(404).send({ error: "Job not found" });
  }

  const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
  return meta;
});

// --- Job SSE events ---
app.get<{ Params: { id: string } }>("/api/v1/jobs/:id/events", async (request, reply) => {
  if (!isValidJobId(request.params.id)) {
    return reply.status(400).send({ error: "Invalid job ID" });
  }
  const jobId = request.params.id;

  // Check if job exists in BullMQ
  const jobDir = path.join(JOBS_DIR, jobId);
  const metaPath = path.join(jobDir, "meta.json");
  const job = await queue.getJob(jobId);
  if (!job) {
    // Job may have been cleaned from BullMQ (Redis restart, etc.) — fallback to meta.json
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
        if (
          meta.status === "completed" ||
          meta.status === "failed" ||
          meta.status === "cancelled"
        ) {
          reply.raw.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          });
          reply.raw.write(`event: job:snapshot\ndata: ${JSON.stringify(meta)}\n\n`);
          const terminalEvent = meta.status === "completed" ? "job:completed" : "job:failed";
          reply.raw.write(
            `event: ${terminalEvent}\ndata: ${JSON.stringify({ state: meta.status })}\n\n`,
          );
          reply.raw.end();
          return;
        }
      } catch {}
    }
    return reply.status(404).send({ error: "Job not found" });
  }

  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  // Send current state as snapshot
  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
      reply.raw.write(`event: job:snapshot\ndata: ${JSON.stringify(meta)}\n\n`);
    } catch {}
  }

  // If job is already finished, send completion and close
  const state = await job.getState();
  if (state === "completed" || state === "failed") {
    reply.raw.write(`event: job:${state}\ndata: ${JSON.stringify({ state })}\n\n`);
    reply.raw.end();
    return;
  }

  // Guard against double-cleanup (client disconnect + job complete can race)
  let cleaned = false;

  // Listen for progress updates
  const onProgress = ({ jobId: progressJobId, data }: { jobId: string; data: unknown }) => {
    if (cleaned || progressJobId !== jobId) return;
    try {
      const eventData = data as Record<string, unknown>;
      const stage = eventData.stage as string;
      reply.raw.write(`event: stage:${stage}\ndata: ${JSON.stringify(eventData)}\n\n`);
    } catch {}
  };

  const onCompleted = ({ jobId: completedJobId }: { jobId: string }) => {
    if (completedJobId === jobId) {
      try {
        reply.raw.write(`event: job:completed\ndata: {}\n\n`);
      } catch {}
      cleanup();
    }
  };

  const onFailed = ({
    jobId: failedJobId,
    failedReason,
  }: {
    jobId: string;
    failedReason: string;
  }) => {
    if (failedJobId === jobId) {
      try {
        reply.raw.write(`event: job:failed\ndata: ${JSON.stringify({ error: failedReason })}\n\n`);
      } catch {}
      cleanup();
    }
  };

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    queueEvents.off("progress", onProgress);
    queueEvents.off("completed", onCompleted);
    queueEvents.off("failed", onFailed);
    try {
      reply.raw.end();
    } catch {}
  };

  queueEvents.on("progress", onProgress);
  queueEvents.on("completed", onCompleted);
  queueEvents.on("failed", onFailed);

  // Cleanup on client disconnect
  request.raw.on("close", cleanup);
});

// --- Artifact serving (with path traversal protection) ---
app.get<{ Params: { id: string; "*": string } }>(
  "/api/v1/jobs/:id/artifacts/*",
  async (request, reply) => {
    const jobId = request.params.id;
    if (!isValidJobId(jobId)) {
      return reply.status(400).send({ error: "Invalid job ID" });
    }
    const artifactPath = request.params["*"];

    const jobDir = path.join(JOBS_DIR, jobId);
    const fullPath = path.resolve(jobDir, artifactPath);

    // Path traversal protection: ensure resolved path is within the job directory
    if (
      !fullPath.startsWith(path.resolve(jobDir) + path.sep) &&
      fullPath !== path.resolve(jobDir)
    ) {
      return reply.status(403).send({ error: "Access denied" });
    }

    if (!fs.existsSync(fullPath)) {
      return reply.status(404).send({ error: "Artifact not found" });
    }

    return reply.sendFile(path.relative(JOBS_DIR, fullPath), JOBS_DIR);
  },
);

// --- Job cancellation ---
app.post<{ Params: { id: string } }>("/api/v1/jobs/:id/cancel", async (request, reply) => {
  if (!isValidJobId(request.params.id)) {
    return reply.status(400).send({ error: "Invalid job ID" });
  }
  const job = await queue.getJob(request.params.id);
  if (!job) {
    return reply.status(404).send({ error: "Job not found" });
  }

  const state = await job.getState();
  if (state === "completed" || state === "failed") {
    return reply.status(409).send({ error: `Job already ${state}` });
  }

  // Update meta to mark as cancelling (atomic write: tmp + rename)
  const jobDir = path.join(JOBS_DIR, request.params.id);
  const metaPath = path.join(jobDir, "meta.json");
  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
      meta.cancelRequested = true;
      const tmpPath = path.join(jobDir, ".meta.tmp");
      fs.writeFileSync(tmpPath, JSON.stringify(meta, null, 2));
      fs.renameSync(tmpPath, metaPath);
    } catch {}
  }

  // moveToFailed handles queued jobs; for active jobs the token won't match
  // the worker's lock, so we catch and rely on cancelRequested flag instead
  try {
    await job.moveToFailed(new Error("Cancelled by user"), "0", true);
  } catch {}
  return { status: "cancelled" };
});

// --- Job deletion ---
app.delete<{ Params: { id: string } }>("/api/v1/jobs/:id", async (request, reply) => {
  const jobId = request.params.id;
  if (!isValidJobId(jobId)) {
    return reply.status(400).send({ error: "Invalid job ID" });
  }
  const jobDir = path.join(JOBS_DIR, jobId);

  if (!fs.existsSync(jobDir)) {
    return reply.status(404).send({ error: "Job not found" });
  }

  // Don't delete active jobs
  const job = await queue.getJob(jobId);
  if (job) {
    const state = await job.getState();
    if (state === "active" || state === "waiting") {
      return reply.status(409).send({ error: "Cannot delete an active job" });
    }
    await job.remove();
  }

  fs.rmSync(jobDir, { recursive: true, force: true });
  return { status: "deleted" };
});

// --- Auto-pruning helper ---
async function pruneOldJobs() {
  if (MAX_JOBS <= 0) return;

  const dirs = fs
    .readdirSync(JOBS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const metaPath = path.join(JOBS_DIR, d.name, "meta.json");
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
        return { id: d.name, status: meta.status, createdAt: meta.createdAt ?? "" };
      } catch {
        return { id: d.name, status: "unknown", createdAt: "" };
      }
    })
    .filter(
      (j) =>
        j.status === "completed" ||
        j.status === "failed" ||
        j.status === "cancelled" ||
        j.status === "unknown",
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  while (dirs.length > MAX_JOBS) {
    const oldest = dirs.shift();
    if (oldest) {
      fs.rmSync(path.join(JOBS_DIR, oldest.id), { recursive: true, force: true });
    }
  }
}

// Export for worker to call after job completion
export { JOBS_DIR, MAX_JOBS, pruneOldJobs };

// --- Serve frontend SPA ---
if (fs.existsSync(WEB_DIST)) {
  await app.register(fastifyStatic, {
    root: WEB_DIST,
    prefix: "/",
    decorateReply: false,
    wildcard: false,
  });

  // SPA fallback: serve index.html for all non-API routes
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith("/api/")) {
      return reply.status(404).send({ error: "Not found" });
    }
    return reply.sendFile("index.html", WEB_DIST);
  });
}

// --- Start server ---
try {
  await app.listen({ port: PORT, host: HOST });
  console.log(`OpenReels API server running on http://${HOST}:${PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
