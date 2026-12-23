"use client";

import { PLATFORM_FEE_PERCENT } from "@/lib/rmv/bountyScoring";
import { SolanaFundButton } from "@/components/SolanaFundButton";
import {
  AMOUNT_PRESETS,
  RAIL_OPTIONS,
  RULE_OPTIONS,
  SPLIT_OPTIONS,
} from "@/components/studio/studioConstants";
import styles from "@/app/v2/v2.module.css";

export function StudioStepBounty({
  visibility,
  setVisibility,
  requireAccessCode,
  setRequireAccessCode,
  bountyDollars,
  setBountyDollars,
  customAmount,
  setCustomAmount,
  railId,
  setRailId,
  ruleId,
  setRuleId,
  splitMode,
  setSplitMode,
  grossCents,
  feeSplit,
  selectedRail,
  selectedRule,
  selectedSplit,
  payoutPreview,
  busyStage,
  uploadPct,
  draftRequestId,
  selectedExistingVideo,
  hasPrivy,
  bountyRefreshKey,
  sessionUser,
  syncingAuth,
  onBack,
  onSubmit,
  onDraftFunded,
  flash,
}) {
  return (
    <form onSubmit={onSubmit}>
      <div className={styles.fieldGrid} style={{ marginTop: 0 }}>
        <div>
          <span className={styles.fieldLabel}>Who can find &amp; open this video?</span>
          <div className={styles.pillRow}>
            <button
              type="button"
              className={`${styles.pill} ${visibility === "public" ? styles.pillSelected : ""}`}
              onClick={() => setVisibility("public")}
            >
              🌐 Public on website
            </button>
            <button
              type="button"
              className={`${styles.pill} ${visibility === "private" ? styles.pillSelected : ""}`}
              onClick={() => setVisibility("private")}
            >
              🔒 Private direct link
            </button>
          </div>
          <p style={{ margin: "0.4rem 0 0", fontSize: "0.8rem", color: "#4f6d81" }}>
            {visibility === "public"
              ? "Displayed on Watch & Comment and Discover so anyone on the site can comment."
              : "Hidden from the website—only people you share the link with directly can open it."}
          </p>
          {visibility === "private" ? (
            <label
              style={{
                marginTop: "0.55rem",
                display: "inline-flex",
                alignItems: "center",
                gap: "0.45rem",
                fontSize: "0.84rem",
                fontWeight: 700,
                color: "#123e5c",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={requireAccessCode}
                onChange={(e) => setRequireAccessCode(e.target.checked)}
              />
              🔑 Gate with one-time only access codes (each code works once)
            </label>
          ) : null}
        </div>

        <div>
          <span className={styles.fieldLabel}>Commenter reward pool (USDC)</span>
          <div className={styles.pillRow}>
            {AMOUNT_PRESETS.map((preset) => {
              const isSelected = customAmount === "" && bountyDollars === preset.value;
              return (
                <button
                  key={preset.label}
                  type="button"
                  className={`${styles.pill} ${isSelected ? styles.pillSelected : ""}`}
                  onClick={() => {
                    setCustomAmount("");
                    setBountyDollars(preset.value);
                  }}
                >
                  <span>{preset.label}</span>
                  {preset.tag ? <span className={styles.pillTag}>{preset.tag}</span> : null}
                </button>
              );
            })}
            <input
              type="number"
              inputMode="decimal"
              min="0"
              step="1"
              placeholder="Custom $"
              aria-label="Custom USDC amount"
              className={`${styles.input} ${styles.customAmountInput}`}
              value={customAmount}
              onChange={(e) => setCustomAmount(e.target.value)}
            />
          </div>
        </div>

        {grossCents > 0 ? (
          <>
            <div>
              <span className={styles.fieldLabel}>Payment rail</span>
              <div className={styles.pillRow}>
                {RAIL_OPTIONS.map((rail) => (
                  <button
                    key={rail.id}
                    type="button"
                    className={`${styles.pill} ${railId === rail.id ? styles.pillSelected : ""}`}
                    onClick={() => setRailId(rail.id)}
                  >
                    {rail.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className={styles.fieldLabel}>Who gets paid?</span>
              <div className={styles.pillRow}>
                {RULE_OPTIONS.map((rule) => (
                  <button
                    key={rule.id}
                    type="button"
                    className={`${styles.pill} ${ruleId === rule.id ? styles.pillSelected : ""}`}
                    onClick={() => setRuleId(rule.id)}
                  >
                    {rule.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className={styles.fieldLabel}>Payout split type</span>
              <div className={styles.pillRow}>
                {SPLIT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`${styles.pill} ${splitMode === opt.id ? styles.pillSelected : ""}`}
                    onClick={() => setSplitMode(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p style={{ margin: "0.4rem 0 0", fontSize: "0.8rem", color: "#4f6d81" }}>
                {selectedSplit.hint}
              </p>
            </div>
          </>
        ) : null}
      </div>

      {/* Live transparent receipt */}
      <div className={styles.receipt}>
        {grossCents >= 100 ? (
          <>
            <span>
              <strong className={styles.receiptStrong}>
                ${(feeSplit.netPoolCents / 100).toFixed(2)} USDC
              </strong>{" "}
              {splitMode === "weighted" ? (
                <>
                  weighted across <strong>{selectedRule.summary}</strong>
                  {payoutPreview.shares.length > 0 ? (
                    <>
                      {" "}
                      (<strong>#1 ≈ ${(payoutPreview.topPayoutCents / 100).toFixed(2)}</strong> ·{" "}
                      <strong>
                        #{selectedRule.count} ≈ ${(payoutPreview.bottomPayoutCents / 100).toFixed(2)}
                      </strong>
                      )
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  split equally across <strong>{selectedRule.summary}</strong>
                  {payoutPreview.shares.length > 0 ? (
                    <>
                      {" "}
                      (<strong>≈ ${(payoutPreview.topPayoutCents / 100).toFixed(2)} each</strong>)
                    </>
                  ) : null}
                </>
              )}{" "}
              · {selectedRail.label}
            </span>
            <span style={{ opacity: 0.8 }}>
              ${(feeSplit.feeCents / 100).toFixed(2)} fee ({PLATFORM_FEE_PERCENT}%)
            </span>
          </>
        ) : (
          <span>
            <strong>Free feedback link</strong> — comments are still embedded and you can add a USDC bounty
            anytime.
          </span>
        )}
      </div>

      {busyStage ? (
        <div className={styles.progressWrap}>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: `${Math.max(8, uploadPct)}%` }} />
          </div>
          <p className={styles.progressLabel}>
            {busyStage} {uploadPct > 0 ? `${uploadPct}%` : ""}
          </p>
        </div>
      ) : null}

      {draftRequestId && grossCents >= 100 && selectedExistingVideo && hasPrivy ? (
        <div className={styles.fundBox} style={{ marginTop: "0.85rem" }}>
          <p style={{ margin: "0 0 0.5rem", fontSize: "0.84rem", fontWeight: 700, color: "#153a52" }}>
            Complete USDC funding to publish your video link:
          </p>
          <SolanaFundButton
            requestId={draftRequestId}
            refreshKey={bountyRefreshKey}
            onFunded={onDraftFunded}
            flash={flash}
          />
        </div>
      ) : null}

      <div className={styles.actions}>
        <button
          type="button"
          className={styles.btnSecondary}
          onClick={onBack}
          disabled={Boolean(busyStage)}
        >
          ← Back
        </button>
        <button type="submit" className={styles.btnPrimary} disabled={Boolean(busyStage) || syncingAuth}>
          {busyStage
            ? busyStage
            : !sessionUser
              ? grossCents >= 100
                ? `Creator Login & Fund $${(grossCents / 100).toFixed(2)} USDC →`
                : "Creator Login & Publish →"
              : grossCents >= 100
                ? `Fund $${(grossCents / 100).toFixed(2)} USDC & Publish →`
                : "Publish Free Link →"}
        </button>
      </div>
    </form>
  );
}
