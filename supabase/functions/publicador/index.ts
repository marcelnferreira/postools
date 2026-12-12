import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const GRAPH = "https://graph.instagram.com/v25.0";
const BUCKET = "midia";

async function cfg(chave: string): Promise<string | null> {
  const { data } = await sb.from("config").select("valor").eq("chave", chave).maybeSingle();
  return data?.valor ?? null;
}
async function setCfg(chave: string, valor: string | null) {
  await sb.from("config").upsert({ chave, valor, atualizado_em: new Date().toISOString() });
}

async function ig(path: string, params: Record<string, string>, method = "GET") {
  const token = await cfg("ig_token");
  if (!token) throw new Error("Token do Instagram ainda não foi cadastrado.");
  const p = new URLSearchParams({ ...params, access_token: token });
  const r = method === "GET"
    ? await fetch(`${GRAPH}/${path}?${p}`)
    : await fetch(`${GRAPH}/${path}`, { method, body: p });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j?.error?.message ?? `Erro HTTP ${r.status} no Instagram`);
  return j;
}

function ehVideo(mime: string) { return mime.startsWith("video/"); }

async function statusContainer(id: string): Promise<string> {
  const j = await ig(id, { fields: "status_code,status" });
  if (j.status_code === "ERROR" || j.status_code === "EXPIRED") throw new Error(`Instagram recusou a mídia: ${j.status ?? j.status_code}`);
  return j.status_code;
}

async function falhar(post: any, msg: string, log: string[]) {
  await sb.from("posts").update({ status: "erro", erro: msg }).eq("id", post.id);
  log.push(`post ${post.id} erro: ${msg}`);
}

async function processarPost(post: any, igId: string, log: string[]) {
  const { data: ups } = await sb.from("uploads").select("*").eq("post_id", post.id).order("ordem");
  const midias: any[] = ups ?? [];
  if (midias.some((m) => m.status === "erro")) return falhar(post, "Uma das mídias falhou no envio. Envie de novo.", log);
  if (!midias.length || midias.some((m) => m.status !== "pronto")) { log.push(`post ${post.id} aguardando mídias`); return; }
  // bucket privado: a Meta recebe links temporários (2 h) só no momento da publicação
  const { data: assin } = await sb.storage.from(BUCKET).createSignedUrls(midias.map((m) => m.caminho), 7200);
  for (const m of midias) m.link = assin?.find((x) => x.path === m.caminho)?.signedUrl;
  if (midias.some((m) => !m.link)) return falhar(post, "Não encontrei o arquivo de uma das mídias.", log);

  const est = { ...(post.estado ?? {}) };
  const salvar = async () => { await sb.from("posts").update({ estado: est }).eq("id", post.id); };

  if (post.status === "aprovado") {
    est.inicio = new Date().toISOString();
    await sb.from("posts").update({ status: "publicando", erro: null, estado: est }).eq("id", post.id);
  }
  if (Date.now() - new Date(est.inicio ?? Date.now()).getTime() > 40 * 60 * 1000) {
    return falhar(post, "O Instagram demorou mais de 40 minutos para processar a mídia.", log);
  }

  if (!est.container) {
    if (post.tipo === "carrossel") {
      if (midias.length < 2 || midias.length > 10) return falhar(post, "Carrossel precisa ter de 2 a 10 mídias.", log);
      if (!est.filhos) {
        est.filhos = [];
        for (const m of midias) {
          const p: Record<string, string> = { is_carousel_item: "true" };
          if (ehVideo(m.mime)) { p.media_type = "VIDEO"; p.video_url = m.link; } else p.image_url = m.link;
          const j = await ig(`${igId}/media`, p, "POST");
          est.filhos.push(j.id);
        }
        await salvar();
      }
      for (const f of est.filhos) {
        if ((await statusContainer(f)) !== "FINISHED") { log.push(`post ${post.id} filhos processando`); return; }
      }
      const j = await ig(`${igId}/media`, { media_type: "CAROUSEL", children: est.filhos.join(","), caption: post.legenda }, "POST");
      est.container = j.id;
    } else if (post.tipo === "reels") {
      const v = midias.find((m) => ehVideo(m.mime));
      if (!v) return falhar(post, "Reels precisa de um vídeo MP4.", log);
      const capa = midias.find((m) => !ehVideo(m.mime));
      const p: Record<string, string> = { media_type: "REELS", video_url: v.link, caption: post.legenda, share_to_feed: "true" };
      if (capa) p.cover_url = capa.link;
      const j = await ig(`${igId}/media`, p, "POST");
      est.container = j.id;
    } else {
      const im = midias.find((m) => !ehVideo(m.mime));
      if (!im) return falhar(post, "Post de imagem precisa de uma imagem.", log);
      const j = await ig(`${igId}/media`, { image_url: im.link, caption: post.legenda }, "POST");
      est.container = j.id;
    }
    await salvar();
  }

  let st = "";
  for (let i = 0; i < 4; i++) {
    st = await statusContainer(est.container);
    if (st === "FINISHED" || st === "PUBLISHED") break;
    await new Promise((r) => setTimeout(r, 10000));
  }
  if (st !== "FINISHED" && st !== "PUBLISHED") { log.push(`post ${post.id} processando (${st})`); return; }

  let mediaId = est.media_id;
  if (!mediaId) {
    const pub = await ig(`${igId}/media_publish`, { creation_id: est.container }, "POST");
    mediaId = pub.id;
    est.media_id = mediaId;
    await salvar();
  }
  let permalink: string | null = null;
  try { permalink = (await ig(mediaId, { fields: "permalink" })).permalink ?? null; } catch { /* opcional */ }
  await sb.from("posts").update({ status: "publicado", ig_media_id: mediaId, permalink, publicado_em: new Date().toISOString(), erro: null, estado: est }).eq("id", post.id);
  const caminhos = midias.map((m) => m.caminho).filter(Boolean);
  if (caminhos.length) await sb.storage.from(BUCKET).remove(caminhos);
  log.push(`post ${post.id} publicado ${permalink ?? mediaId}`);
}

async function verificarConta(log: string[]) {
  const me = await ig("me", { fields: "user_id,username" });
  await setCfg("ig_user_id", String(me.user_id ?? me.id));
  await setCfg("ig_username", me.username ?? "");
  await setCfg("ig_erro", null);
  try {
    const lim = await ig(`${me.user_id ?? me.id}/content_publishing_limit`, { fields: "quota_usage,config" });
    await setCfg("ig_limite", JSON.stringify(lim.data?.[0] ?? {}));
  } catch { /* opcional */ }
  log.push(`conta @${me.username}`);
}

async function renovarToken(log: string[]) {
  const token = await cfg("ig_token");
  if (!token) return;
  const r = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) { await setCfg("ig_erro", `Falha ao renovar token: ${j?.error?.message ?? r.status}`); return; }
  await setCfg("ig_token", j.access_token);
  await setCfg("ig_token_expira", new Date(Date.now() + (j.expires_in ?? 5184000) * 1000).toISOString());
  log.push("token renovado");
}

Deno.serve(async (req) => {
  const segredo = await cfg("cron_secret");
  if (!segredo || req.headers.get("x-cron-secret") !== segredo) return new Response("proibido", { status: 403 });
  const { acao = "rodar" } = await req.json().catch(() => ({}));
  const log: string[] = [];
  try {
    if (acao === "verificar") { await verificarConta(log); await renovarToken(log); }
    else if (acao === "renovar_token") { await renovarToken(log); await verificarConta(log); }
    else {
      const igId = await cfg("ig_user_id");
      const { data: posts } = await sb.from("posts").select("*")
        .or(`status.eq.publicando,and(status.eq.aprovado,agendado_para.lte.${new Date().toISOString()})`)
        .order("agendado_para").limit(3);
      for (const p of posts ?? []) {
        if (!igId) { log.push("sem conta do Instagram conectada"); break; }
        try { await processarPost(p, igId, log); }
        catch (e) { await falhar(p, String((e as Error).message ?? e), log); }
      }
    }
  } catch (e) {
    await setCfg("ig_erro", String((e as Error).message ?? e));
    log.push(`erro: ${e}`);
  }
  await setCfg("ultima_execucao", new Date().toISOString() + " | " + log.join(" ; ").slice(0, 900));
  return new Response(JSON.stringify({ ok: true, log }), { headers: { "Content-Type": "application/json" } });
});
