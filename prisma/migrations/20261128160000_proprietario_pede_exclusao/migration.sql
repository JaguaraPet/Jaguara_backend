-- A conta da empresa passa a poder pedir a exclusão dela mesma (UC-46, FA2).
-- Vale para o perfil Proprietário de cada empresa e para o perfil global da conta principal.
INSERT INTO "perfil_permissao" ("perfil_acesso_id", "permissao_id")
SELECT pa."id", p."id"
FROM "perfil_acesso" pa
CROSS JOIN "permissao" p
WHERE p."codigo" = 'privacidade:solicitar'
  AND (
    (pa."nome" = 'Proprietário' AND pa."escopo" = 'EMPRESA')
    OR (pa."nome" = 'Empresa' AND pa."escopo" = 'GLOBAL' AND pa."empresa_id" IS NULL)
  )
ON CONFLICT DO NOTHING;
