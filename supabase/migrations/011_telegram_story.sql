-- Telegram Story (auto) melalui bot "Telegram Business" (perlu Telegram Premium pada akaun Zack).
-- 1. Jadual sambungan business: diisi oleh Edge Function telegram-masuk bila Zack sambung bot di
--    Telegram › Tetapan › Telegram Business › Chatbots (kemas kini "business_connection").
-- 2. Lajur listings.telegram_story_pada: bila story terakhir dihantar oleh telegram-story.
-- Tampal dalam Supabase › SQL Editor › New query, kemudian tekan Run. Selamat dijalankan lebih dari sekali.

create table if not exists public.telegram_business (
  id           text primary key,            -- business_connection_id
  user_id      bigint,
  user_nama    text,
  boleh_story  boolean not null default false, -- hak can_manage_stories
  aktif        boolean not null default true,
  dikemaskini  timestamptz not null default now()
);

alter table public.telegram_business enable row level security;
drop policy if exists "admin baca telegram business" on public.telegram_business;
create policy "admin baca telegram business" on public.telegram_business
  for select to authenticated using (public.is_admin());

revoke all on public.telegram_business from anon;
grant select on public.telegram_business to authenticated;
grant select, insert, update, delete on public.telegram_business to service_role;

alter table public.listings add column if not exists telegram_story_pada timestamptz;
