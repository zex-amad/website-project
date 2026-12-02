-- Suis Hidup / Jeda untuk jadual siaran automatik (butang di panel "📅 Jadual siaran automatik" dalam admin.html).
-- Bila dijeda, Edge Function siar-berjadual tidak menerbitkan apa-apa; post dalam jadual kekal "menunggu".
-- Bila dihidupkan semula, admin.html jadual semula post yang sudah lewat ke slot baharu.
-- Tampal dalam Supabase › SQL Editor › New query, kemudian tekan Run. Selamat dijalankan lebih dari sekali.

create table if not exists public.tetapan_jadual (
  id          int primary key default 1 check (id = 1),
  aktif       boolean not null default true,
  dikemaskini timestamptz not null default now()
);
insert into public.tetapan_jadual (id, aktif) values (1, true) on conflict (id) do nothing;

alter table public.tetapan_jadual enable row level security;
drop policy if exists "admin baca tetapan jadual" on public.tetapan_jadual;
drop policy if exists "admin ubah tetapan jadual" on public.tetapan_jadual;
create policy "admin baca tetapan jadual" on public.tetapan_jadual
  for select to authenticated using (public.is_admin());
create policy "admin ubah tetapan jadual" on public.tetapan_jadual
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on public.tetapan_jadual from anon;
grant select, update on public.tetapan_jadual to authenticated;
grant select, insert, update on public.tetapan_jadual to service_role;
