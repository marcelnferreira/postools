import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BUCKET = "midia";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

async function cfg(chave: string) {
  const { data } = await sb.from("config").select("valor").eq("chave", chave).maybeSingle();
  return data?.valor ?? null;
}
async function setCfg(chave: string, valor: string | null) {
  await sb.from("config").upsert({ chave, valor, atualizado_em: new Date().toISOString() });
}
async function chamarPublicador(acao: string) {
  const segredo = await cfg("cron_secret");
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/publicador`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-cron-secret": segredo ?? "" }, body: JSON.stringify({ acao }),
  });
  return await r.json().catch(() => ({}));
}

// Só o e-mail cadastrado em config.admin_email, com e-mail confirmado, entra.
async function autorizado(req: Request) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data, error } = await sb.auth.getUser(jwt);
  if (error || !data?.user) return null;
  const admin = (await cfg("admin_email"))?.toLowerCase().trim();
  const u = data.user;
  if (!admin || u.email?.toLowerCase() !== admin || !u.email_confirmed_at) return null;
  return u;
}

const CAMPOS = ["titulo", "tipo", "legenda", "agendado_para"];
const EDITAVEL = ["rascunho", "aprovado", "erro", "cancelado"];

async function status() {
  const chaves = ["ig_username", "ig_user_id", "ig_erro", "ig_token_expira", "ig_limite", "ultima_execucao"];
  const { data } = await sb.from("config").select("chave,valor").in("chave", chaves);
  const o: Record<string, string | null> = {};
  for (const r of data ?? []) o[r.chave] = r.valor;
  o.tem_token = (await cfg("ig_token")) ? "sim" : "";
  return o;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return resp({ erro: "Método não permitido" }, 405);
  const user = await autorizado(req);
  if (!user) return resp({ erro: "Acesso negado. Entre com a conta autorizada." }, 401);
  const b = await req.json().catch(() => ({}));
  try {
    switch (b.acao) {
      case "listar": {
        const { data: posts } = await sb.from("posts").select("*").neq("status", "cancelado").order("agendado_para", { ascending: true, nullsFirst: false }).limit(300);
        const ids = (posts ?? []).map((p) => p.id);
        const { data: ups } = ids.length ? await sb.from("uploads").select("id,post_id,ordem,nome,mime,status,caminho,erro").in("post_id", ids).order("ordem") : { data: [] as any[] };
        const caminhos = (ups ?? []).filter((u) => u.status === "pronto" && u.caminho).map((u) => u.caminho);
        const urls: Record<string, string> = {};
        if (caminhos.length) {
          const { data: s } = await sb.storage.from(BUCKET).createSignedUrls(caminhos, 3600);
          for (const x of s ?? []) if (x.path && x.signedUrl) urls[x.path] = x.signedUrl;
        }
        const uploads = (ups ?? []).map(({ caminho, ...u }) => ({ ...u, url: caminho ? urls[caminho] ?? null : null }));
        return resp({ posts, uploads, status: await status() });
      }
      case "salvar_post": {
        const dados: Record<string, unknown> = {};
        for (const c of CAMPOS) if (c in (b.post ?? {})) dados[c] = b.post[c];
        if (dados.tipo && !["imagem", "carrossel", "reels"].includes(String(dados.tipo))) return resp({ erro: "Tipo inválido" }, 400);
        if (b.post?.id) {
          const { data: atual } = await sb.from("posts").select("status").eq("id", b.post.id).single();
          if (!atual || !EDITAVEL.includes(atual.status)) return resp({ erro: "Esse post já está sendo publicado ou foi publicado." }, 400);
          dados.status = "rascunho"; dados.estado = {}; dados.erro = null;
          const { data, error } = await sb.from("posts").update(dados).eq("id", b.post.id).select().single();
          if (error) throw error;
          return resp({ post: data });
        }
        const { data, error } = await sb.from("posts").insert({ ...dados, status: "rascunho" }).select().single();
        if (error) throw error;
        return resp({ post: data });
      }
      case "mudar_status": {
        const novo = b.status;
        if (!["rascunho", "aprovado", "cancelado"].includes(novo)) return resp({ erro: "Status inválido" }, 400);
        const { data: p } = await sb.from("posts").select("*").eq("id", b.id).single();
        if (!p || !EDITAVEL.includes(p.status)) return resp({ erro: "Esse post não pode mais ser alterado." }, 400);
        if (novo === "aprovado") {
          if (!p.agendado_para) return resp({ erro: "Defina data e hora antes de aprovar." }, 400);
          const { data: ups } = await sb.from("uploads").select("status").eq("post_id", p.id);
          if (!ups?.length) return resp({ erro: "Adicione a mídia antes de aprovar." }, 400);
          if (ups.some((u) => u.status !== "pronto")) return resp({ erro: "Alguma mídia ainda não terminou de enviar." }, 400);
        }
        if (novo === "cancelado") {
          const { data: ups } = await sb.from("uploads").select("caminho").eq("post_id", p.id);
          const cs = (ups ?? []).map((u) => u.caminho).filter(Boolean);
          if (cs.length) await sb.storage.from(BUCKET).remove(cs);
        }
        const { error } = await sb.from("posts").update({ status: novo, estado: {}, erro: null }).eq("id", b.id);
        if (error) throw error;
        return resp({ ok: true });
      }
      case "url_upload": {
        const { data: p } = await sb.from("posts").select("status").eq("id", b.post_id).single();
        if (!p || !EDITAVEL.includes(p.status)) return resp({ erro: "Post não pode receber mídia agora." }, 400);
        const mime = String(b.mime);
        if (!["image/jpeg", "video/mp4", "video/quicktime"].includes(mime)) return resp({ erro: "Use JPG ou MP4." }, 400);
        const { data: up, error } = await sb.from("uploads").insert({ post_id: b.post_id, ordem: Number(b.ordem) || 0, nome: String(b.nome ?? "").slice(0, 200), mime, total_partes: 0, status: "enviando" }).select().single();
        if (error) throw error;
        const ext = mime === "image/jpeg" ? "jpg" : mime === "video/mp4" ? "mp4" : "mov";
        const caminho = `${b.post_id}/${up.ordem}-${up.id}.${ext}`;
        const { data: s, error: e2 } = await sb.storage.from(BUCKET).createSignedUploadUrl(caminho);
        if (e2) throw e2;
        await sb.from("uploads").update({ caminho }).eq("id", up.id);
        await sb.from("posts").update({ status: "rascunho" }).eq("id", b.post_id);
        return resp({ upload_id: up.id, signed_url: s.signedUrl });
      }
      case "confirmar_upload": {
        const { data: up } = await sb.from("uploads").select("*").eq("id", b.upload_id).single();
        if (!up?.caminho) return resp({ erro: "Upload não encontrado" }, 404);
        const { data: info } = await sb.storage.from(BUCKET).exists(up.caminho);
        if (!info) return resp({ erro: "O arquivo não chegou ao servidor." }, 400);
        await sb.from("uploads").update({ status: "pronto", url_publica: null }).eq("id", up.id);
        return resp({ ok: true });
      }
      case "remover_midia": {
        const { data: up } = await sb.from("uploads").select("*, posts(status)").eq("id", b.upload_id).single();
        if (!up) return resp({ ok: true });
        if (!EDITAVEL.includes((up as any).posts.status)) return resp({ erro: "Post já em publicação." }, 400);
        if (up.caminho) await sb.storage.from(BUCKET).remove([up.caminho]);
        await sb.from("uploads").delete().eq("id", up.id);
        await sb.from("posts").update({ status: "rascunho" }).eq("id", up.post_id);
        return resp({ ok: true });
      }
      case "salvar_token": {
        const t = String(b.token ?? "").trim();
        if (t.length < 20) return resp({ erro: "Token parece incompleto." }, 400);
        await setCfg("ig_token", t);
        await setCfg("ig_user_id", null);
        const r = await chamarPublicador("verificar");
        return resp({ ok: true, log: r.log, status: await status() });
      }
      case "rodar_agora": {
        const r = await chamarPublicador("rodar");
        return resp({ ok: true, log: r.log });
      }
      default:
        return resp({ erro: "Ação desconhecida" }, 400);
    }
  } catch (e) {
    return resp({ erro: String((e as Error).message ?? e) }, 500);
  }
});
