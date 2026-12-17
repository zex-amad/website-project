-- 012: USP (Unique Selling Point) listing – dipaparkan di pangkal tajuk (cth "FACING OPEN Teres 2 Tingkat di …").
-- Diluluskan Zack 17 Dis 2026. Sudah dijalankan di Supabase.
alter table public.listings add column if not exists usp text not null default '';
comment on column public.listings.usp is 'Unique Selling Point (huruf besar, 1-3 perkataan) - dipaparkan di pangkal tajuk listing. Kosong = tiada.';
