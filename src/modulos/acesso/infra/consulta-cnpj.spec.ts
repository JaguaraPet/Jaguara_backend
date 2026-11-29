import {
  ConsultaCnpjBrasilApi,
  ConsultaCnpjIndisponivel,
  IDENTIFICACAO,
} from './consulta-cnpj';

const resposta = (status: number, corpo: unknown = {}) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('ConsultaCnpjBrasilApi', () => {
  it('se identifica como Jaguara, porque a BrasilAPI recusa o identificador padrão do Node', async () => {
    const http = jest.fn().mockResolvedValue(
      resposta(200, {
        cnpj: '00000000000191',
        razao_social: 'EMPRESA LTDA',
        descricao_situacao_cadastral: 'ATIVA',
        cnae_fiscal: 7500100,
        qsa: [{ nome_socio: 'FULANA' }],
      }),
    );
    const dados = await new ConsultaCnpjBrasilApi(http).consultar(
      '00000000000191',
    );

    const [, opcoes] = http.mock.calls[0] as [string, RequestInit];
    expect((opcoes.headers as Record<string, string>)['user-agent']).toBe(
      IDENTIFICACAO,
    );
    expect(dados).toMatchObject({
      cnaePrincipal: '7500100',
      socios: ['FULANA'],
    });
  });

  it('trata a recusa da BrasilAPI como base indisponível', async () => {
    const http = jest.fn().mockResolvedValue(resposta(403));
    await expect(
      new ConsultaCnpjBrasilApi(http).consultar('00000000000191'),
    ).rejects.toBeInstanceOf(ConsultaCnpjIndisponivel);
  });

  it('CNPJ que não existe volta vazio', async () => {
    const http = jest.fn().mockResolvedValue(resposta(404));
    await expect(
      new ConsultaCnpjBrasilApi(http).consultar('00000000000191'),
    ).resolves.toBeNull();
  });
});
