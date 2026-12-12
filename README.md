# Agendador do Instagram

Painel para cadastrar, aprovar e agendar posts do Instagram. O site é estático (pasta `public/`), publicado na Vercel.
A lógica fica no Supabase (projeto `agendador-instagram`):

- `supabase/painel.ts`: API do painel. Só aceita sessão do Supabase Auth do e-mail em `config.admin_email`.
- `supabase/publicador.ts`: chamado pelo pg_cron a cada minuto; publica posts aprovados pela API do Instagram.

Nenhum segredo fica no navegador: o token do Instagram e o `cron_secret` ficam no banco, sem acesso público (RLS ligado, sem policies).
A chave em `public/app.js` é a chave pública (publishable) do Supabase.
