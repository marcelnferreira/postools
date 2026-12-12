# Postools

**Agendador open source de posts do Instagram, feito pela Tools.**

Painel gratuito para cadastrar, aprovar e agendar posts no Instagram (Reels, carrossel e imagem).
Você monta a fila, aprova, e o sistema publica sozinho no horário, usando a API oficial do Instagram.

- **Custo zero**: Supabase (plano grátis) + Vercel (plano grátis) + API do Instagram (grátis).
- **Seu, e só seu**: cada pessoa instala a própria cópia. Seu token do Instagram fica só no seu banco.
- **Nada vai ao ar sem aprovação**: posts começam como rascunho. Qualquer edição volta para rascunho.
- **Seguro**: login com e-mail e senha (Supabase Auth), só o e-mail do dono entra; tabelas e mídias sem acesso público.

## Como funciona

```
Navegador (Vercel)  ──login──▶  Supabase Auth
       │
       └──▶ função "painel"  ──▶  banco + storage privado
                                        ▲
pg_cron (a cada minuto) ──▶ função "publicador" ──▶ API do Instagram
```

## Instalação (uns 30 minutos)

### 1. Instagram e Meta
1. No app do Instagram, mude para **conta profissional** (Criador ou Empresa).
2. Em [developers.facebook.com](https://developers.facebook.com), crie um app com o caso de uso **"Gerenciar mensagens e conteúdo no Instagram"**.
3. Em **Configuração da API com login do Instagram → Gerar tokens de acesso**, adicione sua conta e clique em **Gerar token**. Guarde o token para o passo 4.

Não precisa de página do Facebook nem de revisão do app: a conta é sua e tem papel no app.

### 2. Supabase
1. Crie um projeto grátis em [supabase.com](https://supabase.com).
2. Abra **SQL Editor**, cole o arquivo [`supabase/migrations/0001_agendador.sql`](supabase/migrations/0001_agendador.sql), troque o seu e-mail e a Project URL nas linhas marcadas e rode.
3. Crie as duas funções em **Edge Functions → Deploy a new function → Via Editor**:
   - `painel` com o conteúdo de [`supabase/functions/painel/index.ts`](supabase/functions/painel/index.ts)
   - `publicador` com o conteúdo de [`supabase/functions/publicador/index.ts`](supabase/functions/publicador/index.ts)
   - Nas duas, desligue **Verify JWT** (elas fazem a própria verificação).

   Ou, com a CLI: `supabase functions deploy painel --no-verify-jwt` e `supabase functions deploy publicador --no-verify-jwt`.

### 3. Site na Vercel
1. Faça um fork deste repositório e edite [`public/config.js`](public/config.js) com a Project URL e a chave **publishable** do seu Supabase (Project Settings → API Keys).
2. Em [vercel.com](https://vercel.com), **Add New → Project**, importe o seu fork e clique em **Deploy**.
3. No Supabase, em **Authentication → URL Configuration**, coloque o endereço da Vercel em **Site URL**.

### 4. Primeiro acesso
1. Abra o site, clique em **Primeiro acesso**, crie uma senha (12+ caracteres) com o e-mail que você colocou no SQL e confirme pelo e-mail.
2. No Supabase, em **Authentication → Sign In / Providers**, desligue **Allow new users to sign up**.
3. No painel, abra **Conectar a conta do Instagram**, cole o token e clique em **Salvar e testar**.

## Limites da API do Instagram
- Até 100 posts publicados pela API a cada 24 horas por conta.
- Imagens em JPG (o painel converte sozinho). Carrossel de 2 a 10 itens.
- Reels: MP4 vertical, de 3 s a 15 min.
- O token vale 60 dias e é renovado automaticamente todo dia.

## Segurança
- A chave em `public/config.js` é a chave pública (publishable) do Supabase. Ela não dá acesso a nada: as tabelas têm RLS ligado sem policies e o bucket é privado.
- Tudo passa pela função `painel`, que confere a sessão e o e-mail autorizado.
- O token do Instagram nunca volta para o navegador.
- O site é servido com CSP restrita, sem iframes e sem indexação.

Encontrou um problema? Abra uma issue.

## Licença
MIT
