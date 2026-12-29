import { type MemberPermissions, resolvePermissions } from "@converra/shared";
import type { InAppNotification } from "@/lib/api/types";
import { contact } from "./sales-reads";
import {
  type ChatMessage,
  type Contact,
  DemoError,
  dayOf,
  db,
  hourOf,
  me,
  memberName,
  type Note,
  now,
  shopName,
  sum,
  switchedOff,
  text,
} from "./store";

/* Everything outside the sales screens: chats, team, reports and settings. */

export interface DemoRequest {
  method: string;
  /** Without the query, as "/contacts/…". */
  path: string;
  query: URLSearchParams;
  // biome-ignore lint/suspicious/noExplicitAny: whatever the screen sent
  body: any;
}
/** Placeholders of the path come after the request. */
type Handler = (request: DemoRequest, ...ids: string[]) => unknown;

const data = <T>(value: T) => ({ data: value });
const page = <T>(rows: T[], query: URLSearchParams, limit = 20) => {
  const size = Number(query.get("limit") ?? limit);
  const offset = Number(query.get("offset") ?? 0);
  return {
    data: rows.slice(offset, offset + size),
    pagination: {
      total: rows.length,
      limit: size,
      offset,
      hasMore: offset + size < rows.length,
    },
  };
};
const none = { data: [] };
const ok = () => data({ success: true });

// ── Chats ───────────────────────────────────────────────────────────────────

const [line] = db.connections;

/** A chat is addressed by its contact or, on other channels, its thread. */
const chat = (id: string) =>
  db.contacts.find((c) => c.conversationId === id) ?? contact(id);
const messagesOf = (c: Contact) =>
  db.messages.filter((m) => m.contactId === c.id);
const nameOf = (c: Contact) => c.customName || c.name;
const tagsOf = (c: Contact) =>
  db.tags
    .filter((tag) => c.tagIds.includes(tag.id))
    .map(({ id, name, color }) => ({ id, name, color }));

/** Replies without a member behind them are the assistant's. */
const senderOf = (m: ChatMessage) =>
  m.fromMe ? (memberName(m.userId) ?? "Maya AI") : null;

const toMessage = (m: ChatMessage): Record<string, unknown> => {
  const c = contact(m.contactId);
  const original = m.replyTo && db.messages.find((row) => row.id === m.replyTo);
  return {
    id: m.id,
    messageId: m.id,
    whatsappMessageId: m.id,
    conversationId: c.id,
    contactId: c.id,
    threadId: c.channel === "whatsapp" ? c.id : c.conversationId,
    channel: c.channel,
    provider: c.provider,
    senderId: m.userId ?? "",
    senderType: m.fromMe ? "user" : "contact",
    senderJid: null,
    senderName: null,
    senderAvatarUrl: null,
    sentByUserId: m.userId,
    sentByUserName: senderOf(m),
    sentByUserAvatarUrl: null,
    sentByUserGravatarUrl: null,
    messageType: m.imageUrl ? "image" : "text",
    content: m.content,
    mediaUrl: m.imageUrl ?? null,
    metadata: m.imageUrl ? { mediaUrl: m.imageUrl } : {},
    replyToMessageId: m.replyTo ?? undefined,
    replyToMessage: original ? toMessage(original) : undefined,
    isForwarded: false,
    isStarred: m.isStarred,
    isDeleted: m.isDeleted,
    status: m.fromMe ? "read" : "delivered",
    seq: db.messages.indexOf(m) + 1,
    timestamp: m.at,
    createdAt: m.at,
    updatedAt: m.at,
    reactions: m.emoji
      ? [{ emoji: m.emoji, reactorJid: "me", isOwn: true, createdAt: m.at }]
      : [],
  };
};

const last = <T>(rows: T[]): T | undefined => rows[rows.length - 1];

const toContact = (c: Contact) => {
  const latest = last(messagesOf(c));
  const isWhatsApp = c.channel === "whatsapp";
  return {
    id: c.id,
    jid:
      isWhatsApp && c.phone
        ? `${c.phone.replace("+", "")}@s.whatsapp.net`
        : null,
    phoneNumber: c.phone,
    pushName: c.name,
    username: null,
    customName: c.customName,
    displayName: nameOf(c),
    name: nameOf(c),
    isGroup: false,
    isBlocked: c.isBlocked,
    isArchived: c.isArchived,
    archivedAt: null,
    profilePictureUrl: null,
    notesShared: null,
    lastMessageAt: latest?.at ?? c.createdAt,
    lastMessage: latest && {
      id: latest.id,
      messageId: latest.id,
      fromMe: latest.fromMe,
      sentByUserId: latest.userId,
      sentByUserName: senderOf(latest),
      messageType: latest.imageUrl ? "image" : "text",
      content: latest.content,
      status: latest.fromMe ? "read" : "delivered",
      timestamp: latest.at,
    },
    connection: isWhatsApp
      ? {
          id: line.id,
          name: line.name,
          phoneNumber: line.phoneNumber,
          status: "connected",
        }
      : null,
    unreadCount: c.unread,
    chatCount: 1,
    accountIds: [c.accountId],
    assignedTo: c.assignedTo,
    isOnline: false,
    lastSeen: null,
    createdAt: c.createdAt,
    updatedAt: c.createdAt,
    conversationStatus: c.status,
    activeCaseId: c.caseId,
    conversationId: c.conversationId,
    channel: c.channel,
    provider: c.provider,
  };
};

const toConversation = (c: Contact) => {
  const messages = messagesOf(c);
  const account = db.accounts.find((a) => a.id === c.accountId);
  return {
    id: c.conversationId,
    channelAccountId: c.accountId,
    channel: c.channel,
    provider: c.provider,
    kind: "direct",
    subject: null,
    externalThreadId: `t-${c.id.slice(0, 8)}`,
    firstMessageAt: messages[0]?.at ?? c.createdAt,
    lastMessageAt: last(messages)?.at ?? c.createdAt,
    lastMessagePreview: last(messages)?.content ?? null,
    unreadCount: c.unread,
    conversationStatus: c.status,
    legacyContactId: c.id,
    isArchived: c.isArchived,
    archivedAt: null,
    account: {
      displayName: account?.displayName ?? null,
      username: account?.username ?? null,
      status: "connected",
    },
    counterpart: { displayName: null, addressDisplay: null, avatarUrl: null },
  };
};

const newestChatFirst = (a: Contact, b: Contact) =>
  (last(messagesOf(b))?.at ?? b.createdAt).localeCompare(
    last(messagesOf(a))?.at ?? a.createdAt,
  );

function listContacts(query: URLSearchParams) {
  const q = query.get("search")?.trim().toLowerCase();
  const status = query.get("conversationStatus") ?? "all";
  const tagIds = query.get("tagIds")?.split(",");
  const account = query.get("connectionId");
  const archived = query.get("archived");
  return db.contacts
    .filter(
      (c) =>
        (!q ||
          nameOf(c).toLowerCase().includes(q) ||
          c.phone?.includes(q) ||
          messagesOf(c).some((m) => m.content.toLowerCase().includes(q))) &&
        (status === "all" || c.status === status) &&
        (!tagIds || tagIds.some((id) => c.tagIds.includes(id))) &&
        (!account || c.accountId === account) &&
        (query.get("assignedToMe") !== "true" || c.assignedTo === me.id) &&
        (query.get("unassigned") !== "true" || !c.assignedTo) &&
        (archived === null || c.isArchived === (archived === "true")),
    )
    .sort(newestChatFirst);
}

const caseOf = (c: Contact) => ({
  id: c.caseId ?? `case-${c.id}`,
  contactId: c.id,
  kind: "direct",
  status: c.status,
  openedAt: c.createdAt,
  openingMessageId: null,
  policyId: db.slaPolicy.id,
  responseTargetMinutes: 60,
  resolutionTargetMinutes: 480,
  reopenedFromCaseId: null,
  reopenReason: null,
  resolvedAt: c.status === "resolved" ? now() : null,
  resolvedBy: c.status === "resolved" ? me.id : null,
  resolutionOutcome: c.status === "resolved" ? "handled" : null,
  resolutionNotes: null,
  createdAt: c.createdAt,
  updatedAt: c.createdAt,
});

const setStatus =
  (status: Contact["status"]): Handler =>
  (_request, id) => {
    const c = chat(id);
    c.status = status;
    c.caseId = status === "resolved" ? null : `case-${c.id}`;
    return data(caseOf(c));
  };

/** Only the member who has the chat answers it, as in the app. */
function send(
  c: Contact,
  content: string,
  replyTo?: string,
  mediaUrl?: string | null,
) {
  const imageUrl = mediaUrl?.startsWith("data:image/") ? mediaUrl : undefined;
  if (!imageUrl && (mediaUrl || !text(content))) {
    throw switchedOff("Sending files");
  }
  if (c.assignedTo && c.assignedTo !== me.id) {
    throw new DemoError(
      "This conversation is assigned to another team member",
      403,
    );
  }
  if (!c.assignedTo) assign(c, me.id);
  if (c.status === "resolved") c.status = "open";
  const message: ChatMessage = {
    id: crypto.randomUUID(),
    contactId: c.id,
    fromMe: true,
    userId: me.id,
    content: content ?? "",
    imageUrl,
    replyTo: replyTo ?? null,
    isStarred: false,
    isDeleted: false,
    emoji: null,
    at: now(),
  };
  db.messages.push(message);
  return { success: true, message: toMessage(message) };
}

function assign(c: Contact, userId: string | null) {
  c.assignedTo = userId;
  c.assignedAt = userId && now();
}

const message = (id: string) => {
  const found = db.messages.find((m) => m.id === id);
  if (!found) throw new DemoError("Message not found.", 404);
  return found;
};

const assignmentOf = (c: Contact) =>
  c.assignedTo && {
    assignedTo: c.assignedTo,
    assignedToName: memberName(c.assignedTo) ?? "",
    assignedBy: me.id,
    assignedByName: me.name,
    assignedAt: c.assignedAt ?? c.createdAt,
  };

const toNote = (note: Note) => ({
  ...note,
  conversationId: note.contactId,
  userId: me.id,
  authorUserId: me.id,
  authorName: me.name,
  visibility: note.isShared ? "shared" : "private",
});
const notesOf = (id: string, isShared?: boolean) =>
  db.notes
    .filter(
      (n) =>
        n.contactId === chat(id).id &&
        (isShared === undefined || n.isShared === isShared),
    )
    .map(toNote);
function addNote(id: string, isShared: boolean, content: string) {
  const at = now();
  const note: Note = {
    id: crypto.randomUUID(),
    contactId: chat(id).id,
    isShared,
    content,
    createdAt: at,
    updatedAt: at,
  };
  db.notes.push(note);
  return data(toNote(note));
}
function editNote(noteId: string, content: string) {
  const note = db.notes.find((n) => n.id === noteId);
  if (!note) throw new DemoError("Note not found.", 404);
  note.content = content;
  note.updatedAt = now();
  return data(toNote(note));
}
function removeNote(noteId: string) {
  db.notes = db.notes.filter((n) => n.id !== noteId);
  return ok();
}

const escape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const findMessages = (q: string, contactId?: string | null) => {
  const wanted = q.trim().toLowerCase();
  return db.messages
    .filter(
      (m) =>
        m.content.toLowerCase().includes(wanted) &&
        (!contactId || m.contactId === chat(contactId).id),
    )
    .reverse()
    .map((m) => {
      const c = contact(m.contactId);
      const at = m.content.toLowerCase().indexOf(wanted);
      const end = at + wanted.length;
      return {
        id: m.id,
        contactId: c.id,
        conversationId: c.conversationId,
        contactName: nameOf(c),
        contactJid: null,
        isGroup: false,
        messageId: m.id,
        content: m.content,
        messageType: "text",
        timestamp: m.at,
        highlights: `${escape(m.content.slice(0, at))}<mark>${escape(m.content.slice(at, end))}</mark>${escape(m.content.slice(end))}`,
        rank: 1,
      };
    });
};
const findContacts = (q: string) =>
  db.contacts
    .filter(
      (c) =>
        nameOf(c).toLowerCase().includes(q.trim().toLowerCase()) ||
        c.phone?.includes(q.trim()),
    )
    .map(toContact);

// ── Reports ─────────────────────────────────────────────────────────────────

const DAY = 86_400_000;

function daysBetween(query: URLSearchParams) {
  const end = Date.parse(query.get("endDate") ?? now());
  const start = Date.parse(
    query.get("startDate") ?? new Date(end - 29 * DAY).toISOString(),
  );
  const days: string[] = [];
  for (let at = start; at <= end; at += DAY) days.push(dayOf(new Date(at)));
  const lastDay = dayOf(new Date(end));
  if (!days.includes(lastDay)) days.push(lastDay);
  return days;
}
const range = (query: URLSearchParams) => ({
  startDate: query.get("startDate"),
  endDate: query.get("endDate"),
});

/** How long the closed chats took, from the first message to the last. */
const resolved = () =>
  db.contacts
    .filter((c) => c.status === "resolved")
    .map((c) => {
      const messages = messagesOf(c);
      const closedAt = last(messages)?.at ?? c.createdAt;
      return {
        userId: c.assignedTo,
        day: dayOf(closedAt),
        minutes: Math.max(
          5,
          (Date.parse(closedAt) - Date.parse(messages[0]?.at ?? closedAt)) /
            60_000,
        ),
      };
    });
type Resolved = ReturnType<typeof resolved>;
const average = (rows: Resolved) =>
  rows.length > 0 ? sum(rows, (r) => r.minutes) / rows.length : 0;
const inRange = (query: URLSearchParams) => {
  const days = new Set(daysBetween(query));
  return resolved().filter((r) => days.has(r.day));
};
const resolutionStats = (rows: Resolved) => ({
  totalResolvedCases: rows.length,
  averageResolutionMinutes: average(rows),
  medianResolutionMinutes:
    rows.map((r) => r.minutes).sort((a, b) => a - b)[rows.length >> 1] ?? 0,
  withinSlaCount: rows.length,
  totalEvaluated: rows.length,
  slaComplianceRate: rows.length > 0 ? 100 : 0,
  overdueActiveCases: 0,
});

const percent = (part: number, whole: number) =>
  whole > 0 ? (part / whole) * 100 : 0;
const rounded = (value: number) => Math.round(value * 10) / 10;
const mean = (values: number[]) =>
  values.length > 0 ? sum(values, (value) => value) / values.length : 0;

/** Every time a customer waited: from their first message to the next reply. */
function waits(query: URLSearchParams) {
  const days = new Set(daysBetween(query));
  const target = Number(db.slaPolicy.targetMinutes);
  return db.contacts
    .flatMap((c) => {
      const rows: Array<{
        contact: Contact;
        asked: string;
        reply?: ChatMessage;
      }> = [];
      let asked: string | null = null;
      for (const m of messagesOf(c)) {
        if (!m.fromMe) asked ??= m.at;
        else if (asked) {
          rows.push({ contact: c, asked, reply: m });
          asked = null;
        }
      }
      if (asked) rows.push({ contact: c, asked });
      return rows;
    })
    .filter((row) => days.has(dayOf(row.asked)))
    .map((row) => {
      const minutes =
        (Date.parse(row.reply?.at ?? now()) - Date.parse(row.asked)) / 60_000;
      // A last "thank you" in a closed chat needs no reply.
      const excluded = !row.reply && row.contact.status === "resolved";
      return { ...row, minutes, excluded, late: !excluded && minutes > target };
    })
    .filter((row) => row.reply || row.late || row.excluded);
}
type Waits = ReturnType<typeof waits>;
const onTime = (rows: Waits) => {
  const counted = rows.filter((row) => !row.excluded);
  return percent(counted.filter((row) => !row.late).length, counted.length);
};
const waitStats = (rows: Waits) => {
  const minutes = rows
    .filter((row) => row.reply)
    .map((row) => row.minutes)
    .sort((a, b) => a - b);
  return {
    averageResponseTimeMinutes: mean(minutes),
    medianResponseTimeMinutes: minutes[minutes.length >> 1] ?? 0,
    maxResponseTimeMinutes: last(minutes) ?? 0,
    minResponseTimeMinutes: minutes[0] ?? 0,
    totalConversations: rows.filter((row) => !row.excluded).length,
    withinSlaCount: rows.filter((row) => !row.excluded && !row.late).length,
    slaComplianceRate: onTime(rows),
    excludedCount: rows.filter((row) => row.excluded).length,
  };
};

/** The same sums as the server's, over the messages of some days. */
function engagement(days: Set<string>) {
  const messages = db.messages.filter((m) => days.has(dayOf(m.at)));
  const received = messages.filter((m) => !m.fromMe);
  const wrote = new Set(received.map((m) => m.contactId));
  const answered = new Set(
    messages.filter((m) => m.fromMe).map((m) => m.contactId),
  );
  const active = new Set([...wrote, ...answered]).size;
  const twoWay = [...wrote].filter((id) => answered.has(id)).length;
  const replied = received.filter((m) => {
    const at = Date.parse(m.at);
    return db.messages.some(
      (r) =>
        r.fromMe &&
        r.contactId === m.contactId &&
        Date.parse(r.at) > at &&
        Date.parse(r.at) < at + DAY,
    );
  }).length;
  return {
    active,
    twoWay,
    sent: messages.length - received.length,
    received: received.length,
    activeRate: percent(active, db.contacts.length),
    twoWayRate: percent(twoWay, active),
    responseRate: percent(replied, received.length),
  };
}

// ── Settings ────────────────────────────────────────────────────────────────

const account = (id: string) => {
  const found = db.accounts.find((a) => a.id === id);
  if (!found) throw new DemoError("Channel not found.", 404);
  return found;
};

let isAiMuted = false;
const aiSettings = () => ({
  companyId: db.companyId,
  isMuted: isAiMuted,
  hasCustomApiKey: false,
  geminiApiKeyMasked: "",
  systemHasApiKey: true,
  primaryModel: "gemini-2.5-flash",
  fallbackModel: "gemini-3-flash-preview",
  updatedAt: null,
});
/** The AI rules changed so far, by line; "all" holds those for all lines. */
const aiChanges = new Map<string, object>();
const aiRules = (id: string) => ({
  companyId: db.companyId,
  enabled: true,
  personaName: "Maya",
  personaTone: "friendly",
  customInstructions: "",
  insideDhakaFee: 80,
  subDhakaFee: 120,
  outsideDhakaFee: 150,
  outsideDhakaAdvanceRequired: true,
  outsideDhakaAdvanceAmount: 120,
  paymentMethods: ["Cash on Delivery (COD)", "bKash Merchant", "Nagad"],
  faqs: [],
  updatedAt: null,
  storeName: shopName,
  ...(aiChanges.get(id) ?? aiChanges.get("all")),
});
const aiConnections = () =>
  [
    { id: line.id, name: line.name, channel: "whatsapp" },
    ...db.accounts.map((a) => ({
      id: a.id,
      name: a.displayName,
      channel: a.channel,
    })),
  ].map(({ id, name, channel }) => ({
    ...aiRules(id),
    storeName: aiRules(id).storeName || name,
    hasOwnRules: aiChanges.has(id),
    connectionId: id,
    connectionName: name,
    channel,
    phoneNumber: channel === "whatsapp" ? line.phoneNumber : null,
    jid: null,
    status: "connected",
  }));

function usage() {
  const month = dayOf(new Date()).slice(0, 7);
  return {
    members: db.members.length,
    businesses: db.sales.businesses.filter((b) => b.isActive).length,
    ordersPerMonth: db.sales.orders.filter(
      (o) => dayOf(o.createdAt).slice(0, 7) === month,
    ).length,
    connections: db.connections.length,
  };
}

function tagContact(id: string, tagId: string, isOn: boolean) {
  const c = chat(id);
  c.tagIds = c.tagIds.filter((t) => t !== tagId);
  if (isOn) c.tagIds.push(tagId);
  return ok();
}

const notifications: InAppNotification[] = [
  ...db.contacts
    .filter((c) => c.assignedTo === me.id)
    .slice(0, 2)
    .map((c) => ({
      notificationType: "assignment" as const,
      title: "Contact Assigned to You",
      message: `You are now responsible for “${nameOf(c)}”`,
      actionUrl: `/chat/${c.id}`,
    })),
  {
    notificationType: "system" as const,
    title: "WhatsApp connection offline",
    message: `“${line.name}” has been offline for at least five minutes. Open Connections to check its current status and reconnect if needed.`,
    actionUrl: "/settings/connections",
  },
].map((row, index, { length }) => {
  const createdAt = new Date(Date.now() - (index * 5 + 1) * 1_200_000);
  const isRead = index === length - 1;
  return {
    ...row,
    id: crypto.randomUUID(),
    userId: me.id,
    metadata: null,
    isRead,
    readAt: isRead ? createdAt.toISOString() : null,
    createdAt: createdAt.toISOString(),
  };
});
const unread = () => notifications.filter((n) => !n.isRead);
const markRead = (rows: InAppNotification[]) => {
  for (const row of rows) {
    row.isRead = true;
    row.readAt = new Date().toISOString();
  }
  return rows.length;
};

/** Adds to the audit log what the server would record. */
function record(
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown> | null = null,
) {
  db.audit.unshift({
    id: crypto.randomUUID(),
    userId: me.id,
    action,
    entityType,
    entityId,
    details,
    ipAddress: "203.0.113.10",
    createdAt: new Date().toISOString(),
    actor: { id: me.id, name: me.name, email: me.email },
  });
}
record("user.login", "user", me.id);

function deleteMessage(id: string) {
  const m = message(id);
  m.isDeleted = true;
  record("message.deleted", "message", id, {
    contactName: nameOf(chat(m.contactId)),
    messageCount: 1,
  });
  return ok();
}

/** Kept until the page reloads, like every change in the demo. */
function setAccess(userId: string, permissions: Partial<MemberPermissions>) {
  const member = db.members.find((m) => m.userId === userId);
  if (!member) throw new DemoError("Member not found.", 404);
  const before = member.effectivePermissions;
  const after = resolvePermissions(member.role, permissions);
  member.permissions = permissions;
  member.effectivePermissions = after;
  const names = (allowed: boolean) =>
    (Object.keys(after) as (keyof MemberPermissions)[])
      .filter((key) => before[key] !== after[key] && after[key] === allowed)
      .map((key) => key.replace("can_", "").replace(/_/g, " "))
      .join(", ");
  const [given, taken] = [names(true), names(false)];
  if (given || taken) {
    record("member.permissions_changed", "member", userId, {
      memberName: member.name,
      ...(given && { given }),
      ...(taken && { taken }),
    });
  }
  return data({ effectivePermissions: after });
}

const identity = ({ userId, name }: { userId: string; name: string }) => ({
  userId,
  name,
  avatarUrl: null,
  gravatarUrl: null,
});

const setAiPaused =
  (isPaused: boolean): Handler =>
  (_request, id) => {
    chat(id).aiPaused = isPaused;
    return data({ success: true, isPaused, tags: [] });
  };

const setArchived =
  (isArchived: boolean): Handler =>
  (_request, id) => {
    const c = chat(id);
    c.isArchived = isArchived;
    return data({ id, isArchived });
  };

/** ":id" stands for one part of the path. */
const ROUTES: Record<string, Handler> = {
  // Session
  "POST /auth/refresh": () => ({ tokens: { accessToken: "demo" } }),
  "POST /auth/login": () => ({
    user: db.user,
    tokens: { accessToken: "demo" },
  }),
  "POST /auth/logout": () => {
    // Leaving the demo is also the way to start it over.
    setTimeout(() => window.location.assign("/"), 0);
    return ok();
  },
  "POST /auth/registration-options": () => data({ enabled: false }),
  "GET /auth/me": () => data({ user: db.user }),
  "GET /companies": () => data([db.company]),
  "GET /platform/me": () => data({ isPlatformAdmin: false, twoFactor: null }),
  "GET /site": () => data(db.site),
  "GET /companies/trial": () => data({ available: false }),
  "GET /billing/plans": () => data(db.billing.plans),
  "GET /billing/status": () => data(db.billing.subscription),
  "GET /billing": () => data({ ...db.billing, usage: usage() }),

  // Chats
  "GET /contacts": ({ query }) => {
    const result = page(listContacts(query), query, 50);
    return { ...result, data: result.data.map(toContact) };
  },
  "GET /contacts/:id": (_request, id) => {
    const c = chat(id);
    return data({
      ...toContact(c),
      assignment: assignmentOf(c),
      tags: tagsOf(c),
      mergeEnabled: false,
    });
  },
  "PATCH /contacts/:id": ({ body }, id) => {
    const c = chat(id);
    if (body.customName !== undefined) c.customName = text(body.customName);
    if (body.isBlocked !== undefined) c.isBlocked = body.isBlocked;
    if (body.isArchived !== undefined) c.isArchived = body.isArchived;
    return data(toContact(c));
  },
  "GET /contacts/:id/chats": (_request, id) => {
    const c = chat(id);
    const isWhatsApp = c.channel === "whatsapp";
    const { jid, connection, lastMessageAt } = toContact(c);
    return data({
      chats: [
        {
          chatId: isWhatsApp ? c.id : c.conversationId,
          conversationId: isWhatsApp ? null : c.conversationId,
          contactId: c.id,
          channel: c.channel,
          provider: c.provider,
          accountId: c.accountId,
          accountName: isWhatsApp
            ? line.name
            : account(c.accountId).displayName,
          address: c.phone,
          connection,
          jid,
          displayName: nameOf(c),
          avatarUrl: null,
          lastMessageAt,
          unreadCount: c.unread,
        },
      ],
    });
  },
  "GET /contacts/:id/assignments": (_request, id) => {
    const assignment = assignmentOf(chat(id));
    return data(
      assignment
        ? [{ id: "current", ...assignment, unassignedAt: null, isActive: true }]
        : [],
    );
  },
  "GET /contacts/:id/first-chat-acknowledgment": () => ({
    required: false,
    notice: "",
    noticeVersion: "demo",
    guidanceUrl: "",
  }),
  "GET /contacts/:id/merge-suggestions": () => none,
  "GET /contacts/:id/merge-history": () => data({ merges: [] }),
  "POST /contacts/:id/assign": ({ body }, id) => {
    assign(chat(id), body?.targetUserId ?? me.id);
    return ok();
  },
  "DELETE /contacts/:id/assign": (_request, id) => {
    assign(chat(id), null);
    return ok();
  },
  "POST /contacts/:id/resolve": (request, id) => {
    setStatus("resolved")(request, id);
    return data({
      canonicalContactId: id,
      resolved: [id],
      alreadyResolved: [],
      skipped: [],
    });
  },
  "POST /contacts/:id/tags": ({ body }, id) => tagContact(id, body.tagId, true),
  "DELETE /contacts/:id/tags/:tag": (_request, id, tag) =>
    tagContact(id, tag, false),
  "GET /contacts/:id/notes/shared": ({ query }, id) =>
    page(notesOf(id, true), query),
  "GET /contacts/:id/notes/private": ({ query }, id) =>
    page(notesOf(id, false), query),
  "POST /contacts/:id/notes/shared": ({ body }, id) =>
    addNote(id, true, body.content),
  "POST /contacts/:id/notes/private": ({ body }, id) =>
    addNote(id, false, body.content),
  "PUT /contacts/:id/notes/:kind/:note": ({ body }, _id, _kind, note) =>
    editNote(note, body.content),
  "DELETE /contacts/:id/notes/:kind/:note": (_request, _id, _kind, note) =>
    removeNote(note),
  "GET /conversations": ({ query }) =>
    data(
      listContacts(query)
        .filter((c) => c.channel !== "whatsapp")
        .map(toConversation)
        .slice(0, Number(query.get("limit") ?? 50)),
    ),
  "GET /conversations/:id": (_request, id) => data(toConversation(chat(id))),
  "GET /conversations/:id/state": (_request, id) => {
    const c = chat(id);
    const active = c.status === "resolved" ? null : caseOf(c);
    return data({
      contactId: c.id,
      status: c.status,
      resolvedAt: null,
      resolvedBy: null,
      reopenedAt: null,
      reopenedBy: null,
      resolutionNotes: null,
      activeCaseId: active?.id ?? null,
      activeCase: active,
      hasCaseHistory: true,
    });
  },
  "GET /conversations/:id/messages": (_request, id) =>
    data({
      messages: messagesOf(chat(id)).reverse().map(toMessage),
      hasMore: false,
      nextCursor: null,
      remoteHistoryStatus: "unknown",
    }),
  "POST /conversations/:id/messages": ({ body }, id) => {
    const sent = send(
      chat(id),
      body.content,
      body.replyToMessageId,
      body.mediaUrl,
    );
    return { ...sent, messageId: sent.message.id, intentStatus: "sent" };
  },
  "POST /conversations/:id/read": (_request, id) => {
    chat(id).unread = 0;
    return data({ unreadCount: 0 });
  },
  "POST /conversations/:id/resolve": setStatus("resolved"),
  "POST /conversations/:id/reopen": setStatus("open"),
  "POST /conversations/:id/open": setStatus("open"),
  "POST /conversations/:id/resume": setStatus("open"),
  "POST /conversations/:id/pending": setStatus("pending"),
  "POST /conversations/:id/archive": setArchived(true),
  "POST /conversations/:id/unarchive": setArchived(false),
  "GET /conversations/:id/notes": (_request, id) => data(notesOf(id)),
  "POST /conversations/:id/notes": ({ body }, id) =>
    addNote(id, body.visibility !== "private", body.content),
  "PATCH /conversations/:id/notes/:note": ({ body }, _id, note) =>
    editNote(note, body.content),
  "DELETE /conversations/:id/notes/:note": (_request, _id, note) =>
    removeNote(note),
  "GET /conversations/:id/tags": (_request, id) => data(tagsOf(chat(id))),
  "POST /conversations/:id/tags": ({ body }, id) =>
    tagContact(id, body.tagId, true),
  "DELETE /conversations/:id/tags/:tag": (_request, id, tag) =>
    tagContact(id, tag, false),
  "GET /conversations/:id/assignment": (_request, id) => {
    const c = chat(id);
    return data(
      c.assignedTo && {
        id: "current",
        assigned_to: c.assignedTo,
        assigned_by: me.id,
        assigned_at: c.assignedAt,
      },
    );
  },
  "POST /conversations/:id/assign": ({ body }, id) => {
    assign(chat(id), body?.targetUserId ?? me.id);
    return ok();
  },
  "DELETE /conversations/:id/assign": (_request, id) => {
    assign(chat(id), null);
    return ok();
  },
  "POST /messages": ({ body }) =>
    send(
      chat(body.contactId),
      body.content,
      body.replyToMessageId,
      body.mediaUrl,
    ),
  "PATCH /messages/:id": ({ body }, id) => {
    const m = message(id);
    if (body.isStarred !== undefined) m.isStarred = body.isStarred;
    return data(toMessage(m));
  },
  "DELETE /messages/:id": (_request, id) => deleteMessage(id),
  "DELETE /conversations/:id/messages/:message": (_request, _id, id) =>
    deleteMessage(id),
  "POST /messages/:id/reaction": ({ body }, id) => {
    message(id).emoji = body.emoji || null;
    return data({ emoji: body.emoji, reactorJid: "me", isOwn: true });
  },
  "DELETE /messages/:id/reaction": (_request, id) => {
    message(id).emoji = null;
    return data({ emoji: "", reactorJid: "me", isOwn: true });
  },
  "GET /messages/scheduled": () => ({ success: true, scheduledMessages: [] }),
  "POST /messages/:id/forward": ({ body }, id) => {
    const targets: string[] = body.contactIds ?? [body.targetContactId];
    const sent = targets.map((to) => {
      const { content, imageUrl } = message(id);
      return send(chat(to), content, undefined, imageUrl);
    });
    const ids = sent.map((s) => s.message.id);
    return {
      success: true,
      forwardedMessageId: ids[0],
      forwardedMessageIds: ids,
      forwardedCount: ids.length,
      autoAssigned: false,
    };
  },
  "POST /actions/messages/typing": ok,
  "POST /actions/messages/read": ok,
  "GET /groups": ({ query }) => page([], query),
  "GET /tags": ({ query }) => page(db.tags, query, 100),
  "POST /tags": ({ body }) => {
    const tag = {
      id: crypto.randomUUID(),
      name: body.name,
      color: body.color ?? null,
      createdBy: me.id,
      createdAt: now(),
    };
    db.tags.push(tag);
    return data(tag);
  },
  "GET /search": ({ query }) => {
    const q = query.get("q") ?? "";
    return data({
      query: q,
      messages: findMessages(q).slice(0, 10),
      contacts: findContacts(q).slice(0, 10),
    });
  },
  "GET /search/messages": ({ query }) => {
    const q = query.get("q") ?? "";
    const within = query.get("conversationId") ?? query.get("contactId");
    return { query: q, ...page(findMessages(q, within), query) };
  },
  "GET /search/contacts": ({ query }) => {
    const q = query.get("q") ?? "";
    return { query: q, ...page(findContacts(q), query) };
  },

  // Reports
  "GET /analytics/dashboard": () => {
    const today = db.messages.filter((m) => dayOf(m.at) === dayOf(new Date()));
    return data({
      totalMessages: db.messages.length,
      totalContacts: db.contacts.length,
      activeUsers: db.members.length,
      messagesSentToday: today.filter((m) => m.fromMe).length,
      messagesReceivedToday: today.filter((m) => !m.fromMe).length,
      unreadConversations: db.contacts.filter((c) => c.unread > 0).length,
    });
  },
  "GET /analytics/messages": ({ query }) =>
    data({
      stats: daysBetween(query).map((date) => {
        const rows = db.messages.filter((m) => dayOf(m.at) === date);
        const sent = rows.filter((m) => m.fromMe).length;
        return { date, sent, received: rows.length - sent };
      }),
      meta: range(query),
    }),
  // Every chat in the sample data is text; files are switched off here.
  "GET /analytics/message-types": ({ query }) => {
    const days = new Set(daysBetween(query));
    const count = db.messages.filter((m) => days.has(dayOf(m.at))).length;
    return data(count > 0 ? [{ type: "text", count }] : []);
  },
  "GET /analytics/hourly": () =>
    data(
      Array.from({ length: 24 }, (_, hour) => ({
        hour,
        count: db.messages.filter((m) => hourOf(m.at) === hour).length,
      })),
    ),
  "GET /analytics/contacts": () => {
    const assigned = db.contacts.filter((c) => c.assignedTo).length;
    return data({
      total: db.contacts.length,
      withCustomName: db.contacts.filter((c) => c.customName).length,
      withTags: db.contacts.filter((c) => c.tagIds.length > 0).length,
      assigned,
      unassigned: db.contacts.length - assigned,
    });
  },
  "GET /analytics/contacts/trend": ({ query }) =>
    data({
      trend: daysBetween(query).map((date) => ({
        date,
        count: db.contacts.filter((c) => dayOf(c.createdAt) === date).length,
        cumulativeTotal: db.contacts.filter((c) => dayOf(c.createdAt) <= date)
          .length,
      })),
      meta: range(query),
    }),
  "GET /analytics/team": () =>
    data(
      db.members.map(({ userId, email }) => {
        const sent = db.messages.filter((m) => m.userId === userId);
        return {
          userId,
          email,
          messagesSent: sent.length,
          contactsAssigned: db.contacts.filter((c) => c.assignedTo === userId)
            .length,
          lastActive: last(sent)?.at ?? null,
        };
      }),
    ),
  "GET /analytics/engagement": ({ query }) => {
    const all = engagement(new Set(daysBetween(query)));
    return data({
      // Files are a fifth of the score, and the sample chats have none.
      engagementScore: Math.round(
        all.activeRate * 0.25 + all.twoWayRate * 0.25 + all.responseRate * 0.3,
      ),
      averageMessagesPerContact: rounded(
        (all.sent + all.received) / Math.max(all.active, 1),
      ),
      activeContactsRate: rounded(all.activeRate),
      activeContacts: all.active,
      totalContacts: db.contacts.length,
      twoWayConversationRate: rounded(all.twoWayRate),
      twoWayConversations: all.twoWay,
      mediaEngagementRate: 0,
      conversationsWithMedia: 0,
      responseRate: rounded(all.responseRate),
      messagesSent: all.sent,
      messagesReceived: all.received,
      meta: range(query),
    });
  },
  "GET /analytics/engagement/trend": ({ query }) =>
    data({
      trend: daysBetween(query).map((date) => {
        const day = engagement(new Set([date]));
        return {
          date,
          engagementScore: Math.round(
            day.activeRate * 0.5 + day.responseRate * 0.5,
          ),
          activeContacts: day.active,
          messagesSent: day.sent,
          messagesReceived: day.received,
          responseRate: rounded(day.responseRate),
        };
      }),
      meta: range(query),
    }),
  "GET /analytics/response-time": ({ query }) => {
    const stats = waitStats(waits(query));
    return data({
      ...stats,
      byKind: { direct: stats, group: waitStats([]) },
      meta: range(query),
    });
  },
  "GET /analytics/response-time/trend": ({ query }) => {
    const rows = waits(query);
    return data({
      trend: daysBetween(query).map((date) => {
        const day = rows.filter((row) => dayOf(row.asked) === date);
        return {
          date,
          averageResponseTimeMinutes: waitStats(day).averageResponseTimeMinutes,
          conversationCount: waitStats(day).totalConversations,
          slaComplianceRate: onTime(day),
        };
      }),
      meta: range(query),
    });
  },
  "GET /analytics/response-time/team": ({ query }) => {
    const rows = waits(query);
    return data({
      stats: db.members
        .map(({ userId, email }) => {
          const own = rows.filter((row) => row.reply?.userId === userId);
          return {
            userId,
            email,
            averageResponseTimeMinutes:
              waitStats(own).averageResponseTimeMinutes,
            totalResponses: own.length,
            slaComplianceRate: onTime(own),
          };
        })
        .sort(
          (a, b) => a.averageResponseTimeMinutes - b.averageResponseTimeMinutes,
        ),
      meta: range(query),
    });
  },
  "GET /analytics/sla-breaches": ({ query }) =>
    data({
      breaches: waits(query)
        .filter((row) => row.late)
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, Number(query.get("limit") ?? 50))
        .map((row) => ({
          contactId: row.contact.id,
          contactName: nameOf(row.contact),
          inboundMessageTime: row.asked,
          responseTime: row.reply?.at ?? null,
          responseMinutes: row.minutes,
          respondedBy: row.reply?.userId ?? null,
        })),
      meta: range(query),
    }),
  "GET /conversations/stats/resolution": ({ query }) => {
    const stats = resolutionStats(inRange(query));
    return data({
      ...stats,
      byKind: { direct: stats, group: resolutionStats([]) },
    });
  },
  "GET /conversations/stats/resolution-team": ({ query }) =>
    data({
      stats: db.members.map(({ userId, email }) => {
        const rows = inRange(query).filter((r) => r.userId === userId);
        return { userId, email, ...resolutionStats(rows) };
      }),
    }),
  "GET /conversations/stats/resolution-trend": ({ query }) => {
    const rows = resolved();
    return data({
      trend: daysBetween(query).map((date) => {
        const closed = rows.filter((r) => r.day === date);
        return {
          date,
          resolvedCount: closed.length,
          averageResolutionMinutes: average(closed),
          slaComplianceRate: closed.length > 0 ? 100 : 0,
        };
      }),
    });
  },
  "GET /conversations/stats/resolution-breaches": () => none,

  // Team and settings
  "GET /companies/:id/member-identities": () => data(db.members.map(identity)),
  "GET /companies/:id/members": ({ query }) => {
    const q = query.get("search")?.trim().toLowerCase() ?? "";
    const role = query.get("role") ?? "all";
    return page(
      db.members.filter(
        (m) =>
          `${m.name} ${m.email}`.toLowerCase().includes(q) &&
          (role === "all" || (m as { role?: string }).role === role),
      ),
      query,
    );
  },
  "PATCH /companies/:id/members/:user": ({ body }, _id, userId) => {
    const member = db.members.find((m) => m.userId === userId);
    if (!member) throw new DemoError("Member not found.", 404);
    const oldRole = member.role;
    if (oldRole !== body.role) {
      member.role = body.role;
      member.permissions = {};
      member.effectivePermissions = resolvePermissions(member.role);
      record("member.role_changed", "member", userId, {
        memberName: member.name,
        oldRole,
        newRole: member.role,
      });
    }
    return data(member);
  },
  "PATCH /companies/:id/members/:user/permissions": ({ body }, _id, userId) =>
    setAccess(userId, body),
  "POST /companies/:id/members/:user/permissions/reset": (_, _id, userId) =>
    setAccess(userId, {}),
  "GET /companies/:id/invitations": ({ query }) => page([], query),
  "GET /companies/:id/meta-app": () => data(null),
  "GET /companies/:id/sla-policy": () => data(db.slaPolicy),
  "GET /companies/:id/sla-policy/history": () => data([db.slaPolicy]),
  "GET /audit": ({ query }) => {
    const user = query.get("userId");
    const action = query.get("action");
    const from = query.get("startDate") ?? "";
    const to = query.get("endDate") ?? "9";
    return page(
      db.audit.filter(
        (row) =>
          (!user || row.userId === user) &&
          (!action || row.action === action) &&
          row.createdAt >= from &&
          row.createdAt <= to,
      ),
      query,
    );
  },
  "GET /audit/actions": () => data(db.auditActions),
  "GET /audit/actors": () =>
    data([{ id: me.id, name: me.name, email: me.email }]),
  "GET /notifications": ({ query }) => {
    const rows = query.get("unreadOnly") === "true" ? unread() : notifications;
    const { data: shown, pagination } = page(rows, query, 25);
    const { total, limit, offset } = pagination;
    return {
      data: shown,
      meta: { total, unreadCount: unread().length, limit, offset },
    };
  },
  "GET /notifications/count": () => data({ unreadCount: unread().length }),
  "POST /notifications/read-all": () =>
    data({ markedAsRead: markRead(unread()) }),
  "PATCH /notifications/:id/read": (_request, id) => {
    const found = notifications.find((n) => n.id === id);
    if (!found) throw new DemoError("Notification not found.", 404);
    markRead([found]);
    return data(found);
  },
  "DELETE /notifications/:id": (_request, id) => {
    const index = notifications.findIndex((n) => n.id === id);
    if (index < 0) throw new DemoError("Notification not found.", 404);
    notifications.splice(index, 1);
    return data({ deleted: true });
  },
  "GET /notifications/preferences": () => data(db.notificationPreferences),
  "PATCH /notifications/preferences": ({ body }) =>
    data(Object.assign(db.notificationPreferences, body)),
  "DELETE /notifications/push/subscriptions": ok,
  "GET /notifications/push/status": () =>
    data({ configured: false, subscribed: false, publicKey: null }),
  "GET /whatsapp/connections": () => ({
    success: true,
    data: db.connections,
    meta: { total: 1, limits: { current: 1, max: 10, available: 9 } },
  }),
  "GET /whatsapp/connections/archived": () => ({ success: true, data: [] }),
  "GET /whatsapp/status": () => ({ success: true, data: line }),
  "GET /whatsapp/sync-status": () => ({
    success: true,
    data: { syncing: false, connections: [] },
  }),
  "GET /channel-accounts": () => data(db.accounts),
  "GET /channel-accounts/providers": () =>
    data(
      [
        ["whatsapp", "whatsapp_linked_device"],
        ["telegram", "telegram_bot"],
        ["messenger", "meta_cloud"],
        ["instagram", "meta_cloud"],
      ].map(([channel, provider]) => ({
        channel,
        provider,
        available: true,
        unavailableReason: null,
      })),
    ),
  "GET /channel-accounts/:id": (_request, id) => data(account(id)),
  "GET /channel-accounts/:id/capabilities": (_request, id) =>
    data(db.capabilities[account(id).id]),
  "GET /quick-replies": ({ query }) => page(db.quickReplies, query, 50),
  "GET /quick-replies/auto-reply": () => data(db.autoReply),
  "PUT /quick-replies/auto-reply": ({ body }) =>
    data(Object.assign(db.autoReply, body)),
  "GET /quick-replies/search/:shortcut": (_request, shortcut) => {
    const reply = db.quickReplies.find((r) => r.shortcut === shortcut);
    if (!reply) throw new DemoError("Quick reply not found", 404);
    return data(reply);
  },
  "POST /quick-replies": ({ body }) => {
    const at = now();
    const reply = {
      id: crypto.randomUUID(),
      ...body,
      createdBy: me.id,
      createdAt: at,
      updatedAt: at,
    };
    db.quickReplies.unshift(reply);
    return data(reply);
  },
  "PUT /quick-replies/:id": ({ body }, id) => data(editReply(id, body)),
  "PATCH /quick-replies/:id": ({ body }, id) => data(editReply(id, body)),
  "DELETE /quick-replies/:id": (_request, id) => {
    db.quickReplies = db.quickReplies.filter((r) => r.id !== id);
    return ok();
  },
  "GET /labels": ({ query }) => page([], query, 50),
  "GET /labels/status": () =>
    data({
      totalLabels: 0,
      linkedLabels: 0,
      unlinkedLabels: 0,
      totalTags: db.tags.length,
      linkedTags: 0,
      lastSyncAt: null,
    }),
  "GET /labels/tags/with-status": () =>
    data(
      db.tags.map((tag) => ({
        ...tag,
        whatsappLabelId: null,
        syncedAt: null,
        linkedLabel: null,
      })),
    ),
  "GET /catalogs": () => none,
  "GET /catalogs/status": () =>
    data({
      totalCatalogs: 0,
      activeCatalogs: 0,
      totalProducts: 0,
      lastSyncAt: null,
    }),
  "GET /bulk-jobs": ({ query }) => page([], query),
  "GET /api-tokens": () => none,
  "GET /api-tokens/connected-apps": () => none,

  // AI assistant
  "GET /ai-agent/settings": () => data(aiSettings()),
  "POST /ai-agent/models": () =>
    data({
      models: [
        {
          id: "gemini-2.5-flash",
          name: "Gemini 2.5 Flash",
          description: "",
          isRecommended: true,
        },
        {
          id: "gemini-3-flash-preview",
          name: "Gemini 3 Flash",
          description: "",
          isRecommended: false,
        },
      ],
    }),
  "POST /ai-agent/toggle-mute": ({ body }) => {
    isAiMuted = Boolean(body.isMuted);
    return data({ success: true, isMuted: isAiMuted });
  },
  "GET /ai-agent/bkash-number": () =>
    data({ bkashNumber: db.sales.settings.bkashNumber }),
  "PUT /ai-agent/bkash-number": ({ body }) => {
    db.sales.settings.bkashNumber = text(body.bkashNumber);
    return data({ bkashNumber: db.sales.settings.bkashNumber });
  },
  "GET /ai-agent/connections/overview": () => data(aiConnections()),
  "GET /ai-agent/connections/:id/settings": (_request, id) =>
    data(
      id === "all"
        ? aiRules("all")
        : aiConnections().find((c) => c.connectionId === id),
    ),
  "PUT /ai-agent/connections/:id/settings": ({ body }, id) => {
    aiChanges.set(id, { ...aiRules(id), ...body });
    return data(aiRules(id));
  },
  "DELETE /ai-agent/connections/own-settings": () => {
    for (const id of aiChanges.keys()) if (id !== "all") aiChanges.delete(id);
    return ok();
  },
  "DELETE /ai-agent/connections/:id/settings": (_request, id) => {
    aiChanges.delete(id);
    return ok();
  },
  "GET /ai-agent/contacts/:id/status": (_request, id) =>
    data({
      isPaused: chat(id).aiPaused,
      needsHuman: false,
      hasComplaint: false,
      tags: tagsOf(chat(id)).map((tag) => tag.name),
    }),
  "POST /ai-agent/contacts/:id/pause": setAiPaused(true),
  "POST /ai-agent/contacts/:id/resume": setAiPaused(false),
};

function editReply(id: string, change: object) {
  const reply = db.quickReplies.find((r) => r.id === id);
  if (!reply) throw new DemoError("Quick reply not found.", 404);
  return Object.assign(reply, change);
}

const routes = Object.entries(ROUTES)
  .map(([key, handler]) => {
    const [method, path] = key.split(" ");
    return { method, parts: path.split("/"), handler };
  })
  // "/search/messages" is asked before "/search/:id" would be.
  .sort(
    (a, b) =>
      a.parts.filter((p) => p[0] === ":").length -
      b.parts.filter((p) => p[0] === ":").length,
  );

export function answerInbox(request: DemoRequest): unknown {
  const parts = request.path.split("/").map(decodeURIComponent);
  const route = routes.find(
    (r) =>
      r.method === request.method &&
      r.parts.length === parts.length &&
      r.parts.every((part, i) => part[0] === ":" || part === parts[i]),
  );
  if (!route) throw switchedOff();
  return route.handler(
    request,
    ...parts.filter((_, i) => route.parts[i][0] === ":"),
  );
}
