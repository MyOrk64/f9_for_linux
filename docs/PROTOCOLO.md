# Protocolo de edição da FM9 (descoberto a partir de capturas USB)

Fonte: capturas usbmon do FM9-Edit 1.03.22 com FM9 firmware 12.00 (24-11-2026).
Estado: confirmado em 3 capturas (abrir, gain, tipo de amp). As 3685 mensagens de edição enviadas pelo FM9-Edit nessas capturas são reproduzidas byte a byte pelo `buildEdit()`. Ainda não testado numa FM9 a partir da app.

## Enquadramento

Todas as mensagens de edição usam a função `0x01`, com 15 bytes de dados fixos no pedido:

```
F0 00 01 74 12 01  CC CC  BB BB  PP PP  VV VV VV VV VV  00 00 00 00  CS F7
                   cmd    bloco  param  valor (35 bits)  extra
```

- `CC CC`, `BB BB`, `PP PP`: números de 14 bits (LSB primeiro, 7 bits por byte).
- `BB BB`: ID do bloco (os mesmos da especificação pública: 58 = Amp 1, 62 = Cab 1, 70 = Delay 1...).
- `VV×5`: inteiro de 32 bits em 5 grupos de 7 bits, **LSB primeiro**. Em geral é um `float32` IEEE (valor normalizado 0..1); em alguns comandos é um inteiro.
- `CS`: XOR de todos os bytes anteriores `& 0x7F` (igual à especificação pública).

As respostas têm o mesmo cabeçalho. As de 60 bytes trazem, depois do valor, 4 bytes (`00 00 20 00`) e um **texto empacotado em 7 bits, MSB primeiro** (8 bits por carácter, terminado em 0): é o valor já formatado para mostrar ("4.98", "10.00", "USA JP IIC+ Green", "THRU").

## Comandos identificados

| cmd | Nome provisório | Pedido | Resposta |
|---|---|---|---|
| `0x1A` | GET parâmetro | bloco, param (valor ignorado) | float normalizado + texto formatado |
| `0x52` | SET parâmetro (normalizado) | bloco, param, float 0..1 | novo valor + texto formatado |
| `0x09` | SET parâmetro (valor bruto/índice) | bloco, param, float com o índice (ex.: 153.0) | valor normalizado + texto do índice |
| `0x19` | ler medidor | bloco 58, param 136 | valor do medidor (sondado ~15×/s) |
| `0x39` | ? (estado de modificadores?) | bloco, param | 0 |
| `0x2A` | nome do preset N | valor = número do preset (inteiro) | texto com o nome (32 car.) |
| `0x2E` | dados do preset atual | — | 755 bytes empacotados: nome do preset + nomes das 8 cenas + ... |
| `0x01` | informação de um bloco | bloco | 115 bytes empacotados (por decifrar) |
| `0x4B` | ? (16 entradas, "<EMPTY>") | índice 0..15 | texto |
| `0x37` | CPU | — | float (% de CPU, ex.: 44.87) |
| `0x7B` | ? (sondagem por bloco) | blocos 58, 59, 2, 1 | inteiro |
| `0x00` | GET global? | bloco 2 (Controllers), param 32 | "177 BPM" |
| `0x1B`, `0x56` | ? | | |

Outras funções (fora da `0x01`): `0x00` com modelo `0x7F` (procura de dispositivos), `0x08` (firmware), `0x47`.

## Parâmetros vistos no Amp 1 (bloco 58)

| param | Significado | Exemplo |
|---|---|---|
| 10 | Tipo de amp | "USA JP IIC+ Green"; índice 153 = "5F1 Tweed"; 153/335 = 0.4567, logo 336 tipos |
| 11 | Gain (Input Drive) | 0.0 → "0.00", 0.4984 → "4.98", 1.0 → "10.00" |
| 31 | ? | "10.00" |
| 3 | ? | "THRU" |
| 136 | medidor | |

## Descrição dos parâmetros

- Limites, tipo e listas de opções: ficheiro `effectDefinitions_<fw>.cache` que o FM9-Edit grava em `AppData/Roaming/Fractal Audio/FM9-Edit/`. Formato: cabeçalho de 0x2A bytes, `u32` número de tipos de bloco; por tipo `u32 id, u32 n`; por parâmetro `u16 id, u8 kind, u8 unit, u16, f32 min, f32 max, f32 escala, f32 passo, u32 n_textos, (u32 len + texto)*, u16 flags, u32 n_extra, u32*n_extra`.
- Nomes e páginas: XML embutido no `FM9-Edit.exe` (`__block_layout.xml`, `__amp_layout_v06p00.xml`) e tabelas `{nome, id}` do editor. Id no aparelho = id do editor − 1 (o mesmo desvio dos IDs de bloco), com exceções nos parâmetros comuns, resolvidas pelo `kind` (0x7x mix, 0x8x nível, 0x9x balanço, 0xAx/0xBx bypass mode, 0xDx global mix, 0xEx bypass).
- O importador (`tools/importar-fm9edit.py`) faz este cruzamento no computador do utilizador.

## Grelha (capturas de 24-11-2026, preset vazio 405)

Grelha de 14 colunas × 6 linhas. **Célula = coluna × 6 + linha** (0-based, por colunas).

| cmd | Ação | Campos |
|---|---|---|
| `0x2E` | ler os dados do preset | resposta: 640 bytes empacotados (8→7 bits, MSB primeiro) a partir do byte 21. Nome em [16..48); grelha em [304..640): 84 células × 4 bytes = `id do bloco (u16 LE)`, `máscara de entradas` (bit r = cabo vindo da linha r da coluna anterior), `0` |
| `0x30` | escolher célula | valor = célula; a FM9 responde com o mesmo valor |
| `0x32` | pôr bloco | bloco = id, valor = célula (depois de `0x30`) |
| `0x33` | apagar | valor = célula (depois de `0x30`); resposta `0x6A` |
| `0x35` | cabo | valor 1 = ligar, 2 = desligar; 4 bytes extra `00 00 02 00` (2 bytes de dados) + `[origem, destino]` empacotados (8→7 bits) |
| `0x36` | mover (a partir da célula escolhida) | 0 = bloco para a esquerda (confirmado); 1/2/3 = bloco para a direita/cima/baixo (deduzidos pela ordem); 4/5 = trocar a coluna com a da esquerda/direita; 6/7 = trocar a linha com a de cima/baixo (Block → Move no FM9-Edit; confirmados em 26-11-2026) |
| `0x26` | guardar preset | valor = número do preset (0-based); resposta `0x6A` |

Shunts (passagens de cabo) são blocos com IDs a partir de 1024. Para um cabo que atravessa várias colunas, o FM9-Edit põe um shunt em cada célula vazia da linha de origem e liga a cadeia célula a célula.

Todas as 80 mensagens de grelha das capturas são reproduzidas byte a byte por `gridCmd` (`app/protocol.js`).

## Nomes, cópias e blocos (capturas de 26-11-2026)

| Mensagem | Ação | Campos |
|---|---|---|
| `01` cmd `0x28` | nome do preset em edição | dados: 32 caracteres (espaços à direita), empacotados como os cabos (`00 00 20 00` + 8→7 bits) |
| `01` cmd `0x2B` | nome de uma cena | igual, com valor = número do preset; cena em `param` (só a cena 1 foi capturada; a app confirma relendo os nomes e repõe se mudar a cena errada) |
| `01` cmd `0x26` | guardar | valor = número de destino; com outro número é o "Save a Copy" |
| função `0x1F` + id do bloco (14 bits) | ler o conteúdo de um bloco | a FM9 responde `0x74` (id + tamanho), uma ou mais `0x75` (dados), `0x76` (fim) |
| `0x74`/`0x75`/`0x76` enviados | escrever o conteúdo de um bloco | colar = pôr a instância livre seguinte na grelha (`0x30`+`0x32`) e enviar o conteúdo copiado com o id novo no `0x74` |
| `01` cmd `0x27` | carregar o preset N para edição (visto no Manage Presets) | não usado |

O FM9-Edit numera os presets a partir de 1: o "401" do editor é o 400 nas mensagens.

## IRs / User Cabs (captura de 26-11-2026, slot U1.0154)

Um `.syx` de IR são as mesmas mensagens que passam no cabo:

| Função | Conteúdo |
|---|---|
| `0x7A` | slot (14 bits: User Cab n = 2048 + n − 1) + 2 bytes (nº de amostras, 14 bits: 2048) |
| `0x7B` (×8) | 2 bytes (256) + dados da IR no formato da Fractal, específicos do aparelho; a app não os interpreta |
| `0x7C` | 5 bytes de verificação |

A FM9 confirma cada mensagem com `0x64 [função, 0]`. O FM9-Edit só espera pela confirmação antes de enviar a seguinte. O nome do slot lê-se com `01` cmd `0x4B`, valor = id do slot (resposta com 32 caracteres; `<EMPTY>` se vazio).

A conversão `.wav` → `.syx` fica no Cab-Lab: os dados da IR vêm num formato próprio da Fractal, ligado ao aparelho, e a app não o tenta reproduzir.

## Escolher a IR no bloco Cab

Parâmetros do Cab (bloco 62): 0/1 = Bank da IR 1/2 (`FACTORY 1, FACTORY 2, USER, LEGACY, SCRATCHPAD`), 4/5 = número da IR 1/2 (0–1023), ambos com `0x09` (valor bruto). Bank primeiro, depois o número.

- **Todos os bancos (Factory 1/2, User, Legacy)**: valor = posição na lista a começar em 0 (o "#1" é o valor 0). No User, o slot n é o valor n − 1, tal como o id 2048 + n − 1. Confirmado por utilizadores: com valor = número, a FM9 escolhia a IR seguinte (Factory) e a app mostrava o User Cab anterior ao da FM9 (issue #3). A leitura antiga da captura (U1.0154 → 154) estava errada.
- Nomes: listas 65520 (Factory 1), 65521 (Factory 2), 65522 (Legacy) e 65523 (User, no momento em que o FM9-Edit criou a cache) nas definições do bloco Cab.

## Falta descobrir

- Confirmar numa captura os valores 1, 2 e 3 de `0x36` (arrastar um bloco no FM9-Edit para a direita, para cima e para baixo).

## Definições lidas da FM9 (captura de 27-11-2026, 1.º arranque do FM9-Edit)

Função 0x01, comandos:

- `0x01` info do bloco → 80 bytes: u32 id, u32 tipo, …, u32[7] nº de parâmetros, nome em [32..64).
- `0x1C` definição de um parâmetro → 36 bytes: u32 ?, u8 kind, u8 unit, u16 0, f32 min, max, default, scale, step,
  u32 tabela de textos (0 = sem lista), u32 flags (bit 0 = aceita modifier).
- `0x1F` texto de uma opção: valor = índice (min..max). O FM9-Edit não pede os textos de kind 0xE0 (bypass).
- `0x4B` nomes das IRs: 0..1023 Factory 1, 1024..2047 Factory 2, 2048..3071 User, 3072.. Legacy (189 no fw 12).
- O bloco Global (1) tem números espalhados até 14908 (ver `GLOBAL_PARAMS` em protocol.js).

## Modifiers (captura de 28-11-2026)

- `0x39` (bloco, parâmetro) → valor = nº do bloco do modifier ligado (0 = nenhum). O FM9-Edit pergunta isto para
  cada parâmetro com a flag de modifier quando abre um bloco, e repete para o parâmetro aberto (luz amarela).
- `0x3A` (bloco, parâmetro) → cria o modifier e devolve o nº do bloco (3..34, 32 por preset).
- O modifier edita-se como um bloco: Source (CTRLID) = 0, Min 1, Max 2, Start 3, Mid 4, End 5, Slope 6, Attack 7,
  Auto Engage 10, PC Reset 11, Off Value 12, Scale 13, Offset 14, Release 15, Update Rate 16, Channel 17, Damping 24.
- Tirar: SET_RAW Source = 0 (NONE). Depois disso 0x39 responde 0.
- `0x19` (modifier, 18) dá a posição atual da entrada (para o cursor do gráfico).

## Monitores ao vivo e curvas dos gráficos

- `0x19 (bloco, parâmetro)` devolve um valor normalizado 0..1 de um parâmetro de monitorização. O FM9-Edit pergunta-o continuamente enquanto a página está aberta. Usados pela app: compressor 25 (redução de ganho, −40..0 dB), gate 13 (−60..0 dB), multibanda 28/29/30 (−30..0 dB), posição da ADSR 1/2 nos Controllers 123/125 (0..1 ao longo do tempo), posição da fonte de um modifier 18.
- `0x23 (bloco, graphIndex)` devolve a curva já calculada pela FM9 (até 128 float32, 7 bits). Os índices vêm do atributo `graphIndex` dos controlos `graph*` no `__block_layout.xml`. Ainda não é usado: os eixos de cada gráfico não são conhecidos, por isso a app calcula as curvas ela própria.

## Backups (issue #4)

- Preset guardado: `F0 00 01 74 12 03 [nº alto] [nº baixo] 00 cs F7`. O byte 0 no fim faz parte do pedido; sem ele a FM9 não envia o backup e a ligação MIDI pode ficar bloqueada. Resposta: `0x77` + N×`0x78` (3082 B) + `0x79`.
- Sistema: `F0 00 01 74 12 43 cs F7` (sem dados). Resposta: `0x51` + N×`0x52` (3082 B), com ou sem o rodapé `0x53` consoante a captura; a app aceita os dois casos (fim por silêncio de 1,5 s).
- Durante um backup a app não envia mais nada à FM9, e só pede o seguinte depois de ela se calar.
