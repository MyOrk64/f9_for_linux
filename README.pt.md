# F9 for Linux

Editor open-source para a Fractal Audio FM9 em Linux, por MIDI USB (SysEx). Edita presets, cenas, blocos, modifiers, o setup e IRs (por agora só .syx), de forma nativa e sem Wine. Ainda está em desenvolvimento e longe de perfeito: PRs, relatórios de erros e melhorias ao código são muito bem-vindos!

Fala com a pedaleira da mesma forma que o FM9-Edit.

Interface em English, Português, Español e Français (⚙ Definições → Idioma).

> Projeto independente, sem ligação nem aprovação da Fractal Audio Systems. "FM9", "FM9-Edit", "Axe-Fx" e "Cab-Lab" são marcas dos respetivos donos.

[Read in English](README.md)

## O que faz (versão 0.17.3)

O que mudou em cada versão: [CHANGELOG.md](CHANGELOG.md).

- **Presets**: lista com os nomes, pesquisa, mudar de preset, mudar o nome, guardar, guardar uma cópia noutro número.
- **Cenas**: trocar (teclas 1–8) e mudar o nome.
- **Grelha**: menu do botão direito como no FM9-Edit (editar, mover, bypass, canal, shunt, todos os tipos de bloco), pôr e apagar blocos, ligar e tirar cabos (os shunts são postos sozinhos), mover blocos para qualquer célula, mover linhas e colunas inteiras, arrastar e largar, copiar e colar blocos com todos os parâmetros.
- **Modifiers**: cada parâmetro que aceita um tem uma luz (acesa quando já tem modifier); clica nela para pôr, editar ou tirar um modifier (fonte, min/max, start/mid/end, slope, scale, offset, attack/release, damping, auto engage…).
- **Blocos**: bypass, canais A–D e edição completa dos parâmetros, com as mesmas páginas do FM9-Edit. O EQ paramétrico tem um gráfico com bandas que se arrastam (arrastar = frequência/ganho, roda do rato = Q). As páginas de EQ gráfico usam faders verticais. Clica no valor ao lado de um slider para o escrever (Enter aplica, Esc cancela).
- **Gráficos ao vivo** (inspirados no Axis): curvas do compressor / gate / multibanda com os medidores de redução de ganho da pedaleira, formas do LFO (Chorus, Flanger, Phaser, Tremolo/Panner, LFO 1 + 2 dos Controllers), envolventes ADSR com a posição atual, ecos do delay (mono, stereo, ping-pong, dual), queda do reverb, resposta do Filter e do Wah, e a curva do modifier com a posição atual da fonte. Mexem enquanto rodas os botões.
- **Afinador grande**: afinador em ecrã inteiro (⤢ no afinador, Esc para fechar).
- **Bloco Cab**: escolha da IR com um clique, nos bancos Factory, Legacy e User.
- **Setup** (definições globais: Config, Audio/I/O, níveis de entrada, EQs de saída, MIDI/Remote) e **Controllers** (LFOs, ADSR, sequenciador, envelope, scene controllers).
- **Backup**: guarda o preset atual, um intervalo de presets ou todos, e as definições do sistema (globais + foot controller) em ficheiros `.syx`.
- **IRs**: importa ficheiros `.syx` de User Cab diretamente para a pedaleira (um ou vários, para slots vazios).
- **Tempo**, **afinador**, **looper** e um **monitor MIDI** (copiar o registo, ou descodificar as mensagens de parâmetros em bloco · parâmetro = valor).
- **Modo demo** com uma FM9 simulada, para experimentar sem a pedaleira.

### Parâmetros dos blocos, sem Wine

A descrição dos parâmetros não vem com a app (pertence à Fractal Audio). A app gera-a no teu computador:

1. Saca o **instalador do FM9-Edit para Windows** em fractalaudio.com (a versão do teu firmware). Nunca é executado.
2. Liga a FM9 e abre **⚙ Definições → Preparar a edição dos blocos…** (ou clica num bloco).
3. Escolhe o instalador e carrega em **Ler da FM9**. A app tira o FM9-Edit.exe do instalador sozinha (LZMA, dentro da app), lê dele as páginas e lê da pedaleira os limites dos parâmetros e as listas de opções (cerca de um minuto). Também serve um FM9-Edit.exe instalado ou um .zip com ele.

Só é preciso fazer isto uma vez, e outra vez depois de cada atualização do firmware. Quem já usa o FM9-Edit no Wine/Bottles pode correr `f9-linux-import` em vez disso.

### O que ainda precisa do FM9-Edit

- **IRs `.wav`**: a Fractal converte os `.wav` com o seu próprio codificador dentro do FM9-Edit. O comando `f9-linux-wav` copia os ficheiros para a bottle do FM9-Edit (Bottles) e abre o Explorador do Wine para os arrastares para o *Manage Cabs*. As IRs `.syx` não precisam de Wine.

## Download

Os pacotes prontos estão na página [Releases](https://github.com/cp1975-byte/f9_for_linux/releases):

- **AppImage** — qualquer distribuição: torna-o executável (`chmod +x F9-for-Linux-*.AppImage`) e abre-o.
- **.deb** — Debian, Ubuntu, Linux Mint: `sudo apt install ./F9-for-Linux-*.deb`
- **.rpm** — Fedora, openSUSE: `sudo dnf install ./F9-for-Linux-*.rpm`
- **.pacman** — Arch, Manjaro, EndeavourOS: `sudo pacman -U ./F9-for-Linux-*.pacman`

Trazem o seu próprio Chromium (Electron), por isso não precisas de navegador. Também podes instalar a partir do código:

## Instalação a partir do código

Precisa de `python3` e de um navegador baseado em Chromium (Chromium, Chrome, Brave, Edge, Vivaldi — nativo, Snap ou Flatpak). O Web MIDI com SysEx só existe no Chromium.

```bash
git clone https://github.com/cp1975-byte/f9_for_linux.git
cd f9_for_linux
bash install.sh              # instalar ou atualizar (por utilizador, sem root)
bash install.sh --uninstall  # remover
```

Isto põe **F9 for Linux** no menu de aplicações e estes comandos em `~/.local/bin`:

| Comando | O que faz |
|---|---|
| `f9-linux` | abre a app |
| `f9-linux-import` | gera a descrição dos parâmetros a partir do FM9-Edit no Wine/Bottles (opcional) |
| `f9-linux-wav ficheiro.wav …` | envia IRs `.wav` para o FM9-Edit no Bottles (também no menu *Abrir com* do gestor de ficheiros) |

## Configuração na FM9

- *Setup → MIDI/Remote → MIDI Channel*: tem de ser igual ao canal nas definições da app (1 por omissão).
- *Setup → MIDI/Remote → Send Realtime Sysex*: põe em **All** para o afinador e o tempo atualizarem em tempo real.

## Problemas comuns

- **Nenhuma porta MIDI encontrada**: vê o cabo e corre `aconnect -l`; a FM9 deve aparecer na lista.
- **Acesso MIDI recusado**: permite "Dispositivos MIDI" nas permissões do site, na janela da app.
- **Porta ocupada**: fecha o FM9-Edit (Wine/Bottles) e qualquer outra app que esteja a usar a FM9.

## Para programadores

```
app/        a app (módulos ES simples, sem build)
  protocol.js   enquadramento e leitura das mensagens SysEx
  device.js     ligação e comandos da FM9
  simulator.js  FM9 simulada para o modo demo e os testes
  i18n.js       traduções (geradas a partir de tools/translations.py)
  defsbuilder.js  gera a descrição dos parâmetros a partir do FM9-Edit (instalador ou .exe) + pedaleira
  lzma.js       descodificador LZMA usado para abrir o instalador do FM9-Edit
  menu.js       menus do botão direito
  backup.js     backups de presets e do sistema (.syx)
  blockgraphs.js  gráficos ao vivo dos blocos (compressor, LFO, ADSR, delay, reverb, filtro)
electron/     janela de desktop para os pacotes AppImage / deb / rpm / pacman
tools/      importador, ajuda para .wav, origem das traduções
tests/      testes em node (núcleo) e um teste da interface com Playwright
docs/       notas sobre o protocolo
```

```bash
node tests/test_core.mjs
python3 -m http.server 17910 --directory app &
python3 tests/ui_test.py http://127.0.0.1:17910/ /tmp/shots
```

Para acrescentar ou corrigir uma tradução, edita `tools/translations.py` e corre-o para gerar de novo `app/i18n.js`.

Releases: muda `version` no `package.json`, acrescenta uma secção `## X.Y.Z` ao `CHANGELOG.md` e a versão aos dois READMEs, e corre *Actions → release → Run workflow*. Os pacotes são gerados e a release é publicada com a secção do CHANGELOG como descrição.

## Licença

GPL-3.0-or-later. Ver [LICENSE](LICENSE).

A app não traz dados da Fractal Audio: a descrição dos blocos é gerada no computador de cada utilizador, a partir da sua FM9 e da sua cópia do FM9-Edit.
