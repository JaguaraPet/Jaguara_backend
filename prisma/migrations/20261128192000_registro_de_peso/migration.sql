-- Histórico de peso do pet (um registro por dia), para a curva de peso no app do tutor.
CREATE TABLE "registro_peso" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pet_id" UUID NOT NULL,
    "data" DATE NOT NULL,
    "peso_kg" DECIMAL(10,2) NOT NULL,
    "observacao" VARCHAR(500),
    "tutor_id" UUID,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registro_peso_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_registro_peso" ON "registro_peso"("pet_id", "data");

ALTER TABLE "registro_peso" ADD CONSTRAINT "fk_registro_peso_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "registro_peso" ADD CONSTRAINT "fk_registro_peso_tutor_id" FOREIGN KEY ("tutor_id") REFERENCES "tutor"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- O peso que já estava no cadastro de cada pet vira o primeiro ponto da curva.
INSERT INTO "registro_peso" ("pet_id", "data", "peso_kg")
SELECT "id", ("atualizado_em" AT TIME ZONE 'America/Sao_Paulo')::date, "peso_kg" FROM "pet" WHERE "peso_kg" IS NOT NULL;
