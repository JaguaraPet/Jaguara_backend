-- Ração do pacote aberto: o app calcula quando acaba e lembra de comprar (na loja padrão, se houver).
CREATE TABLE "estoque_racao" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pet_id" UUID NOT NULL,
    "pacote_gramas" INTEGER NOT NULL,
    "aberto_em" DATE NOT NULL,
    "consumo_diario_gramas" INTEGER,
    "empresa_id" UUID,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "estoque_racao_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "estoque_racao_pet_id_key" ON "estoque_racao"("pet_id");

ALTER TABLE "estoque_racao" ADD CONSTRAINT "fk_estoque_racao_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "estoque_racao" ADD CONSTRAINT "fk_estoque_racao_empresa_id" FOREIGN KEY ("empresa_id") REFERENCES "empresa_enterprise"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
