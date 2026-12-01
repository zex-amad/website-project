-- Rekod bila listing disiarkan ke Google Business Profile (oleh Edge Function gbp-post).
-- Tampal dalam Supabase › SQL Editor › New query, kemudian tekan Run. Selamat dijalankan lebih dari sekali.
alter table public.listings add column if not exists gbp_dihantar_pada timestamptz;          -- post "DIJUAL"
alter table public.listings add column if not exists gbp_terjual_dihantar_pada timestamptz;  -- post "TERJUAL"
alter table public.listings add column if not exists gbp_pautan text;                        -- pautan post terakhir di Google
