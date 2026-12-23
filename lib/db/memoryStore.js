import { nanoid } from "nanoid";

const store = {
  users: [],
  videos: [],
  reviewRequests: [],
  reviews: [],
  reviewSummaries: [],
  contentReports: [],
  abCampaigns: [],
  abVariants: [],
  reviewerProfiles: [],
  ttTests: [],
  ttVariants: [],
  ttResponses: [],
  bounties: [],
  auctionBids: [],
  subscriptionPlans: [],
  stakes: [],
  feedbackNfts: [],
  predictionMarkets: [],
  predictionTrades: [],
  feedbackProofs: [],
  liveSessions: [],
  liveMessages: [],
  chatThreads: [],
  chatMessages: [],
  groupRooms: [],
  agentWebhooks: [],
  videoIterations: [],
  kycVerifications: [],
  payoutAccounts: [],
  payoutDestinations: [],
  walletLedger: [],
  escrowIntents: [],
  payoutBatches: [],
  payoutItems: [],
  videoAccessCodes: [],
  videoAccessGrants: [],
  tips: [],
  reviewVotes: [],
  spentTxRefs: [],
};

export function getStore() {
  return store;
}

export function resetStoreForTests() {
  for (const key of Object.keys(store)) {
    if (Array.isArray(store[key])) {
      store[key].length = 0;
    }
  }
}

export function createId(prefix) {
  return `${prefix}_${nanoid(10)}`;
}
