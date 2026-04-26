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
`;
