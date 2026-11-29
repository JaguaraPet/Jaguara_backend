-- "Lembrar de novo" tocado várias vezes criou lembretes iguais. Fica um por pessoa, título,
-- mensagem, canal e minuto; os outros são cancelados (não chegam como push repetido).
UPDATE "notificacao" AS n
SET "status" = 'CANCELADA'
WHERE n."status" = 'AGENDADA'
  AND EXISTS (
    SELECT 1
    FROM "notificacao" AS m
    WHERE m."status" = 'AGENDADA'
      AND m."destinatario_id" = n."destinatario_id"
      AND m."titulo" = n."titulo"
      AND m."mensagem" = n."mensagem"
      AND m."canal" = n."canal"
      AND date_trunc('minute', m."data_programada") = date_trunc('minute', n."data_programada")
      AND m."id" < n."id"
  );
