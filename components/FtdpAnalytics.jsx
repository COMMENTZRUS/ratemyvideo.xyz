"use client";

import { useCallback, useEffect, useRef } from "react";
import Script from "next/script";

const FTDP_ENDPOINT = "https://ftdp-node-production.up.railway.app";
const FTDP_SDK_SRC = "https://fairtradedata.org/sdk/ftdp-snippet.js";

/**
 * Privacy-preserving FTDP v1.7.0 analytics loader.
 * - Only loads in production when both deployment ID and Solana wallet env vars are configured.
 * - Disables form and cookie auto-capture so private access codes, DM inputs, emails, and session cookies are never collected.
 * - Initializes cleanly via Next.js `<Script onLoad>` instead of polling intervals.
 */
export function FtdpAnalytics({ namespace = "ratemyvideo.xyz" }) {
  const isProd = process.env.NODE_ENV === "production";
  const deploymentId = String(process.env.NEXT_PUBLIC_FTDP_DEPLOYMENT_ID || "").trim();
  const solanaWallet = String(process.env.NEXT_PUBLIC_FTDP_SOLANA_WALLET || "").trim();
  const enabled = isProd && Boolean(deploymentId) && Boolean(solanaWallet);
  const initializedRef = useRef(false);

  const handleLoad = useCallback(() => {
    if (!enabled || initializedRef.current || typeof window === "undefined") return;
    if (window.FTDP && typeof window.FTDP.init === "function") {
      initializedRef.current = true;
      window.FTDP.init({
        endpoint: FTDP_ENDPOINT,
        deploymentId,
        namespace,
        consentFlags: "11",
        payoutRail: "solana-usdc",
        contributorSolanaWallet: solanaWallet,
        autoCapture: {
          pageViews: true,
          clicks: true,
          scrollDepth: true,
          forms: false,
          cookies: false,
        },
        compliance: {
          plan: "free-community",
          policyVersion: "2026-04",
          jurisdiction: "AUTO",
          defaultListSlug: "default-contacts",
        },
      });
    }
  }, [enabled, deploymentId, namespace, solanaWallet]);

  useEffect(() => {
    if (enabled && typeof window !== "undefined" && window.FTDP && !initializedRef.current) {
      handleLoad();
    }
  }, [enabled, handleLoad]);

  if (!enabled) return null;

  return <Script src={FTDP_SDK_SRC} strategy="afterInteractive" onLoad={handleLoad} />;
}
