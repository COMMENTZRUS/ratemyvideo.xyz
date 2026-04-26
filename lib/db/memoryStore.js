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
};

export function getStore() {
  return store;
}

export function createId(prefix) {
  return `${prefix}_${nanoid(10)}`;
}
