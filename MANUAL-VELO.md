# Manual do Projeto VELO

> Leia este arquivo inteiro antes de mexer em qualquer coisa do VELO.
> Vale para qualquer IA (Claude, Muse) ou pessoa que for trabalhar no projeto.
> Dono e decisor: Riccardo. Última atualização: 19/12/2026.

---

## 1. O que é o VELO

Aplicativo de mobilidade (carro e moto), no estilo Uber/99, com foco no Nordeste.

- **Cidades abertas:** Natal, Mossoró, Fortaleza e João Pessoa.
- **Fase atual:** piloto gratuito com 50 carros e 50 motos.
- **Diferencial principal:** atendimento humanizado — suporte feito por pessoas, para motoristas e passageiros.
- **Meta de qualidade:** nível Uber/99. Nada com cara de protótipo.

### Referências: Uber e 99 — inspirar, nunca copiar
Uber e 99 são os concorrentes e a régua de qualidade. Olhar como eles resolvem cada problema (fluxo, clareza, rapidez) e criar a versão VELO.

- **Pode aproveitar:** padrões que o usuário já conhece (pedir corrida, acompanhar no mapa, avaliar). Mudar isso só confunde.
- **Não pode:** copiar telas, cores, ícones, nomes ou textos deles.
- **Tem que ter a cara da VELO:** identidade visual própria e o que eles não têm:
  - suporte feito por gente de verdade;
  - motorista que não paga para trabalhar;
  - Velo Coin para o passageiro;
  - jeito nordestino, próximo, na comunicação.
- Ao propor uma tela, dizer em uma linha: "na Uber/99 é assim, na VELO fica assim, porque...".

---

## 2. Estrutura do repositório (`ChronnusYT/velo-driver`)

| Pasta | O que é | Tecnologia |
|---|---|---|
| `velo-app/` | App do motorista e do passageiro | Expo SDK 58, React Native, Expo Router, TypeScript |
| `velo-admin/` | Painel de gestão | HTML (`index.html`, `acompanhar.html`), publicado na Vercel |
| `velo-site/` | Site público do VELO | — |
| `sql-supabase/` | Scripts SQL numerados (Velo 11 a Velo 60) | PostgreSQL / Supabase |
| `docs/` | Documentos técnicos (cartão, push, plataformas) | Markdown |
| `_apagar/` | Arquivos marcados para descarte | **Não usar. Não apagar sem autorização.** |

### Serviços externos
- **Supabase:** projeto "VeloDriver", região São Paulo, conta `velodriver.adm`.
- **Vercel:** painel em `velo-admin-omega.vercel.app`.
- **Expo:** conta `@chronnusyt`, projeto `velo`. Distribuição no piloto por APK (EAS).
- **Firebase:** só para notificações push.
- **Mapa:** MapLibre + OpenStreetMap (gratuito). Google Maps só depois que o VELO der resultado.
- **Geocodificação:** LocationIQ.
- **Pasta local do painel:** `C:\Users\aquat\Velo\velo-admin`.

### Telas do app (`velo-app/src/app/`)
Login, cadastro, recuperar senha · motorista (`driver`), passageiro (`passenger`), corrida, destino, histórico · ganhos, acerto, Pix, Velo Cash, cartão · veículo, documentos, manutenção, segurança, áreas bloqueadas · benefícios, planejamento, preferências de chamadas, solicitações · chat, suporte, sugestão, termos, perfil, conta, config, permissões, menu, carry.

---

## 3. Regras de negócio (já decididas)

**Dinheiro**
- Comissão da VELO: **20%** (decisão de 19/12/2026). Pode subir aos poucos até ficar fixa perto de **25%**, e **nunca** passa da Uber/99 (30–35%). Muda em Painel → Tarifa e regras; app e site leem/mostram o mesmo número.
- **Dinâmica já existe** (Velo 45/47/48): pico +20%, chuva +30%, feriado +25%, evento +40% (chuva/feriado/evento ligados no painel) e poucos motoristas +15% a +50%. Teto 1,8x, nunca baixa o preço.
- Tarifa mínima do carro: **R$ 8**.
- Pagamento hoje: **Pix direto, dinheiro, ou cartão na maquininha do motorista**.
- Cartão cadastrado no app: **só depois** que existir conta de pagamento (MEI + Mercado Pago).
- Carteira do motorista estilo 99: **em espera** até abrir o MEI.
- **Motorista nunca paga a VELO para trabalhar.** Nada de crédito pré-pago ou compra de créditos pelo motorista.

**Passageiro**
- Cashback virou pontos **Velo Coin**, usados para pagar corridas.
- Combate ao calote ("deixa para o próximo") já tem scripts (Velo 13, 56).

**Motorista**
- Na chamada de corrida (voz, notificação e cartão da oferta) o motorista ouve/vê **só quanto ele recebe**, nunca o total do passageiro, como na Uber/99 (decisão de 19/12/2026). Depois de aceitar, ele vê o valor a cobrar quando o pagamento é em dinheiro, Pix ou maquininha.
- Cadastro como **Pessoa Física ou MEI**.
- Aprovação com documentos e selfie do dia.

**Corrida justa: aceite, cancelamento e "segurar corrida"** (aprovado em 19/12/2026, a construir)
- O **GPS é o juiz**. "Cheguei ao local" só vale se o GPS do motorista estiver perto do embarque.
- O motorista só ganha **taxa de cancelamento** (passageiro não apareceu ou cancelou tarde) se o GPS mostrar que ele chegou e esperou o tempo mínimo.
- Motorista que aceita e não vai ao embarque (parado ou indo pro lado contrário):
  - o app avisa o passageiro, libera o cancelamento **grátis** e já chama outro motorista;
  - quem repete isso perde **prioridade nas chamadas**.
- Passageiro que cancela **depois** do motorista chegar paga a taxa, que vai pro motorista.
- **Prêmio** pra quem aceita rápido e completa bem: prioridade nas chamadas e/ou Velo Coin.
- Ninguém é obrigado a aceitar corrida. A regra pune só o abuso dos dois lados.

**Pausado no piloto (ocultar, não apagar)**
- **Giro-Back** e taxímetro: só liberar em "Velo Benefícios" depois de retorno positivo do piloto.

**Futuro (não construir agora)**
- **VELO Care:** parceria com seguradoras, oficinas e lava-jatos. Mensalidade com carência, descontada dos ganhos semanais em duas metades. Parceiros pagam comissão de intermediação à VELO.
- **Troco-Flash:** troco digital.
- Corretora de seguros própria.

**Custo**
- O piloto roda **100% gratuito**. Planos free (Supabase, Vercel, Expo) até a VELO se estabilizar.
- Antes de propor qualquer serviço pago, avisar o Riccardo.

---

## 4. Regras de trabalho

1. **Toda melhoria no app vem junto com a atualização no painel de gestão.** Sem exceção.
2. **Nada destrutivo sem autorização:** não apagar arquivos, não apagar tabelas/colunas, não publicar, não mexer em produção sem o "pode" do Riccardo.
3. **SQL novo:** um arquivo novo em `sql-supabase/`, com o próximo número (`Velo 58 - ...`), nome descritivo, e cada query com um comentário de nome. Nunca editar script já aplicado.
4. **RLS ligado em toda tabela nova.** Conferir permissões antes de entregar.
5. **Antes de dizer "pronto":** rodar `npx expo lint` e `npx tsc --noEmit` no `velo-app`. Não afirmar que testou sem ter testado.
6. **Expo muda muito:** seguir o `velo-app/AGENTS.md` (consultar a documentação da versão 58, não confiar na memória).
7. **Sugestões de motoristas e passageiros** chegam pelo painel e são analisadas por semana. O Riccardo decide o que entra.
8. **Comandos para o Riccardo:** sempre em Windows PowerShell.

---

## 5. Padrão de qualidade "nível Uber/99"

Uma tela só está pronta quando tem:

- **Os quatro estados:** carregando, vazio, erro e sucesso. Nunca tela em branco nem erro técnico na cara do usuário.
- **Mensagens humanas** em português, que dizem o que fazer ("Sem internet. Tentando de novo...").
- **Visual consistente:** fontes Inter e Space Grotesk, mesmos espaçamentos, cores e botões em todo o app.
- **Toque confortável:** botões de no mínimo 44px, contraste legível no sol, funciona com uma mão.
- **Rápido:** nada de travar a tela esperando servidor; mostrar algo na hora.
- **Funciona com internet ruim:** o motorista roda na rua.
- **Segurança:** dados do passageiro e do motorista protegidos (telefone oculto, RLS, código de verificação da viagem).

Se não der para cumprir tudo, dizer claramente o que ficou faltando.

---

## 6. Como pedir uma tarefa (modelo para o Riccardo)

```
Tarefa: [o que você quer]
Para quem: [motorista / passageiro / painel]
Como sei que ficou bom: [o que você quer ver funcionando]
Não pode: [o que não deve mudar]
```

Exemplo:
> Tarefa: tela de ganhos mostrar o total da semana.
> Para quem: motorista.
> Como sei que ficou bom: abro a tela e vejo o total, com o painel mostrando o mesmo valor.
> Não pode: mudar a comissão.

---

## 7. Pendências de organização encontradas (19/12/2026)

- `sql-supabase/` tem arquivos **duplicados com nome corrompido** (acentos quebrados) no Velo 32 e Velo 33 — mesmo conteúdo (mesmo SHA), só o nome muda; aguardando autorização para renomear/mover (19/12/2026).
- Existem **dois arquivos "Velo 51"** diferentes (antifraude enabled × coluna details) e números faltando (1–10, 26–31, 36, 41). Confirmar quais foram aplicados no Supabase antes de renumerar.
- Velo 14 e Velo 45 têm o mesmo título "Dinâmica automática" (conteúdos diferentes).
- Comissão 20%: publicada e **virada no painel pelo Riccardo em 19/12/2026**, motoristas do piloto avisados. Feito.
- Velo 58 (código de embarque opcional): aguardando Riccardo rodar no Supabase para testar painel/app.
- Velo 60 (motivos da dinâmica na estimativa/oferta): aguardando Riccardo rodar no Supabase; teto da dinâmica 1,5x é campo do painel (Dinâmica → Teto total), mudança dele.
- `velo-app/AGENTS.md` é o modelo genérico do Expo; este manual completa ele com as regras do VELO.
- Pasta `_apagar/` aguardando decisão do Riccardo.

---

## 8. Divisão entre Claude e Muse

- Os dois leem este manual antes de começar.
- Quem terminar uma tarefa atualiza a seção 7 (pendências) e o que mudou nas regras.
- Decisões novas de negócio só entram aqui depois do "aprovado" do Riccardo.
