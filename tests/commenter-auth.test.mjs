import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  isCommenterPrivyConfigured,
  isCommenterPrivyServerVerificationConfigured,
  isPrivyConfigured,
  isPrivyServerVerificationConfigured,
} from "../lib/auth/privy.js";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("Dual-Privy Commenter Login (Comment Protocol Privy in-app)", () => {
  it("resolves Comment Protocol Privy config independently from Creator Privy config", () => {
    const prevCreatorId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
    const prevCreatorSecret = process.env.PRIVY_APP_SECRET;
    const prevCommenterId = process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_PRIVY_APP_ID;
    const prevCommenterSecret = process.env.COMMENT_PROTOCOL_PRIVY_APP_SECRET;

    try {
      process.env.NEXT_PUBLIC_PRIVY_APP_ID = "creator_app_123";
      process.env.PRIVY_APP_SECRET = "creator_secret_123";
      delete process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_PRIVY_APP_ID;
      delete process.env.COMMENT_PROTOCOL_PRIVY_APP_SECRET;

      assert.equal(isPrivyConfigured(), true);
      assert.equal(isCommenterPrivyConfigured(), false);
      assert.equal(isCommenterPrivyServerVerificationConfigured(), false);
      assert.equal(isPrivyServerVerificationConfigured("creator"), true);
      assert.equal(isPrivyServerVerificationConfigured("commenter"), true);

      // Dedicated Comment Protocol Privy app configured without server secret -> fails closed
      process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_PRIVY_APP_ID = "comment_protocol_app_456";
      assert.equal(isCommenterPrivyConfigured(), true);
      assert.equal(isCommenterPrivyServerVerificationConfigured(), false);
      assert.equal(isPrivyServerVerificationConfigured("commenter"), false);
      assert.equal(isPrivyServerVerificationConfigured("creator"), true);

      // With secret configured -> both apps verified
      process.env.COMMENT_PROTOCOL_PRIVY_APP_SECRET = "comment_protocol_secret_456";
      assert.equal(isCommenterPrivyServerVerificationConfigured(), true);
      assert.equal(isPrivyServerVerificationConfigured("commenter"), true);
    } finally {
      if (prevCreatorId === undefined) delete process.env.NEXT_PUBLIC_PRIVY_APP_ID;
      else process.env.NEXT_PUBLIC_PRIVY_APP_ID = prevCreatorId;
      if (prevCreatorSecret === undefined) delete process.env.PRIVY_APP_SECRET;
      else process.env.PRIVY_APP_SECRET = prevCreatorSecret;
      if (prevCommenterId === undefined) delete process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_PRIVY_APP_ID;
      else process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_PRIVY_APP_ID = prevCommenterId;
      if (prevCommenterSecret === undefined) delete process.env.COMMENT_PROTOCOL_PRIVY_APP_SECRET;
      else process.env.COMMENT_PROTOCOL_PRIVY_APP_SECRET = prevCommenterSecret;
    }
  });

  it("opens Commenter Login in-app via Privy instead of linking out to commentprotocol.com", () => {
    const headerSrc = fs.readFileSync(path.join(ROOT, "components/SiteHeader.jsx"), "utf8");
    const providersSrc = fs.readFileSync(path.join(ROOT, "components/AppProviders.jsx"), "utf8");
    const sessionRouteSrc = fs.readFileSync(
      path.join(ROOT, "app/api/auth/session/route.js"),
      "utf8",
    );

    assert.ok(!headerSrc.includes("COMMENTER_LOGIN_URL"), "SiteHeader must not hardcode external COMMENTER_LOGIN_URL");
    assert.ok(!headerSrc.includes("commentprotocol.com/thread"), "Commenter Login must not link out to commentprotocol.com");
    assert.ok(headerSrc.includes("openCommenterLogin"), "SiteHeader must trigger in-app Commenter Privy login");
    assert.ok(headerSrc.includes("Commenter Login"), "SiteHeader must render Commenter Login button");
    assert.ok(
      providersSrc.includes("NEXT_PUBLIC_COMMENT_PROTOCOL_PRIVY_APP_ID"),
      "AppProviders must support Comment Protocol Privy App ID",
    );
    assert.ok(
      providersSrc.includes("<PrivyProvider key={activeAppId}"),
      "AppProviders must remount PrivyProvider cleanly when switching Privy app IDs",
    );
    assert.ok(
      sessionRouteSrc.includes("COMMENT_PROTOCOL_PRIVY_APP_SECRET"),
      "/api/auth/session must fail closed if Comment Protocol Privy secret is missing",
    );
  });
});
