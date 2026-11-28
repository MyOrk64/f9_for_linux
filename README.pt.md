# F9 for Linux (português)

App para controlar a **Fractal Audio FM9** em Linux, sem Wine.
Fala diretamente com a pedaleira por MIDI USB.

> Projeto independente, sem ligação à Fractal Audio Systems. "FM9" e "Fractal Audio" são marcas dos respetivos donos.

## O que faz (versão 0.9)

- Deteta a FM9 automaticamente e mostra a versão do firmware
- **Presets**: lista com os 512 nomes (lidos da pedaleira e guardados), pesquisa, anterior/seguinte
- **Cenas**: as 8 cenas com os nomes, e troca de cena com um clique
- **Blocos**: ligar/desligar cada bloco do preset e escolher o canal A–D
- **Tempo**: ver, ajustar e TAP, com um LED que pisca ao ritmo
- **Afinador**: nota, corda e desvio em cêntimos
- **Looper**: Rec, Play, Undo, Once, Reverse e Half, com o estado atual
- Deteta mudanças feitas na própria pedaleira (footswitches, botões)
- **Monitor MIDI**: mostra todas as mensagens enviadas e recebidas e permite guardá-las num ficheiro
- **Editar os parâmetros dos blocos** (experimental): clica num bloco para abrir as mesmas páginas do FM9-Edit (Amp: Preamp, Power Amp, Speaker…), com knobs, listas e interruptores. Inclui a escolha do tipo (modelo de amp, de drive, de delay…)
- **Grelha de routing** (experimental): vê os blocos e os cabos como no FM9-Edit; põe blocos em células vazias, liga e desliga cabos (com shunts automáticos nos cabos compridos), apaga blocos, **move-os para qualquer célula** (ferramenta Mover ou arrastando com o rato), move linhas e colunas inteiras e **guarda o preset** na FM9
- **Nomes**: duplo clique no nome do preset ou de uma cena para o mudar
- **Guardar cópia…** noutro número (avisa se esse número não estiver vazio)
- **Copiar e colar blocos** com todos os parâmetros (o bloco colado é a instância livre seguinte: Delay 1 → Delay 2)
- **Importar IRs** (botão IRs): envia ficheiros `.syx` de IR para os slots de User Cab (1–1024), um ou vários de uma vez, com procura de slots vazios e aviso antes de substituir um slot ocupado. Os `.wav` importam-se pelo FM9-Edit no Bottles: o comando `f9-linux-wav` (ou "Abrir com → FM9: enviar IR .wav" no gestor de ficheiros) copia-os para `C:\IRs` na bottle e abre o Explorador do Wine, de onde se arrastam para o Manage Cabs
- **Escolher a IR do bloco Cab com um clique**: no editor do Cab (tipo Legacy), "Escolher IR…" abre a lista de Factory 1, Factory 2, User e Legacy, com pesquisa; clica numa IR e fica escolhida
- Numeração dos presets a partir de 1, como no FM9-Edit (pode-se mudar em ⚙ Definições)
- Atalhos de teclado: `←` `→` mudam de preset, `1`–`8` mudam de cena, `T` faz tap, `Esc` fecha o editor

**Ainda não faz:** reordenar/trocar presets (Manage Presets), gerir cabs ou fazer backups.

Ao mover um bloco, a app leva-o passo a passo (uma casa de cada vez) por células vazias e confirma cada passo na grelha da FM9. Se a pedaleira não fizer o passo esperado, a app pára e avisa.

### Sobre a edição de parâmetros
- As alterações ficam no preset em edição, tal como no FM9-Edit. **Não são gravadas** até carregares em **Guardar preset** (ou guardares na pedaleira). Se mudares de preset sem guardar, perdes-as.
- **Guardar preset** grava por cima do preset atual (o número que aparece no topo). Pede confirmação antes.
- É uma funcionalidade nova, descoberta a partir de capturas do tráfego USB. Antes de a usares a sério, faz um backup dos teus presets (Fractal-Bot ou FM9-Edit).
- A descrição dos parâmetros (nomes, páginas, limites) **não vem com a app**. O instalador gera-a no teu computador a partir da tua cópia do FM9-Edit (ver abaixo).

## Instalação (Fedora)

```bash
sudo dnf install chromium        # se ainda não tiveres Chromium/Chrome/Brave
unzip fm9-linux.zip
cd fm9-linux
bash install.sh
```

Abre **FM9 Linux** no menu de aplicações. Na primeira vez, aceita o pedido de acesso a dispositivos MIDI.

### Parâmetros dos blocos
O instalador procura o FM9-Edit no Wine ou no Bottles e gera a descrição dos parâmetros a partir de dois ficheiros teus: o `FM9-Edit.exe` e a cache `effectDefinitions_*.cache` (que o FM9-Edit cria quando liga à FM9). Se aparecer "Parâmetros NÃO importados":
1. abre o FM9-Edit ligado à FM9 uma vez, até aparecer "Connected";
2. corre `f9-linux-import`.

Volta a correr `f9-linux-import` sempre que atualizares o firmware da FM9 (e o FM9-Edit).

Para atualizar, volta a correr `bash install.sh` com a versão nova. Para desinstalar, corre `bash install.sh --uninstall`.

### Porquê o Chromium?
A app usa **Web MIDI**, que só os navegadores baseados em Chromium suportam por completo. Abre numa janela própria, sem barra de endereços, a partir de ficheiros guardados no teu computador (`~/.local/share/fm9-linux`), e não precisa de internet.

## Configuração na FM9

- **Setup → MIDI/Remote → MIDI Channel**: tem de coincidir com o canal definido em ⚙ Definições (por omissão é o 1). É usado para mudar de preset.
- **Setup → MIDI/Remote → Send Realtime Sysex = All**: necessário para o afinador e para o LED do tempo.

## Problemas comuns

| Sintoma | O que fazer |
|---|---|
| "Nenhuma porta MIDI encontrada" | Corre `aconnect -l` e confirma que aparece a FM9. Se não aparecer, liga o cabo USB a outra porta ou reinicia a pedaleira. |
| "O acesso MIDI foi recusado" | Na janela da app, carrega `Ctrl+L` → ícone à esquerda do endereço → permite *Dispositivos MIDI*. |
| "A pedaleira não respondeu" | Fecha o FM9-Edit (Wine) e o Fractal-Bot, se estiverem abertos, e tenta outra vez. |
| O preset não muda | Confirma o canal MIDI (ver acima). |
| O afinador não mostra nada | Ativa *Send Realtime Sysex* na FM9. |

## Experimentar sem a pedaleira

Carrega em **Modo demo**. A app liga-se a uma FM9 simulada, com presets, cenas, blocos, afinador e looper fictícios.

## Para programadores

```
app/protocol.js   codificação/descodificação das mensagens SysEx e tabela de blocos
app/device.js     ligação Web MIDI, deteção do modelo, estado, sondagem
app/simulator.js  FM9 simulada (modo demo e testes)
app/editor.js     editor de parâmetros dos blocos
app/app.js        interface
tools/import-fm9edit.py  gera f9-params.json a partir do FM9-Edit do utilizador
docs/PROTOCOLO.md protocolo de edição (descoberto a partir de capturas USB)
tests/            testes (node tests/test_core.mjs; tests/ui_test.py com Playwright)
```

O protocolo vem da especificação pública *"Axe-Fx III MIDI for Third-Party Devices"* da Fractal Audio, que se aplica à família Axe-Fx III, FM3 e FM9. O formato das mensagens é `F0 00 01 74 <modelo> <função> <dados> <checksum> F7`, em que o checksum é o XOR de todos os bytes anteriores, `& 0x7F`.

## Próximas fases

Para guardar presets, mover blocos e gerir cabs é preciso capturar essas ações no FM9-Edit com o Wireshark (interface `usbmon` do Bus da FM9). Faz uma ação por captura e anota o que fizeste.

## Pacotes prontos

Em [Releases](https://github.com/cp1975-byte/f9_for_linux/releases) há AppImage (qualquer distribuição), .deb (Debian/Ubuntu/Mint) e .rpm (Fedora/openSUSE) e .pacman (Arch/Manjaro/EndeavourOS), com o Chromium incluído.

## Licença

GPL-3.0-or-later. Ver [LICENSE](LICENSE).

A app não traz dados da Fractal Audio: a descrição dos blocos é gerada no computador de cada utilizador, a partir da sua FM9 e da sua cópia do FM9-Edit.
