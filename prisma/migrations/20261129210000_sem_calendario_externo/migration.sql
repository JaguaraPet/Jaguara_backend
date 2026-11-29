-- UC-09 passa a ser "Pôr o compromisso no Google Agenda" (link de modelo do Google, sem conta
-- conectada). Trazer compromissos da agenda pessoal sai: traria coisas que não são do pet.

-- Compromissos que vieram do Google: saem da agenda do pet.
UPDATE "agendamento" SET "evento_id" = NULL
WHERE "evento_id" IN (SELECT "id" FROM "evento_calendario" WHERE "origem" = 'CALENDARIO_EXTERNO');
DELETE FROM "evento_calendario" WHERE "origem" = 'CALENDARIO_EXTERNO';

ALTER TABLE "evento_calendario" DROP CONSTRAINT IF EXISTS "fk_evento_calendario_calendario_externo_id";
ALTER TABLE "evento_calendario" DROP COLUMN "calendario_externo_id", DROP COLUMN "id_externo";
DROP TABLE "calendario_externo";
DROP TYPE "provedor_calendario";

-- A origem do evento fica só manual ou agendamento.
ALTER TYPE "origem_evento" RENAME TO "origem_evento_antiga";
CREATE TYPE "origem_evento" AS ENUM ('MANUAL', 'AGENDAMENTO');
ALTER TABLE "evento_calendario" ALTER COLUMN "origem" TYPE "origem_evento" USING ("origem"::text::"origem_evento");
DROP TYPE "origem_evento_antiga";
