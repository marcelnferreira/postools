{
const SUPA_URL = "https://picmcmnchwbjprpekskj.supabase.co";
// Chave pública (publishable): pode ficar no navegador. As tabelas e o bucket não têm acesso público;
// tudo passa pela função "painel", que exige login do e-mail autorizado.
const SUPA_KEY = "sb_publishable_pl5J0FkdBamu5kbwqftBYA_RR6OKnGa";
const API = SUPA_URL + "/functions/v1/painel";
const sb = supabase.createClient(SUPA_URL, SUPA_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" } });

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const okUrl = (u) => typeof u === "string" && u.startsWith("https://");
let dados = { posts: [], uploads: [], status: {} };
let modoCriar = false;
let timer = null;

function aviso(t, ms = 3500) { const m = $("msg"); m.textContent = t; m.style.display = "block"; clearTimeout(aviso.t); aviso.t = setTimeout(() => (m.style.display = "none"), ms); }
function tela(v) {
  for (const id of ["vlogin", "vnova", "vapp"]) $(id).hidden = id !== v;
  $("sessao").hidden = v !== "vapp";
}

// ---------- Login ----------
$("bmodo").onclick = () => {
  modoCriar = !modoCriar;
  $("ltit").textContent = modoCriar ? "Primeiro acesso" : "Entrar";
  $("blogin").textContent = modoCriar ? "Criar senha" : "Entrar";
  $("bmodo").textContent = modoCriar ? "Já tenho senha" : "Primeiro acesso: criar senha";
  $("lsenha").autocomplete = modoCriar ? "new-password" : "current-password";
  $("lsenha").minLength = modoCriar ? 12 : 10;
  $("ldica").textContent = modoCriar ? "Use uma senha forte, com pelo menos 12 caracteres. Você vai receber um e-mail para confirmar." : "";
  $("lmsg").textContent = "";
};
$("flogin").onsubmit = async (e) => {
  e.preventDefault();
  const b = $("blogin"); b.disabled = true; $("lmsg").textContent = "";
  const email = $("lemail").value.trim(), password = $("lsenha").value;
  try {
    if (modoCriar) {
      const { error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } });
      if (error) throw error;
      $("lmsg").textContent = "Pronto. Abra o e-mail de confirmação e clique no link. Depois volte aqui e entre.";
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (err) {
    $("lmsg").textContent = /Invalid login/i.test(err.message) ? "E-mail ou senha incorretos." : /not confirmed/i.test(err.message) ? "Confirme o e-mail pelo link que enviamos antes de entrar." : "Erro: " + err.message;
  }
  b.disabled = false;
};
$("besqueci").onclick = async () => {
  const email = $("lemail").value.trim();
  if (!email) { $("lmsg").textContent = "Digite seu e-mail acima primeiro."; return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
  $("lmsg").textContent = error ? "Erro: " + error.message : "Se o e-mail estiver cadastrado, você vai receber um link para criar uma nova senha.";
};
$("fnova").onsubmit = async (e) => {
  e.preventDefault();
  const { error } = await sb.auth.updateUser({ password: $("nsenha").value });
  if (error) { aviso("Erro: " + error.message, 6000); return; }
  aviso("Senha alterada."); $("nsenha").value = ""; abrirApp();
};
$("btsenha").onclick = async () => {
  const p = $("tsenha").value;
  if (p.length < 12) { aviso("Use pelo menos 12 caracteres."); return; }
  const { error } = await sb.auth.updateUser({ password: p });
  aviso(error ? "Erro: " + error.message : "Senha alterada.", 5000); if (!error) $("tsenha").value = "";
};
$("bsair").onclick = async () => { await sb.auth.signOut(); };

let recuperando = false;
sb.auth.onAuthStateChange((ev, session) => {
  if (ev === "PASSWORD_RECOVERY") { recuperando = true; tela("vnova"); return; }
  if (recuperando && session) return;
  if (session) { $("quem").textContent = session.user.email; if ($("vapp").hidden) abrirApp(); }
  else { clearInterval(timer); dados = { posts: [], uploads: [], status: {} }; $("conta").textContent = "Entre para ver a fila."; tela("vlogin"); }
});

function abrirApp() {
  recuperando = false; tela("vapp"); carregar();
  clearInterval(timer); timer = setInterval(() => { if (document.visibilityState === "visible") carregar(); }, 60000);
}

// ---------- API ----------
async function api(acao, corpo = {}) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { tela("vlogin"); throw new Error("Sessão expirada. Entre de novo."); }
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.access_token, apikey: SUPA_KEY }, body: JSON.stringify({ acao, ...corpo }) });
  const j = await r.json().catch(() => ({ erro: "Resposta inválida do servidor" }));
  if (r.status === 401) { await sb.auth.signOut(); $("lmsg").textContent = "Esta conta não tem acesso ao painel."; throw new Error(j.erro || "Acesso negado"); }
  if (!r.ok || j.erro) throw new Error(j.erro || "Erro " + r.status);
  return j;
}

// ---------- Formulário ----------
const DICAS = {
  reels: "Vídeo MP4 vertical 9:16 (1080×1920), de 3 s a 15 min, até 300 MB.",
  carrossel: "De 2 a 10 imagens ou vídeos. Use todos no mesmo formato (ideal 4:5, 1080×1350).",
  imagem: "Uma imagem, ideal 4:5 (1080×1350).",
};
$("tipo").onchange = () => ($("dtipo").textContent = DICAS[$("tipo").value]);
$("dtipo").textContent = DICAS.reels;
$("legenda").oninput = () => {
  const t = $("legenda").value, h = (t.match(/#[\p{L}\p{N}_]+/gu) || []).length;
  $("cont").textContent = `${t.length} / 2200 caracteres · ${h} / 30 hashtags`;
  $("cont").className = t.length > 2200 || h > 30 ? "dica err" : "dica";
};
$("arq").onchange = () => {
  $("prev").innerHTML = "";
  for (const f of $("arq").files) {
    const d = document.createElement("div");
    const el = document.createElement(f.type.startsWith("video") ? "video" : "img");
    el.src = URL.createObjectURL(f); if (el.tagName === "VIDEO") el.muted = true;
    d.appendChild(el); $("prev").appendChild(d);
  }
};

function paraJpeg(file) {
  return new Promise((ok, no) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1440 / img.naturalWidth);
      const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => (b ? ok(b) : no(new Error("Falha ao converter imagem"))), "image/jpeg", 0.92);
    };
    img.onerror = () => no(new Error("Não consegui ler a imagem " + file.name));
    img.src = URL.createObjectURL(file);
  });
}

async function enviarMidias(postId, files, base) {
  let i = 0;
  for (const f of files) {
    i++; $("prog").textContent = `Enviando mídia ${i} de ${files.length}…`;
    let blob = f, mime = f.type;
    if (f.type.startsWith("image/")) { blob = await paraJpeg(f); mime = "image/jpeg"; }
    else if (!["video/mp4", "video/quicktime"].includes(mime)) throw new Error(`${f.name}: use MP4`);
    const u = await api("url_upload", { post_id: postId, mime, nome: f.name, ordem: base + i - 1 });
    const r = await fetch(u.signed_url, { method: "PUT", headers: { "Content-Type": mime, "x-upsert": "true", apikey: SUPA_KEY }, body: blob });
    if (!r.ok) throw new Error(`Falha no envio de ${f.name} (${r.status})`);
    await api("confirmar_upload", { upload_id: u.upload_id });
  }
  $("prog").textContent = "";
}

function limpar() {
  $("f").reset(); $("pid").value = ""; $("prev").innerHTML = ""; $("midiasAtuais").innerHTML = "";
  $("ftit").textContent = "Novo post"; $("bsalvar").textContent = "Salvar como rascunho"; $("legenda").oninput(); $("tipo").onchange();
}
$("blimpar").onclick = limpar;

function localInput(iso) {
  if (!iso) return "";
  const d = new Date(iso), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

$("f").onsubmit = async (e) => {
  e.preventDefault(); const b = $("bsalvar"); b.disabled = true;
  try {
    const q = $("quando").value;
    const post = { titulo: $("titulo").value.trim(), tipo: $("tipo").value, legenda: $("legenda").value, agendado_para: q ? new Date(q).toISOString() : null };
    if ($("pid").value) post.id = $("pid").value;
    const { post: p } = await api("salvar_post", { post });
    const ja = dados.uploads.filter((u) => u.post_id === p.id).length;
    if ($("arq").files.length) await enviarMidias(p.id, [...$("arq").files], ja);
    aviso("Post salvo como rascunho."); limpar(); await carregar();
  } catch (err) { aviso("Erro: " + err.message, 7000); $("prog").textContent = ""; }
  b.disabled = false;
};

function editar(id) {
  const p = dados.posts.find((x) => x.id === id); if (!p) return;
  $("pid").value = p.id; $("tipo").value = p.tipo; $("titulo").value = p.titulo; $("legenda").value = p.legenda; $("quando").value = localInput(p.agendado_para);
  $("ftit").textContent = "Editando post"; $("bsalvar").textContent = "Salvar alterações"; $("legenda").oninput(); $("tipo").onchange();
  const ms = dados.uploads.filter((u) => u.post_id === id);
  $("midiasAtuais").innerHTML = ms.length ? `<label>Mídias já enviadas</label>` + ms.map((m) => `<div class="row" style="margin:4px 0"><span class="dica" style="flex:1">${esc(m.nome)} (${esc(m.status)})</span><button type="button" class="bad" data-rm="${esc(m.id)}">Remover</button></div>`).join("") : "";
  window.scrollTo({ top: 0, behavior: "smooth" });
}
$("midiasAtuais").onclick = async (e) => {
  const id = e.target.dataset.rm; if (!id) return;
  try { await api("remover_midia", { upload_id: id }); await carregar(); editar($("pid").value); } catch (err) { aviso("Erro: " + err.message, 6000); }
};

// ---------- Fila ----------
const ROT = { rascunho: "Rascunho", aprovado: "Aprovado · vai ao ar", publicando: "Publicando…", publicado: "Publicado", erro: "Erro", cancelado: "Cancelado" };
const TIPO = { reels: "Reels", carrossel: "Carrossel", imagem: "Imagem" };

function render() {
  const s = dados.status || {};
  let c = s.ig_username ? `Conectado como @${esc(s.ig_username)}` : s.tem_token ? "Token salvo, verificando a conta…" : "Instagram ainda não conectado. Abra “Conectar a conta do Instagram”.";
  if (s.ig_token_expira) c += ` · token válido até ${new Date(s.ig_token_expira).toLocaleDateString("pt-BR")}`;
  if (s.ig_erro) c += ` · <b>Atenção:</b> ${esc(s.ig_erro)}`;
  $("conta").innerHTML = c;
  const ps = dados.posts || [];
  if (!ps.length) { $("lista").innerHTML = `<div class="vazio">Nenhum post ainda. Crie o primeiro ao lado.</div>`; return; }
  let html = "", dia = "";
  for (const p of ps) {
    const d = p.agendado_para ? new Date(p.agendado_para) : null;
    const nd = d ? d.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" }) : "Sem data";
    if (nd !== dia) { dia = nd; html += `<div class="dia">${esc(nd)}</div>`; }
    const ms = dados.uploads.filter((u) => u.post_id === p.id);
    const m0 = ms.find((m) => okUrl(m.url));
    const th = m0 ? (m0.mime.startsWith("video") ? `<video src="${esc(m0.url)}#t=0.5" muted preload="metadata"></video>` : `<img src="${esc(m0.url)}" alt="">`) : "";
    const pend = ms.filter((m) => m.status !== "pronto").length;
    const pode = ["rascunho", "aprovado", "erro"].includes(p.status);
    let bt = "";
    if (p.status === "rascunho" || p.status === "erro") bt += `<button class="ok" data-a="aprovar" data-id="${esc(p.id)}">Aprovar</button>`;
    if (p.status === "aprovado") bt += `<button class="sec" data-a="desaprovar" data-id="${esc(p.id)}">Voltar a rascunho</button>`;
    if (pode) bt += `<button class="sec" data-a="editar" data-id="${esc(p.id)}">Editar</button><button class="bad" data-a="cancelar" data-id="${esc(p.id)}">Excluir</button>`;
    if (okUrl(p.permalink)) bt += `<a href="${esc(p.permalink)}" target="_blank" rel="noopener noreferrer">Ver no Instagram</a>`;
    html += `<div class="post"><div class="th">${th}<span>${ms.length}</span></div><div>
      <div class="row"><b>${d ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "--:--"}</b> <span class="chip">${esc(TIPO[p.tipo])}</span> <span class="chip ${esc(p.status)}">${esc(ROT[p.status])}</span></div>
      <div style="font-weight:600;margin-top:4px">${esc(p.titulo || "(sem nome)")}</div>
      <div class="leg">${esc(p.legenda)}</div>
      ${pend ? `<div class="err">${pend} mídia(s) não terminaram de enviar.</div>` : ""}
      ${p.erro ? `<div class="err">${esc(p.erro)}</div>` : ""}
      <div class="row" style="margin-top:6px">${bt}</div></div></div>`;
  }
  $("lista").innerHTML = html;
}

$("lista").onclick = async (e) => {
  const b = e.target.closest("button[data-a]"); if (!b) return;
  const { a, id } = b.dataset;
  if (a === "editar") return editar(id);
  if (a === "cancelar" && b.textContent !== "Confirmar exclusão") { b.textContent = "Confirmar exclusão"; return; }
  b.disabled = true;
  try {
    await api("mudar_status", { id, status: a === "aprovar" ? "aprovado" : a === "desaprovar" ? "rascunho" : "cancelado" });
    aviso(a === "aprovar" ? "Aprovado. Vai ao ar no horário marcado." : "Feito."); await carregar();
  } catch (err) { aviso("Erro: " + err.message, 7000); b.disabled = false; }
};

$("baprovtodos").onclick = async () => {
  const b = $("baprovtodos"); b.disabled = true; let ok = 0; const falhas = [];
  for (const p of dados.posts.filter((x) => x.status === "rascunho")) {
    try { await api("mudar_status", { id: p.id, status: "aprovado" }); ok++; } catch (err) { falhas.push(`${p.titulo || "post"}: ${err.message}`); }
  }
  aviso(`${ok} aprovado(s).` + (falhas.length ? ` ${falhas.length} não: ${falhas.join(" | ")}` : ""), 8000);
  b.disabled = false; await carregar();
};

$("btok").onclick = async () => {
  const b = $("btok"); b.disabled = true;
  try {
    const r = await api("salvar_token", { token: $("tok").value });
    dados.status = r.status; $("tok").value = ""; render();
    aviso(r.status.ig_username ? `Conta @${r.status.ig_username} conectada!` : "Token salvo, mas a conta não respondeu: " + (r.status.ig_erro || ""), 8000);
  } catch (err) { aviso("Erro: " + err.message, 7000); }
  b.disabled = false;
};
$("batualizar").onclick = () => carregar();

async function carregar() {
  try { dados = await api("listar"); render(); }
  catch (err) { $("lista").innerHTML = `<div class="err">Não consegui carregar: ${esc(err.message)}</div>`; }
}

sb.auth.getSession().then(({ data: { session } }) => { if (!session && !recuperando) { $("conta").textContent = "Entre para ver a fila."; tela("vlogin"); } });
}
