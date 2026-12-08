import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function resposta(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function excluirPasta(bucket: ReturnType<ReturnType<typeof createClient>["storage"]["from"]>, pasta: string) {
  const arquivos: string[] = [];
  const limite = 1000;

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

  return arquivos.length;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return resposta({ error: "Método não permitido." }, 405);

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) {
      return resposta({ error: "Não autenticado." }, 401);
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
    if (erroAutenticacao || !user) return resposta({ error: "Sessão inválida ou expirada." }, 401);

    const body = await req.json();
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const bucket = supabaseAdmin.storage.from("imagens");

    // Limpeza retroativa: percorre os serviços finalizados ou cancelados já existentes.
    if (body.limpar_historico === true) {
      let offset = 0;
      const limite = 500;
      let totalServicos = 0;
      let totalImagens = 0;

      while (true) {
        const { data: servicos, error } = await supabaseAdmin
          .from("agenda")
          .select("id")
          .or("finalizado.eq.true,cancelado.eq.true")
          .order("id")
          .range(offset, offset + limite - 1);

        if (error) throw error;
        if (!servicos || servicos.length === 0) break;

        for (const servico of servicos) {
          const quantidade = await excluirPasta(bucket, `agenda/${servico.id}`);
          totalImagens += quantidade;

          const { error: erroAtualizacao } = await supabaseAdmin
            .from("agenda")
            .update({ imagens: null })
            .eq("id", servico.id);

          if (erroAtualizacao) throw erroAtualizacao;
          totalServicos++;
        }

        if (servicos.length < limite) break;
        offset += limite;
      }

      return resposta({
        success: true,
        servicos_processados: totalServicos,
        imagens_excluidas: totalImagens,
        message: "Limpeza dos serviços finalizados e cancelados concluída.",
      });
    }

    const idAgenda = String(body.id ?? "").trim();
    if (!idAgenda || !/^[0-9a-f-]+$/i.test(idAgenda)) {
      return resposta({ error: "Identificador do serviço inválido." }, 400);
    }

    const { data: servico, error: erroServico } = await supabaseAdmin
      .from("agenda")
      .select("id, finalizado, cancelado")
      .eq("id", idAgenda)
      .maybeSingle();

    if (erroServico) throw erroServico;
    if (!servico) return resposta({ error: "Serviço não encontrado." }, 404);
    if (servico.finalizado !== true && servico.cancelado !== true) {
      return resposta({ error: "O serviço não está finalizado nem cancelado." }, 409);
    }

    const quantidade = await excluirPasta(bucket, `agenda/${idAgenda}`);
    const { error: erroAtualizacao } = await supabaseAdmin
      .from("agenda")
      .update({ imagens: null })
      .eq("id", idAgenda);

    if (erroAtualizacao) throw erroAtualizacao;

    return resposta({
      success: true,
      deleted: quantidade,
      message: "Imagens do serviço excluídas.",
    });
  } catch (error) {
    console.error("Erro ao excluir imagens de serviços:", error);
    return resposta({
      error: error instanceof Error ? error.message : "Erro interno ao excluir imagens.",
    }, 500);
  }
});
