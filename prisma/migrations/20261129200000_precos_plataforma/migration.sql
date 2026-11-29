-- Preços das assinaturas do Jaguara (PANTERA e planos do Enterprise), mudados pela administração.
CREATE TABLE "preco_plataforma" (
    "chave" VARCHAR(20) NOT NULL,
    "valor_mensal" DECIMAL(10,2) NOT NULL,
    "atualizado_por_id" UUID,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "preco_plataforma_pkey" PRIMARY KEY ("chave"),
    CONSTRAINT "ck_preco_plataforma_chave" CHECK ("chave" IN ('PANTERA', 'ESSENCIAL', 'EQUIPE', 'CLINICA')),
    CONSTRAINT "ck_preco_plataforma_valor" CHECK ("valor_mensal" > 0)
);
