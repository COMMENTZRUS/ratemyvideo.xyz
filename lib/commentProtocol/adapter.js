import {
  attachSignature,
  buildSignatureMessageAsync,
  buildUnsignedComment,
} from "./canonical-comment";
import { CommentProtocolClient, flattenProtocolRoots, getRmvAppId } from "./constants";
import { computeTargetHash, reviewRequestThreadTarget } from "./target";

const client = new CommentProtocolClient();

export async function fetchReviewRequestComments(requestId) {
  if (!requestId) return [];
  const tree = await fetchReviewRequestThread(requestId);
  return flattenProtocolRoots(tree);
}

export async function fetchReviewRequestThread(requestId) {
  if (!requestId) return [];
  const target = reviewRequestThreadTarget(requestId);
  const targetHash = await computeTargetHash(target.type, target.id);
  return client.fetchThread(targetHash, getRmvAppId());
}

export async function postReviewRequestComment(input) {
  const target = reviewRequestThreadTarget(input.requestId);
  const unsigned = await buildUnsignedComment({
    author: input.walletAddress,
    target,
    body: input.body,
    parent: input.parentId ?? null,
    client: "ratemyvideo-web",
  });
  const message = await buildSignatureMessageAsync(unsigned);
  const signature = await input.signMessage(message, input.walletAddress);
  const signed = attachSignature(unsigned, signature);
  return client.postComment({
    comment: signed,
    parentId: input.parentId ?? null,
    accessToken: input.accessToken,
  });
}

export async function voteProtocolComment(commentId, isUpvote, accessToken) {
  await client.voteComment(commentId, isUpvote ? "up" : "down", accessToken);
}

export { client as protocolClient };
