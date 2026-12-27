import { describe, expect, it } from "bun:test";
import {
  buildMobileNavLinks,
  resolveActiveMobileNavKey,
} from "./mobile-navigation";

const WORKSPACE = "11111111-2222-3333-4444-555555555555";
const ALL: Parameters<typeof buildMobileNavLinks>[1] = {
  canViewSales: true,
  canViewDashboard: true,
  canSendBroadcasts: true,
};

describe("buildMobileNavLinks", () => {
  it("orders the bar as chat, sales, dashboard, broadcast", () => {
    expect(buildMobileNavLinks(WORKSPACE, ALL).map((link) => link.key)).toEqual(
      ["chat", "sales", "dashboard", "broadcasts"],
    );
  });

  it("encodes the workspace id into every destination", () => {
    const links = buildMobileNavLinks("a/b", ALL);
    expect(links.every((link) => link.path.startsWith("/w/a%2Fb/"))).toBe(true);
  });

  it("omits destinations the member cannot open", () => {
    expect(
      buildMobileNavLinks(WORKSPACE, {
        canViewSales: false,
        canViewDashboard: false,
        canSendBroadcasts: false,
      }).map((link) => link.key),
    ).toEqual(["chat"]);
  });

  it("keeps conversations reachable for the most restricted member", () => {
    const links = buildMobileNavLinks(WORKSPACE, {
      canViewSales: false,
      canViewDashboard: false,
      canSendBroadcasts: true,
    });
    expect(links.map((link) => link.key)).toEqual(["chat", "broadcasts"]);
  });
});

describe("resolveActiveMobileNavKey", () => {
  it("highlights chat for the whole inbox", () => {
    expect(resolveActiveMobileNavKey(`/w/${WORKSPACE}/chat`)).toBe("chat");
    expect(resolveActiveMobileNavKey(`/w/${WORKSPACE}/chat/contact-1`)).toBe(
      "chat",
    );
  });

  it("highlights sales on every sales screen", () => {
    expect(resolveActiveMobileNavKey(`/w/${WORKSPACE}/sales/orders`)).toBe(
      "sales",
    );
  });

  it("highlights the standalone destinations", () => {
    expect(resolveActiveMobileNavKey(`/w/${WORKSPACE}/dashboard`)).toBe(
      "dashboard",
    );
    expect(resolveActiveMobileNavKey(`/w/${WORKSPACE}/broadcasts`)).toBe(
      "broadcasts",
    );
  });

  it("highlights profile for everything the account sheet owns", () => {
    for (const destination of ["team", "audit", "settings", "notifications"]) {
      expect(resolveActiveMobileNavKey(`/w/${WORKSPACE}/${destination}`)).toBe(
        "profile",
      );
    }
  });

  it("still resolves the legacy non-workspace paths", () => {
    expect(resolveActiveMobileNavKey("/chat")).toBe("chat");
    expect(resolveActiveMobileNavKey("/dashboard")).toBe("dashboard");
  });
});
