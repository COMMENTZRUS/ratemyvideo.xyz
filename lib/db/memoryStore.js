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
};

export function getStore() {
  return store;
}

export function createId(prefix) {
  return `${prefix}_${nanoid(10)}`;
}
