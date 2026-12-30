/** Tables prefixed with rmv_ so this app can share a Neon DB with other products safely. */
export const schemaSql = `
create table if not exists rmv_users (
  id text primary key,
  privy_user_id text unique not null,
  wallet text default '',
  email text default '',
  created_at timestamptz default now()
);

create table if not exists rmv_videos (
  id text primary key,
  user_id text not null references rmv_users(id) on delete cascade,
  storage_key text not null,
  blob_url text default '',
  title text not null,
  description text default '',
  created_at timestamptz default now()
);

create index if not exists rmv_videos_user_id_idx on rmv_videos(user_id);

create table if not exists rmv_review_requests (
  id text primary key,
  video_id text not null references rmv_videos(id) on delete cascade,
  user_id text not null references rmv_users(id) on delete cascade,
  goals text default '',
  reviewer_target int not null default 10,
  status text default 'open',
  created_at timestamptz default now()
);

create index if not exists rmv_review_requests_status_idx on rmv_review_requests(status);
create index if not exists rmv_review_requests_user_id_idx on rmv_review_requests(user_id);

create table if not exists rmv_reviews (
  id text primary key,
  request_id text not null references rmv_review_requests(id) on delete cascade,
  reviewer_user_id text not null references rmv_users(id) on delete cascade,
  body text not null,
  created_at timestamptz default now(),
  unique(request_id, reviewer_user_id)
);

create index if not exists rmv_reviews_request_id_idx on rmv_reviews(request_id);

create table if not exists rmv_content_reports (
  id text primary key,
  reporter_privy_user_id text default '',
  target_type text not null,
  target_id text not null,
  reason text not null,
  notes text default '',
  status text default 'open',
  created_at timestamptz default now()
);
create index if not exists rmv_content_reports_status_idx on rmv_content_reports(status);

-- Structured feedback + A/B + reputation (additive migrations for existing DBs)
alter table rmv_review_requests add column if not exists template_slug text default 'general';
alter table rmv_review_requests add column if not exists review_mode text default 'full';
alter table rmv_review_requests add column if not exists hook_seconds int not null default 10;
alter table rmv_review_requests add column if not exists ab_campaign_id text default '';
alter table rmv_review_requests add column if not exists ab_label text default '';

alter table rmv_reviews add column if not exists scores jsonb default '{}'::jsonb;
alter table rmv_reviews add column if not exists keep_watching text default '';
alter table rmv_reviews add column if not exists timestamps jsonb default '[]'::jsonb;

create table if not exists rmv_review_templates (
  slug text primary key,
  name text not null,
  category text not null,
  weights jsonb not null default '{}'::jsonb,
  dropoff_prompt text default '',
  created_at timestamptz default now()
);

create table if not exists rmv_ab_campaigns (
  id text primary key,
  user_id text not null references rmv_users(id) on delete cascade,
  title text not null,
  created_at timestamptz default now()
);
create index if not exists rmv_ab_campaigns_user_idx on rmv_ab_campaigns(user_id);

create table if not exists rmv_ab_variants (
  id text primary key,
  campaign_id text not null references rmv_ab_campaigns(id) on delete cascade,
  video_id text not null references rmv_videos(id) on delete cascade,
  label text not null,
  review_request_id text default '',
  created_at timestamptz default now()
);
create index if not exists rmv_ab_variants_campaign_idx on rmv_ab_variants(campaign_id);

create table if not exists rmv_reviewer_profiles (
  user_id text primary key references rmv_users(id) on delete cascade,
  specialties text default '',
  credibility_score numeric default 0,
  reviews_completed int default 0,
  updated_at timestamptz default now()
);

insert into rmv_review_templates (slug, name, category, weights, dropoff_prompt) values
('general', 'General creative', 'youtube',
 '{"hook":1,"pacing":1,"clarity":1,"emotion":1,"conversion":1}',
 'Would you keep watching after this opening?'),
('product_ad', 'Product / performance ad', 'ads',
 '{"hook":2,"pacing":1,"clarity":1,"emotion":1,"conversion":2}',
 'Would you keep watching — and would you act on the CTA?'),
('tiktok_short', 'Short-form (TikTok / Reels)', 'tiktok',
 '{"hook":2,"pacing":2,"clarity":1,"emotion":1,"conversion":1}',
 'Scroll-stop check: would you keep watching?'),
('film_trailer', 'Film / long-form trailer', 'trailers',
 '{"hook":2,"pacing":2,"clarity":2,"emotion":2,"conversion":1}',
 'Theatrical hook: would you keep watching or buy a ticket?'),
('brand_spot', 'Brand / anthem spot', 'ads',
 '{"hook":1,"pacing":2,"clarity":2,"emotion":2,"conversion":1}',
 'Emotional resonance vs clarity of message?')
on conflict (slug) do nothing;

-- Platform extensions: discovery, iterations, proofs, settlement, summary cache
alter table rmv_videos add column if not exists is_public boolean default false;
alter table rmv_videos add column if not exists parent_video_id text default '';
alter table rmv_videos add column if not exists panorama_video_id text default '';

alter table rmv_reviews add column if not exists protocol_comment_id text default '';
alter table rmv_reviews add column if not exists protocol_cid text default '';
alter table rmv_reviews add column if not exists commitment_status text default '';
alter table rmv_reviews add column if not exists solana_commit_tx text default '';
alter table rmv_reviews add column if not exists solana_record_pubkey text default '';
alter table rmv_reviews add column if not exists attestation_tx text default '';

alter table rmv_review_requests add column if not exists audience_json jsonb default '{}'::jsonb;

alter table rmv_reviewer_profiles add column if not exists bio text default '';
alter table rmv_reviewer_profiles add column if not exists verified_expert boolean default false;

create table if not exists rmv_review_summaries (
  request_id text primary key references rmv_review_requests(id) on delete cascade,
  review_count int not null default 0,
  summary_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists rmv_tt_tests (
  id text primary key,
  user_id text not null references rmv_users(id) on delete cascade,
  title text not null,
  goals text default '',
  reviewer_target int not null default 10,
  status text default 'open',
  created_at timestamptz default now()
);
create index if not exists rmv_tt_tests_user_idx on rmv_tt_tests(user_id);

create table if not exists rmv_tt_variants (
  id text primary key,
  test_id text not null references rmv_tt_tests(id) on delete cascade,
  label text not null,
  thumbnail_url text not null,
  headline text not null,
  created_at timestamptz default now()
);
create index if not exists rmv_tt_variants_test_idx on rmv_tt_variants(test_id);

create table if not exists rmv_tt_responses (
  id text primary key,
  test_id text not null references rmv_tt_tests(id) on delete cascade,
  reviewer_user_id text not null references rmv_users(id) on delete cascade,
  picked_variant_id text not null references rmv_tt_variants(id) on delete cascade,
  body text not null,
  created_at timestamptz default now(),
  unique(test_id, reviewer_user_id)
);
create index if not exists rmv_tt_responses_test_idx on rmv_tt_responses(test_id);

create table if not exists rmv_bounties (
  id text primary key,
  review_request_id text not null references rmv_review_requests(id) on delete cascade,
  creator_user_id text not null references rmv_users(id) on delete cascade,
  amount_cents int not null default 0,
  min_top_percentile int not null default 10,
  status text default 'listed',
  asset text not null default 'USDC',
  chain_family text not null default 'solana',
  network text not null default 'devnet',
  chain_id int,
  token_address text not null default '',
  terms_note text not null default '',
  created_at timestamptz default now()
);
create index if not exists rmv_bounties_req_creator_idx on rmv_bounties(review_request_id, creator_user_id);
alter table rmv_bounties add column if not exists asset text not null default 'USDC';
alter table rmv_bounties add column if not exists chain_family text not null default 'solana';
alter table rmv_bounties add column if not exists network text not null default 'devnet';
alter table rmv_bounties add column if not exists chain_id int;
alter table rmv_bounties add column if not exists token_address text not null default '';
alter table rmv_bounties add column if not exists terms_note text not null default '';
alter table rmv_bounties add column if not exists platform_fee_bps int not null default 350;
alter table rmv_bounties add column if not exists split_mode text not null default 'equal';

create table if not exists rmv_auction_bids (
  id text primary key,
  review_request_id text not null references rmv_review_requests(id) on delete cascade,
  bidder_user_id text not null references rmv_users(id) on delete cascade,
  bid_cents int not null default 0,
  note text default '',
  created_at timestamptz default now()
);
create index if not exists rmv_auction_bids_req_idx on rmv_auction_bids(review_request_id);

create table if not exists rmv_subscription_plans (
  id text primary key,
  creator_user_id text not null references rmv_users(id) on delete cascade,
  name text not null,
  monthly_cents int not null default 0,
  reviews_quota int not null default 10,
  active boolean default true,
  created_at timestamptz default now()
);

create table if not exists rmv_stakes (
  id text primary key,
  user_id text not null references rmv_users(id) on delete cascade,
  context_type text not null,
  context_id text not null,
  amount_label text not null,
  status text default 'recorded',
  created_at timestamptz default now()
);
create index if not exists rmv_stakes_user_idx on rmv_stakes(user_id);

create table if not exists rmv_feedback_nfts (
  id text primary key,
  review_id text not null references rmv_reviews(id) on delete cascade,
  mint_status text default 'off_chain_stub',
  metadata_uri text default '',
  mint_address text default '',
  mint_tx text default '',
  created_at timestamptz default now(),
  unique(review_id)
);
alter table rmv_feedback_nfts add column if not exists mint_address text default '';
alter table rmv_feedback_nfts add column if not exists mint_tx text default '';

create table if not exists rmv_prediction_markets (
  id text primary key,
  review_request_id text not null references rmv_review_requests(id) on delete cascade,
  question text not null,
  yes_pool int not null default 0,
  no_pool int not null default 0,
  created_at timestamptz default now()
);

create table if not exists rmv_prediction_trades (
  id text primary key,
  market_id text not null references rmv_prediction_markets(id) on delete cascade,
  user_id text not null references rmv_users(id) on delete cascade,
  side text not null,
  units int not null default 1,
  created_at timestamptz default now()
);

create table if not exists rmv_feedback_proofs (
  review_id text primary key references rmv_reviews(id) on delete cascade,
  content_hash text not null,
  attestation jsonb default '{}'::jsonb,
  onchain_tx text default '',
  commitment_status text default '',
  created_at timestamptz default now()
);
alter table rmv_feedback_proofs add column if not exists onchain_tx text default '';
alter table rmv_feedback_proofs add column if not exists commitment_status text default '';

create table if not exists rmv_live_sessions (
  id text primary key,
  review_request_id text not null references rmv_review_requests(id) on delete cascade,
  host_user_id text not null references rmv_users(id) on delete cascade,
  status text default 'open',
  created_at timestamptz default now()
);
create index if not exists rmv_live_sessions_req_idx on rmv_live_sessions(review_request_id);

create table if not exists rmv_live_messages (
  id text primary key,
  session_id text not null references rmv_live_sessions(id) on delete cascade,
  user_id text not null references rmv_users(id) on delete cascade,
  body text not null,
  created_at timestamptz default now()
);
create index if not exists rmv_live_messages_session_idx on rmv_live_messages(session_id);

create table if not exists rmv_chat_threads (
  id text primary key,
  user_a text not null references rmv_users(id) on delete cascade,
  user_b text not null references rmv_users(id) on delete cascade,
  review_request_id text default '',
  created_at timestamptz default now()
);
create index if not exists rmv_chat_threads_user_a_idx on rmv_chat_threads(user_a);
create index if not exists rmv_chat_threads_user_b_idx on rmv_chat_threads(user_b);

create table if not exists rmv_chat_messages (
  id text primary key,
  thread_id text not null references rmv_chat_threads(id) on delete cascade,
  from_user_id text not null references rmv_users(id) on delete cascade,
  body text not null,
  created_at timestamptz default now()
);
drop index if exists rmv_chat_messages_thread_idx;

create table if not exists rmv_group_rooms (
  id text primary key,
  slug text unique not null,
  title text not null,
  review_request_id text default '',
  created_by text not null references rmv_users(id) on delete cascade,
  member_ids jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);

create table if not exists rmv_agent_webhooks (
  id text primary key,
  user_id text not null references rmv_users(id) on delete cascade,
  url text not null,
  events text default 'review.completed',
  created_at timestamptz default now()
);
create index if not exists rmv_agent_webhooks_user_idx on rmv_agent_webhooks(user_id);

create table if not exists rmv_video_iterations (
  id text primary key,
  owner_user_id text not null references rmv_users(id) on delete cascade,
  video_id text not null references rmv_videos(id) on delete cascade,
  notes text default '',
  readiness_snapshot numeric,
  created_at timestamptz default now()
);
create index if not exists rmv_video_iterations_owner_idx on rmv_video_iterations(owner_user_id);

-- Solana + payout + KYC settlement layer
create table if not exists rmv_kyc_verifications (
  user_id text primary key references rmv_users(id) on delete cascade,
  provider text not null default 'mock',
  status text not null default 'not_started',
  external_ref text default '',
  details jsonb default '{}'::jsonb,
  updated_at timestamptz default now(),
  created_at timestamptz default now()
);

create table if not exists rmv_payout_accounts (
  id text primary key,
  user_id text not null references rmv_users(id) on delete cascade,
  rail text not null,
  handle text not null,
  is_default boolean default false,
  status text not null default 'active',
  created_at timestamptz default now()
);
create index if not exists rmv_payout_accounts_user_idx on rmv_payout_accounts(user_id);

create table if not exists rmv_wallet_ledger (
  id text primary key,
  user_id text not null references rmv_users(id) on delete cascade,
  ref_type text not null,
  ref_id text not null,
  amount_cents int not null,
  direction text not null,
  status text not null default 'posted',
  metadata jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
create index if not exists rmv_wallet_ledger_user_idx on rmv_wallet_ledger(user_id);

create table if not exists rmv_escrow_intents (
  id text primary key,
  bounty_id text not null references rmv_bounties(id) on delete cascade,
  creator_user_id text not null references rmv_users(id) on delete cascade,
  rail text not null default 'solana_privy',
  amount_cents int not null,
  status text not null default 'funded',
  chain text not null default 'solana',
  tx_ref text default '',
  metadata jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
create index if not exists rmv_escrow_intents_bounty_idx on rmv_escrow_intents(bounty_id);
create unique index if not exists rmv_escrow_intents_tx_ref_unique_idx
  on rmv_escrow_intents(tx_ref) where tx_ref is not null and tx_ref <> '';

create table if not exists rmv_payout_batches (
  id text primary key,
  bounty_id text not null references rmv_bounties(id) on delete cascade,
  escrow_intent_id text not null references rmv_escrow_intents(id) on delete cascade,
  creator_user_id text not null references rmv_users(id) on delete cascade,
  total_cents int not null default 0,
  platform_fee_cents int not null default 0,
  winner_count int not null default 0,
  status text not null default 'created',
  chain text not null default 'solana',
  created_at timestamptz default now()
);
create unique index if not exists rmv_payout_batches_bounty_unique_idx on rmv_payout_batches(bounty_id);
alter table rmv_payout_batches add column if not exists platform_fee_cents int not null default 0;

create table if not exists rmv_payout_items (
  id text primary key,
  batch_id text not null references rmv_payout_batches(id) on delete cascade,
  review_id text not null references rmv_reviews(id) on delete cascade,
  reviewer_user_id text not null references rmv_users(id) on delete cascade,
  payout_account_id text references rmv_payout_accounts(id) on delete set null,
  payout_rail text not null default 'solana_privy',
  amount_cents int not null,
  status text not null default 'queued',
  external_ref text default '',
  created_at timestamptz default now()
);
create index if not exists rmv_payout_items_batch_idx on rmv_payout_items(batch_id);

create table if not exists rmv_payout_destinations (
  user_id text primary key references rmv_users(id) on delete cascade,
  destination_type text not null default 'splitter',
  address text not null,
  chain_family text not null default 'evm',
  network text not null default '',
  chain_id int default 84532,
  token_address text not null default '',
  collaborators jsonb not null default '[]'::jsonb,
  updated_at timestamptz default now(),
  created_at timestamptz default now()
);
alter table rmv_payout_destinations add column if not exists chain_family text not null default 'evm';
alter table rmv_payout_destinations add column if not exists network text not null default '';
alter table rmv_payout_destinations alter column chain_id drop not null;
alter table rmv_reviews add column if not exists creator_rank int;

-- Public/private video links + one-time access codes + DM video invites
alter table rmv_videos add column if not exists visibility text not null default 'private';
alter table rmv_videos add column if not exists require_access_code boolean not null default false;

create table if not exists rmv_video_access_codes (
  id text primary key,
  video_id text not null references rmv_videos(id) on delete cascade,
  creator_user_id text not null references rmv_users(id) on delete cascade,
  code_hash text not null unique,
  code_prefix text not null default '',
  label text not null default '',
  recipient_user_id text default '',
  redeemed_at timestamptz,
  redeemed_by_user_id text default '',
  expires_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists rmv_video_access_codes_video_idx on rmv_video_access_codes(video_id);
create index if not exists rmv_video_access_codes_creator_idx on rmv_video_access_codes(creator_user_id);
alter table rmv_video_access_codes add column if not exists revoked_at timestamptz;

create table if not exists rmv_video_access_grants (
  id text primary key,
  video_id text not null references rmv_videos(id) on delete cascade,
  user_id text not null references rmv_users(id) on delete cascade,
  code_id text references rmv_video_access_codes(id) on delete set null,
  granted_at timestamptz default now(),
  unique(video_id, user_id)
);
create index if not exists rmv_video_access_grants_video_user_idx on rmv_video_access_grants(video_id, user_id);

alter table rmv_chat_threads add column if not exists updated_at timestamptz default now();
alter table rmv_chat_messages add column if not exists invite_video_id text default '';
alter table rmv_chat_messages add column if not exists invite_code text default '';

-- Direct on-chain USDC tips (Solana SPL USDC & Ethereum/Base ERC20 USDC)
create table if not exists rmv_tips (
  id text primary key,
  from_user_id text default '',
  to_user_id text not null references rmv_users(id) on delete cascade,
  video_id text default '',
  review_id text default '',
  amount_cents int not null,
  asset text not null default 'USDC',
  chain_family text not null default 'solana',
  network text not null default '',
  chain_id int,
  from_wallet text default '',
  to_wallet text not null,
  tx_ref text not null unique,
  note text default '',
  created_at timestamptz default now()
);
create index if not exists rmv_tips_video_idx on rmv_tips(video_id);
create index if not exists rmv_tips_review_idx on rmv_tips(review_id);
create index if not exists rmv_tips_to_user_idx on rmv_tips(to_user_id);

-- Community upvotes on RateMyVideo comment pool entries
create table if not exists rmv_review_votes (
  id text primary key,
  review_id text not null references rmv_reviews(id) on delete cascade,
  user_id text not null references rmv_users(id) on delete cascade,
  created_at timestamptz default now(),
  unique(review_id, user_id)
);
create index if not exists rmv_review_votes_review_idx on rmv_review_votes(review_id);
create index if not exists rmv_review_votes_user_review_idx on rmv_review_votes(user_id, review_id);

-- Immutable spent on-chain tx reference ledger (survives video/request/bounty deletes)
create table if not exists rmv_spent_tx_refs (
  tx_ref text primary key,
  kind text not null,
  ref_id text default '',
  created_at timestamptz default now()
);

-- Prevent stacking multiple active bounties on the same review request (safe if legacy duplicates exist)
do $$
begin
  create unique index if not exists rmv_bounties_active_req_idx
    on rmv_bounties(review_request_id)
    where status in ('listed', 'funded', 'settling', 'settlement_partial');
exception
  when unique_violation then null;
end $$;

-- Missing performance & lookup indexes
create index if not exists rmv_review_requests_video_id_idx on rmv_review_requests(video_id);
create index if not exists rmv_reviews_reviewer_user_id_idx on rmv_reviews(reviewer_user_id);
create index if not exists rmv_wallet_ledger_ref_idx on rmv_wallet_ledger(ref_type, ref_id);
create index if not exists rmv_chat_messages_thread_created_idx on rmv_chat_messages(thread_id, created_at desc);
create index if not exists rmv_videos_public_vis_created_idx on rmv_videos(is_public, visibility, created_at desc);
create index if not exists rmv_payout_items_review_idx on rmv_payout_items(review_id);
create index if not exists rmv_payout_items_reviewer_idx on rmv_payout_items(reviewer_user_id);
create index if not exists rmv_tt_responses_variant_idx on rmv_tt_responses(picked_variant_id);

-- Prevent duplicate DM / chat threads between the same user pair and request context (safe if legacy duplicates exist)
do $$
begin
  create unique index if not exists rmv_chat_threads_pair_req_unique_idx
    on rmv_chat_threads(least(user_a, user_b), greatest(user_a, user_b), coalesce(review_request_id, ''));
exception
  when unique_violation then null;
end $$;

-- Public display name (synced from Comment Protocol for commenters, or custom Creator Name on /profile)
alter table rmv_users add column if not exists display_name text not null default '';
-- Negative-cache timestamp so Comment Protocol handle sync never re-fires on repeat reads
alter table rmv_users add column if not exists handle_sync_checked_at timestamptz;

-- Media offload URLs (Bunny Stream HLS / R2 compressed stream + static thumbnail)
alter table rmv_videos add column if not exists stream_url text not null default '';
alter table rmv_videos add column if not exists thumbnail_url text not null default '';

-- Backfill any legacy null visibility / access-code flags so index-friendly predicates need no coalesce()
update rmv_videos
  set visibility = case when is_public = true then 'public' else 'private' end
  where visibility is null;
update rmv_videos
  set require_access_code = false
  where require_access_code is null;

-- Stale-settling recovery timestamp & settlement fencing columns for multi-winner Solana bounty settlements
alter table rmv_bounties add column if not exists settling_started_at timestamptz;
alter table rmv_bounties add column if not exists settlement_attempt_id text default '';
alter table rmv_payout_batches add column if not exists updated_at timestamptz default now();
alter table rmv_payout_items add column if not exists pending_tx_sig text default '';
alter table rmv_payout_items add column if not exists attempt_count int not null default 0;

-- Scaling audit indexes (feeds, leaderboards, Helius webhook matching, EVM case-insensitive tx replay)
create index if not exists rmv_reviews_created_at_desc_idx on rmv_reviews(created_at desc);
create index if not exists rmv_reviews_reviewer_req_idx on rmv_reviews(reviewer_user_id, request_id);
create index if not exists rmv_review_requests_status_created_idx on rmv_review_requests(status, created_at desc);
create index if not exists rmv_bounties_req_created_desc_idx on rmv_bounties(review_request_id, created_at desc);
create index if not exists rmv_bounties_status_creator_created_idx on rmv_bounties(status, creator_user_id, created_at desc);
create index if not exists rmv_users_created_at_desc_idx on rmv_users(created_at desc);
create index if not exists rmv_tt_tests_status_created_idx on rmv_tt_tests(status, created_at desc);
create index if not exists rmv_subscription_plans_creator_idx on rmv_subscription_plans(creator_user_id);
create index if not exists rmv_prediction_markets_req_idx on rmv_prediction_markets(review_request_id);
create index if not exists rmv_prediction_trades_market_idx on rmv_prediction_trades(market_id);

do $$
begin
  if exists (
    select 1 from pg_indexes
    where schemaname = current_schema()
      and indexname = 'rmv_reviewer_profiles_rank_idx'
      and indexdef not ilike '%nulls last%'
  ) then
    drop index rmv_reviewer_profiles_rank_idx;
  end if;
  create index if not exists rmv_reviewer_profiles_rank_idx
    on rmv_reviewer_profiles(reviews_completed desc, credibility_score desc nulls last);
end $$;

create index if not exists rmv_users_wallet_idx on rmv_users(wallet) where wallet <> '';
create index if not exists rmv_payout_accounts_handle_idx on rmv_payout_accounts(handle) where status = 'active';
create index if not exists rmv_payout_destinations_address_idx on rmv_payout_destinations(address);

-- Normalize legacy mixed-case EVM 0x... tx_refs to lowercase before enforcing case-insensitive uniqueness
update rmv_spent_tx_refs set tx_ref = lower(tx_ref)
  where tx_ref like '0x%' and tx_ref <> lower(tx_ref)
    and not exists (select 1 from rmv_spent_tx_refs s2 where s2.tx_ref = lower(rmv_spent_tx_refs.tx_ref));
update rmv_escrow_intents set tx_ref = lower(tx_ref)
  where tx_ref like '0x%' and tx_ref <> lower(tx_ref)
    and not exists (select 1 from rmv_escrow_intents e2 where e2.tx_ref = lower(rmv_escrow_intents.tx_ref));
update rmv_tips set tx_ref = lower(tx_ref)
  where tx_ref like '0x%' and tx_ref <> lower(tx_ref)
    and not exists (select 1 from rmv_tips t2 where t2.tx_ref = lower(rmv_tips.tx_ref));

do $$
begin
  if exists (
    select 1 from pg_indexes
    where schemaname = current_schema()
      and indexname = 'rmv_spent_tx_refs_lower_idx'
      and indexdef not ilike 'create unique index%'
  ) then
    drop index rmv_spent_tx_refs_lower_idx;
  end if;
  create unique index if not exists rmv_spent_tx_refs_lower_idx on rmv_spent_tx_refs(lower(tx_ref));
exception
  when unique_violation then null;
end $$;

do $$
begin
  if exists (
    select 1 from pg_indexes
    where schemaname = current_schema()
      and indexname = 'rmv_escrow_intents_lower_tx_ref_idx'
      and indexdef not ilike 'create unique index%'
  ) then
    drop index rmv_escrow_intents_lower_tx_ref_idx;
  end if;
  create unique index if not exists rmv_escrow_intents_lower_tx_ref_idx
    on rmv_escrow_intents(lower(tx_ref)) where tx_ref <> '';
exception
  when unique_violation then null;
end $$;

do $$
begin
  create unique index if not exists rmv_tips_lower_tx_ref_idx
    on rmv_tips(lower(tx_ref)) where tx_ref <> '';
exception
  when unique_violation then null;
end $$;
`;
