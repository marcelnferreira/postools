-- Agendador do Instagram: rode este arquivo inteiro no SQL Editor do Supabase.
-- ANTES de rodar, troque as duas linhas marcadas com <<< abaixo.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create table public.config (
  chave text primary key,
  valor text,
  atualizado_em timestamptz not null default now()
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  titulo text not null default '',
  tipo text not null check (tipo in ('imagem','carrossel','reels')),
  legenda text not null default '',
  agendado_para timestamptz,
  status text not null default 'rascunho'
    check (status in ('rascunho','aprovado','publicando','publicado','erro','cancelado')),
  estado jsonb not null default '{}'::jsonb,
  ig_media_id text,
  permalink text,
  erro text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  publicado_em timestamptz
);

create table public.uploads (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  ordem int not null default 0,
  nome text not null default '',
  mime text not null,
  total_partes int not null default 0,
  status text not null default 'enviando' check (status in ('enviando','completo','pronto','erro')),
  caminho text,
  url_publica text,
  erro text,
  criado_em timestamptz not null default now()
);

create index on public.posts (status, agendado_para);
create index on public.uploads (post_id);

-- RLS ligado e SEM policies: ninguém acessa pelas chaves públicas; só as funções (service role).
alter table public.config enable row level security;
alter table public.posts enable row level security;
alter table public.uploads enable row level security;

create or replace function public.tocar_atualizado() returns trigger language plpgsql set search_path = '' as $$
begin new.atualizado_em := now(); return new; end $$;
create trigger posts_atualizado before update on public.posts for each row execute function public.tocar_atualizado();

insert into public.config (chave, valor) values
  ('cron_secret', encode(extensions.gen_random_bytes(24), 'hex')),
  ('admin_email', 'seu-email@exemplo.com'),                      -- <<< seu e-mail (o único que entra no painel)
  ('project_url', 'https://SEU-PROJETO.supabase.co');            -- <<< Project URL do seu Supabase

-- bucket PRIVADO: a Meta recebe links temporários na hora de publicar
insert into storage.buckets (id, name, public) values ('midia', 'midia', false)
  on conflict (id) do nothing;

create or replace function public.chamar_publicador(acao text default 'rodar') returns bigint
language plpgsql security definer set search_path = '' as $$
declare segredo text; base text; rid bigint;
begin
  select valor into segredo from public.config where chave = 'cron_secret';
  select valor into base from public.config where chave = 'project_url';
  select net.http_post(
    url := base || '/functions/v1/publicador',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret', segredo),
    body := jsonb_build_object('acao', acao),
    timeout_milliseconds := 60000
  ) into rid;
  return rid;
end $$;
revoke all on function public.chamar_publicador(text) from public, anon, authenticated;

select cron.schedule('publicador-minuto', '* * * * *', $$
  select public.chamar_publicador('rodar')
  where exists (select 1 from public.posts where status = 'publicando')
     or exists (select 1 from public.posts where status = 'aprovado' and agendado_para <= now());
$$);

select cron.schedule('renovar-token-diario', '17 9 * * *', $$ select public.chamar_publicador('renovar_token'); $$);
