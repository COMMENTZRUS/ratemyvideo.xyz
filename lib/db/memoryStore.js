import { nanoid } from "nanoid";

const store = {
  users: [],
  videos: [],
  reviewRequests: [],
  reviews: [],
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
};

export function getStore() {
  return store;
}

export function createId(prefix) {
  return `${prefix}_${nanoid(10)}`;
}
