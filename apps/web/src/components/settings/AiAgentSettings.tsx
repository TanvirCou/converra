import {
  AlertCircle,
  Bot,
  Check,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Truck,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  InstagramMark,
  MessengerMark,
  TelegramMark,
  WhatsAppMark,
} from "@/components/connections/channel-icons";
import { BkashNumberCard } from "@/components/settings/BkashNumberCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  ALL_LINES,
  type ConnectionAiOverviewItem,
  dropOwnAiRules,
  type GeminiModelOption,
  getAvailableGeminiModels,
  getConnectionAiOverview,
  getConnectionAiSettings,
  getWorkspaceAiSettings,
  testGeminiApiKey,
  toggleWorkspaceAiMute,
  updateConnectionAiSettings,
  updateWorkspaceAiSettings,
  type WorkspaceAiSettings,
} from "@/lib/api/ai-agent";
import { cn } from "@/lib/utils";

function parseCustomInstructions(raw: string): {
  positive: string;
  negative: string;
} {
  if (!raw) return { positive: "", negative: "" };

  const negativeMarkerRegex =
    /###\s*(?:NEGATIVE GUARDRAILS|STRICT AVOID LIST|DO NOT DO|WHAT NOT TO DO)[^\n]*\n([\s\S]*)/i;
  const positiveMarkerRegex =
    /###\s*(?:POSITIVE DIRECTIVES|WHAT TO DO|GUIDELINES)[^\n]*\n([\s\S]*?)(?=###\s*(?:NEGATIVE GUARDRAILS|STRICT AVOID LIST|DO NOT DO|WHAT NOT TO DO)|$)/i;

  const negativeMatch = raw.match(negativeMarkerRegex);
  const positiveMatch = raw.match(positiveMarkerRegex);

  if (positiveMatch || negativeMatch) {
    return {
      positive: (positiveMatch
        ? positiveMatch[1]
        : raw.replace(negativeMarkerRegex, "")
      ).trim(),
      negative: (negativeMatch ? negativeMatch[1] : "").trim(),
    };
  }

  return { positive: raw.trim(), negative: "" };
}

function serializeCustomInstructions(
  positive: string,
  negative: string,
): string {
  const parts: string[] = [];
  if (positive.trim()) {
    parts.push(
      `### POSITIVE DIRECTIVES (What AI MUST do):\n${positive.trim()}`,
    );
  }
  if (negative.trim()) {
    parts.push(
      `### NEGATIVE GUARDRAILS (What AI MUST NOT do / Strict Avoid List):\n${negative.trim()}`,
    );
  }
  return parts.join("\n\n");
}

function formatFaqsToText(
  faqs: Array<{ question: string; answer: string }>,
): string {
  if (!faqs || faqs.length === 0) return "";
  return faqs
    .map((f) => `Q: ${f.question.trim()}\nA: ${f.answer.trim()}`)
    .join("\n\n");
}

function parseTextToFaqs(
  raw: string,
): Array<{ question: string; answer: string }> {
  if (!raw || !raw.trim()) return [];

  const result: Array<{ question: string; answer: string }> = [];

  const regex =
    /(?:^|\n)\s*(?:Q|Question)\s*:\s*([^\n]+(?:\n(?!\s*(?:A|Answer|Q|Question)\s*:)[^\n]+)*)\s*\n\s*(?:A|Answer)\s*:\s*([^\n]+(?:\n(?!\s*(?:Q|Question)\s*:)[^\n]+)*)/gi;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const q = match[1].trim();
    const a = match[2].trim();
    if (q && a) {
      result.push({ question: q, answer: a });
    }
  }

  if (result.length > 0) {
    return result;
  }

  const lines = raw.split("\n");
  let currentQ = "";
  let currentA = "";
  let mode: "q" | "a" | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^(?:Q|Question)\s*:/i.test(line)) {
      if (currentQ && currentA) {
        result.push({ question: currentQ.trim(), answer: currentA.trim() });
        currentQ = "";
        currentA = "";
      }
      currentQ = line.replace(/^(?:Q|Question)\s*:/i, "").trim();
      mode = "q";
    } else if (/^(?:A|Answer)\s*:/i.test(line) && currentQ) {
      currentA = line.replace(/^(?:A|Answer)\s*:/i, "").trim();
      mode = "a";
    } else if (line) {
      if (mode === "a") {
        currentA += `\n${line}`;
      } else if (mode === "q") {
        currentQ += ` ${line}`;
      }
    }
  }

  if (currentQ && currentA) {
    result.push({ question: currentQ.trim(), answer: currentA.trim() });
  }

  return result;
}

// Even thirds with short labels on phones; natural width with icons from sm up.
const tabTriggerClass =
  "flex-1 justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold sm:flex-none sm:px-4 data-[state=active]:bg-white data-[state=active]:text-brand-700 dark:data-[state=active]:bg-dark-elevated dark:data-[state=active]:text-brand-400";

const lineName = (line?: ConnectionAiOverviewItem) =>
  line?.connectionName || line?.phoneNumber || "Unnamed Line";

export function AiAgentSettings() {
  const [connections, setConnections] = useState<ConnectionAiOverviewItem[]>(
    [],
  );
  const [selectedConnectionId, setSelectedConnectionId] = useState<string>("");
  const isAll = selectedConnectionId === ALL_LINES;
  const selected = connections.find(
    (connection) => connection.connectionId === selectedConnectionId,
  );
  const selectedChannel = selected?.channel;
  const linesWithOwnRules = connections.filter((c) => c.hasOwnRules);
  const [confirmingDrop, setConfirmingDrop] = useState(false);
  const [dropping, setDropping] = useState(false);
  // Raised to load the form again after a line goes back to the shared rules.
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  // Workspace-level AI Settings
  const [workspaceSettings, setWorkspaceSettings] =
    useState<WorkspaceAiSettings | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [primaryModel, setPrimaryModel] = useState("gemini-2.5-flash");
  const [fallbackModel, setFallbackModel] = useState("gemini-3-flash-preview");
  const [availableModels, setAvailableModels] = useState<GeminiModelOption[]>([
    {
      id: "gemini-2.5-flash",
      name: "Gemini 2.5 Flash",
      description:
        "Next-generation speed and multimodal reasoning capabilities",
      isRecommended: true,
    },
    {
      id: "gemini-3-flash-preview",
      name: "Gemini 3 Flash (Preview)",
      description: "Fast preview model with high throughput",
      isRecommended: false,
    },
    {
      id: "gemini-3.8-flash",
      name: "Gemini 3.8 Flash",
      description:
        "Latest Flash generation model for general text intelligence",
      isRecommended: false,
    },
    {
      id: "gemini-flash-latest",
      name: "Gemini Flash (Latest)",
      description: "Tracks latest stable Flash model release",
      isRecommended: false,
    },
  ]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [isTestingKey, setIsTestingKey] = useState(false);
  const [testKeyResult, setTestKeyResult] = useState<{
    valid?: boolean;
    message?: string;
    error?: string;
    latencyMs?: number;
  } | null>(null);
  const [isSavingKey, setIsSavingKey] = useState(false);
  const [isTogglingMute, setIsTogglingMute] = useState(false);

  // Line Form State
  const [enabled, setEnabled] = useState(true);
  const [personaName, setPersonaName] = useState("Maya");
  const [personaTone, setPersonaTone] = useState<
    "friendly" | "formal" | "enthusiastic"
  >("friendly");
  const [storeName, setStoreName] = useState("");
  const [positivePrompt, setPositivePrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [faqText, setFaqText] = useState("");

  const [insideDhakaFee, setInsideDhakaFee] = useState<number>(80);
  const [subDhakaFee, setSubDhakaFee] = useState<number>(120);
  const [outsideDhakaFee, setOutsideDhakaFee] = useState<number>(150);
  const [outsideDhakaAdvanceRequired, setOutsideDhakaAdvanceRequired] =
    useState(true);
  const [outsideDhakaAdvanceAmount, setOutsideDhakaAdvanceAmount] =
    useState<number>(120);

  const [activeTab, setActiveTab] = useState<
    "instructions" | "faqs" | "delivery"
  >("instructions");

  // Load workspace AI settings & connection overview on mount
  useEffect(() => {
    let isMounted = true;
    setLoading(true);

    Promise.all([
      getWorkspaceAiSettings().catch(() => null),
      getConnectionAiOverview().catch(() => []),
      getAvailableGeminiModels().catch(() => null),
    ])
      .then(([wsSettings, connList, modelsRes]) => {
        if (!isMounted) return;
        if (modelsRes?.models && modelsRes.models.length > 0) {
          setAvailableModels(modelsRes.models);
        }
        if (wsSettings) {
          setWorkspaceSettings(wsSettings);
          setIsMuted(wsSettings.isMuted);
          setPrimaryModel(wsSettings.primaryModel || "gemini-2.5-flash");
          setFallbackModel(
            wsSettings.fallbackModel || "gemini-3-flash-preview",
          );
          if (wsSettings.hasCustomApiKey) {
            setApiKeyInput(wsSettings.geminiApiKeyMasked);
          }
        }
        if (connList && connList.length > 0) {
          setConnections(connList);
          setSelectedConnectionId(ALL_LINES);
        }
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  // Load selected connection settings
  useEffect(() => {
    if (!selectedConnectionId) return;

    let isMounted = true;
    getConnectionAiSettings(selectedConnectionId)
      .then((settings) => {
        if (!isMounted) return;
        setEnabled(settings.enabled ?? true);
        setPersonaName(settings.personaName || "Maya");
        setPersonaTone(settings.personaTone || "friendly");
        setStoreName(settings.storeName || "");

        const { positive, negative } = parseCustomInstructions(
          settings.customInstructions || "",
        );
        setPositivePrompt(positive);
        setNegativePrompt(negative);

        setInsideDhakaFee(settings.insideDhakaFee ?? 80);
        setSubDhakaFee(settings.subDhakaFee ?? 120);
        setOutsideDhakaFee(settings.outsideDhakaFee ?? 150);
        setOutsideDhakaAdvanceRequired(
          settings.outsideDhakaAdvanceRequired ?? true,
        );
        setOutsideDhakaAdvanceAmount(settings.outsideDhakaAdvanceAmount ?? 120);

        setFaqText(formatFaqsToText(settings.faqs || []));
        setIsDirty(false);
      })
      .catch((err) => {
        console.error("Failed to load line AI settings:", err);
        if (isMounted) toast.error("Could not load these AI rules.");
      });

    return () => {
      isMounted = false;
    };
  }, [selectedConnectionId, reload]);

  const handleFieldChange = () => {
    setIsDirty(true);
  };

  const detectedFaqs = useMemo(() => {
    return parseTextToFaqs(faqText);
  }, [faqText]);

  // Master Mute / Unmute
  const handleToggleMute = async () => {
    setIsTogglingMute(true);
    const nextMuted = !isMuted;
    try {
      await toggleWorkspaceAiMute(nextMuted);
      setIsMuted(nextMuted);
      setWorkspaceSettings((prev) =>
        prev ? { ...prev, isMuted: nextMuted } : null,
      );
      toast.success(
        nextMuted
          ? "AI is now MUTED for all chats in this workspace."
          : "AI is now UNMUTED and active for this workspace.",
      );
    } catch (err) {
      console.error("Failed to toggle AI mute:", err);
      toast.error("Failed to update AI mute status.");
    } finally {
      setIsTogglingMute(false);
    }
  };

  // Refresh or load dynamic models from Gemini
  const handleRefreshModels = async (customKey?: string) => {
    setIsLoadingModels(true);
    try {
      const key =
        customKey ??
        (apiKeyInput.includes("...") ? undefined : apiKeyInput.trim());
      const res = await getAvailableGeminiModels(key || undefined);
      if (res.models && res.models.length > 0) {
        setAvailableModels(res.models);
        toast.success(`Loaded ${res.models.length} Gemini models!`);
      }
    } catch (err) {
      console.error("Failed to load Gemini models:", err);
      toast.error("Could not load dynamic models, using standard list.");
    } finally {
      setIsLoadingModels(false);
    }
  };

  // Test API Key
  const handleTestApiKey = async () => {
    const keyToTest = apiKeyInput.trim();
    if (!keyToTest || keyToTest.includes("...")) {
      toast.error("Please enter a new or complete Gemini API key to test.");
      return;
    }
    setIsTestingKey(true);
    setTestKeyResult(null);
    try {
      const res = await testGeminiApiKey(keyToTest, primaryModel);
      setTestKeyResult(res);
      if (res.valid) {
        toast.success(res.message || "Gemini API key is verified and working!");
        if (res.models && res.models.length > 0) {
          setAvailableModels(res.models);
        }
        if (res.modelUsed && res.modelUsed !== primaryModel) {
          setPrimaryModel(res.modelUsed);
        }
      } else {
        toast.error(res.error || "Gemini API key validation failed.");
        if (res.models && res.models.length > 0) {
          setAvailableModels(res.models);
        }
      }
    } catch (err: any) {
      setTestKeyResult({
        valid: false,
        error: err.message || "Network test error",
      });
      toast.error("Failed to reach Gemini API. Please check your key.");
    } finally {
      setIsTestingKey(false);
    }
  };

  // Save API Key
  const handleSaveApiKey = async () => {
    setIsSavingKey(true);
    try {
      const keyToSave = apiKeyInput.trim();
      const updated = await updateWorkspaceAiSettings({
        geminiApiKey: keyToSave.includes("...") ? undefined : keyToSave || null,
        primaryModel,
        fallbackModel,
      });
      setWorkspaceSettings(updated);
      setApiKeyInput(updated.geminiApiKeyMasked || "");
      setTestKeyResult(null);
      toast.success("AI API key and model configuration saved!");
    } catch (err) {
      console.error("Failed to save AI API key:", err);
      toast.error("Failed to save AI configuration.");
    } finally {
      setIsSavingKey(false);
    }
  };

  // Clear Custom API Key
  const handleClearApiKey = async () => {
    setIsSavingKey(true);
    try {
      const updated = await updateWorkspaceAiSettings({
        geminiApiKey: null,
      });
      setWorkspaceSettings(updated);
      setApiKeyInput("");
      setTestKeyResult(null);
      toast.success(
        "Custom API key removed. Reverted to system environment key.",
      );
    } catch (err) {
      console.error("Failed to remove custom API key:", err);
      toast.error("Failed to remove API key.");
    } finally {
      setIsSavingKey(false);
    }
  };

  // Save Line-specific Instructions & FAQs
  const handleSave = async () => {
    if (!selectedConnectionId) return;

    const validFaqs = parseTextToFaqs(faqText);
    const combinedInstructions = serializeCustomInstructions(
      positivePrompt,
      negativePrompt,
    );

    setSaving(true);
    try {
      await updateConnectionAiSettings(selectedConnectionId, {
        enabled,
        personaName: personaName.trim() || "Maya",
        personaTone,
        storeName: storeName.trim(),
        customInstructions: combinedInstructions,
        insideDhakaFee: Number(insideDhakaFee) || 0,
        subDhakaFee: Number(subDhakaFee) || 0,
        outsideDhakaFee: Number(outsideDhakaFee) || 0,
        outsideDhakaAdvanceRequired,
        outsideDhakaAdvanceAmount: Number(outsideDhakaAdvanceAmount) || 0,
        faqs: validFaqs,
      });

      setConnections((prev) =>
        prev.map((c) =>
          c.connectionId === selectedConnectionId
            ? { ...c, hasOwnRules: true }
            : c,
        ),
      );

      setIsDirty(false);
      toast.success(
        isAll
          ? "Saved for all lines."
          : `Saved. ${lineName(selected)} now has its own rules.`,
      );
    } catch (err) {
      console.error("Failed to save line settings:", err);
      toast.error("Failed to save line configuration. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleDropOwnRules = async () => {
    setDropping(true);
    try {
      await dropOwnAiRules(selectedConnectionId);
      setConnections((prev) =>
        prev.map((c) =>
          isAll || c.connectionId === selectedConnectionId
            ? { ...c, hasOwnRules: false }
            : c,
        ),
      );
      setConfirmingDrop(false);
      if (!isAll) setReload((n) => n + 1);
      toast.success(
        isAll
          ? "Every line now follows the rules for all lines."
          : `${lineName(selected)} now follows the rules for all lines.`,
      );
    } catch (err) {
      console.error("Failed to drop a line's own rules:", err);
      toast.error("Could not change the rules. Please try again.");
    } finally {
      setDropping(false);
    }
  };

  if (loading && !workspaceSettings) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3 rounded-2xl border border-[#d5eae5] bg-white p-6 dark:border-dark-border dark:bg-dark-elevated">
        <Loader2 className="h-8 w-8 animate-spin text-brand-700 dark:text-brand-300" />
        <p className="text-sm font-medium text-[#637571] dark:text-dark-text-secondary">
          Loading AI Agent settings...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. Master Workspace AI Mute / Unmute Control */}
      <div
        className={cn(
          "rounded-2xl border p-5 shadow-[0_1px_2px_rgba(16,33,27,.03)] sm:p-6 transition-colors",
          isMuted
            ? "border-red-200 bg-red-50/50 dark:border-red-900/40 dark:bg-red-950/20"
            : "border-[#d5eae5] bg-white dark:border-dark-border dark:bg-dark-elevated",
        )}
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5 sm:items-center">
            <div
              className={cn(
                "flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl shadow-sm",
                isMuted
                  ? "bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400"
                  : "bg-[#e7f7f3] text-brand-700 dark:bg-brand-500/10 dark:text-brand-400",
              )}
            >
              {isMuted ? (
                <VolumeX className="h-6 w-6" />
              ) : (
                <Volume2 className="h-6 w-6" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="text-lg font-semibold text-slate-900 dark:text-dark-text-primary">
                  Master AI Assistant Status
                </h3>
                <Badge
                  variant="outline"
                  className={cn(
                    "shrink-0 whitespace-nowrap border-0 px-2.5 py-0.5 text-xs font-semibold",
                    isMuted
                      ? "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300"
                      : "bg-brand-100 text-brand-800 dark:bg-brand-500/20 dark:text-brand-300",
                  )}
                >
                  {isMuted
                    ? "🔴 All AI Replies Muted"
                    : "🟢 AI Active & Responding"}
                </Badge>
              </div>
              <p className="mt-0.5 text-xs text-[#637571] dark:text-dark-text-secondary">
                {isMuted
                  ? "AI autonomous messages are currently muted across all lines in this workspace. Human agents handle all conversations."
                  : "AI is autonomous and active. It automatically answers customer questions and collects orders according to line rules."}
              </p>
            </div>
          </div>

          <Button
            type="button"
            disabled={isTogglingMute}
            onClick={handleToggleMute}
            className={cn(
              "rounded-xl shadow-sm text-white font-medium shrink-0",
              isMuted
                ? "bg-brand-600 hover:bg-brand-700"
                : "bg-red-600 hover:bg-red-700",
            )}
          >
            {isTogglingMute ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : isMuted ? (
              <Volume2 className="mr-2 h-4 w-4" />
            ) : (
              <VolumeX className="mr-2 h-4 w-4" />
            )}
            {isMuted ? "Unmute AI Assistant" : "Mute AI Assistant"}
          </Button>
        </div>
      </div>

      {/* 2. Google Gemini API Key & Model Configuration */}
      <div className="rounded-2xl border glass-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3 sm:items-center">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-50 text-purple-600 dark:bg-purple-950/30 dark:text-purple-400">
              <KeyRound className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h4 className="text-base font-semibold text-slate-900 dark:text-dark-text-primary">
                  Google Gemini AI API Key
                </h4>
                <Badge
                  variant="outline"
                  className={cn(
                    "shrink-0 whitespace-nowrap border-0 px-2 py-0.5 text-[11px] font-semibold",
                    workspaceSettings?.hasCustomApiKey
                      ? "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300"
                      : workspaceSettings?.systemHasApiKey
                        ? "bg-brand-100 text-brand-800 dark:bg-brand-900/30 dark:text-brand-300"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
                  )}
                >
                  {workspaceSettings?.hasCustomApiKey
                    ? "Custom Workspace Key Active"
                    : workspaceSettings?.systemHasApiKey
                      ? "System Environment Key Active"
                      : "No API Key"}
                </Badge>
              </div>
              <p className="text-xs text-[#637571] dark:text-dark-text-secondary">
                Enter your Google Gemini API key to power AI customer chat,
                product vision OCR, and voice message transcription.
              </p>
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div className="md:col-span-2 space-y-1.5">
            <Label className="text-xs font-semibold text-slate-700 dark:text-dark-text-primary">
              Gemini API Key
            </Label>
            <div className="relative">
              <Input
                type={showApiKey ? "text" : "password"}
                placeholder="Paste Gemini API Key (e.g. AIzaSy...)"
                value={apiKeyInput}
                onChange={(e) => {
                  setApiKeyInput(e.target.value);
                  setTestKeyResult(null);
                }}
                className="pr-10 font-mono text-xs rounded-xl"
              />
              <button
                type="button"
                onClick={() => setShowApiKey(!showApiKey)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showApiKey ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold text-slate-700 dark:text-dark-text-primary">
                Primary Model
              </Label>
              <button
                type="button"
                onClick={() => handleRefreshModels()}
                disabled={isLoadingModels}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-700 hover:text-brand-700 dark:text-brand-400 hover:underline disabled:opacity-50"
              >
                <RefreshCw
                  className={cn("h-3 w-3", isLoadingModels && "animate-spin")}
                />
                {isLoadingModels ? "Loading..." : "Load from Gemini"}
              </button>
            </div>
            <Select
              value={primaryModel}
              onValueChange={(val) => setPrimaryModel(val)}
            >
              <SelectTrigger className="text-xs">
                <SelectValue placeholder="Select model" />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {availableModels.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    <div className="flex items-center gap-2 py-0.5">
                      <span className="font-medium text-xs text-slate-800 dark:text-slate-100">
                        {m.name}
                      </span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        ({m.id})
                      </span>
                      {m.isRecommended && (
                        <span className="text-[9px] bg-brand-100 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 px-1.5 py-0.2 rounded-full font-semibold">
                          Recommended
                        </span>
                      )}
                    </div>
                  </SelectItem>
                ))}
                {!availableModels.some((m) => m.id === primaryModel) && (
                  <SelectItem value={primaryModel}>
                    <span className="font-medium text-xs">{primaryModel}</span>
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>
        </div>

        {testKeyResult && (
          <div
            className={cn(
              "flex items-start gap-2.5 rounded-xl p-3 text-xs",
              testKeyResult.valid
                ? "bg-brand-50 text-brand-800 dark:bg-brand-950/30 dark:text-brand-300 border border-brand-200 dark:border-brand-800/50"
                : "bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-300 border border-red-200 dark:border-red-800/50",
            )}
          >
            {testKeyResult.valid ? (
              <Check className="h-4 w-4 shrink-0 text-brand-700 dark:text-brand-300 mt-0.5" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
            )}
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {testKeyResult.valid
                  ? "API Key Verified Successfully!"
                  : "API Key Validation Failed"}
              </p>
              <p className="mt-0.5 opacity-90">
                {testKeyResult.valid
                  ? `${testKeyResult.message || "Model responded normally"} (${testKeyResult.latencyMs}ms)`
                  : testKeyResult.error}
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#edf6f4] dark:border-dark-border">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={
                isTestingKey ||
                !apiKeyInput.trim() ||
                apiKeyInput.includes("...")
              }
              onClick={handleTestApiKey}
              className="rounded-xl text-xs gap-1.5"
            >
              {isTestingKey ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-purple-600" />
              )}
              Test Key
            </Button>
            {workspaceSettings?.hasCustomApiKey && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isSavingKey}
                onClick={handleClearApiKey}
                className="rounded-xl text-xs text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                Revert to System Key
              </Button>
            )}
          </div>

          <Button
            type="button"
            size="sm"
            disabled={isSavingKey}
            onClick={handleSaveApiKey}
            className="rounded-xl brand-fill text-white text-xs gap-1.5 shadow-sm"
          >
            {isSavingKey ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            Save Key & Model
          </Button>
        </div>
      </div>

      <BkashNumberCard />

      {/* 3. Per-Connection Instructions & Q&A Training */}
      {connections.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed glass-card p-12 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e7f7f3] text-brand-700 dark:bg-brand-500/10 dark:text-brand-400">
            <Bot className="h-7 w-7" />
          </div>
          <h3 className="text-lg font-semibold text-slate-900 dark:text-dark-text-primary">
            No Connected Line Found
          </h3>
          <p className="mt-2 max-w-md text-sm text-[#637571] dark:text-dark-text-secondary">
            To set up AI Agent instructions and Q&A knowledge bases for a line,
            connect a WhatsApp number, a Messenger Page, an Instagram account or
            a Telegram bot to this workspace.
          </p>
          <div className="mt-6">
            <Button
              asChild
              className="rounded-xl brand-fill text-white shadow-sm"
            >
              <a href="connections">Go to Connections</a>
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="rounded-2xl border glass-card p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3.5 sm:items-center">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#e7f7f3] text-brand-700 dark:bg-brand-500/10 dark:text-brand-400 shadow-sm">
                  <Bot className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-dark-text-primary">
                      Line Persona & Q&A Knowledge Training
                    </h3>
                    <Badge
                      variant="outline"
                      className={cn(
                        "shrink-0 whitespace-nowrap border-0 px-2.5 py-0.5 text-xs font-semibold",
                        enabled
                          ? "bg-brand-100 text-brand-800 dark:bg-brand-500/20 dark:text-brand-300"
                          : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
                      )}
                    >
                      {isAll
                        ? enabled
                          ? "Active"
                          : "Paused"
                        : enabled
                          ? "Line Active"
                          : "Line Paused"}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-[#637571] dark:text-dark-text-secondary">
                    Set the persona, tone, directives, guardrails and Q&A
                    answers the AI follows when it replies on{" "}
                    {isAll
                      ? "all your lines"
                      : selectedChannel === "messenger"
                        ? "this Messenger Page"
                        : selectedChannel === "instagram"
                          ? "this Instagram account"
                          : selectedChannel === "telegram"
                            ? "this Telegram bot"
                            : "this WhatsApp line"}
                    .
                  </p>
                </div>
              </div>

              {/* Connection Dropdown */}
              <div className="flex items-center gap-2 sm:self-auto self-start">
                <span className="text-xs font-semibold text-[#637571] dark:text-dark-text-secondary">
                  Line:
                </span>
                <Select
                  value={selectedConnectionId}
                  onValueChange={(val) => {
                    setSelectedConnectionId(val);
                  }}
                >
                  <SelectTrigger
                    className="w-[240px] text-xs"
                    aria-label="Line to set the AI rules for"
                  >
                    <SelectValue placeholder="Select connection" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL_LINES}>
                      <div className="flex items-center gap-2">
                        <Layers className="h-3.5 w-3.5 text-brand-700 dark:text-brand-300" />
                        <span>All</span>
                      </div>
                    </SelectItem>
                    {connections.map((c) => (
                      <SelectItem key={c.connectionId} value={c.connectionId}>
                        <div className="flex items-center gap-2">
                          {c.channel === "messenger" ? (
                            <MessengerMark className="h-3.5 w-3.5 text-[#0084FF]" />
                          ) : c.channel === "instagram" ? (
                            <InstagramMark className="h-3.5 w-3.5 text-[#DD2A7B]" />
                          ) : c.channel === "telegram" ? (
                            <TelegramMark className="h-3.5 w-3.5 text-[#2AABEE]" />
                          ) : (
                            <WhatsAppMark className="h-3.5 w-3.5 text-brand-700 dark:text-brand-300" />
                          )}
                          <span className="truncate">{lineName(c)}</span>
                          {c.hasOwnRules && (
                            <span className="shrink-0 text-[10px] text-[#637571] dark:text-dark-text-secondary">
                              Own rules
                            </span>
                          )}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Which lines these rules reach */}
            <div className="mt-5 flex flex-col gap-3 rounded-xl border border-[#d5eae5] bg-[#f2f9f7] px-4 py-3 text-xs text-[#4b605b] sm:flex-row sm:items-center sm:justify-between dark:border-dark-border dark:bg-dark-tertiary/40 dark:text-dark-text-secondary">
              <p className="min-w-0 break-words leading-5">
                {isAll
                  ? linesWithOwnRules.length === 0
                    ? "Every line follows these rules. To give one its own, choose it above, change its rules and save."
                    : `Every line follows these rules, except those with their own: ${linesWithOwnRules.map(lineName).join(", ")}.`
                  : selected?.hasOwnRules
                    ? "This line has its own rules. Changes to All do not reach it."
                    : "This line follows the rules set for All. Change something here and save to give it its own."}
              </p>
              {(isAll
                ? linesWithOwnRules.length > 0
                : selected?.hasOwnRules) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmingDrop(true)}
                  className="shrink-0 self-start text-xs sm:self-auto"
                >
                  {isAll ? "Use for every line" : "Follow All instead"}
                </Button>
              )}
            </div>
            <ConfirmationDialog
              open={confirmingDrop}
              onOpenChange={setConfirmingDrop}
              title={
                isAll
                  ? "Use these rules for every line?"
                  : "Follow All instead?"
              }
              description={
                isAll
                  ? `The own rules of ${linesWithOwnRules.map(lineName).join(", ")} will be deleted. This cannot be undone.`
                  : `The own rules of ${lineName(selected)} will be deleted, and it will follow the rules set for All. This cannot be undone.`
              }
              confirmText="Delete own rules"
              isDestructive
              isLoading={dropping}
              onConfirm={handleDropOwnRules}
            />

            {/* Quick Line Controls */}
            <div className="mt-5 grid gap-4 border-t border-[#edf6f4] pt-5 dark:border-dark-border sm:grid-cols-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700 dark:text-dark-text-primary">
                  Store Display Name
                </Label>
                <Input
                  value={storeName}
                  onChange={(e) => {
                    setStoreName(e.target.value);
                    handleFieldChange();
                  }}
                  placeholder={
                    isAll ? "Each line's own name" : "e.g. Meghna Shop BD"
                  }
                  className="rounded-xl text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700 dark:text-dark-text-primary">
                  Assistant Persona Name
                </Label>
                <Input
                  value={personaName}
                  onChange={(e) => {
                    setPersonaName(e.target.value);
                    handleFieldChange();
                  }}
                  placeholder="e.g. Maya"
                  className="rounded-xl text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700 dark:text-dark-text-primary">
                  Persona Tone
                </Label>
                <Select
                  value={personaTone}
                  onValueChange={(val: any) => {
                    setPersonaTone(val);
                    handleFieldChange();
                  }}
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue placeholder="Select tone" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="friendly">
                      Friendly & Polished
                    </SelectItem>
                    <SelectItem value="formal">Formal & Corporate</SelectItem>
                    <SelectItem value="enthusiastic">
                      Enthusiastic & Sales-Driven
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col justify-end space-y-1.5">
                <div className="flex items-center space-x-2 pt-2">
                  <Checkbox
                    id="line-enabled"
                    checked={enabled}
                    onCheckedChange={(checked) => {
                      setEnabled(Boolean(checked));
                      handleFieldChange();
                    }}
                  />
                  <label
                    htmlFor="line-enabled"
                    className="text-xs font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
                  >
                    {isAll
                      ? "Enable AI on all lines"
                      : "Enable AI on this line"}
                  </label>
                </div>
              </div>
            </div>

            {/* Tabs: Instructions vs Q&A Knowledge */}
            <Tabs
              value={activeTab}
              onValueChange={(val: any) => setActiveTab(val)}
              className="mt-5 space-y-5 border-t border-[#edf6f4] pt-5 dark:border-dark-border"
            >
              <div className="border-b border-[#edf6f4] pb-4 dark:border-dark-border">
                <TabsList className="w-full bg-[#eef6f4] p-1 dark:bg-dark-tertiary sm:w-fit">
                  <TabsTrigger value="instructions" className={tabTriggerClass}>
                    <Sparkles className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
                    <span className="sm:hidden">Directives</span>
                    <span className="hidden sm:inline">
                      Directives & Guardrails
                    </span>
                  </TabsTrigger>
                  <TabsTrigger value="faqs" className={tabTriggerClass}>
                    <HelpCircle className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
                    <span className="sm:hidden">Q&A</span>
                    <span className="hidden sm:inline">Q&A Knowledge Base</span>
                    {detectedFaqs.length > 0 && (
                      <span className="rounded-full bg-brand-600/10 px-1.5 py-0.2 text-[10px] text-brand-700 dark:bg-brand-500/20 dark:text-brand-400">
                        {detectedFaqs.length}
                      </span>
                    )}
                  </TabsTrigger>
                  <TabsTrigger value="delivery" className={tabTriggerClass}>
                    <Truck className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
                    <span className="sm:hidden">Delivery</span>
                    <span className="hidden sm:inline">Delivery Charges</span>
                  </TabsTrigger>
                </TabsList>
              </div>

              {/* Tab 1: Positive Guidelines & Strict Avoid List */}
              <TabsContent value="instructions" className="space-y-5 m-0">
                <div className="grid gap-5 md:grid-cols-2">
                  {/* Positive Guidelines */}
                  <div className="space-y-2 rounded-xl border border-brand-100 bg-[#f7fcfb] p-4 dark:border-brand-950/40 dark:bg-brand-950/10">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-brand-700 dark:text-brand-300">
                        <ThumbsUp className="h-4 w-4" />
                        <span>POSITIVE DIRECTIVES (What AI MUST do)</span>
                      </div>
                      <span className="text-[10px] text-[#637571] dark:text-dark-text-secondary">
                        Sales flow, tone, greetings
                      </span>
                    </div>
                    <Textarea
                      rows={10}
                      value={positivePrompt}
                      onChange={(e) => {
                        setPositivePrompt(e.target.value);
                        handleFieldChange();
                      }}
                      placeholder={`Example guidelines:
- Always greet warmly, e.g. "জি ভাইয়া" or "জি আপু" by the customer's name.
- Emphasize that all our products are 100% authentic with fast home delivery.
- If customer asks about fabric, mention premium 100% combed cotton.
- Ask for their delivery address and active phone number to confirm the order.`}
                      className="font-mono text-xs leading-relaxed bg-white dark:bg-dark-elevated rounded-xl border-[#d5eae5] dark:border-dark-border"
                    />
                  </div>

                  {/* Negative Avoid List */}
                  <div className="space-y-2 rounded-xl border border-red-100 bg-[#fffbfc] p-4 dark:border-red-950/40 dark:bg-red-950/10">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-300">
                        <ThumbsDown className="h-4 w-4" />
                        <span>NEGATIVE GUARDRAILS (Strict Avoid List)</span>
                      </div>
                      <span className="text-[10px] text-[#637571] dark:text-dark-text-secondary">
                        Rules, limits & strict bans
                      </span>
                    </div>
                    <Textarea
                      rows={10}
                      value={negativePrompt}
                      onChange={(e) => {
                        setNegativePrompt(e.target.value);
                        handleFieldChange();
                      }}
                      placeholder={`Strict prohibitions for AI:
- NEVER offer discounts or promo codes that are not publicly active.
- NEVER promise same-day delivery outside Dhaka.
- NEVER share internal admin contact numbers or developer credentials.
- NEVER confirm an order without full name, phone number, and delivery district.`}
                      className="font-mono text-xs leading-relaxed bg-white dark:bg-dark-elevated rounded-xl border-[#d5eae5] dark:border-dark-border"
                    />
                  </div>
                </div>
              </TabsContent>

              {/* Tab 2: Q&A Knowledge Training */}
              <TabsContent value="faqs" className="space-y-4 m-0">
                <div className="rounded-xl border border-[#d5eae5] bg-[#f8faf8] p-4 dark:border-dark-border dark:bg-dark-tertiary/40">
                  <div className="flex items-start gap-2.5">
                    <HelpCircle className="mt-0.5 h-4 w-4 text-brand-700 dark:text-brand-400 shrink-0" />
                    <div className="text-xs text-[#637571] dark:text-dark-text-secondary space-y-1">
                      <p className="font-semibold text-slate-800 dark:text-dark-text-primary">
                        How to train verified Q&A knowledge:
                      </p>
                      <p>
                        Write or paste customer questions followed by your sales
                        team's exact answers using standard{" "}
                        <code className="rounded bg-black/5 px-1 py-0.5 font-mono text-[11px] dark:bg-white/10">
                          Q: ... A: ...
                        </code>{" "}
                        format. The AI will strictly follow these answers when
                        responding to similar questions.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold text-slate-700 dark:text-dark-text-primary">
                      Knowledge Q&A Training Content
                    </Label>
                    <span className="text-[11px] font-medium text-brand-700 dark:text-brand-400">
                      {detectedFaqs.length} verified Q&A pair(s) detected
                    </span>
                  </div>
                  <Textarea
                    rows={14}
                    value={faqText}
                    onChange={(e) => {
                      setFaqText(e.target.value);
                      handleFieldChange();
                    }}
                    placeholder={`Q: ডেলিভারি চার্জ কত?
A: ঢাকা সিটির ভিতরে ডেলিভারি চার্জ ৮০ টাকা, এবং ঢাকার বাইরে ১৫০ টাকা।

Q: ঢাকার বাইরে কি কোনো অগ্রিম টাকা দেওয়া লাগে?
A: জি, ঢাকার বাইরের অর্ডারের ক্ষেত্রে ডেলিভারি চার্জ ১৫০ টাকা অগ্রিম বিকাশ বা নগদে প্রদান করে অর্ডার কনফার্ম করতে হয়। বাকি টাকা প্রোডাক্ট হাতে পেয়ে ক্যাশ অন ডেলিভারিতে দিতে পারবেন।

Q: প্রোডাক্টের ফেব্রিক কেমন?
A: আমাদের প্রতিটি টি-শার্ট ১০০% প্রিমিয়াম কম্বড কটন ফেব্রিক দিয়ে তৈরি, যা অত্যন্ত আরামদায়ক এবং দীর্ঘস্থায়ী।

Q: সাইজ এক্সচেঞ্জ করার সুযোগ আছে কি?
A: জি অবশ্যই! সাইজে কোনো সমস্যা হলে ডেলিভারি পাওয়ার ৩ দিনের মধ্যে আমাদের জানালে সাইজ এক্সচেঞ্জ করে দেওয়া হবে।`}
                    className="font-mono text-xs leading-relaxed bg-white dark:bg-dark-elevated rounded-xl border-[#d5eae5] dark:border-dark-border"
                  />
                </div>
              </TabsContent>

              {/* Tab 3: Delivery charges used by AI replies and the order flow */}
              <TabsContent value="delivery" className="space-y-4 m-0">
                <div className="rounded-xl border border-[#d5eae5] bg-[#f8faf8] p-4 dark:border-dark-border dark:bg-dark-tertiary/40">
                  <div className="flex items-start gap-2.5">
                    <Truck className="mt-0.5 h-4 w-4 text-brand-700 dark:text-brand-400 shrink-0" />
                    <p className="text-xs text-[#637571] dark:text-dark-text-secondary">
                      The AI quotes these charges to customers, and the order
                      flow uses them to calculate the total. Keep any delivery
                      answers in your Q&A the same as these numbers. Set all
                      three charges to 0 if you don't deliver.
                    </p>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  {(
                    [
                      [
                        "inside-dhaka-fee",
                        "Inside Dhaka (৳)",
                        insideDhakaFee,
                        setInsideDhakaFee,
                      ],
                      [
                        "sub-dhaka-fee",
                        "Dhaka suburbs (৳)",
                        subDhakaFee,
                        setSubDhakaFee,
                      ],
                      [
                        "outside-dhaka-fee",
                        "Outside Dhaka (৳)",
                        outsideDhakaFee,
                        setOutsideDhakaFee,
                      ],
                    ] as const
                  ).map(([id, label, value, setValue]) => (
                    <div key={id} className="space-y-1.5">
                      <Label
                        htmlFor={id}
                        className="text-xs font-semibold text-slate-700 dark:text-dark-text-primary"
                      >
                        {label}
                      </Label>
                      <Input
                        id={id}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={10000}
                        value={value}
                        onChange={(e) => {
                          setValue(Number(e.target.value));
                          handleFieldChange();
                        }}
                        className="rounded-xl text-xs"
                      />
                    </div>
                  ))}
                </div>

                <div className="grid gap-4 border-t border-[#edf6f4] pt-4 dark:border-dark-border sm:grid-cols-3">
                  <div className="flex items-center space-x-2 sm:col-span-2">
                    <Checkbox
                      id="outside-dhaka-advance"
                      checked={outsideDhakaAdvanceRequired}
                      onCheckedChange={(checked) => {
                        setOutsideDhakaAdvanceRequired(Boolean(checked));
                        handleFieldChange();
                      }}
                    />
                    <label
                      htmlFor="outside-dhaka-advance"
                      className="text-xs font-medium leading-none cursor-pointer"
                    >
                      Outside Dhaka orders need an advance payment before
                      dispatch
                    </label>
                  </div>
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="outside-dhaka-advance-amount"
                      className="text-xs font-semibold text-slate-700 dark:text-dark-text-primary"
                    >
                      Advance amount (৳)
                    </Label>
                    <Input
                      id="outside-dhaka-advance-amount"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={10000}
                      disabled={!outsideDhakaAdvanceRequired}
                      value={outsideDhakaAdvanceAmount}
                      onChange={(e) => {
                        setOutsideDhakaAdvanceAmount(Number(e.target.value));
                        handleFieldChange();
                      }}
                      className="rounded-xl text-xs"
                    />
                  </div>
                </div>
              </TabsContent>
            </Tabs>

            {/* One save for persona, tone, directives, guardrails, Q&A and delivery */}
            <div className="mt-5 flex flex-col gap-3 border-t border-[#edf6f4] pt-5 dark:border-dark-border sm:flex-row sm:items-center sm:justify-end">
              <span
                className={cn(
                  "text-xs",
                  isDirty
                    ? "font-medium text-amber-700 dark:text-amber-400"
                    : "text-[#637571] dark:text-dark-text-secondary",
                )}
              >
                {isDirty ? "Unsaved changes" : "All changes saved"}
              </span>
              <Button
                onClick={handleSave}
                disabled={saving || !isDirty}
                className="rounded-xl brand-fill text-white shadow-sm text-xs font-medium"
              >
                {saving ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="mr-1.5 h-3.5 w-3.5" />
                )}
                {isAll ? "Save for all lines" : "Save Line Settings"}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
export default AiAgentSettings;
