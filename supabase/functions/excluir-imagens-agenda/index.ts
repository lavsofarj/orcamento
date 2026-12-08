import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Método não permitido." }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Não autenticado." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const token = authorization.replace("Bearer ", "");
    const supabaseAuth = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: { user }, error: erroAutenticacao } = await supabaseAuth.auth.getUser(token);
    if (erroAutenticacao || !user) {
      return new Response(JSON.stringify({ error: "Sessão inválida ou expirada." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { id } = await req.json();
    const idAgenda = String(id ?? "").trim();

    if (!idAgenda || !/^[0-9a-f-]+$/i.test(idAgenda)) {
      return new Response(JSON.stringify({ error: "Identificador do serviço inválido." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Só permite excluir as imagens se o serviço já estiver finalizado no banco.
    const { data: servico, error: erroServico } = await supabaseAdmin
      .from("agenda")
      .select("id, finalizado")
      .eq("id", idAgenda)
      .maybeSingle();

    if (erroServico) throw erroServico;
    if (!servico) {
      return new Response(JSON.stringify({ error: "Serviço não encontrado." }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (servico.finalizado !== true) {
      return new Response(JSON.stringify({ error: "O serviço ainda não está finalizado." }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const pasta = `agenda/${idAgenda}`;
    const bucket = supabaseAdmin.storage.from("imagens");
    const arquivos: string[] = [];
    const limite = 1000;

    // A pasta do Storage é virtual; removendo todos os arquivos ela deixa de aparecer.
    for (let offset = 0; ; offset += limite) {
      const { data, error } = await bucket.list(pasta, {
        limit: limite,
        offset,
        sortBy: { column: "name", order: "asc" },
      });

      if (error) throw error;

      const lote = (data ?? [])
        .filter((arquivo) => arquivo.name && arquivo.id)
        .map((arquivo) => `${pasta}/${arquivo.name}`);

      arquivos.push(...lote);

      if (!data || data.length < limite) break;
    }

    for (let i = 0; i < arquivos.length; i += 100) {
      const { error } = await bucket.remove(arquivos.slice(i, i + 100));
      if (error) throw error;
    }

    const { error: erroAtualizacao } = await supabaseAdmin
      .from("agenda")
      .update({ imagens: null })
      .eq("id", idAgenda);

    if (erroAtualizacao) throw erroAtualizacao;

    return new Response(JSON.stringify({
      success: true,
      deleted: arquivos.length,
      message: "Imagens do serviço excluídas.",
    }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Erro ao excluir imagens do serviço:", error);
    return new Response(JSON.stringify({
      error: error instanceof Error ? error.message : "Erro interno ao excluir imagens.",
    }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
