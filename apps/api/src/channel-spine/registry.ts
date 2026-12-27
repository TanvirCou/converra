import {
  TelegramBotAdapter,
  TelegramBotApiTransport,
} from "@converra/adapter-telegram";
import {
  ChannelCredentialKeyError,
  resolveTelegramWebhookSecret,
} from "../services/channel-credential.service.js";
import { getTenantConnection } from "../services/tenant.service.js";
import { ChannelAdapterRegistry } from "./application/adapter-registry.js";
import { MetaMessengerAdapter } from "./providers/meta-messenger/adapter.js";
import {
  lastInboundAt,
  messengerTransportPorts,
} from "./providers/meta-messenger/ports.js";
import { MessengerSendTransport } from "./providers/meta-messenger/transport.js";
import { telegramTransportPorts } from "./providers/telegram-bot/ports.js";
import { WhatsAppLinkedDeviceAdapter } from "./providers/whatsapp-linked-device/adapter.js";
import { LinkedDeviceNatsTransport } from "./providers/whatsapp-linked-device/transport.js";

/** Composition root: provider imports are intentionally confined to this layer. */
export const channelAdapterRegistry = new ChannelAdapterRegistry();
channelAdapterRegistry.register(
  new WhatsAppLinkedDeviceAdapter(new LinkedDeviceNatsTransport()),
);
channelAdapterRegistry.register(
  new TelegramBotAdapter({
    resolveWebhookSecret: resolveTelegramWebhookSecret,
    isCredentialUnavailable: (error) =>
      error instanceof ChannelCredentialKeyError,
    outboundTransport: new TelegramBotApiTransport(telegramTransportPorts),
  }),
);
for (const channel of ["messenger", "instagram"] as const) {
  channelAdapterRegistry.register(
    new MetaMessengerAdapter(
      {
        transport: new MessengerSendTransport(messengerTransportPorts),
        lastInboundAt: async ({ companyId, conversationId }) =>
          lastInboundAt(await getTenantConnection(companyId), conversationId),
      },
      channel,
    ),
  );
}
