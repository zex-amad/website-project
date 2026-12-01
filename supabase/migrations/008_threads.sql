-- Threads: rekod bila listing diterbitkan + simpanan token yang diperbaharui automatik.
-- Tampal dalam Supabase › SQL Editor › New query, kemudian tekan Run. Selamat dijalankan lebih dari sekali.
alter table public.listings add column if not exists threads_dihantar_pada timestamptz;
alter table public.listings add column if not exists threads_pautan text;

-- Token Threads (diperbaharui oleh Edge Function threads-post). RLS hidup TANPA polisi:
-- hanya service role (Edge Function) boleh baca/tulis; anon dan admin di laman tidak boleh.
create table if not exists public.rahsia_threads (
  id int primary key default 1 check (id = 1),
  token text,
  user_id text,
  state text,
  dikemaskini timestamptz not null default now()
);
alter table public.rahsia_threads add column if not exists user_id text;
alter table public.rahsia_threads add column if not exists state text;
alter table public.rahsia_threads alter column token drop not null;
alter table public.rahsia_threads enable row level security;
revoke all on public.rahsia_threads from anon, authenticated;
-- Projek Supabase baharu tidak memberi kebenaran jadual secara automatik: benarkan Edge Function (service role) sahaja.
grant select, insert, update, delete on public.rahsia_threads to service_role;
