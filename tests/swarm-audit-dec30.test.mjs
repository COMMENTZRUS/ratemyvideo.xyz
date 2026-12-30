import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  extractR2KeyFromUrl,
  signBunnyPlaybackUrl,
  signUploadReceipt,
  verifyPrivateMediaToken,
  verifyUploadReceipt,
} from "../lib/media/storage.js";
import { isClaimableSolanaWallet } from "../lib/revenue/splitter.js";
import { redactRpcApiKey } from "../lib/solana/config.js";
import { isRmvAdmin } from "../lib/auth/rmvAdmin.js";
import { signSessionToken, verifySessionToken } from "../lib/auth/sessionToken.js";
import { isSafeVideoBlobUrl } from "../lib/api/validation.js";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("Dec 30 Swarm Audit Regressions (RMV)", () => {
  it("C1 + C2 + H11: binds upload receipts to userId, extracts private R2 keys, and emits Bunny V2 path tokens", () => {
    const receipt = signUploadReceipt({
      userId: "usr_alice",
      provider: "bunny-stream",
      storageKey: "bunny:guid-123/usr_alice",
      videoGuid: "guid-123",
    });
    assert.ok(receipt);
    const ok = verifyUploadReceipt(receipt, "usr_alice");
    assert.equal(ok?.videoGuid, "guid-123");
    assert.equal(verifyUploadReceipt(receipt, "usr_bob"), null);

    const r2 = {
      bucket: "rmv-media",
      endpointHost: "acc123.r2.cloudflarestorage.com",
      publicBaseUrl: "https://media.ratemyvideo.xyz",
    };
    assert.equal(
      extractR2KeyFromUrl("https://acc123.r2.cloudflarestorage.com/rmv-media/rmv/usr_alice/cut.mp4", r2),
      "rmv/usr_alice/cut.mp4",
    );
    assert.equal(
      extractR2KeyFromUrl("https://media.ratemyvideo.xyz/rmv/usr_alice/cut.mp4", r2),
      "rmv/usr_alice/cut.mp4",
    );

    const signed = signBunnyPlaybackUrl({
      path: "/guid-abc/playlist.m3u8",
      tokenPath: "/guid-abc/",
      expiresInSeconds: 600,
      config: { cdnHostname: "vz-test.b-cdn.net", tokenAuthKey: "test-bunny-token-key" },
    });
    assert.ok(signed.includes("/bcdn_token="));
    assert.ok(signed.includes("token_path=%2Fguid-abc%2F/guid-abc/playlist.m3u8"));
  });

  it("H6: fails closed on private media verification in production when signing secrets are unset", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevMedia = process.env.MEDIA_SIGNING_SECRET;
    const prevSess = process.env.SESSION_SECRET;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.MEDIA_SIGNING_SECRET;
      delete process.env.SESSION_SECRET;
      assert.equal(verifyPrivateMediaToken("vid_123", "9999999999.deadbeef"), false);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevMedia === undefined) delete process.env.MEDIA_SIGNING_SECRET;
      else process.env.MEDIA_SIGNING_SECRET = prevMedia;
      if (prevSess === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = prevSess;
    }
  });

  it("H7 + L1 + M2: enforces future exp, creator-only admin authSource, and allowlisted media URLs", () => {
    const valid = signSessionToken({
      userId: "usr_1",
      privyUserId: "did:privy:admin1",
      authSource: "creator",
      exp: Math.floor(Date.now() / 1000) + 3600,
    });
    const parsed = verifySessionToken(valid);
    assert.equal(parsed?.authSource, "creator");

    const expiredTok = signSessionToken(
      { userId: "usr_1", privyUserId: "did:privy:admin1" },
      -5,
    );
    assert.equal(verifySessionToken(expiredTok), null);

    const prevAdmins = process.env.RMV_ADMIN_PRIVY_USER_IDS;
    try {
      process.env.RMV_ADMIN_PRIVY_USER_IDS = "did:privy:admin1";
      assert.equal(isRmvAdmin({ privyUserId: "did:privy:admin1", authSource: "creator" }), true);
      assert.equal(isRmvAdmin({ privyUserId: "did:privy:admin1", authSource: "commenter" }), false);
    } finally {
      if (prevAdmins === undefined) delete process.env.RMV_ADMIN_PRIVY_USER_IDS;
      else process.env.RMV_ADMIN_PRIVY_USER_IDS = prevAdmins;
    }

    assert.equal(isSafeVideoBlobUrl("https://evil.example/phish"), false);
    assert.equal(isSafeVideoBlobUrl("/api/videos/vid_123/media?token=123.abc"), true);
    assert.equal(isSafeVideoBlobUrl("https://abc.public.blob.vercel-storage.com/rmv/u1/cut.mp4"), true);
  });

  it("H9 + M7: rejects off-curve Solana PDAs and redacts path-based EVM/Solana RPC API keys", () => {
    const validKey = Keypair.generate().publicKey.toBase58();
    assert.equal(isClaimableSolanaWallet(validKey), true);

    const [pda] = PublicKey.findProgramAddressSync(
      [Buffer.from("escrow-seed")],
      new PublicKey("11111111111111111111111111111111"),
    );
    assert.equal(isClaimableSolanaWallet(pda.toBase58()), false);

    assert.ok(
      !redactRpcApiKey("https://eth-mainnet.g.alchemy.com/v2/superSecretAlchemyKey12345").includes(
        "superSecretAlchemyKey12345",
      ),
    );
    assert.ok(
      !redactRpcApiKey("https://mainnet.infura.io/v3/superSecretInfuraKey12345").includes(
        "superSecretInfuraKey12345",
      ),
    );
  });

  it("H16 + H3 + M10: FTDP disables forms/cookies, cron recovery exists, escrow-info is no-store", () => {
    const ftdpSrc = fs.readFileSync(path.join(ROOT, "components/FtdpAnalytics.jsx"), "utf8");
    const escrowInfoSrc = fs.readFileSync(
      path.join(ROOT, "app/api/solana/escrow-info/route.js"),
      "utf8",
    );
    const cronSrc = fs.readFileSync(
      path.join(ROOT, "app/api/cron/recover-settlements/route.js"),
      "utf8",
    );
    assert.ok(ftdpSrc.includes("forms: false"));
    assert.ok(ftdpSrc.includes("cookies: false"));
    assert.ok(escrowInfoSrc.includes("private, no-store"));
    assert.ok(escrowInfoSrc.includes("bountyId: bounty.id"));
    assert.ok(cronSrc.includes("recoverStaleSettlingBounties"));
  });
});
