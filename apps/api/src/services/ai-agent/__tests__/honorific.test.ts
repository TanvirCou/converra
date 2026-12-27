import { describe, expect, it } from "bun:test";
import { statedGender } from "../conversation/customer-gender.js";
import {
  addressCustomer,
  detectClientHonorific,
} from "../conversation/honorific-detector.js";
import { buildSystemPrompt, sanitizeAiReply } from "../gemini/prompts.js";

describe("detectClientHonorific", () => {
  it.each([
    ["friendly", "male", "Karim bhaiya", "Karim ভাইয়া"],
    ["friendly", "female", "Karim apu", "Karim আপু"],
    ["enthusiastic", "female", "Karim apu", "Karim আপু"],
    ["formal", "male", "Karim sir", "Karim স্যার"],
    ["formal", "female", "Karim ma'am", "Karim ম্যাম"],
  ] as const)("%s tone, %s", (tone, gender, banglish, bangla) => {
    const profile = detectClientHonorific("Md. Karim Uddin", gender, tone);
    expect(profile.salutationBanglish).toBe(banglish);
    expect(profile.salutationBangla).toBe(bangla);
    expect(profile.salutationEnglish).toBe(gender === "male" ? "sir" : "ma'am");
  });

  it("says nothing when the gender is not known", () => {
    const profile = detectClientHonorific("Mim", "neutral", "friendly");
    expect(profile.detectedFirstName).toBe("Mim");
    expect(profile.salutationBanglish).toBe("");
    expect(profile.salutationEnglish).toBe("");
  });

  it("skips titles before a woman's name", () => {
    expect(detectClientHonorific("Mst. Fatema", "female").salutationBanglish).toBe(
      "Fatema apu",
    );
  });
});

describe("addressCustomer", () => {
  const apu = detectClientHonorific("Fatema", "female", "friendly");
  const sir = detectClientHonorific("Karim", "male", "formal");
  // Both encodings of the Bangla letter য় occur in the source.
  const bangla = ["দুঃখিত ভাই\u09dfা, ছবিটি", "দুঃখিত ভাই\u09af\u09bcা, ছবিটি"];

  it("uses the word for this customer", () => {
    expect(addressCustomer("Dukkhito bhaiya, model ti nei.", apu)).toBe(
      "Dukkhito apu, model ti nei.",
    );
    expect(addressCustomer("Ji bhaiya! Eta amader", sir)).toBe("Ji sir! Eta amader");
    expect(addressCustomer("Bhaiya, order ti confirm", apu)).toBe(
      "Apu, order ti confirm",
    );
    for (const text of bangla) {
      expect(addressCustomer(text, apu)).toBe("দুঃখিত আপু, ছবিটি");
    }
  });

  it("leaves it out when not known", () => {
    expect(addressCustomer("Dukkhito bhaiya, model ti nei.")).toBe(
      "Dukkhito, model ti nei.",
    );
    expect(addressCustomer("Order Confirmed, Bhaiya!*")).toBe("Order Confirmed!*");
    expect(addressCustomer("Note:\nBhaiya, courier advance")).toBe(
      "Note:\nCourier advance",
    );
    for (const text of bangla) {
      expect(addressCustomer(text)).toBe("দুঃখিত, ছবিটি");
    }
  });
});

describe("statedGender", () => {
  it.each([
    "ami apu",
    "ami to apu!",
    "bhaiya na, apu bolun",
    "vai na apu",
    "ami ekjon meye",
    "amake apu bole daken",
    "I am a girl",
    "not sir, call me madam",
    "আমি আপু",
    "ভাইয়া না, আপু বলুন",
    "আমি একজন মহিলা",
  ])("woman: %s", (text) => expect(statedGender(text)).toBe("female"));

  it.each([
    "ami chele",
    "apu na, vai bolen",
    "I'm a man",
    "ami bhaiya",
    "আমি ছেলে",
    "আপু না, ভাই",
  ])("man: %s", (text) => expect(statedGender(text)).toBe("male"));

  it.each([
    "ami vai ekta order korbo",
    "ami apu apnader page theke kinte chai",
    "amake vai bolen dam koto",
    "apu dam koto?",
    "vai delivery charge koto",
    "ami meye der jonno dress khujchi",
    "ami meye na",
    "ami apu ke bolechi",
    "I'm a manager",
    "I am a man's shirt seller",
    "আমি আপু একটা অর্ডার করব",
    "আমি মেয়ের জন্য জামা খুঁজছি",
    "আমাকে ভাই বলেন দাম কত",
    "ভাইয়া ডেলিভারি চার্জ কত?",
    "",
  ])("nothing: %s", (text) => expect(statedGender(text)).toBeNull());
});

describe("prompt", () => {
  const prompt = (
    gender: "male" | "female" | "neutral",
    personaTone: "friendly" | "formal",
  ) =>
    buildSystemPrompt({
      storeName: "Test Store",
      personaName: "Maya",
      personaTone,
      businessHoursText: "10 AM - 8 PM",
      isWithinBusinessHours: true,
      insideDhakaFee: 0,
      subDhakaFee: 0,
      outsideDhakaFee: 0,
      outsideDhakaAdvanceRequired: false,
      outsideDhakaAdvanceAmount: 0,
      paymentMethods: [],
      customerName: "Fatema",
      customerHonorificProfile: detectClientHonorific("Fatema", gender, personaTone),
    });

  it("follows gender and tone in the rule and the examples", () => {
    expect(prompt("female", "friendly")).toContain('"Ji Fatema apu, bolun');
    expect(prompt("female", "formal")).toContain('"Ji Fatema ma\'am, bolun');
    expect(prompt("neutral", "friendly")).toContain('"Ji, bolun apnake');
    expect(prompt("neutral", "friendly")).toContain("Use NO gendered word");
  });
});

describe("sanitizeAiReply", () => {
  it("drops slash pairs instead of assuming a man", () => {
    expect(sanitizeAiReply("Ji bhaiya/apu, bolun", "banglish")).toBe("Ji, bolun");
    expect(sanitizeAiReply("Hello sir/ma'am! Welcome", "english")).toBe(
      "Hello! Welcome",
    );
    expect(sanitizeAiReply("জি ভাইয়া/আপু, বলুন", "bangla")).toBe("জি, বলুন");
  });
});
