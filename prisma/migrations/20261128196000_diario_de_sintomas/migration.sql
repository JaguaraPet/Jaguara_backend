-- Diário de sintomas da família (vômito, coceira...), com intensidade e foto, para mostrar ao veterinário.
CREATE TYPE "tipo_sintoma" AS ENUM ('VOMITO', 'DIARREIA', 'COCEIRA', 'FALTA_DE_APETITE', 'TOSSE', 'ESPIRRO', 'APATIA', 'MANCANDO', 'OUTRO');
CREATE TYPE "intensidade_sintoma" AS ENUM ('LEVE', 'MODERADA', 'FORTE');

CREATE TABLE "registro_sintoma" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pet_id" UUID NOT NULL,
    "data_hora" TIMESTAMPTZ(6) NOT NULL,
    "tipo" "tipo_sintoma" NOT NULL,
    "intensidade" "intensidade_sintoma" NOT NULL,
    "descricao" VARCHAR(500),
    "foto_chave" VARCHAR(255),
    "tutor_id" UUID,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registro_sintoma_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ix_registro_sintoma_pet" ON "registro_sintoma"("pet_id", "data_hora");

ALTER TABLE "registro_sintoma" ADD CONSTRAINT "fk_registro_sintoma_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "registro_sintoma" ADD CONSTRAINT "fk_registro_sintoma_tutor_id" FOREIGN KEY ("tutor_id") REFERENCES "tutor"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- O tutor decide se a empresa vê os sintomas.
ALTER TYPE "escopo_acesso" ADD VALUE 'SINTOMAS' BEFORE 'EDICAO_CLINICA';
