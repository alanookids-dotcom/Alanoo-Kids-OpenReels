import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { type Archetype, api, type Platform, type ProviderOptions } from "@/hooks/useApi";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  ArrowRight,
  Gauge,
  MonitorPlay,
  SlidersHorizontal,
  Lightbulb,
  Shuffle,
} from "lucide-react";
import { ArchetypeCard } from "@/components/ArchetypeCard";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";

const TOPIC_CATEGORIES: Record<string, string[]> = {
  History: [
    "How coffee changed history",
    "Ancient Rome's greatest inventions",
    "The fall of the Berlin Wall",
    "5 forgotten civilizations",
  ],
  Science: [
    "Black holes explained",
    "Why do we dream?",
    "CRISPR gene editing in 2026",
    "The science of time perception",
  ],
  Culture: [
    "How anime conquered the world",
    "The psychology of music",
    "Street food capitals of the world",
    "Why we love horror movies",
  ],
  Technology: [
    "Top 5 AI advancements in 2026",
    "How quantum computing works",
    "The future of space tourism",
    "Inside a data center",
  ],
};

const CATEGORY_KEYS = Object.keys(TOPIC_CATEGORIES);

const DISPLAY_NAMES: Record<string, string> = {
  // Platforms
  youtube: "YouTube Shorts (9:16)",
  "youtube-long": "YouTube Long Video (16:9)",
  tiktok: "TikTok",
  instagram: "Instagram",
  // LLM
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI (GPT)",
  gemini: "Google Gemini",
  openrouter: "OpenRouter",
  "openai-compatible": "Custom (OpenAI-compatible)",
  // TTS
  elevenlabs: "ElevenLabs",
  inworld: "Inworld",
  kokoro: "Kokoro (Local)",
  "gemini-tts": "Gemini TTS",
  "openai-tts": "OpenAI TTS",
  // Image
  // gemini/openai already covered above
  // Music
  bundled: "Bundled (Free)",
  lyria: "Lyria 3 Pro",
  // Video
  fal: "fal.ai (Kling)",
};

function displayName(key: string): string {
  return DISPLAY_NAMES[key] ?? key;
}

export function HomePage() {
  const navigate = useNavigate();
  const [topic, setTopic] = useState("");
  const [archetype, setArchetype] = useState("");
  const [platform, setPlatform] = useState("youtube-long");
  const [durationMinutes, setDurationMinutes] = useState(10);
  const [llmProvider, setLlmProvider] = useState("gemini");
  const [llmModel, setLlmModel] = useState("");
  const [llmBaseUrl, setLlmBaseUrl] = useState("");
  const [searchProvider, setSearchProvider] = useState("");
  const [ttsProvider, setTtsProvider] = useState("kokoro");
  const [imageProvider, setImageProvider] = useState("gemini");
  const [musicProvider, setMusicProvider] = useState("bundled");
  const [pacing, setPacing] = useState("");
  const [dryRun, setDryRun] = useState(false);
  const [directionText, setDirectionText] = useState("");
  const [scoreJson, setScoreJson] = useState<Record<string, unknown> | null>(null);
  const [scoreFileName, setScoreFileName] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [characterAdminToken, setCharacterAdminToken] = useState("");
  const [characterFiles, setCharacterFiles] = useState<Record<string, File | null>>({ tamim: null, marita: null, ali: null });
  const [characterStatus, setCharacterStatus] = useState<Record<string, string>>({});
  const [savedCharacterRefs, setSavedCharacterRefs] = useState<Record<string, boolean>>({});
  const [uploadingCharacter, setUploadingCharacter] = useState("");
  const [freePlan, setFreePlan] = useState<Awaited<ReturnType<typeof api.getFreeFiveSensesPlan>> | null>(null);
  const [planningFree, setPlanningFree] = useState(false);



  const [archetypes, setArchetypes] = useState<Archetype[]>([]);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [providers, setProviders] = useState<ProviderOptions | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Topic inspiration
  const [activeCategory, setActiveCategory] = useState(CATEGORY_KEYS[0]!);
  const [shuffledTopics, setShuffledTopics] = useState<string[]>([]);

  useEffect(() => {
    api.listArchetypes().then(setArchetypes).catch(() => {});
    api.listPlatforms().then(setPlatforms).catch(() => {});
    api.listProviders().then(setProviders).catch(() => {});
  }, []);

  useEffect(() => {
    setShuffledTopics(TOPIC_CATEGORIES[activeCategory] ?? []);
  }, [activeCategory]);

  const handleShuffle = () => {
    setShuffledTopics((prev) => [...prev].sort(() => Math.random() - 0.5));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || loading) return;

    setLoading(true);
    setError("");

    try {
      const result = await api.createJob({
        topic: topic.trim(),
        archetype: archetype || undefined,
        pacing: pacing || undefined,
        platform,
        ...(platform === "youtube-long" ? { durationSeconds: durationMinutes * 60 } : {}),
        dryRun,
        noMusic: true,
        noVideo: true,
        ...(directionText.trim() ? { direction: directionText.trim() } : {}),
        ...(scoreJson ? { score: scoreJson } : {}),
        providers: {
          llm: llmProvider,
          tts: ttsProvider,
          image: imageProvider,
          music: musicProvider,
          ...(llmModel ? { llmModel } : {}),
          ...(llmBaseUrl ? { llmBaseUrl } : {}),
          ...(searchProvider ? { searchProvider } : {}),
        },
      });
      navigate(`/jobs/${result.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create job");
      setLoading(false);
    }
  };

  const hasTopic = topic.trim().length > 0;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 sm:px-6 lg:px-24 py-8">
      <div className="flex w-full max-w-[720px] flex-col items-center gap-8">
        {/* Hero */}
        <div className="text-center">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">
            What story should we tell?
          </h1>
          <p className="mt-3 text-sm sm:text-base text-muted-foreground">
            Choose YouTube Shorts (9:16) or a long YouTube video (16:9), then describe your topic.
          </p>
        </div>

        {/* Input Card */}
        <form onSubmit={handleSubmit} className="w-full">
          <div
            className={cn(
              "rounded-[14px] border bg-card px-5 sm:px-6 py-5 transition-all",
              hasTopic
                ? "border-primary/40 shadow-glow-md shadow-primary/20"
                : "border-border",
            )}
          >
            {/* Topic Input */}
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              maxLength={200}
              placeholder="The science of black holes, how coffee changed history..."
              className="w-full bg-transparent text-[15px] text-foreground placeholder:text-text-faint focus:outline-none"
            />

            {/* Private character reference library */}
            <div className="mt-4 rounded-lg border border-border p-3">
              <div className="mb-2 text-xs font-semibold text-foreground">Private character references</div>
              <p className="mb-3 text-[11px] text-muted-foreground">Upload approved reference photos. Stored privately on the persistent server volume, not in GitHub.</p>
              <Input
                type="password"
                autoComplete="off"
                value={characterAdminToken}
                onChange={(e) => setCharacterAdminToken(e.target.value)}
                placeholder="Private upload access token"
                className="mb-3 h-9 text-xs"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mb-3 h-8 text-[11px]"
                disabled={!characterAdminToken}
                onClick={async () => {
                  try {
                    const result = await api.listCharacterReferences(characterAdminToken);
                    setSavedCharacterRefs(Object.fromEntries(result.items.map((item) => [item.character, item.uploaded])));
                    setCharacterStatus((prev) => ({ ...prev, _library: "Private storage checked successfully" }));
                  } catch (err) {
                    setCharacterStatus((prev) => ({ ...prev, _library: err instanceof Error ? err.message : "Could not check storage" }));
                  }
                }}
              >
                Check saved references
              </Button>
              {characterStatus._library && <p className="mb-2 text-[10px] text-muted-foreground">{characterStatus._library}</p>}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {(["tamim", "marita", "ali"] as const).map((character) => (
                  <div key={character} className="rounded-md bg-muted/40 p-2">
                    <label className="mb-1 block text-xs font-medium capitalize">{character}</label>
                    <Input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="h-9 text-[10px]"
                      onChange={(e) => setCharacterFiles((prev) => ({ ...prev, [character]: e.target.files?.[0] ?? null }))}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="mt-2 h-7 w-full text-[11px]"
                      disabled={!characterAdminToken || !characterFiles[character] || uploadingCharacter === character}
                      onClick={async () => {
                        const file = characterFiles[character];
                        if (!file) return;
                        setUploadingCharacter(character);
                        setCharacterStatus((prev) => ({ ...prev, [character]: "Uploading..." }));
                        try {
                          const dataUrl = await new Promise<string>((resolve, reject) => {
                            const reader = new FileReader();
                            reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read image"));
                            reader.onerror = () => reject(new Error("Could not read image"));
                            reader.readAsDataURL(file);
                          });
                          await api.uploadCharacterReference(characterAdminToken, character, file.name, file.type, dataUrl);
                          setCharacterStatus((prev) => ({ ...prev, [character]: "Saved privately" }));
                          setCharacterFiles((prev) => ({ ...prev, [character]: null }));
                        } catch (err) {
                          setCharacterStatus((prev) => ({ ...prev, [character]: err instanceof Error ? err.message : "Upload failed" }));
                        } finally {
                          setUploadingCharacter("");
                        }
                      }}
                    >
                      {uploadingCharacter === character ? "Uploading..." : "Save reference"}
                    </Button>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      {savedCharacterRefs[character] ? "Saved privately ✓" : characterStatus[character] ?? "Not checked yet"}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-200">
              No-cost safe mode is active. Generation is paused before any external AI provider is called. You can save and verify character references without starting a paid job.
            </div>

            <div className="mt-3 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-foreground">Free Five Senses storyboard</div>
                  <p className="mt-1 text-[11px] text-muted-foreground">Prepare the 5-scene script and separate 9:16 / 16:9 prompts. No external AI calls, no generation charges.</p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={planningFree}
                  onClick={async () => {
                    setPlanningFree(true);
                    setError("");
                    try {
                      const result = await api.getFreeFiveSensesPlan();
                      setFreePlan(result);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not prepare free storyboard");
                    } finally {
                      setPlanningFree(false);
                    }
                  }}
                >
                  {planningFree ? "Preparing..." : "Prepare free storyboard"}
                </Button>
              </div>
              {freePlan && (
                <div className="mt-3 rounded-md bg-muted/40 p-3">
                  <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
                    <span>{freePlan.sceneCount} scenes</span>
                    <span>•</span>
                    <span>{freePlan.durationSeconds} seconds</span>
                    <span>•</span>
                    <span>9:16 + 16:9</span>
                    <span>•</span>
                    <span>0 external AI calls</span>
                  </div>
                  <ol className="mt-2 space-y-2">
                    {freePlan.formats[0]?.scenes.map((scene) => (
                      <li key={scene.number} className="text-xs">
                        <span className="font-semibold">{scene.number}. {scene.sense} — {scene.character}:</span> {scene.line}
                      </li>
                    ))}
                  </ol>
                  <p className="mt-2 text-[10px] text-muted-foreground">Planning manifest ready. This does not generate media.</p>
                  <a
                    href="/api/v1/free-plans/five-senses"
                    download="Alanoo-Kids-Five-Senses-Production-Plan.json"
                    className="mt-3 inline-flex items-center rounded-md border border-border px-3 py-2 text-[11px] font-medium text-foreground hover:bg-muted"
                  >
                    Download full production plan (JSON)
                  </a>
                </div>
              )}
            </div>

            <section className="mt-4 rounded-lg border border-border p-3">
              <div className="text-xs font-semibold text-foreground">Alanoo Kids — Production Pipeline</div>
              <p className="mt-1 text-[11px] text-muted-foreground">Scene-first workflow. Each stage is reviewed before the next. Free planning and local assembly; paid external generation remains disabled.</p>
              <ol className="mt-3 grid gap-2 sm:grid-cols-2">
                {[
                  ["01", "Story & duration", "Set story, audience, runtime and platform."],
                  ["02", "Production bible", "Lock identity, clothing, locations, props, lighting and style."],
                  ["03", "Google Flow shots", "Create one clear cinematic shot per prompt; no 3×3 grids or contact sheets."],
                  ["04", "Reference each shot", "Attach only the correct approved character reference to each Flow shot; keep backgrounds and actions specific to that shot."],
                  ["05", "Animation & SFX", "Animate actions, expressions and camera movement; natural sound effects only, no music."],
                  ["06", "Dialogue / narration", "Create consistent character dialogue or one continuous narrator track, synchronized to visuals."],
                  ["07", "Edit & quality check", "Assemble in sequence and check identity, continuity, audio sync, duration and aspect ratio."]
                ].map(([n, title, desc]) => (
                  <li key={n} className="rounded-md bg-muted/40 p-2">
                    <div className="text-[10px] font-semibold text-muted-foreground">{n}</div>
                    <div className="mt-0.5 text-xs font-semibold">{title}</div>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">{desc}</p>
                  </li>
                ))}
              </ol>
              <p className="mt-2 text-[10px] text-muted-foreground">Quality gate: reference sheets are identity guides only, never finished scenes. Every scene requires its own designed background, action and composition.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a
                  href="/api/v1/free-plans/five-senses/google-flow"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center rounded-md bg-primary px-3 py-2 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
                >
                  Open Google Flow shot prompts (JSON)
                </a>
                <a
                  href="/api/v1/free-plans/five-senses/production-bible"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center rounded-md border border-border px-3 py-2 text-[11px] font-medium text-foreground hover:bg-muted"
                >
                  Open production bible
                </a>
              </div>
            </section>

            {/* Controls Row */}
            <div className="mt-4 flex items-center gap-2 flex-wrap">
              {/* Platform selector */}
              <Select value={platform} onValueChange={(v) => v && setPlatform(v)}>
                <SelectTrigger
                  size="sm"
                  className="h-auto gap-1.5 rounded-[8px] border-border bg-transparent px-3 py-1.5 text-xs font-medium text-text-subtle"
                >
                  <MonitorPlay className="size-3.5 text-muted-foreground" />
                  <SelectValue>{displayName(platform)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {platforms.map((p) => (
                    <SelectItem key={p.name} value={p.name}>
                      {displayName(p.name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {platform === "youtube-long" && (
                <div className="flex items-center gap-2 rounded-[8px] border border-border px-3 py-1">
                  <label htmlFor="duration-minutes" className="text-xs font-medium text-text-subtle">Duration</label>
                  <Input
                    id="duration-minutes"
                    type="number"
                    min={1}
                    max={15}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Math.min(15, Math.max(1, Number(e.target.value) || 1)))}
                    className="h-6 w-12 border-0 bg-transparent p-0 text-xs"
                  />
                  <span className="text-xs text-text-subtle">min</span>
                </div>
              )}

              {/* Pacing selector */}
              <Select value={pacing} onValueChange={(v) => setPacing(v ?? "")}>
                <SelectTrigger
                  size="sm"
                  className="h-auto gap-1.5 rounded-[8px] border-border bg-transparent px-3 py-1.5 text-xs font-medium text-text-subtle"
                >
                  <Gauge className="size-3.5 text-muted-foreground" />
                  <SelectValue placeholder="Auto Pace" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">Auto Pace</SelectItem>
                  <SelectItem value="fast">Fast</SelectItem>
                  <SelectItem value="moderate">Moderate</SelectItem>
                  <SelectItem value="cinematic">Cinematic</SelectItem>
                </SelectContent>
              </Select>

              {/* Advanced toggle */}
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className={cn(
                  "flex items-center gap-1.5 rounded-[8px] border px-3 py-1.5 text-xs font-medium transition-colors",
                  showAdvanced
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border bg-transparent text-text-subtle hover:text-foreground",
                )}
              >
                <SlidersHorizontal className="size-3.5 text-muted-foreground" />
                Advanced
              </button>

              {/* Spacer + Generate */}
              <div className="ml-auto">
                <Button
                  type="submit"
                  disabled={!hasTopic || loading || true}
                  className="gap-2 rounded-[10px] px-6 py-2.5 text-sm font-semibold"
                >
                  {loading ? "Generating..." : "Generate"}
                  {!loading && <ArrowRight className="size-4" />}
                </Button>
              </div>
            </div>

            {/* Advanced Options Panel */}
            {showAdvanced && (
              <div className="mt-4 border-t border-border pt-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      LLM Provider
                    </label>
                    <Select value={llmProvider} onValueChange={(v) => v && setLlmProvider(v)}>
                      <SelectTrigger className="h-9 w-full rounded-lg">
                        <SelectValue>{displayName(llmProvider)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {providers?.llm.map((p) => (
                          <SelectItem key={p.key} value={p.key}>
                            {p.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      TTS Provider
                    </label>
                    <Select value={ttsProvider} onValueChange={(v) => v && setTtsProvider(v)}>
                      <SelectTrigger className="h-9 w-full rounded-lg">
                        <SelectValue>{displayName(ttsProvider)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {providers?.tts.map((p) => (
                          <SelectItem key={p.key} value={p.key}>
                            {p.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      Image Provider
                    </label>
                    <Select value={imageProvider} onValueChange={(v) => v && setImageProvider(v)}>
                      <SelectTrigger className="h-9 w-full rounded-lg">
                        <SelectValue>{displayName(imageProvider)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {providers?.image.map((p) => (
                          <SelectItem key={p.key} value={p.key}>
                            {p.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      Music Provider
                    </label>
                    <Select value={musicProvider} onValueChange={(v) => v && setMusicProvider(v)}>
                      <SelectTrigger className="h-9 w-full rounded-lg">
                        <SelectValue>{displayName(musicProvider)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="bundled">Bundled (Free)</SelectItem>
                        <SelectItem value="lyria">Lyria 3 Pro ($0.08)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Conditional LLM config fields */}
                  {(llmProvider === "openrouter" || llmProvider === "openai-compatible") && (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                        Model ID
                      </label>
                      <Input
                        className="h-9 rounded-lg text-sm"
                        placeholder={llmProvider === "openrouter" ? "anthropic/claude-sonnet-4" : "llama3:8b"}
                        value={llmModel}
                        onChange={(e) => setLlmModel(e.target.value)}
                      />
                    </div>
                  )}

                  {llmProvider === "openai-compatible" && (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                        Base URL
                      </label>
                      <Input
                        className="h-9 rounded-lg text-sm"
                        placeholder="http://localhost:11434/v1"
                        value={llmBaseUrl}
                        onChange={(e) => setLlmBaseUrl(e.target.value)}
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      Search Provider
                    </label>
                    <Select value={searchProvider} onValueChange={(v) => setSearchProvider(v ?? "")}>
                      <SelectTrigger className="h-9 w-full rounded-lg">
                        <SelectValue placeholder="Auto" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">Auto</SelectItem>
                        {providers?.search?.map((p) => (
                          <SelectItem key={p.key} value={p.key}>
                            {p.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Archetype fallback dropdown in Advanced */}
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      Style Override
                    </label>
                    <Select value={archetype} onValueChange={(v) => setArchetype(v ?? "")}>
                      <SelectTrigger className="h-9 w-full rounded-lg">
                        <SelectValue placeholder="Auto" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">Auto Style</SelectItem>
                        {archetypes.map((a) => (
                          <SelectItem key={a.name} value={a.name}>
                            {a.name
                              .split(/[-_]/)
                              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                              .join(" ")}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Dry Run */}
                <div className="mt-4 flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">Dry Run</span>
                  <div className="flex items-center gap-2">
                    <Switch checked={dryRun} onCheckedChange={setDryRun} size="sm" />
                    <span className="text-xs text-muted-foreground">
                      {dryRun ? "On" : "Off"}
                    </span>
                  </div>
                </div>

                {/* Direction & Replay */}
                <div className="mt-4 border-t border-border pt-4 space-y-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      Creative Direction
                    </label>
                    <textarea
                      className="w-full rounded-lg border border-border bg-transparent px-3 py-2 text-sm placeholder:text-text-faint focus:outline-none focus:ring-1 focus:ring-primary/40 resize-y min-h-[60px]"
                      placeholder="Describe your creative vision: visual style, mood, script notes, scene ideas, music preference..."
                      value={directionText}
                      onChange={(e) => {
                        const bytes = new TextEncoder().encode(e.target.value).length;
                        if (bytes <= 10240) setDirectionText(e.target.value);
                      }}
                      rows={3}
                    />
                    <p className="mt-1 text-right text-[10px] text-muted-foreground">
                      {new TextEncoder().encode(directionText).length.toLocaleString()} / 10,240 bytes
                    </p>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      Replay from Score
                    </label>
                    <div className="flex items-center gap-2">
                      <Input
                        type="file"
                        accept=".json"
                        className="h-9 rounded-lg text-sm file:mr-2 file:rounded-md file:border-0 file:bg-primary/10 file:px-2 file:py-1 file:text-xs file:font-medium file:text-primary"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) {
                            setScoreJson(null);
                            setScoreFileName("");
                            return;
                          }
                          try {
                            const text = await file.text();
                            setScoreJson(JSON.parse(text));
                            setScoreFileName(file.name);
                          } catch {
                            setError("Invalid JSON in score file");
                            setScoreJson(null);
                            setScoreFileName("");
                          }
                        }}
                      />
                      {scoreFileName && (
                        <span className="text-xs text-muted-foreground truncate max-w-[120px]">
                          {scoreFileName}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[10px] text-muted-foreground">
                      Load a previous score.json to skip research &amp; director stages
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Error */}
          {error && (
            <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
        </form>

        {/* Archetype Gallery */}
        {archetypes.length > 0 && (
          <div className="w-full">
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-[1.5px] text-muted-foreground">
              Visual Style
            </h3>
            <ScrollArea className="w-full">
              <div className="flex gap-3 pb-3">
                {/* Auto Style card */}
                <ArchetypeCard
                  archetype={null}
                  selected={archetype === ""}
                  onClick={() => setArchetype("")}
                />
                {archetypes.map((a) => (
                  <ArchetypeCard
                    key={a.name}
                    archetype={a}
                    selected={archetype === a.name}
                    onClick={() => setArchetype(a.name)}
                  />
                ))}
              </div>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          </div>
        )}

        {/* Topic Inspiration */}
        <div className="w-full">
          <div className="mb-3 flex items-center gap-3">
            {CATEGORY_KEYS.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  activeCategory === cat
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {cat}
              </button>
            ))}
            <button
              type="button"
              onClick={handleShuffle}
              className="ml-auto flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              <Shuffle className="size-3" />
              Shuffle
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {shuffledTopics.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setTopic(s)}
                className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/50 px-3.5 py-1.5 text-xs font-normal text-text-subtle transition-colors hover:bg-accent hover:text-accent-foreground whitespace-nowrap"
              >
                <Lightbulb className="size-3.5 text-primary" />
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
