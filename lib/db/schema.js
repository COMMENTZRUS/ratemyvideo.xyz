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
`;
