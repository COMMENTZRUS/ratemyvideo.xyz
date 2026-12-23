import { address } from "@solana/kit";

export const MEMO_PROGRAM_ADDRESS = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

/**
 * Spec-compliant SPL Memo v2 instruction builder matching `@solana-program/memo`'s
 * `getAddMemoInstruction`, used by `@privy-io/react-auth/solana`'s optional Ledger SIWS helper.
 */
export function getAddMemoInstruction({ memo = "", signers = [] } = {}) {
  return {
    programAddress: MEMO_PROGRAM_ADDRESS,
    accounts: Array.isArray(signers)
      ? signers.map((signer) => ({
          address: typeof signer === "string" ? address(signer) : signer.address,
          role: 2,
          signer,
        }))
      : [],
    data: new TextEncoder().encode(String(memo)),
  };
}
