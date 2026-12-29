import { canvasToBlob } from "@/lib/workspace-logo";
import type { InvoiceContent } from "./invoice-content";

/** Narrow, because customers read it on a phone. */
const WIDTH = 480;
const MARGIN = 28;
const RIGHT = WIDTH - MARGIN;
const INNER = RIGHT - MARGIN;
const LOGO = 64;
/** Phones refuse to make a picture with more pixels than this. */
const MAX_PIXELS = 16_000_000;

/** What a reader sees as one letter: a Bengali one keeps its signs. */
const LETTERS = /[\s\S](?:\p{M}|\u200d|(?<=\u09cd)\p{L})*/gu;

/** Breaks text where it no longer fits, inside a word when it has to. */
export function wrapText(
  text: string,
  width: number,
  measure: (text: string) => number,
): string[] {
  return text.split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (measure(longer) <= width) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const letter of word.match(LETTERS) ?? []) {
        if (line && measure(line + letter) > width) {
          lines.push(line);
          line = "";
        }
        line += letter;
      }
    }
    return [...lines, line];
  });
}

/** Lays the invoice out and returns its height. Drawn twice: once to measure. */
function draw(
  context: CanvasRenderingContext2D,
  content: InvoiceContent,
  logo: HTMLImageElement | null,
  family: string,
): number {
  let y = MARGIN;
  const font = (size: number, bold = false) => {
    context.font = `${bold ? 700 : 400} ${size}px ${family}`;
  };
  const write = (
    text: string,
    { size = 16, bold = false, x = MARGIN, width = INNER, color = "#000" } = {},
  ) => {
    font(size, bold);
    context.fillStyle = color;
    for (const line of wrapText(
      text,
      width,
      (part) => context.measureText(part).width,
    )) {
      y += size * 1.45;
      context.fillText(line, x, y - size * 0.35);
    }
  };
  /** A label with its amount at the right, level with the first line. */
  const row = (label: string, amount: string, size = 16, bold = false) => {
    font(size, bold);
    const amountWidth = context.measureText(amount).width;
    context.fillStyle = "#000";
    context.fillText(amount, RIGHT - amountWidth, y + size * 1.1);
    write(label, { size, bold, width: INNER - amountWidth - 16 });
  };
  const rule = (color: string, thickness = 1) => {
    y += 10;
    context.fillStyle = color;
    context.fillRect(MARGIN, y, INNER, thickness);
    y += thickness + 6;
  };

  if (logo) {
    const scale = LOGO / Math.max(logo.naturalWidth, logo.naturalHeight, 1);
    const height = logo.naturalHeight * scale;
    context.drawImage(logo, MARGIN, y, logo.naturalWidth * scale, height);
    y += height + 8;
  }
  write(content.shopName, { size: 22, bold: true });
  for (const line of content.shopLines) write(line, { color: "#404040" });
  y += 18;
  write(content.title, { size: 20, bold: true });
  for (const line of content.facts) write(line);
  if (content.stopped) write(content.stopped, { bold: true });
  y += 14;
  write("Bill to", { bold: true });
  for (const line of content.billTo) write(line);
  y += 8;

  rule("#000", 2);
  for (const [index, item] of content.items.entries()) {
    if (index > 0) rule("#d4d4d4");
    row(item.name, item.amount);
    if (item.quantity !== null && item.price !== null) {
      write(`${item.quantity} × ${item.price}`, { size: 14, color: "#525252" });
    }
  }
  rule("#000", 2);
  for (const { label, value, strong } of content.totals) {
    row(label, value, strong ? 18 : 15, strong);
  }

  if (content.bkash || content.note) {
    rule("#d4d4d4");
    if (content.bkash) write(`Pay by bKash: ${content.bkash}`, { bold: true });
    if (content.note) write(content.note);
  }
  return Math.ceil(y + MARGIN);
}

/** The invoice as a picture every messaging app opens by itself. */
export async function invoicePicture(
  content: InvoiceContent,
  logoUrl: string | null,
): Promise<File> {
  const logo = logoUrl ? await loadLogo(logoUrl) : null;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image processing is unavailable");
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  const height = draw(context, content, logo, family);
  const scale = Math.min(2.5, Math.sqrt(MAX_PIXELS / (WIDTH * height)));
  // A new size also wipes what the measuring left behind.
  canvas.width = Math.floor(WIDTH * scale);
  canvas.height = Math.floor(height * scale);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  draw(context, content, logo, family);
  const blob = await canvasToBlob(canvas, "image/jpeg", 0.92);
  return new File([blob], `${content.title}.jpg`, { type: "image/jpeg" });
}

/** An invoice without its logo is better than none. */
async function loadLogo(url: string): Promise<HTMLImageElement | null> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    return image;
  } catch {
    return null;
  }
}
