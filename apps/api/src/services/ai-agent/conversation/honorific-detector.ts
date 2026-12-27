/**
 * How the AI addresses a customer: "bhaiya"/"apu" or "sir"/"ma'am", or neither.
 *
 * Two things decide it: whether the customer is a man or a woman (see
 * customer-gender.ts) and the persona tone the merchant picked. When the gender
 * is not known nothing is said at all: "Ji, bolun" offends nobody, a wrong
 * "bhaiya" does.
 */

export type CustomerGender = "male" | "female" | "neutral";
export type HonorificTone = "friendly" | "formal" | "enthusiastic";

export interface ClientHonorificProfile {
  rawName: string | null;
  detectedFirstName: string | null;
  gender: CustomerGender;
  /** Empty when the gender is not known. */
  banglaHonorific: "ভাইয়া" | "আপু" | "স্যার" | "ম্যাম" | "";
  banglishHonorific: "bhaiya" | "apu" | "sir" | "ma'am" | "";
  englishHonorific: "sir" | "ma'am" | "";
  /** First name and honorific, e.g. "Karim bhaiya"; empty when not known. */
  salutationBangla: string;
  salutationBanglish: string;
  salutationEnglish: string;
}

const KINSHIP = {
  male: { bangla: "ভাইয়া", banglish: "bhaiya" },
  female: { bangla: "আপু", banglish: "apu" },
} as const;
const FORMAL = {
  male: { bangla: "স্যার", banglish: "sir" },
  female: { bangla: "ম্যাম", banglish: "ma'am" },
} as const;

/**
 * Clean and normalize raw WhatsApp sender or profile name:
 * Strips phone numbers, emojis, corporate roles (CEO, Admin, Co-founder), and company suffixes.
 */
export function cleanRawClientName(
  rawName: string | null | undefined,
): string | null {
  if (!rawName) return null;

  // 1. Remove emojis and non-alphanumeric noise (keep Latin, Bengali script, spaces)
  let cleaned = rawName
    .replace(
      /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu,
      "",
    )
    .trim();

  // 2. Reject pure phone numbers or JIDs (e.g. "8801940001001", "+880 1711...")
  if (/^[\d\s+\-().]+$/.test(cleaned) || cleaned.length < 2) {
    return null;
  }

  // 3. Remove professional role prefixes/suffixes like "CEO", "Co-founder", "Founder", "Admin", "Manager", "Ltd", "Inc"
  const corporateTitlesRegex =
    /\b(?:ceo|co-founder|founder|managing director|md|director|manager|admin|official|team|ltd|limited|inc|corp|technologies|solutions|soft|software)\b/gi;
  cleaned = cleaned.replace(corporateTitlesRegex, "").trim();

  // 4. Remove leading/trailing non-letters
  cleaned = cleaned.replace(/^[^a-zA-Z\u0980-\u09FF]+/, "").replace(/[^a-zA-Z\u0980-\u09FF]+$/, "").trim();

  if (!cleaned || cleaned.length < 2) {
    return null;
  }

  return cleaned;
}

function toTitleCase(str: string): string {
  if (!str) return "";
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
}

const NAME_PREFIXES = new Set([
  "mr",
  "md",
  "mohd",
  "dr",
  "engr",
  "adv",
  "mrs",
  "ms",
  "miss",
  "mst",
  "most",
  "mosammat",
  "মিঃ",
  "মোঃ",
  "মোছাঃ",
  "মোসাঃ",
  "ডঃ",
]);

/** The customer's first name and how to address them in each language. */
export function detectClientHonorific(
  clientName?: string | null,
  gender: CustomerGender = "neutral",
  tone: HonorificTone = "friendly",
): ClientHonorificProfile {
  const rawName = cleanRawClientName(clientName);
  const tokens = rawName?.split(/\s+/).filter(Boolean) ?? [];
  const firstName =
    tokens.find(
      (token) => !NAME_PREFIXES.has(token.toLowerCase().replace(/\./g, "")),
    ) ?? tokens[0];
  const detectedFirstName = firstName ? toTitleCase(firstName) : null;

  if (gender === "neutral") {
    return {
      rawName,
      detectedFirstName,
      gender,
      banglaHonorific: "",
      banglishHonorific: "",
      englishHonorific: "",
      salutationBangla: "",
      salutationBanglish: "",
      salutationEnglish: "",
    };
  }

  const words = (tone === "formal" ? FORMAL : KINSHIP)[gender];
  // "bhaiya" and "apu" do not exist in English, whatever the tone.
  const english = FORMAL[gender].banglish;
  const named = (honorific: string) =>
    [detectedFirstName, honorific].filter(Boolean).join(" ");
  return {
    rawName,
    detectedFirstName,
    gender,
    banglaHonorific: words.bangla,
    banglishHonorific: words.banglish,
    englishHonorific: english,
    salutationBangla: named(words.bangla),
    salutationBanglish: named(words.banglish),
    salutationEnglish: english,
  };
}

/** " Karim bhaiya" after a word such as "Ji", or "" when there is nothing to say. */
export function spaced(salutation: string): string {
  return salutation ? ` ${salutation}` : "";
}

const BHAIYA = "(?:ভাই(?:\u09df|\u09af\u09bc)া|[Bb]haiya)";
const OPENING_BHAIYA = new RegExp(`(^|\\n)${BHAIYA},\\s*(\\p{L})`, "gu");
const INNER_BHAIYA = new RegExp(`,?[ \\t]+(${BHAIYA})`, "gu");

/**
 * Canned replies are written to a "bhaiya". Put the right word for this
 * customer there instead, or take it out when we do not know one. Only for our
 * own fixed texts: in a customer's or the model's words it may mean a brother.
 */
export function addressCustomer(
  text: string,
  profile?: ClientHonorificProfile | null,
): string {
  const wordFor = (original: string) =>
    /^b/i.test(original)
      ? (profile?.banglishHonorific ?? "")
      : (profile?.banglaHonorific ?? "");
  return text
    .replace(OPENING_BHAIYA, (match, start: string, next: string) => {
      const word = wordFor(match.trimStart());
      return word
        ? `${start}${word.charAt(0).toUpperCase()}${word.slice(1)}, ${next}`
        : `${start}${next.toUpperCase()}`;
    })
    .replace(INNER_BHAIYA, (match, original: string) => {
      const word = wordFor(original);
      return word ? match.replace(original, word) : "";
    });
}
