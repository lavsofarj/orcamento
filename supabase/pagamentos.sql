-- Campos para controle de pagamento dos serviços realizados.
ALTER TABLE public.agenda
  ADD COLUMN IF NOT EXISTS pagamento_realizado boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS metodo_pagamento text;

ALTER TABLE public.agenda
  DROP CONSTRAINT IF EXISTS agenda_metodo_pagamento_check;

ALTER TABLE public.agenda
  ADD CONSTRAINT agenda_metodo_pagamento_check
  CHECK (metodo_pagamento IS NULL OR metodo_pagamento IN ('PIX', 'Dinheiro', 'Cartão'));
