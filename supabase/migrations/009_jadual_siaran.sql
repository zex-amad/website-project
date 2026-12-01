-- Jadual siaran automatik: Facebook Page & Threads.
-- Zack edit kapsyen di admin, tekan "Lulus & jadualkan" -> satu baris di sini dengan masa rawak (6 pagi – 12 malam, MYT).
-- Edge Function siar-berjadual (dipanggil pg_cron setiap 5 minit) terbitkan baris yang sudah tiba masanya.
-- Tampal dalam Supabase › SQL Editor › New query, kemudian tekan Run. Selamat dijalankan lebih dari sekali.

create table if not exists public.jadual_siaran (
  id               bigint generated always as identity primary key,
  listing_id       bigint not null references public.listings(id) on delete cascade,
  saluran          text not null check (saluran in ('facebook', 'threads')),
  masa             timestamptz not null,                 -- masa terbit yang dijadualkan
  teks             text not null,                        -- kapsyen yang diluluskan (snapshot)
  balasan          text,                                 -- Threads: balasan 2/2 (pautan WhatsApp)
  pilihan          jsonb not null default '{}'::jsonb,   -- Threads: carousel, sorok, guna_video
  status_listing   text,                                 -- status listing semasa diluluskan (dijual / terjual)
  status           text not null default 'menunggu'
                   check (status in ('menunggu', 'sedang', 'diterbitkan', 'gagal', 'dibatalkan', 'terlepas')),
  ralat            text,
  pautan           text,                                 -- pautan post selepas diterbitkan
  dicipta          timestamptz not null default now(),
  dituntut_pada    timestamptz,                          -- bila function mula menerbitkan
  diterbitkan_pada timestamptz
);
alter table public.jadual_siaran add column if not exists dituntut_pada timestamptz;

create index if not exists jadual_siaran_status_masa on public.jadual_siaran (status, masa);
create index if not exists jadual_siaran_saluran_masa on public.jadual_siaran (saluran, masa);

alter table public.jadual_siaran enable row level security;
drop policy if exists "admin urus jadual siaran" on public.jadual_siaran;
create policy "admin urus jadual siaran" on public.jadual_siaran
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on public.jadual_siaran from anon;
grant select, insert, update, delete on public.jadual_siaran to authenticated;
grant select, insert, update, delete on public.jadual_siaran to service_role;

-- ---------------------------------------------------------------------------
-- Pencetus setiap 5 minit (pg_cron + pg_net). Deploy Edge Function siar-berjadual DAHULU.
-- Jika anda tetapkan secret CRON_SECRET untuk function itu, gantikan '' di bawah dengan nilai yang sama.
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'siar-berjadual';
select cron.schedule(
  'siar-berjadual',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := 'https://ukblmuvaymkoszpcsxie.supabase.co/functions/v1/siar-berjadual',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', ''),
    body := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);

-- Semak: select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'siar-berjadual') order by start_time desc limit 10;
-- Hentikan sementara: select cron.unschedule(jobid) from cron.job where jobname = 'siar-berjadual';
