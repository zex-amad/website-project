-- Rekod bila listing diterbitkan ke Facebook Page (oleh Edge Function facebook-post).
-- Tampal dalam Supabase › SQL Editor › New query, kemudian tekan Run. Selamat dijalankan lebih dari sekali.
alter table public.listings add column if not exists fb_dihantar_pada timestamptz;  -- post gambar + kapsyen
alter table public.listings add column if not exists fb_reels_pada timestamptz;     -- Reels
alter table public.listings add column if not exists fb_story_pada timestamptz;     -- Story (status)
alter table public.listings add column if not exists fb_pautan text;                -- pautan post Facebook terakhir
alter table public.listings add column if not exists fb_video_url text;             -- video MP4 untuk Reels/Story (Supabase Storage)
